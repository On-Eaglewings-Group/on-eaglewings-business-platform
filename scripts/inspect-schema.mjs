// READ-ONLY schema inspection for OEG Office.
//
// Emits a structural fingerprint of the approved STAGING database so the
// repository definitions (src/db/schema.ts, src/db/auth-schema.ts), the
// committed migrations (drizzle/*.sql), and the live schema can be compared.
//
// Guarantees:
//   - Only SELECT statements against information_schema / pg_catalog.
//   - Never issues DDL, DML, or any migration.
//   - Reads OEG_STAGING_DATABASE_URL from .env.local and never prints it.
//   - Prints schema structure only; never prints credentials or secrets.
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { Client } from "pg";
import { config as loadDotEnv } from "dotenv";

const REQUIRED_HOSTNAME =
  "ep-weathered-meadow-bhmx8z4j.c-10.eu-central-1.aws.neon.tech";
const REQUIRED_DATABASE = "neondb";

function fail(message) {
  process.stderr.write(`STOP: ${message}\n`);
  process.exit(1);
}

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

const out = (s = "") => process.stdout.write(`${s}\n`);

try {
  const { rows: tables } = await client.query(
    `select table_schema, table_name
       from information_schema.tables
      where table_schema in ('public', 'auth') and table_type = 'BASE TABLE'
      order by table_schema, table_name`,
  );
  out("== TABLES (public, auth) ==");
  for (const t of tables) out(`  ${t.table_schema}.${t.table_name}`);

  const { rows: cols } = await client.query(
    `select table_schema, table_name, column_name, data_type,
            character_maximum_length, is_nullable, column_default
       from information_schema.columns
      where table_schema = 'public'
      order by table_name, ordinal_position`,
  );
  out("\n== public COLUMNS ==");
  let current = null;
  for (const c of cols) {
    if (c.table_name !== current) {
      current = c.table_name;
      out(`  ${current}:`);
    }
    const len = c.character_maximum_length ? `(${c.character_maximum_length})` : "";
    const nn = c.is_nullable === "NO" ? " NOT NULL" : "";
    const def = c.column_default ? ` default=${c.column_default}` : "";
    out(`    ${c.column_name} ${c.data_type}${len}${nn}${def}`);
  }

  const { rows: cons } = await client.query(
    `select c.relname as table_name, con.contype as ctype, con.conname as conname,
            pg_get_constraintdef(con.oid) as def
       from pg_constraint con
       join pg_class c on c.oid = con.conrelid
       join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public'
      order by c.relname, con.contype, con.conname`,
  );
  out("\n== public CONSTRAINTS ==");
  current = null;
  for (const c of cons) {
    if (c.table_name !== current) {
      current = c.table_name;
      out(`  ${current}:`);
    }
    out(`    [${c.ctype}] ${c.def}`);
  }

  const { rows: idx } = await client.query(
    `select tablename, indexname, indexdef
       from pg_indexes
      where schemaname = 'public'
      order by tablename, indexname`,
  );
  out("\n== public INDEXES ==");
  current = null;
  for (const i of idx) {
    if (i.tablename !== current) {
      current = i.tablename;
      out(`  ${current}:`);
    }
    out(`    ${i.indexname}`);
  }

  const { rows: rls } = await client.query(
    `select c.relname as table_name, c.relrowsecurity as rls, c.relforcerowsecurity as forced,
            (select count(*)::int from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname) as policies
       from pg_class c
       join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'r'
      order by c.relname`,
  );
  out("\n== public ROW LEVEL SECURITY ==");
  for (const r of rls) {
    out(`  ${r.table_name}: rls=${r.rls} forced=${r.forced} policies=${r.policies}`);
  }

  const { rows: ledger } = await client.query(
    `select count(*)::int as n from drizzle.__drizzle_migrations`,
  );
  out(`\n== drizzle.__drizzle_migrations rows: ${ledger[0].n} ==`);

  const { rows: extensions } = await client.query(
    `select extname from pg_extension order by extname`,
  );
  out(`== extensions: ${extensions.map((e) => e.extname).join(", ")}`);
} finally {
  await client.end();
}
