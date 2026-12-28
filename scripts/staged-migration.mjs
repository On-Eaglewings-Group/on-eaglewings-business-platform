import { readFile } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "pg";
import { config as loadDotEnv } from "dotenv";
import { readMigrationFiles } from "drizzle-orm/migrator";
import {
  assertCanCreateLedgerSchema,
  assertExpectedRehearsalRoleMemberships,
  assertOwnerBootstrapCounts,
  assertSessionPreserved,
  assertTargetProfileManifest,
  assertEncryptedTransport,
  assertStagePrerequisites,
  assertStageAReconciliationLedgerAbsent,
  assertTargetConfirmation,
  assertMigrationNotApplied,
  comparePreservedState,
  executeMigrationBatch,
  expectedAppliedTags,
  expectedExecutionHistory,
  expectedStageTags,
  parseOperatorConnectionString,
  reconcileStageALedger,
  StagingMigrationError,
  STAGE_MIGRATIONS,
  STAGING_TARGET,
  selectedTargetProfile,
  sessionFingerprint,
  validateAppliedStageAEvidence,
  validateStageAAuthSchema,
  validateLedgerRows,
  verifyMigrationSources,
  verifiedTlsConnectionString,
} from "./staging-migration-core.mjs";
import { captureDatabaseState, LEGACY_PUBLIC_TABLES } from "./staging-database-state.mjs";
import {
  validateEquivalentStageAEvidence,
  validateInheritedEquivalentStageAEvidence,
} from "./stage-a-equivalent-adoption.mjs";

const manifestPath = resolve("drizzle/staging-migration-manifest.json");
const journalPath = resolve("drizzle/meta/_journal.json");
const migrationDir = resolve("drizzle");
const TENANT_TABLES = [
  "divisions",
  "crm_accounts",
  "crm_contacts",
  "crm_notes",
  "crm_account_relationships",
  "client_projects",
  "audit_logs",
  "opportunities",
  "follow_ups",
];
const OWNERSHIP_TABLES = TENANT_TABLES.slice(0, 7);
const AUTH_CORE_TABLES = [
  "accounts", "invitations", "members", "organizations", "sessions", "users", "verifications",
];
const INHERITED_STATE_KEYS = [
  "schemas", "schemaOwners", "tables", "columns", "constraints", "indexes", "policies",
  "authNonTableObjects", "roleAttributes", "databasePrivileges", "memberships", "schemaPrivileges",
  "tablePrivileges", "defaultPrivileges", "sequences", "sequencePrivileges", "migrationLedger",
  "publicTableCounts", "publicRowFingerprints", "rbacRecords", "rbacSha256", "authTableCounts",
  "authRowFingerprints", "authBootstrap",
];

function argsOf(args) {
  const result = { command: args[0] };
  const accepted = new Set([
    "--stage", "--confirm-stage", "--confirm-project-id", "--confirm-branch-id", "--baseline",
    "--ownership-review", "--project-classification-review", "--applied-evidence",
    "--equivalent-evidence", "--inherited-evidence",
    "--dry-run", "--apply-ledger-only",
  ]);
  for (let i = 1; i < args.length; i += 1) {
    const key = args[i];
    if (!accepted.has(key)) throw new StagingMigrationError(`Unsupported option: ${key}`);
    if (["--dry-run", "--apply-ledger-only"].includes(key)) {
      if (result[key]) throw new StagingMigrationError(`Option may only be supplied once: ${key}`);
      result[key] = true;
      continue;
    }
    if (result[key] || !args[i + 1] || args[i + 1].startsWith("--")) {
      throw new StagingMigrationError(`Option requires exactly one value: ${key}`);
    }
    result[key] = args[++i];
  }
  return result;
}

function comparePublicStateToBaseline(state, baseline) {
  const publicOnly = (rows) => rows.filter((row) => row.schema === "public");
  const pairs = [
    [publicOnly(state.tables), publicOnly(baseline.tables), "public relations"],
    [publicOnly(state.columns), publicOnly(baseline.columns), "public columns"],
    [publicOnly(state.constraints), publicOnly(baseline.constraints), "public constraints"],
    [publicOnly(state.indexes), publicOnly(baseline.indexes), "public indexes"],
    [publicOnly(state.policies), publicOnly(baseline.policies), "public policies"],
    [publicOnly(state.sequences), publicOnly(baseline.sequences), "public sequences"],
    [publicOnly(state.sequencePrivileges), publicOnly(baseline.sequencePrivileges), "public sequence privileges"],
    [state.roleAttributes, baseline.roleAttributes, "database role attributes"],
    [state.databasePrivileges, baseline.databasePrivileges, "database privileges"],
    [state.memberships, baseline.memberships, "role memberships"],
    [state.defaultPrivileges, baseline.defaultPrivileges, "default privileges"],
    [state.schemaPrivileges.filter((row) => row.schema === "public"), baseline.schemaPrivileges.filter((row) => row.schema === "public"), "public schema privileges"],
    [state.tablePrivileges.filter((row) => row.schema === "public"), baseline.tablePrivileges.filter((row) => row.schema === "public"), "public table privileges"],
  ];
  for (const [actual, expected, label] of pairs) {
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      throw new StagingMigrationError(`Stage A reconciliation differs from approved baseline: ${label}.`);
    }
  }
  const preserved = comparePreservedState(baseline, state);
  if (!preserved.ok) {
    throw new StagingMigrationError(`Stage A reconciliation preservation check failed: ${preserved.problems.join("; ")}.`);
  }
}

export function validateAppliedStageAState(state, baseline, { ledgerExpected, operatorRole } = {}) {
  validateInitialBaseline(baseline);
  const expectedSchemas = ledgerExpected ? ["auth", "drizzle", "public"] : ["auth", "public"];
  if (JSON.stringify(state.schemas) !== JSON.stringify(expectedSchemas)) {
    throw new StagingMigrationError("Stage A reconciliation found an unexpected schema inventory.");
  }
  comparePublicStateToBaseline(state, baseline);
  validateStageAAuthSchema(state);
  if (!ledgerExpected) {
    assertStageAReconciliationLedgerAbsent(state);
    return true;
  }

  const ledgerRelations = state.tables.filter((row) => row.schema === "drizzle");
  if (ledgerRelations.length !== 2 ||
      !ledgerRelations.some((row) => row.name === "__drizzle_migrations" && row.kind === "r" && row.owner === operatorRole) ||
      !ledgerRelations.some((row) => row.name === "__drizzle_migrations_id_seq" && row.kind === "S" && row.owner === operatorRole)) {
    throw new StagingMigrationError("The ledger-only transaction produced an unexpected Drizzle relation or owner.");
  }
  const ledgerColumns = state.columns.filter((row) => row.schema === "drizzle" && row.table_name === "__drizzle_migrations");
  const ledgerColumnMap = new Map(ledgerColumns.map((row) => [row.name, row]));
  const idColumn = ledgerColumnMap.get("id");
  const hashColumn = ledgerColumnMap.get("hash");
  const createdColumn = ledgerColumnMap.get("created_at");
  if (ledgerColumns.length !== 3 || idColumn?.type !== "integer" || idColumn.nullable ||
      !idColumn.default?.startsWith("nextval(") || hashColumn?.type !== "text" || hashColumn.nullable || hashColumn.default !== null ||
      createdColumn?.type !== "bigint" || !createdColumn.nullable || createdColumn.default !== null) {
    throw new StagingMigrationError("The Drizzle ledger table has an unexpected column definition.");
  }
  if (state.constraints.filter((row) => row.schema === "drizzle").length !== 1 ||
      !state.constraints.some((row) => row.schema === "drizzle" && row.table_name === "__drizzle_migrations" &&
        row.name === "__drizzle_migrations_pkey" && row.type === "p" && row.validated && row.definition.toLowerCase() === "primary key (id)") ||
      state.indexes.filter((row) => row.schema === "drizzle").length !== 1 ||
      !state.indexes.some((row) => row.schema === "drizzle" && row.name === "__drizzle_migrations_pkey" &&
        row.table_name === "__drizzle_migrations" && row.definition.toLowerCase().includes("using btree (id)"))) {
    throw new StagingMigrationError("The Drizzle ledger constraints or indexes are unexpected.");
  }
  const ledgerSequences = state.sequences.filter((row) => row.schema === "drizzle");
  if (ledgerSequences.length !== 1 || ledgerSequences[0].name !== "__drizzle_migrations_id_seq" ||
      ledgerSequences[0].owner !== operatorRole || ledgerSequences[0].owned_table_schema !== "drizzle" ||
      ledgerSequences[0].owned_table !== "__drizzle_migrations" || ledgerSequences[0].owned_column !== "id") {
    throw new StagingMigrationError("The Drizzle ledger sequence is unexpected.");
  }
  if (state.policies.some((row) => row.schema === "drizzle")) {
    throw new StagingMigrationError("The Drizzle ledger has unexpected row-level security policies.");
  }
  return true;
}

function assertManifestStages(manifest) {
  if (manifest?.format !== 1) throw new StagingMigrationError("The migration manifest format is unexpected.");
  assertTargetProfileManifest(manifest);
  if (JSON.stringify(manifest.executionStages) !== JSON.stringify(STAGE_MIGRATIONS)) {
    throw new StagingMigrationError("The staged execution map differs from the reviewed manifest.");
  }
}

async function loadMigrationSources() {
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  const journal = JSON.parse(await readFile(journalPath, "utf8"));
  assertManifestStages(manifest);
  const sqlByTag = {};
  for (const entry of journal.entries ?? []) {
    sqlByTag[entry.tag] = await readFile(resolve(migrationDir, `${entry.tag}.sql`), "utf8");
  }
  const verified = verifyMigrationSources(journal, manifest.entries, sqlByTag);
  const drizzleRead = readMigrationFiles({ migrationsFolder: migrationDir });
  if (drizzleRead.length !== verified.length) {
    throw new StagingMigrationError("Installed Drizzle migrator parsed a different number of migrations.");
  }
  const byTimestamp = new Map(drizzleRead.map((item) => [item.folderMillis, item]));
  const migrations = verified.map((entry) => {
    const parsed = byTimestamp.get(entry.when);
    if (!parsed || parsed.hash !== entry.sha256) {
      throw new StagingMigrationError(`Installed Drizzle checksum differs for ${entry.tag}.`);
    }
    return { ...entry, sql: parsed.sql };
  });
  return { manifest, journal, migrations };
}

function assertExternalReviewFile(path) {
  const resolvedPath = resolve(path);
  const rel = relative(process.cwd(), resolvedPath);
  const insideRepository = !isAbsolute(rel) && rel !== ".." && !rel.startsWith(`..${sep}`);
  if (insideRepository) throw new StagingMigrationError("Review artifacts and baseline snapshots must be outside the repository.");
  return resolvedPath;
}

function baselineState(snapshot) {
  if (
    snapshot?.format !== 1 ||
    snapshot.target?.projectId !== STAGING_TARGET.projectId ||
    snapshot.target?.branchId !== STAGING_TARGET.branchId ||
    snapshot.target?.hostname !== STAGING_TARGET.hostname ||
    snapshot.target?.database !== STAGING_TARGET.database ||
    snapshot.review?.approved !== true ||
    typeof snapshot.review?.reviewedBy !== "string" ||
    !snapshot.review.reviewedBy.trim() ||
    !Number.isFinite(Date.parse(snapshot.review?.reviewedAt ?? "")) ||
    !snapshot.state
  ) {
    throw new StagingMigrationError("A reviewed, target-matched rehearsal baseline snapshot is required for execution.");
  }
  return snapshot.state;
}

function validateInitialBaseline(state) {
  const publicTables = state.tables
    .filter((row) => row.schema === "public" && row.kind === "r")
    .map((row) => row.name)
    .sort();
  if (JSON.stringify(publicTables) !== JSON.stringify([...LEGACY_PUBLIC_TABLES].sort())) {
    throw new StagingMigrationError("The initial public table inventory is not the expected 12-table baseline.");
  }
  if (state.schemas.includes("auth") || state.schemas.includes("drizzle") || state.migrationLedger !== null) {
    throw new StagingMigrationError("The initial auth/drizzle schema or migration ledger state is unexpected.");
  }
  if (state.columns.some((column) => column.schema === "public" && column.name === "organization_id")) {
    throw new StagingMigrationError("The initial baseline already contains organization_id columns.");
  }
  if (state.policies.some((policy) => policy.schema === "public")) {
    throw new StagingMigrationError("The initial baseline unexpectedly has public RLS policies.");
  }
  if (Array.isArray(state.authNonTableObjects) && state.authNonTableObjects.length !== 0) {
    throw new StagingMigrationError("The initial baseline unexpectedly has auth routines, types, or triggers.");
  }
  if (state.tables.some((table) => table.schema === "public" && (table.rls_enabled || table.rls_forced))) {
    throw new StagingMigrationError("The initial baseline unexpectedly has RLS enabled or forced.");
  }
  return true;
}

function compareReviewedBaseline(baseline, current) {
  const keys = [
    "schemas", "schemaOwners", "tables", "columns", "constraints", "indexes", "policies",
    "roleAttributes", "databasePrivileges", "memberships", "schemaPrivileges", "tablePrivileges",
    "defaultPrivileges", "sequences", "sequencePrivileges", "migrationLedger", "publicTableCounts",
    "publicRowFingerprints", "rbacRecords", "rbacSha256",
  ];
  for (const key of keys) {
    if (JSON.stringify(baseline[key]) !== JSON.stringify(current[key])) {
      throw new StagingMigrationError(`Current rehearsal state differs from approved baseline: ${key}.`);
    }
  }
}

function compareInheritedReviewedState(reviewedState, currentState) {
  if (!reviewedState || INHERITED_STATE_KEYS.some((key) =>
    JSON.stringify(reviewedState[key]) !== JSON.stringify(currentState[key]))) {
    throw new StagingMigrationError("Live child state differs from the independently reviewed inherited-equivalent snapshot.");
  }
}

async function lockInheritedAuthState(client) {
  await client.query("LOCK TABLE auth.users, auth.organizations, auth.members, auth.sessions IN SHARE MODE");
}

async function verifyConnection(client, connectionString) {
  const parsed = parseOperatorConnectionString(connectionString);
  assertEncryptedTransport(client.connection.stream, parsed.hostname);
  const identity = (await client.query(
    `SELECT current_user AS role, current_database() AS database,
            current_setting('server_version_num') AS server_version_num`,
  )).rows[0];
  const serverVersion = Number(identity.server_version_num);
  if (
    identity.role !== decodeURIComponent(parsed.username) ||
    identity.role.toLowerCase() === "oeg_app" ||
    identity.database !== STAGING_TARGET.database ||
    !Number.isInteger(serverVersion) || serverVersion < 180000 || serverVersion >= 190000
  ) {
    throw new StagingMigrationError("Connected database role or database does not match the confirmed operator target.");
  }
  const capabilities = (await client.query(
    `SELECT current_user AS role,
            r.rolsuper AS superuser,
            has_database_privilege(current_user, current_database(), 'CREATE') AS can_create_schema,
            (SELECT count(*)::int FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
              WHERE n.nspname='public' AND c.relkind='r'
                AND NOT (c.relowner = (SELECT oid FROM pg_roles WHERE rolname=current_user)
                         OR pg_has_role(current_user, c.relowner, 'USAGE'))) AS unowned_public_tables,
            EXISTS (SELECT 1 FROM pg_roles WHERE rolname='oeg_app'
                     AND (rolsuper OR rolcreatedb OR rolcreaterole OR rolbypassrls)) AS app_role_privileged`,
  )).rows[0];
  if (capabilities.app_role_privileged) {
    throw new StagingMigrationError("oeg_app has unsafe role attributes; migration execution is blocked.");
  }
  return { identity, capabilities };
}

async function ownerBootstrapVerified(client) {
  const result = (await client.query(
    `SELECT
       (SELECT count(*)::int FROM auth.users) AS users,
       (SELECT count(*)::int FROM auth.organizations) AS organizations,
       (SELECT count(*)::int FROM auth.members m
          JOIN auth.users u ON u.id=m.user_id
          JOIN auth.organizations o ON o.id=m.organization_id
         WHERE u.email='oneaglewingsgroup@gmail.com'
           AND o.slug='oeg-office' AND m.role='owner') AS owner_memberships,
       (SELECT count(*)::int FROM auth.sessions) AS sessions`,
  )).rows[0];
  return assertOwnerBootstrapCounts(result, STAGING_TARGET.expectedOwnerSessions);
}

async function captureSessionPreservation(client, { lock = false } = {}) {
  if (lock) await client.query("LOCK TABLE auth.sessions IN SHARE MODE");
  const rows = (await client.query(
    `SELECT id, expires_at, token, created_at, updated_at, ip_address, user_agent,
            user_id, active_organization_id
       FROM auth.sessions ORDER BY id`,
  )).rows;
  return sessionFingerprint(rows);
}

async function ownershipReconciled(client, review) {
  if (!review || review.format !== 1 || review.target?.projectId !== STAGING_TARGET.projectId ||
      review.target?.branchId !== STAGING_TARGET.branchId || review.review?.approved !== true ||
      !review.review.reviewedBy?.trim() || !Number.isFinite(Date.parse(review.review.reviewedAt ?? ""))) return false;
  const reviewedTables = new Map((review.tables ?? []).map((row) => [row.name, row]));
  for (const table of OWNERSHIP_TABLES) {
    const result = (await client.query(
      `SELECT count(*)::int AS total,
              count(*) FILTER (WHERE organization_id IS NULL)::int AS nulls
         FROM public."${table}"`,
    )).rows[0];
    const evidence = reviewedTables.get(table);
    if (result.nulls !== 0 || !evidence || evidence.unresolvedRows !== 0 ||
        evidence.mappedRows !== result.total || typeof evidence.evidenceRef !== "string" || !evidence.evidenceRef.trim()) return false;
  }
  return true;
}

async function projectClassificationReady(client, state, review) {
  const projectColumns = new Set(state.columns
    .filter((column) => column.schema === "public" && column.table_name === "client_projects")
    .map((column) => column.name));
  const opportunitiesColumns = new Set(state.columns
    .filter((column) => column.schema === "public" && column.table_name === "opportunities")
    .map((column) => column.name));
  if (["project_type", "priority", "progress"].some((name) => projectColumns.has(name)) ||
      projectColumns.has("actual_expense") ||
      opportunitiesColumns.has("actual_revenue")) return false;
  const nullAccounts = (await client.query(
    `SELECT count(*)::int AS total,
            count(*) FILTER (WHERE client_account_id IS NULL)::int AS nulls
       FROM public.client_projects`,
  )).rows[0];
  return nullAccounts.nulls === 0 && review?.format === 1 &&
    review.target?.projectId === STAGING_TARGET.projectId &&
    review.target?.branchId === STAGING_TARGET.branchId &&
    review.review?.approved === true && review.review.reviewedBy?.trim() &&
    Number.isFinite(Date.parse(review.review.reviewedAt ?? "")) &&
    review.allLegacyProjectsAreClient === true &&
    review.projectCount === nullAccounts.total &&
    review.evidenceRef?.trim();
}

async function rlsInitialStateMatches(state) {
  const tables = state.tables.filter((table) => table.schema === "public" && TENANT_TABLES.includes(table.name));
  return tables.length === TENANT_TABLES.length &&
    tables.every((table) => !table.rls_enabled && !table.rls_forced) &&
    !state.policies.some((policy) => policy.schema === "public" && TENANT_TABLES.includes(policy.table_name));
}

export function validateStageBPreState(state) {
  const publicTables = state.tables.filter((row) => row.schema === "public" && row.kind === "r")
    .map((row) => row.name).sort();
  const authTables = state.tables.filter((row) => row.schema === "auth" && row.kind === "r")
    .map((row) => row.name).sort();
  if (JSON.stringify(publicTables) !== JSON.stringify([...LEGACY_PUBLIC_TABLES].sort()) ||
      JSON.stringify(authTables) !== JSON.stringify([...AUTH_CORE_TABLES].sort()) ||
      state.columns.some((column) => column.schema === "public" && column.name === "organization_id") ||
      state.tables.some((table) => table.schema === "public" && (table.rls_enabled || table.rls_forced)) ||
      state.policies.some((policy) => policy.schema === "public")) {
    throw new StagingMigrationError("Stage B starting catalog differs from the expected post-0000/pre-0001 state.");
  }
  assertExpectedRehearsalRoleMemberships(state.memberships);
  return true;
}

function validateStageDPreState(state) {
  const publicTables = state.tables.filter((row) => row.schema === "public" && row.kind === "r")
    .map((row) => row.name).sort();
  const expectedPublic = [...LEGACY_PUBLIC_TABLES, "opportunities", "follow_ups"].sort();
  const authTables = state.tables.filter((row) => row.schema === "auth" && row.kind === "r")
    .map((row) => row.name).sort();
  const expectedAuth = [...AUTH_CORE_TABLES, "rate_limits"].sort();
  const projectColumns = new Set(state.columns
    .filter((column) => column.schema === "public" && column.table_name === "client_projects")
    .map((column) => column.name));
  const opportunityColumns = new Set(state.columns
    .filter((column) => column.schema === "public" && column.table_name === "opportunities")
    .map((column) => column.name));
  if (JSON.stringify(publicTables) !== JSON.stringify(expectedPublic) ||
      JSON.stringify(authTables) !== JSON.stringify(expectedAuth) ||
      !["project_type", "priority", "progress"].every((name) => projectColumns.has(name)) ||
      !projectColumns.has("actual_expense") ||
      !opportunityColumns.has("actual_revenue") ||
      state.policies.some((policy) => policy.schema === "public")) {
    throw new StagingMigrationError("Stage D starting catalog differs from the expected post-0005/0006-pre-0004 state.");
  }
}

function runtimeRoleSafe(state) {
  const role = state.roleAttributes.find((item) => item.rolname === "oeg_app");
  const ownsTable = state.tables.some((table) => table.schema === "public" && table.owner === "oeg_app");
  const grantedRoles = new Set(["oeg_app"]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const membership of state.memberships) {
      if (grantedRoles.has(membership.member_role) && !grantedRoles.has(membership.granted_role)) {
        grantedRoles.add(membership.granted_role);
        changed = true;
      }
    }
  }
  const hasMembership = [...grantedRoles].some((name) => name !== "oeg_app");
  return Boolean(role?.rolcanlogin && !role.rolsuper && !role.rolcreatedb &&
    !role.rolcreaterole && !role.rolbypassrls && !ownsTable && !hasMembership);
}

async function assertStageReady(stage, client, state, appliedTags, reviews = {}) {
  if (state.authNonTableObjects?.length !== 0) {
    throw new StagingMigrationError("Unexpected auth routines, custom types, or triggers were found.");
  }
  const stateForCore = {
    appliedTags,
    initialBaselineMatches: true,
    ownerBootstrapVerified: ["B", "C", "D"].includes(stage) ? await ownerBootstrapVerified(client) : true,
    ownershipReconciled: ["C", "D"].includes(stage) ? await ownershipReconciled(client, reviews.ownership) : true,
    projectClassificationReady: stage === "C" ? await projectClassificationReady(client, state, reviews.projectClassification) : true,
    rlsInitialStateMatches: stage === "D" ? await rlsInitialStateMatches(state) : true,
    runtimeRoleSafe: stage === "D" ? runtimeRoleSafe(state) : true,
  };
  if (stage === "A") validateInitialBaseline(state);
  if (stage === "B") validateStageBPreState(state);
  if (stage === "D") validateStageDPreState(state);
  if (stage !== "A" && !state.schemas.includes("auth")) {
    throw new StagingMigrationError("The auth schema is missing before a later migration stage.");
  }
  assertStagePrerequisites(stage, stateForCore);
  const capabilities = (await client.query(
    `SELECT r.rolsuper AS superuser,
            has_database_privilege(current_user, current_database(), 'CREATE') AS can_create_schema,
            (SELECT count(*)::int FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
              WHERE n.nspname='public' AND c.relkind='r'
                AND NOT (c.relowner = (SELECT oid FROM pg_roles WHERE rolname=current_user)
                         OR pg_has_role(current_user, c.relowner, 'USAGE'))) AS unowned_public_tables
       FROM pg_roles r WHERE r.rolname=current_user`,
  )).rows[0];
  if (!capabilities || (!capabilities.superuser && !capabilities.can_create_schema) ||
      (!capabilities.superuser && capabilities.unowned_public_tables > 0)) {
    throw new StagingMigrationError("The connected operator lacks required rehearsal schema/table ownership privileges.");
  }
}

function hasColumn(state, schema, table, name, { nullable, type, defaultValue } = {}) {
  const column = state.columns.find((row) => row.schema === schema && row.table_name === table && row.name === name);
  return Boolean(column && (nullable === undefined || column.nullable === nullable) &&
    (type === undefined || column.type === type) &&
    (defaultValue === undefined || column.default === defaultValue));
}

function hasConstraint(state, table, name, { validated, definitionIncludes } = {}) {
  const constraint = state.constraints.find((row) => row.schema === "public" && row.table_name === table && row.name === name);
  const normalizedDefinition = constraint?.definition?.replace(/\s+/g, " ").trim().toLowerCase() ?? "";
  return Boolean(constraint && (validated === undefined || constraint.validated === validated) &&
    (definitionIncludes === undefined || (Array.isArray(definitionIncludes) ? definitionIncludes : [definitionIncludes])
      .every((part) => normalizedDefinition.includes(part.toLowerCase()))));
}

export function assertRuntimeRateLimitPrivileges(state) {
  const tableRows = state.tablePrivileges.filter((row) =>
    row.schema === "auth" && row.table_name === "rate_limits" && row.grantee === "oeg_app");
  if (tableRows.length !== 1 || tableRows[0].select !== true || tableRows[0].insert !== true ||
      tableRows[0].update !== true || tableRows[0].delete !== true || tableRows[0].truncate !== false ||
      tableRows[0].references !== false || tableRows[0].trigger !== false ||
      tableRows[0].select_grantable !== false || tableRows[0].insert_grantable !== false ||
      tableRows[0].update_grantable !== false || tableRows[0].delete_grantable !== false ||
      tableRows[0].truncate_grantable !== false || tableRows[0].references_grantable !== false ||
      tableRows[0].trigger_grantable !== false) {
    throw new StagingMigrationError("0003 verification failed: oeg_app lacks the exact required auth.rate_limits DML privileges.");
  }
  const appPublicSequenceRows = state.sequencePrivileges.filter((row) =>
    row.schema === "public" && row.grantee === "oeg_app");
  if (appPublicSequenceRows.length !== 1 || appPublicSequenceRows[0].name !== "audit_logs_id_seq" ||
      appPublicSequenceRows[0].usage !== true || appPublicSequenceRows[0].select !== true ||
      appPublicSequenceRows[0].update !== false || appPublicSequenceRows[0].usage_grantable !== false ||
      appPublicSequenceRows[0].select_grantable !== false || appPublicSequenceRows[0].update_grantable !== false) {
    throw new StagingMigrationError("0003 verification failed: oeg_app public sequence privileges are missing or excessive.");
  }
  if (state.sequencePrivileges.some((row) => row.grantee === "oeg_app" && row.schema !== "public" &&
      (row.usage || row.select || row.update || row.usage_grantable || row.select_grantable || row.update_grantable))) {
    throw new StagingMigrationError("0003 verification failed: oeg_app has unexpected non-public sequence privileges.");
  }
  return true;
}

export function assertMigrationResult(tag, state) {
  if (tag === "0000_common_gauntlet") {
    const authTables = state.tables.filter((row) => row.schema === "auth" && row.kind === "r").map((row) => row.name).sort();
    if (JSON.stringify(authTables) !== JSON.stringify([...AUTH_CORE_TABLES].sort())) {
      throw new StagingMigrationError("0000 verification failed: Better Auth core table inventory is wrong.");
    }
    const authColumns = {
      users: { id: "text", name: "text", email: "text", email_verified: "boolean", image: "text", created_at: "timestamp without time zone", updated_at: "timestamp without time zone" },
      accounts: { id: "text", account_id: "text", provider_id: "text", user_id: "text", access_token: "text", refresh_token: "text", id_token: "text", access_token_expires_at: "timestamp without time zone", refresh_token_expires_at: "timestamp without time zone", scope: "text", password: "text", created_at: "timestamp without time zone", updated_at: "timestamp without time zone" },
      sessions: { id: "text", expires_at: "timestamp without time zone", token: "text", created_at: "timestamp without time zone", updated_at: "timestamp without time zone", ip_address: "text", user_agent: "text", user_id: "text", active_organization_id: "text" },
      verifications: { id: "text", identifier: "text", value: "text", expires_at: "timestamp without time zone", created_at: "timestamp without time zone", updated_at: "timestamp without time zone" },
      organizations: { id: "text", name: "text", slug: "text", logo: "text", created_at: "timestamp without time zone", metadata: "text" },
      members: { id: "text", organization_id: "text", user_id: "text", role: "text", created_at: "timestamp without time zone" },
      invitations: { id: "text", organization_id: "text", email: "text", role: "text", status: "text", expires_at: "timestamp without time zone", created_at: "timestamp without time zone", inviter_id: "text" },
    };
    for (const [table, columns] of Object.entries(authColumns)) {
      if (Object.entries(columns).some(([name, type]) => !hasColumn(state, "auth", table, name, { type }))) {
        throw new StagingMigrationError(`0000 verification failed: auth.${table} is incompatible.`);
      }
    }
    const requiredAuthColumns = {
      users: ["id", "name", "email", "email_verified", "created_at", "updated_at"],
      accounts: ["id", "account_id", "provider_id", "user_id", "created_at", "updated_at"],
      sessions: ["id", "expires_at", "token", "created_at", "updated_at", "user_id"],
      verifications: ["id", "identifier", "value", "expires_at", "created_at", "updated_at"],
      organizations: ["id", "name", "slug", "created_at"],
      members: ["id", "organization_id", "user_id", "role", "created_at"],
      invitations: ["id", "organization_id", "email", "status", "expires_at", "created_at", "inviter_id"],
    };
    for (const [table, names] of Object.entries(requiredAuthColumns)) {
      if (names.some((name) => !hasColumn(state, "auth", table, name, { nullable: false }))) {
        throw new StagingMigrationError(`0000 verification failed: auth.${table} nullability differs.`);
      }
    }
    for (const [table, name, defaultValue] of [
      ["users", "email_verified", "false"],
      ["users", "created_at", "now()"],
      ["accounts", "created_at", "now()"],
      ["sessions", "created_at", "now()"],
      ["verifications", "created_at", "now()"],
      ["members", "role", "'member'::text"],
      ["members", "created_at", "now()"],
      ["invitations", "status", "'pending'::text"],
      ["invitations", "created_at", "now()"],
    ]) {
      if (!hasColumn(state, "auth", table, name, { defaultValue })) {
        throw new StagingMigrationError(`0000 verification failed: auth.${table}.${name} default differs.`);
      }
    }
    const authConstraints = [
      ["users", "users_pkey"], ["users", "users_email_unique"],
      ["sessions", "sessions_pkey"], ["sessions", "sessions_token_unique"],
      ["accounts", "accounts_pkey"], ["verifications", "verifications_pkey"],
      ["organizations", "organizations_pkey"], ["organizations", "organizations_slug_unique"],
      ["members", "members_pkey"], ["invitations", "invitations_pkey"],
    ];
    if (authConstraints.some(([table, name]) => !hasConstraint(state, table, name))) {
      throw new StagingMigrationError("0000 verification failed: Better Auth primary or unique constraints are missing.");
    }
    const authForeignKeys = [
      ["accounts", "accounts_user_id_users_id_fk"],
      ["invitations", "invitations_organization_id_organizations_id_fk"],
      ["invitations", "invitations_inviter_id_users_id_fk"],
      ["members", "members_organization_id_organizations_id_fk"],
      ["members", "members_user_id_users_id_fk"],
      ["sessions", "sessions_user_id_users_id_fk"],
    ];
    const authIndexes = [
      "accounts_userId_idx", "invitations_organizationId_idx", "invitations_email_idx",
      "members_organizationId_idx", "members_userId_idx", "sessions_userId_idx",
      "verifications_identifier_idx",
    ];
    if (authForeignKeys.some(([table, name]) => !hasConstraint(state, table, name)) ||
        authIndexes.some((name) => !state.indexes.some((index) => index.schema === "auth" && index.name === name))) {
      throw new StagingMigrationError("0000 verification failed: Better Auth foreign keys or indexes are missing.");
    }
    return;
  }
  if (tag === "0001_organization_scope") {
    for (const table of OWNERSHIP_TABLES) {
      if (!hasColumn(state, "public", table, "organization_id", { nullable: true }) ||
          !hasConstraint(state, table, `${table}_organization_id_required_check`, { validated: false })) {
        throw new StagingMigrationError(`0001 verification failed for ${table}.`);
      }
    }
    const required = [
      ["divisions", "divisions_organization_id_organizations_id_fk"],
      ["crm_accounts", "crm_accounts_organization_id_organizations_id_fk"],
      ["crm_contacts", "crm_contacts_organization_id_organizations_id_fk"],
      ["crm_notes", "crm_notes_organization_id_organizations_id_fk"],
      ["crm_account_relationships", "crm_account_relationships_organization_id_organizations_id_fk"],
      ["client_projects", "client_projects_organization_id_organizations_id_fk"],
      ["audit_logs", "audit_logs_organization_id_organizations_id_fk"],
      ["crm_accounts", "crm_accounts_id_organization_id_unique"],
      ["divisions", "divisions_id_organization_id_unique"],
      ["crm_contacts", "crm_contacts_account_organization_fk"],
      ["crm_notes", "crm_notes_account_organization_fk"],
      ["crm_account_relationships", "crm_account_relationships_account_organization_fk"],
      ["client_projects", "client_projects_account_organization_fk"],
      ["client_projects", "client_projects_division_organization_fk"],
    ];
    const requiredIndexes = OWNERSHIP_TABLES.map((table) => `${table}_organization_id_index`);
    if (required.some(([table, name]) => !hasConstraint(state, table, name)) ||
        !hasConstraint(state, "client_projects", "client_projects_division_organization_fk", {
          definitionIncludes: [
            "foreign key (responsible_division_id, organization_id)",
            "references public.divisions(id, organization_id)",
            "on delete set null (responsible_division_id)",
          ],
        }) ||
        requiredIndexes.some((name) => !state.indexes.some((index) => index.schema === "public" && index.name === name))) {
      throw new StagingMigrationError("0001 verification failed: tenant keys or constraints are missing.");
    }
    return;
  }
  if (tag === "0002_opportunities_and_follow_ups") {
    for (const table of ["opportunities", "follow_ups"]) {
      if (!state.tables.some((row) => row.schema === "public" && row.name === table && row.kind === "r") ||
          !hasColumn(state, "public", table, "organization_id", { nullable: false, type: "text" }) ||
          !hasConstraint(state, table, `${table}_pkey`) ||
          !hasConstraint(state, table, `${table}_organization_id_fkey`) ||
          !hasConstraint(state, table, `${table}_organization_id_required_check`)) {
        throw new StagingMigrationError(`0002 verification failed for ${table}.`);
      }
    }
    for (const [table, name, definitionIncludes] of [
      ["opportunities", "opportunities_id_organization_id_unique"],
      ["opportunities", "opportunities_account_organization_fk", [
        "foreign key (account_id, organization_id)", "references public.crm_accounts(id, organization_id)", "on delete set null (account_id)",
      ]],
      ["opportunities", "opportunities_division_organization_fk", [
        "foreign key (division_id, organization_id)", "references public.divisions(id, organization_id)", "on delete set null (division_id)",
      ]],
      ["follow_ups", "follow_ups_id_organization_id_unique", undefined],
      ["follow_ups", "follow_ups_account_organization_fk", [
        "foreign key (account_id, organization_id)", "references public.crm_accounts(id, organization_id)", "on delete set null (account_id)",
      ]],
    ]) {
      if (!hasConstraint(state, table, name, { definitionIncludes })) {
        throw new StagingMigrationError(`0002 verification failed: ${name} is missing.`);
      }
    }
    return;
  }
  if (tag === "0003_auth_rate_limits") {
    if (!state.tables.some((row) => row.schema === "auth" && row.name === "rate_limits") ||
        !hasColumn(state, "auth", "rate_limits", "last_request", { type: "bigint" })) {
      throw new StagingMigrationError("0003 verification failed: auth.rate_limits is incompatible.");
    }
    assertRuntimeRateLimitPrivileges(state);
    return;
  }
  if (tag === "0005_project_tracking_and_actual_revenue") {
    const fields = ["project_type", "priority", "progress"];
    if (fields.some((name) => !hasColumn(state, "public", "client_projects", name)) ||
        !hasColumn(state, "public", "opportunities", "actual_revenue", { type: "numeric(14,2)" }) ||
        !hasConstraint(state, "client_projects", "client_projects_project_type_account_check") ||
        !hasConstraint(state, "opportunities", "opportunities_actual_revenue_check")) {
      throw new StagingMigrationError("0005 verification failed: project/revenue schema is incomplete.");
    }
    return;
  }
  if (tag === "0006_project_actual_expenses") {
    if (!hasColumn(state, "public", "client_projects", "actual_expense", { type: "numeric(14,2)" }) ||
        !hasConstraint(state, "client_projects", "client_projects_actual_expense_check")) {
      throw new StagingMigrationError("0006 verification failed: project expense tracking is incomplete.");
    }
    return;
  }
  if (tag === "0004_rls_tenant_isolation") {
    for (const table of TENANT_TABLES) {
      const relation = state.tables.find((row) => row.schema === "public" && row.name === table && row.kind === "r");
      const policies = state.policies.filter((row) => row.schema === "public" && row.table_name === table);
      const commands = policies.map((row) => row.cmd).sort();
      if (!relation?.rls_enabled || !relation.rls_forced || policies.length !== 4 ||
          JSON.stringify(commands) !== JSON.stringify(["DELETE", "INSERT", "SELECT", "UPDATE"])) {
        throw new StagingMigrationError(`0004 verification failed for ${table}.`);
      }
      for (const policy of policies) {
        const expectedName = `${table}_tenant_${policy.cmd.toLowerCase()}`;
        const policyExpression = [policy.qual, policy.with_check].filter(Boolean).join(" ");
        const expressionCorrect = policyExpression.includes("organization_id") &&
          policyExpression.includes("app.current_organization_id") &&
          policyExpression.includes("current_setting");
        const checkPlacementCorrect = policy.cmd === "INSERT"
          ? !policy.qual && Boolean(policy.with_check)
          : policy.cmd === "UPDATE"
            ? Boolean(policy.qual) && Boolean(policy.with_check)
            : Boolean(policy.qual) && !policy.with_check;
        if (policy.name !== expectedName || !expressionCorrect || !checkPlacementCorrect ||
            JSON.stringify(policy.roles) !== JSON.stringify(["public"])) {
          throw new StagingMigrationError(`0004 policy definition verification failed for ${table}.`);
        }
      }
    }
    return;
  }
  throw new StagingMigrationError(`No post-migration verifier exists for ${tag}.`);
}

async function ledgerState(client, tableExists) {
  if (!tableExists) return null;
  return (await client.query(
    `SELECT id, hash, created_at FROM drizzle.__drizzle_migrations ORDER BY id`,
  )).rows;
}

async function ensureLedger(client) {
  await client.query("CREATE SCHEMA IF NOT EXISTS drizzle");
  await client.query(`CREATE TABLE IF NOT EXISTS drizzle.__drizzle_migrations (
    id SERIAL PRIMARY KEY,
    hash text NOT NULL,
    created_at bigint
  )`);
}

async function runStage({ stage, client, migrations, baseline, reviews }) {
  await client.query("BEGIN");
  const verifiedTags = [];
  try {
    await client.query("SELECT pg_advisory_xact_lock(74120311, 42)");
    const preserveSessions = ["B", "C", "D"].includes(stage)
      ? await captureSessionPreservation(client, { lock: true })
      : null;
    const beforeState = await captureDatabaseState(client);
    if (stage === "A") {
      compareReviewedBaseline(baseline, beforeState);
      validateInitialBaseline(beforeState);
      const { capabilities } = await verifyConnection(client, process.env.OEG_STAGING_DATABASE_URL);
      if (!capabilities.superuser && !capabilities.can_create_schema) {
        throw new StagingMigrationError("Stage A requires database CREATE privilege to establish Drizzle migration bookkeeping.");
      }
      await ensureLedger(client);
    } else {
      const ledger = await ledgerState(client, Boolean(beforeState.migrationLedger));
      validateLedgerRows(ledger ?? [], migrations, expectedExecutionHistory(stage));
      await assertStageReady(stage, client, beforeState, expectedAppliedTags(stage), reviews);
    }

    const preserved = comparePreservedState(baseline, beforeState);
    if (!preserved.ok) throw new StagingMigrationError(`Pre-stage preservation check failed: ${preserved.problems.join("; ")}.`);

    const stageMigrations = expectedStageTags(stage).map((tag) => {
      const migration = migrations.find((item) => item.tag === tag);
      if (!migration) throw new StagingMigrationError(`Stage manifest lacks ${tag}.`);
      return migration;
    });
    await executeMigrationBatch({
      client,
      migrations: stageMigrations,
      assertNotApplied: async (migration) => {
        const existing = await client.query(
          `SELECT id, hash, created_at FROM drizzle.__drizzle_migrations WHERE created_at=$1 OR hash=$2`,
          [migration.when, migration.sha256],
        );
        assertMigrationNotApplied(existing.rows, migration);
      },
      verify: async (migration) => {
        const afterMigration = await captureDatabaseState(client);
        assertMigrationResult(migration.tag, afterMigration);
        return afterMigration;
      },
      preserve: async (migration, afterMigration) => {
        const preservation = comparePreservedState(baseline, afterMigration);
        if (!preservation.ok) {
          throw new StagingMigrationError(`Post-migration preservation check failed for ${migration.tag}: ${preservation.problems.join("; ")}.`);
        }
      },
      record: async (migration) => {
        await client.query(
          `INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES ($1, $2)`,
          [migration.sha256, migration.when],
        );
        verifiedTags.push({ tag: migration.tag, checksumPrefix: migration.sha256.slice(0, 12) });
      },
    });
    const afterStage = await captureDatabaseState(client);
    if (preserveSessions) {
      const afterSessions = await captureSessionPreservation(client);
      assertSessionPreserved(preserveSessions, afterSessions);
    }
    const expectedHistory = expectedExecutionHistory(stage, { after: true });
    validateLedgerRows(afterStage.migrationLedger ?? [], migrations, expectedHistory);
    const finalPreservation = comparePreservedState(baseline, afterStage);
    if (!finalPreservation.ok) throw new StagingMigrationError(`Stage preservation check failed: ${finalPreservation.problems.join("; ")}.`);
    await client.query("COMMIT");
    for (const { tag, checksumPrefix } of verifiedTags) {
      process.stdout.write(`Committed and verified ${tag} (sha256 ${checksumPrefix}…).\n`);
    }
    return afterStage;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  }
}

async function main() {
  const options = argsOf(process.argv.slice(2));
  if (!["preflight", "run", "reconcile-applied", "reconcile-equivalent", "validate-inherited-evidence", "adopt-inherited"].includes(options.command)) {
    throw new StagingMigrationError("Use `preflight`, `run --stage A|B|C|D`, `reconcile-applied`, `reconcile-equivalent`, `validate-inherited-evidence`, or `adopt-inherited`.");
  }
  assertTargetConfirmation({
    projectId: options["--confirm-project-id"],
    branchId: options["--confirm-branch-id"],
  });
  if (options.command === "run" &&
      (!options["--stage"] || options["--confirm-stage"] !== options["--stage"])) {
    throw new StagingMigrationError("Execution requires one explicit --stage and matching --confirm-stage.");
  }
  if (options["--confirm-stage"] && options["--confirm-stage"] !== options["--stage"]) {
    throw new StagingMigrationError("--confirm-stage must match --stage.");
  }
  if (options.command === "run" && !options["--baseline"]) {
    throw new StagingMigrationError("Execution requires a reviewed baseline snapshot path.");
  }
  if (options.command === "preflight" && !options["--baseline"]) {
    throw new StagingMigrationError("Preflight requires the reviewed read-only rehearsal baseline snapshot.");
  }
  if (["C", "D"].includes(options["--stage"]) && !options["--ownership-review"]) {
    throw new StagingMigrationError("Stages C and D require an external, approved ownership-mapping evidence file.");
  }
  if (options["--stage"] === "C" && !options["--project-classification-review"]) {
    throw new StagingMigrationError("Stage C requires an external, approved legacy-project classification evidence file.");
  }
  if (options.command === "reconcile-applied") {
    if (options["--stage"] || options["--confirm-stage"] || options["--ownership-review"] ||
        options["--project-classification-review"] || options["--inherited-evidence"] || !options["--baseline"] || !options["--applied-evidence"] ||
        Boolean(options["--dry-run"]) === Boolean(options["--apply-ledger-only"])) {
      throw new StagingMigrationError("Reconciliation requires --baseline, --applied-evidence, and exactly one of --dry-run or --apply-ledger-only.");
    }
    if (selectedTargetProfile === "dashboard-schema-rehearsal") {
      throw new StagingMigrationError("The child branch cannot use exact-applied reconciliation; use the distinct inherited-equivalent evidence path.");
    }
  } else if (options.command === "reconcile-equivalent") {
    if (options["--stage"] || options["--confirm-stage"] || options["--baseline"] || options["--applied-evidence"] ||
        options["--inherited-evidence"] || options["--ownership-review"] || options["--project-classification-review"] || !options["--equivalent-evidence"] ||
        !options["--dry-run"] || options["--apply-ledger-only"]) {
      throw new StagingMigrationError("Equivalent-state review requires only --equivalent-evidence and --dry-run; it never has an apply mode.");
    }
    if (selectedTargetProfile === "dashboard-schema-rehearsal") {
      throw new StagingMigrationError("The older equivalent-state evidence format is not valid for the dashboard-schema child; use adopt-inherited.");
    }
  } else if (options.command === "adopt-inherited") {
    if (selectedTargetProfile !== "dashboard-schema-rehearsal" || options["--stage"] || options["--confirm-stage"] ||
        options["--baseline"] || options["--applied-evidence"] || options["--equivalent-evidence"] ||
        options["--ownership-review"] || options["--project-classification-review"] || !options["--inherited-evidence"] ||
        Boolean(options["--dry-run"]) === Boolean(options["--apply-ledger-only"])) {
      throw new StagingMigrationError("Inherited adoption requires the dashboard-schema profile, --inherited-evidence, and exactly one of --dry-run or --apply-ledger-only.");
    }
  } else if (options.command === "validate-inherited-evidence") {
    if (selectedTargetProfile !== "dashboard-schema-rehearsal" || options["--stage"] || options["--confirm-stage"] ||
        options["--baseline"] || options["--applied-evidence"] || options["--equivalent-evidence"] ||
        options["--ownership-review"] || options["--project-classification-review"] || !options["--inherited-evidence"] ||
        !options["--dry-run"] || options["--apply-ledger-only"]) {
      throw new StagingMigrationError("File-only inherited evidence validation requires the child profile, --inherited-evidence, and --dry-run only.");
    }
  } else if (options["--applied-evidence"] || options["--equivalent-evidence"] || options["--inherited-evidence"] ||
      options["--dry-run"] || options["--apply-ledger-only"]) {
    throw new StagingMigrationError("Reconciliation-only options cannot be used with preflight or run.");
  }

  if (options.command === "reconcile-equivalent") {
    const { migrations } = await loadMigrationSources();
    const path = assertExternalReviewFile(options["--equivalent-evidence"]);
    const evidence = JSON.parse(await readFile(path, "utf8"));
    const migration = migrations.find((item) => item.tag === "0000_common_gauntlet");
    if (!migration) throw new StagingMigrationError("Stage A migration source is missing from the verified package.");
    const result = validateEquivalentStageAEvidence(evidence, migration);
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return;
  }

  if (options.command === "validate-inherited-evidence") {
    const { migrations } = await loadMigrationSources();
    const path = assertExternalReviewFile(options["--inherited-evidence"]);
    const evidence = JSON.parse(await readFile(path, "utf8"));
    const migration = migrations.find((item) => item.tag === "0000_common_gauntlet");
    if (!migration) throw new StagingMigrationError("Stage A migration source is missing from the verified package.");
    const result = validateInheritedEquivalentStageAEvidence(evidence, migration, { targetProfile: STAGING_TARGET });
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return;
  }

  let inheritedAdoption;
  let inheritedMigration;
  if (options.command === "adopt-inherited") {
    const { migrations } = await loadMigrationSources();
    const path = assertExternalReviewFile(options["--inherited-evidence"]);
    inheritedAdoption = JSON.parse(await readFile(path, "utf8"));
    inheritedMigration = migrations.find((item) => item.tag === "0000_common_gauntlet");
    if (!inheritedMigration) throw new StagingMigrationError("Stage A migration source is missing from the verified package.");
    validateInheritedEquivalentStageAEvidence(inheritedAdoption, inheritedMigration, { targetProfile: STAGING_TARGET });
  }

  loadDotEnv({ path: resolve(".env.local"), override: false });
  const connectionString = process.env.OEG_STAGING_DATABASE_URL;
  if (!connectionString) throw new StagingMigrationError("OEG_STAGING_DATABASE_URL is required; the app-role URL is never used for migration operations.");
  parseOperatorConnectionString(connectionString);
  const { migrations } = await loadMigrationSources();
  const baselineSnapshot = options["--baseline"]
    ? JSON.parse(await readFile(assertExternalReviewFile(options["--baseline"]), "utf8"))
    : null;
  const baseline = baselineSnapshot ? baselineState(baselineSnapshot) : null;
  const appliedEvidence = options["--applied-evidence"]
    ? JSON.parse(await readFile(assertExternalReviewFile(options["--applied-evidence"]), "utf8"))
    : null;
  const reviews = {
    ownership: options["--ownership-review"]
      ? JSON.parse(await readFile(assertExternalReviewFile(options["--ownership-review"]), "utf8"))
      : null,
    projectClassification: options["--project-classification-review"]
      ? JSON.parse(await readFile(assertExternalReviewFile(options["--project-classification-review"]), "utf8"))
      : null,
  };

  const client = new Client({ connectionString: verifiedTlsConnectionString(connectionString), connectionTimeoutMillis: 12000 });
  await client.connect();
  try {
    const { identity, capabilities } = await verifyConnection(client, connectionString);
    if (options.command === "adopt-inherited") {
      assertCanCreateLedgerSchema(capabilities);
      const reviewedBaseline = inheritedAdoption.snapshots.preStageA.state;
      const reviewedChild = inheritedAdoption.snapshots.childCurrent.state;
      let sessionBefore;
      const result = await reconcileStageALedger({
        client,
        migration: inheritedMigration,
        dryRun: Boolean(options["--dry-run"]),
        verifyBefore: async () => {
          if (!options["--dry-run"]) await lockInheritedAuthState(client);
          const state = await captureDatabaseState(client);
          validateAppliedStageAState(state, reviewedBaseline, { ledgerExpected: false });
          compareInheritedReviewedState(reviewedChild, state);
          if (!await ownerBootstrapVerified(client)) {
            throw new StagingMigrationError("The reviewed owner, organization, membership, or three-session state changed.");
          }
          sessionBefore = await captureSessionPreservation(client);
          return state;
        },
        verifyAfter: async () => {
          assertSessionPreserved(sessionBefore, await captureSessionPreservation(client));
          const state = await captureDatabaseState(client);
          validateAppliedStageAState(state, reviewedBaseline, { ledgerExpected: true, operatorRole: identity.role });
          validateLedgerRows(state.migrationLedger, migrations, ["0000_common_gauntlet"]);
          const after = comparePreservedState(reviewedBaseline, state);
          if (!after.ok) throw new StagingMigrationError(`Inherited Stage A ledger adoption changed public state: ${after.problems.join("; ")}.`);
          return state;
        },
      });
      process.stdout.write(JSON.stringify({
        mode: result.dryRun ? "inherited-equivalent-stage-a-ledger-dry-run" : "inherited-equivalent-stage-a-ledger-only-adoption",
        projectId: STAGING_TARGET.projectId,
        branchId: STAGING_TARGET.branchId,
        database: identity.database,
        connectedAs: identity.role,
        tls: true,
        migration: inheritedMigration.tag,
        migrationSha256: inheritedMigration.sha256,
        journalTimestamp: inheritedMigration.when,
        ledgerSemantics: "Canonical 0000 artifact adopted after reviewed equivalent inherited state; no claim that 0000 SQL executed on this child.",
        migrationSqlExecuted: false,
        ledgerWritten: result.ledgerWritten,
      }, null, 2) + "\n");
      return;
    }
    if (options.command === "reconcile-applied") {
      const migration = migrations.find((item) => item.tag === "0000_common_gauntlet");
      if (!migration) throw new StagingMigrationError("Stage A migration source is missing from the verified package.");
      validateAppliedStageAEvidence(appliedEvidence, migration);
      validateInitialBaseline(baseline);
      assertCanCreateLedgerSchema(capabilities);
      let stageASessionBaseline;
      const result = await reconcileStageALedger({
        client,
        migration,
        dryRun: Boolean(options["--dry-run"]),
        verifyBefore: async () => {
          const sessionBefore = await captureSessionPreservation(client, { lock: !options["--dry-run"] });
          stageASessionBaseline = sessionBefore;
          const state = await captureDatabaseState(client);
          validateAppliedStageAState(state, baseline, { ledgerExpected: false });
          if (!await ownerBootstrapVerified(client)) {
            throw new StagingMigrationError("The existing first-owner, organization, or membership state is unexpected.");
          }
          return state;
        },
        verifyAfter: async () => {
          assertSessionPreserved(stageASessionBaseline, await captureSessionPreservation(client));
          const state = await captureDatabaseState(client);
          validateAppliedStageAState(state, baseline, { ledgerExpected: true, operatorRole: identity.role });
          validateLedgerRows(state.migrationLedger, migrations, ["0000_common_gauntlet"]);
          return state;
        },
      });
      process.stdout.write(JSON.stringify({
        mode: result.dryRun ? "stage-a-ledger-reconciliation-dry-run" : "stage-a-ledger-only-reconciliation",
        projectId: STAGING_TARGET.projectId,
        branchId: STAGING_TARGET.branchId,
        database: identity.database,
        connectedAs: identity.role,
        tls: true,
        migration: migration.tag,
        migrationSha256: migration.sha256,
        journalTimestamp: migration.when,
        ledgerWritten: result.ledgerWritten,
        migrationSqlExecuted: false,
      }, null, 2) + "\n");
      return;
    }
    await client.query("BEGIN READ ONLY");
    const state = await captureDatabaseState(client);
    if (options.command === "preflight") {
      const stage = options["--stage"] ?? "A";
      const ledger = state.migrationLedger ?? [];
      validateLedgerRows(ledger, migrations, expectedExecutionHistory(stage));
      if (stage === "A") {
        validateInitialBaseline(state);
        compareReviewedBaseline(baseline, state);
      } else {
        await assertStageReady(stage, client, state, expectedAppliedTags(stage), reviews);
        const preserved = comparePreservedState(baseline, state);
        if (!preserved.ok) throw new StagingMigrationError(`Read-only preservation check failed: ${preserved.problems.join("; ")}.`);
      }
      await client.query("ROLLBACK");
      process.stdout.write(JSON.stringify({
        mode: "read-only-preflight",
        stage,
        projectId: STAGING_TARGET.projectId,
        branchId: STAGING_TARGET.branchId,
        database: identity.database,
        connectedAs: identity.role,
        tls: true,
        baselineTables: Object.keys(state.publicTableCounts).length,
        migrationLedger: state.migrationLedger,
        authSchemaPresent: state.schemas.includes("auth"),
        rlsPolicies: state.policies.length,
      }, null, 2) + "\n");
      return;
    }
    await client.query("ROLLBACK");

    if (!baseline) throw new StagingMigrationError("Baseline snapshot is missing.");
    if (options["--stage"] === "A") compareReviewedBaseline(baseline, state);
    await runStage({
      stage: options["--stage"],
      client,
      migrations,
      baseline,
      reviews,
    });
    process.stdout.write(`Stage ${options["--stage"]} committed and verified. Stop at the required checkpoint; no later stage was started.\n`);
  } finally {
    await client.end();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main().catch((error) => {
    const message = error instanceof StagingMigrationError
      ? error.message
      : `Stopped safely${error?.code ? ` (database error ${error.code})` : ""}; no credential or server detail was emitted.`;
    process.stderr.write(`STOP: ${message}\n`);
    process.exitCode = 1;
  });
}
