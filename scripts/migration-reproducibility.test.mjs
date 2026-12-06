import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

// ---------------------------------------------------------------------------
// Task 1 (Phase 1A) — migration reproducibility guard.
//
// The committed journal migrations (0000-0004) never CREATE the twelve original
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
