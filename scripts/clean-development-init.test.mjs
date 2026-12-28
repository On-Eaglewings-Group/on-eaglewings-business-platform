import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import {
  CLEAN_TABLES, CLEAN_TENANT_TABLES, assertEmptyCleanDatabase, assertInitializedSchema,
  parseBaselineContract, runCleanDevelopmentInitialization, validateCleanOperatorUrl,
  validateCleanTargetConfirmation,
} from "./clean-development-init.mjs";
import { CLEAN_DEVELOPMENT_TARGET as target } from "../src/lib/db/database-url.ts";

const root = fileURLToPath(new URL("../", import.meta.url));
const manifest = JSON.parse(await readFile(resolve(root, "drizzle/clean-development-manifest.json"), "utf8"));
const baseline = await readFile(resolve(root, manifest.baseline.path), "utf8");
const contract = parseBaselineContract(baseline, manifest);
const url = `postgresql://neondb_owner:synthetic@${target.hostname}/${target.database}?sslmode=verify-full&channel_binding=require`;
const confirmations = { "--confirm-project-id": target.projectId, "--confirm-branch-id": target.branchId, "--confirm-branch-name": target.branchName, "--confirm-database": target.database, "--confirm-database-id": String(target.databaseId), "--confirm-endpoint-id": target.endpointId };
const emptyState = { database: target.database, user: target.operatorRole, serverVersionNum: 180007, databaseOwner: target.operatorRole, userSchemas: ["public"], relationCount: 0, authSchemaCount: 0, drizzleSchemaCount: 0, ledgerCount: 0, other_public_objects: 0 };

function tlsStream() {
  return { encrypted: true, authorized: true, getPeerCertificate: () => ({ subjectaltname: `DNS:${target.hostname}` }) };
}

test("clean initialization manifest pins exact baseline bytes and target", () => {
  assert.equal(contract.sha256, manifest.baseline.sha256);
  assert.equal(contract.bytes, manifest.baseline.bytes);
  assert.equal(manifest.target.branchId, target.branchId);
  assert.equal(manifest.target.databaseId, 392924);
});

test("target and operator parser reject wrong branch/database/endpoint/role/TLS", () => {
  assert.doesNotThrow(() => validateCleanTargetConfirmation(confirmations));
  for (const key of ["--confirm-project-id", "--confirm-branch-id", "--confirm-branch-name", "--confirm-database", "--confirm-database-id", "--confirm-endpoint-id"]) {
    assert.throws(() => validateCleanTargetConfirmation({ ...confirmations, [key]: "wrong" }));
  }
  assert.equal(validateCleanOperatorUrl(url), url);
  for (const bad of [url.replace("neondb_owner", "oeg_app"), url.replace(target.hostname, "elsewhere.example"), url.replace(target.database, "neondb"), url.replace("verify-full", "require"), url.replace("channel_binding=require", "channel_binding=prefer")]) {
    assert.throws(() => validateCleanOperatorUrl(bad));
  }
});

test("empty-state preflight fails closed for any schema, relation, owner or ledger mismatch", () => {
  assert.equal(assertEmptyCleanDatabase(emptyState), true);
  for (const change of [{ database: "neondb" }, { user: "oeg_app" }, { databaseOwner: "other" }, { relationCount: 1 }, { userSchemas: ["public", "auth"] }, { ledgerCount: 1 }]) {
    assert.throws(() => assertEmptyCleanDatabase({ ...emptyState, ...change }));
  }
});

test("postflight rejects missing or unexpected tables, constraints, indexes, RLS, policies, rows and ledger", () => {
  const state = { tables: CLEAN_TABLES, constraints: contract.constraints, indexes: contract.indexes, columns: contract.columns,
    schemas: ["auth", "public"], relations: [...CLEAN_TABLES, "public.audit_logs_id_seq"],
    policies: CLEAN_TENANT_TABLES.flatMap((table) => ["select", "insert", "update", "delete"].map((command) => `${table}_tenant_${command}`)),
    rlsEnabledForcedCount: CLEAN_TENANT_TABLES.length, tenantPolicyCount: 36, policyDefinitionCount: 36,
    totalPolicyCount: 36,
    wrongPolicyDefinitionCount: 0, wrongRlsCount: 0, wrongOwnerCount: 0, wrongDeleteActionCount: 0, sequenceCount: 1, ledgerCount: 0, nonemptyTableCount: 0 };
  assert.equal(assertInitializedSchema(state, contract), true);
  for (const change of [{ tables: CLEAN_TABLES.slice(1) }, { constraints: [] }, { indexes: [] }, { rlsEnabledForcedCount: 8 }, { tenantPolicyCount: 35 }, { wrongPolicyDefinitionCount: 1 }, { wrongOwnerCount: 1 }, { wrongDeleteActionCount: 1 }, { ledgerCount: 1 }, { nonemptyTableCount: 1 }]) {
    assert.throws(() => assertInitializedSchema({ ...state, ...change }, contract));
  }
});

test("dry-run connects with verified TLS and issues no DDL or migration SQL", async () => {
  const statements = [];
  const client = { connection: { stream: tlsStream() }, connect: async () => {}, end: async () => {}, query: async (query) => { statements.push(String(query)); return { rows: [emptyState] }; } };
  const result = await runCleanDevelopmentInitialization({ mode: "dry-run", args: confirmations, env: { OEG_CLEAN_DEVELOPMENT_OPERATOR_DATABASE_URL: url }, connect: () => client, cwd: root });
  assert.equal(result.writes, false);
  assert.equal(statements.length, 1);
  assert.doesNotMatch(statements.join("\n"), /CREATE\s+SCHEMA|CREATE\s+TABLE|BEGIN/i);
});

test("direct TLS absence, untrusted chain and hostname mismatch fail before preflight SQL", async () => {
  for (const stream of [
    { encrypted: false, authorized: false, getPeerCertificate: () => ({ subjectaltname: `DNS:${target.hostname}` }) },
    { encrypted: true, authorized: false, authorizationError: "untrusted", getPeerCertificate: () => ({ subjectaltname: `DNS:${target.hostname}` }) },
    { encrypted: true, authorized: true, getPeerCertificate: () => ({ subjectaltname: "DNS:wrong.example" }) },
  ]) {
    let queryCount = 0;
    const client = { connection: { stream }, connect: async () => {}, end: async () => {}, query: async () => { queryCount += 1; return { rows: [emptyState] }; } };
    await assert.rejects(() => runCleanDevelopmentInitialization({ mode: "dry-run", args: confirmations, env: { OEG_CLEAN_DEVELOPMENT_OPERATOR_DATABASE_URL: url }, connect: () => client, cwd: root }));
    assert.equal(queryCount, 0);
  }
});

test("apply mode requires a separate explicit confirmation and never uses wrong target", async () => {
  await assert.rejects(() => runCleanDevelopmentInitialization({ mode: "apply", args: confirmations, env: { OEG_CLEAN_DEVELOPMENT_OPERATOR_DATABASE_URL: url }, cwd: root }), /confirm-apply/);
  await assert.rejects(() => runCleanDevelopmentInitialization({ mode: "apply", args: { ...confirmations, "--confirm-apply": "yes" }, env: { OEG_CLEAN_DEVELOPMENT_OPERATOR_DATABASE_URL: url }, cwd: root }), /confirm-apply/);
});

function postflightClient(statements, failOwnerCheck = false) {
  return {
    connection: { stream: tlsStream() }, connect: async () => {}, end: async () => {},
    async query(query) {
      const text = String(query);
      statements.push(text);
      if (text.includes("current_database() AS database")) return { rows: [emptyState] };
      if (text === "BEGIN" || text === "COMMIT" || text === "ROLLBACK" || text.includes("CREATE SCHEMA IF NOT EXISTS \"auth\"")) return { rows: [] };
      if (text.includes("SELECT nspname AS name FROM pg_namespace")) return { rows: [{ name: "auth" }, { name: "public" }] };
      if (text.includes("AS name FROM pg_class") && text.includes("relkind IN ('r','p')")) return { rows: CLEAN_TABLES.map((name) => ({ name })) };
      if (text.includes("AS name FROM pg_class") && text.includes("relkind IN ('r','p','S','v','m','f')")) return { rows: [...CLEAN_TABLES, "public.audit_logs_id_seq"].map((name) => ({ name })) };
      if (text.includes("pg_get_constraintdef")) return { rows: [
        { name: "client_projects_division_organization_fk", definition: "FOREIGN KEY (responsible_division_id, organization_id) REFERENCES divisions(id, organization_id) ON DELETE SET NULL (responsible_division_id)" },
        { name: "opportunities_account_organization_fk", definition: "FOREIGN KEY (account_id, organization_id) REFERENCES crm_accounts(id, organization_id) ON DELETE SET NULL (account_id)" },
        { name: "opportunities_division_organization_fk", definition: "FOREIGN KEY (division_id, organization_id) REFERENCES divisions(id, organization_id) ON DELETE SET NULL (division_id)" },
        { name: "follow_ups_account_organization_fk", definition: "FOREIGN KEY (account_id, organization_id) REFERENCES crm_accounts(id, organization_id) ON DELETE SET NULL (account_id)" },
      ] };
      if (text.includes("FROM pg_constraint")) return { rows: contract.constraints.map((signature) => ({ signature })) };
      if (text.includes("FROM pg_indexes")) return { rows: contract.indexes.map((name) => ({ name })) };
      if (text.includes("FROM pg_attribute")) return { rows: contract.columns.map((signature) => ({ signature })) };
      if (text.includes("count(*) FILTER")) return { rows: [{ expected_count: 9, wrong_count: 0 }] };
      if (text.includes("SELECT policyname, tablename")) {
        return { rows: CLEAN_TENANT_TABLES.flatMap((table) => [
          { policyname: `${table}_tenant_select`, tablename: table, cmd: "SELECT", permissive: "PERMISSIVE", roles: ["public"], qual: '"organization_id" = current_setting(\'app.current_organization_id\', true)', with_check: null },
          { policyname: `${table}_tenant_insert`, tablename: table, cmd: "INSERT", permissive: "PERMISSIVE", roles: ["public"], qual: null, with_check: '"organization_id" = current_setting(\'app.current_organization_id\', true)' },
          { policyname: `${table}_tenant_update`, tablename: table, cmd: "UPDATE", permissive: "PERMISSIVE", roles: ["public"], qual: '"organization_id" = current_setting(\'app.current_organization_id\', true)', with_check: '"organization_id" = current_setting(\'app.current_organization_id\', true)' },
          { policyname: `${table}_tenant_delete`, tablename: table, cmd: "DELETE", permissive: "PERMISSIVE", roles: ["public"], qual: '"organization_id" = current_setting(\'app.current_organization_id\', true)', with_check: null },
        ]) };
      }
      if (text.includes("audit_logs_id_seq")) return { rows: [{ count: 1 }] };
      if (text.includes("nspname='drizzle'")) return { rows: [{ count: 0 }] };
      if (text.includes("SELECT 0 AS i")) return { rows: CLEAN_TABLES.map((_, i) => ({ i, n: "0" })) };
      if (text.includes("pg_get_userbyid(c.relowner)")) return { rows: [{ count: failOwnerCheck ? 1 : 0 }] };
      if (text.includes("pg_get_userbyid(nspowner)")) return { rows: [{ count: 0 }] };
      throw new Error(`Unexpected fixture query: ${text.slice(0, 70)}`);
    },
  };
}

test("apply fixture runs the baseline in one transaction and commits only after full postflight", async () => {
  const statements = [];
  const result = await runCleanDevelopmentInitialization({ mode: "apply", args: { ...confirmations, "--confirm-apply": "CLEAN-DEVELOPMENT-ONLY" }, env: { OEG_CLEAN_DEVELOPMENT_OPERATOR_DATABASE_URL: url }, connect: () => postflightClient(statements), cwd: root });
  assert.equal(result.writes, true);
  assert.equal(statements[0], "BEGIN");
  assert.match(statements.find((statement) => statement.includes("CREATE SCHEMA IF NOT EXISTS \"auth\"")), /CREATE TABLE IF NOT EXISTS/);
  assert.equal(statements.at(-1), "COMMIT");
  assert.equal(statements.filter((statement) => statement.includes("CREATE SCHEMA IF NOT EXISTS \"auth\"")).length, 1);
});

test("apply fixture rolls back if the postflight detects an unexpected owner", async () => {
  const statements = [];
  await assert.rejects(() => runCleanDevelopmentInitialization({ mode: "apply", args: { ...confirmations, "--confirm-apply": "CLEAN-DEVELOPMENT-ONLY" }, env: { OEG_CLEAN_DEVELOPMENT_OPERATOR_DATABASE_URL: url }, connect: () => postflightClient(statements, true), cwd: root }), /post-initialization schema verification failed/i);
  assert.equal(statements.at(-1), "ROLLBACK");
  assert.equal(statements.includes("COMMIT"), false);
});
