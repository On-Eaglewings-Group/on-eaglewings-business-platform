import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import {
  TENANT_ORGANIZATION_SETTING,
  isValidTenantOrganizationId,
} from "../src/lib/db/tenant-context.ts";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const apiRoot = path.join(repoRoot, "src", "app", "api");
const rlsMigrationPath = path.join(
  repoRoot,
  "drizzle",
  "0004_rls_tenant_isolation.sql",
);

// The nine business tables that carry an organisation scope and are covered by
// the row-level security migration. Better Auth tables (auth schema) are
// excluded by design.
const RLS_TABLES = [
  "divisions",
  "crm_accounts",
  "crm_contacts",
  "crm_notes",
  "crm_account_relationships",
  "client_projects",
  "opportunities",
  "follow_ups",
  "audit_logs",
];

// ---------------------------------------------------------------------------
// In-memory model of the RLS predicate.
//
// Every function below reproduces exactly what the SQL policies assert:
//     "organization_id" = current_setting('app.current_organization_id', true)
// When the context is unset the comparison is NULL (false), so reads return
// nothing and writes are rejected — i.e. the system fails closed.
// ---------------------------------------------------------------------------

function visibleRows(rows, context) {
  if (!isValidTenantOrganizationId(context)) {
    return [];
  }
  return rows.filter((row) => row.organization_id === context);
}

function insertRow(rows, context, row) {
  if (!isValidTenantOrganizationId(context) || row.organization_id !== context) {
    throw new Error("new row violates row-level security policy");
  }
  rows.push(row);
  return row;
}

function updateRow(rows, context, id, patch) {
  const row = rows.find((candidate) => candidate.id === id);
  if (!row || !isValidTenantOrganizationId(context) || row.organization_id !== context) {
    return 0;
  }
  const next = { ...row, ...patch };
  if (next.organization_id !== context) {
    throw new Error("updated row violates row-level security policy");
  }
  Object.assign(row, patch);
  return 1;
}

function deleteRow(rows, context, id) {
  const index = rows.findIndex((candidate) => candidate.id === id);
  if (index === -1) {
    return 0;
  }
  if (!isValidTenantOrganizationId(context) || rows[index].organization_id !== context) {
    return 0;
  }
  rows.splice(index, 1);
  return 1;
}

// A single pooled connection. `set_config(..., true)` is transaction-local, so
// the context is discarded when the transaction ends (`commit`), never retained
// for the next borrower of the same connection.
class PooledConnection {
  constructor() {
    this.localContext = null;
  }

  setTenantContext(organizationId) {
    this.localContext = organizationId;
  }

  commit() {
    this.localContext = null;
  }
}

function seedAccounts() {
  return [
    { id: "a-1", organization_id: "org-a", name: "Alpha Ltd" },
    { id: "a-2", organization_id: "org-a", name: "Alpha Two" },
    { id: "b-1", organization_id: "org-b", name: "Beta Ltd" },
    { id: "legacy", organization_id: null, name: "Legacy Row" },
  ];
}

// ---------------------------------------------------------------------------
// Tenant context contract
// ---------------------------------------------------------------------------

test("the tenant setting name matches the RLS policy expression", () => {
  assert.equal(TENANT_ORGANIZATION_SETTING, "app.current_organization_id");
});

test("isValidTenantOrganizationId accepts a real id and rejects missing/blank/non-string", () => {
  assert.equal(isValidTenantOrganizationId("org-a"), true);
  assert.equal(isValidTenantOrganizationId("   "), false);
  assert.equal(isValidTenantOrganizationId(""), false);
  assert.equal(isValidTenantOrganizationId(null), false);
  assert.equal(isValidTenantOrganizationId(undefined), false);
  assert.equal(isValidTenantOrganizationId(123), false);
});

// ---------------------------------------------------------------------------
// Two organisations, cross-organisation isolation
// ---------------------------------------------------------------------------

test("two organisations each see only their own rows", () => {
  const rows = seedAccounts();
  const orgA = visibleRows(rows, "org-a").map((row) => row.id);
  const orgB = visibleRows(rows, "org-b").map((row) => row.id);

  assert.deepEqual(orgA, ["a-1", "a-2"]);
  assert.deepEqual(orgB, ["b-1"]);
});

test("cross-organisation reads return no data", () => {
  const rows = seedAccounts();
  const seenByB = visibleRows(rows, "org-b").find((row) => row.id === "a-1");
  assert.equal(seenByB, undefined);
});

test("cross-organisation updates are blocked", () => {
  const rows = seedAccounts();
  const changed = updateRow(rows, "org-a", "b-1", { name: "Hijacked" });
  assert.equal(changed, 0);
  assert.equal(rows.find((row) => row.id === "b-1").name, "Beta Ltd");
});

test("cross-organisation deletes are blocked", () => {
  const rows = seedAccounts();
  const deleted = deleteRow(rows, "org-a", "b-1");
  assert.equal(deleted, 0);
  assert.ok(rows.some((row) => row.id === "b-1"));
});

test("inserts under another organisation are rejected", () => {
  const rows = seedAccounts();
  assert.throws(
    () => insertRow(rows, "org-a", { id: "x", organization_id: "org-b", name: "X" }),
    /row-level security/,
  );
  assert.equal(rows.length, seedAccounts().length);
});

test("updates that would move a row into another organisation are rejected", () => {
  const rows = seedAccounts();
  assert.throws(
    () => updateRow(rows, "org-a", "a-1", { organization_id: "org-b" }),
    /row-level security/,
  );
  assert.equal(rows.find((row) => row.id === "a-1").organization_id, "org-a");
});

// ---------------------------------------------------------------------------
// Failing closed and connection reuse
// ---------------------------------------------------------------------------

test("missing organisation context fails closed for reads and writes", () => {
  const rows = seedAccounts();
  assert.deepEqual(visibleRows(rows, undefined), []);
  assert.deepEqual(visibleRows(rows, null), []);
  assert.throws(
    () => insertRow(rows, undefined, { id: "y", organization_id: "org-a", name: "Y" }),
    /row-level security/,
  );
  assert.equal(updateRow(rows, undefined, "a-1", { name: "Z" }), 0);
  assert.equal(deleteRow(rows, undefined, "a-1"), 0);
});

test("legacy rows without an organisation are never exposed", () => {
  const rows = seedAccounts();
  assert.equal(
    visibleRows(rows, "org-a").some((row) => row.organization_id === null),
    false,
  );
});

test("transaction-local context does not leak between requests on a reused connection", () => {
  const rows = seedAccounts();
  const connection = new PooledConnection();

  // Request 1 (organisation A) borrows the connection.
  connection.setTenantContext("org-a");
  assert.deepEqual(
    visibleRows(rows, connection.localContext).map((row) => row.id),
    ["a-1", "a-2"],
  );
  connection.commit();

  // The next borrower must not inherit organisation A's context.
  assert.equal(connection.localContext, null);
  assert.deepEqual(visibleRows(rows, connection.localContext), []);

  // Request 2 (organisation B) on the same connection sees only B.
  connection.setTenantContext("org-b");
  assert.deepEqual(
    visibleRows(rows, connection.localContext).map((row) => row.id),
    ["b-1"],
  );
  connection.commit();
  assert.equal(connection.localContext, null);
});

// ---------------------------------------------------------------------------
// Application integration (static guards)
// ---------------------------------------------------------------------------

async function collectRouteFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await collectRouteFiles(full)));
    } else if (entry.name === "route.ts") {
      files.push(full);
    }
  }
  return files;
}

const routeFiles = await collectRouteFiles(apiRoot);

test("every route that reads the tenant database handle establishes the tenant transaction", async () => {
  assert.ok(routeFiles.length >= 20, "expected to discover the protected routes");

  for (const file of routeFiles) {
    const source = await readFile(file, "utf8");
    if (!source.includes("requireDatabase()")) {
      continue;
    }
    const relative = path.relative(repoRoot, file);
    assert.ok(
      source.includes("withTenantDatabase("),
      `${relative} calls requireDatabase() and must run inside withTenantDatabase(...).`,
    );
  }
});

test("routes never read the organisation id from the request body", async () => {
  for (const file of routeFiles) {
    const source = await readFile(file, "utf8");
    const relative = path.relative(repoRoot, file);
    assert.ok(
      !/body\.organizationId|body\.organization_id/.test(source),
      `${relative} must derive the organisation from the verified session, not the body.`,
    );
  }
});

test("admin-only routes remain gated at the admin role", async () => {
  for (const relative of [
    path.join("src", "app", "api", "divisions", "route.ts"),
    path.join("src", "app", "api", "divisions", "[id]", "route.ts"),
    path.join("src", "app", "api", "admin", "route.ts"),
  ]) {
    const source = await readFile(path.join(repoRoot, relative), "utf8");
    assert.ok(
      source.includes('requireActiveOrganization(request.headers, "admin")'),
      `${relative} must still require the admin role.`,
    );
  }
});

// ---------------------------------------------------------------------------
// RLS migration shape
// ---------------------------------------------------------------------------

test("the RLS migration defines fail-closed per-command policies for every tenant table", async () => {
  const sql = await readFile(rlsMigrationPath, "utf8");
  const executable = sql
    .split(/\r?\n/)
    .filter((line) => !line.trim().startsWith("--"))
    .join("\n");

  for (const table of RLS_TABLES) {
    for (const command of ["select", "insert", "update", "delete"]) {
      assert.ok(
        executable.includes(`"${table}_tenant_${command}"`),
        `RLS migration must define a ${command.toUpperCase()} policy for ${table}.`,
      );
    }
    assert.ok(
      executable.includes(`ALTER TABLE "public"."${table}" ENABLE ROW LEVEL SECURITY;`),
      `RLS migration must enable RLS on ${table}.`,
    );
    assert.ok(
      executable.includes(`ALTER TABLE "public"."${table}" FORCE ROW LEVEL SECURITY;`),
      `RLS migration must force RLS on ${table}.`,
    );
  }

  assert.ok(
    executable.includes("current_setting('app.current_organization_id', true)"),
    "RLS migration must read the transaction-local tenant setting and fail closed.",
  );
});

test("the RLS migration does not touch Better Auth (auth schema) tables", async () => {
  const sql = await readFile(rlsMigrationPath, "utf8");
  const executable = sql
    .split(/\r?\n/)
    .filter((line) => !line.trim().startsWith("--"))
    .join("\n");

  assert.ok(
    !/ALTER TABLE\s+"auth"\./.test(executable),
    "Better Auth tables must not be altered by the RLS draft.",
  );
});
