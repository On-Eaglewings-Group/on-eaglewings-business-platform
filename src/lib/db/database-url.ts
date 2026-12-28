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
 *   - Local development (`NODE_ENV !== "production"`): an explicitly supplied,
 *     exact clean-development runtime URL takes precedence; otherwise the
 *     existing staging app URL is used. Operator URLs are never selected.
 *   - Vercel Preview (`VERCEL_ENV === "preview"`): the exact
 *     `OEG_CLEAN_DEVELOPMENT_APP_DATABASE_URL` only, validated against the
 *     pinned clean-development endpoint and least-privilege runtime role.
 *     Preview runs with `NODE_ENV=production`, so this branch is resolved
 *     before the production branch. There is no fallback to staging or production.
 *   - Production (`NODE_ENV === "production"` and not Preview): `DATABASE_URL`
 *     only. The staging hostnames are rejected, and neither `OEG_STAGING_*`
 *     variable is ever read.
 */

export const STAGING_TARGET = {
  projectId: "autumn-paper-57951420",
  branchId: "br-purple-silence-bhexzvvh",
  branchName: "oeg-office-reconciliation-rehearsal-20261216",
  parentBranchId: "br-lively-heart-bhhc2fce",
  database: "neondb",
  postgresMajor: 18,
  endpointId: "ep-solitary-dew-bhcvubip",
  hostname: "ep-solitary-dew-bhcvubip.c-10.eu-central-1.aws.neon.tech",
} as const;

// The host pins the supplied endpoint; the hostname cannot independently prove
// Neon branch identity. Verify that endpoint-to-branch mapping before use.
export const STAGING_HOSTNAMES = [STAGING_TARGET.hostname] as const;

// Separate, exact pin for the one authorized clean-development database. This
// does not extend the staging runner's target profiles or Preview allowlist.
export const CLEAN_DEVELOPMENT_TARGET = Object.freeze({
  projectId: "autumn-paper-57951420",
  branchId: "br-billowing-hat-bhauot74",
  branchName: "oeg-office-clean-development-20261224",
  database: "oeg_office_dev",
  databaseId: 392924,
  endpointId: "ep-billowing-resonance-bheuduj6",
  hostname: "ep-billowing-resonance-bheuduj6.c-10.eu-central-1.aws.neon.tech",
  postgresMajor: 18,
  operatorRole: "neondb_owner",
  runtimeRole: "oeg_office_dev_app",
} as const);
export const CLEAN_DEVELOPMENT_HOSTNAMES = [CLEAN_DEVELOPMENT_TARGET.hostname] as const;
const cleanDevelopmentHostnames = new Set<string>(CLEAN_DEVELOPMENT_HOSTNAMES);

const stagingHostnames = new Set<string>(STAGING_HOSTNAMES);
// Historical endpoint retained only as a denylist entry; it is never accepted
// for staging or Production database configuration.
const retiredStagingHostnames = new Set([
  "ep-weathered-meadow-bhmx8z4j.c-10.eu-central-1.aws.neon.tech",
  "ep-weathered-meadow-bhmx8z4j-pooler.c-10.eu-central-1.aws.neon.tech",
]);

type EnvironmentVariables = Record<string, string | undefined>;

/**
 * Validates a staging connection string against the approved allow-list: the
 * exact verified direct Neon endpoint, the `neondb` database and
 * `sslmode=verify-full`, which validates the certificate chain and hostname.
 * Unreviewed query parameters are rejected so libpq URL
 * overrides cannot redirect the connection to another host.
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

  const allowedQueryKeys = new Set(["sslmode", "channel_binding"]);
  if ([...parsedUrl.searchParams.keys()].some((key) => !allowedQueryKeys.has(key))) {
    throw new Error(
      `${variableName} contains an unsupported connection option.`
    );
  }
  if (parsedUrl.port && parsedUrl.port !== "5432") {
    throw new Error(`${variableName} must use the PostgreSQL default port.`);
  }
  if (parsedUrl.hash) {
    throw new Error(`${variableName} must not contain a URL fragment.`);
  }

  if (
    variableName === "OEG_STAGING_APP_DATABASE_URL" &&
    parsedUrl.username !== "oeg_app"
  ) {
    throw new Error(
      "OEG_STAGING_APP_DATABASE_URL must authenticate as the least-privilege oeg_app role."
    );
  }

  if (parsedUrl.pathname !== `/${STAGING_TARGET.database}`) {
    throw new Error(`${variableName} must target the neondb database.`);
  }

  const sslModes = parsedUrl.searchParams.getAll("sslmode");
  if (sslModes.length !== 1 || sslModes[0].toLowerCase() !== "verify-full") {
    throw new Error(`${variableName} must specify sslmode=verify-full.`);
  }
  const channelBindingModes = parsedUrl.searchParams.getAll("channel_binding");
  if (
    channelBindingModes.length > 1 ||
    (channelBindingModes.length === 1 && channelBindingModes[0].toLowerCase() !== "require")
  ) {
    throw new Error(`${variableName} has an unsupported channel_binding setting.`);
  }

  return rawUrl;
}

/** Exact, local clean-development runtime URL parser. */
export function parseCleanDevelopmentDatabaseUrl(rawUrl: string, variableName = "OEG_CLEAN_DEVELOPMENT_APP_DATABASE_URL"): string {
  let url: URL;
  try { url = new URL(rawUrl); } catch { throw new Error(`${variableName} must be a valid PostgreSQL URL.`); }
  const ssl = url.searchParams.getAll("sslmode");
  const binding = url.searchParams.getAll("channel_binding");
  if (!["postgres:", "postgresql:"].includes(url.protocol) ||
      !cleanDevelopmentHostnames.has(url.hostname) ||
      url.pathname !== `/${CLEAN_DEVELOPMENT_TARGET.database}` ||
      decodeURIComponent(url.username) !== CLEAN_DEVELOPMENT_TARGET.runtimeRole || !url.password ||
      (url.port && url.port !== "5432") || url.hash ||
      ssl.length !== 1 || ssl[0].toLowerCase() !== "verify-full" ||
      binding.length !== 1 || binding[0].toLowerCase() !== "require" ||
      [...url.searchParams.keys()].some((key) => !["sslmode", "channel_binding"].includes(key))) {
    throw new Error(`${variableName} must use the exact clean-development endpoint, database, runtime role, and verified TLS settings.`);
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
  // resolved first. It may only use the pinned clean-development database
  // through its least-privilege runtime role; never fall back to staging or
  // production when the Preview variable is missing or invalid.
  if (env.VERCEL_ENV === "preview") {
    const previewUrl = env.OEG_CLEAN_DEVELOPMENT_APP_DATABASE_URL?.trim();
    if (!previewUrl) {
      throw new Error(
        "OEG_CLEAN_DEVELOPMENT_APP_DATABASE_URL is required for a Vercel Preview deployment."
      );
    }
    return parseCleanDevelopmentDatabaseUrl(previewUrl, "OEG_CLEAN_DEVELOPMENT_APP_DATABASE_URL");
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
    if (["host", "hostaddr", "port", "service", "dbname"].some((key) => parsedProductionUrl.searchParams.has(key))) {
      throw new Error("DATABASE_URL must not contain connection parameters that override its target.");
    }
    if (
      (parsedProductionUrl.protocol !== "postgres:" &&
        parsedProductionUrl.protocol !== "postgresql:") ||
      stagingHostnames.has(parsedProductionUrl.hostname) ||
      cleanDevelopmentHostnames.has(parsedProductionUrl.hostname) ||
      retiredStagingHostnames.has(parsedProductionUrl.hostname)
    ) {
      throw new Error(
        "DATABASE_URL must target a production database, not a development or staging endpoint."
      );
    }

    return productionUrl;
  }

  // Local development: prefer the explicitly configured clean-development
  // application role; otherwise retain the existing staging app URL. The
  // operator role is never selected by application runtime.
  const cleanAppUrl = env.OEG_CLEAN_DEVELOPMENT_APP_DATABASE_URL?.trim();
  if (cleanAppUrl) return parseCleanDevelopmentDatabaseUrl(cleanAppUrl);

  const appUrl = env.OEG_STAGING_APP_DATABASE_URL?.trim();
  if (appUrl) {
    return parseStagingDatabaseUrl(appUrl, "OEG_STAGING_APP_DATABASE_URL");
  }

  throw new Error(
    "OEG_STAGING_APP_DATABASE_URL is required for local application runtime."
  );
}
