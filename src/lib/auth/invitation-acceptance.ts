export type InvitationAcceptanceRecord = {
  email: string;
  role: string | null;
  status: string;
  expiresAt: Date | string;
  organizationSlug: string;
};

export type InvitationAcceptanceInput = {
  email: string;
  name: string;
  password: string;
  passwordConfirmation: string;
};

export class InvitationAcceptanceError extends Error {
  readonly code:
    | "invalid_invitation"
    | "expired_invitation"
    | "email_mismatch"
    | "account_exists"
    | "owner_setup_required"
    | "invalid_input";
  readonly status: number;

  constructor(
    code:
      | "invalid_invitation"
      | "expired_invitation"
      | "email_mismatch"
      | "account_exists"
      | "owner_setup_required"
      | "invalid_input",
    message: string,
    status: number,
  ) {
    super(message);
    this.name = "InvitationAcceptanceError";
    this.code = code;
    this.status = status;
  }
}

export function validateInvitationAcceptance(
  invitation: InvitationAcceptanceRecord | null,
  input: InvitationAcceptanceInput,
  options: { now?: Date; accountExists?: boolean; ownerEmail: string; organizationSlug: string },
): { email: string; name: string; role: string } {
  if (!invitation || invitation.status !== "pending") {
    throw new InvitationAcceptanceError("invalid_invitation", "This invitation is no longer available.", 404);
  }

  const expiry = invitation.expiresAt instanceof Date
    ? invitation.expiresAt
    : new Date(invitation.expiresAt);
  if (!Number.isFinite(expiry.getTime()) || expiry.getTime() <= (options.now ?? new Date()).getTime()) {
    throw new InvitationAcceptanceError("expired_invitation", "This invitation has expired. Ask an administrator for a new one.", 410);
  }

  const email = input.email.trim().toLowerCase();
  const invitedEmail = invitation.email.trim().toLowerCase();
  if (!email || email !== invitedEmail) {
    throw new InvitationAcceptanceError("email_mismatch", "Use the exact email address named in the invitation.", 403);
  }
  if (email === options.ownerEmail.toLowerCase()) {
    throw new InvitationAcceptanceError("owner_setup_required", "The OEG owner account must use the private owner setup procedure.", 403);
  }
  if (options.accountExists) {
    throw new InvitationAcceptanceError("account_exists", "This email already has an account. Sign in with the invitation link to accept it.", 409);
  }
  if (invitation.organizationSlug !== options.organizationSlug) {
    throw new InvitationAcceptanceError("invalid_invitation", "This invitation is not for OEG Office.", 404);
  }
  if (!invitation.role || !["owner", "admin", "member"].includes(invitation.role)) {
    throw new InvitationAcceptanceError("invalid_invitation", "The invitation has an unsupported access role.", 409);
  }

  const name = input.name.trim();
  if (name.length < 2 || name.length > 100 || /[\u0000-\u001f\u007f]/.test(name)) {
    throw new InvitationAcceptanceError("invalid_input", "Enter a name between 2 and 100 characters.", 400);
  }
  if (input.password.length < 8 || input.password.length > 128) {
    throw new InvitationAcceptanceError("invalid_input", "Use a password of 8 to 128 characters.", 400);
  }
  if (input.password !== input.passwordConfirmation) {
    throw new InvitationAcceptanceError("invalid_input", "The passwords did not match.", 400);
  }

  return { email, name, role: invitation.role };
}
