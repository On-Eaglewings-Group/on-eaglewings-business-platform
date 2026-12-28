export const OEG_OWNER = Object.freeze({
  id: "0619b249-7072-4485-a48b-9c82010ec2f4",
  email: "oneaglewingsgroup@gmail.com",
  organizationSlug: "oeg-office",
});

export const GOOGLE_OAUTH_ENV_NAMES = [
  "GOOGLE_CLIENT_ID",
  "GOOGLE_CLIENT_SECRET",
] as const;

export function googleOAuthConfiguration(env: NodeJS.ProcessEnv = process.env) {
  const missingVariables = GOOGLE_OAUTH_ENV_NAMES.filter((name) => !env[name]?.trim());

  return {
    configured: missingVariables.length === 0,
    missingVariables,
  };
}

export function isAuthorizedGoogleOwnerProfile(profile: {
  email?: unknown;
  email_verified?: unknown;
}): boolean {
  return typeof profile.email === "string" &&
    profile.email.trim().toLowerCase() === OEG_OWNER.email &&
    profile.email_verified === true;
}

export function isAuthorizedOwnerGoogleAccount(account: {
  userId?: unknown;
  providerId?: unknown;
}): boolean {
  return account.userId === OEG_OWNER.id && account.providerId === "google";
}

export function isAuthorizedOwnerSession(session: { userId?: unknown }): boolean {
  return session.userId === OEG_OWNER.id;
}
