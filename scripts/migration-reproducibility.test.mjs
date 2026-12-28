import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

// ---------------------------------------------------------------------------
// Task 1 (Phase 1A) — migration reproducibility guard.
//
// The committed journal migrations (0000-0005) never CREATE the twelve original
// `public` business tables; they only ALTER them (0001) and wrap them in RLS
// (0004). A brand-new database therefore cannot be rebuilt from the repository
// alone. The reviewed, non-journal baseline under drizzle/baseline/ supplies the
// missing DDL. These tests are static: they inspect the SQL text and the journal
// and never connect to any database.
// ---------------------------------------------------------------------------

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const drizzleDir = path.join(repoRoot, "drizzle");
const baselinePath = path.join(drizzleDir, "baseline", "full-schema-baseline.sql");
const journalPath = path.join(drizzleDir, "meta", "_journal.json");

const MIGRATIONS = [
  "0000_common_gauntlet.sql",
  "0001_organization_scope.sql",
  "0002_opportunities_and_follow_ups.sql",
  "0003_auth_rate_limits.sql",
  "0004_rls_tenant_isolation.sql",
  "0005_project_tracking_and_actual_revenue.sql",
  "0006_project_actual_expenses.sql",
];

const AUTH_TABLES = [
  "users",
  "sessions",
  "accounts",
  "verifications",
  "organizations",
  "members",
  "invitations",
  "rate_limits",
];

const PUBLIC_TABLES = [
  "app_users",
  "divisions",
  "roles",
  "permissions",
  "crm_accounts",
  "crm_contacts",
  "crm_notes",
  "crm_account_relationships",
  "opportunities",
  "client_projects",
  "audit_logs",
  "role_permissions",
  "follow_ups",
  "user_roles",
];

// The twelve base `public` tables that no committed migration ever CREATEs.
const UNCREATED_PUBLIC_TABLES = PUBLIC_TABLES.filter(
  (table) => table !== "opportunities" && table !== "follow_ups",
);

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

// Strip `--` comments so prose in the header/footer does not match DDL patterns.
function stripComments(sql) {
  return sql
    .split(/\r?\n/)
    .map((line) => line.replace(/--.*$/, ""))
    .join("\n");
}

async function readMigration(name) {
  return readFile(path.join(drizzleDir, name), "utf8");
}

// ---------------------------------------------------------------------------
// The provenance gap and how the baseline closes it
// ---------------------------------------------------------------------------

test("no committed journal migration CREATEs the twelve base public tables", async () => {
  for (const name of MIGRATIONS) {
    const executable = stripComments(await readMigration(name));
    for (const table of UNCREATED_PUBLIC_TABLES) {
      assert.ok(
        !new RegExp(
          `CREATE\\s+TABLE\\s+"public"\\."${table}"\\s*\\(`,
          "i",
        ).test(executable),
        `${name} must not silently create public.${table}; the gap is covered by the reviewed baseline.`,
      );
    }
  }
});

test("the baseline is not registered in the migration journal", async () => {
  const journal = JSON.parse(await readFile(journalPath, "utf8"));
  const tags = journal.entries.map((entry) => entry.tag);
  assert.deepEqual(tags, [
    "0000_common_gauntlet",
    "0001_organization_scope",
    "0002_opportunities_and_follow_ups",
    "0003_auth_rate_limits",
    "0004_rls_tenant_isolation",
    "0005_project_tracking_and_actual_revenue",
    "0006_project_actual_expenses",
  ]);
  assert.ok(
    !JSON.stringify(journal).toLowerCase().includes("baseline"),
    "the baseline must never be referenced by drizzle/meta/_journal.json",
  );
});

test("the baseline lives outside the journal-managed migration directory", () => {
  assert.ok(
    baselinePath.replace(/\\/g, "/").endsWith("drizzle/baseline/full-schema-baseline.sql"),
    "the baseline must live under drizzle/baseline/ so drizzle-kit migrate never reads it",
  );
});

test("composite tenant foreign keys null only optional relationship columns on delete", async () => {
  const organizationScope = await readMigration("0001_organization_scope.sql");
  const opportunities = await readMigration("0002_opportunities_and_follow_ups.sql");
  const expectedClauses = [
    [organizationScope, /FOREIGN KEY \("responsible_division_id", "organization_id"\) REFERENCES "public"\."divisions"\("id", "organization_id"\) ON DELETE SET NULL \(responsible_division_id\)/],
    [opportunities, /FOREIGN KEY \("account_id", "organization_id"\) REFERENCES "public"\."crm_accounts"\("id", "organization_id"\) ON DELETE SET NULL \(account_id\)/],
    [opportunities, /FOREIGN KEY \("division_id", "organization_id"\) REFERENCES "public"\."divisions"\("id", "organization_id"\) ON DELETE SET NULL \(division_id\)/],
  ];
  for (const [sql, clause] of expectedClauses) assert.match(sql, clause);
  assert.equal((opportunities.match(/ON DELETE SET NULL \(account_id\)/g) ?? []).length, 2);
  assert.doesNotMatch(organizationScope, /ON DELETE SET NULL \(organization_id\)/);
  assert.doesNotMatch(opportunities, /ON DELETE SET NULL \(organization_id\)/);
});

test("rate-limit migration grants only required DML to oeg_app", async () => {
  const executable = stripComments(await readMigration("0003_auth_rate_limits.sql"));
  assert.match(executable, /GRANT\s+SELECT\s*,\s*INSERT\s*,\s*UPDATE\s*,\s*DELETE\s+ON\s+TABLE\s+"auth"\."rate_limits"\s+TO\s+"oeg_app"\s*;/i);
  assert.doesNotMatch(executable, /\b(?:TRUNCATE|REFERENCES|TRIGGER)\b/i);
  assert.doesNotMatch(executable, /WITH\s+GRANT\s+OPTION/i);
  assert.doesNotMatch(executable, /GRANT\s+CREATE\s+ON\s+SCHEMA/i);
});

test("project tracking and actual-revenue migration is additive and journaled", async () => {
  const migration = stripComments(await readMigration("0005_project_tracking_and_actual_revenue.sql"));
  const executable = migration.toLowerCase();
  for (const expected of [
    'alter table "public"."client_projects"',
    'add column "project_type" varchar(20)',
    'add column "priority" varchar(20)',
    'add column "progress" integer',
    'add column "actual_revenue" numeric(14, 2)',
    'create index "client_projects_project_type_idx"',
    'add constraint "client_projects_project_type_account_check"',
  ]) {
    assert.ok(executable.includes(expected), `0005 must include ${expected}`);
  }
  assert.doesNotMatch(executable, /\b(?:drop\s+table|drop\s+column|truncate|delete\s+from)\b/i);

  const journal = JSON.parse(await readFile(journalPath, "utf8"));
  const entry = journal.entries.find((item) => item.tag === "0005_project_tracking_and_actual_revenue");
  assert.ok(entry, "0005 must be registered in the Drizzle journal");
  assert.equal(entry.idx, 5);
});

test("internal projects remain division-assigned, so deleting their division is rejected", async () => {
  const scope = await readMigration("0001_organization_scope.sql");
  const tracking = await readMigration("0005_project_tracking_and_actual_revenue.sql");
  assert.match(scope, /FOREIGN KEY \("responsible_division_id", "organization_id"\)[\s\S]*?ON DELETE SET NULL \(responsible_division_id\)/i);
  assert.match(tracking, /"project_type" = 'internal'[\s\S]*?"responsible_division_id" IS NOT NULL/i);
});

test("actual project expenses are an additive Stage C amount in the project currency", async () => {
  const migration = stripComments(await readMigration("0006_project_actual_expenses.sql"));
  assert.match(migration, /ALTER TABLE "public"\."client_projects"\s+ADD COLUMN "actual_expense" numeric\(14, 2\)/i);
  assert.match(migration, /ADD CONSTRAINT "client_projects_actual_expense_check"\s+CHECK \("actual_expense" IS NULL OR "actual_expense" >= 0::numeric\)/i);
  assert.doesNotMatch(migration, /\b(?:DROP\s+TABLE|DROP\s+COLUMN|TRUNCATE|DELETE\s+FROM)\b/i);
  const journal = JSON.parse(await readFile(journalPath, "utf8"));
  assert.deepEqual(journal.entries.at(-1), {
    idx: 6,
    version: "7",
    when: 1798134977833,
    tag: "0006_project_actual_expenses",
    breakpoints: true,
  });
});

// ---------------------------------------------------------------------------
// The baseline fully reconstructs the schema
// ---------------------------------------------------------------------------

test("the baseline creates all twenty-two tables in both schemas", async () => {
  const sql = stripComments(await readFile(baselinePath, "utf8"));

  assert.ok(
    /CREATE\s+SCHEMA\s+IF\s+NOT\s+EXISTS\s+"auth"/i.test(sql),
    "the baseline must create the auth schema",
  );

  for (const table of AUTH_TABLES) {
    assert.ok(
      new RegExp(`CREATE\\s+TABLE\\s+IF\\s+NOT\\s+EXISTS\\s+"auth"\\."${table}"`, "i").test(
        sql,
      ),
      `the baseline must create auth.${table}`,
    );
  }
  for (const table of PUBLIC_TABLES) {
    assert.ok(
      new RegExp(`CREATE\\s+TABLE\\s+IF\\s+NOT\\s+EXISTS\\s+"public"\\."${table}"`, "i").test(
        sql,
      ),
      `the baseline must create public.${table}`,
    );
  }
  assert.match(sql, /"actual_expense" numeric\(14, 2\)/i);
  assert.match(sql, /CONSTRAINT "client_projects_actual_expense_check" CHECK \("actual_expense" IS NULL OR "actual_expense" >= 0::numeric\)/i);
  assert.equal(AUTH_TABLES.length + PUBLIC_TABLES.length, 22);
});

test("the baseline applies fail-closed RLS to the nine tenant tables", async () => {
  const sql = stripComments(await readFile(baselinePath, "utf8"));

  // The RLS block iterates a table array and builds one policy per command.
  for (const table of RLS_TABLES) {
    assert.ok(
      sql.includes(`'${table}'`),
      `the baseline RLS table array must include ${table}`,
    );
  }
  for (const command of ["select", "insert", "update", "delete"]) {
    assert.ok(
      sql.includes(`'_tenant_${command}'`),
      `the baseline must build the ${command.toUpperCase()} policy per table`,
    );
  }
  assert.ok(
    /ENABLE ROW LEVEL SECURITY/i.test(sql),
    "the baseline must enable RLS",
  );
  assert.ok(
    /FORCE ROW LEVEL SECURITY/i.test(sql),
    "the baseline must force RLS so table owners are bound too",
  );
  assert.ok(
    sql.includes("current_setting(''app.current_organization_id'', true)"),
    "the baseline policies must read the transaction-local tenant GUC and fail closed",
  );
});

// ---------------------------------------------------------------------------
// Safety: no destructive or data-affecting statement
// ---------------------------------------------------------------------------

test("the baseline contains no destructive statement", async () => {
  const executable = stripComments(await readFile(baselinePath, "utf8"));

  const forbidden = [
    [/\bDROP\s+TABLE\b/i, "DROP TABLE"],
    [/\bDROP\s+SCHEMA\b/i, "DROP SCHEMA"],
    [/\bTRUNCATE\b/i, "TRUNCATE"],
    [/\bDELETE\s+FROM\b/i, "DELETE FROM"],
    [/\bDROP\s+COLUMN\b/i, "DROP COLUMN"],
    [/\bALTER\s+COLUMN\b/i, "ALTER COLUMN"],
  ];

  for (const [pattern, label] of forbidden) {
    assert.ok(!pattern.test(executable), `the baseline must not contain ${label}`);
  }
});

test("the baseline is idempotent so re-running it is a no-op", async () => {
  const sql = stripComments(await readFile(baselinePath, "utf8"));
  assert.ok(/CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS/i.test(sql), "tables must be guarded");
  assert.ok(/CREATE\s+INDEX\s+IF\s+NOT\s+EXISTS/i.test(sql), "indexes must be guarded");
  assert.ok(/DROP\s+POLICY\s+IF\s+EXISTS/i.test(sql), "policies must be re-creatable");
  assert.ok(/DO\s+\$\$/i.test(sql), "constraints/RLS must be applied in guarded DO blocks");
  assert.ok(/IF\s+NOT\s+EXISTS\s*\(\s*SELECT\s+1\s+FROM\s+pg_constraint/i.test(sql));
});

test("clean baseline matches canonical division/account composite deletion semantics and creates no ledger", async () => {
  const sql = stripComments(await readFile(baselinePath, "utf8"));
  assert.match(sql, /client_projects_division_organization_fk[\s\S]*?ON DELETE SET NULL \("responsible_division_id"\)/i);
  assert.match(sql, /opportunities_account_organization_fk[\s\S]*?ON DELETE SET NULL \("account_id"\)/i);
  assert.match(sql, /opportunities_division_organization_fk[\s\S]*?ON DELETE SET NULL \("division_id"\)/i);
  assert.match(sql, /follow_ups_account_organization_fk[\s\S]*?ON DELETE SET NULL \("account_id"\)/i);
  assert.doesNotMatch(sql, /CREATE\s+SCHEMA\s+IF\s+NOT\s+EXISTS\s+"drizzle"|__drizzle_migrations|INSERT\s+INTO/i);
  assert.match(sql, /"description" text,/i);
  assert.match(sql, /"contract_value" numeric\(14, 2\)/i);
  assert.match(await readFile(baselinePath, "utf8"), /Do not stamp numbered migration rows/i);
});
