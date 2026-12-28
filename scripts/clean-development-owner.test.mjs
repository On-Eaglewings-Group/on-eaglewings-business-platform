import assert from "node:assert/strict";
import test from "node:test";
import { cleanOwnerOrganizationState, isCleanDevelopmentOwnerBootstrapEnabled, isExactCleanOwnerCreation } from "../src/lib/auth/clean-development-owner.ts";
import { OEG_OWNER } from "../src/lib/auth/google-owner-policy.ts";
import { CLEAN_DEVELOPMENT_TARGET } from "../src/lib/db/database-url.ts";

const url = `postgresql://oeg_office_dev_app:synthetic@${CLEAN_DEVELOPMENT_TARGET.hostname}/oeg_office_dev?sslmode=verify-full&channel_binding=require`;
const env = { NODE_ENV: "development", OEG_CLEAN_DEVELOPMENT_OWNER_BOOTSTRAP: "enabled", OEG_CLEAN_DEVELOPMENT_APP_DATABASE_URL: url };

test("clean owner bootstrap is enabled only for explicit local clean target", () => {
  assert.equal(isCleanDevelopmentOwnerBootstrapEnabled(env), true);
  for (const invalid of [
    { ...env, NODE_ENV: "production" },
    { ...env, VERCEL_ENV: "preview" },
    { ...env, OEG_CLEAN_DEVELOPMENT_OWNER_BOOTSTRAP: "" },
    { ...env, OEG_CLEAN_DEVELOPMENT_APP_DATABASE_URL: url.replace(CLEAN_DEVELOPMENT_TARGET.hostname, "other.example") },
    { ...env, OEG_CLEAN_DEVELOPMENT_APP_DATABASE_URL: url.replace("oeg_office_dev_app", "neondb_owner") },
  ]) assert.equal(isCleanDevelopmentOwnerBootstrapEnabled(invalid), false);
});

test("owner creation permits only the fixed, verified Google owner ID and email", () => {
  const owner = { id: OEG_OWNER.id, email: OEG_OWNER.email, emailVerified: true };
  assert.equal(isExactCleanOwnerCreation(owner, true), true);
  assert.equal(isExactCleanOwnerCreation({ ...owner, id: "different-id" }, true), false);
  assert.equal(isExactCleanOwnerCreation({ ...owner, email: "other@example.com" }, true), false);
  assert.equal(isExactCleanOwnerCreation({ ...owner, emailVerified: false }, true), false);
  assert.equal(isExactCleanOwnerCreation(owner, false), false);
});

test("organization bootstrap is idempotent only for the single exact owner membership", () => {
  assert.equal(cleanOwnerOrganizationState([], []), "create");
  const organization = { id: "dev-org-id", slug: OEG_OWNER.organizationSlug };
  const membership = { id: "membership-id", organizationId: organization.id, userId: OEG_OWNER.id, role: "owner" };
  assert.equal(cleanOwnerOrganizationState([organization], [membership]), "ready");
  assert.throws(() => cleanOwnerOrganizationState([organization], []));
  assert.throws(() => cleanOwnerOrganizationState([organization], [{ ...membership, userId: "wrong-user" }]));
  assert.throws(() => cleanOwnerOrganizationState([organization], [{ ...membership, role: "member" }]));
  assert.throws(() => cleanOwnerOrganizationState([organization, { id: "other", slug: "other" }], [membership]));
  assert.throws(() => cleanOwnerOrganizationState([], [membership]));
});
