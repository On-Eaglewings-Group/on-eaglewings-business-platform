// TEMPORARY — staging migration bookkeeping repair. Deleted after use.
// Reads OEG_STAGING_DATABASE_URL from .env.local (never modifies it) and never
// prints the connection string.
import { existsSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { Client } from "pg";
import { config as loadDotEnv } from "dotenv";

const REQUIRED_HOSTNAME = "ep-weathered-meadow-bhmx8z4j.c-10.eu-central-1.aws.neon.tech";
const REQUIRED_DATABASE = "neondb";

const HASH = {
  0: "1bc233a0ed1f9489c4fe0e3b57d4d450812fb228df973ba13047614e0fd91991",
  1: "7c6e6a9f56c714ea8f865b8bafc4ce47f4e46c22232daed5a0d57dc4f491ea1a",
  2: "af8a574bbb506c7902c1657e30a064245d6f8ada2b0e25f5bda75fd44fa7e4a7",
  3: "00a2bcf69198b7b5895526d17992b6ff1708d61995f71291656e6d31946e36f9",
};
const WHEN = { 0: 1796237554678, 1: 1796250454966, 2: 1796250600000, 3: 1796251200000 };
// Exact malformed 65-character value currently stored in ledger row id 2.
const MALFORMED_0001 = "7c6e6a9f56c714ea8f865b8baafc4ce47f4e46c22232daed5a0d57dc4f491ea1a";
const FILES = {
  0: "0000_common_gauntlet.sql",
  1: "0001_organization_scope.sql",
  2: "0002_opportunities_and_follow_ups.sql",
  3: "0003_auth_rate_limits.sql",
};

const apply = process.argv.includes("--apply");
const inspect = process.argv.includes("--inspect");

function fail(message) {
  process.stderr.write(`STOP: ${message}\n`);
  process.exit(1);
}

// ---- local file hashes -----------------------------------------------------
for (const idx of [0, 1, 2, 3]) {
  const bytes = readFileSync(resolve(process.cwd(), "drizzle", FILES[idx]));
  const actual = createHash("sha256").update(bytes).digest("hex");
  if (actual !== HASH[idx]) {
    fail(`local hash mismatch for ${FILES[idx]}: ${actual}`);
  }
}
process.stdout.write("local file hashes match the expected 0000-0003 values\n");

// ---- env / endpoint --------------------------------------------------------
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
if (url.port && url.port !== "5432") fail("unexpected port");

// The env URL uses Neon's pooler alias. Connect to the approved DIRECT endpoint
// instead by dropping the "-pooler" label; the role/credentials are unchanged.
const poolerAlias = url.hostname.replace(/-pooler\./, ".");
if (url.hostname !== REQUIRED_HOSTNAME && poolerAlias !== REQUIRED_HOSTNAME) {
  fail("hostname is neither the approved staging endpoint nor its pooler alias");
}
url.hostname = REQUIRED_HOSTNAME;
const target = url.toString();
if (new URL(target).hostname !== REQUIRED_HOSTNAME) fail("could not resolve the approved staging hostname");
process.stdout.write(`endpoint ok: hostname=${REQUIRED_HOSTNAME} database=${REQUIRED_DATABASE} sslmode=require\n`);

// ---- database checks -------------------------------------------------------
const client = new Client({ connectionString: target, connectionTimeoutMillis: 10000 });
await client.connect();

async function readLedger() {
  const { rows } = await client.query(
    "select id, hash, created_at from drizzle.__drizzle_migrations order by created_at asc, id asc",
  );
  return rows.map((row) => ({ id: row.id, hash: row.hash, len: String(row.hash).length, created_at: Number(row.created_at) }));
}

try {
  const before = await readLedger();
  process.stdout.write(`ledger rows before: ${JSON.stringify(before)}\n`);

  if (!inspect) {
    if (before.length !== 2) fail(`expected exactly 2 ledger rows before repair, found ${before.length}`);
    if (before[0].hash !== HASH[0] || before[0].created_at !== WHEN[0]) fail("0000 ledger row does not match the journal");
    if (before[1].id !== 2 || before[1].hash !== MALFORMED_0001 || before[1].created_at !== WHEN[1]) {
      fail("0001 ledger row does not match the expected malformed state");
    }
    if (before.some((row) => row.hash === HASH[2] || row.hash === HASH[3])) fail("0002/0003 already recorded in the ledger");
    process.stdout.write("ledger preconditions ok (0000 matches; 0001 holds the exact malformed hash; 0002/0003 absent)\n");
  }

  const { rows: objects } = await client.query(
    `select to_regclass('public.opportunities') as opportunities,
            to_regclass('public.follow_ups') as follow_ups,
            to_regclass('auth.rate_limits') as rate_limits`,
  );
  const o = objects[0];
  if (!o.opportunities || !o.follow_ups || !o.rate_limits) fail("required schema objects are missing");
  process.stdout.write("schema objects exist: public.opportunities, public.follow_ups, auth.rate_limits\n");

  if (WHEN[2] <= WHEN[1] || WHEN[3] <= WHEN[2]) fail("proposed timestamps are not strictly increasing above 0001");

  if (!apply) {
    process.stdout.write("dry run complete — no changes made (pass --apply to record 0002/0003)\n");
  } else {
    await client.query("BEGIN");
    const inside = await readLedger();
    if (inside.length !== 2 || inside.some((row) => row.hash === HASH[2] || row.hash === HASH[3])) {
      await client.query("ROLLBACK");
      fail("ledger changed after the pre-check; rolled back");
    }
    // Correct only ledger row id 2, guarded on its exact malformed value.
    const updated = await client.query(
      "update drizzle.__drizzle_migrations set hash = $1 where id = 2 and hash = $2",
      [HASH[1], MALFORMED_0001],
    );
    if (updated.rowCount !== 1) {
      await client.query("ROLLBACK");
      fail(`expected to correct exactly 1 ledger row (id 2), updated ${updated.rowCount}; rolled back`);
    }
    const inserted = await client.query(
      "insert into drizzle.__drizzle_migrations (hash, created_at) values ($1, $2), ($3, $4)",
      [HASH[2], WHEN[2], HASH[3], WHEN[3]],
    );
    if (inserted.rowCount !== 2) {
      await client.query("ROLLBACK");
      fail(`expected to insert exactly 2 ledger rows, inserted ${inserted.rowCount}; rolled back`);
    }
    await client.query("COMMIT");
    process.stdout.write("transaction committed: 0001 hash corrected; 2 ledger records inserted\n");
  }

  const after = await readLedger();
  process.stdout.write(`ledger rows after: ${JSON.stringify(after)}\n`);
  if (apply) {
    const expected = [
      { hash: HASH[0], created_at: WHEN[0] },
      { hash: HASH[1], created_at: WHEN[1] },
      { hash: HASH[2], created_at: WHEN[2] },
      { hash: HASH[3], created_at: WHEN[3] },
    ];
    if (after.length !== 4) fail(`expected exactly 4 ledger rows after repair, found ${after.length}`);
    for (let i = 0; i < 4; i += 1) {
      if (after[i].hash !== expected[i].hash || after[i].created_at !== expected[i].created_at) {
        fail(`ledger row ${i} does not match the journal after repair`);
      }
    }
    const seen = new Set();
    for (const row of after) {
      if (seen.has(row.hash)) fail("duplicate ledger hash after repair");
      seen.add(row.hash);
    }
    for (let i = 1; i < after.length; i += 1) {
      if (after[i].created_at <= after[i - 1].created_at) fail("ledger timestamps are not strictly increasing after repair");
    }
    process.stdout.write("ledger verified: exactly one record for each of 0000-0003 with matching hashes/timestamps, unique and ordered\n");
  }
} finally {
  await client.end();
}
