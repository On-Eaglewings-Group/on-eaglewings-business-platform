import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { Pool } from "pg";
import { config as loadDotEnv } from "dotenv";
import { and, eq } from "drizzle-orm";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { drizzle } from "drizzle-orm/node-postgres";
import { authTables } from "../src/db/auth-schema.ts";
import { assertCleanOwnerRecoveryInvocation, assertExistingCleanOwner } from "../src/lib/auth/clean-development-owner.ts";
import { OEG_OWNER } from "../src/lib/auth/owner-identity.ts";

const LOCAL_ORIGIN = "http://localhost:3000";

export function copyResetLinkToLocalClipboard(url, { platform = process.platform, run = spawnSync } = {}) {
  if (platform !== "win32") throw new Error("Owner recovery requires the Windows local clipboard.");
  const parsed = new URL(url);
  if (parsed.origin !== LOCAL_ORIGIN || !parsed.pathname.startsWith("/api/auth/reset-password/")) {
    throw new Error("Better Auth returned an unexpected local recovery URL.");
  }
  const result = run("clip.exe", [], { input: url, encoding: "utf8", windowsHide: true, stdio: ["pipe", "ignore", "ignore"] });
  if (result.error || result.status !== 0) throw new Error("The private recovery link could not be copied to the local clipboard.");
}

function internalResetRequest() {
  return new Request(`${LOCAL_ORIGIN}/api/auth/request-password-reset`, {
    method: "POST",
    headers: { origin: LOCAL_ORIGIN, "content-type": "application/json" },
    body: JSON.stringify({ email: OEG_OWNER.email, redirectTo: `${LOCAL_ORIGIN}/auth/reset-password` }),
  });
}

async function main() {
  const envFile = resolve(process.cwd(), ".env.local");
  if (existsSync(envFile)) {
    const result = loadDotEnv({ path: envFile, override: false });
    if (result.error) throw new Error("The local environment file could not be loaded.");
  }
  const connectionString = assertCleanOwnerRecoveryInvocation(process.argv.slice(2), process.env);
  const secret = process.env.BETTER_AUTH_SECRET?.trim();
  if (!secret || secret.length < 32) throw new Error("A valid Better Auth secret is required.");

  const pool = new Pool({ connectionString, max: 1, connectionTimeoutMillis: 10_000 });
  try {
    const identity = (await pool.query("SELECT current_user AS role, current_database() AS database")).rows[0];
    const { cleanOwnerTarget } = await import("../src/lib/auth/clean-development-owner.ts");
    if (identity.database !== cleanOwnerTarget.database || identity.role !== cleanOwnerTarget.runtimeRole) {
      throw new Error("The connection is not using the pinned clean-development runtime role.");
    }
    const database = drizzle(pool, { schema: authTables });
    const users = await database.select({ id: authTables.users.id, email: authTables.users.email }).from(authTables.users).where(eq(authTables.users.id, OEG_OWNER.id));
    const organizations = await database.select({ id: authTables.organizations.id, slug: authTables.organizations.slug }).from(authTables.organizations).where(eq(authTables.organizations.slug, OEG_OWNER.organizationSlug));
    const memberships = organizations.length === 1
      ? await database.select({ userId: authTables.members.userId, organizationId: authTables.members.organizationId, role: authTables.members.role }).from(authTables.members).where(and(eq(authTables.members.userId, OEG_OWNER.id), eq(authTables.members.organizationId, organizations[0].id)))
      : [];
    assertExistingCleanOwner({ users, organizations, memberships });

    let copied = false;
    const auth = betterAuth({
      appName: "OEG Office owner password recovery",
      database: drizzleAdapter(database, { provider: "pg", schema: authTables, usePlural: true, schemaName: "auth" }),
      secret,
      baseURL: LOCAL_ORIGIN,
      trustedOrigins: [LOCAL_ORIGIN],
      emailAndPassword: {
        enabled: true,
        disableSignUp: true,
        minPasswordLength: 8,
        maxPasswordLength: 128,
        resetPasswordTokenExpiresIn: 900,
        revokeSessionsOnPasswordReset: true,
        async sendResetPassword({ user, url }) {
          if (user.id !== OEG_OWNER.id || user.email.trim().toLowerCase() !== OEG_OWNER.email) {
            throw new Error("Recovery was requested for an unexpected account.");
          }
          copyResetLinkToLocalClipboard(url);
          copied = true;
        },
      },
      advanced: { cookiePrefix: "oeg", useSecureCookies: false, trustedProxyHeaders: false },
    });
    const response = await auth.handler(internalResetRequest());
    if (!response.ok || !copied) throw new Error("Better Auth did not complete the owner recovery request.");
    process.stdout.write("A single-use Better Auth recovery link, valid for 15 minutes, is on the local Windows clipboard.\n");
  } finally {
    await pool.end();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main().catch(() => {
    process.stderr.write("Owner recovery was not completed. Check the owner and database state read-only; no credentials or reset link were emitted.\n");
    process.exitCode = 1;
  });
}
