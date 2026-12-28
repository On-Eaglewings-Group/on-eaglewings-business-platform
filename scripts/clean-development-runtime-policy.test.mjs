import assert from "node:assert/strict";
import test from "node:test";
import { CLEAN_RUNTIME_PRIVILEGES, assertCleanRuntimePrivileges, assertCleanRuntimeRole } from "./clean-development-runtime-policy.mjs";
import { CLEAN_DEVELOPMENT_TARGET } from "../src/lib/db/database-url.ts";

const role = { name: CLEAN_DEVELOPMENT_TARGET.runtimeRole, canLogin: true, superuser: false, createDb: false, createRole: false, replication: false, bypassRls: false, ownedProtectedObjects: 0, membershipCount: 0 };
const rows = CLEAN_RUNTIME_PRIVILEGES.map((value) => {
  const [kind, object, privilege] = value.split(":");
  return { kind, object, privilege, grantable: false };
});

test("runtime role contract rejects elevation, memberships and table ownership", () => {
  assert.equal(assertCleanRuntimeRole(role), true);
  for (const change of [{ name: "oeg_app" }, { superuser: true }, { bypassRls: true }, { createDb: true }, { createRole: true }, { membershipCount: 1 }, { ownedProtectedObjects: 1 }]) {
    assert.throws(() => assertCleanRuntimeRole({ ...role, ...change }));
  }
});

test("runtime privileges allow only declared operations and reject excess/grant options", () => {
  assert.equal(assertCleanRuntimePrivileges(rows), true);
  assert.throws(() => assertCleanRuntimePrivileges(rows.slice(1)));
  assert.throws(() => assertCleanRuntimePrivileges([...rows, { kind: "table", object: "public.user_roles", privilege: "INSERT", grantable: false }]));
  assert.throws(() => assertCleanRuntimePrivileges(rows.map((row, index) => index === 0 ? { ...row, grantable: true } : row)));
});
