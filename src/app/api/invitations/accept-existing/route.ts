import { eq } from "drizzle-orm";
import { authTables, db } from "@/db/database";
import { auth, getAuthConfigError } from "@/lib/auth";
import { OEG_OWNER } from "@/lib/auth/owner-identity";
import { requireSameOrigin } from "@/lib/auth/organization-access";
import { NO_STORE_HEADERS, parseJsonObject, readStringField } from "@/lib/api/helpers";
import { logAuthError } from "@/lib/auth/log-auth-error";

export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
  } catch {
    return Response.json({ error: "same_origin_required" }, { status: 403, headers: NO_STORE_HEADERS });
  }
  if (!auth || !db || getAuthConfigError()) {
    return Response.json({ error: "auth_unavailable" }, { status: 503, headers: NO_STORE_HEADERS });
  }

  try {
    const body = await parseJsonObject(request, new Set(["invitationId"]));
    const invitationId = readStringField(body, "invitationId", { required: true, maxLength: 512 })!;
    const session = await auth.api.getSession({ headers: request.headers });
    if (!session) return Response.json({ error: "sign_in_required" }, { status: 401, headers: NO_STORE_HEADERS });

    const [invitation] = await db.select({
      email: authTables.invitations.email,
      status: authTables.invitations.status,
      expiresAt: authTables.invitations.expiresAt,
      organizationId: authTables.invitations.organizationId,
    }).from(authTables.invitations).where(eq(authTables.invitations.id, invitationId)).limit(1);
    const organization = invitation
      ? (await db.select({ slug: authTables.organizations.slug }).from(authTables.organizations).where(eq(authTables.organizations.id, invitation.organizationId)).limit(1))[0]
      : undefined;

    if (!invitation || organization?.slug !== OEG_OWNER.organizationSlug || invitation.status !== "pending") {
      return Response.json({ error: "invalid_invitation" }, { status: 404, headers: NO_STORE_HEADERS });
    }
    if (!Number.isFinite(invitation.expiresAt.getTime()) || invitation.expiresAt.getTime() <= Date.now()) {
      return Response.json({ error: "expired_invitation" }, { status: 410, headers: NO_STORE_HEADERS });
    }
    if (session.user.email.trim().toLowerCase() !== invitation.email.trim().toLowerCase()) {
      return Response.json({ error: "email_mismatch" }, { status: 403, headers: NO_STORE_HEADERS });
    }

    const accepted = await auth.api.acceptInvitation({ body: { invitationId }, headers: request.headers });
    if (accepted.invitation.organizationId !== invitation.organizationId || accepted.member.userId !== session.user.id) {
      return Response.json({ error: "membership_mismatch" }, { status: 409, headers: NO_STORE_HEADERS });
    }
    return Response.json({ organizationId: accepted.member.organizationId, role: accepted.member.role }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    // The logger keeps only allowlisted auth error metadata, never request data.
    logAuthError("invitation.accept_existing_failed", error);
    return Response.json({ error: "invitation_acceptance_failed", message: "The invitation could not be accepted. Ask the administrator to issue a new link if it has expired." }, { status: 400, headers: NO_STORE_HEADERS });
  }
}
