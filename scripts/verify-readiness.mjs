import dns from "node:dns/promises";
import dotenv from "dotenv";
import pg from "pg";

dotenv.config({ path: ".env.local" });
dotenv.config();

const REQUIRED_AUTH_TABLES = [
  "users",
  "sessions",
  "accounts",
  "verifications",
  "organizations",
  "members",
  "invitations",
  "rate_limits",
];

const REQUIRED_PUBLIC_TABLES = [
  "app_users",
  "audit_logs",
  "client_projects",
  "crm_account_relationships",
  "crm_accounts",
  "crm_contacts",
  "crm_notes",
  "divisions",
  "follow_ups",
  "opportunities",
  "permissions",
  "role_permissions",
  "roles",
  "user_roles",
];

const REHEARSAL_HOSTNAME =
  "ep-solitary-dew-bhcvubip.c-10.eu-central-1.aws.neon.tech";
const RETIRED_STAGING_HOSTNAMES = new Set([
  "ep-weathered-meadow-bhmx8z4j.c-10.eu-central-1.aws.neon.tech",
  "ep-weathered-meadow-bhmx8z4j-pooler.c-10.eu-central-1.aws.neon.tech",
]);

async function checkTarget(label, rawUrl) {
  if (!rawUrl) {
    console.log(`[FAIL] ${label}: environment variable is not set.`);
    return false;
  }
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    console.log(`[FAIL] ${label}: invalid URL syntax.`);
    return false;
  }

  if (label === "OEG_STAGING_DATABASE_URL") {
    const sslModes = parsed.searchParams.getAll("sslmode");
    const allowedQueryKeys = new Set(["sslmode", "channel_binding"]);
    const channelBindingModes = parsed.searchParams.getAll("channel_binding");
    if (
      !["postgres:", "postgresql:"].includes(parsed.protocol) ||
      parsed.hostname !== REHEARSAL_HOSTNAME ||
      parsed.pathname !== "/neondb" ||
      sslModes.length !== 1 ||
      sslModes[0].toLowerCase() !== "require" ||
      [...parsed.searchParams.keys()].some((key) => !allowedQueryKeys.has(key)) ||
      channelBindingModes.length > 1 ||
      (channelBindingModes.length === 1 && channelBindingModes[0].toLowerCase() !== "require") ||
      (parsed.port && parsed.port !== "5432") ||
      parsed.hash
    ) {
      console.log(`[FAIL] ${label}: target is outside the verified rehearsal endpoint allowlist.`);
      return false;
    }
  }

  if (
    label === "DATABASE_URL" &&
    (parsed.hostname === REHEARSAL_HOSTNAME ||
      RETIRED_STAGING_HOSTNAMES.has(parsed.hostname) ||
      ["host", "hostaddr", "port", "service", "dbname"].some((key) => parsed.searchParams.has(key)))
  ) {
    console.log(`[FAIL] ${label}: Production URL points to staging or overrides its connection target.`);
    return false;
  }

  console.log(
    `[INFO] ${label}: host=${parsed.hostname}, db=${parsed.pathname.replace(/^\//, "")}, sslmode=${parsed.searchParams.get("sslmode") || "none"}`,
  );

  try {
    await dns.lookup(parsed.hostname);
  } catch (err) {
    console.log(`[FAIL] ${label}: DNS lookup failed (${err.code || err.message}).`);
    return false;
  }

  const client = new pg.Client({
    connectionString: rawUrl,
    connectionTimeoutMillis: 8000,
  });
  try {
    await client.connect();
    const { rows } = await client.query(
      "SELECT table_schema, table_name FROM information_schema.tables WHERE table_schema IN ('auth', 'public')",
    );
    const authSet = new Set(
      rows.filter((r) => r.table_schema === "auth").map((r) => r.table_name),
    );
    const publicSet = new Set(
      rows.filter((r) => r.table_schema === "public").map((r) => r.table_name),
    );
    const missingAuth = REQUIRED_AUTH_TABLES.filter((t) => !authSet.has(t));
    const missingPublic = REQUIRED_PUBLIC_TABLES.filter((t) => !publicSet.has(t));

    if (missingAuth.length || missingPublic.length) {
      console.log(
        `[WARN] ${label}: missing auth=[${missingAuth.join(", ")}] public=[${missingPublic.join(", ")}]`,
      );
      return false;
    }

    console.log(`[PASS] ${label}: connected and verified all 8 auth + 14 public tables.`);
    return true;
  } catch (err) {
    console.log(`[FAIL] ${label}: connection error (${err.code || ""} ${err.message}).`);
    return false;
  } finally {
    await client.end().catch(() => {});
  }
}

async function main() {
  const secret = process.env.BETTER_AUTH_SECRET?.trim() ?? "";
  const authUrl = process.env.BETTER_AUTH_URL?.trim() ?? "";
  console.log(
    `[INFO] BETTER_AUTH_SECRET: ${secret.length >= 32 ? `PASS (length=${secret.length})` : `FAIL (length=${secret.length}, need >= 32)`}`,
  );
  console.log(
    `[INFO] BETTER_AUTH_URL: ${authUrl ? `SET (${authUrl})` : "MISSING"}`,
  );

  const stagingOk = await checkTarget(
    "OEG_STAGING_DATABASE_URL",
    process.env.OEG_STAGING_DATABASE_URL?.trim(),
  );
  const prodOk = await checkTarget(
    "DATABASE_URL",
    process.env.DATABASE_URL?.trim(),
  );

  if (!stagingOk) {
    process.exitCode = 1;
  } else if (!prodOk) {
    console.log(
      "[INFO] Staging is ready. Production DATABASE_URL still needs a valid Neon production connection string.",
    );
  }
}

await main();
