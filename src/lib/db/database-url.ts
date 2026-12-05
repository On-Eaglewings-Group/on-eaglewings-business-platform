/**
 * Runtime database URL selection.
 *
 * This module is intentionally dependency-free (no `server-only`, no database
 * client) so the selection contract can be unit tested in isolation, mirroring
 * `@/lib/db/tenant-context`. `src/db/database.ts` is the only production caller.
 *
 * Three environments are distinguished, and the selection is deliberately
 * fail-closed:
 *
 *   - Local development (`NODE_ENV !== "production"`): the least-privilege
 *     staging application role is preferred (`OEG_STAGING_APP_DATABASE_URL`),
 *     with the staging owner URL (`OEG_STAGING_DATABASE_URL`) as fallback.
 *   - Vercel Preview (`VERCEL_ENV === "preview"`): `OEG_STAGING_APP_DATABASE_URL`
 *     only, validated against the staging allow-list. Preview runs with
 *     `NODE_ENV=production`, so this branch is resolved before the production
 *     branch. There is no fallback to `DATABASE_URL` or the broader staging role.
 *   - Production (`NODE_ENV === "production"` and not Preview): `DATABASE_URL`
 *     only. The staging hostnames are rejected, and neither `OEG_STAGING_*`
 *     variable is ever read.
 */

export const STAGING_HOSTNAMES = [
  "ep-weathered-meadow-bhmx8z4j.c-10.eu-central-1.aws.neon.tech",
  "ep-weathered-meadow-bhmx8z4j-pooler.c-10.eu-central-1.aws.neon.tech",
] as const;

const stagingHostnames = new Set<string>(STAGING_HOSTNAMES);

type EnvironmentVariables = Record<string, string | undefined>;

/**
 * Validates a staging connection string against the approved allow-list: the
 * exact Neon staging hostname, the `neondb` database and `sslmode=require`.
 * Returns the original string so callers can pass it through unchanged.
 */
export function parseStagingDatabaseUrl(
  rawUrl: string,
  variableName: string,
): string {
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(rawUrl);
  } catch {
    throw new Error(`${variableName} must be a valid PostgreSQL URL.`);
  }

  if (
    (parsedUrl.protocol !== "postgres:" &&
      parsedUrl.protocol !== "postgresql:") ||
    !stagingHostnames.has(parsedUrl.hostname)
  ) {
    throw new Error(
      `${variableName} must use the approved Neon staging hostname.`
    );
  }

  if (parsedUrl.pathname !== "/neondb") {
    throw new Error(`${variableName} must target the neondb database.`);
  }

  const sslModes = parsedUrl.searchParams.getAll("sslmode");
  if (sslModes.length !== 1 || sslModes[0].toLowerCase() !== "require") {
    throw new Error(`${variableName} must specify sslmode=require.`);
  }

  return rawUrl;
}

/**
 * Resolves the database connection string for the current environment, or
 * `undefined` when production has no `DATABASE_URL` configured (the caller then
 * leaves the database disabled and fails closed with a 503).
 */
export function resolveDatabaseUrl(
  env: EnvironmentVariables = process.env,
): string | undefined {
  // Vercel Preview also runs with NODE_ENV=production, so Preview must be
  // resolved first. Preview may only use the least-privilege staging role.
  if (env.VERCEL_ENV === "preview") {
    const previewUrl = env.OEG_STAGING_APP_DATABASE_URL?.trim();
    if (!previewUrl) {
      throw new Error(
        "OEG_STAGING_APP_DATABASE_URL is required for a Vercel Preview deployment."
      );
    }
    return parseStagingDatabaseUrl(previewUrl, "OEG_STAGING_APP_DATABASE_URL");
  }

  if (env.NODE_ENV === "production") {
    const productionUrl = env.DATABASE_URL?.trim();
    if (!productionUrl) {
      return undefined;
    }

    // Fail closed rather than silently serving production traffic from the
    // approved staging database if it is ever misconfigured as DATABASE_URL.
    let parsedProductionUrl: URL;
    try {
      parsedProductionUrl = new URL(productionUrl);
    } catch {
      throw new Error("DATABASE_URL must be a valid PostgreSQL URL.");
    }
    if (
      (parsedProductionUrl.protocol !== "postgres:" &&
        parsedProductionUrl.protocol !== "postgresql:") ||
      stagingHostnames.has(parsedProductionUrl.hostname)
    ) {
      throw new Error(
        "DATABASE_URL must target a production database, not the staging endpoint."
      );
    }

    return productionUrl;
  }

  // Local development: prefer the dedicated least-privilege application role so
  // the tenant row-level security policies are actually enforced. The staging
  // owner URL remains the fallback so an environment without the app role still
  // boots — but it must never point at an unapproved endpoint.
  const appUrl = env.OEG_STAGING_APP_DATABASE_URL?.trim();
  if (appUrl) {
    return parseStagingDatabaseUrl(appUrl, "OEG_STAGING_APP_DATABASE_URL");
  }

  const stagingUrl = env.OEG_STAGING_DATABASE_URL?.trim();
  if (!stagingUrl) {
    throw new Error(
      "OEG_STAGING_APP_DATABASE_URL or OEG_STAGING_DATABASE_URL is required when NODE_ENV is not production."
    );
  }

  return parseStagingDatabaseUrl(stagingUrl, "OEG_STAGING_DATABASE_URL");
}
