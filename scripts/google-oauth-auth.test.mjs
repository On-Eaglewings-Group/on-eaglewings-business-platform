import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { OEG_OWNER } from "../src/lib/auth/owner-identity.ts";
import { hasGoogleOAuthCredentials, isApprovedGoogleIdentity } from "../src/lib/auth/google-owner-policy.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = async (file) => readFile(path.join(root, file), "utf8");
const now = new Date("2030-01-01T00:00:00Z");
const invite = {
  email: "person@example.com",
  role: "member",
  status: "pending",
  expiresAt: new Date("2030-01-02T00:00:00Z"),
  organizationSlug: "oeg-office",
};

function candidate(overrides = {}) {
  return {
    ownerId: OEG_OWNER.id,
    ownerEmail: OEG_OWNER.email,
    userId: "invitee-1",
    userEmail: "person@example.com",
    profileEmail: "PERSON@example.com",
    profileEmailVerified: true,
    action: "create-user",
    existingUserMatches: false,
    memberRole: null,
    pendingInvitation: invite,
    ...overrides,
  };
}

test("owner sign-in preserves the exact OEG user ID and requires owner membership", () => {
  assert.equal(isApprovedGoogleIdentity(candidate({
    userId: OEG_OWNER.id,
    userEmail: OEG_OWNER.email,
    profileEmail: OEG_OWNER.email,
    action: "link-account",
    existingUserMatches: true,
    memberRole: "owner",
    pendingInvitation: null,
  }), now), true);
  assert.equal(isApprovedGoogleIdentity(candidate({
    userId: "other-owner-id",
    userEmail: OEG_OWNER.email,
    profileEmail: OEG_OWNER.email,
    action: "link-account",
    existingUserMatches: true,
    memberRole: "owner",
    pendingInvitation: null,
  }), now), false);
  assert.equal(isApprovedGoogleIdentity(candidate({
    userId: OEG_OWNER.id,
    userEmail: "attacker@example.com",
    profileEmail: "attacker@example.com",
    action: "link-account",
    existingUserMatches: true,
    memberRole: "owner",
  }), now), false);
});

test("new Google users are admitted only by a live exact-email OEG invitation", () => {
  assert.equal(isApprovedGoogleIdentity(candidate(), now), true);
  for (const pendingInvitation of [
    null,
    { ...invite, email: "someone-else@example.com" },
    { ...invite, expiresAt: new Date("2030-01-01T00:00:00Z") },
    { ...invite, status: "accepted" },
    { ...invite, organizationSlug: "other-org" },
    { ...invite, role: "root" },
  ]) {
    assert.equal(isApprovedGoogleIdentity(candidate({ pendingInvitation }), now), false);
  }
});

test("existing invitees can link/sign in only when their stored user and verified Google email match", () => {
  for (const action of ["link-account", "sign-in"]) {
    assert.equal(isApprovedGoogleIdentity(candidate({
      action,
      existingUserMatches: true,
      pendingInvitation: null,
      memberRole: "member",
    }), now), true);
    assert.equal(isApprovedGoogleIdentity(candidate({
      action,
      existingUserMatches: true,
      pendingInvitation: invite,
      memberRole: null,
    }), now), true);
  }
  assert.equal(isApprovedGoogleIdentity(candidate({ action: "sign-in", existingUserMatches: false }), now), false);
  assert.equal(isApprovedGoogleIdentity(candidate({ userEmail: "other@example.com" }), now), false);
  assert.equal(isApprovedGoogleIdentity(candidate({ profileEmailVerified: false }), now), false);
  assert.equal(isApprovedGoogleIdentity(candidate({ action: "create-user", memberRole: "admin", pendingInvitation: null }), now), false);
});

test("Better Auth uses Google verified identity and server-side OEG admission only", async () => {
  const auth = await source("src/lib/auth.ts");
  assert.match(auth, /socialProviders:[\s\S]*?google:[\s\S]*?clientId:\s*googleClientId[\s\S]*?clientSecret:\s*googleClientSecret/);
  assert.match(auth, /profile\?\.email_verified !== true/);
  assert.match(auth, /validateUserInfo:/);
  assert.match(auth, /isApprovedGoogleIdentity/);
  assert.match(auth, /encryptOAuthTokens:\s*true/);
  assert.match(auth, /requireLocalEmailVerified:\s*false/);
  assert.match(auth, /allowDifferentEmails:\s*false/);
  assert.match(auth, /trustedProviders:\s*\["google"\]/);
  assert.match(auth, /emailAndPassword:\s*\{\s*enabled:\s*false/);
  assert.match(auth, /publicRegistrationEnabled:\s*false/);
  assert.match(auth, /eq\(authTables\.members\.organizationId, office\.id\)/);
  assert.match(auth, /innerJoin\(authTables\.organizations/);
  assert.equal(hasGoogleOAuthCredentials({}), false);
  assert.equal(hasGoogleOAuthCredentials({ GOOGLE_CLIENT_ID: "id" }), false);
  assert.equal(hasGoogleOAuthCredentials({ GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: " " }), false);
  assert.equal(hasGoogleOAuthCredentials({ GOOGLE_CLIENT_ID: " id ", GOOGLE_CLIENT_SECRET: " secret " }), true);
});

test("owner completion and invitation acceptance remain session-bound and organization-scoped", async () => {
  const signin = await source("src/app/auth/signin/signin-form.tsx");
  const invite = await source("src/app/auth/accept-invitation/accept-invitation-form.tsx");
  const complete = await source("src/app/auth/complete/page.tsx");
  const route = await source("src/app/api/invitations/accept-existing/route.ts");
  assert.match(signin, /GoogleSignInButton/);
  assert.doesNotMatch(signin, /password|password-recovery/i);
  assert.match(signin, /\/auth\/complete/);
  assert.match(signin, /invitationId/);
  assert.match(invite, /Continue with Google to accept/);
  assert.match(complete, /api\/invitations\/accept-existing/);
  assert.match(complete, /item\.slug === OEG_OWNER\.organizationSlug/);
  assert.match(route, /auth\.api\.getSession/);
  assert.match(route, /session\.user\.email\.trim\(\)\.toLowerCase\(\) !== invitation\.email/);
  assert.match(route, /auth\.api\.acceptInvitation/);
});

test("OAuth configuration status exposes readiness but never provider credentials", async () => {
  const config = await source("src/app/api/auth/config/route.ts");
  const template = await source(".env.example");
  assert.match(config, /googleSignInEnabled/);
  assert.match(config, /await connection\(\)/);
  assert.match(template, /^GOOGLE_CLIENT_ID=$/m);
  assert.match(template, /^GOOGLE_CLIENT_SECRET=$/m);
  assert.doesNotMatch(config, /clientSecret|clientId|process\.env\.GOOGLE_/);
});

test("dashboard protection and tenant isolation remain in the existing auth architecture", async () => {
  const proxy = await source("src/proxy.ts");
  const organizationAccess = await source("src/lib/auth/organization-access.ts");
  assert.match(proxy, /auth\.api\.getSession/);
  assert.match(proxy, /"\/dashboard\/:path\*"/);
  assert.match(organizationAccess, /auth\.api\.getSession/);
  assert.match(organizationAccess, /authTables\.members/);
});
