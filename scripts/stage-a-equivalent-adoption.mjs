import { createHash } from "node:crypto";
import { LEGACY_PUBLIC_TABLES } from "./staging-database-state.mjs";
import {
  STAGE_A_AUTH_SCHEMA_EXPECTATION,
  STAGE_A_JOURNAL_TIMESTAMP,
  STAGE_A_SOURCE_BLOB,
  STAGE_A_SOURCE_COMMIT,
  STAGE_A_SOURCE_SHA256,
  STAGING_TARGET,
  STAGING_TARGET_PROFILES,
  StagingMigrationError,
  assertExpectedRehearsalRoleMemberships,
  validateStageAAuthSchema,
} from "./staging-migration-core.mjs";

export const EQUIVALENT_ADOPTION_KIND = "externally-applied-equivalent-ddl";
export const EQUIVALENT_LEDGER_SEMANTICS =
  "The ledger hash identifies the canonical Drizzle migration artifact adopted after independently reviewed equivalent resulting state; it does not identify or claim the historical SQL bytes executed.";

const STATE_ARRAYS = [
  "schemas", "schemaOwners", "tables", "columns", "constraints", "indexes", "policies",
  "authNonTableObjects", "roleAttributes", "databasePrivileges", "memberships", "schemaPrivileges",
  "tablePrivileges", "defaultPrivileges", "sequences", "sequencePrivileges",
];
const STATE_MAPS = ["publicTableCounts", "publicRowFingerprints", "rbacRecords", "authTableCounts", "authRowFingerprints"];
const HASH = /^[a-f0-9]{64}$/;
const AUTH_TABLES = Object.keys(STAGE_A_AUTH_SCHEMA_EXPECTATION.columns).sort();
const EXPECTED_PUBLIC_COUNTS = Object.freeze({
  app_users: "0", audit_logs: "0", client_projects: "0", crm_account_relationships: "0",
  crm_accounts: "0", crm_contacts: "0", crm_notes: "0", divisions: "0",
  permissions: "13", role_permissions: "37", roles: "4", user_roles: "0",
});

function fail(message) {
  throw new StagingMigrationError(`Equivalent-state evidence ${message}.`);
}

function requireIso(value, label) {
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value))) fail(`has invalid ${label}`);
}

function requireReviewerText(value, label) {
  if (typeof value !== "string" || value.trim().length < 5 ||
      /(?:^|[\s:_-])(unknown|tbd|todo|placeholder|actual reviewer|fixture|sample|example|pending)(?:$|[\s:_-])/i.test(value)) {
    fail(`has missing or placeholder ${label}`);
  }
}

function digest(value) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function requireTarget(target, branchId, label) {
  if (target?.projectId !== STAGING_TARGET.projectId || target?.branchId !== branchId ||
      target?.database !== STAGING_TARGET.database || typeof target?.hostname !== "string" ||
      !target.hostname || typeof target?.endpointId !== "string" || !target.endpointId ||
      typeof target?.branchName !== "string" || !target.branchName ||
      typeof target?.parentSnapshot?.lsn !== "string" || !/^[0-9a-f]+\/[0-9a-f]+$/i.test(target.parentSnapshot.lsn) ||
      typeof target?.parentSnapshot?.createdAt !== "string" || !Number.isFinite(Date.parse(target.parentSnapshot.createdAt))) {
    fail(`${label} target identity is incomplete or mismatched`);
  }
}

function requireState(state, label) {
  if (!state || typeof state !== "object") fail(`is missing ${label} state`);
  for (const key of STATE_ARRAYS) {
    if (!Array.isArray(state[key])) fail(`is missing ${label}.${key}`);
  }
  for (const key of STATE_MAPS) {
    if (!state[key] || typeof state[key] !== "object" || Array.isArray(state[key])) fail(`is missing ${label}.${key}`);
  }
  if (state.migrationLedger !== null && !Array.isArray(state.migrationLedger)) {
    fail(`${label}.migrationLedger must be explicitly null`);
  }
  if (Object.keys(state.authRowFingerprints).some((key) => !["users", "organizations", "members", "sessions"].includes(key)) ||
      Object.values(state.authRowFingerprints).some((value) => !HASH.test(String(value)))) {
    fail(`${label} has invalid authentication identity/session fingerprints`);
  }
  if (!Object.hasOwn(state, "authBootstrap") ||
      (state.authBootstrap !== null && (typeof state.authBootstrap !== "object" || Array.isArray(state.authBootstrap)))) {
    fail(`${label}.authBootstrap must be explicitly null or a count object`);
  }
  const tables = state.tables.filter((row) => row.schema === "public" && row.kind === "r").map((row) => row.name).sort();
  if (JSON.stringify(tables) !== JSON.stringify([...LEGACY_PUBLIC_TABLES].sort())) fail(`${label} does not contain the exact 12-table public baseline`);
  if (Object.keys(state.publicTableCounts).sort().join("\0") !== [...LEGACY_PUBLIC_TABLES].sort().join("\0") ||
      Object.keys(state.publicRowFingerprints).sort().join("\0") !== [...LEGACY_PUBLIC_TABLES].sort().join("\0")) {
    fail(`${label} public row preservation maps are incomplete`);
  }
  for (const table of LEGACY_PUBLIC_TABLES) {
    if (!/^\d+$/.test(String(state.publicTableCounts[table])) || !HASH.test(state.publicRowFingerprints[table])) {
      fail(`${label} has an invalid count or row fingerprint for public.${table}`);
    }
  }
  for (const roleName of ["neondb_owner", "oeg_office_app"]) {
    if (!state.roleAttributes.some((row) => row.rolname === roleName)) fail(`${label} role inventory is missing ${roleName}`);
  }
  const publicSequences = state.sequences.filter((row) => row.schema === "public").map((row) => row.name);
  if (JSON.stringify(publicSequences) !== JSON.stringify(["audit_logs_id_seq"])) fail(`${label} sequence inventory is incomplete or unexpected`);
  const expectedRelationKeys = [
    ...LEGACY_PUBLIC_TABLES.map((name) => `public:r:${name}`),
    "public:S:audit_logs_id_seq",
    ...(state.schemas.includes("auth") ? AUTH_TABLES.map((name) => `auth:r:${name}`) : []),
  ].sort();
  const actualRelationKeys = state.tables.map((row) => `${row.schema}:${row.kind}:${row.name}`).sort();
  if (JSON.stringify(actualRelationKeys) !== JSON.stringify(expectedRelationKeys) || state.authNonTableObjects.length !== 0) {
    fail(`${label} has missing or unexpected relations or non-table auth objects`);
  }
  if ([state.columns, state.constraints, state.indexes, state.policies, state.sequences].some((rows) =>
    rows.some((row) => !state.schemas.includes(row.schema)))) fail(`${label} contains catalog rows outside its declared schemas`);
  if (JSON.stringify(state.publicTableCounts) !== JSON.stringify(EXPECTED_PUBLIC_COUNTS) ||
      state.tables.filter((row) => row.schema === "public").some((row) => row.owner !== "neondb_owner") ||
      state.columns.filter((row) => row.schema === "public").length !== 93 ||
      state.constraints.filter((row) => row.schema === "public").length !== 100 ||
      state.indexes.filter((row) => row.schema === "public").length !== 28) {
    fail(`${label} does not match the complete 12-table/93-column/100-constraint/28-index historical inventory`);
  }
  const records = state.rbacRecords;
  if (!records.roles || !records.permissions || !records.role_permissions ||
      records.roles.length !== 4 || records.permissions.length !== 13 || records.role_permissions.length !== 37) {
    fail(`${label} RBAC record inventory is incomplete or unexpected`);
  }
  const computedRbacHash = createHash("sha256").update(JSON.stringify(records)).digest("hex");
  if (state.rbacSha256 !== computedRbacHash) fail(`${label} RBAC fingerprint is inconsistent`);
  for (const [collection, rows, required] of [
    ["tables", state.tables, ["schema", "name", "kind", "owner", "rls_enabled", "rls_forced", "acl"]],
    ["schemaOwners", state.schemaOwners, ["schema", "owner", "acl"]],
    ["columns", state.columns, ["schema", "table_name", "ordinal", "name", "type", "nullable", "default", "identity", "generated"]],
    ["constraints", state.constraints, ["schema", "table_name", "name", "type", "validated", "definition"]],
    ["indexes", state.indexes, ["schema", "table_name", "name", "definition"]],
    ["policies", state.policies, ["schema", "table_name", "name", "permissive", "roles", "cmd", "qual", "with_check"]],
    ["roleAttributes", state.roleAttributes, ["rolname", "rolsuper", "rolinherit", "rolcreaterole", "rolcreatedb", "rolcanlogin", "rolreplication", "rolbypassrls", "rolconnlimit"]],
    ["databasePrivileges", state.databasePrivileges, ["database", "owner", "acl", "grantee", "connect", "create", "temporary"]],
    ["memberships", state.memberships, ["granted_role", "member_role", "grantor", "admin_option", "inherit_option", "set_option"]],
    ["schemaPrivileges", state.schemaPrivileges, ["schema", "grantee", "usage", "create"]],
    ["tablePrivileges", state.tablePrivileges, ["schema", "table_name", "grantee", "select", "insert", "update", "delete", "truncate", "references", "trigger", "select_grantable", "insert_grantable", "update_grantable", "delete_grantable", "truncate_grantable", "references_grantable", "trigger_grantable"]],
    ["defaultPrivileges", state.defaultPrivileges, ["owner_role", "schema", "object_type", "acl"]],
    ["sequences", state.sequences, ["schema", "name", "owner", "owned_table_schema", "owned_table", "owned_column", "acl"]],
    ["sequencePrivileges", state.sequencePrivileges, ["schema", "name", "grantee", "usage", "select", "update", "usage_grantable", "select_grantable", "update_grantable"]],
  ]) {
    for (const row of rows) {
      if (required.some((key) => !Object.hasOwn(row, key))) fail(`${label}.${collection} contains an incomplete row`);
    }
  }
  if (JSON.stringify(state.schemas) !== JSON.stringify(state.schemaOwners.map((row) => row.schema)) ||
      state.schemaOwners.some((row) => typeof row.owner !== "string" || !row.owner || !Object.hasOwn(row, "acl"))) {
    fail(`${label} schema ownership inventory is incomplete or unsorted`);
  }
}

function publicStructuralState(state) {
  const withoutAcl = (row) => {
    const copy = { ...row };
    delete copy.acl;
    return copy;
  };
  return {
    schemaOwners: state.schemaOwners.filter((row) => row.schema === "public").map(withoutAcl),
    tables: state.tables.filter((row) => row.schema === "public").map(withoutAcl),
    columns: state.columns.filter((row) => row.schema === "public"),
    constraints: state.constraints.filter((row) => row.schema === "public"),
    indexes: state.indexes.filter((row) => row.schema === "public"),
    policies: state.policies.filter((row) => row.schema === "public"),
    sequences: state.sequences.filter((row) => row.schema === "public").map(withoutAcl),
  };
}

function aclSnapshot(state) {
  return {
    schemas: state.schemaOwners.map((row) => ({ schema: row.schema, owner: row.owner, acl: row.acl })),
    relations: state.tables.map((row) => ({ schema: row.schema, name: row.name, kind: row.kind, owner: row.owner, acl: row.acl })),
  };
}

function expectedAppTableGrants(state) {
  const rows = state.tablePrivileges.filter((row) => row.grantee === "oeg_app");
  const expected = [
    ...LEGACY_PUBLIC_TABLES.map((name) => `public.${name}`),
    ...AUTH_TABLES.map((name) => `auth.${name}`),
  ].sort();
  const actual = rows.map((row) => `${row.schema}.${row.table_name}`).sort();
  if (JSON.stringify(actual) !== JSON.stringify(expected)) fail("has missing or unexpected oeg_app table grants");
  for (const row of rows) {
    if (row.select !== true || row.insert !== true || row.update !== true || row.delete !== true ||
        row.truncate !== false || row.references !== false || row.trigger !== false ||
        row.select_grantable !== false || row.insert_grantable !== false || row.update_grantable !== false ||
        row.delete_grantable !== false || row.truncate_grantable !== false || row.references_grantable !== false ||
        row.trigger_grantable !== false) {
      fail(`has an unexpected oeg_app privilege on ${row.schema}.${row.table_name}`);
    }
  }
  if (LEGACY_PUBLIC_TABLES.length * 4 !== 48 || AUTH_TABLES.length * 4 !== 28) fail("internal grant-count contract is invalid");
}

function validateGrantDelta(before, after, membershipDifference) {
  const beforeRole = before.roleAttributes.filter((row) => row.rolname === "oeg_app");
  const afterRole = after.roleAttributes.filter((row) => row.rolname === "oeg_app");
  if (beforeRole.length !== 0 || afterRole.length !== 1) fail("does not show the reported oeg_app role addition");
  const role = afterRole[0];
  if (role.rolcanlogin !== true || role.rolsuper || role.rolcreatedb || role.rolcreaterole || role.rolbypassrls ||
      role.rolreplication || Number(role.rolconnlimit) < -1) fail("shows unsafe oeg_app role attributes");
  for (const [key, rows, omit] of [
    ["roleAttributes", after.roleAttributes, (row) => row.rolname === "oeg_app"],
    ["databasePrivileges", after.databasePrivileges, (row) => row.grantee === "oeg_app"],
    ["schemaPrivileges", after.schemaPrivileges, (row) => row.grantee === "oeg_app" || row.schema === "auth"],
    ["tablePrivileges", after.tablePrivileges, (row) => row.grantee === "oeg_app" || row.schema === "auth"],
    ["sequencePrivileges", after.sequencePrivileges, (row) => row.grantee === "oeg_app"],
  ]) {
    const beforeRows = before[key].filter((row) => !omit(row));
    const afterRows = rows.filter((row) => !omit(row));
    if (JSON.stringify(beforeRows) !== JSON.stringify(afterRows)) {
      fail(`contains an unreported ${key} change outside oeg_app`);
    }
  }
  const appRoles = new Set(["oeg_app", "oeg_office_app"]);
  assertExpectedRehearsalRoleMemberships(after.memberships);
  if (after.memberships.some((row) => appRoles.has(row.member_role) && row.granted_role === "neondb_owner")) {
    fail("contains an application role membership in neondb_owner");
  }
  const ownerMemberships = (rows) => rows.filter((row) =>
    row.member_role === "neondb_owner" && appRoles.has(row.granted_role));
  const withoutOwnerAppMemberships = (rows) => rows.filter((row) =>
    !(row.member_role === "neondb_owner" && appRoles.has(row.granted_role)));
  const beforeOwnerMemberships = ownerMemberships(before.memberships).sort((a, b) => a.granted_role.localeCompare(b.granted_role));
  const afterOwnerMemberships = ownerMemberships(after.memberships).sort((a, b) => a.granted_role.localeCompare(b.granted_role));
  const expectedAfterOwnerMemberships = ["oeg_app", "oeg_office_app"].map((granted_role) => ({
    granted_role, member_role: "neondb_owner", grantor: "cloud_admin",
    admin_option: true, inherit_option: false, set_option: false,
  }));
  const expectedHistorical = beforeOwnerMemberships.filter((row) => row.granted_role === "oeg_office_app");
  const expectedDifference = {
    historicalRows: beforeOwnerMemberships,
    rehearsalRows: afterOwnerMemberships,
  };
  if (JSON.stringify(withoutOwnerAppMemberships(before.memberships)) !==
      JSON.stringify(withoutOwnerAppMemberships(after.memberships)) ||
      JSON.stringify(expectedHistorical) !== JSON.stringify(beforeOwnerMemberships) ||
      JSON.stringify(afterOwnerMemberships) !== JSON.stringify(expectedAfterOwnerMemberships) ||
      membershipDifference?.reviewedSeparately !== true ||
      JSON.stringify(membershipDifference.historicalRows) !== JSON.stringify(expectedDifference.historicalRows) ||
      JSON.stringify(membershipDifference.rehearsalRows) !== JSON.stringify(expectedDifference.rehearsalRows)) {
    fail("does not show the exact reviewed membership chronology and PostgreSQL 18 creator memberships");
  }
  if (JSON.stringify(before.defaultPrivileges) !== JSON.stringify(after.defaultPrivileges)) {
    fail("contains a default-privilege change");
  }
  const dbRows = after.databasePrivileges.filter((row) => row.grantee === "oeg_app");
  if (dbRows.length !== 1 || dbRows[0].database !== STAGING_TARGET.database || dbRows[0].connect !== true || dbRows[0].create !== false) {
    fail("has unexpected database privileges for oeg_app");
  }
  const schemaRows = after.schemaPrivileges.filter((row) => row.grantee === "oeg_app").sort((a, b) => a.schema.localeCompare(b.schema));
  if (JSON.stringify(schemaRows.map((row) => [row.schema, row.usage, row.create])) !==
      JSON.stringify([["auth", true, false], ["public", true, false]])) {
    fail("has unexpected schema privileges for oeg_app");
  }
  const authOwner = after.schemaOwners.find((row) => row.schema === "auth")?.owner;
  const authSchemaRows = after.schemaPrivileges.filter((row) => row.schema === "auth").sort((a, b) => a.grantee.localeCompare(b.grantee));
  if (!authOwner || JSON.stringify(authSchemaRows) !== JSON.stringify([
    { schema: "auth", grantee: authOwner, usage: true, create: true },
    { schema: "auth", grantee: "oeg_app", usage: true, create: false },
  ].sort((a, b) => a.grantee.localeCompare(b.grantee)))) {
    fail("has an unexpected auth schema owner or privilege inventory");
  }
  expectedAppTableGrants(after);
  const authTableRows = after.tablePrivileges.filter((row) => row.schema === "auth");
  const ownerAuthRows = authTableRows.filter((row) => row.grantee === authOwner);
  if (ownerAuthRows.length !== AUTH_TABLES.length || authTableRows.length !== AUTH_TABLES.length * 2 ||
      ownerAuthRows.some((row) => row.select !== true || row.insert !== true || row.update !== true || row.delete !== true ||
        row.truncate !== true || row.references !== true || row.trigger !== true)) {
    fail("has an unexpected auth table owner/grant inventory");
  }
  const sequenceRows = after.sequencePrivileges.filter((row) => row.grantee === "oeg_app");
  if (sequenceRows.length !== 1 || sequenceRows[0].schema !== "public" || sequenceRows[0].name !== "audit_logs_id_seq" ||
      sequenceRows[0].usage !== true || sequenceRows[0].select !== true || sequenceRows[0].update !== false ||
      sequenceRows[0].usage_grantable !== false || sequenceRows[0].select_grantable !== false || sequenceRows[0].update_grantable !== false) {
    fail("has unexpected sequence privileges for oeg_app");
  }
  const expectedSequenceRows = [
    { grantee: "neondb_owner", usage: true, select: true, update: true },
    { grantee: "oeg_app", usage: true, select: true, update: false },
    { grantee: "oeg_office_app", usage: true, select: true, update: false },
  ].sort((a, b) => a.grantee.localeCompare(b.grantee));
  const actualSequenceRows = sequenceRows.length ? after.sequencePrivileges.filter((row) => row.schema === "public" && row.name === "audit_logs_id_seq") : [];
  const actualSequenceMatrix = actualSequenceRows.map((row) => ({
    grantee: row.grantee, usage: row.usage, select: row.select, update: row.update,
    usage_grantable: row.usage_grantable, select_grantable: row.select_grantable, update_grantable: row.update_grantable,
  })).sort((a, b) => a.grantee.localeCompare(b.grantee));
  const expectedSequenceMatrix = expectedSequenceRows.map((row) => ({
    ...row, usage_grantable: false, select_grantable: false, update_grantable: false,
  }));
  if (JSON.stringify(actualSequenceMatrix) !== JSON.stringify(expectedSequenceMatrix)) {
    fail("does not match the observed exact sequence grant matrix");
  }
}

function validateSnapshotEnvelope(snapshot, branch, label) {
  if (snapshot?.format !== 1) fail(`${label} must use snapshot format 1`);
  requireTarget(snapshot.target, branch.branchId, label);
  if (snapshot.target.branchName !== branch.branchName || snapshot.target.parentBranchId !== branch.parentBranchId ||
      snapshot.target.parentSnapshot.lsn !== branch.parentLsn || snapshot.target.parentSnapshot.createdAt !== branch.parentTimestamp ||
      snapshot.target.endpointId !== branch.endpointId || snapshot.target.hostname !== branch.hostname) {
    fail(`${label} branch/parent/endpoint metadata differs from reviewed evidence`);
  }
  requireIso(snapshot.capturedAt, `${label} capture timestamp`);
  if (typeof snapshot.currentWalLsn !== "string" || !/^[0-9a-f]+\/[0-9a-f]+$/i.test(snapshot.currentWalLsn)) {
    fail(`${label} current WAL LSN is missing or invalid`);
  }
  if (snapshot.database !== STAGING_TARGET.database || snapshot.tls !== true ||
      !Number.isSafeInteger(Number(snapshot.serverVersionNum)) ||
      Number(snapshot.serverVersionNum) < 180000 || Number(snapshot.serverVersionNum) >= 190000 ||
      typeof snapshot.connectedAs !== "string" || !snapshot.connectedAs.trim() ||
      ["oeg_app", "oeg_office_app"].includes(snapshot.connectedAs.toLowerCase())) {
    fail(`${label} lacks a TLS-verified PostgreSQL 18 operator capture identity`);
  }
  requireState(snapshot.state, label);
}

export function validateEquivalentStageAEvidence(evidence, migration, { targetProfile = STAGING_TARGET } = {}) {
  if (evidence?.format !== 1 || evidence.kind !== EQUIVALENT_ADOPTION_KIND ||
      evidence.target?.projectId !== targetProfile.projectId || evidence.target?.branchId !== targetProfile.branchId ||
      evidence.target?.database !== targetProfile.database || evidence.target?.hostname !== targetProfile.hostname ||
      evidence.target?.endpointId !== targetProfile.endpointId || evidence.target?.branchName !== targetProfile.branchName ||
      evidence.target?.parentBranchId !== targetProfile.parentBranchId ||
      evidence.target?.parentSnapshot?.lsn !== (targetProfile.parentLsn ?? "0/1F048D8") ||
      evidence.target?.parentSnapshot?.createdAt !== (targetProfile.parentTimestamp ?? "2026-12-16T13:34:48Z")) {
    fail("has a mismatched evidence type or rehearsal target");
  }
  const canonical = evidence.canonicalMigration;
  if (migration.tag !== "0000_common_gauntlet" || migration.when !== STAGE_A_JOURNAL_TIMESTAMP ||
      migration.sha256 !== STAGE_A_SOURCE_SHA256 || canonical?.tag !== migration.tag || canonical.when !== migration.when ||
      canonical.sha256 !== STAGE_A_SOURCE_SHA256 || canonical.sourceCommit !== STAGE_A_SOURCE_COMMIT ||
      canonical.sourceBlob !== STAGE_A_SOURCE_BLOB || canonical.sourcePath !== "drizzle/0000_common_gauntlet.sql" || canonical.sizeBytes !== 4333) {
    fail("does not identify the canonical Stage A migration artifact");
  }
  if (evidence.executionClaim?.kind !== "equivalent-result-state-only" ||
      evidence.executionClaim?.historicalSqlBytes !== "unknown" ||
      evidence.executionClaim?.claimsCanonicalBytesExecuted !== false ||
      evidence.ledgerSemantics !== EQUIVALENT_LEDGER_SEMANTICS) {
    fail("misrepresents historical source provenance or ledger-hash semantics");
  }
  const baselineBranch = {
    branchId: "br-dry-meadow-bha3a51l",
    branchName: "oeg-stage-a-pre-migration-baseline-20261216",
    parentBranchId: "br-lively-heart-bhhc2fce",
    parentLsn: "0/1F048D8",
    parentTimestamp: "2026-12-16T13:34:48Z",
    endpointId: "ep-snowy-boat-bh4r2myl",
    hostname: "ep-snowy-boat-bh4r2myl.c-10.eu-central-1.aws.neon.tech",
  };
  const rehearsalBranch = {
    branchId: targetProfile.branchId,
    branchName: targetProfile.branchName,
    parentBranchId: targetProfile.parentBranchId,
    parentLsn: targetProfile.parentLsn ?? "0/1F048D8",
    parentTimestamp: targetProfile.parentTimestamp ?? "2026-12-16T13:34:48Z",
    endpointId: targetProfile.endpointId,
    hostname: targetProfile.hostname,
  };
  validateSnapshotEnvelope(evidence.historicalBaseline, baselineBranch, "historical baseline snapshot");
  validateSnapshotEnvelope(evidence.rehearsalPostStageA, rehearsalBranch, "rehearsal post-Stage-A snapshot");
  if (evidence.target.endpointId !== targetProfile.endpointId) fail("does not pin the rehearsal endpoint");
  const expectedReportedFingerprints = {
    roles: "49b4c318151fbdd01c4a6a8cdc5ccafa",
    permissions: "3c00bb0b44ab387e7be2906c52e69475",
    role_permissions: "24dd6e4c9f3513820de14f21f3942527",
  };
  for (const section of ["historicalBaseline", "rehearsalPostStageA"]) {
    if (JSON.stringify(evidence.independentFingerprints?.[section]) !== JSON.stringify(expectedReportedFingerprints)) {
      fail(`does not include the independently reported ${section} RBAC fingerprints`);
    }
  }
  const before = evidence.historicalBaseline.state;
  const after = evidence.rehearsalPostStageA.state;
  const historicalApplicationRoles = before.roleAttributes.map((row) => row.rolname).filter((name) => ["neondb_owner", "oeg_office_app", "oeg_app"].includes(name)).sort();
  const rehearsalApplicationRoles = after.roleAttributes.map((row) => row.rolname).filter((name) => ["neondb_owner", "oeg_office_app", "oeg_app"].includes(name)).sort();
  if (JSON.stringify(evidence.roleChronology) !== JSON.stringify({
    historicalRoles: ["neondb_owner", "oeg_office_app"],
    rehearsalRoles: ["neondb_owner", "oeg_app", "oeg_office_app"],
    oegAppAbsentAtHistoricalSnapshot: true,
    oegAppPresentAtRehearsalCapture: true,
  }) || JSON.stringify(historicalApplicationRoles) !== JSON.stringify(["neondb_owner", "oeg_office_app"]) ||
      JSON.stringify(rehearsalApplicationRoles) !== JSON.stringify(["neondb_owner", "oeg_app", "oeg_office_app"])) {
    fail("does not distinguish historical role inventory from the later-created oeg_app role");
  }
  if (JSON.stringify([...before.schemas].sort()) !== JSON.stringify(["public"]) || before.migrationLedger !== null ||
      JSON.stringify([...after.schemas].sort()) !== JSON.stringify(["auth", "public"]) || after.migrationLedger !== null) {
    fail("contains unexpected schema or migration-ledger state");
  }
  if (Object.keys(before.authTableCounts).length !== 0 || before.authBootstrap !== null ||
      JSON.stringify(Object.keys(after.authTableCounts).sort()) !== JSON.stringify(AUTH_TABLES) ||
      Object.values(after.authTableCounts).some((count) => !/^\d+$/.test(String(count))) ||
      JSON.stringify(after.authBootstrap) !== JSON.stringify({
        owner_users: "1", organizations: "1", owner_memberships: "1",
        owner_sessions: String(targetProfile.expectedOwnerSessions ?? 0), owner_password_credentials: "0",
      }) || after.authTableCounts.users !== "1" || after.authTableCounts.organizations !== "1" ||
      after.authTableCounts.members !== "1" || after.authTableCounts.sessions !== String(targetProfile.expectedOwnerSessions ?? 0) ||
      JSON.stringify(Object.keys(after.authRowFingerprints).sort()) !== JSON.stringify(["members", "organizations", "sessions", "users"])) {
    fail("does not preserve the verified auth table and owner bootstrap counts");
  }
  if (before.columns.some((row) => row.schema === "public" && row.name === "organization_id") ||
      after.columns.some((row) => row.schema === "public" && row.name === "organization_id") ||
      before.policies.some((row) => row.schema === "public") || after.policies.some((row) => row.schema === "public") ||
      before.tables.some((row) => row.schema === "public" && (row.rls_enabled || row.rls_forced)) ||
      after.tables.some((row) => row.schema === "public" && (row.rls_enabled || row.rls_forced))) {
    fail("shows unexpected public tenant columns, policies, or RLS state");
  }
  validateStageAAuthSchema(after);
  const authOwner = after.schemaOwners.find((row) => row.schema === "auth")?.owner;
  if (!authOwner || after.tables.filter((row) => row.schema === "auth").some((row) => row.owner !== authOwner)) {
    fail("has inconsistent or missing auth schema/table ownership");
  }
  if (JSON.stringify(publicStructuralState(before)) !== JSON.stringify(publicStructuralState(after))) {
    fail("changed public catalog structure, object ownership, indexes, constraints, policies, or RLS state");
  }
  for (const key of ["publicTableCounts", "publicRowFingerprints", "rbacRecords", "rbacSha256"]) {
    if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) fail(`changed public data preservation evidence (${key})`);
  }
  validateGrantDelta(before, after, evidence.membershipDifference);
  if (evidence.grantDifference?.role !== "oeg_app" || evidence.grantDifference?.historicalRoleExists !== false ||
      evidence.grantDifference?.publicPrivilegeRows !== 48 || evidence.grantDifference?.authPrivilegeRows !== 28 ||
      evidence.grantDifference?.reviewedSeparately !== true) {
    fail("does not separately document and review the rehearsal-only grant delta");
  }
  if (JSON.stringify(evidence.grantDifference.aclSnapshot?.historical) !== JSON.stringify(aclSnapshot(before)) ||
      JSON.stringify(evidence.grantDifference.aclSnapshot?.rehearsal) !== JSON.stringify(aclSnapshot(after))) {
    fail("does not bind the separately reviewed grant difference to the complete schema/table ACL snapshots");
  }
  const review = evidence.review;
  if (review?.approved !== true) fail("lacks explicit independent review approval");
  requireReviewerText(review.reviewedBy, "reviewer identity");
  requireIso(review.reviewedAt, "review timestamp");
  if (Date.parse(review.reviewedAt) < Math.max(Date.parse(evidence.historicalBaseline.capturedAt), Date.parse(evidence.rehearsalPostStageA.capturedAt))) {
    fail("review predates one of the evidence captures");
  }
  const refs = review.evidenceRefs;
  if (!refs || refs.historicalBaselineSha256 !== digest(evidence.historicalBaseline) ||
      refs.rehearsalPostStageASha256 !== digest(evidence.rehearsalPostStageA) ||
      refs.grantDifferenceSha256 !== digest(evidence.grantDifference) ||
      refs.roleChronologySha256 !== digest(evidence.roleChronology) ||
      refs.independentFingerprintsSha256 !== digest(evidence.independentFingerprints) ||
      refs.membershipDifferenceSha256 !== digest(evidence.membershipDifference) ||
      refs.canonicalMigrationSha256 !== digest(evidence.canonicalMigration)) {
    fail("has missing or mismatched reviewer evidence hashes");
  }
  requireReviewerText(review.reviewRecordRef, "external review record reference");
  return {
    valid: true,
    mode: "equivalent-state-evidence-dry-run",
    ledgerHash: canonical.sha256,
    ledgerHashMeaning: EQUIVALENT_LEDGER_SEMANTICS,
    databaseConnectionOpened: false,
    migrationSqlExecuted: false,
    ledgerWritten: false,
  };
}

export const INHERITED_EQUIVALENT_ADOPTION_KIND = "inherited-equivalent-stage-a-adoption";

export function validateInheritedEquivalentStageAEvidence(evidence, migration, {
  targetProfile = STAGING_TARGET_PROFILES["dashboard-schema-rehearsal"],
} = {}) {
  if (evidence?.format !== 1 || evidence.kind !== INHERITED_EQUIVALENT_ADOPTION_KIND || !targetProfile ||
      evidence.target?.projectId !== targetProfile.projectId || evidence.target?.branchId !== targetProfile.branchId ||
      evidence.target?.branchName !== targetProfile.branchName || evidence.target?.parentBranchId !== targetProfile.parentBranchId ||
      evidence.target?.parentSnapshot?.lsn !== targetProfile.parentLsn ||
      evidence.target?.parentSnapshot?.createdAt !== targetProfile.parentTimestamp ||
      evidence.target?.endpointId !== targetProfile.endpointId || evidence.target?.hostname !== targetProfile.hostname ||
      evidence.target?.database !== targetProfile.database) {
    fail("has a mismatched inherited-adoption target or branch checkpoint");
  }
  if (evidence.adoption?.kind !== "reviewed-inherited-equivalent-state" ||
      evidence.adoption?.exactSqlBytesExecutedOnChild !== false ||
      evidence.adoption?.parentBranchId !== targetProfile.parentBranchId ||
      evidence.adoption?.parentLsn !== targetProfile.parentLsn ||
      evidence.adoption?.parentTimestamp !== targetProfile.parentTimestamp ||
      typeof evidence.adoption?.parentStateEvidenceRef !== "string" || !evidence.adoption.parentStateEvidenceRef.trim() ||
      !HASH.test(String(evidence.adoption?.parentStateSha256)) ||
      typeof evidence.adoption?.lineageEvidenceRef !== "string" || !evidence.adoption.lineageEvidenceRef.trim()) {
    fail("contains incomplete lineage evidence or misleading execution provenance");
  }
  requireReviewerText(evidence.adoption.parentStateEvidenceRef, "parent Stage-A state evidence reference");
  requireReviewerText(evidence.adoption.lineageEvidenceRef, "Neon lineage evidence reference");
  requireReviewerText(evidence.preparedBy, "evidence preparer identity");
  if (evidence.executionClaim?.kind !== "inherited-equivalent-result-state-only" ||
      evidence.executionClaim?.historicalSqlBytes !== "unknown" ||
      evidence.executionClaim?.claimsCanonicalBytesExecuted !== false ||
      evidence.ledgerSemantics !== EQUIVALENT_LEDGER_SEMANTICS) {
    fail("claims or implies that the canonical 0000 SQL was executed on the child");
  }
  if (evidence.canonicalMigration?.tag !== "0000_common_gauntlet" ||
      evidence.canonicalMigration.when !== STAGE_A_JOURNAL_TIMESTAMP ||
      evidence.canonicalMigration.sha256 !== STAGE_A_SOURCE_SHA256 ||
      evidence.canonicalMigration.sourceCommit !== STAGE_A_SOURCE_COMMIT ||
      evidence.canonicalMigration.sourceBlob !== STAGE_A_SOURCE_BLOB ||
      evidence.canonicalMigration.sourcePath !== "drizzle/0000_common_gauntlet.sql" ||
      evidence.canonicalMigration.sizeBytes !== 4333 || migration.tag !== evidence.canonicalMigration.tag ||
      migration.when !== evidence.canonicalMigration.when || migration.sha256 !== evidence.canonicalMigration.sha256) {
    fail("does not identify the canonical 0000 artifact without claiming it ran on the child");
  }
  if (evidence.snapshots?.preStageA === undefined || evidence.snapshots?.parentStageA === undefined ||
      evidence.snapshots?.childCurrent === undefined) {
    fail("is missing the pre-Stage-A, parent Stage-A, or child-current snapshot");
  }
  const historicalBaseline = evidence.snapshots.preStageA;
  const parentStageA = evidence.snapshots.parentStageA;
  const childCurrent = evidence.snapshots.childCurrent;
  const lineage = {
    branchId: targetProfile.branchId,
    parentBranchId: targetProfile.parentBranchId,
    parentLsn: targetProfile.parentLsn,
    parentTimestamp: targetProfile.parentTimestamp,
    parentStateEvidenceRef: evidence.adoption.parentStateEvidenceRef,
    parentStateSha256: evidence.adoption.parentStateSha256,
    lineageEvidenceRef: evidence.adoption.lineageEvidenceRef,
  };
  if (evidence.adoption.parentStateSha256 !== digest(parentStageA)) {
    fail("parent-state evidence hash does not match the complete parent snapshot");
  }
  const review = evidence.review;
  const refs = review?.evidenceRefs;
  if (review?.approved !== true) fail("lacks explicit independent reviewer approval");
  requireReviewerText(review.reviewedBy, "reviewer identity");
  requireIso(review.reviewedAt, "review timestamp");
  requireReviewerText(review.reviewRecordRef, "external review approval reference");
  if (review.reviewedBy.trim() === evidence.preparedBy.trim() || !HASH.test(String(review.approvalRecordSha256))) {
    fail("lacks independent approval metadata bound to a review record");
  }
  const approvalRecord = {
    approved: review.approved,
    reviewedBy: review.reviewedBy,
    reviewedAt: review.reviewedAt,
    reviewRecordRef: review.reviewRecordRef,
    approvalRecordSha256: review.approvalRecordSha256,
  };
  if (!refs || refs.preStageASnapshotSha256 !== digest(historicalBaseline) ||
      refs.parentStageASnapshotSha256 !== digest(parentStageA) ||
      refs.childCurrentSnapshotSha256 !== digest(childCurrent) || refs.lineageSha256 !== digest(lineage) ||
      refs.adoptionSha256 !== digest(evidence.adoption) ||
      refs.canonicalMigrationSha256 !== digest(evidence.canonicalMigration) ||
      refs.grantDifferenceSha256 !== digest(evidence.grantDifference) ||
      refs.roleChronologySha256 !== digest(evidence.roleChronology) ||
      refs.independentFingerprintsSha256 !== digest(evidence.independentFingerprints) ||
      refs.membershipDifferenceSha256 !== digest(evidence.membershipDifference) ||
      refs.reviewApprovalSha256 !== digest(approvalRecord)) {
    fail("lacks exact independent-review hashes for every snapshot, lineage claim, and preservation delta");
  }

  const originalTarget = STAGING_TARGET_PROFILES.original;
  const baselineBranch = {
    branchId: "br-dry-meadow-bha3a51l",
    branchName: "oeg-stage-a-pre-migration-baseline-20261216",
    parentBranchId: "br-lively-heart-bhhc2fce",
    parentLsn: "0/1F048D8",
    parentTimestamp: "2026-12-16T13:34:48Z",
    endpointId: "ep-snowy-boat-bh4r2myl",
    hostname: "ep-snowy-boat-bh4r2myl.c-10.eu-central-1.aws.neon.tech",
  };
  const parentBranch = {
    branchId: originalTarget.branchId,
    branchName: originalTarget.branchName,
    parentBranchId: originalTarget.parentBranchId,
    parentLsn: "0/1F048D8",
    parentTimestamp: "2026-12-16T13:34:48Z",
    endpointId: originalTarget.endpointId,
    hostname: originalTarget.hostname,
  };
  const childBranch = {
    branchId: targetProfile.branchId,
    branchName: targetProfile.branchName,
    parentBranchId: targetProfile.parentBranchId,
    parentLsn: targetProfile.parentLsn,
    parentTimestamp: targetProfile.parentTimestamp,
    endpointId: targetProfile.endpointId,
    hostname: targetProfile.hostname,
  };
  validateSnapshotEnvelope(historicalBaseline, baselineBranch, "inherited adoption pre-Stage-A snapshot");
  validateSnapshotEnvelope(parentStageA, parentBranch, "inherited adoption parent Stage-A snapshot");
  validateSnapshotEnvelope(childCurrent, childBranch, "inherited adoption child-current snapshot");
  if (Date.parse(review.reviewedAt) < Math.max(
    Date.parse(historicalBaseline.capturedAt), Date.parse(parentStageA.capturedAt), Date.parse(childCurrent.capturedAt),
  )) fail("review predates one of its three required snapshots");
  if (parentStageA.state.migrationLedger !== null || childCurrent.state.migrationLedger !== null ||
      JSON.stringify([...parentStageA.state.schemas].sort()) !== JSON.stringify(["auth", "public"]) ||
      JSON.stringify([...childCurrent.state.schemas].sort()) !== JSON.stringify(["auth", "public"])) {
    fail("contains an unexpected parent/child schema or existing migration ledger");
  }
  validateStageAAuthSchema(parentStageA.state);
  validateStageAAuthSchema(childCurrent.state);
  const authStateKeys = ["authTableCounts", "authRowFingerprints", "authBootstrap"];
  if (authStateKeys.some((key) => JSON.stringify(parentStageA.state[key]) !== JSON.stringify(childCurrent.state[key]))) {
    fail("does not prove owner, organization, membership, and session rows match the parent snapshot");
  }
  const expectedAuthFingerprints = ["members", "organizations", "sessions", "users"];
  if (JSON.stringify(Object.keys(childCurrent.state.authRowFingerprints).sort()) !== JSON.stringify(expectedAuthFingerprints) ||
      childCurrent.state.authTableCounts.sessions !== "3" || childCurrent.state.authBootstrap?.owner_users !== "1" ||
      childCurrent.state.authBootstrap?.organizations !== "1" || childCurrent.state.authBootstrap?.owner_memberships !== "1" ||
      childCurrent.state.authBootstrap?.owner_sessions !== "3") {
    fail("does not identify exactly one owner, one organization, one membership, and the three preserved sessions");
  }
  const stateKeys = [...STATE_ARRAYS, ...STATE_MAPS, "migrationLedger", "authBootstrap"];
  if (stateKeys.some((key) => JSON.stringify(parentStageA.state[key]) !== JSON.stringify(childCurrent.state[key]))) {
    fail("shows a parent-to-child schema, privilege, role, RLS, or data difference");
  }
  const translated = {
    ...evidence,
    kind: EQUIVALENT_ADOPTION_KIND,
    target: evidence.target,
    historicalBaseline,
    rehearsalPostStageA: childCurrent,
    executionClaim: {
      kind: "equivalent-result-state-only",
      historicalSqlBytes: "unknown",
      claimsCanonicalBytesExecuted: false,
    },
    ledgerSemantics: EQUIVALENT_LEDGER_SEMANTICS,
    review: {
      ...review,
      evidenceRefs: {
        historicalBaselineSha256: refs.preStageASnapshotSha256,
        rehearsalPostStageASha256: refs.childCurrentSnapshotSha256,
        grantDifferenceSha256: refs.grantDifferenceSha256,
        roleChronologySha256: refs.roleChronologySha256,
        independentFingerprintsSha256: refs.independentFingerprintsSha256,
        membershipDifferenceSha256: refs.membershipDifferenceSha256,
        canonicalMigrationSha256: refs.canonicalMigrationSha256,
      },
    },
  };
  const result = validateEquivalentStageAEvidence(translated, migration, { targetProfile });
  return {
    ...result,
    mode: "inherited-equivalent-stage-a-evidence-dry-run",
    lineageEvidenceVerified: true,
    parentStageASnapshotVerified: true,
  };
}
