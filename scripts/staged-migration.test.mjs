import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { readMigrationFiles } from "drizzle-orm/migrator";
import test from "node:test";
import { validateStageBPreState } from "./staged-migration.mjs";
import {
  assertCanCreateLedgerSchema,
  assertOwnerBootstrapCounts,
  assertSessionPreserved,
  assertTargetProfileManifest,
  assertEncryptedTransport,
  assertStageAReconciliationLedgerAbsent,
  assertStagePrerequisites,
  assertTargetConfirmation,
  assertMigrationNotApplied,
  comparePreservedState,
  executeMigrationBatch,
  reconcileStageALedger,
  expectedExecutionHistory,
  expectedStageTags,
  parseOperatorConnectionString,
  verifiedTlsConnectionString,
  STAGE_A_AUTH_SCHEMA_EXPECTATION,
  STAGE_A_SOURCE_COMMIT,
  STAGING_TARGET,
  STAGING_TARGET_PROFILES,
  sessionFingerprint,
  StagingMigrationError,
  validateAppliedStageAEvidence,
  validateLedgerRows,
  validateStageAAuthSchema,
  verifyMigrationSources,
} from "./staging-migration-core.mjs";
import { assertMigrationResult, assertRuntimeRateLimitPrivileges, validateAppliedStageAState } from "./staged-migration.mjs";
import { LEGACY_PUBLIC_TABLES } from "./staging-database-state.mjs";

const operatorUrl = (user = "neondb_owner", host = STAGING_TARGET.hostname) =>
  `postgresql://${user}:secret@${host}/neondb?sslmode=require&channel_binding=require`;

test("operator connection parsing pins the rehearsal endpoint and TLS", () => {
  const parsed = parseOperatorConnectionString(operatorUrl());
  assert.equal(parsed.hostname, STAGING_TARGET.hostname);
  assert.equal(parsed.pathname, "/neondb");
  assert.throws(() => parseOperatorConnectionString(operatorUrl("oeg_app")), StagingMigrationError);
  assert.throws(() => parseOperatorConnectionString(operatorUrl("oeg_office_app")), StagingMigrationError);
  assert.throws(() => parseOperatorConnectionString(operatorUrl("operator", "production.example")), StagingMigrationError);
  assert.throws(() => parseOperatorConnectionString(operatorUrl().replace("channel_binding=require", "channel_binding=disable")), StagingMigrationError);
  assert.throws(() => parseOperatorConnectionString(operatorUrl().replace("&channel_binding=require", "")), StagingMigrationError);
  assert.equal(new URL(verifiedTlsConnectionString(operatorUrl())).searchParams.get("sslmode"), "verify-full");
});

test("connection target requires explicit project and branch acknowledgement", () => {
  assertTargetConfirmation({ projectId: STAGING_TARGET.projectId, branchId: STAGING_TARGET.branchId });
  assert.throws(() => assertTargetConfirmation({ projectId: STAGING_TARGET.projectId, branchId: "production" }), StagingMigrationError);
});

test("the dashboard schema rehearsal is an explicit manifest-pinned target profile", async () => {
  const manifest = JSON.parse(await readFile(new URL("../drizzle/staging-migration-manifest.json", import.meta.url), "utf8"));
  const target = STAGING_TARGET_PROFILES["dashboard-schema-rehearsal"];
  assert.equal(target.branchId, "br-fragrant-hill-bhe90l7n");
  assert.equal(target.parentBranchId, "br-purple-silence-bhexzvvh");
  assert.equal(target.endpointId, "ep-delicate-art-bhos8ibj");
  assertTargetProfileManifest(manifest, "dashboard-schema-rehearsal");
  assert.throws(() => assertTargetProfileManifest({ ...manifest, targetProfiles: {} }, "dashboard-schema-rehearsal"), /does not exactly pin/);
  assert.throws(() => assertTargetProfileManifest({ ...manifest, targetProfiles: {
    ...manifest.targetProfiles,
    "dashboard-schema-rehearsal": { ...manifest.targetProfiles["dashboard-schema-rehearsal"], parentBranchId: "br-lively-heart-bhhc2fce" },
  } }, "dashboard-schema-rehearsal"), /does not exactly pin/);
  assertTargetProfileManifest(manifest, "original");
  assert.throws(() => assertTargetProfileManifest(manifest, "unlisted-branch"), /does not exactly pin/);
  const child = spawnSync(process.execPath, ["--input-type=module", "-e", `
    import { STAGING_TARGET } from './scripts/staging-migration-core.mjs';
    import { resolveCaptureTarget } from './scripts/capture-staging-state.mjs';
    process.stdout.write(JSON.stringify({ target: STAGING_TARGET, capture: resolveCaptureTarget('rehearsal') }));
  `], {
    cwd: process.cwd(),
    encoding: "utf8",
    env: { ...process.env, OEG_STAGING_TARGET_PROFILE: "dashboard-schema-rehearsal" },
  });
  assert.equal(child.status, 0, child.stderr);
  const selected = JSON.parse(child.stdout);
  assert.equal(selected.target.branchId, target.branchId);
  assert.equal(selected.capture.hostname, target.hostname);
  assert.equal(selected.capture.parentSnapshot.lsn, target.parentLsn);
  assert.equal(selected.capture.parentSnapshot.createdAt, target.parentTimestamp);
});

test("existing authentication sessions are accepted and must remain byte-for-byte equivalent", () => {
  assert.equal(assertOwnerBootstrapCounts({ users: 1, organizations: 1, owner_memberships: 1, sessions: 3 }, 3), true);
  assert.equal(assertOwnerBootstrapCounts({ users: 1, organizations: 1, owner_memberships: 1, sessions: 2 }, 3), false);
  assert.equal(assertOwnerBootstrapCounts({ users: 1, organizations: 1, owner_memberships: 1, sessions: 0 }), true);
  assert.equal(assertOwnerBootstrapCounts({ users: 2, organizations: 1, owner_memberships: 1, sessions: 3 }), false);
  const rows = [
    { id: "s2", token: "test-token-2", user_id: "u1", expires_at: "2030", created_at: "2026", updated_at: "2026", ip_address: null, user_agent: null, active_organization_id: "org1" },
    { id: "s1", token: "test-token-1", user_id: "u1", expires_at: "2030", created_at: "2026", updated_at: "2026", ip_address: null, user_agent: null, active_organization_id: "org1" },
  ];
  const before = sessionFingerprint(rows);
  const sameRowsDifferentOrder = sessionFingerprint([...rows].reverse());
  assert.equal(before.count, 2);
  assert.equal(assertSessionPreserved(before, sameRowsDifferentOrder), true);
  assert.throws(() => assertSessionPreserved(before, sessionFingerprint([...rows, { ...rows[0], id: "s3" }])), /sessions changed/);
  assert.throws(() => assertSessionPreserved(before, sessionFingerprint([{ ...rows[0], token: "changed-token" }, rows[1]])), /sessions changed/);
  assert.equal(JSON.stringify(before).includes("test-token"), false);
});

test("inherited adoption rejects invalid evidence before attempting a database connection", async () => {
  const directory = await mkdtemp(join(tmpdir(), "oeg-inherited-adoption-test-"));
  const evidencePath = join(directory, "incomplete.json");
  try {
    await writeFile(evidencePath, "{}\n", { flag: "wx" });
    const child = spawnSync(process.execPath, [
      "scripts/staged-migration.mjs", "adopt-inherited",
      "--confirm-project-id", "autumn-paper-57951420",
      "--confirm-branch-id", "br-fragrant-hill-bhe90l7n",
      "--inherited-evidence", evidencePath,
      "--dry-run",
    ], {
      cwd: process.cwd(),
      encoding: "utf8",
      env: { ...process.env, OEG_STAGING_TARGET_PROFILE: "dashboard-schema-rehearsal", OEG_STAGING_DATABASE_URL: "" },
    });
    assert.equal(child.status, 1);
    assert.match(child.stderr, /mismatched inherited-adoption target/);
    assert.doesNotMatch(child.stderr, /OEG_STAGING_DATABASE_URL is required/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("manifest pins every current numbered migration source and original journal time", async () => {
  const journal = JSON.parse(await readFile(new URL("../drizzle/meta/_journal.json", import.meta.url), "utf8"));
  const manifest = JSON.parse(await readFile(new URL("../drizzle/staging-migration-manifest.json", import.meta.url), "utf8"));
  const sqlByTag = {};
  for (const entry of journal.entries) {
    sqlByTag[entry.tag] = await readFile(new URL(`../drizzle/${entry.tag}.sql`, import.meta.url), "utf8");
  }
  const checked = verifyMigrationSources(journal, manifest.entries, sqlByTag);
  assert.equal(checked.length, 7);
  assert.equal(checked[4].tag, "0004_rls_tenant_isolation");
  assert.throws(() => verifyMigrationSources(journal, manifest.entries, {
    ...sqlByTag,
    [journal.entries[0].tag]: `${sqlByTag[journal.entries[0].tag]}\n-- unexpected edit`,
  }), /checksum mismatch/);
  assert.equal(createHash("sha256").update(sqlByTag[journal.entries[0].tag]).digest("hex"), manifest.entries[0].sha256);
});

test("installed Drizzle parser reads the exact seven locked migrations and timestamps", async () => {
  const manifest = JSON.parse(await readFile(new URL("../drizzle/staging-migration-manifest.json", import.meta.url), "utf8"));
  const parsed = readMigrationFiles({ migrationsFolder: resolve("drizzle") });
  assert.equal(parsed.length, manifest.entries.length);
  for (let index = 0; index < parsed.length; index += 1) {
    assert.equal(parsed[index].folderMillis, manifest.entries[index].when);
    assert.equal(parsed[index].hash, manifest.entries[index].sha256);
    assert.ok(Array.isArray(parsed[index].sql) && parsed[index].sql.length > 0);
  }
});

test("stage ordering preserves journal identities and applies tracking before RLS", () => {
  assert.deepEqual(expectedStageTags("B"), [
    "0001_organization_scope",
    "0002_opportunities_and_follow_ups",
    "0003_auth_rate_limits",
  ]);
  assert.deepEqual(expectedExecutionHistory("B"), ["0000_common_gauntlet"]);
  assert.deepEqual(expectedExecutionHistory("B", { after: true }), [
    "0000_common_gauntlet",
    "0001_organization_scope",
    "0002_opportunities_and_follow_ups",
    "0003_auth_rate_limits",
  ]);
  assert.deepEqual(expectedStageTags("C"), [
    "0005_project_tracking_and_actual_revenue",
    "0006_project_actual_expenses",
  ]);
  assert.deepEqual(expectedExecutionHistory("C", { after: true }), [
    "0000_common_gauntlet",
    "0001_organization_scope",
    "0002_opportunities_and_follow_ups",
    "0003_auth_rate_limits",
    "0005_project_tracking_and_actual_revenue",
    "0006_project_actual_expenses",
  ]);
  assert.deepEqual(expectedStageTags("D"), ["0004_rls_tenant_isolation"]);
  assert.deepEqual(expectedExecutionHistory("D"), [
    "0000_common_gauntlet",
    "0001_organization_scope",
    "0002_opportunities_and_follow_ups",
    "0003_auth_rate_limits",
    "0005_project_tracking_and_actual_revenue",
    "0006_project_actual_expenses",
  ]);
  assert.deepEqual(expectedExecutionHistory("D", { after: true }), [
    "0000_common_gauntlet",
    "0001_organization_scope",
    "0002_opportunities_and_follow_ups",
    "0003_auth_rate_limits",
    "0005_project_tracking_and_actual_revenue",
    "0006_project_actual_expenses",
    "0004_rls_tenant_isolation",
  ]);
});

test("0006 project expense migration requires the typed column and non-negative constraint", () => {
  const complete = {
    columns: [{ schema: "public", table_name: "client_projects", name: "actual_expense", type: "numeric(14,2)" }],
    constraints: [{ schema: "public", table_name: "client_projects", name: "client_projects_actual_expense_check" }],
  };
  assert.equal(assertMigrationResult("0006_project_actual_expenses", complete), undefined);
  assert.throws(() => assertMigrationResult("0006_project_actual_expenses", { columns: complete.columns, constraints: [] }), /project expense tracking is incomplete/);
});

test("Stage B migration postconditions require the corrected relationship-only delete actions", () => {
  const stageOneConstraints = [
    "divisions_organization_id_organizations_id_fk", "crm_accounts_organization_id_organizations_id_fk",
    "crm_contacts_organization_id_organizations_id_fk", "crm_notes_organization_id_organizations_id_fk",
    "crm_account_relationships_organization_id_organizations_id_fk", "client_projects_organization_id_organizations_id_fk",
    "audit_logs_organization_id_organizations_id_fk", "crm_accounts_id_organization_id_unique",
    "divisions_id_organization_id_unique", "crm_contacts_account_organization_fk", "crm_notes_account_organization_fk",
    "crm_account_relationships_account_organization_fk", "client_projects_account_organization_fk",
    "client_projects_division_organization_fk",
  ].map((name) => ({ schema: "public", table_name: name.split("_")[0] === "client" ? "client_projects" : name.split("_")[0], name, validated: true, definition: "foreign key" }));
  for (const row of stageOneConstraints) {
    if (row.name.startsWith("client_projects_")) row.table_name = "client_projects";
    if (row.name.startsWith("crm_accounts_")) row.table_name = "crm_accounts";
    if (row.name.startsWith("crm_contacts_")) row.table_name = "crm_contacts";
    if (row.name.startsWith("crm_notes_")) row.table_name = "crm_notes";
    if (row.name.startsWith("crm_account_relationships_")) row.table_name = "crm_account_relationships";
    if (row.name.startsWith("divisions_")) row.table_name = "divisions";
    if (row.name.startsWith("audit_logs_")) row.table_name = "audit_logs";
  }
  stageOneConstraints.find((row) => row.name === "client_projects_division_organization_fk").definition =
    "FOREIGN KEY (responsible_division_id, organization_id) REFERENCES public.divisions(id, organization_id) ON DELETE SET NULL (responsible_division_id)";
  const stageOneState = {
    columns: ["divisions", "crm_accounts", "crm_contacts", "crm_notes", "crm_account_relationships", "client_projects", "audit_logs"]
      .map((table_name) => ({ schema: "public", table_name, name: "organization_id", nullable: true })),
    constraints: stageOneConstraints.map((row) => row.name.endsWith("_required_check") ? { ...row, validated: false } : row),
    indexes: ["divisions", "crm_accounts", "crm_contacts", "crm_notes", "crm_account_relationships", "client_projects", "audit_logs"]
      .map((table) => ({ schema: "public", name: `${table}_organization_id_index` })),
  };
  // Add all seven NOT VALID required-check records required by migration 0001.
  for (const table of ["divisions", "crm_accounts", "crm_contacts", "crm_notes", "crm_account_relationships", "client_projects", "audit_logs"]) {
    stageOneState.constraints.push({ schema: "public", table_name: table, name: `${table}_organization_id_required_check`, validated: false, definition: "check" });
  }
  assertMigrationResult("0001_organization_scope", stageOneState);
  const unsafeDivisionDelete = structuredClone(stageOneState);
  unsafeDivisionDelete.constraints.find((row) => row.name === "client_projects_division_organization_fk").definition = "FOREIGN KEY (responsible_division_id, organization_id) REFERENCES divisions(id, organization_id)";
  assert.throws(() => assertMigrationResult("0001_organization_scope", unsafeDivisionDelete), /0001 verification failed/);

  const stageTwoState = {
    tables: ["opportunities", "follow_ups"].map((name) => ({ schema: "public", name, kind: "r" })),
    columns: ["opportunities", "follow_ups"].map((table_name) => ({ schema: "public", table_name, name: "organization_id", type: "text", nullable: false })),
    constraints: [],
  };
  for (const table of ["opportunities", "follow_ups"]) {
    stageTwoState.constraints.push(
      { schema: "public", table_name: table, name: `${table}_pkey` },
      { schema: "public", table_name: table, name: `${table}_organization_id_fkey` },
      { schema: "public", table_name: table, name: `${table}_organization_id_required_check` },
      { schema: "public", table_name: table, name: `${table}_id_organization_id_unique` },
    );
  }
  stageTwoState.constraints.push(
    { schema: "public", table_name: "opportunities", name: "opportunities_account_organization_fk", definition: "FOREIGN KEY (account_id, organization_id) REFERENCES public.crm_accounts(id, organization_id) ON DELETE SET NULL (account_id)" },
    { schema: "public", table_name: "opportunities", name: "opportunities_division_organization_fk", definition: "FOREIGN KEY (division_id, organization_id) REFERENCES public.divisions(id, organization_id) ON DELETE SET NULL (division_id)" },
    { schema: "public", table_name: "follow_ups", name: "follow_ups_account_organization_fk", definition: "FOREIGN KEY (account_id, organization_id) REFERENCES public.crm_accounts(id, organization_id) ON DELETE SET NULL (account_id)" },
  );
  assertMigrationResult("0002_opportunities_and_follow_ups", stageTwoState);
  const unsafeAccountDelete = structuredClone(stageTwoState);
  unsafeAccountDelete.constraints.find((row) => row.name === "opportunities_account_organization_fk").definition = "NO ACTION";
  assert.throws(() => assertMigrationResult("0002_opportunities_and_follow_ups", unsafeAccountDelete), /0002 verification failed/);
});

test("0003 runtime postcondition fails closed unless oeg_app has exact DML and sequence privileges", () => {
  const state = {
    tablePrivileges: [{ schema: "auth", table_name: "rate_limits", grantee: "oeg_app", select: true, insert: true, update: true, delete: true, truncate: false, references: false, trigger: false, select_grantable: false, insert_grantable: false, update_grantable: false, delete_grantable: false, truncate_grantable: false, references_grantable: false, trigger_grantable: false }],
    sequencePrivileges: [
      { schema: "public", name: "audit_logs_id_seq", grantee: "oeg_app", usage: true, select: true, update: false, usage_grantable: false, select_grantable: false, update_grantable: false },
      { schema: "drizzle", name: "__drizzle_migrations_id_seq", grantee: "oeg_app", usage: false, select: false, update: false, usage_grantable: false, select_grantable: false, update_grantable: false },
    ],
  };
  assert.equal(assertRuntimeRateLimitPrivileges(state), true);
  const noInsert = structuredClone(state);
  noInsert.tablePrivileges[0].insert = false;
  assert.throws(() => assertRuntimeRateLimitPrivileges(noInsert), /lacks the exact required auth.rate_limits DML/);
  const tableGrantOption = structuredClone(state);
  tableGrantOption.tablePrivileges[0].delete_grantable = true;
  assert.throws(() => assertRuntimeRateLimitPrivileges(tableGrantOption), /lacks the exact required auth.rate_limits DML/);
  const inheritedGrantOption = structuredClone(state);
  inheritedGrantOption.tablePrivileges[0].insert_grantable = true;
  assert.throws(() => assertRuntimeRateLimitPrivileges(inheritedGrantOption), /lacks the exact required auth.rate_limits DML/);
  const grantOption = structuredClone(state);
  grantOption.sequencePrivileges[0].usage_grantable = true;
  assert.throws(() => assertRuntimeRateLimitPrivileges(grantOption), /sequence privileges are missing or excessive/);
  const extraSequence = structuredClone(state);
  extraSequence.sequencePrivileges[1].usage = true;
  assert.throws(() => assertRuntimeRateLimitPrivileges(extraSequence), /unexpected non-public sequence privileges/);
});

test("privilege capture includes effective privileges and inherited or PUBLIC grant options", async () => {
  const source = await readFile(new URL("./staging-database-state.mjs", import.meta.url), "utf8");
  assert.match(source, /has_table_privilege\(r\.rolname, c\.oid, 'TRUNCATE'\)/);
  assert.match(source, /CASE WHEN acl\.grantee = 0 THEN true ELSE pg_has_role\(r\.oid, acl\.grantee, 'USAGE'\) END/);
  assert.match(source, /acl\.privilege_type = 'TRIGGER' AND acl\.is_grantable/);
});

test("ledger validation requires the exact stage history and checksum pairs", () => {
  const manifest = [
    { tag: "0000_common_gauntlet", when: 100, sha256: "a" },
    { tag: "0005_project_tracking_and_actual_revenue", when: 500, sha256: "b" },
    { tag: "0004_rls_tenant_isolation", when: 400, sha256: "c" },
  ];
  const rows = [
    { id: 1, created_at: "100", hash: "a" },
    { id: 2, created_at: "500", hash: "b" },
  ];
  assert.equal(validateLedgerRows(rows, manifest, [manifest[0].tag, manifest[1].tag]), true);
  assert.throws(() => validateLedgerRows(rows, manifest, [manifest[0].tag]), /expected completed checkpoints/);
  assert.throws(() => validateLedgerRows([...rows, { id: 3, created_at: "400", hash: "wrong" }], manifest, []), /unknown timestamp or checksum/);
});

test("refuses a migration already represented by either its timestamp or checksum", () => {
  const migration = { tag: "0004_rls_tenant_isolation", when: 400, sha256: "checksum" };
  assert.equal(assertMigrationNotApplied([], migration), true);
  assert.throws(() => assertMigrationNotApplied([{ created_at: "400", hash: "other" }], migration), /already-recorded/);
  assert.throws(() => assertMigrationNotApplied([{ created_at: "300", hash: "checksum" }], migration), /already-recorded/);
});

test("failed migration verification stops the batch before ledger recording or later migrations", async () => {
  const statements = [];
  const recorded = [];
  const client = { query: async (statement) => { statements.push(statement); } };
  const migrations = [
    { tag: "first", when: 1, sha256: "a", sql: ["CREATE TABLE first_table (id int)"] },
    { tag: "second", when: 2, sha256: "b", sql: ["CREATE TABLE second_table (id int)"] },
  ];
  await client.query("BEGIN");
  await assert.rejects(executeMigrationBatch({
    client,
    migrations,
    assertNotApplied: async () => {},
    verify: async () => { throw new Error("verification failed"); },
    preserve: async () => {},
    record: async (migration) => recorded.push(migration.tag),
  }), /verification failed/);
  await client.query("ROLLBACK");
  assert.deepEqual(statements, ["BEGIN", "CREATE TABLE first_table (id int)", "ROLLBACK"]);
  assert.deepEqual(recorded, []);
});

test("a missing oeg_app role or failed rate-limit GRANT rolls the batch back before ledger insertion", async () => {
  for (const failure of ["role oeg_app does not exist", "permission denied for table rate_limits"]) {
    const statements = [];
    const recorded = [];
    const client = {
      query: async (statement) => {
        statements.push(statement);
        if (statement.startsWith("GRANT SELECT, INSERT, UPDATE, DELETE")) throw new Error(failure);
        return { rows: [] };
      },
    };
    await client.query("BEGIN");
    await assert.rejects(executeMigrationBatch({
      client,
      migrations: [{ tag: "0003_auth_rate_limits", when: 3, sha256: "rate-limit-hash", sql: [
        'CREATE TABLE "auth"."rate_limits" (id text PRIMARY KEY)',
        'GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "auth"."rate_limits" TO "oeg_app"',
      ] }],
      assertNotApplied: async () => {},
      verify: async () => true,
      preserve: async () => {},
      record: async (migration) => recorded.push(migration.tag),
    }), new RegExp(failure.replaceAll(" ", "\\s+")));
    await client.query("ROLLBACK");
    assert.deepEqual(statements, [
      "BEGIN",
      'CREATE TABLE "auth"."rate_limits" (id text PRIMARY KEY)',
      'GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "auth"."rate_limits" TO "oeg_app"',
      "ROLLBACK",
    ]);
    assert.deepEqual(recorded, []);
  }
});

test("checkpoints fail closed until owner, ownership, project and role prerequisites pass", () => {
  assert.throws(() => assertStagePrerequisites("B", { appliedTags: ["0000_common_gauntlet"] }), /owner/);
  assert.throws(() => assertStagePrerequisites("C", {
    appliedTags: ["0000_common_gauntlet", "0001_organization_scope", "0002_opportunities_and_follow_ups", "0003_auth_rate_limits"],
    ownerBootstrapVerified: true,
  }), /ownership mapping/);
  assert.throws(() => assertStagePrerequisites("C", {
    appliedTags: ["0000_common_gauntlet", "0001_organization_scope", "0002_opportunities_and_follow_ups", "0003_auth_rate_limits"],
    ownerBootstrapVerified: true,
    ownershipReconciled: true,
  }), /Project classification/);
  assert.throws(() => assertStagePrerequisites("D", {
    appliedTags: ["0000_common_gauntlet", "0001_organization_scope", "0002_opportunities_and_follow_ups", "0003_auth_rate_limits", "0005_project_tracking_and_actual_revenue"],
    ownerBootstrapVerified: true,
    ownershipReconciled: true,
    rlsInitialStateMatches: true,
  }), /ownership or RLS-bypass/);
  assert.throws(() => assertStagePrerequisites("D", {
    appliedTags: ["0000_common_gauntlet", "0001_organization_scope", "0002_opportunities_and_follow_ups", "0003_auth_rate_limits", "0005_project_tracking_and_actual_revenue"],
    ownerBootstrapVerified: true,
    ownershipReconciled: true,
    rlsInitialStateMatches: false,
    runtimeRoleSafe: true,
  }), /RLS state or policies/);
});

test("Stage B preflight accepts only the exact PostgreSQL 18 creator membership rows", () => {
  const membership = (granted_role) => ({
    granted_role, member_role: "neondb_owner", grantor: "cloud_admin",
    admin_option: true, inherit_option: false, set_option: false,
  });
  const stageBState = () => ({
    tables: [...LEGACY_PUBLIC_TABLES, "accounts", "invitations", "members", "organizations", "sessions", "users", "verifications"]
      .map((name) => ({ schema: LEGACY_PUBLIC_TABLES.includes(name) ? "public" : "auth", name, kind: "r" })),
    columns: [],
    policies: [],
    memberships: [membership("oeg_app"), membership("oeg_office_app")],
  });
  assert.equal(validateStageBPreState(stageBState()), true);
  for (const changed of [
    { ...membership("oeg_app"), grantor: "neondb_owner" },
    { ...membership("oeg_app"), inherit_option: true },
    { ...membership("oeg_app"), set_option: true },
    { ...membership("oeg_app"), admin_option: false },
    { ...membership("oeg_app"), member_role: "oeg_app" },
  ]) {
    const state = stageBState();
    state.memberships[0] = changed;
    assert.throws(() => validateStageBPreState(state), /exact PostgreSQL 18 creator-membership state/);
  }
  const extra = stageBState();
  extra.memberships.push({ ...membership("oeg_app"), member_role: "unexpected_member" });
  assert.throws(() => validateStageBPreState(extra), /exact PostgreSQL 18 creator-membership state/);
});

test("preservation comparison detects row counts, exact RBAC values, and row-content changes", () => {
  const baseline = {
    publicTableCounts: { roles: "4", permissions: "13" },
    rbacRecords: { roles: ["role"], permissions: ["permission"], role_permissions: ["assignment"] },
    publicRowFingerprints: { "public.roles": "stable", "public.permissions": "stable2" },
  };
  assert.equal(comparePreservedState(baseline, structuredClone(baseline)).ok, true);
  const changed = structuredClone(baseline);
  changed.rbacRecords.roles[0] = "changed role";
  assert.equal(comparePreservedState(baseline, changed).ok, false);
});

function makeStageABaseline() {
  const counts = Object.fromEntries(LEGACY_PUBLIC_TABLES.map((name) => [name,
    name === "roles" ? "4" : name === "permissions" ? "13" : name === "role_permissions" ? "37" : "0"]));
  return {
    schemas: ["public"],
    tables: LEGACY_PUBLIC_TABLES.map((name) => ({ schema: "public", name, kind: "r", owner: "neondb_owner", rls_enabled: false, rls_forced: false, acl: null })),
    columns: [], constraints: [], indexes: [], policies: [], authNonTableObjects: [],
    roleAttributes: [], databasePrivileges: [], memberships: [], schemaPrivileges: [], tablePrivileges: [],
    defaultPrivileges: [], sequences: [], sequencePrivileges: [], migrationLedger: null,
    publicTableCounts: counts,
    publicRowFingerprints: Object.fromEntries(LEGACY_PUBLIC_TABLES.map((name) => [`public.${name}`, `fp-${name}`])),
    rbacRecords: { roles: ["roles"], permissions: ["permissions"], role_permissions: ["assignments"] },
    rbacSha256: "rbac-fingerprint",
  };
}

function makeAppliedStageAState() {
  const baseline = makeStageABaseline();
  const state = structuredClone(baseline);
  state.schemas = ["auth", "public"];
  state.tables.push(...Object.keys(STAGE_A_AUTH_SCHEMA_EXPECTATION.columns).map((name) => ({
    schema: "auth", name, kind: "r", owner: "neondb_owner", rls_enabled: false, rls_forced: false, acl: null,
  })));
  for (const [table, columns] of Object.entries(STAGE_A_AUTH_SCHEMA_EXPECTATION.columns)) {
    for (const [name, [type, nullable, defaultValue]] of Object.entries(columns)) {
      state.columns.push({ schema: "auth", table_name: table, name, type, nullable, default: defaultValue, identity: "", generated: "" });
    }
  }
  for (const [table, constraints] of Object.entries(STAGE_A_AUTH_SCHEMA_EXPECTATION.constraints)) {
    for (const [name, definition] of Object.entries(constraints)) {
      state.constraints.push({
        schema: "auth", table_name: table, name,
        type: name.endsWith("_pkey") ? "p" : name.endsWith("_fk") ? "f" : "u",
        validated: true, definition,
      });
    }
  }
  for (const [name, [table, definition]] of Object.entries(STAGE_A_AUTH_SCHEMA_EXPECTATION.indexes)) {
    state.indexes.push({ schema: "auth", table_name: table, name, definition: `CREATE INDEX ${name} ON auth.${table} ${definition}` });
  }
  return { baseline, state };
}

const validAppliedEvidence = (migration) => ({
  format: 1,
  kind: "externally-applied-migration",
  target: { projectId: STAGING_TARGET.projectId, branchId: STAGING_TARGET.branchId, database: STAGING_TARGET.database, hostname: STAGING_TARGET.hostname },
  migration: { tag: migration.tag, when: migration.when, sha256: migration.sha256 },
  source: {
    repository: "On-Eaglewings-Group/on-eaglewings-business-platform",
    commit: STAGE_A_SOURCE_COMMIT,
    path: "drizzle/0000_common_gauntlet.sql",
    sha256: migration.sha256,
  },
  application: { executedBy: "operator", executedAt: "2026-12-21T00:00:00Z", evidenceRef: "reviewed-execution-record-1" },
  review: { approved: true, reviewedBy: "reviewer", reviewedAt: "2026-12-21T00:01:00Z" },
});

const stageAMigration = {
  tag: "0000_common_gauntlet",
  when: 1796237554678,
  sha256: "1bc233a0ed1f9489c4fe0e3b57d4d450812fb228df973ba13047614e0fd91991",
  sql: ["CREATE SCHEMA auth;", "CREATE TABLE auth.users (id text)"] ,
};

test("stage A applied catalog validation accepts exact auth objects and unchanged public state", () => {
  const { baseline, state } = makeAppliedStageAState();
  assert.equal(validateStageAAuthSchema(state), true);
  assert.equal(validateAppliedStageAState(state, baseline, { ledgerExpected: false }), true);
});

test("Stage A reconciliation rejects missing, partial, and unexpected auth objects", () => {
  const { baseline, state } = makeAppliedStageAState();
  const missingTable = structuredClone(state);
  missingTable.tables = missingTable.tables.filter((row) => row.schema !== "auth" || row.name !== "users");
  assert.throws(() => validateAppliedStageAState(missingTable, baseline, { ledgerExpected: false }), /auth relation inventory/);

  const partialTable = structuredClone(state);
  partialTable.columns = partialTable.columns.filter((row) => !(row.schema === "auth" && row.table_name === "users" && row.name === "email"));
  assert.throws(() => validateAppliedStageAState(partialTable, baseline, { ledgerExpected: false }), /auth.users column inventory/);

  const missingConstraint = structuredClone(state);
  missingConstraint.constraints = missingConstraint.constraints.filter((row) => row.name !== "users_email_unique");
  assert.throws(() => validateAppliedStageAState(missingConstraint, baseline, { ledgerExpected: false }), /auth constraint inventory/);
  const missingIndex = structuredClone(state);
  missingIndex.indexes = missingIndex.indexes.filter((row) => row.name !== "accounts_userId_idx");
  assert.throws(() => validateAppliedStageAState(missingIndex, baseline, { ledgerExpected: false }), /auth index inventory/);

  const unexpected = structuredClone(state);
  unexpected.tables.push({ schema: "auth", name: "unexpected", kind: "r", rls_enabled: false, rls_forced: false });
  assert.throws(() => validateAppliedStageAState(unexpected, baseline, { ledgerExpected: false }), /auth relation inventory/);
  const unexpectedRoutine = structuredClone(state);
  unexpectedRoutine.authNonTableObjects.push({ schema: "auth", kind: "routine", name: "unexpected", identity: "" });
  assert.throws(() => validateAppliedStageAState(unexpectedRoutine, baseline, { ledgerExpected: false }), /unexpected routines/);
});

test("Stage A ledger postcondition accepts only the expected single ledger row", () => {
  const { baseline, state } = makeAppliedStageAState();
  state.schemas = ["auth", "drizzle", "public"];
  state.tables.push(
    { schema: "drizzle", name: "__drizzle_migrations", kind: "r", owner: "neondb_owner" },
    { schema: "drizzle", name: "__drizzle_migrations_id_seq", kind: "S", owner: "neondb_owner" },
  );
  state.columns.push(
    { schema: "drizzle", table_name: "__drizzle_migrations", name: "id", type: "integer", nullable: false, default: "nextval('drizzle.__drizzle_migrations_id_seq'::regclass)", identity: "", generated: "" },
    { schema: "drizzle", table_name: "__drizzle_migrations", name: "hash", type: "text", nullable: false, default: null, identity: "", generated: "" },
    { schema: "drizzle", table_name: "__drizzle_migrations", name: "created_at", type: "bigint", nullable: true, default: null, identity: "", generated: "" },
  );
  state.constraints.push({ schema: "drizzle", table_name: "__drizzle_migrations", name: "__drizzle_migrations_pkey", type: "p", validated: true, definition: "PRIMARY KEY (id)" });
  state.indexes.push({ schema: "drizzle", table_name: "__drizzle_migrations", name: "__drizzle_migrations_pkey", definition: "CREATE UNIQUE INDEX __drizzle_migrations_pkey ON drizzle.__drizzle_migrations USING btree (id)" });
  state.sequences.push({ schema: "drizzle", name: "__drizzle_migrations_id_seq", owner: "neondb_owner", owned_table_schema: "drizzle", owned_table: "__drizzle_migrations", owned_column: "id", acl: null });
  state.migrationLedger = [{ id: 1, hash: stageAMigration.sha256, created_at: String(stageAMigration.when) }];
  assert.equal(validateAppliedStageAState(state, baseline, { ledgerExpected: true, operatorRole: "neondb_owner" }), true);
  assert.equal(validateLedgerRows(state.migrationLedger, [stageAMigration], [stageAMigration.tag]), true);
  const extraRow = structuredClone(state);
  extraRow.migrationLedger.push({ id: 2, hash: "unrelated", created_at: "1" });
  assert.throws(() => validateLedgerRows(extraRow.migrationLedger, [stageAMigration], [stageAMigration.tag]), /unknown timestamp or checksum|expected completed checkpoints/);
});

test("Stage A reconciliation rejects an existing ledger and changed public preservation evidence", () => {
  const { baseline, state } = makeAppliedStageAState();
  const withLedger = structuredClone(state);
  withLedger.schemas.push("drizzle");
  withLedger.migrationLedger = [];
  assert.throws(() => validateAppliedStageAState(withLedger, baseline, { ledgerExpected: false }), /schema inventory/);
  assert.throws(() => assertStageAReconciliationLedgerAbsent(withLedger), /already exists/);

  const changed = structuredClone(state);
  changed.publicTableCounts.roles = "5";
  assert.throws(() => validateAppliedStageAState(changed, baseline, { ledgerExpected: false }), /row count changed/);
});

test("applied-source evidence rejects wrong hash, wrong target, and missing provenance", () => {
  const evidence = validAppliedEvidence(stageAMigration);
  assert.equal(validateAppliedStageAEvidence(evidence, stageAMigration), true);
  assert.throws(() => validateAppliedStageAEvidence({ ...evidence, migration: { ...evidence.migration, sha256: "wrong" } }, stageAMigration), /provenance/);
  assert.throws(() => validateAppliedStageAEvidence({ ...evidence, target: { ...evidence.target, branchId: "production" } }, stageAMigration), /provenance/);
  assert.throws(() => validateAppliedStageAEvidence({ ...evidence, application: { ...evidence.application, evidenceRef: "" } }, stageAMigration), /provenance/);
  assert.throws(() => validateAppliedStageAEvidence(null, stageAMigration), /provenance/);
});

test("reconciliation requires encrypted transport and schema-creation privilege", () => {
  const hostname = STAGING_TARGET.hostname;
  const verifiedStream = {
    encrypted: true,
    authorized: true,
    authorizationError: null,
    getPeerCertificate: () => ({ subjectaltname: `DNS:${hostname}` }),
  };
  assert.equal(assertEncryptedTransport(verifiedStream, hostname), true);
  assert.throws(() => assertEncryptedTransport({ ...verifiedStream, encrypted: false }, hostname), /not TLS-encrypted/);
  assert.throws(() => assertEncryptedTransport({ ...verifiedStream, authorized: false, authorizationError: "CERT_UNTRUSTED" }, hostname), /certificate chain was not verified/);
  assert.throws(() => assertEncryptedTransport({ ...verifiedStream, getPeerCertificate: () => ({ subjectaltname: "DNS:wrong.example" }) }, hostname), /hostname does not match/);
  assert.throws(() => assertEncryptedTransport({ ...verifiedStream, getPeerCertificate: () => ({}) }, hostname), /peer certificate is missing/);
  assert.equal(assertCanCreateLedgerSchema({ superuser: false, can_create_schema: true }), true);
  assert.throws(() => assertCanCreateLedgerSchema({ superuser: false, can_create_schema: false }), /CREATE privilege/);
});

test("Stage A reconciliation dry-run is read-only and does not execute migration SQL", async () => {
  const queries = [];
  let before = 0;
  let after = 0;
  const client = { query: async (sql) => { queries.push(sql); return { rows: [] }; } };
  const result = await reconcileStageALedger({
    client, migration: stageAMigration, dryRun: true,
    verifyBefore: async () => { before += 1; },
    verifyAfter: async () => { after += 1; },
  });
  assert.deepEqual(result, { dryRun: true, ledgerWritten: false });
  assert.equal(before, 1);
  assert.equal(after, 0);
  assert.deepEqual(queries, ["BEGIN READ ONLY", "SELECT pg_advisory_xact_lock(74120311, 42)", "ROLLBACK"]);
  assert.equal(queries.some((query) => stageAMigration.sql.includes(query)), false);
});

test("ledger-only reconciliation transaction writes only ledger objects and verified metadata", async () => {
  const queries = [];
  let before = 0;
  let after = 0;
  const client = { query: async (sql, values) => { queries.push({ sql, values }); return { rows: [] }; } };
  const result = await reconcileStageALedger({
    client, migration: stageAMigration, dryRun: false,
    verifyBefore: async () => { before += 1; },
    verifyAfter: async () => { after += 1; },
  });
  assert.deepEqual(result, { dryRun: false, ledgerWritten: true });
  assert.equal(before, 1);
  assert.equal(after, 1);
  assert.equal(queries[2].sql, 'CREATE SCHEMA "drizzle"');
  assert.match(queries[3].sql, /CREATE TABLE "drizzle"\."__drizzle_migrations"/);
  assert.equal(queries[4].sql, 'INSERT INTO "drizzle"."__drizzle_migrations" (hash, created_at) VALUES ($1, $2)');
  assert.deepEqual(queries[4].values, [stageAMigration.sha256, stageAMigration.when]);
  assert.equal(queries.some(({ sql }) => stageAMigration.sql.includes(sql)), false);
  assert.equal(queries.at(-1).sql, "COMMIT");
});

test("ledger reconciliation rolls back if post-write verification fails", async () => {
  const queries = [];
  const client = { query: async (sql) => { queries.push(sql); return { rows: [] }; } };
  await assert.rejects(reconcileStageALedger({
    client, migration: stageAMigration, dryRun: false,
    verifyBefore: async () => {},
    verifyAfter: async () => { throw new Error("ledger verification failed"); },
  }), /ledger verification failed/);
  assert.equal(queries.at(-1), "ROLLBACK");
  assert.equal(queries.includes("COMMIT"), false);
});
