import assert from "node:assert/strict";
import test from "node:test";
import {
  createInvitationSignInPath,
  readInvitationId,
} from "../src/lib/auth/invitation-link.ts";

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
