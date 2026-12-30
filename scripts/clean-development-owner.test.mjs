import assert from "node:assert/strict";
import test from "node:test";
import {
  assertCleanOwnerBootstrapInvocation,
  assertCleanOwnerBootstrapState,
  assertCleanOwnerRecoveryInvocation,
  assertExistingCleanOwner,
  cleanOwnerOrganizationState,
} from "../src/lib/auth/clean-development-owner.ts";
import { OEG_OWNER } from "../src/lib/auth/owner-identity.ts";
import { CLEAN_DEVELOPMENT_TARGET } from "../src/lib/db/database-url.ts";

const url = `postgresql://oeg_office_dev_app:synthetic@${CLEAN_DEVELOPMENT_TARGET.hostname}/oeg_office_dev?sslmode=verify-full&channel_binding=require`;
const env = { NODE_ENV: "development", OEG_CLEAN_DEVELOPMENT_APP_DATABASE_URL: url };
const bootstrapFlags = ["--confirm-clean-development-owner", "--environment=clean-development"];
const recoveryFlags = ["--confirm-clean-development-owner-recovery", "--environment=clean-development"];

test("clean owner tools require exact local target and distinct confirmation flags", () => {
  assert.equal(assertCleanOwnerBootstrapInvocation(bootstrapFlags, env), url);
  assert.equal(assertCleanOwnerRecoveryInvocation(recoveryFlags, env), url);
  for (const invalid of [
    { ...env, NODE_ENV: "production" },
    { ...env, VERCEL_ENV: "preview" },
    { ...env, OEG_CLEAN_DEVELOPMENT_APP_DATABASE_URL: url.replace(CLEAN_DEVELOPMENT_TARGET.hostname, "other.example") },
    { ...env, OEG_CLEAN_DEVELOPMENT_APP_DATABASE_URL: url.replace("oeg_office_dev_app", "neondb_owner") },
  ]) assert.throws(() => assertCleanOwnerBootstrapInvocation(bootstrapFlags, invalid));
  assert.throws(() => assertCleanOwnerBootstrapInvocation(["--confirm-clean-development-owner"], env));
  assert.throws(() => assertCleanOwnerRecoveryInvocation(bootstrapFlags, env));
});

test("owner bootstrap refuses any pre-existing account, credential, session, verification, organization, member, or invitation", () => {
  assert.equal(assertCleanOwnerBootstrapState({ users: 0, accounts: 0, sessions: 0, verifications: 0, organizations: 0, members: 0, invitations: 0, rate_limits: 4 }), true);
  for (const table of ["users", "accounts", "sessions", "verifications", "organizations", "members", "invitations"]) {
    const state = { users: 0, accounts: 0, sessions: 0, verifications: 0, organizations: 0, members: 0, invitations: 0 };
    state[table] = 1;
    assert.throws(() => assertCleanOwnerBootstrapState(state), new RegExp(`auth\\.${table}`));
  }
  assert.throws(() => assertCleanOwnerBootstrapState({ users: 0 }));
});

test("owner recovery accepts only the preserved owner ID and its exact owner membership", () => {
  const state = {
    users: [{ id: OEG_OWNER.id, email: OEG_OWNER.email }],
    organizations: [{ id: "org-1", slug: OEG_OWNER.organizationSlug }],
    memberships: [{ userId: OEG_OWNER.id, organizationId: "org-1", role: "owner" }],
  };
  assert.equal(assertExistingCleanOwner(state), true);
  for (const invalid of [
    { ...state, users: [{ ...state.users[0], id: "different" }] },
    { ...state, users: [{ ...state.users[0], email: "other@example.com" }] },
    { ...state, organizations: [{ id: "org-1", slug: "other" }] },
    { ...state, memberships: [{ ...state.memberships[0], role: "member" }] },
    { ...state, memberships: [] },
  ]) assert.throws(() => assertExistingCleanOwner(invalid));
});

test("organization setup is create-once and adopts only the exact owner membership", () => {
  assert.equal(cleanOwnerOrganizationState([], []), "create");
  assert.equal(cleanOwnerOrganizationState([{ id: "org-1", slug: OEG_OWNER.organizationSlug }], [{ id: "member-1", organizationId: "org-1", userId: OEG_OWNER.id, role: "owner" }]), "ready");
  assert.throws(() => cleanOwnerOrganizationState([{ id: "org-1", slug: OEG_OWNER.organizationSlug }], []));
  assert.throws(() => cleanOwnerOrganizationState([{ id: "org-1", slug: OEG_OWNER.organizationSlug }], [{ id: "member-1", organizationId: "org-1", userId: "other", role: "owner" }]));
});
