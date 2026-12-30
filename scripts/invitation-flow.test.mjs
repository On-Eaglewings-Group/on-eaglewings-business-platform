import assert from "node:assert/strict";
import test from "node:test";
import {
  createInvitationSignInPath,
  createInvitationAcceptancePath,
  readInvitationId,
} from "../src/lib/auth/invitation-link.ts";
import { InvitationAcceptanceError, validateInvitationAcceptance } from "../src/lib/auth/invitation-acceptance.ts";

test("invitation sign-in links encode the ID as one local query parameter", () => {
  const path = createInvitationSignInPath("invite/with?reserved&chars");
  assert.equal(
    readInvitationId(new URL(path, "http://localhost:3000").search).invitationId,
    "invite/with?reserved&chars",
  );
  assert.ok(path.startsWith("/auth/signin?"));
});

test("invitation query parsing rejects missing, duplicated, blank, and unsafe IDs", () => {
  assert.deepEqual(readInvitationId(""), { present: false, invitationId: null });
  assert.deepEqual(readInvitationId("?invitationId=a&invitationId=b"), {
    present: true,
    invitationId: null,
  });
  assert.deepEqual(readInvitationId("?invitationId=%20"), {
    present: true,
    invitationId: null,
  });
  assert.deepEqual(readInvitationId("?invitationId=%0A"), {
    present: true,
    invitationId: null,
  });
  assert.throws(() => createInvitationSignInPath(" "), TypeError);
  assert.throws(() => createInvitationSignInPath("x".repeat(513)), TypeError);
});

const invitation = {
  email: "person@example.com",
  role: "member",
  status: "pending",
  expiresAt: new Date("2030-01-02T00:00:00Z"),
  organizationSlug: "oeg-office",
};
const input = {
  email: "PERSON@example.com",
  name: "Person Example",
  password: "private-test-password",
  passwordConfirmation: "private-test-password",
};
const rules = { now: new Date("2030-01-01T00:00:00Z"), ownerEmail: "oneaglewingsgroup@gmail.com", organizationSlug: "oeg-office" };

test("invitation signup uses the exact invited email and database-stored role", () => {
  assert.equal(createInvitationAcceptancePath("invite-1"), "/auth/accept-invitation?invitationId=invite-1");
  assert.deepEqual(validateInvitationAcceptance(invitation, input, rules), {
    email: "person@example.com",
    name: "Person Example",
    role: "member",
  });
});

test("expired, canceled, mismatched, unknown-org, and repeated invitations fail closed", () => {
  const reject = (record, values = input, options = rules, code) => {
    assert.throws(() => validateInvitationAcceptance(record, values, options), (error) =>
      error instanceof InvitationAcceptanceError && (!code || error.code === code));
  };
  reject({ ...invitation, status: "accepted" }, input, rules, "invalid_invitation");
  reject({ ...invitation, status: "canceled" }, input, rules, "invalid_invitation");
  reject({ ...invitation, expiresAt: new Date("2029-12-31T23:59:59Z") }, input, rules, "expired_invitation");
  reject({ ...invitation, email: "other@example.com" }, input, rules, "email_mismatch");
  reject({ ...invitation, organizationSlug: "other-org" }, input, rules, "invalid_invitation");
  reject(null, input, rules, "invalid_invitation");
});

test("existing accounts must sign in to accept; users cannot choose roles or claim owner setup", () => {
  assert.throws(() => validateInvitationAcceptance(invitation, input, { ...rules, accountExists: true }), /already has an account/);
  assert.throws(() => validateInvitationAcceptance({ ...invitation, email: rules.ownerEmail }, { ...input, email: rules.ownerEmail }, rules), /private owner setup/);
  assert.throws(() => validateInvitationAcceptance({ ...invitation, role: "superadmin" }, input, rules), /unsupported access role/);
  assert.throws(() => validateInvitationAcceptance(invitation, { ...input, passwordConfirmation: "different" }, rules), /did not match/);
  assert.throws(() => validateInvitationAcceptance(invitation, { ...input, name: "x" }, rules), /name between/);
  assert.throws(() => validateInvitationAcceptance(invitation, { ...input, password: "short" }, rules), /8 to 128/);
});
