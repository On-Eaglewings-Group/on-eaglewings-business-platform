import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";
import {
  EQUIVALENT_ADOPTION_KIND,
  EQUIVALENT_LEDGER_SEMANTICS,
  INHERITED_EQUIVALENT_ADOPTION_KIND,
  validateInheritedEquivalentStageAEvidence,
  validateEquivalentStageAEvidence,
} from "./stage-a-equivalent-adoption.mjs";
import {
  STAGE_A_AUTH_SCHEMA_EXPECTATION,
  STAGING_TARGET,
  STAGING_TARGET_PROFILES,
  assertExpectedRehearsalRoleMemberships,
} from "./staging-migration-core.mjs";
import { LEGACY_PUBLIC_TABLES } from "./staging-database-state.mjs";

const migration = {
  tag: "0000_common_gauntlet",
  when: 1796237554678,
  sha256: "1bc233a0ed1f9489c4fe0e3b57d4d450812fb228df973ba13047614e0fd91991",
};
const authNames = Object.keys(STAGE_A_AUTH_SCHEMA_EXPECTATION.columns).sort();
const appRole = () => ({
  rolname: "oeg_app", rolsuper: false, rolinherit: true, rolcreaterole: false, rolcreatedb: false,
  rolcanlogin: true, rolreplication: false, rolbypassrls: false, rolconnlimit: -1,
});
const tablePrivilege = (schema, table_name, grantee, app = false) => ({
  schema, table_name, grantee, select: app, insert: app, update: app, delete: app,
  truncate: false, references: false, trigger: false, select_grantable: false, insert_grantable: false,
  update_grantable: false, delete_grantable: false, truncate_grantable: false,
  references_grantable: false, trigger_grantable: false,
});
const dbPrivilege = (grantee) => ({
  database: "neondb", owner: "neondb_owner", acl: null, grantee,
  connect: true, create: false, temporary: false,
});
const schemaPrivilege = (schema, grantee) => ({ schema, grantee, usage: true, create: false });

function makeState(post = false) {
  const historicalOwnerMembership = {
    granted_role: "oeg_office_app", member_role: "neondb_owner", grantor: "cloud_admin",
    admin_option: true, inherit_option: false, set_option: false,
  };
  const rehearsalOwnerMemberships = ["oeg_app", "oeg_office_app"].map((granted_role) => ({
    granted_role, member_role: "neondb_owner", grantor: "cloud_admin",
    admin_option: true, inherit_option: false, set_option: false,
  }));
  const publicTables = LEGACY_PUBLIC_TABLES.map((name) => ({
    schema: "public", name, kind: "r", owner: "neondb_owner", rls_enabled: false, rls_forced: false,
    acl: post ? "public acl includes oeg_app" : "historical acl",
  }));
  const authTables = post ? authNames.map((name) => ({
    schema: "auth", name, kind: "r", owner: "neondb_owner", rls_enabled: false, rls_forced: false, acl: null,
  })) : [];
  const authColumns = post ? Object.entries(STAGE_A_AUTH_SCHEMA_EXPECTATION.columns).flatMap(([table_name, definitions]) =>
    Object.entries(definitions).map(([name, [type, nullable, defaultValue]], ordinal) => ({
      schema: "auth", table_name, ordinal: ordinal + 1, name, type, nullable,
      default: defaultValue, identity: "", generated: "",
    }))) : [];
  const authConstraints = post ? Object.entries(STAGE_A_AUTH_SCHEMA_EXPECTATION.constraints).flatMap(([table_name, values]) =>
    Object.entries(values).map(([name, definition]) => ({
      schema: "auth", table_name, name, type: name.endsWith("_pkey") ? "p" : name.endsWith("_fk") ? "f" : "u",
      validated: true, definition: definition.toUpperCase(),
    }))) : [];
  const authIndexes = post ? Object.entries(STAGE_A_AUTH_SCHEMA_EXPECTATION.indexes).map(([name, [table_name, definition]]) => ({
    schema: "auth", table_name, name, definition: `CREATE INDEX ${name} ON auth.${table_name} ${definition}`,
  })) : [];
  const schemas = post ? ["auth", "public"] : ["public"];
  const rbacRecords = {
    roles: Array.from({ length: 4 }, (_, i) => `role-${i}`),
    permissions: Array.from({ length: 13 }, (_, i) => `permission-${i}`),
    role_permissions: Array.from({ length: 37 }, (_, i) => `assignment-${i}`),
  };
  const publicColumns = LEGACY_PUBLIC_TABLES.map((table_name) => ({ schema: "public", table_name, ordinal: 1, name: "id", type: "text", nullable: false, default: null, identity: "", generated: "" }));
  while (publicColumns.length < 93) {
    const ordinal = publicColumns.length + 1;
    const table_name = LEGACY_PUBLIC_TABLES[ordinal % LEGACY_PUBLIC_TABLES.length];
    publicColumns.push({ schema: "public", table_name, ordinal, name: `field_${ordinal}`, type: "text", nullable: true, default: null, identity: "", generated: "" });
  }
  const publicConstraints = LEGACY_PUBLIC_TABLES.map((table_name) => ({ schema: "public", table_name, name: `${table_name}_pkey`, type: "p", validated: true, definition: "PRIMARY KEY (id)" }));
  while (publicConstraints.length < 100) {
    const ordinal = publicConstraints.length + 1;
    const table_name = LEGACY_PUBLIC_TABLES[ordinal % LEGACY_PUBLIC_TABLES.length];
    publicConstraints.push({ schema: "public", table_name, name: `constraint_${ordinal}`, type: "c", validated: true, definition: "CHECK (true)" });
  }
  const publicIndexes = LEGACY_PUBLIC_TABLES.map((table_name) => ({ schema: "public", table_name, name: `${table_name}_pkey`, definition: `CREATE UNIQUE INDEX ${table_name}_pkey ON public.${table_name} USING btree (id)` }));
  while (publicIndexes.length < 28) {
    const ordinal = publicIndexes.length + 1;
    const table_name = LEGACY_PUBLIC_TABLES[ordinal % LEGACY_PUBLIC_TABLES.length];
    publicIndexes.push({ schema: "public", table_name, name: `index_${ordinal}`, definition: `CREATE INDEX index_${ordinal} ON public.${table_name} USING btree (id)` });
  }
  return {
    schemas,
    schemaOwners: schemas.map((schema) => ({ schema, owner: "neondb_owner", acl: null })),
    tables: [
      ...publicTables,
      { schema: "public", name: "audit_logs_id_seq", kind: "S", owner: "neondb_owner", rls_enabled: false, rls_forced: false, acl: null },
      ...authTables,
    ],
    columns: [...publicColumns, ...authColumns],
    constraints: [...publicConstraints, ...authConstraints],
    indexes: [...publicIndexes, ...authIndexes],
    policies: [], authNonTableObjects: [],
    roleAttributes: [
      { rolname: "neondb_owner", rolsuper: false, rolinherit: true, rolcreaterole: true, rolcreatedb: true, rolcanlogin: true, rolreplication: false, rolbypassrls: true, rolconnlimit: -1 },
      { rolname: "oeg_office_app", rolsuper: false, rolinherit: true, rolcreaterole: false, rolcreatedb: false, rolcanlogin: true, rolreplication: false, rolbypassrls: false, rolconnlimit: -1 },
      ...(post ? [appRole()] : []),
    ],
    databasePrivileges: [dbPrivilege("neondb_owner"), dbPrivilege("oeg_office_app"), ...(post ? [dbPrivilege("oeg_app")] : [])],
    memberships: post ? rehearsalOwnerMemberships : [historicalOwnerMembership],
    schemaPrivileges: [schemaPrivilege("public", "neondb_owner"), schemaPrivilege("public", "oeg_office_app"), ...(post ? [
      { schema: "auth", grantee: "neondb_owner", usage: true, create: true },
      schemaPrivilege("auth", "oeg_app"), schemaPrivilege("public", "oeg_app"),
    ] : [])],
    tablePrivileges: [
      ...LEGACY_PUBLIC_TABLES.flatMap((name) => [tablePrivilege("public", name, "neondb_owner", true), tablePrivilege("public", name, "oeg_office_app", true)]),
      ...(post ? [
        ...LEGACY_PUBLIC_TABLES.map((name) => tablePrivilege("public", name, "oeg_app", true)),
        ...authNames.map((name) => tablePrivilege("auth", name, "oeg_app", true)),
      ] : []),
      ...(post ? authNames.map((name) => ({ ...tablePrivilege("auth", name, "neondb_owner", true), truncate: true, references: true, trigger: true })) : []),
    ],
    defaultPrivileges: [],
    sequences: [{ schema: "public", name: "audit_logs_id_seq", owner: "neondb_owner", owned_table_schema: "public", owned_table: "audit_logs", owned_column: "id", acl: null }],
    sequencePrivileges: [
      { schema: "public", name: "audit_logs_id_seq", grantee: "neondb_owner", usage: true, select: true, update: true, usage_grantable: false, select_grantable: false, update_grantable: false },
      { schema: "public", name: "audit_logs_id_seq", grantee: "oeg_office_app", usage: true, select: true, update: false, usage_grantable: false, select_grantable: false, update_grantable: false },
      ...(post ? [{ schema: "public", name: "audit_logs_id_seq", grantee: "oeg_app", usage: true, select: true, update: false, usage_grantable: false, select_grantable: false, update_grantable: false }] : []),
    ],
    migrationLedger: null,
    publicTableCounts: Object.fromEntries(LEGACY_PUBLIC_TABLES.map((name) => [name, name === "roles" ? "4" : name === "permissions" ? "13" : name === "role_permissions" ? "37" : "0"])),
    publicRowFingerprints: Object.fromEntries(LEGACY_PUBLIC_TABLES.map((name) => [name, createHash("sha256").update(name).digest("hex")])),
    authRowFingerprints: post ? Object.fromEntries(["users", "organizations", "members", "sessions"].map((name) => [name, createHash("sha256").update(`auth-${name}`).digest("hex")])) : {},
    rbacRecords,
    rbacSha256: createHash("sha256").update(JSON.stringify(rbacRecords)).digest("hex"),
    authTableCounts: post ? {
      accounts: "0", invitations: "0", members: "1", organizations: "1", sessions: "0", users: "1", verifications: "0",
    } : {},
    authBootstrap: post ? {
      owner_users: "1", organizations: "1", owner_memberships: "1", owner_sessions: "0", owner_password_credentials: "0",
    } : null,
  };
}

function makeEvidence() {
  const baselineState = makeState(false);
  const postState = makeState(true);
  const target = (branchId, branchName, endpointId, hostname) => ({
    projectId: STAGING_TARGET.projectId, branchId, branchName, parentBranchId: STAGING_TARGET.parentBranchId,
    database: STAGING_TARGET.database, hostname, endpointId,
    parentSnapshot: { lsn: "0/1F048D8", createdAt: "2026-12-16T13:34:48Z" },
  });
  const evidence = {
    format: 1,
    kind: EQUIVALENT_ADOPTION_KIND,
    target: {
      projectId: STAGING_TARGET.projectId, branchId: STAGING_TARGET.branchId, branchName: STAGING_TARGET.branchName,
      parentBranchId: STAGING_TARGET.parentBranchId, database: STAGING_TARGET.database,
      hostname: STAGING_TARGET.hostname, endpointId: STAGING_TARGET.endpointId,
      parentSnapshot: { lsn: "0/1F048D8", createdAt: "2026-12-16T13:34:48Z" },
    },
    canonicalMigration: {
      tag: migration.tag, when: migration.when, sha256: migration.sha256, sourceCommit: "5b903f4b016a961cd9df763ca798533de2e348d6",
      sourceBlob: "f17dd2860c135e24f55c1969798a94fe21f7b004", sourcePath: "drizzle/0000_common_gauntlet.sql", sizeBytes: 4333,
    },
    executionClaim: { kind: "equivalent-result-state-only", historicalSqlBytes: "unknown", claimsCanonicalBytesExecuted: false },
    ledgerSemantics: EQUIVALENT_LEDGER_SEMANTICS,
    historicalBaseline: {
      format: 1,
      target: target("br-dry-meadow-bha3a51l", "oeg-stage-a-pre-migration-baseline-20261216", "ep-snowy-boat-bh4r2myl", "ep-snowy-boat-bh4r2myl.c-10.eu-central-1.aws.neon.tech"),
      capturedAt: "2026-12-23T02:15:05.719702Z", currentWalLsn: "0/1F4A698",
      connectedAs: "neondb_owner", database: "neondb", serverVersionNum: "180007", tls: true, state: baselineState,
    },
    rehearsalPostStageA: {
      format: 1,
      target: target(STAGING_TARGET.branchId, STAGING_TARGET.branchName, STAGING_TARGET.endpointId, STAGING_TARGET.hostname),
      capturedAt: "2026-12-23T02:15:07.990341Z", currentWalLsn: "0/2361358",
      connectedAs: "neondb_owner", database: "neondb", serverVersionNum: "180007", tls: true, state: postState,
    },
    roleChronology: {
      historicalRoles: ["neondb_owner", "oeg_office_app"],
      rehearsalRoles: ["neondb_owner", "oeg_app", "oeg_office_app"],
      oegAppAbsentAtHistoricalSnapshot: true,
      oegAppPresentAtRehearsalCapture: true,
    },
    independentFingerprints: {
      historicalBaseline: {
        roles: "49b4c318151fbdd01c4a6a8cdc5ccafa", permissions: "3c00bb0b44ab387e7be2906c52e69475",
        role_permissions: "24dd6e4c9f3513820de14f21f3942527",
      },
      rehearsalPostStageA: {
        roles: "49b4c318151fbdd01c4a6a8cdc5ccafa", permissions: "3c00bb0b44ab387e7be2906c52e69475",
        role_permissions: "24dd6e4c9f3513820de14f21f3942527",
      },
    },
    grantDifference: {
      role: "oeg_app", historicalRoleExists: false, publicPrivilegeRows: 48, authPrivilegeRows: 28, reviewedSeparately: true,
      aclSnapshot: {
        historical: {
          schemas: baselineState.schemaOwners.map(({ schema, owner, acl }) => ({ schema, owner, acl })),
          relations: baselineState.tables.map(({ schema, name, kind, owner, acl }) => ({ schema, name, kind, owner, acl })),
        },
        rehearsal: {
          schemas: postState.schemaOwners.map(({ schema, owner, acl }) => ({ schema, owner, acl })),
          relations: postState.tables.map(({ schema, name, kind, owner, acl }) => ({ schema, name, kind, owner, acl })),
        },
      },
    },
    membershipDifference: {
      reviewedSeparately: true,
      historicalRows: baselineState.memberships,
      rehearsalRows: postState.memberships,
    },
    review: { approved: true, reviewedBy: "Synthetic test reviewer", reviewedAt: "2026-12-23T02:16:00Z", reviewRecordRef: "OEG-TEST-REVIEW-2026-12-23", evidenceRefs: {} },
  };
  evidence.review.evidenceRefs = {
    historicalBaselineSha256: createHash("sha256").update(JSON.stringify(evidence.historicalBaseline)).digest("hex"),
    rehearsalPostStageASha256: createHash("sha256").update(JSON.stringify(evidence.rehearsalPostStageA)).digest("hex"),
    grantDifferenceSha256: createHash("sha256").update(JSON.stringify(evidence.grantDifference)).digest("hex"),
    roleChronologySha256: createHash("sha256").update(JSON.stringify(evidence.roleChronology)).digest("hex"),
    independentFingerprintsSha256: createHash("sha256").update(JSON.stringify(evidence.independentFingerprints)).digest("hex"),
    membershipDifferenceSha256: createHash("sha256").update(JSON.stringify(evidence.membershipDifference)).digest("hex"),
    canonicalMigrationSha256: createHash("sha256").update(JSON.stringify(evidence.canonicalMigration)).digest("hex"),
  };
  return evidence;
}

const jsonHash = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

function refreshInheritedChildReviewHash(evidence) {
  evidence.review.evidenceRefs.childCurrentSnapshotSha256 = jsonHash(evidence.snapshots.childCurrent);
  return evidence;
}

function makeInheritedEvidence() {
  const evidence = makeEvidence();
  const targetProfile = STAGING_TARGET_PROFILES["dashboard-schema-rehearsal"];
  const branchTarget = (profile) => ({
    projectId: profile.projectId,
    branchId: profile.branchId,
    branchName: profile.branchName,
    parentBranchId: profile.parentBranchId,
    database: profile.database,
    hostname: profile.hostname,
    endpointId: profile.endpointId,
    parentSnapshot: { lsn: profile.parentLsn ?? "0/1F048D8", createdAt: profile.parentTimestamp ?? "2026-12-16T13:34:48Z" },
  });
  const historicalBaseline = structuredClone(evidence.historicalBaseline);
  const childCurrent = structuredClone(evidence.rehearsalPostStageA);
  childCurrent.target = branchTarget(targetProfile);
  childCurrent.capturedAt = "2026-12-24T20:15:00Z";
  childCurrent.state.authTableCounts.sessions = "3";
  childCurrent.state.authBootstrap.owner_sessions = "3";
  const parentStageA = structuredClone(childCurrent);
  parentStageA.target = branchTarget(STAGING_TARGET_PROFILES.original);
  parentStageA.capturedAt = "2026-12-24T20:02:00Z";
  const adoption = {
    kind: "reviewed-inherited-equivalent-state",
    exactSqlBytesExecutedOnChild: false,
    parentBranchId: targetProfile.parentBranchId,
    parentLsn: targetProfile.parentLsn,
    parentTimestamp: targetProfile.parentTimestamp,
    parentStateEvidenceRef: "parent-stage-a-state-record-2026-12-24",
    parentStateSha256: jsonHash(parentStageA),
    lineageEvidenceRef: "neon-control-plane-lineage-record-2026-12-24",
  };
  const evidenceRefs = {
    preStageASnapshotSha256: jsonHash(historicalBaseline),
    parentStageASnapshotSha256: jsonHash(parentStageA),
    childCurrentSnapshotSha256: jsonHash(childCurrent),
    lineageSha256: jsonHash({
      branchId: targetProfile.branchId,
      parentBranchId: targetProfile.parentBranchId,
      parentLsn: targetProfile.parentLsn,
      parentTimestamp: targetProfile.parentTimestamp,
      parentStateEvidenceRef: adoption.parentStateEvidenceRef,
      parentStateSha256: adoption.parentStateSha256,
      lineageEvidenceRef: adoption.lineageEvidenceRef,
    }),
    adoptionSha256: jsonHash(adoption),
    canonicalMigrationSha256: jsonHash(evidence.canonicalMigration),
    grantDifferenceSha256: jsonHash(evidence.grantDifference),
    roleChronologySha256: jsonHash(evidence.roleChronology),
    independentFingerprintsSha256: jsonHash(evidence.independentFingerprints),
    membershipDifferenceSha256: jsonHash(evidence.membershipDifference),
  };
  const approvalRecordSha256 = createHash("sha256").update("independent-approval-record").digest("hex");
  const review = {
    approved: true,
    reviewedBy: "Independent reviewer",
    reviewedAt: "2026-12-24T20:20:00Z",
    reviewRecordRef: "OEG-REVIEW-2026-12-24-001",
    approvalRecordSha256,
    evidenceRefs: {
      ...evidenceRefs,
      reviewApprovalSha256: jsonHash({
        approved: true,
        reviewedBy: "Independent reviewer",
        reviewedAt: "2026-12-24T20:20:00Z",
        reviewRecordRef: "OEG-REVIEW-2026-12-24-001",
        approvalRecordSha256,
      }),
    },
  };
  return {
    ...evidence,
    kind: INHERITED_EQUIVALENT_ADOPTION_KIND,
    target: {
      projectId: targetProfile.projectId,
      branchId: targetProfile.branchId,
      branchName: targetProfile.branchName,
      parentBranchId: targetProfile.parentBranchId,
      parentSnapshot: { lsn: targetProfile.parentLsn, createdAt: targetProfile.parentTimestamp },
      endpointId: targetProfile.endpointId,
      hostname: targetProfile.hostname,
      database: targetProfile.database,
    },
    preparedBy: "Repository preparer",
    adoption,
    executionClaim: {
      kind: "inherited-equivalent-result-state-only",
      historicalSqlBytes: "unknown",
      claimsCanonicalBytesExecuted: false,
    },
    ledgerSemantics: EQUIVALENT_LEDGER_SEMANTICS,
    snapshots: { preStageA: historicalBaseline, parentStageA, childCurrent },
    review,
  };
}

test("equivalent-state evidence dry-run accepts a complete reviewed fixture without connection fields", () => {
  const result = validateEquivalentStageAEvidence(makeEvidence(), migration);
  assert.equal(result.valid, true);
  assert.equal(result.databaseConnectionOpened, false);
  assert.equal(result.migrationSqlExecuted, false);
  assert.equal(result.ledgerWritten, false);
  assert.match(result.ledgerHashMeaning, /does not identify or claim the historical SQL bytes executed/);
});

test("inherited-equivalent evidence binds exact target, lineage, full state, three sessions, and independent approval", () => {
  const evidence = makeInheritedEvidence();
  const result = validateInheritedEquivalentStageAEvidence(evidence, migration);
  assert.equal(result.valid, true);
  assert.equal(result.mode, "inherited-equivalent-stage-a-evidence-dry-run");
  assert.equal(result.databaseConnectionOpened, false);
  assert.equal(result.migrationSqlExecuted, false);
  assert.equal(result.ledgerWritten, false);

  const wrongTarget = makeInheritedEvidence();
  wrongTarget.target.parentSnapshot.lsn = "0/DEADBEEF";
  assert.throws(() => validateInheritedEquivalentStageAEvidence(wrongTarget, migration), /target or branch checkpoint/);
  const wrongEndpoint = makeInheritedEvidence();
  wrongEndpoint.target.endpointId = "ep-wrong";
  assert.throws(() => validateInheritedEquivalentStageAEvidence(wrongEndpoint, migration), /target or branch checkpoint/);

  const missingCatalog = makeInheritedEvidence();
  delete missingCatalog.snapshots.childCurrent.state.indexes;
  refreshInheritedChildReviewHash(missingCatalog);
  assert.throws(() => validateInheritedEquivalentStageAEvidence(missingCatalog, migration), /child-current snapshot.indexes/);

  const changedSessions = makeInheritedEvidence();
  changedSessions.snapshots.childCurrent.state.authTableCounts.sessions = "2";
  changedSessions.snapshots.childCurrent.state.authBootstrap.owner_sessions = "2";
  refreshInheritedChildReviewHash(changedSessions);
  assert.throws(() => validateInheritedEquivalentStageAEvidence(changedSessions, migration), /owner, organization, membership, and session rows match/);

  const wrongSessionFingerprint = makeInheritedEvidence();
  wrongSessionFingerprint.snapshots.childCurrent.state.authRowFingerprints.sessions = "0".repeat(64);
  refreshInheritedChildReviewHash(wrongSessionFingerprint);
  assert.throws(() => validateInheritedEquivalentStageAEvidence(wrongSessionFingerprint, migration), /owner, organization, membership, and session rows match/);

  const wrongOwner = makeInheritedEvidence();
  wrongOwner.snapshots.childCurrent.state.authRowFingerprints.users = "0".repeat(64);
  refreshInheritedChildReviewHash(wrongOwner);
  assert.throws(() => validateInheritedEquivalentStageAEvidence(wrongOwner, migration), /owner, organization, membership, and session rows match/);

  const wrongOrganizationMembership = makeInheritedEvidence();
  wrongOrganizationMembership.snapshots.childCurrent.state.authRowFingerprints.members = "0".repeat(64);
  refreshInheritedChildReviewHash(wrongOrganizationMembership);
  assert.throws(() => validateInheritedEquivalentStageAEvidence(wrongOrganizationMembership, migration), /owner, organization, membership, and session rows match/);

  const excessiveGrant = makeInheritedEvidence();
  excessiveGrant.snapshots.childCurrent.state.tablePrivileges.find((row) => row.schema === "auth" && row.table_name === "users" && row.grantee === "oeg_app").truncate = true;
  refreshInheritedChildReviewHash(excessiveGrant);
  assert.throws(() => validateInheritedEquivalentStageAEvidence(excessiveGrant, migration), /privilege|state difference/);

  const changedRbac = makeInheritedEvidence();
  changedRbac.snapshots.childCurrent.state.rbacRecords.roles[0] = "different-role-value";
  changedRbac.snapshots.childCurrent.state.rbacSha256 = jsonHash(changedRbac.snapshots.childCurrent.state.rbacRecords);
  refreshInheritedChildReviewHash(changedRbac);
  assert.throws(() => validateInheritedEquivalentStageAEvidence(changedRbac, migration), /fingerprints|data preservation|state difference|parent-to-child/);

  const unexpectedAuthObject = makeInheritedEvidence();
  unexpectedAuthObject.snapshots.childCurrent.state.tables.push({ schema: "auth", name: "unexpected", kind: "r", owner: "neondb_owner", rls_enabled: false, rls_forced: false, acl: null });
  refreshInheritedChildReviewHash(unexpectedAuthObject);
  assert.throws(() => validateInheritedEquivalentStageAEvidence(unexpectedAuthObject, migration), /unexpected relations|state difference/);

  const forgedExecutionClaim = makeInheritedEvidence();
  forgedExecutionClaim.executionClaim.claimsCanonicalBytesExecuted = true;
  assert.throws(() => validateInheritedEquivalentStageAEvidence(forgedExecutionClaim, migration), /claims or implies/);

  const noApproval = makeInheritedEvidence();
  noApproval.review.approved = false;
  assert.throws(() => validateInheritedEquivalentStageAEvidence(noApproval, migration), /explicit independent reviewer approval/);

  const selfReview = makeInheritedEvidence();
  selfReview.review.reviewedBy = selfReview.preparedBy;
  assert.throws(() => validateInheritedEquivalentStageAEvidence(selfReview, migration), /approval metadata/);

  const missingApprovalEvidence = makeInheritedEvidence();
  delete missingApprovalEvidence.review.approvalRecordSha256;
  assert.throws(() => validateInheritedEquivalentStageAEvidence(missingApprovalEvidence, migration), /approval metadata/);

  const wrongHash = makeInheritedEvidence();
  wrongHash.canonicalMigration.sha256 = "0".repeat(64);
  assert.throws(() => validateInheritedEquivalentStageAEvidence(wrongHash, migration), /canonical 0000 artifact/);

  const wrongParentEvidence = makeInheritedEvidence();
  wrongParentEvidence.adoption.parentStateSha256 = "0".repeat(64);
  assert.throws(() => validateInheritedEquivalentStageAEvidence(wrongParentEvidence, migration), /parent-state evidence hash/);
});

test("equivalent-state evidence rejects missing snapshots, target mismatch, or changed public state", () => {
  const incomplete = makeEvidence();
  delete incomplete.historicalBaseline.state.schemaOwners;
  assert.throws(() => validateEquivalentStageAEvidence(incomplete, migration), /missing historical baseline snapshot.schemaOwners/);
  const wrongTarget = makeEvidence();
  wrongTarget.rehearsalPostStageA.target.branchId = "br-lively-heart-bhhc2fce";
  assert.throws(() => validateEquivalentStageAEvidence(wrongTarget, migration), /target identity is incomplete or mismatched/);
  const changed = makeEvidence();
  changed.rehearsalPostStageA.state.publicRowFingerprints.roles = "f".repeat(64);
  assert.throws(() => validateEquivalentStageAEvidence(changed, migration), /changed public data preservation evidence/);
  const catalogChange = makeEvidence();
  catalogChange.rehearsalPostStageA.state.columns[0].type = "integer";
  assert.throws(() => validateEquivalentStageAEvidence(catalogChange, migration), /changed public catalog structure/);
});

test("equivalent-state adoption rejects unexpected auth objects, incorrect grants, and altered role state", () => {
  const extraAuth = makeEvidence();
  extraAuth.rehearsalPostStageA.state.tables.push({ schema: "auth", name: "unexpected", kind: "r", owner: "neondb_owner", rls_enabled: false, rls_forced: false, acl: null });
  assert.throws(() => validateEquivalentStageAEvidence(extraAuth, migration), /unexpected relations/);
  const extraGrant = makeEvidence();
  extraGrant.rehearsalPostStageA.state.tablePrivileges.find((row) => row.grantee === "oeg_app" && row.schema === "public").truncate = true;
  assert.throws(() => validateEquivalentStageAEvidence(extraGrant, migration), /unexpected oeg_app privilege/);
  const aclChange = makeEvidence();
  aclChange.rehearsalPostStageA.state.tables.find((row) => row.schema === "public" && row.name === "roles").acl = "unexpected grant option";
  assert.throws(() => validateEquivalentStageAEvidence(aclChange, migration), /complete schema\/table ACL snapshots/);
  const unsafeRole = makeEvidence();
  unsafeRole.rehearsalPostStageA.state.roleAttributes.find((row) => row.rolname === "oeg_app").rolbypassrls = true;
  assert.throws(() => validateEquivalentStageAEvidence(unsafeRole, migration), /unsafe oeg_app role attributes/);
  const sequenceGrant = makeEvidence();
  const appSequence = sequenceGrant.rehearsalPostStageA.state.sequencePrivileges.find((row) => row.grantee === "oeg_app");
  appSequence.select_grantable = true;
  assert.throws(() => validateEquivalentStageAEvidence(sequenceGrant, migration), /unexpected sequence privileges/);
});

test("PostgreSQL 18 creator memberships are accepted only in the exact expected state", () => {
  const evidence = makeEvidence();
  assert.equal(validateEquivalentStageAEvidence(evidence, migration).valid, true);
  const membership = {
    granted_role: "oeg_app", member_role: "neondb_owner", grantor: "cloud_admin",
    admin_option: true, inherit_option: false, set_option: false,
  };
  assert.equal(assertExpectedRehearsalRoleMemberships([membership, { ...membership, granted_role: "oeg_office_app" }]), true);
  for (const altered of [
    { ...membership, grantor: "neondb_owner" },
    { ...membership, inherit_option: true },
    { ...membership, set_option: true },
    { ...membership, admin_option: false },
    { ...membership, member_role: "oeg_office_app" },
    { ...membership, member_role: "oeg_app" },
  ]) {
    assert.throws(() => assertExpectedRehearsalRoleMemberships([
      altered,
      { ...membership, granted_role: "oeg_office_app" },
    ]), /exact PostgreSQL 18 creator-membership state/);
  }
  const extraMembership = makeEvidence();
  extraMembership.rehearsalPostStageA.state.memberships.push({
    ...membership, member_role: "oeg_office_app",
  });
  assert.throws(() => validateEquivalentStageAEvidence(extraMembership, migration), /exact PostgreSQL 18 creator-membership state/);
});

test("fresh snapshot evidence must be TLS-verified and identify its capture role", () => {
  const nonTls = makeEvidence();
  nonTls.historicalBaseline.tls = false;
  assert.throws(() => validateEquivalentStageAEvidence(nonTls, migration), /TLS-verified PostgreSQL 18 operator capture identity/);
  const missingRole = makeEvidence();
  delete missingRole.rehearsalPostStageA.connectedAs;
  assert.throws(() => validateEquivalentStageAEvidence(missingRole, migration), /TLS-verified PostgreSQL 18 operator capture identity/);
});

test("equivalent-state evidence rejects misleading exact-source claims and missing review", () => {
  const wrongHash = makeEvidence();
  wrongHash.canonicalMigration.sha256 = "0".repeat(64);
  assert.throws(() => validateEquivalentStageAEvidence(wrongHash, migration), /canonical Stage A migration artifact/);
  const misleading = makeEvidence();
  misleading.executionClaim.historicalSqlBytes = migration.sha256;
  assert.throws(() => validateEquivalentStageAEvidence(misleading, migration), /misrepresents historical source provenance/);
  const unreviewed = makeEvidence();
  unreviewed.review.approved = false;
  assert.throws(() => validateEquivalentStageAEvidence(unreviewed, migration), /lacks explicit independent review approval/);
  const noEvidenceRef = makeEvidence();
  noEvidenceRef.review.evidenceRefs = {};
  assert.throws(() => validateEquivalentStageAEvidence(noEvidenceRef, migration), /missing or mismatched reviewer evidence hashes/);
  const placeholderReviewer = makeEvidence();
  placeholderReviewer.review.reviewedBy = "actual reviewer identity";
  assert.throws(() => validateEquivalentStageAEvidence(placeholderReviewer, migration), /placeholder reviewer identity/);
  const missingReviewRecord = makeEvidence();
  missingReviewRecord.review.reviewRecordRef = "";
  assert.throws(() => validateEquivalentStageAEvidence(missingReviewRecord, migration), /placeholder external review record reference/);
  const authPolicy = makeEvidence();
  authPolicy.rehearsalPostStageA.state.policies.push({ schema: "auth", table_name: "users", name: "surprise", permissive: "PERMISSIVE", roles: ["public"], cmd: "SELECT", qual: null, with_check: null });
  assert.throws(() => validateEquivalentStageAEvidence(authPolicy, migration), /auth schema has unexpected RLS policies/);
});

test("CLI equivalent-state dry-run is file-only and never asks for a database URL", async () => {
  const folder = await mkdtemp(join(tmpdir(), "oeg-equivalent-"));
  const evidencePath = join(folder, "evidence.json");
  try {
    await writeFile(evidencePath, `${JSON.stringify(makeEvidence(), null, 2)}\n`, { flag: "wx" });
    const result = spawnSync(process.execPath, [
      "scripts/staged-migration.mjs", "reconcile-equivalent",
      "--confirm-project-id", STAGING_TARGET.projectId,
      "--confirm-branch-id", STAGING_TARGET.branchId,
      "--equivalent-evidence", evidencePath, "--dry-run",
    ], { encoding: "utf8", env: { ...process.env, OEG_STAGING_DATABASE_URL: "" } });
    assert.equal(result.status, 0, result.stderr);
    const output = JSON.parse(result.stdout);
    assert.equal(output.databaseConnectionOpened, false);
    assert.equal(output.ledgerWritten, false);
    assert.equal(output.migrationSqlExecuted, false);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});
