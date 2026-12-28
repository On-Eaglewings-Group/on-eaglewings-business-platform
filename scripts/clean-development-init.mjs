import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "pg";
import { config as loadDotEnv } from "dotenv";
import { CLEAN_DEVELOPMENT_TARGET as TARGET } from "../src/lib/db/database-url.ts";
import { assertEncryptedTransport, StagingMigrationError } from "./staging-migration-core.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
export const CLEAN_TABLES = [
  ...["users", "sessions", "accounts", "verifications", "organizations", "members", "invitations", "rate_limits"].map((name) => `auth.${name}`),
  ...["app_users", "audit_logs", "client_projects", "crm_account_relationships", "crm_accounts", "crm_contacts", "crm_notes", "divisions", "follow_ups", "opportunities", "permissions", "role_permissions", "roles", "user_roles"].map((name) => `public.${name}`),
].sort();
export const CLEAN_TENANT_TABLES = ["crm_accounts", "crm_contacts", "crm_notes", "crm_account_relationships", "divisions", "client_projects", "opportunities", "follow_ups", "audit_logs"];
const NULLABLE_TENANT_REFERENCE_CONSTRAINTS = new Map([
  ["client_projects_division_organization_fk", "foreign key (responsible_division_id, organization_id) references divisions(id, organization_id) on delete set null (responsible_division_id)"],
  ["opportunities_account_organization_fk", "foreign key (account_id, organization_id) references crm_accounts(id, organization_id) on delete set null (account_id)"],
  ["opportunities_division_organization_fk", "foreign key (division_id, organization_id) references divisions(id, organization_id) on delete set null (division_id)"],
  ["follow_ups_account_organization_fk", "foreign key (account_id, organization_id) references crm_accounts(id, organization_id) on delete set null (account_id)"],
]);

export function validateCleanTargetConfirmation(args, target = TARGET) {
  if (args["--confirm-project-id"] !== target.projectId || args["--confirm-branch-id"] !== target.branchId ||
      args["--confirm-branch-name"] !== target.branchName || args["--confirm-database"] !== target.database ||
      Number(args["--confirm-database-id"]) !== target.databaseId || args["--confirm-endpoint-id"] !== target.endpointId) {
    throw new StagingMigrationError("Explicit clean-development project, branch, database, and endpoint confirmation is required.");
  }
}

export function validateCleanOperatorUrl(raw, target = TARGET) {
  let url;
  try { url = new URL(raw); } catch { throw new StagingMigrationError("The clean-development operator URL is invalid."); }
  const ssl = url.searchParams.getAll("sslmode");
  const binding = url.searchParams.getAll("channel_binding");
  if (!["postgres:", "postgresql:"].includes(url.protocol) || url.hostname !== target.hostname ||
      url.pathname !== `/${target.database}` || decodeURIComponent(url.username) !== target.operatorRole || !url.password ||
      (url.port && url.port !== "5432") || url.hash || ssl.length !== 1 || ssl[0].toLowerCase() !== "verify-full" ||
      binding.length !== 1 || binding[0].toLowerCase() !== "require" ||
      [...url.searchParams.keys()].some((key) => !["sslmode", "channel_binding"].includes(key))) {
    throw new StagingMigrationError("The operator URL must match the exact clean-development endpoint, database, owner role, and verified TLS settings.");
  }
  return url.toString();
}

export function parseBaselineContract(sql, manifest) {
  const bytes = Buffer.byteLength(sql);
  const sha256 = createHash("sha256").update(sql).digest("hex");
  if (manifest?.baseline?.path !== "drizzle/baseline/full-schema-baseline.sql" || manifest.baseline.bytes !== bytes ||
      manifest.baseline.sha256 !== sha256 || manifest.baseline.createsLedger !== false || !sql.includes("CREATE SCHEMA IF NOT EXISTS \"auth\"")) {
    throw new StagingMigrationError("The clean baseline source does not match its exact checksum manifest.");
  }
  const constraints = new Map();
  for (const match of sql.matchAll(/\bCONSTRAINT\s+"([^"]+)"\s+(CHECK|FOREIGN\s+KEY|UNIQUE|PRIMARY\s+KEY)\b/gi)) {
    constraints.set(match[1], { type: match[2].toUpperCase().replace(/\s+/g, " "), validated: true });
  }
  for (const match of sql.matchAll(/\bconname\s*=\s*'([^']+)'/gi)) constraints.set(match[1], { type: "FOREIGN KEY", validated: true });
  for (const match of sql.matchAll(/\('(?:divisions|crm_accounts|crm_contacts|crm_notes|crm_account_relationships|client_projects|audit_logs)',\s*'([^']+)'\)/gi)) constraints.set(match[1], { type: "CHECK", validated: false });
  const indexes = new Set([...constraints].filter(([name, detail]) => ["PRIMARY KEY", "UNIQUE"].includes(detail.type) || /(?:_pk|_pkey|_key|_unique)$/.test(name)).map(([name]) => name));
  for (const match of sql.matchAll(/\bCREATE\s+(?:UNIQUE\s+)?INDEX\s+IF\s+NOT\s+EXISTS\s+"([^"]+)"/gi)) indexes.add(match[1]);
  const columns = new Set();
  for (const match of sql.matchAll(/CREATE TABLE IF NOT EXISTS "(auth|public)"\."([^"]+)"\s*\(([\s\S]*?)\n\);/gi)) {
    for (const line of match[3].split(/\r?\n/)) {
      const column = line.match(/^\s+"([^"]+)"\s+/);
      if (!column) continue;
      const remainder = line.slice(column[0].length).replace(/,\s*$/, "");
      const stop = remainder.search(/\s+(?:PRIMARY\s+KEY|DEFAULT|NOT\s+NULL|UNIQUE|GENERATED|REFERENCES|CHECK)\b/i);
      let type = (stop < 0 ? remainder : remainder.slice(0, stop)).trim().toLowerCase();
      type = type.replace(/^varchar\(/, "character varying(").replace(/^char\(/, "character(").replace(/^timestamp$/, "timestamp without time zone").replace(/\s*,\s*/g, ",");
      const required = /\bNOT\s+NULL\b|\bPRIMARY\s+KEY\b/i.test(remainder);
      const identity = /GENERATED\s+ALWAYS\s+AS\s+IDENTITY/i.test(remainder) ? "a" : /GENERATED\s+BY\s+DEFAULT\s+AS\s+IDENTITY/i.test(remainder) ? "d" : "";
      const hasDefault = Boolean(identity) || /\bDEFAULT\b/i.test(remainder);
      columns.add(`${match[1]}.${match[2]}.${column[1]}|${type}|${required ? "required" : "nullable"}|${identity}|${hasDefault ? "default" : "no-default"}`);
    }
    if (/\bPRIMARY KEY\b/i.test(match[3]) && !/\bCONSTRAINT\s+"[^"]+"\s+PRIMARY\s+KEY\b/i.test(match[3])) constraints.set(`${match[2]}_pkey`, { type: "PRIMARY KEY", validated: true });
  }
  for (const [name, detail] of constraints) if (["PRIMARY KEY", "UNIQUE"].includes(detail.type) || /(?:_pk|_pkey|_key|_unique)$/.test(name)) indexes.add(name);
  return { sha256, bytes, constraints: [...constraints].map(([name, detail]) => `${name}|${detail.type}|${detail.validated}`).sort(), indexes: [...indexes].sort(), columns: [...columns].sort() };
}

export function assertEmptyCleanDatabase(state, target = TARGET) {
  if (!state || state.database !== target.database || state.user !== target.operatorRole ||
      Math.floor(Number(state.serverVersionNum) / 10000) !== target.postgresMajor || state.databaseOwner !== target.operatorRole ||
      JSON.stringify(state.userSchemas) !== JSON.stringify(["public"]) || Number(state.relationCount) !== 0 ||
      Number(state.authSchemaCount) !== 0 || Number(state.drizzleSchemaCount) !== 0 || Number(state.ledgerCount) !== 0) {
    throw new StagingMigrationError("Clean-development preflight failed: target identity or empty-database state is not exact.");
  }
  return true;
}

export function assertInitializedSchema(state, expected) {
  const expectedRelations = [...CLEAN_TABLES, "public.audit_logs_id_seq"].sort();
  const expectedPolicies = CLEAN_TENANT_TABLES.flatMap((table) => ["select", "insert", "update", "delete"].map((command) => `${table}_tenant_${command}`)).sort();
  const failures = [];
  const exact = (name, actual, wanted) => { if (JSON.stringify(actual) !== JSON.stringify(wanted)) failures.push(name); };
  exact("schemas", [...(state?.schemas ?? [])].sort(), ["auth", "public"]);
  exact("relations", [...(state?.relations ?? [])].sort(), expectedRelations);
  exact("tables", [...(state?.tables ?? [])].sort(), CLEAN_TABLES);
  exact("constraints", [...(state?.constraints ?? [])].sort(), [...(expected?.constraints ?? [])].sort());
  exact("indexes", [...(state?.indexes ?? [])].sort(), [...(expected?.indexes ?? [])].sort());
  exact("columns", [...(state?.columns ?? [])].sort(), [...(expected?.columns ?? [])].sort());
  exact("policies", [...(state?.policies ?? [])].sort(), expectedPolicies);
  if (Number(state?.rlsEnabledForcedCount) !== CLEAN_TENANT_TABLES.length) failures.push("forced RLS table count");
  if (Number(state?.tenantPolicyCount) !== CLEAN_TENANT_TABLES.length * 4 || Number(state?.totalPolicyCount) !== CLEAN_TENANT_TABLES.length * 4 || Number(state?.policyDefinitionCount) !== CLEAN_TENANT_TABLES.length * 4) failures.push("policy count");
  if (Number(state?.wrongPolicyDefinitionCount) !== 0) failures.push("policy definitions");
  if (Number(state?.wrongRlsCount) !== 0) failures.push("RLS flags");
  if (Number(state?.wrongOwnerCount) !== 0) failures.push("object ownership");
  if (Number(state?.wrongDeleteActionCount) !== 0) failures.push("nullable tenant-reference delete actions");
  if (Number(state?.sequenceCount) !== 1) failures.push("identity sequence");
  if (Number(state?.ledgerCount) !== 0) failures.push("unexpected migration ledger");
  if (Number(state?.nonemptyTableCount) !== 0) failures.push("unexpected application rows");
  if (failures.length) throw new StagingMigrationError(`Post-initialization schema verification failed (${failures.join(", ")}); transaction must roll back.`);
  return true;
}

const EMPTY_QUERY = `SELECT current_database() AS database, current_user AS user,
 current_setting('server_version_num')::integer AS server_version_num, pg_get_userbyid(d.datdba) AS database_owner,
 (SELECT coalesce(array_agg(nspname ORDER BY nspname), ARRAY[]::name[]) FROM pg_namespace WHERE nspname <> 'information_schema' AND left(nspname,3) <> 'pg_') AS user_schemas,
 (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('public','auth','drizzle')) AS relation_count,
 (SELECT count(*) FROM pg_namespace WHERE nspname='auth') AS auth_schema_count,
 (SELECT count(*) FROM pg_namespace WHERE nspname='drizzle') AS drizzle_schema_count,
 (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='drizzle' AND c.relname='__drizzle_migrations') AS ledger_count,
 (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public') +
 (SELECT count(*) FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public' AND t.typtype IN ('d','e','r','m') AND t.typrelid=0) AS other_public_objects FROM pg_database d WHERE d.datname=current_database()`;

async function inspectEmpty(client) {
  const state = (await client.query(EMPTY_QUERY)).rows[0];
  if (Number(state.other_public_objects) !== 0) throw new StagingMigrationError("Clean-development preflight failed: unexpected public routines or types exist.");
  assertEmptyCleanDatabase(state);
}
async function inspectInitialized(client, expected) {
  const schemas = (await client.query("SELECT nspname AS name FROM pg_namespace WHERE nspname <> 'information_schema' AND left(nspname,3) <> 'pg_' ORDER BY 1")).rows.map((row) => row.name);
  const tables = (await client.query("SELECT n.nspname || '.' || c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE c.relkind IN ('r','p') AND n.nspname IN ('auth','public') ORDER BY 1")).rows.map((row) => row.name);
  const relations = (await client.query("SELECT n.nspname || '.' || c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE c.relkind IN ('r','p','S','v','m','f') AND n.nspname IN ('auth','public') ORDER BY 1")).rows.map((row) => row.name);
  const constraints = (await client.query("SELECT con.conname || '|' || CASE con.contype WHEN 'c' THEN 'CHECK' WHEN 'f' THEN 'FOREIGN KEY' WHEN 'p' THEN 'PRIMARY KEY' WHEN 'u' THEN 'UNIQUE' ELSE con.contype::text END || '|' || con.convalidated::text AS signature FROM pg_constraint con JOIN pg_class c ON c.oid=con.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('auth','public') ORDER BY 1")).rows.map((row) => row.signature);
  const nullableReferenceConstraints = (await client.query("SELECT con.conname AS name, pg_get_constraintdef(con.oid, true) AS definition FROM pg_constraint con JOIN pg_class c ON c.oid=con.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND con.conname = ANY($1::text[])", [[...NULLABLE_TENANT_REFERENCE_CONSTRAINTS.keys()]])).rows;
  const normalizeConstraint = (definition) => String(definition).toLowerCase().replaceAll('"', "").replaceAll("public.", "").replace(/\s+/g, " ").trim();
  const wrongDeleteActionCount = nullableReferenceConstraints.length !== NULLABLE_TENANT_REFERENCE_CONSTRAINTS.size || nullableReferenceConstraints.filter(({ name, definition }) => normalizeConstraint(definition) !== NULLABLE_TENANT_REFERENCE_CONSTRAINTS.get(name)).length;
  const indexes = (await client.query("SELECT indexname AS name FROM pg_indexes WHERE schemaname IN ('auth','public') ORDER BY 1")).rows.map((row) => row.name);
  const columns = (await client.query("SELECT n.nspname || '.' || c.relname || '.' || a.attname || '|' || pg_catalog.format_type(a.atttypid,a.atttypmod) || '|' || CASE WHEN a.attnotnull THEN 'required' ELSE 'nullable' END || '|' || a.attidentity || '|' || CASE WHEN d.adbin IS NULL AND a.attidentity='' THEN 'no-default' ELSE 'default' END AS signature FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace LEFT JOIN pg_attrdef d ON d.adrelid=c.oid AND d.adnum=a.attnum WHERE n.nspname IN ('auth','public') AND c.relkind IN ('r','p') AND a.attnum>0 AND NOT a.attisdropped ORDER BY 1")).rows.map((row) => row.signature);
  const rlsState = (await client.query("SELECT count(*) FILTER (WHERE n.nspname='public' AND c.relname=ANY($1::text[]) AND c.relrowsecurity AND c.relforcerowsecurity)::int AS expected_count, count(*) FILTER (WHERE (n.nspname='public' AND c.relname=ANY($1::text[]) AND NOT (c.relrowsecurity AND c.relforcerowsecurity)) OR ((n.nspname<>'public' OR c.relname<>ALL($1::text[])) AND (c.relrowsecurity OR c.relforcerowsecurity)))::int AS wrong_count FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('auth','public') AND c.relkind IN ('r','p')", [CLEAN_TENANT_TABLES])).rows[0];
  const rlsEnabledForcedCount = rlsState.expected_count;
  const policyState = (await client.query("SELECT policyname, tablename, cmd, permissive, roles, qual, with_check FROM pg_policies WHERE schemaname IN ('public','auth') ORDER BY policyname")).rows;
  const totalPolicyCount = policyState.length;
  const tenantPolicyCount = policyState.length;
  const policyDefinitionCount = policyState.length;
  const wrongPolicyDefinitionCount = policyState.filter((policy) => {
    const isSelectOrDelete = ["SELECT", "DELETE"].includes(policy.cmd);
    const isInsertOrUpdate = ["INSERT", "UPDATE"].includes(policy.cmd);
    const expectedExpression = (value) => String(value ?? "").toLowerCase().replaceAll('"', "").replaceAll("::text", "").replace(/\s/g, "") === "organization_id=current_setting('app.current_organization_id',true)";
    return policy.permissive !== "PERMISSIVE" || JSON.stringify(policy.roles) !== JSON.stringify(["public"]) ||
      policy.policyname !== `${policy.tablename}_tenant_${policy.cmd.toLowerCase()}` ||
      (isSelectOrDelete && !expectedExpression(policy.qual)) ||
      (isInsertOrUpdate && !expectedExpression(policy.with_check)) ||
      (["SELECT", "DELETE"].includes(policy.cmd) && policy.with_check !== null) || (policy.cmd === "INSERT" && policy.qual !== null) ||
      (policy.cmd === "UPDATE" && (!policy.qual?.includes("current_setting") || !policy.with_check?.includes("current_setting")));
  }).length;
  const sequenceCount = (await client.query("SELECT count(*)::int AS count FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='S' AND c.relname='audit_logs_id_seq'")).rows[0].count;
  const ledgerCount = (await client.query("SELECT count(*)::int AS count FROM pg_namespace n JOIN pg_class c ON c.relnamespace=n.oid WHERE n.nspname='drizzle' AND c.relname='__drizzle_migrations'")).rows[0].count;
  const nonemptyTableCount = (await client.query(CLEAN_TABLES.map((table, i) => `SELECT ${i} AS i, count(*) AS n FROM ${table}`).join(" UNION ALL "))).rows.filter((row) => BigInt(row.n) !== 0n).length;
  const wrongOwnerCount = (await client.query("SELECT count(*)::int AS count FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('auth','public') AND c.relkind IN ('r','p','S') AND pg_get_userbyid(c.relowner) <> current_user")).rows[0].count;
  const schemaOwnerMismatchCount = (await client.query("SELECT count(*)::int AS count FROM pg_namespace WHERE nspname IN ('auth','public') AND pg_get_userbyid(nspowner) <> current_user")).rows[0].count;
  assertInitializedSchema({ schemas, relations, tables, constraints, indexes, columns, policies: policyState.map((policy) => policy.policyname), rlsEnabledForcedCount, wrongRlsCount: rlsState.wrong_count, tenantPolicyCount, totalPolicyCount, policyDefinitionCount, wrongPolicyDefinitionCount, wrongOwnerCount: wrongOwnerCount + schemaOwnerMismatchCount, wrongDeleteActionCount, sequenceCount, ledgerCount, nonemptyTableCount }, expected);
}

function removeOuterTransaction(sql) {
  const start = sql.match(/\bBEGIN\s*;/i);
  const commits = [...sql.matchAll(/\bCOMMIT\s*;/gi)];
  if (!start || commits.length !== 1 || sql.slice(0, start.index).replace(/--[^\n]*(?:\n|$)/g, "").trim()) throw new StagingMigrationError("Baseline transaction wrapper is unexpected.");
  const commit = commits[0];
  if (sql.slice(commit.index + commit[0].length).replace(/--[^\n]*(?:\n|$)/g, "").trim()) throw new StagingMigrationError("Executable SQL follows the baseline transaction.");
  return `${sql.slice(0, start.index)}${sql.slice(start.index + start[0].length, commit.index)}`;
}

export async function runCleanDevelopmentInitialization({ mode, args, env = process.env, connect = (config) => new Client(config), cwd = process.cwd() }) {
  if (!["dry-run", "apply"].includes(mode)) throw new StagingMigrationError("Choose the explicit dry-run or apply mode.");
  validateCleanTargetConfirmation(args);
  if (mode === "apply" && args["--confirm-apply"] !== "CLEAN-DEVELOPMENT-ONLY") throw new StagingMigrationError("Apply requires --confirm-apply=CLEAN-DEVELOPMENT-ONLY.");
  const manifest = JSON.parse(await readFile(resolve(cwd, "drizzle/clean-development-manifest.json"), "utf8"));
  const baseline = await readFile(resolve(cwd, manifest.baseline.path), "utf8");
  const contract = parseBaselineContract(baseline, manifest);
  for (const key of ["projectId", "branchId", "branchName", "database", "databaseId", "endpointId", "hostname", "postgresMajor", "operatorRole", "runtimeRole"]) {
    if (manifest.target[key] !== TARGET[key]) throw new StagingMigrationError("Clean-development manifest target differs from the source allowlist.");
  }
  const raw = env.OEG_CLEAN_DEVELOPMENT_OPERATOR_DATABASE_URL;
  if (!raw) throw new StagingMigrationError("OEG_CLEAN_DEVELOPMENT_OPERATOR_DATABASE_URL is required for clean-development preflight.");
  const client = connect({ connectionString: validateCleanOperatorUrl(raw), ssl: { rejectUnauthorized: true } });
  try {
    await client.connect();
    assertEncryptedTransport(client.connection?.stream, TARGET.hostname);
    if (mode === "dry-run") { await inspectEmpty(client); return { mode, target: TARGET, baseline: contract, writes: false }; }
    await client.query("BEGIN");
    try {
      await inspectEmpty(client);
      await client.query(removeOuterTransaction(baseline));
      await inspectInitialized(client, contract);
      await client.query("COMMIT");
      return { mode, target: TARGET, baseline: contract, writes: true };
    } catch (error) { await client.query("ROLLBACK").catch(() => undefined); throw error; }
  } finally { await client.end(); }
}

async function main() {
  loadDotEnv({ path: resolve(root, ".env.local"), override: false });
  const [mode, ...rest] = process.argv.slice(2);
  const args = {};
  for (let i = 0; i < rest.length; i += 2) { if (!rest[i]?.startsWith("--") || !rest[i + 1] || args[rest[i]]) throw new StagingMigrationError("Target options require unique names and values."); args[rest[i]] = rest[i + 1]; }
  const result = await runCleanDevelopmentInitialization({ mode, args, cwd: root });
  console.log(`${result.mode} complete for pinned clean-development target; baseline sha256 ${result.baseline.sha256}; writes=${result.writes}.`);
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch((error) => { console.error(error instanceof Error ? error.message : "Clean initialization failed."); process.exitCode = 1; });
