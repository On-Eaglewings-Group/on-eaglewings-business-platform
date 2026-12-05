// Controlled production-mode rate-limit smoke test — STAGING ONLY.
//
// Better Auth rate limiting is gated to NODE_ENV=production, and the production
// guard in src/db/database.ts refuses the staging hostname, so the running app
// cannot exercise it locally. This script owns a Better Auth instance whose
// rateLimit options mirror src/lib/auth.ts exactly (storage "database",
// window 60, max 100) and points the database adapter at the approved staging
// endpoint, then drives a few sign-in requests to prove the database-backed
// storage actually throttles. No secrets are printed. Synthetic IP only.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { config as loadDotEnv } from "dotenv";
import { authTables } from "../src/db/auth-schema.ts";

const envFile = resolve(process.cwd(), ".env.local");
loadDotEnv({ path: envFile, override: false });

const stagingUrl =
  process.env.OEG_STAGING_APP_DATABASE_URL?.trim() ||
  process.env.OEG_STAGING_DATABASE_URL?.trim();
const secret = process.env.BETTER_AUTH_SECRET?.trim();
if (!stagingUrl) {
  process.stderr.write("STOP: staging database URL is not configured\n");
  process.exit(1);
}
if (!secret || secret.length < 32) {
  process.stderr.write("STOP: BETTER_AUTH_SECRET is missing or too short\n");
  process.exit(1);
}

const results = [];
function check(name, passed, detail) {
  results.push({ name, passed });
  process.stdout.write(`  [${passed ? "PASS" : "FAIL"}] ${name}${detail ? ` — ${detail}` : ""}\n`);
}

const host = new URL(stagingUrl).hostname;
process.stdout.write(`STAGING endpoint host: ${host}\n`);
process.stdout.write(`NODE_ENV: ${process.env.NODE_ENV}\n`);

// Force the production code path for rate limiting (what the app enables in prod).
process.env.NODE_ENV = "production";
const { betterAuth } = await import("better-auth");
const { drizzleAdapter } = await import("@better-auth/drizzle-adapter");

const baseURL = "https://rate-limit-smoke.invalid";
const syntheticIp = "203.0.113.7";
const smokeEmail = `rate-limit-smoke-${randomUUID().slice(0, 8)}@example.invalid`;

const pool = new Pool({ connectionString: stagingUrl, max: 2, connectionTimeoutMillis: 10000 });
const db = drizzle(pool, { schema: authTables });

const auth = betterAuth({
  appName: "OEG rate-limit smoke",
  database: drizzleAdapter(db, {
    provider: "pg",
    schema: authTables,
    usePlural: true,
    schemaName: "auth",
  }),
  secret,
  baseURL,
  trustedOrigins: [baseURL],
  emailAndPassword: { enabled: true, disableSignUp: true },
  rateLimit: {
    enabled: process.env.NODE_ENV === "production",
    storage: "database",
    window: 60,
    max: 100,
  },
  advanced: { cookiePrefix: "oeg", trustedProxyHeaders: false },
});

async function signInAttempt() {
  const res = await auth.handler(
    new Request(`${baseURL}/api/auth/sign-in/email`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: baseURL,
        "x-forwarded-for": syntheticIp,
      },
      body: JSON.stringify({ email: smokeEmail, password: "not-a-real-password-000" }),
    }),
  );
  return { status: res.status, retryAfter: res.headers.get("x-retry-after") };
}

async function snapshotKeys() {
  const { rows } = await pool.query("select id, key from auth.rate_limits");
  return rows;
}

const before = await snapshotKeys();
const beforeIds = new Set(before.map((r) => r.id));

let firstThrottle = null;
const statuses = [];
let exitCode = 0;
try {
  // /sign-in/* uses Better Auth's built-in special rule (window 10s, max 3).
  // A handful of attempts is a controlled volume, not a load test.
  for (let i = 1; i <= 5; i += 1) {
    const r = await signInAttempt();
    statuses.push(r.status);
    if (r.status === 429 && firstThrottle === null) firstThrottle = { attempt: i, retryAfter: r.retryAfter };
  }
  process.stdout.write(`sign-in response statuses: [${statuses.join(", ")}]\n`);

  check("early sign-in attempts are not throttled", statuses.slice(0, 3).every((s) => s !== 429), `statuses=${statuses.slice(0, 3).join(",")}`);
  check("requests are throttled (429) once the configured maximum is exceeded", firstThrottle !== null, firstThrottle ? `first 429 at attempt ${firstThrottle.attempt}` : "no 429 observed");
  check("throttle response carries X-Retry-After", firstThrottle?.retryAfter != null, `retryAfter=${firstThrottle?.retryAfter ?? "n/a"}`);
  check("throttle occurred at the expected threshold (attempt 4)", firstThrottle?.attempt === 4, `attempt=${firstThrottle?.attempt ?? "n/a"}`);

  // The database storage must actually hold the counter.
  const after = await snapshotKeys();
  const created = after.filter((r) => !beforeIds.has(r.id));
  check("database rate-limit storage was exercised (new auth.rate_limits row)", created.length === 1, `newRows=${created.length}`);
  if (created.length === 1) {
    const { rows } = await pool.query("select key, count from auth.rate_limits where id = $1", [created[0].id]);
    const row = rows[0];
    check("stored counter reached the configured maximum", Number(row?.count) >= 3, `key=${row?.key} count=${row?.count}`);
    process.stdout.write(`rate-limit key: ${row?.key}\n`);
  }

  // Cleanup: remove only the synthetic rows this run created.
  const cleanup = await pool.query("delete from auth.rate_limits where id = any($1) returning id", [[...created.map((r) => r.id)]]);
  check("synthetic rate-limit rows removed", cleanup.rowCount === created.length, `removed=${cleanup.rowCount}`);
} catch (error) {
  check("smoke test completed without unexpected error", false, error.message);
  exitCode = 1;
} finally {
  await pool.end().catch(() => {});
}

const failed = results.filter((r) => !r.passed);
process.stdout.write(`RATE-LIMIT SMOKE: ${results.length - failed.length}/${results.length} passed\n`);
if (failed.length) exitCode = 1;
process.exit(exitCode);
