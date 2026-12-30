import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const apiRoot = path.join(repoRoot, "src", "app", "api");

// Better Auth owns its own session/CSRF handling. The public enquiry endpoint
// is intentionally anonymous and enforces its own validation, shared rate
// limit, verified organization identity, and duplicate protection.
const AUTH_BYPASS = new Set([
  path.join(apiRoot, "auth", "route.ts"),
  path.join(apiRoot, "auth", "[...all]", "route.ts"),
]);
const PUBLIC_ROUTES = new Set([
  path.join(apiRoot, "public", "enquiries", "route.ts"),
  path.join(apiRoot, "auth", "config", "route.ts"),
]);
const INVITATION_ROUTES = new Set([
  path.join(apiRoot, "invitations", "accept", "route.ts"),
]);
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

const applicationRoutes = (await collectRouteFiles(apiRoot)).filter(
  (file) => !AUTH_BYPASS.has(file),
);
const protectedRouteFiles = applicationRoutes.filter(
  (file) => !PUBLIC_ROUTES.has(file) && !INVITATION_ROUTES.has(file),
);

const MUTATING = ["POST", "PUT", "PATCH", "DELETE"];

test("every protected API route enforces a server-side identity check", async () => {
  assert.ok(
    protectedRouteFiles.length >= 20,
    "expected to discover the protected routes",
  );

  for (const file of protectedRouteFiles) {
    const source = await readFile(file, "utf8");
    const relative = path.relative(repoRoot, file);
    const verifiesIdentity =
      source.includes("requireActiveOrganization(") ||
      source.includes("auth.api.getSession(");

    assert.ok(
      verifiesIdentity,
      `${relative} must verify the caller (requireActiveOrganization) or the session before touching data.`,
    );
  }
});

test("the anonymous invitation route is same-origin and authorizes only a locked pending invitation", async () => {
  const file = path.join(apiRoot, "invitations", "accept", "route.ts");
  const source = await readFile(file, "utf8");
  assert.match(source, /requireSameOrigin\(request\)/);
  assert.match(source, /\.for\("update"\)/);
  assert.match(source, /validateInvitationAcceptance/);
  assert.match(source, /organization\/accept-invitation/);
  assert.match(source, /db\.transaction/);
  assert.doesNotMatch(source, /readEnumField\(body,\s*["']role/);
});

test("accepting an invitation for an existing account requires its matching Better Auth session", async () => {
  const file = path.join(apiRoot, "invitations", "accept-existing", "route.ts");
  const source = await readFile(file, "utf8");
  assert.match(source, /requireSameOrigin\(request\)/);
  assert.match(source, /auth\.api\.getSession/);
  assert.match(source, /session\.user\.email\.trim\(\)\.toLowerCase\(\) !== invitation\.email/);
  assert.match(source, /organization\?\.slug !== OEG_OWNER\.organizationSlug/);
  assert.match(source, /auth\.api\.acceptInvitation/);
});

test("the public enquiry route is explicitly anonymous and keeps its controls", async () => {
  assert.equal(
    applicationRoutes.filter((file) => file === path.join(apiRoot, "public", "enquiries", "route.ts")).length,
    1,
    "the public enquiry route must remain present",
  );

  const file = path.join(apiRoot, "public", "enquiries", "route.ts");
  const source = await readFile(file, "utf8");

  assert.match(source, /export async function POST/);
  assert.doesNotMatch(source, /requireActiveOrganization\(|auth\.api\.getSession\(/);
  assert.match(source, /readBoundedRequestBody\(/);
  assert.match(source, /parseEnquiry\(/);
  assert.match(source, /consumePublicEnquiryRateLimit\(/);
  assert.match(source, /resolvePublicEnquiryOrganizationId\(/);
  assert.match(source, /pg_advisory_xact_lock/);
});

test("public auth configuration reports email/password readiness without credentials", async () => {
  const file = path.join(apiRoot, "auth", "config", "route.ts");
  assert.ok(applicationRoutes.includes(file));
  const source = await readFile(file, "utf8");
  assert.match(source, /emailAndPasswordEnabled/);
  assert.match(source, /publicRegistrationEnabled/);
  assert.doesNotMatch(source, /clientSecret|clientId|process\.env\.GOOGLE_/);
});

test("every mutating API handler enforces a same-origin check", async () => {
  for (const file of protectedRouteFiles) {
    const source = await readFile(file, "utf8");
    const relative = path.relative(repoRoot, file);
    const exported = [...source.matchAll(/export async function (\w+)/g)].map(
      (match) => match[1],
    );
    const mutatingExports = exported.filter((name) => MUTATING.includes(name));

    if (mutatingExports.length === 0) {
      continue;
    }

    assert.ok(
      source.includes("requireSameOrigin("),
      `${relative} exports ${mutatingExports.join(", ")} and must call requireSameOrigin.`,
    );
  }
});

test("organization-scoped routes derive the tenant from the verified context", async () => {
  for (const file of protectedRouteFiles) {
    const source = await readFile(file, "utf8");
    if (!source.includes("requireActiveOrganization(")) {
      continue;
    }
    const relative = path.relative(repoRoot, file);

    // The tenant scope must flow from the verified context, either read
    // directly or delegated to a helper that receives the context object.
    const usesVerifiedContext =
      source.includes("context.organizationId") || /\(\s*context\b/.test(source);

    assert.ok(
      usesVerifiedContext,
      `${relative} uses requireActiveOrganization and must scope work by the verified context.`,
    );
    assert.ok(
      !/body\.organizationId|body\.organization_id/.test(source),
      `${relative} must not read the organization id from the request body.`,
    );
  }
});
