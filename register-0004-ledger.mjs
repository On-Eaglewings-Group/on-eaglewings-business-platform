// TEMPORARY — register migration 0004 (RLS tenant isolation) in the staging
// Drizzle ledger. Deleted after use.
//
// The RLS effects of 0004 are already present on staging (9 tables with FORCE
// RLS and 4 policies each) but the migration was never recorded in
// drizzle.__drizzle_migrations, so the journal/ledger are inconsistent. This
// script inserts ONLY the bookkeeping row; it never re-runs the migration SQL.
//
// Guards (all must pass before any write):
//   1. the local 0004 file hashes to the expected SHA-256,
//   2. the ledger currently holds exactly the four 0000-0003 rows with the
//      expected hashes/timestamps (i.e. the earlier repair is intact),
//   3. the 0004 hash is not already recorded,
//   4. the 0004 effects actually exist: 9 tables force-RLS enabled with 4
//      policies each,
//   5. the new timestamp is strictly greater than every existing created_at.
// Reads OEG_STAGING_DATABASE_URL from .env.local and never prints secrets.
import { existsSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { Client } from "pg";
import { config as loadDotEnv } from "dotenv";

const REQUIRED_HOSTNAME =
  "ep-weathered-meadow-bhmx8z4j.c-10.eu-central-1.aws.neon.tech";
const REQUIRED_DATABASE = "neondb";
const FILE_0004 = "0004_rls_tenant_isolation.sql";
const WHEN_0004 = 1796251800000;
const EXPECTED_0004 =
  "4af0fce217be10d59681bf20d511c92a924d3e8bff8839eebfa7802da28cae53";

const EXPECTED_PREFIX = [
  { hash: "1bc233a0ed1f9489c4fe0e3b57d4d450812fb228df973ba13047614e0fd91991", created_at: 1796237554678 },
  { hash: "7c6e6a9f56c714ea8f865b8bafc4ce47f4e46c22232daed5a0d57dc4f491ea1a", created_at: 1796250454966 },
  { hash: "af8a574bbb506c7902c1657e30a064245d6f8ada2b0e25f5bda75fd44fa7e4a7", created_at: 1796250600000 },
  { hash: "00a2bcf69198b7b5895526d17992b6ff1708d61995f71291656e6d31946e36f9", created_at: 1796251200000 },
];

const RLS_TABLES = [
  "crm_accounts", "crm_contacts", "crm_notes", "crm_account_relationships",
  "divisions", "client_projects", "opportunities", "follow_ups", "audit_logs",
];

const apply = process.argv.includes("--apply");

function fail(message) {
  process.stderr.write(`STOP: ${message}\n`);
  process.exit(1);
}

// 1. Local file hash.
const bytes = readFileSync(resolve(process.cwd(), "drizzle", FILE_0004));
const localHash = createHash("sha256").update(bytes).digest("hex");
if (localHash !== EXPECTED_0004) fail(`local ${FILE_0004} hash mismatch: ${localHash}`);
process.stdout.write(`local ${FILE_0004} sha256 = ${localHash}\n`);

// Endpoint + connection.
const envFile = resolve(process.cwd(), ".env.local");
if (existsSync(envFile)) {
  const result = loadDotEnv({ path: envFile, override: false });
  if (result.error) fail("could not load .env.local");
}
const connectionString = process.env.OEG_STAGING_DATABASE_URL;
if (!connectionString) fail("OEG_STAGING_DATABASE_URL is not set");
let url;
try {
  url = new URL(connectionString);
} catch {
  fail("connection endpoint is invalid");
}
if (url.pathname !== `/${REQUIRED_DATABASE}`) fail(`database is not ${REQUIRED_DATABASE}`);
if (url.searchParams.get("sslmode") !== "require") fail("sslmode is not require");
const poolerAlias = url.hostname.replace(/-pooler\./, ".");
if (url.hostname !== REQUIRED_HOSTNAME && poolerAlias !== REQUIRED_HOSTNAME) {
  fail("hostname is neither the approved staging endpoint nor its pooler alias");
}
url.hostname = REQUIRED_HOSTNAME;
const target = url.toString();
process.stdout.write(`endpoint ok: hostname=${REQUIRED_HOSTNAME} database=${REQUIRED_DATABASE}\n`);

const client = new Client({ connectionString: target, connectionTimeoutMillis: 10000 });
await client.connect();

async function readLedger() {
  const { rows } = await client.query(
    "select id, hash, created_at from drizzle.__drizzle_migrations order by created_at asc, id asc",
  );
  return rows.map((r) => ({ id: r.id, hash: r.hash, created_at: Number(r.created_at) }));
}

try {
  const before = await readLedger();
  process.stdout.write(`ledger rows before: ${JSON.stringify(before)}\n`);

  // 2. Prefix must be exactly the four repaired rows.
  if (before.length !== EXPECTED_PREFIX.length) {
    fail(`expected exactly ${EXPECTED_PREFIX.length} ledger rows before registering 0004, found ${before.length}`);
  }
  for (let i = 0; i < EXPECTED_PREFIX.length; i += 1) {
    if (before[i].hash !== EXPECTED_PREFIX[i].hash || before[i].created_at !== EXPECTED_PREFIX[i].created_at) {
      fail(`ledger row ${i} does not match the repaired 0000-0003 state`);
    }
  }
  // 3. 0004 not already present.
  if (before.some((row) => row.hash === localHash)) fail("0004 is already recorded in the ledger");
  // 5. Timestamp strictly greater.
  const maxCreated = Math.max(...before.map((r) => r.created_at));
  if (WHEN_0004 <= maxCreated) fail(`new timestamp ${WHEN_0004} is not greater than max ${maxCreated}`);

  // 4. The 0004 effects must actually exist.
  for (const table of RLS_TABLES) {
    const { rows } = await client.query(
      `select c.relrowsecurity rls, c.relforcerowsecurity forced,
              (select count(*)::int from pg_policies p where p.schemaname='public' and p.tablename=$1) pol
       from pg_class c join pg_namespace n on n.oid=c.relnamespace
       where n.nspname='public' and c.relname=$1`,
      [table],
    );
    const r = rows[0];
    if (!r || !r.rls || !r.forced || r.pol !== 4) {
      fail(`0004 precondition: ${table} is not force-RLS enabled with 4 policies (${JSON.stringify(r)})`);
    }
  }
  process.stdout.write("0004 effects present: all 9 tables force-RLS enabled with 4 policies each\n");

  if (!apply) {
    process.stdout.write("dry run complete — no changes made (pass --apply to record 0004)\n");
  } else {
    await client.query("BEGIN");
    const inside = await readLedger();
    if (inside.length !== EXPECTED_PREFIX.length || inside.some((r) => r.hash === localHash)) {
      await client.query("ROLLBACK");
      fail("ledger changed after the pre-check; rolled back");
    }
    const inserted = await client.query(
      "insert into drizzle.__drizzle_migrations (hash, created_at) values ($1, $2)",
      [localHash, WHEN_0004],
    );
    if (inserted.rowCount !== 1) {
      await client.query("ROLLBACK");
      fail(`expected to insert exactly 1 ledger row, inserted ${inserted.rowCount}; rolled back`);
    }
    await client.query("COMMIT");
    process.stdout.write("transaction committed: 0004 ledger row inserted\n");
  }

  const after = await readLedger();
  process.stdout.write(`ledger rows after: ${JSON.stringify(after)}\n`);
  if (apply) {
    if (after.length !== 5) fail(`expected exactly 5 ledger rows after registering 0004, found ${after.length}`);
    if (after[4].hash !== localHash || after[4].created_at !== WHEN_0004) {
      fail("the recorded 0004 row does not match the local file hash/timestamp");
    }
    for (let i = 1; i < after.length; i += 1) {
      if (after[i].created_at <= after[i - 1].created_at) fail("ledger timestamps are not strictly increasing after registration");
    }
    process.stdout.write("ledger verified: 0000-0004 recorded, unique, strictly increasing\n");
  }
} finally {
  await client.end();
}
