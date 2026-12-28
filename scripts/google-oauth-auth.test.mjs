import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import {
  GOOGLE_OAUTH_ENV_NAMES,
  OEG_OWNER,
  googleOAuthConfiguration,
  isAuthorizedGoogleOwnerProfile,
  isAuthorizedOwnerGoogleAccount,
  isAuthorizedOwnerSession,
} from "../src/lib/auth/google-owner-policy.ts";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = async (relativePath) =>
  await readFile(path.join(repoRoot, relativePath), "utf8");

test("Google profile policy accepts only the verified existing owner email", () => {
  assert.equal(isAuthorizedGoogleOwnerProfile({
    email: OEG_OWNER.email,
    email_verified: true,
  }), true);
  assert.equal(isAuthorizedGoogleOwnerProfile({
    email: OEG_OWNER.email.toUpperCase(),
    email_verified: true,
  }), true);
  assert.equal(isAuthorizedGoogleOwnerProfile({
    email: OEG_OWNER.email,
    email_verified: false,
  }), false);
  assert.equal(isAuthorizedGoogleOwnerProfile({
    email: "unrelated@example.com",
    email_verified: true,
  }), false);
  assert.equal(isAuthorizedGoogleOwnerProfile({ email: null, email_verified: true }), false);
});

test("OAuth accounts and sessions are restricted to the existing owner ID", () => {
  assert.equal(isAuthorizedOwnerGoogleAccount({ userId: OEG_OWNER.id, providerId: "google" }), true);
  assert.equal(isAuthorizedOwnerGoogleAccount({ userId: "another-user", providerId: "google" }), false);
  assert.equal(isAuthorizedOwnerGoogleAccount({ userId: OEG_OWNER.id, providerId: "credential" }), false);
  assert.equal(isAuthorizedOwnerSession({ userId: OEG_OWNER.id }), true);
  assert.equal(isAuthorizedOwnerSession({ userId: "another-user" }), false);
});

test("OAuth configuration reports required names without returning credentials", () => {
  const missing = googleOAuthConfiguration({});
  assert.equal(missing.configured, false);
  assert.deepEqual(missing.missingVariables, [...GOOGLE_OAUTH_ENV_NAMES]);

  const configured = googleOAuthConfiguration({
    GOOGLE_CLIENT_ID: "local-client-id",
    GOOGLE_CLIENT_SECRET: "local-client-secret",
  });
  assert.equal(configured.configured, true);
  assert.deepEqual(configured.missingVariables, []);
  assert.equal("clientId" in configured, false);
  assert.equal("clientSecret" in configured, false);
});

test("Better Auth blocks password auth and unrestricted user creation", async () => {
  const auth = await source("src/lib/auth.ts");
  assert.match(auth, /emailAndPassword:\s*\{\s*enabled:\s*false/);
  assert.match(auth, /storeStateStrategy:\s*"cookie"/);
  assert.match(auth, /disableSignUp:\s*!cleanOwnerBootstrapEnabled/);
  assert.match(auth, /isExactCleanOwnerCreation\(user, cleanOwnerBootstrapEnabled\)/);
  assert.match(auth, /generateId:[\s\S]*?model === "user"\s*\?\s*OEG_OWNER\.id/);
  const bootstrap = await source("src/lib/auth/clean-development-owner.ts");
  assert.match(bootstrap, /env\.OEG_CLEAN_DEVELOPMENT_OWNER_BOOTSTRAP !== "enabled"/);
  assert.match(bootstrap, /parseCleanDevelopmentDatabaseUrl/);
  assert.match(auth, /isAuthorizedOwnerGoogleAccount\(account\)/);
  assert.match(auth, /isAuthorizedOwnerSession\(session\)/);
  assert.match(auth, /requireLocalEmailVerified:\s*false/);
  assert.match(auth, /allowDifferentEmails:\s*false/);
  assert.match(auth, /allowUnlinkingAll:\s*false/);
  assert.match(auth, /updateUserInfoOnLink:\s*false/);
  assert.match(auth, /isAuthorizedGoogleOwnerProfile\(profile\)/);
});

test("sign-in UI uses Google only and gives a safe missing-configuration message", async () => {
  const page = await source("src/app/auth/signin/page.tsx");
  assert.match(page, /authClient\.signIn\.social/);
  assert.match(page, /provider:\s*"google"/);
  assert.match(page, /loginHint:\s*OEG_OWNER\.email/);
  assert.match(page, /GOOGLE_CLIENT_ID/);
  assert.match(page, /GOOGLE_CLIENT_SECRET/);
  assert.doesNotMatch(page, /authClient\.signIn\.email/);
  assert.doesNotMatch(page, /type="password"/);
  const authClientHook = await source("src/components/auth/client.tsx");
  assert.match(authClientHook, /authClient\.signIn\.social/);
  assert.doesNotMatch(authClientHook, /authClient\.signIn\.email/);

  const configRoute = await source("src/app/api/auth/config/route.ts");
  assert.match(configRoute, /googleOAuthConfigured/);
  assert.match(configRoute, /missingVariables/);
  assert.match(configRoute, /Cache-Control.*no-store/);
});

test("OAuth completion confirms owner and the existing organization before dashboard access", async () => {
  const completion = await source("src/app/auth/oauth-complete/page.tsx");
  assert.match(completion, /sessionData\?\.user\.id === OEG_OWNER\.id/);
  assert.match(completion, /sessionData\.user\.email\.trim\(\)\.toLowerCase\(\) === OEG_OWNER\.email/);
  assert.match(completion, /api\/auth\/clean-development-bootstrap/);
  assert.match(completion, /organization\.slug === OEG_OWNER\.organizationSlug/);
  assert.match(completion, /organization\.setActive/);
  assert.match(completion, /router\.replace\("\/dashboard"\)/);
  assert.match(completion, /authClient\.signOut\(\)/);

  const proxy = await source("src/proxy.ts");
  assert.match(proxy, /auth\.api\.getSession/);
  assert.match(proxy, /"\/dashboard\/:path\*"/);
});

test("Google callback uses Better Auth's existing API route without changing session handling", async () => {
  const route = await source("src/app/api/auth/[...all]/route.ts");
  assert.match(route, /toNextJsHandler\(auth\)/);
  assert.match(route, /authHandler\[method\]\(request\)/);
  const config = await source(".env.example");
  assert.match(config, /^GOOGLE_CLIENT_ID=$/m);
  assert.match(config, /^GOOGLE_CLIENT_SECRET=$/m);
  assert.match(config, /http:\/\/localhost:3000\/api\/auth\/callback\/google/);
});
