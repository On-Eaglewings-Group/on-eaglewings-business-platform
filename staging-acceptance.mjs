// TEMPORARY — live authenticated acceptance for the staging release candidate.
// Deleted after use. Creates synthetic users/organizations, drives the running
// dev server over HTTP, verifies tenant isolation + module workflows, then
// removes every synthetic row it created. Never prints credentials or secrets.
//
// Prerequisite: `npm run dev` is serving http://localhost:3000 with
// OEG_STAGING_APP_DATABASE_URL configured (the restricted runtime role).
import { existsSync, readFileSync } from "node:fs";
import { randomBytes, randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { organization } from "better-auth/plugins";
import { config as loadDotEnv } from "dotenv";
import { authTables } from "./src/db/auth-schema.ts";

const APP = "http://localhost:3000";
const OWNER_EMAIL = "oneaglewingsgroup@gmail.com";

const envFile = resolve(process.cwd(), ".env.local");
if (existsSync(envFile)) loadDotEnv({ path: envFile, override: false });

const ownerUrl = process.env.OEG_STAGING_DATABASE_URL;
if (!ownerUrl) {
  process.stderr.write("STOP: OEG_STAGING_DATABASE_URL is not set\n");
  process.exit(1);
}
const secret = process.env.BETTER_AUTH_SECRET?.trim();
if (!secret || secret.length < 32) {
  process.stderr.write("STOP: BETTER_AUTH_SECRET is missing or too short\n");
  process.exit(1);
}

const pool = new Pool({ connectionString: ownerUrl, max: 2, connectionTimeoutMillis: 10000 });
const ownerDb = drizzle(pool, { schema: authTables });
const admin = await pool.connect();

const results = [];
function check(name, passed, detail) {
  results.push({ name, passed });
  process.stdout.write(`  [${passed ? "PASS" : "FAIL"}] ${name}${detail ? ` — ${detail}` : ""}\n`);
}

async function appFetch(path, { method = "GET", cookie, body } = {}) {
  const headers = { origin: APP };
  if (body !== undefined) headers["content-type"] = "application/json";
  if (cookie) headers.cookie = cookie;
  const res = await fetch(`${APP}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    redirect: "manual",
  });
  let json = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }
  return {
    status: res.status,
    json,
    location: res.headers.get("location"),
    cookie: mergeCookies(cookie ?? "", res.headers),
  };
}

function mergeCookies(previous, resHeaders) {
  const jar = new Map();
  for (const pair of previous.split(";").map((p) => p.trim()).filter(Boolean)) {
    const i = pair.indexOf("=");
    jar.set(pair.slice(0, i), pair.slice(i + 1));
  }
  const setCookies = typeof resHeaders.getSetCookie === "function" ? resHeaders.getSetCookie() : [];
  for (const sc of setCookies) {
    const first = sc.split(";")[0];
    const i = first.indexOf("=");
    if (i <= 0) continue;
    const name = first.slice(0, i);
    const value = first.slice(i + 1);
    if (!value || /max-age=0/i.test(sc)) jar.delete(name);
    else jar.set(name, value);
  }
  return [...jar].map(([n, v]) => `${n}=${v}`).join("; ");
}

// In-process Better Auth instance (sign-up enabled) used ONLY to create the
// synthetic test users. Cookies for API calls are always obtained from the
// running app server, so they are guaranteed app-valid.
function makeTestAuth() {
  return betterAuth({
    appName: "OEG acceptance",
    database: drizzleAdapter(ownerDb, {
      provider: "pg",
      schema: authTables,
      usePlural: true,
      schemaName: "auth",
    }),
    secret,
    baseURL: APP,
    trustedOrigins: [APP],
    emailAndPassword: { enabled: true, disableSignUp: false, autoSignIn: false },
    plugins: [organization({ creatorRole: "owner" })],
    advanced: { cookiePrefix: "oeg", useSecureCookies: false },
  });
}

const suffix = randomUUID().slice(0, 8);
const slugA = `oeg-acc-a-${suffix}`;
const slugB = `oeg-acc-b-${suffix}`;
const emailA = `oeg-acc-a-${suffix}@example.invalid`;
const emailB = `oeg-acc-b-${suffix}@example.invalid`;
const emailC = `oeg-acc-c-${suffix}@example.invalid`;
const inviteEmail = `oeg-acc-invite-${suffix}@example.invalid`;
const passwordA = randomBytes(24).toString("base64url");
const passwordB = randomBytes(24).toString("base64url");
const passwordC = randomBytes(24).toString("base64url");

const created = {
  users: [],
  orgs: [],
  accounts: [],
  divisions: [],
  opportunities: [],
  projects: [],
  followUps: [],
  contacts: [],
  notes: [],
  relationships: [],
  memberIds: [],
};

async function signUp(testAuth, email, password, name) {
  const res = await testAuth.api.signUpEmail({ body: { name, email, password } });
  const id = res?.user?.id ?? null;
  if (id) created.users.push(id);
  return id;
}

async function signIn(email, password) {
  return appFetch("/api/auth/sign-in/email", { method: "POST", body: { email, password } });
}

async function setActive(cookie, organizationId) {
  return appFetch("/api/auth/organization/set-active", {
    method: "POST",
    cookie,
    body: { organizationId },
  });
}

async function run() {
  // 0. Server reachable, signed-out rejected, protected pages redirect
  const signedOut = await appFetch("/api/crm/accounts");
  check("signed-out API request rejected (401)", signedOut.status === 401, `status=${signedOut.status}`);

  for (const page of ["/crm-clients", "/administration", "/reports", "/divisions"]) {
    const res = await appFetch(page);
    const redirected = (res.status === 307 || res.status === 302 || res.status === 303) &&
      typeof res.location === "string" && res.location.includes("/auth/signin");
    check(`protected page ${page} redirects signed-out users to sign-in`, redirected, `status=${res.status} loc=${res.location ?? ""}`);
  }

  // 1. Synthetic users created in-process
  const testAuth = makeTestAuth();
  const userA = await signUp(testAuth, emailA, passwordA, "OEG Acceptance A");
  const userB = await signUp(testAuth, emailB, passwordB, "OEG Acceptance B");
  check("synthetic test users created (A, B)", typeof userA === "string" && typeof userB === "string");

  // 2. User A signs in through the app; no active organization -> 403
  const signInA = await signIn(emailA, passwordA);
  check("app sign-in succeeded", signInA.status === 200 && Boolean(signInA.cookie), `status=${signInA.status}`);
  let cookieA = signInA.cookie;

  const noOrg = await appFetch("/api/crm/accounts", { cookie: cookieA });
  check("signed-in without active organization rejected (403)", noOrg.status === 403, `status=${noOrg.status}`);

  // 3. Create organization A (user A owner)
  const createA = await appFetch("/api/auth/organization/create", {
    method: "POST",
    cookie: cookieA,
    body: { name: `OEG Acceptance A ${suffix}`, slug: slugA },
  });
  if (createA.json?.id) created.orgs.push(createA.json.id);
  const orgA = createA.json?.id ?? null;
  if (createA.cookie) cookieA = createA.cookie;
  check("organization A created via app", createA.status === 200 && Boolean(orgA), `status=${createA.status}`);

  // 4. Active org A: create full module set
  const activeA = await setActive(cookieA, orgA);
  if (activeA.cookie) cookieA = activeA.cookie;
  check("set active organization A", activeA.status === 200, `status=${activeA.status}`);

  const acctA = await appFetch("/api/crm/accounts", {
    method: "POST",
    cookie: cookieA,
    body: { name: `Acceptance Account A ${suffix}`, accountType: "business" },
  });
  const acctAId = acctA.json?.account?.id ?? null;
  if (acctAId) created.accounts.push(acctAId);
  check("CRM account created in organization A", acctA.status === 201 && Boolean(acctAId), `status=${acctA.status}`);

  const divA = await appFetch("/api/divisions", {
    method: "POST",
    cookie: cookieA,
    body: { name: `Acceptance Division A ${suffix}` },
  });
  if (divA.json?.division?.id) created.divisions.push(divA.json.division.id);
  check("division created in organization A", divA.status === 201, `status=${divA.status}`);

  const oppA = await appFetch("/api/opportunities", {
    method: "POST",
    cookie: cookieA,
    body: { title: `Acceptance Opportunity A ${suffix}`, accountId: acctAId, value: 1000 },
  });
  if (oppA.json?.opportunity?.id) created.opportunities.push(oppA.json.opportunity.id);
  check("opportunity created in organization A", oppA.status === 201, `status=${oppA.status}`);

  const projA = await appFetch("/api/projects", {
    method: "POST",
    cookie: cookieA,
    body: { projectName: `Acceptance Project A ${suffix}`, clientAccountId: acctAId },
  });
  if (projA.json?.project?.id) created.projects.push(projA.json.project.id);
  check("project created in organization A", projA.status === 201, `status=${projA.status}`);

  const fuA = await appFetch("/api/follow-ups", {
    method: "POST",
    cookie: cookieA,
    body: { subject: `Acceptance Follow-up A ${suffix}`, contactName: "Test Contact", accountId: acctAId },
  });
  if (fuA.json?.followUp?.id) created.followUps.push(fuA.json.followUp.id);
  check("follow-up created in organization A", fuA.status === 201, `status=${fuA.status}`);

  // 5. CRM contacts / notes / relationships on account A
  const contactA = await appFetch(`/api/crm/accounts/${acctAId}/contacts`, {
    method: "POST",
    cookie: cookieA,
    body: { firstName: "Acceptance", lastName: "Contact", email: `contact-${suffix}@example.invalid`, isPrimary: true },
  });
  const contactAId = contactA.json?.contact?.id ?? null;
  if (contactAId) created.contacts.push(contactAId);
  check("CRM contact created in organization A", contactA.status === 201 && Boolean(contactAId), `status=${contactA.status}`);

  const contactList = await appFetch(`/api/crm/accounts/${acctAId}/contacts`, { cookie: cookieA });
  check("CRM contact list returns the created contact",
    (contactList.json?.contacts ?? []).some((c) => c.id === contactAId), `status=${contactList.status}`);

  const noteA = await appFetch(`/api/crm/accounts/${acctAId}/notes`, {
    method: "POST",
    cookie: cookieA,
    body: { note: `Acceptance note ${suffix}` },
  });
  const noteAId = noteA.json?.note?.id ?? null;
  if (noteAId) created.notes.push(noteAId);
  check("CRM note created in organization A", noteA.status === 201 && Boolean(noteAId), `status=${noteA.status}`);

  const noteList = await appFetch(`/api/crm/accounts/${acctAId}/notes`, { cookie: cookieA });
  check("CRM note list returns the created note",
    (noteList.json?.notes ?? []).some((n) => n.id === noteAId), `status=${noteList.status}`);

  const relA = await appFetch(`/api/crm/accounts/${acctAId}/relationships`, {
    method: "POST",
    cookie: cookieA,
    body: { relationshipType: "customer", notes: `Acceptance relationship ${suffix}` },
  });
  const relAId = relA.json?.relationship?.id ?? null;
  if (relAId) created.relationships.push(relAId);
  check("CRM relationship created in organization A", relA.status === 201 && Boolean(relAId), `status=${relA.status}`);

  const relList = await appFetch(`/api/crm/accounts/${acctAId}/relationships`, { cookie: cookieA });
  check("CRM relationship list returns the created relationship",
    (relList.json?.relationships ?? []).some((r) => r.id === relAId), `status=${relList.status}`);

  // 6. Organization B owned by a separate user; member user added directly
  const signInB = await signIn(emailB, passwordB);
  check("second user sign-in succeeded", signInB.status === 200 && Boolean(signInB.cookie), `status=${signInB.status}`);
  let cookieB = signInB.cookie;

  const createB = await appFetch("/api/auth/organization/create", {
    method: "POST",
    cookie: cookieB,
    body: { name: `OEG Acceptance B ${suffix}`, slug: slugB },
  });
  if (createB.json?.id) created.orgs.push(createB.json.id);
  const orgB = createB.json?.id ?? null;
  if (createB.cookie) cookieB = createB.cookie;
  check("organization B created by second user", createB.status === 200 && Boolean(orgB), `status=${createB.status}`);

  const userC = await signUp(testAuth, emailC, passwordC, "OEG Acceptance Member");
  let memberCId = null;
  if (userC && orgB) {
    const memberId = randomUUID();
    await admin.query(
      "insert into auth.members (id, organization_id, user_id, role, created_at) values ($1,$2,$3,'member', now())",
      [memberId, orgB, userC],
    );
    memberCId = memberId;
    created.memberIds.push(memberId);
  }
  check("synthetic member user attached to organization B", Boolean(userC) && Boolean(memberCId));

  const signInC = await signIn(emailC, passwordC);
  check("member user sign-in succeeded", signInC.status === 200 && Boolean(signInC.cookie), `status=${signInC.status}`);
  let cookieC = signInC.cookie;

  // 7. Active org B (owner B): create account; list excludes A
  const activeB = await setActive(cookieB, orgB);
  if (activeB.cookie) cookieB = activeB.cookie;
  check("set active organization B", activeB.status === 200, `status=${activeB.status}`);

  const acctB = await appFetch("/api/crm/accounts", {
    method: "POST",
    cookie: cookieB,
    body: { name: `Acceptance Account B ${suffix}`, accountType: "business" },
  });
  const acctBId = acctB.json?.account?.id ?? null;
  if (acctBId) created.accounts.push(acctBId);
  check("CRM account created in organization B", acctB.status === 201 && Boolean(acctBId), `status=${acctB.status}`);

  const listB = await appFetch("/api/crm/accounts", { cookie: cookieB });
  const bIds = (listB.json?.accounts ?? []).map((a) => a.id);
  check("organization B list contains only its own account",
    bIds.includes(acctBId) && !bIds.includes(acctAId), `count=${bIds.length}`);

  // 8. Cross-organization access from B to A's account -> 404, no mutation
  const crossGet = await appFetch(`/api/crm/accounts/${acctAId}`, { cookie: cookieB });
  check("cross-organization account read rejected (404)", crossGet.status === 404, `status=${crossGet.status}`);

  const crossPatch = await appFetch(`/api/crm/accounts/${acctAId}`, {
    method: "PATCH",
    cookie: cookieB,
    body: { name: "Hijacked" },
  });
  check("cross-organization account update rejected (404)", crossPatch.status === 404, `status=${crossPatch.status}`);

  const ownerCheck = await admin.query("select name from public.crm_accounts where id=$1", [acctAId]);
  check("cross-organization update did not modify the row", ownerCheck.rows[0]?.name?.startsWith("Acceptance Account A") === true);

  // Cross-organization inserts (child attach + opportunity on foreign account)
  const crossContact = await appFetch(`/api/crm/accounts/${acctAId}/contacts`, {
    method: "POST",
    cookie: cookieB,
    body: { firstName: "Intruder" },
  });
  check("cross-organization contact insert rejected (404)", crossContact.status === 404, `status=${crossContact.status}`);

  const crossNote = await appFetch(`/api/crm/accounts/${acctAId}/notes`, {
    method: "POST",
    cookie: cookieB,
    body: { note: "Intruder note" },
  });
  check("cross-organization note insert rejected (404)", crossNote.status === 404, `status=${crossNote.status}`);

  const crossOpp = await appFetch("/api/opportunities", {
    method: "POST",
    cookie: cookieB,
    body: { title: "Intruder opportunity", accountId: acctAId, value: 5 },
  });
  check("cross-organization opportunity insert rejected (404)", crossOpp.status === 404, `status=${crossOpp.status}`);

  // Organization reassignment: switching to a non-member organization is refused
  const randomOrg = randomUUID();
  const reassign = await setActive(cookieB, randomOrg);
  check("switching active organization to a non-member org is refused", reassign.status !== 200, `status=${reassign.status}`);

  // 9. Member-role isolation (user C is a plain member of organization B)
  const activeC = await setActive(cookieC, orgB);
  if (activeC.cookie) cookieC = activeC.cookie;
  check("member user can activate their organization", activeC.status === 200, `status=${activeC.status}`);

  const memberReadOwn = await appFetch(`/api/crm/accounts/${acctBId}`, { cookie: cookieC });
  check("member can read a record in their own organization", memberReadOwn.status === 200, `status=${memberReadOwn.status}`);

  const memberReadForeign = await appFetch(`/api/crm/accounts/${acctAId}`, { cookie: cookieC });
  check("member cannot read another organization's record (404)", memberReadForeign.status === 404, `status=${memberReadForeign.status}`);

  const memberPatchForeign = await appFetch(`/api/crm/accounts/${acctAId}`, {
    method: "PATCH",
    cookie: cookieC,
    body: { name: "Hijacked by member" },
  });
  check("member cannot modify another organization's record (404)", memberPatchForeign.status === 404, `status=${memberPatchForeign.status}`);

  const memberInsertForeign = await appFetch(`/api/crm/accounts/${acctAId}/contacts`, {
    method: "POST",
    cookie: cookieC,
    body: { firstName: "Member Intruder" },
  });
  check("member cross-organization insert rejected (404)", memberInsertForeign.status === 404, `status=${memberInsertForeign.status}`);

  const memberAdmin = await appFetch("/api/admin", { cookie: cookieC });
  check("member cannot load administration (403)", memberAdmin.status === 403, `status=${memberAdmin.status}`);

  const memberDivision = await appFetch("/api/divisions", {
    method: "POST",
    cookie: cookieC,
    body: { name: `Member Division ${suffix}` },
  });
  check("member cannot create a division (403)", memberDivision.status === 403, `status=${memberDivision.status}`);

  const memberAccount = await appFetch("/api/crm/accounts", {
    method: "POST",
    cookie: cookieC,
    body: { name: `Member Account B ${suffix}`, accountType: "individual" },
  });
  const memberAcctId = memberAccount.json?.account?.id ?? null;
  if (memberAcctId) created.accounts.push(memberAcctId);
  check("member can create a record in their own organization", memberAccount.status === 201, `status=${memberAccount.status}`);

  // 10. Reports are organization-scoped; no fabricated business activity
  const reportB = await appFetch("/api/reports", { cookie: cookieC });
  const reportBSummary = reportB.json?.summary ?? {};
  const stagesB = reportB.json?.pipelineStages ?? [];
  check("reports load for the active organization", reportB.status === 200, `status=${reportB.status}`);
  check("reports show no fabricated pipeline/project/follow-up activity for a fresh organization",
    Number(reportBSummary.openPipelineValue) === 0 &&
      Number(reportBSummary.totalProjects) === 0 &&
      Number(reportBSummary.completedFollowUps) === 0 &&
      stagesB.every((s) => Number(s.count) === 0 && Number(s.value) === 0),
    `openPipeline=${reportBSummary.openPipelineValue} projects=${reportBSummary.totalProjects} followUps=${reportBSummary.completedFollowUps}`);

  const reportA = await appFetch("/api/reports", { cookie: cookieA });
  check("reports for organization A reflect only A's own opportunity",
    reportA.status === 200 && Number(reportA.json?.summary?.openPipelineValue) === 1000,
    `openPipeline=${reportA.json?.summary?.openPipelineValue}`);

  // 11. Reused pooled connection must not leak tenant context
  let reusedClean = true;
  for (let i = 0; i < 4; i += 1) {
    await setActive(cookieA, orgA);
    const la = await appFetch("/api/crm/accounts", { cookie: cookieA });
    const aIdsLoop = (la.json?.accounts ?? []).map((x) => x.id);
    if (!aIdsLoop.includes(acctAId) || aIdsLoop.includes(acctBId) || aIdsLoop.includes(memberAcctId)) reusedClean = false;

    await setActive(cookieB, orgB);
    const lb = await appFetch("/api/crm/accounts", { cookie: cookieB });
    const bIdsLoop = (lb.json?.accounts ?? []).map((x) => x.id);
    if (!bIdsLoop.includes(acctBId) || bIdsLoop.includes(acctAId)) reusedClean = false;
  }
  check("reused pooled connection never leaks tenant context across organizations", reusedClean);

  // 12. Administration: owner role, invitations create/list/cancel
  await setActive(cookieA, orgA);
  const adminA = await appFetch("/api/admin", { cookie: cookieA });
  const memberEmails = (adminA.json?.members ?? []).map((m) => m.email);
  check("administration loads for owner role and lists the synthetic owner",
    adminA.status === 200 && memberEmails.includes(emailA) && !memberEmails.includes(OWNER_EMAIL), `status=${adminA.status}`);

  const invite = await appFetch("/api/admin", {
    method: "POST",
    cookie: cookieA,
    body: { action: "inviteMember", email: inviteEmail, role: "member" },
  });
  const invitationId = invite.json?.invitation?.id ?? null;
  check("owner can invite a member", invite.status === 201 && Boolean(invitationId), `status=${invite.status}`);

  const adminAfterInvite = await appFetch("/api/admin", { cookie: cookieA });
  check("created invitation appears in administration",
    (adminAfterInvite.json?.invitations ?? []).some((i) => i.id === invitationId));

  const cancel = await appFetch("/api/admin", {
    method: "POST",
    cookie: cookieA,
    body: { action: "cancelInvitation", invitationId },
  });
  check("owner can cancel an invitation", cancel.status === 200, `status=${cancel.status}`);

  // 13. Session lifecycle: sign-out invalidates the session
  const signOut = await appFetch("/api/auth/sign-out", { method: "POST", cookie: cookieA });
  const afterSignOut = await appFetch("/api/crm/accounts", { cookie: cookieA });
  check("sign-out invalidates the session (subsequent API call 401)",
    signOut.status < 400 && afterSignOut.status === 401, `signOut=${signOut.status} after=${afterSignOut.status}`);

  // 14. Rate limiting — code-level configuration check (enforcement is production-only)
  try {
    const authSource = readFileSync(resolve(process.cwd(), "src/lib/auth.ts"), "utf8");
    const configured =
      /rateLimit\s*:/.test(authSource) &&
      /storage:\s*"database"/.test(authSource) &&
      /window:\s*60/.test(authSource) &&
      /max:\s*100/.test(authSource) &&
      /enabled:\s*process\.env\.NODE_ENV === "production"/.test(authSource);
    check("Better Auth rate limiting configured (database storage, 60s/100) [code-level]", configured);
  } catch (error) {
    check("Better Auth rate limiting configured [code-level]", false, error.message);
  }
}

async function cleanup() {
  if (created.users.length === 0 && created.orgs.length === 0) return;
  const idsToCleanup = created.orgs.filter(Boolean);
  // Business rows in the synthetic orgs (owner connection bypasses RLS)
  for (const table of [
    "crm_account_relationships",
    "crm_notes",
    "crm_contacts",
    "follow_ups",
    "opportunities",
    "client_projects",
    "divisions",
    "crm_accounts",
    "audit_logs",
  ]) {
    await admin.query(`delete from public.${table} where organization_id = any($1)`, [idsToCleanup]);
  }
  // Auth rows for the synthetic users/orgs
  for (const userId of created.users) {
    await admin.query("delete from auth.sessions where user_id=$1", [userId]);
    await admin.query("delete from auth.accounts where user_id=$1", [userId]);
    await admin.query("delete from auth.members where user_id=$1", [userId]);
    await admin.query("delete from auth.invitations where inviter_id=$1", [userId]);
  }
  await admin.query("delete from auth.invitations where email=$1", [inviteEmail]);
  for (const userId of created.users) {
    await admin.query("delete from auth.users where id=$1", [userId]);
  }
  await admin.query("delete from auth.organizations where id = any($1)", [idsToCleanup]);
}

let exitCode = 0;
try {
  await run();
} catch (error) {
  check("acceptance run completed without unexpected error", false, error.message);
  exitCode = 1;
} finally {
  try {
    await cleanup();
    process.stdout.write("synthetic acceptance data removed\n");
  } catch (error) {
    process.stderr.write(`CLEANUP ERROR: ${error.message}\n`);
    exitCode = 1;
  }
  admin.release();
  await pool.end();
}

const failed = results.filter((r) => !r.passed);
process.stdout.write(`ACCEPTANCE: ${results.length - failed.length}/${results.length} passed\n`);
if (failed.length) exitCode = 1;
process.exit(exitCode);
