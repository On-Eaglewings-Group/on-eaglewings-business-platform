type AuthErrorShape = {
  code?: unknown;
  status?: unknown;
};

function authErrorShape(error: unknown): AuthErrorShape {
  return error && typeof error === "object"
    ? error as AuthErrorShape
    : {};
}

export function getSafeAuthErrorMessage(
  error: unknown,
  options: { isProduction: boolean; localOrigin: string },
): string {
  const shape = authErrorShape(error);
  if (shape.code === "INVALID_ORIGIN") {
    return options.isProduction
      ? "This sign-in request came from an untrusted site. Contact your administrator."
      : `For local sign-in, open ${options.localOrigin}.`;
  }

  if (shape.code === "oeg_access_required") {
    return "This Google account does not have OEG Office access. Use an invited account or contact an administrator.";
  }
  if (shape.code === "account_not_linked" || shape.code === "account not linked") {
    return "This Google account could not be matched safely to an approved OEG Office account. Contact an administrator.";
  }
  if (shape.code === "EMAIL_NOT_VERIFIED" || shape.code === "email_not_verified") {
    return "Google did not confirm this email address. Use a verified Google account.";
  }
  if (shape.code === "state_mismatch") {
    return "The Google sign-in could not be verified. Start again from the OEG Office sign-in page.";
  }
  if (shape.code === "expired_invitation") {
    return "This invitation has expired. Ask the OEG Office administrator for a new link.";
  }
  if (shape.code === "invalid_invitation") {
    return "This invitation is invalid or has already been used. Ask the OEG Office administrator for a new link.";
  }
  if (shape.code === "email_mismatch") {
    return "Sign in with the exact Google email address named in the invitation.";
  }

  if (shape.status === 401) {
    return "This Google sign-in was not accepted. If you need access, contact your administrator.";
  }

  if (shape.status === 403) {
    return "Your account is not permitted to complete this sign-in step. Contact your administrator.";
  }

  if (typeof shape.status === "number" && shape.status >= 500) {
    return "The authentication service failed while handling this request. Check the server log for auth.request_failed or contact your administrator.";
  }

  if (error instanceof TypeError) {
    const message = error.message;
    if (/failed to fetch|fetch failed|networkerror|load failed|err_network/i.test(message)) {
      return "The sign-in service could not be reached. Confirm the application is running and retry.";
    }
    return "The sign-in request failed unexpectedly. Please retry or contact your administrator.";
  }

  return "The sign-in flow stopped unexpectedly. Check the browser network request and server log for auth.request_failed.";
}
