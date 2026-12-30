import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { OEG_OWNER } from "../src/lib/auth/owner-identity.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = async (file) => readFile(path.join(root, file), "utf8");

test("public Better Auth enables credential login and disables public signup", async () => {
  const auth = await source("src/lib/auth.ts");
  assert.match(auth, /emailAndPassword:\s*\{[\s\S]*?enabled:\s*true,[\s\S]*?disableSignUp:\s*true/);
  assert.match(auth, /publicRegistrationEnabled:\s*false/);
  assert.doesNotMatch(auth, /socialProviders|google\s*:/i);
  assert.match(auth, /revokeSessionsOnPasswordReset:\s*true/);
  assert.match(auth, /createInvitationSignupAuth/);
});

test("only the invitation route receives a signup-enabled private Better Auth instance", async () => {
  const auth = await source("src/lib/auth.ts");
  const route = await source("src/app/api/invitations/accept/route.ts");
  assert.match(auth, /createInvitationSignupAuth[\s\S]*?disableSignUp:\s*false/);
  assert.match(route, /requireSameOrigin/);
  assert.match(route, /db\.transaction/);
  assert.match(route, /\.for\("update"\)/);
  assert.match(route, /validateInvitationAcceptance/);
  assert.match(route, /organization\/accept-invitation/);
  assert.match(route, /set-cookie/);
  assert.doesNotMatch(route, /role:\s*readStringField/);
});

test("sign-in and signup pages use private credential login and keep registration closed", async () => {
  const signin = await source("src/app/auth/signin/signin-form.tsx");
  const signup = await source("src/app/auth/signup/page.tsx");
  assert.match(signin, /authClient\.signIn\.email/);
  assert.match(signin, /type="password"/);
  assert.match(signin, /auth\/password-recovery/);
  assert.doesNotMatch(signin, /signIn\.social|Continue with Google/);
  assert.match(signup, /Registration is unavailable/);
  assert.match(signup, /Public registration is disabled/);
});

test("completion validates the OEG organization and sign-out remains Better Auth managed", async () => {
  const page = await source("src/app/auth/complete/page.tsx");
  assert.match(page, /api\/invitations\/accept-existing/);
  assert.match(page, /item\.slug === OEG_OWNER\.organizationSlug/);
  assert.match(page, /organization\.setActive/);
  assert.match(page, /authClient\.signOut\(\)/);
  assert.match(page, /router\.replace\("\/dashboard"\)/);
  const proxy = await source("src/proxy.ts");
  assert.match(proxy, /auth\.api\.getSession/);
  assert.match(proxy, /"\/dashboard\/:path\*"/);
  assert.equal(OEG_OWNER.id, "0619b249-7072-4485-a48b-9c82010ec2f4");
});

test("environment template no longer requires Google secrets", async () => {
  const env = await source(".env.example");
  assert.doesNotMatch(env, /^GOOGLE_CLIENT_(?:ID|SECRET)=/m);
  assert.match(env, /^OEG_CLEAN_DEVELOPMENT_APP_DATABASE_URL=$/m);
  assert.match(env, /^BETTER_AUTH_SECRET=$/m);
});
