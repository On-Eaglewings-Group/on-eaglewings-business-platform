const MAX_INVITATION_ID_LENGTH = 512;

function isValidInvitationId(value: string): boolean {
  return value.length > 0 &&
    value.length <= MAX_INVITATION_ID_LENGTH &&
    value.trim() === value &&
    !/[\u0000-\u001f\u007f]/.test(value);
}

export function createInvitationSignInPath(invitationId: string): string {
  if (!isValidInvitationId(invitationId)) {
    throw new TypeError("Invitation ID is invalid.");
  }

  const query = new URLSearchParams({ invitationId });
  return `/auth/signin?${query.toString()}`;
}

export function createInvitationAcceptancePath(invitationId: string): string {
  if (!isValidInvitationId(invitationId)) {
    throw new TypeError("Invitation ID is invalid.");
  }

  const query = new URLSearchParams({ invitationId });
  return `/auth/accept-invitation?${query.toString()}`;
}

export function readInvitationId(search: string): {
  present: boolean;
  invitationId: string | null;
} {
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  const values = params.getAll("invitationId");
  if (values.length === 0) return { present: false, invitationId: null };
  if (values.length !== 1 || !isValidInvitationId(values[0])) {
    return { present: true, invitationId: null };
  }
  return { present: true, invitationId: values[0] };
}
