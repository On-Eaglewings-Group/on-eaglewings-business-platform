import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

// ---------------------------------------------------------------------------
// Task 3 (Phase 1A) — RBAC architecture guard.
//
// Two permission mechanisms exist: Better Auth organisation membership roles
// (auth.members.role = owner/admin/member, the ONLY live mechanism) and the
// dormant public.roles / permissions / role_permissions / user_roles tables
// (global, not consulted for authorisation). These tests assert that the live
// entry point uses the membership role, that the dormant tables are never used
// as an authorisation source, and that the documented decision still holds.
//
// Static only: they read source text and the design doc; no database access.
// ---------------------------------------------------------------------------

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const apiRoot = path.join(repoRoot, "src", "app", "api");
const authModulePath = path.join(
  repoRoot,
  "src",
  "lib",
  "auth",
  "organization-access.ts",
);
const decisionDocPath = path.join(
  repoRoot,
  "docs",
  "security",
  "rbac-architecture.md",
);

// The only file allowed to reference the dormant RBAC tables, and only to render
// the read-only Administration screen.
const DORMANT_DISPLAY_ALLOWLIST = new Set([path.join(apiRoot, "admin", "route.ts")]);

const DORMANT_MARKERS = ["rolePermissions", "userRoles"];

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

test("live authorisation reads the Better Auth organisation membership role", async () => {
  const source = await readFile(authModulePath, "utf8");

  assert.ok(
    source.includes("authTables.members.role"),
    "authorisation must read the caller's role from auth.members",
  );
  assert.ok(
    source.includes("isOrganizationRole"),
    "the membership role must be validated against a known role set",
  );
  for (const role of ["owner", "admin", "member"]) {
    assert.ok(
      source.includes(role),
      `the membership role vocabulary must include '${role}'`,
    );
  }
});

test("the authorisation entry point never consults the dormant RBAC tables", async () => {
  const source = await readFile(authModulePath, "utf8");
  for (const marker of DORMANT_MARKERS) {
    assert.ok(
      !source.includes(marker),
      `organization-access.ts must not reference ${marker} for authorisation`,
    );
  }
});

test("only the read-only Administration route references the dormant RBAC tables", async () => {
  const offenders = [];

  for (const file of routeFiles) {
    const source = await readFile(file, "utf8");
    if (DORMANT_MARKERS.some((marker) => source.includes(marker))) {
      if (!DORMANT_DISPLAY_ALLOWLIST.has(file)) {
        offenders.push(path.relative(repoRoot, file));
      }
    }
  }

  assert.deepEqual(
    offenders,
    [],
    `no authorisation-gated route may read the dormant RBAC tables: ${offenders.join(", ")}`,
  );
});

test("the Administration route gates on membership role and only reads the dormant tables", async () => {
  const [adminRoute] = [...DORMANT_DISPLAY_ALLOWLIST];
  const source = await readFile(adminRoute, "utf8");

  assert.ok(
    source.includes('requireActiveOrganization(request.headers, "admin")'),
    "GET /api/admin must still be gated at the admin membership role",
  );
  assert.ok(
    source.includes(".select()"),
    "the dormant tables may only be selected (read) for display",
  );
  // It must not make an authorisation decision from the dormant tables: no
  // insert/update/delete against them.
  assert.ok(
    !/\.insert\(\s*(roles|permissions|rolePermissions|userRoles)\b/.test(source),
    "GET /api/admin must not write to the dormant RBAC tables",
  );
  assert.ok(
    !/\.(update|delete)\(\s*(roles|permissions|rolePermissions|userRoles)\b/.test(source),
    "GET /api/admin must not write to the dormant RBAC tables",
  );
});

test("the RBAC decision is documented and preserves the dormant tables", async () => {
  const doc = await readFile(decisionDocPath, "utf8");

  assert.ok(
    doc.includes("auth.members.role"),
    "the decision doc must name the authoritative membership role source",
  );
  for (const table of ["roles", "permissions", "role_permissions", "user_roles"]) {
    assert.ok(
      doc.includes(table),
      `the decision doc must acknowledge the dormant ${table} table`,
    );
  }
  assert.ok(
    /retained|not repurposed|not used for authorisation/i.test(doc),
    "the decision doc must state the dormant tables are retained and not repurposed",
  );
  assert.ok(
    /separate approved migration|separate approval/i.test(doc),
    "the doc must flag the fine-grained model as a separate approved migration",
  );
});
