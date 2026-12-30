import { eq, ilike } from "drizzle-orm";
import { authTables, db } from "@/db/database";
import { createInvitationSignupAuth, getAuthBaseURL, getAuthConfigError } from "@/lib/auth";
import { OEG_OWNER } from "@/lib/auth/owner-identity";
import { InvitationAcceptanceError, validateInvitationAcceptance } from "@/lib/auth/invitation-acceptance";
import { requireSameOrigin } from "@/lib/auth/organization-access";
import { logAuthError } from "@/lib/auth/log-auth-error";
import { NO_STORE_HEADERS, parseJsonObject, readStringField } from "@/lib/api/helpers";

const allowedFields = new Set(["invitationId", "email", "name", "password", "passwordConfirmation"]);

function internalRequest(baseURL: string, path: string, body: Record<string, string>, cookie?: string) {
  const headers = new Headers({
    origin: new URL(baseURL).origin,
    "content-type": "application/json",
  });
  if (cookie) headers.set("cookie", cookie);
  return new Request(new URL(`/api/auth/${path}`, baseURL), {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
}

function readCookies(response: Response): string[] {
  if (typeof response.headers.getSetCookie !== "function") {
    throw new Error("Cookie-safe invitation acceptance requires Headers.getSetCookie().");
  }
  return response.headers.getSetCookie();
}

function cookieHeader(setCookies: string[]): string {
  const values = new Map<string, string>();
  for (const header of setCookies) {
    const pair = header.split(";", 1)[0];
    const separator = pair.indexOf("=");
    if (separator > 0) values.set(pair.slice(0, separator), pair.slice(separator + 1));
  }
  return [...values].map(([name, value]) => `${name}=${value}`).join("; ");
}

function safeFailure(error: unknown) {
  if (error instanceof InvitationAcceptanceError) {
    return Response.json({ error: error.code, message: error.message }, { status: error.status, headers: NO_STORE_HEADERS });
  }
  return Response.json({ error: "invitation_acceptance_failed", message: "The invitation could not be accepted. Try again or contact the OEG Office administrator." }, { status: 500, headers: NO_STORE_HEADERS });
}

export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
  } catch {
    return Response.json({ error: "same_origin_required" }, { status: 403, headers: NO_STORE_HEADERS });
  }

  if (!db || getAuthConfigError() || !getAuthBaseURL()) {
    return Response.json({ error: "auth_unavailable" }, { status: 503, headers: NO_STORE_HEADERS });
  }

  let invitationId: string;
  let input: { email: string; name: string; password: string; passwordConfirmation: string };
  try {
    const body = await parseJsonObject(request, allowedFields);
    invitationId = readStringField(body, "invitationId", { required: true, maxLength: 512 })!;
    input = {
      email: readStringField(body, "email", { required: true, maxLength: 320 })!,
      name: readStringField(body, "name", { required: true, maxLength: 100 })!,
      password: readPasswordField(body, "password"),
      passwordConfirmation: readPasswordField(body, "passwordConfirmation"),
    };
  } catch {
    return Response.json({ error: "invalid_input", message: "Check the invitation details and try again." }, { status: 400, headers: NO_STORE_HEADERS });
  }

  try {
    const baseURL = getAuthBaseURL()!;
    const result = await db.transaction(async (transaction) => {
      const [invitation] = await transaction
        .select({ email: authTables.invitations.email, role: authTables.invitations.role, status: authTables.invitations.status, expiresAt: authTables.invitations.expiresAt, organizationId: authTables.invitations.organizationId })
        .from(authTables.invitations)
        .where(eq(authTables.invitations.id, invitationId))
        .for("update")
        .limit(1);
      const organizationRows = invitation
        ? await transaction.select({ slug: authTables.organizations.slug }).from(authTables.organizations).where(eq(authTables.organizations.id, invitation.organizationId)).limit(1)
        : [];
      const [existingUser] = invitation
        ? await transaction.select({ id: authTables.users.id }).from(authTables.users).where(ilike(authTables.users.email, input.email.trim())).limit(1)
        : [];
      const accepted = validateInvitationAcceptance(
        invitation ? { ...invitation, organizationSlug: organizationRows[0]?.slug ?? "" } : null,
        input,
        { accountExists: Boolean(existingUser), ownerEmail: OEG_OWNER.email, organizationSlug: OEG_OWNER.organizationSlug },
      );

      const privateAuth = createInvitationSignupAuth(transaction);
      const signupResponse = await privateAuth.handler(internalRequest(baseURL, "sign-up/email", {
        name: accepted.name,
        email: accepted.email,
        password: input.password,
      }));
      if (!signupResponse.ok) {
        throw new InvitationAcceptanceError("invalid_input", "The account could not be created from this invitation.", 400);
      }
      const signupData = await signupResponse.json() as { user?: { id?: unknown }; token?: unknown };
      const userId = signupData.user?.id;
      const signupCookies = readCookies(signupResponse);
      const sessionCookie = cookieHeader(signupCookies);
      if (typeof userId !== "string" || !sessionCookie) {
        throw new Error("Better Auth did not establish the invited session.");
      }

      const acceptResponse = await privateAuth.handler(internalRequest(baseURL, "organization/accept-invitation", { invitationId }, sessionCookie));
      if (!acceptResponse.ok) {
        throw new InvitationAcceptanceError("invalid_invitation", "The invitation could not be accepted. Ask an administrator to issue a new one.", 409);
      }
      const acceptData = await acceptResponse.json() as {
        invitation?: { organizationId?: unknown; status?: unknown };
        member?: { userId?: unknown; organizationId?: unknown; role?: unknown };
      };
      if (acceptData.member?.userId !== userId || acceptData.member.organizationId !== invitation.organizationId || acceptData.member.role !== accepted.role || acceptData.invitation?.status !== "accepted") {
        throw new Error("The accepted membership did not match the stored invitation.");
      }
      return { cookies: [...signupCookies, ...readCookies(acceptResponse)], userId, organizationId: invitation.organizationId, role: accepted.role };
    });

    const response = Response.json({ userId: result.userId, organizationId: result.organizationId, role: result.role }, { status: 201, headers: NO_STORE_HEADERS });
    for (const cookie of result.cookies) response.headers.append("set-cookie", cookie);
    return response;
  } catch (error) {
    if (!(error instanceof InvitationAcceptanceError)) logAuthError("invitation.accept_failed", error);
    return safeFailure(error);
  } finally {
    if (input) {
      input.password = "";
      input.passwordConfirmation = "";
    }
  }
}

function readPasswordField(body: Record<string, unknown>, key: "password" | "passwordConfirmation") {
  const value = body[key];
  if (typeof value !== "string" || value.length === 0 || value.length > 128) {
    throw new Error("Invalid password field.");
  }
  return value;
}
