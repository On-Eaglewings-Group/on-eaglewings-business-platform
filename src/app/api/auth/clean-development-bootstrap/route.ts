import { auth } from "@/lib/auth";
import { authTables, db } from "@/db/database";
import { OEG_OWNER } from "@/lib/auth/google-owner-policy";
import { cleanOwnerOrganizationState, isCleanDevelopmentOwnerBootstrapEnabled } from "@/lib/auth/clean-development-owner";
import { requireSameOrigin } from "@/lib/auth/organization-access";

export async function POST(request: Request) {
  if (!isCleanDevelopmentOwnerBootstrapEnabled()) return new Response(null, { status: 204 });
  try { requireSameOrigin(request); } catch { return Response.json({ error: "same_origin_required" }, { status: 403 }); }
  if (!auth || !db) return Response.json({ error: "auth_unavailable" }, { status: 503 });

  const current = await auth.api.getSession({ headers: request.headers });
  if (!current || current.user.id !== OEG_OWNER.id || current.user.email.trim().toLowerCase() !== OEG_OWNER.email || !current.user.emailVerified) {
    return Response.json({ error: "owner_session_required" }, { status: 403 });
  }

  const organizationRows = await db.select().from(authTables.organizations);
  const memberRows = await db.select().from(authTables.members);
  let state: "create" | "ready";
  try { state = cleanOwnerOrganizationState(organizationRows, memberRows); }
  catch { return Response.json({ error: "organization_membership_state_mismatch" }, { status: 409 }); }
  if (state === "ready") return Response.json({ created: false, organizationId: organizationRows[0].id });

  try {
    await auth.api.createOrganization({
      headers: request.headers,
      body: { name: "OEG Office", slug: OEG_OWNER.organizationSlug },
    });
  } catch {
    // Another concurrent callback may have won the unique-slug race. Re-read
    // and accept only the exact owner membership produced through Better Auth.
  }

  const createdOrganizations = await db.select().from(authTables.organizations);
  const createdMembers = await db.select().from(authTables.members);
  try { cleanOwnerOrganizationState(createdOrganizations, createdMembers); }
  catch { return Response.json({ error: "owner_membership_not_confirmed" }, { status: 409 }); }
  return Response.json({ created: true, organizationId: createdOrganizations[0].id });
}
