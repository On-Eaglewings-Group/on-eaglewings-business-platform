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

  if (shape.status === 401) {
    return "Email or password was not accepted. If you need access, contact your administrator.";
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
