// TEMPORARY — staging security operations for the release candidate. Deleted after use.
// Reads OEG_STAGING_DATABASE_URL from .env.local (never modifies its value) and
// NEVER prints the connection string or any password.
//
// Modes:
//   --inspect          read-only report of roles, RLS, privileges and data inventory
//   --provision-role   create/refresh the least-privilege runtime role + grants (writes)
//   --apply-rls        apply drizzle/0004_rls_tenant_isolation.sql to staging (writes)
//   --verify-rls       read-only verification of RLS enforcement and app-role privileges
//   --verify-role      read-only verification of app-role attributes and effective privileges
//   --isolation-test   two-organization live isolation test as the runtime role (writes+cleanup)
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { resolve } from "node:path";
import { Client } from "pg";
import { config as loadDotEnv } from "dotenv";

const REQUIRED_HOSTNAME =
  "ep-weathered-meadow-bhmx8z4j.c-10.eu-central-1.aws.neon.tech";
const REQUIRED_DATABASE = "neondb";
const APP_ROLE = "oeg_app";
const APP_URL_VAR = "OEG_STAGING_APP_DATABASE_URL";

const RLS_TABLES = [
  "crm_accounts",
  "crm_contacts",
  "crm_notes",
  "crm_account_relationships",
  "divisions",
  "client_projects",
  "opportunities",
  "follow_ups",
  "audit_logs",
];

const mode = process.argv.find((a) => a.startsWith("--"))?.slice(2) ?? "inspect";

function fail(message) {
  process.stderr.write(`STOP: ${message}\n`);
  process.exit(1);
}
function log(message) {
  process.stdout.write(`${message}\n`);
}

// ---- env -------------------------------------------------------------------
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
const poolerAlias = url.hostname.replace(/-pooler\./, ".");
if (url.hostname !== REQUIRED_HOSTNAME && poolerAlias !== REQUIRED_HOSTNAME) {
  fail("hostname is neither the approved staging endpoint nor its pooler alias");
}
url.hostname = REQUIRED_HOSTNAME;
const target = url.toString();

const admin = new Client({ connectionString: target, connectionTimeoutMillis: 10000 });
await admin.connect();
const q = (text, params) => admin.query(text, params);

async function roleExists(name) {
  const { rows } = await q("select 1 from pg_roles where rolname = $1", [name]);
  return rows.length === 1;
}

// ---------------------------------------------------------------------------
// INSPECT
// ---------------------------------------------------------------------------
async function inspect() {
  const { rows: me } = await q(
    `select current_user, current_database() as db,
            (select rolbypassrls from pg_roles where rolname=current_user) as bypassrls,
            (select rolcreaterole from pg_roles where rolname=current_user) as createrole`,
  );
  log(`connected role=${me[0].current_user} db=${me[0].db} bypassrls=${me[0].bypassrls} createrole=${me[0].createrole}`);

  log(`app role "${APP_ROLE}" exists: ${await roleExists(APP_ROLE)}`);

  const { rows: rels } = await q(
    `select n.nspname||'.'||c.relname as rel, r.rolname as owner,
            c.relrowsecurity as rls, c.relforcerowsecurity as forced
     from pg_class c join pg_namespace n on n.oid=c.relnamespace
     join pg_roles r on r.oid=c.relowner
     where c.relkind='r' and n.nspname in ('public','auth') order by 1`,
  );
  log(`relations=${rels.length} rls_enabled=${rels.filter((r) => r.rls).length} policies=${(await q("select count(*)::int c from pg_policies where schemaname in ('public','auth')")).rows[0].c}`);

  const { rows: data } = await q(
    `select 'crm_accounts' as t, count(*)::int n from public.crm_accounts
     union all select 'divisions', count(*)::int from public.divisions
     union all select 'opportunities', count(*)::int from public.opportunities
     union all select 'follow_ups', count(*)::int from public.follow_ups
     union all select 'client_projects', count(*)::int from public.client_projects
     union all select 'crm_contacts', count(*)::int from public.crm_contacts
     union all select 'crm_notes', count(*)::int from public.crm_notes
     union all select 'crm_account_relationships', count(*)::int from public.crm_account_relationships
     union all select 'audit_logs', count(*)::int from public.audit_logs
     union all select 'app_users', count(*)::int from public.app_users
     union all select 'auth.organizations', count(*)::int from auth.organizations
     union all select 'auth.users', count(*)::int from auth.users
     union all select 'auth.members', count(*)::int from auth.members`,
  );
  log(`data: ${data.map((r) => `${r.t}=${r.n}`).join(" ")}`);

  const { rows: accounts } = await q(
    `select id, organization_id, name from public.crm_accounts order by name limit 50`,
  );
  log(`crm_accounts: ${JSON.stringify(accounts)}`);
  const { rows: orgs } = await q(`select id, name, slug from auth.organizations order by created_at`);
  log(`organizations: ${JSON.stringify(orgs)}`);
}

// ---------------------------------------------------------------------------
// PROVISION ROLE
// ---------------------------------------------------------------------------
const AUTH_TABLES = [
  "users", "sessions", "accounts", "verifications",
  "organizations", "members", "invitations", "rate_limits",
];
const TENANT_TABLES = RLS_TABLES;
const RW_EXTRA = ["app_users", "user_roles"];
const RO_EXTRA = ["roles", "permissions", "role_permissions"];

function quoteLiteral(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

function writeAppUrlIntoEnvFile(appUrl) {
  const original = existsSync(envFile) ? readFileSync(envFile, "utf8") : "";
  const lines = original.split(/\r?\n/);
  const key = `${APP_URL_VAR}=`;
  let found = false;
  const updated = lines.map((line) =>
    line.startsWith(key) ? ((found = true), `${APP_URL_VAR}=${appUrl}`) : line,
  );
  if (!found) {
    // keep a trailing newline; append on its own line
    while (updated.length && updated[updated.length - 1] === "") updated.pop();
    updated.push(`${APP_URL_VAR}=${appUrl}`, "");
  }
  writeFileSync(envFile, updated.join("\n"), "utf8");
}

async function provisionRole() {
  const password = randomBytes(32).toString("base64url");

  if (await roleExists(APP_ROLE)) {
    await q(
      `ALTER ROLE ${APP_ROLE} WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS CONNECTION LIMIT 40 PASSWORD ${quoteLiteral(password)}`,
    );
    log(`role ${APP_ROLE} refreshed`);
  } else {
    await q(
      `CREATE ROLE ${APP_ROLE} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS CONNECTION LIMIT 40 PASSWORD ${quoteLiteral(password)}`,
    );
    log(`role ${APP_ROLE} created`);
  }

  await q(`GRANT CONNECT ON DATABASE ${REQUIRED_DATABASE} TO ${APP_ROLE}`);
  await q(`GRANT USAGE ON SCHEMA "public" TO ${APP_ROLE}`);
  await q(`GRANT USAGE ON SCHEMA "auth" TO ${APP_ROLE}`);

  const dml = ["SELECT", "INSERT", "UPDATE", "DELETE"].join(", ");
  await q(`GRANT ${dml} ON ${TENANT_TABLES.map((t) => `"public"."${t}"`).join(", ")} TO ${APP_ROLE}`);
  await q(`GRANT ${dml} ON ${RW_EXTRA.map((t) => `"public"."${t}"`).join(", ")} TO ${APP_ROLE}`);
  await q(`GRANT SELECT ON ${RO_EXTRA.map((t) => `"public"."${t}"`).join(", ")} TO ${APP_ROLE}`);
  await q(`GRANT ${dml} ON ${AUTH_TABLES.map((t) => `"auth"."${t}"`).join(", ")} TO ${APP_ROLE}`);
  log("schema/table grants applied");

  // Build the app connection URL from the approved endpoint, then verify login.
  const appUrl = new URL(connectionString);
  appUrl.hostname = REQUIRED_HOSTNAME;
  appUrl.username = APP_ROLE;
  appUrl.password = password;
  const appUrlString = appUrl.toString();

  const probe = new Client({ connectionString: appUrlString, connectionTimeoutMillis: 10000 });
  await probe.connect();
  const { rows: who } = await probe.query(
    "select current_user, (select rolbypassrls from pg_roles where rolname=current_user) as bypassrls",
  );
  await probe.end();
  log(`app-role login verified: current_user=${who[0].current_user} bypassrls=${who[0].bypassrls}`);

  writeAppUrlIntoEnvFile(appUrlString);
  log(`wrote ${APP_URL_VAR} into .env.local (value not printed)`);
}

// ---------------------------------------------------------------------------
// APPLY RLS
// ---------------------------------------------------------------------------
async function applyRls() {
  const { rows: pre } = await q("select count(*)::int c from pg_policies where schemaname='public'");
  if (pre[0].c > 0) fail(`unexpected precondition: ${pre[0].c} public policies already exist`);
  if (!(await roleExists(APP_ROLE))) fail(`unexpected precondition: role ${APP_ROLE} does not exist`);

  const sqlPath = resolve(process.cwd(), "drizzle", "0004_rls_tenant_isolation.sql");
  const sqlText = readFileSync(sqlPath, "utf8");

  await q("BEGIN");
  try {
    await q(sqlText);
    await q("COMMIT");
    log("0004 RLS migration applied and committed");
  } catch (error) {
    await q("ROLLBACK");
    fail(`RLS apply failed and rolled back: ${error.message}`);
  }

  const { rows: post } = await q(
    `select n.nspname||'.'||c.relname as rel, c.relrowsecurity rls, c.relforcerowsecurity forced
     from pg_class c join pg_namespace n on n.oid=c.relnamespace
     where c.relkind='r' and n.nspname='public' order by 1`,
  );
  const enabled = post.filter((r) => r.rls && r.forced).length;
  const { rows: pol } = await q("select count(*)::int c from pg_policies where schemaname='public'");
  log(`RLS enabled+forced on ${enabled}/${post.length} public relations; public policies=${pol[0].c}`);
}

// ---------------------------------------------------------------------------
// VERIFY RLS
// ---------------------------------------------------------------------------
async function verifyRls() {
  let ok = true;
  for (const table of RLS_TABLES) {
    const { rows } = await q(
      `select c.relrowsecurity rls, c.relforcerowsecurity forced,
              (select count(*)::int from pg_policies p where p.schemaname='public' and p.tablename=$1) pol
       from pg_class c join pg_namespace n on n.oid=c.relnamespace
       where n.nspname='public' and c.relname=$1`,
      [table],
    );
    const r = rows[0];
    const good = r && r.rls && r.forced && r.pol === 4;
    if (!good) ok = false;
    log(`  ${table}: rls=${r?.rls} forced=${r?.forced} policies=${r?.pol} ${good ? "OK" : "FAIL"}`);
  }
  for (const table of AUTH_TABLES) {
    const { rows } = await q(
      `select c.relrowsecurity rls from pg_class c join pg_namespace n on n.oid=c.relnamespace
       where n.nspname='auth' and c.relname=$1`,
      [table],
    );
    if (rows[0]?.rls) {
      ok = false;
      log(`  auth.${table}: RLS unexpectedly enabled (FAIL)`);
    }
  }
  const { rows: role } = await q(
    `select rolsuper, rolbypassrls, rolcreatedb, rolcreaterole, rolcanlogin
     from pg_roles where rolname=$1`,
    [APP_ROLE],
  );
  const r = role[0];
  const roleGood =
    r && !r.rolsuper && !r.rolbypassrls && !r.rolcreatedb && !r.rolcreaterole && r.rolcanlogin;
  if (!roleGood) ok = false;
  log(`app role attributes: ${JSON.stringify(r)} ${roleGood ? "OK" : "FAIL"}`);

  const { rows: owned } = await q(
    `select count(*)::int c from pg_class c join pg_roles r on r.oid=c.relowner where r.rolname=$1`,
    [APP_ROLE],
  );
  log(`app role owned relations: ${owned[0].c} (expect 0)`);
  if (owned[0].c !== 0) ok = false;

  const { rows: drz } = await q(`select has_schema_privilege($1,'drizzle','USAGE') as u`, [APP_ROLE]);
  log(`app role drizzle schema USAGE: ${drz[0].u} (expect false)`);
  if (drz[0].u) ok = false;

  log(ok ? "VERIFY RLS: ALL CHECKS PASSED" : "VERIFY RLS: FAILURES DETECTED");
  if (!ok) process.exitCode = 1;
}

// ---------------------------------------------------------------------------
// VERIFY ROLE (attributes + effective privileges)
// ---------------------------------------------------------------------------
async function verifyRole() {
  let ok = true;
  const mark = (label, good, detail) => {
    if (!good) ok = false;
    log(`  [${good ? "PASS" : "FAIL"}] ${label}${detail ? ` — ${detail}` : ""}`);
  };

  const { rows: r } = await q(
    `select rolsuper, rolbypassrls, rolcreatedb, rolcreaterole, rolinherit, rolcanlogin, rolconnlimit
     from pg_roles where rolname=$1`,
    [APP_ROLE],
  );
  const role = r[0] ?? {};
  mark(
    "role exists with LOGIN, non-superuser, NO BYPASSRLS/CREATEDB/CREATEROLE, NOINHERIT",
    !!role.rolcanlogin && !role.rolsuper && !role.rolbypassrls && !role.rolcreatedb && !role.rolcreaterole && !role.rolinherit,
    `canlogin=${role.rolcanlogin} super=${role.rolsuper} bypassrls=${role.rolbypassrls} createdb=${role.rolcreatedb} createrole=${role.rolcreaterole} inherit=${role.rolinherit} connlimit=${role.rolconnlimit}`,
  );

  const { rows: mem } = await q(
    `select count(*)::int c from pg_auth_members m join pg_roles rr on rr.oid=m.member where rr.rolname=$1`,
    [APP_ROLE],
  );
  mark("role is a member of no other role", mem[0].c === 0, `memberships=${mem[0].c}`);

  const { rows: owned } = await q(
    `select count(*)::int c from pg_class c join pg_roles rr on rr.oid=c.relowner where rr.rolname=$1`,
    [APP_ROLE],
  );
  mark("role owns no relations", owned[0].c === 0, `owned=${owned[0].c}`);

  const schemaPrivs = [
    ["public", "USAGE", true],
    ["auth", "USAGE", true],
    ["drizzle", "USAGE", false],
    ["public", "CREATE", false],
    ["auth", "CREATE", false],
    ["drizzle", "CREATE", false],
  ];
  for (const [schema, priv, expected] of schemaPrivs) {
    const { rows } = await q(`select has_schema_privilege($1,$2,$3) as p`, [APP_ROLE, schema, priv]);
    mark(`schema ${schema} ${priv} = ${expected}`, rows[0].p === expected, `actual=${rows[0].p}`);
  }

  const rwTables = [...RLS_TABLES, ...RW_EXTRA];
  const dml = ["SELECT", "INSERT", "UPDATE", "DELETE"];
  const privCheck = async (schema, table, commands, expectedFor) => {
    for (const cmd of commands) {
      const { rows } = await q(`select has_table_privilege($1,$2,$3) as p`, [APP_ROLE, `${schema}.${table}`, cmd]);
      mark(`${schema}.${table} ${cmd} = ${expectedFor}`, rows[0].p === expectedFor, `actual=${rows[0].p}`);
    }
  };
  for (const t of rwTables) await privCheck("public", t, dml, true);
  for (const t of RO_EXTRA) {
    await privCheck("public", t, ["SELECT"], true);
    await privCheck("public", t, ["INSERT", "UPDATE", "DELETE"], false);
  }
  for (const t of AUTH_TABLES) await privCheck("auth", t, dml, true);

  log(ok ? "VERIFY ROLE: ALL CHECKS PASSED" : "VERIFY ROLE: FAILURES DETECTED");
  if (!ok) process.exitCode = 1;
}

// ---------------------------------------------------------------------------
// ISOLATION TEST (two synthetic organizations)
// ---------------------------------------------------------------------------
const ORG_A = "oeg-rls-test-a";
const ORG_B = "oeg-rls-test-b";
const ACCT_A = "11111111-1111-4111-8111-111111111111";
const ACCT_B = "22222222-2222-4222-8222-222222222222";
const DIV_A = "33333333-3333-4333-8333-333333333333";
const DIV_B = "44444444-4444-4444-8444-444444444444";

function parseAppUrl() {
  const raw = process.env[APP_URL_VAR];
  if (!raw) fail(`${APP_URL_VAR} is not set; run --provision-role first`);
  const parsed = new URL(raw);
  if (parsed.hostname !== REQUIRED_HOSTNAME) fail("app URL host is not the approved endpoint");
  return parsed.toString();
}

async function appClient() {
  const client = new Client({ connectionString: parseAppUrl(), connectionTimeoutMillis: 10000 });
  await client.connect();
  return client;
}

async function withTx(client, orgId, fn) {
  await client.query("BEGIN");
  try {
    if (orgId !== undefined) {
      await client.query("select set_config('app.current_organization_id', $1, true)", [orgId]);
    }
    const result = await fn();
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  }
}

const results = [];
function check(name, passed, detail) {
  results.push({ name, passed, detail });
  log(`  [${passed ? "PASS" : "FAIL"}] ${name}${detail ? ` — ${detail}` : ""}`);
}

async function seedTestData() {
  await q(
    `insert into auth.organizations (id, name, slug, created_at) values
       ($1,'OEG RLS Test A','oeg-rls-test-a', now()),
       ($2,'OEG RLS Test B','oeg-rls-test-b', now())
     on conflict (id) do nothing`,
    [ORG_A, ORG_B],
  );
  await q(
    `insert into public.crm_accounts (id, organization_id, account_type, name, account_status) values
       ($1,$2,'business','RLS Test Account A','prospect'),
       ($3,$4,'business','RLS Test Account B','prospect')
     on conflict (id) do nothing`,
    [ACCT_A, ORG_A, ACCT_B, ORG_B],
  );
  await q(
    `insert into public.divisions (id, organization_id, name, slug) values
       ($1,$2,'RLS Test Division A','rls-test-division-a'),
       ($3,$4,'RLS Test Division B','rls-test-division-b')
     on conflict (id) do nothing`,
    [DIV_A, ORG_A, DIV_B, ORG_B],
  );
}

async function cleanupTestData() {
  await q(`delete from public.crm_accounts where id in ($1,$2)`, [ACCT_A, ACCT_B]);
  await q(`delete from public.divisions where id in ($1,$2)`, [DIV_A, DIV_B]);
  await q(`delete from auth.organizations where id in ($1,$2)`, [ORG_A, ORG_B]);
}

async function isolationTest() {
  const preOrgs = (await q(`select count(*)::int c from auth.organizations where id in ($1,$2)`, [ORG_A, ORG_B])).rows[0].c;
  if (preOrgs > 0) {
    log("previous synthetic test data found; removing before re-seed");
    await cleanupTestData();
  }
  await seedTestData();
  log("seeded synthetic orgs A/B with one account each (owner connection)");

  const app = await appClient();

  try {
    // 1. Org A context sees only A
    const seenA = await withTx(app, ORG_A, () =>
      app.query("select id from public.crm_accounts where id in ($1,$2) order by id", [ACCT_A, ACCT_B]),
    );
    check("org A sees only its own account", seenA.rows.length === 1 && seenA.rows[0].id === ACCT_A);

    // 2. Org B context sees only B
    const seenB = await withTx(app, ORG_B, () =>
      app.query("select id from public.crm_accounts where id in ($1,$2) order by id", [ACCT_A, ACCT_B]),
    );
    check("org B sees only its own account", seenB.rows.length === 1 && seenB.rows[0].id === ACCT_B);

    // 3. Cross-org UPDATE blocked
    const upd = await withTx(app, ORG_A, () =>
      app.query("update public.crm_accounts set name='Hijacked' where id=$1", [ACCT_B]),
    );
    check("cross-org UPDATE affects 0 rows", upd.rowCount === 0, `rowCount=${upd.rowCount}`);

    // 4. Cross-org DELETE blocked
    const del = await withTx(app, ORG_A, () =>
      app.query("delete from public.crm_accounts where id=$1", [ACCT_B]),
    );
    check("cross-org DELETE affects 0 rows", del.rowCount === 0, `rowCount=${del.rowCount}`);

    // 5. INSERT under another org rejected
    let insertRejected = false;
    try {
      await withTx(app, ORG_A, () =>
        app.query(
          "insert into public.crm_accounts (id, organization_id, account_type, name) values ('55555555-5555-4555-8555-555555555555',$1,'business','Sneaky')",
          [ORG_B],
        ),
      );
    } catch (error) {
      insertRejected = error.code === "42501";
    }
    check("cross-org INSERT rejected (42501)", insertRejected);

    // 6. Reassigning a row into another org rejected
    let reassignRejected = false;
    try {
      await withTx(app, ORG_A, () =>
        app.query("update public.crm_accounts set organization_id=$1 where id=$2", [ORG_B, ACCT_A]),
      );
    } catch (error) {
      reassignRejected = error.code === "42501";
    }
    check("org reassignment UPDATE rejected (42501)", reassignRejected);

    // 7. Missing context fails closed (reads)
    await app.query("BEGIN");
    const noCtx = await app.query("select count(*)::int c from public.crm_accounts");
    await app.query("COMMIT");
    check("missing tenant context returns 0 rows", noCtx.rows[0].c === 0, `count=${noCtx.rows[0].c}`);

    // 8. Missing context fails closed (writes)
    let noCtxWriteRejected = false;
    try {
      await app.query("BEGIN");
      await app.query(
        "insert into public.crm_accounts (id, organization_id, account_type, name) values ('66666666-6666-4666-8666-666666666666',$1,'business','NoCtx')",
        [ORG_A],
      );
      await app.query("COMMIT");
    } catch (error) {
      noCtxWriteRejected = error.code === "42501";
      await app.query("ROLLBACK").catch(() => {});
    }
    check("missing tenant context write rejected (42501)", noCtxWriteRejected);

    // 9. Reused connection does not leak context (same client, sequential txns)
    const first = await withTx(app, ORG_A, () =>
      app.query("select count(*)::int c from public.crm_accounts"),
    );
    const second = await app.query("BEGIN");
    const secondCount = await app.query("select count(*)::int c from public.crm_accounts");
    await app.query("COMMIT");
    check(
      "reused connection does not leak tenant context",
      first.rows[0].c === 1 && secondCount.rows[0].c === 0,
      `orgA=${first.rows[0].c} after=${secondCount.rows[0].c}`,
    );
    void second;

    // 10. Other tenant tables enforce the same context
    const divSeen = await withTx(app, ORG_A, () =>
      app.query("select id from public.divisions where id in ($1,$2)", [DIV_A, DIV_B]),
    );
    check("divisions isolation holds", divSeen.rows.length === 1 && divSeen.rows[0].id === DIV_A);

    // 11. App role cannot read the migration bookkeeping schema
    let drizzleDenied = false;
    try {
      await app.query("select hash from drizzle.__drizzle_migrations limit 1");
    } catch (error) {
      drizzleDenied = error.code === "42501";
    }
    check("app role denied access to drizzle bookkeeping (42501)", drizzleDenied);

    // 12. App role can perform its required non-RLS workflow (auth tables + app_users)
    const who = await app.query("select current_user");
    check("app role is oeg_app", who.rows[0].current_user === APP_ROLE);
    const authRead = await app.query("select count(*)::int c from auth.organizations where id=$1", [ORG_A]);
    check("app role can read auth.organizations", authRead.rows[0].c === 1);
  } finally {
    await app.end();
  }

  await cleanupTestData();
  log("synthetic test data removed");

  const failed = results.filter((r) => !r.passed);
  log(`ISOLATION TEST: ${results.length - failed.length}/${results.length} passed`);
  if (failed.length) process.exitCode = 1;
}

try {
  if (mode === "inspect") await inspect();
  else if (mode === "provision-role") await provisionRole();
  else if (mode === "apply-rls") await applyRls();
  else if (mode === "verify-rls") await verifyRls();
  else if (mode === "verify-role") await verifyRole();
  else if (mode === "isolation-test") await isolationTest();
  else fail(`unknown mode: ${mode}`);
} finally {
  await admin.end();
}
