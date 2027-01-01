export type GoogleIdentityAction = "create-user" | "link-account" | "sign-in";

export type GoogleIdentityAdmission = {
  ownerId: string;
  ownerEmail: string;
  userId: string;
  userEmail: string;
  profileEmail: string;
  profileEmailVerified: boolean;
  action: GoogleIdentityAction;
  existingUserMatches: boolean;
  memberRole: string | null;
  pendingInvitation: {
    email: string;
    role: string | null;
    status: string;
    expiresAt: Date | string;
    organizationSlug: string;
  } | null;
};

const allowedRoles = new Set(["owner", "admin", "member"]);

export function hasGoogleOAuthCredentials(env: Record<string, string | undefined>): boolean {
  return Boolean(env.GOOGLE_CLIENT_ID?.trim() && env.GOOGLE_CLIENT_SECRET?.trim());
}

/**
 * Server-side Google identity admission. New user creation is permitted only
 * for a verified, exact-email OEG invitation. Returning users must still map
 * to their stored user row and either hold OEG membership or have a live
 * administrator-created invitation. The fixed owner must retain both ID and
 * email and an owner membership.
 */
export function isApprovedGoogleIdentity(input: GoogleIdentityAdmission, now = new Date()): boolean {
  const userEmail = input.userEmail.trim().toLowerCase();
  const profileEmail = input.profileEmail.trim().toLowerCase();
  const ownerEmail = input.ownerEmail.trim().toLowerCase();
  const isOwnerIdentity = userEmail === ownerEmail || input.userId === input.ownerId;

  if (!input.profileEmailVerified || !userEmail || userEmail !== profileEmail) return false;

  if (isOwnerIdentity) {
    return input.action !== "create-user" &&
      input.userId === input.ownerId &&
      userEmail === ownerEmail &&
      input.existingUserMatches &&
      input.memberRole === "owner";
  }

  const invitationExpiry = input.pendingInvitation?.expiresAt instanceof Date
    ? input.pendingInvitation.expiresAt
    : new Date(input.pendingInvitation?.expiresAt ?? Number.NaN);
  const invitation = input.pendingInvitation;
  const hasValidInvitation = Boolean(invitation) &&
    invitation!.email.trim().toLowerCase() === profileEmail &&
    invitation!.organizationSlug === "oeg-office" &&
    invitation!.status === "pending" &&
    Number.isFinite(invitationExpiry.getTime()) &&
    invitationExpiry.getTime() > now.getTime() &&
    allowedRoles.has(invitation!.role ?? "");
  if (input.action === "create-user") return hasValidInvitation && !input.existingUserMatches;
  if (!input.existingUserMatches) return false;

  return input.memberRole !== null && allowedRoles.has(input.memberRole) || hasValidInvitation;
}
