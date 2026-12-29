import "server-only";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { nextCookies } from "better-auth/next-js";
import { organization } from "better-auth/plugins";
import { authTables, db } from "../db/database";
import { logAuthError } from "@/lib/auth/log-auth-error";
import { randomUUID } from "node:crypto";
import { OEG_OWNER } from "@/lib/auth/google-owner-policy";
import { isCleanDevelopmentOwnerBootstrapEnabled, isExactCleanOwnerCreation } from "@/lib/auth/clean-development-owner";
import {
  googleOAuthConfiguration,
  isAuthorizedGoogleOwnerProfile,
  isAuthorizedOwnerGoogleAccount,
  isAuthorizedOwnerSession,
} from "@/lib/auth/google-owner-policy";

const MIN_SECRET_LENGTH = 32;
const LOCAL_AUTH_ORIGIN = "http://localhost:3000";

function getAuthBaseURL(): string | null {
  if (process.env.NODE_ENV !== "production") {
    return LOCAL_AUTH_ORIGIN;
  }

  const configuredURL = process.env.BETTER_AUTH_URL?.trim();
  if (!configuredURL) {
    return null;
  }

  try {
    const url = new URL(configuredURL);
    if (url.protocol !== "https:" || url.username || url.password) {
      return null;
    }
    return configuredURL;
  } catch {
    return null;
  }
}

function hasUnexpectedTrustedOrigins(expectedOrigin: string): boolean {
  const configuredOrigins = process.env.BETTER_AUTH_TRUSTED_ORIGINS
    ?.split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);

  return Boolean(
    configuredOrigins?.some((origin) => {
      try {
        return new URL(origin).origin !== origin || origin !== expectedOrigin;
      } catch {
        return true;
      }
    }),
  );
}

export function getAuthConfigError(): string | null {
  if (!db) {
    return "Database connection is not configured. Authentication requires a PostgreSQL database connection.";
  }

  const secret = process.env.BETTER_AUTH_SECRET?.trim();
  if (!secret) {
    return "BETTER_AUTH_SECRET is not configured.";
  }
  if (secret.length < MIN_SECRET_LENGTH) {
    return `BETTER_AUTH_SECRET must be at least ${MIN_SECRET_LENGTH} characters.`;
  }

  const baseURL = getAuthBaseURL();
  if (!baseURL) {
    return "BETTER_AUTH_URL must be a valid HTTPS URL in production.";
  }

  const expectedOrigin = new URL(baseURL).origin;
  const browserBaseURL = process.env.NEXT_PUBLIC_BASE_URL?.trim();
  if (browserBaseURL) {
    try {
      if (new URL(browserBaseURL).origin !== expectedOrigin) {
        return "NEXT_PUBLIC_BASE_URL must use the Better Auth site origin.";
      }
    } catch {
      return "NEXT_PUBLIC_BASE_URL must be a valid URL.";
    }
  }

  if (hasUnexpectedTrustedOrigins(expectedOrigin)) {
    return "BETTER_AUTH_TRUSTED_ORIGINS contains an origin outside the configured site origin.";
  }

  return null;
}

export const authConfigStatus = {
  hasDatabaseConnection: Boolean(db),
  hasAuthSecret: Boolean(process.env.BETTER_AUTH_SECRET?.trim()),
  hasStrongAuthSecret:
    (process.env.BETTER_AUTH_SECRET?.trim().length ?? 0) >= MIN_SECRET_LENGTH,
  hasAuthUrl: Boolean(getAuthBaseURL()),
  googleOAuth: googleOAuthConfiguration(),
};

function createAuth(database: NonNullable<typeof db>) {
  const baseURL = getAuthBaseURL();
  const googleOAuth = googleOAuthConfiguration();
  const googleClientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const googleClientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  const cleanOwnerBootstrapEnabled = isCleanDevelopmentOwnerBootstrapEnabled();

  return betterAuth({
    appName: "OEG Office",
    database: drizzleAdapter(database, {
      provider: "pg",
      schema: authTables,
      usePlural: true,
      schemaName: "auth",
    }),
    secret: process.env.BETTER_AUTH_SECRET,
    baseURL: baseURL ?? undefined,
    trustedOrigins: baseURL ? [new URL(baseURL).origin] : [],
    emailAndPassword: {
      enabled: false,
      disableSignUp: true,
    },
    ...(googleOAuth.configured
      ? {
          socialProviders: {
            google: {
              clientId: googleClientId!,
              clientSecret: googleClientSecret!,
              prompt: "select_account" as const,
              // New-account creation is enabled only for the exact verified OEG
              // owner, on the pinned local clean-development database, behind
              // an explicit one-time operator flag. The database hook below
              // rejects every other identity and closes once the org exists.
              disableSignUp: !cleanOwnerBootstrapEnabled,
              mapProfileToUser(profile: { email?: unknown; email_verified?: unknown; name?: unknown }) {
                const ownerEmailMatches =
                  typeof profile.email === "string" &&
                  profile.email.trim().toLowerCase() === OEG_OWNER.email;
                const emailVerifiedIsTrue = profile.email_verified === true;
                const profileAuthorized = isAuthorizedGoogleOwnerProfile(profile);

                // Safe, temporary diagnostics: never log raw profile fields or credentials.
                console.info("[OEG_GOOGLE_PROFILE_CHECK]", {
                  emailPresent: typeof profile.email === "string" && profile.email.trim().length > 0,
                  ownerEmailMatches,
                  emailVerifiedIsTrue,
                  emailVerifiedType: typeof profile.email_verified,
                  profileAuthorized,
                  bootstrapFlagEnabled: process.env.OEG_CLEAN_DEVELOPMENT_OWNER_BOOTSTRAP === "enabled",
                  cleanDevelopmentDatabaseUrlPresent: Boolean(process.env.OEG_CLEAN_DEVELOPMENT_APP_DATABASE_URL?.trim()),
                  cleanOwnerBootstrapEnabled,
                  vercelEnvironment: process.env.VERCEL_ENV ?? "not-vercel",
                });

                if (!profileAuthorized) {
                  console.warn("[OEG_GOOGLE_PROFILE_REJECTED]", {
                    emailPresent: typeof profile.email === "string" && profile.email.trim().length > 0,
                    ownerEmailMatches,
                    emailVerifiedIsTrue,
                    emailVerifiedType: typeof profile.email_verified,
                  });
                  throw new Error("Google identity is not authorized for OEG Office.");
                }
                const profileName = typeof profile.name === "string" ? profile.name.trim() : "";
                return {
                  name: profileName || "OEG Administrator",
                  email: String(profile.email).trim().toLowerCase(),
                  emailVerified: true,
                };
              },
            },
          },
        }
      : {}),
    account: {
      // Keep the short-lived OAuth state and PKCE verifier in Better Auth's
      // encrypted, host-only cookie for the local single-origin flow. The
      // callback still validates the returned state against that cookie, but
      // no longer depends on a transient auth.verifications row surviving
      // across the Google redirect.
      storeStateStrategy: "cookie",
      accountLinking: {
        enabled: true,
        disableImplicitLinking: false,
        // Only a verified Google profile with the fixed owner email can
        // reach this linking path; the profile mapper rejects all others.
        requireLocalEmailVerified: false,
        allowDifferentEmails: false,
        allowUnlinkingAll: false,
        updateUserInfoOnLink: false,
      },
    },
    databaseHooks: {
      user: {
        create: {
          before: async (user) => {
            const ownerCreationAllowed = isExactCleanOwnerCreation(user, cleanOwnerBootstrapEnabled);
            if (!ownerCreationAllowed) {
              // Safe diagnostics only: never emit the email, ID, OAuth profile, or credentials.
              console.warn("[OEG_AUTH_OWNER_BOOTSTRAP_REJECTED]", {
                bootstrapEnabled: cleanOwnerBootstrapEnabled,
                ownerIdMatches: user.id === OEG_OWNER.id,
                ownerEmailMatches: typeof user.email === "string" && user.email.trim().toLowerCase() === OEG_OWNER.email,
                emailVerified: user.emailVerified === true,
              });
              return false;
            }

            try {
              const [existingUsers, existingOrganizations, existingMemberships] = await Promise.all([
                database.select({ id: authTables.users.id }).from(authTables.users).limit(1),
                database.select({ id: authTables.organizations.id }).from(authTables.organizations).limit(1),
                database.select({ id: authTables.members.id }).from(authTables.members).limit(1),
              ]);
              if (existingUsers.length || existingOrganizations.length || existingMemberships.length) {
                console.warn("[OEG_AUTH_OWNER_BOOTSTRAP_NOT_EMPTY]", {
                  usersPresent: existingUsers.length > 0,
                  organizationsPresent: existingOrganizations.length > 0,
                  membershipsPresent: existingMemberships.length > 0,
                });
                return false;
              }
              return { data: user };
            } catch (error) {
              logAuthError("auth.owner_bootstrap_check_failed", error);
              throw error;
            }
          },
        },
      },
      account: {
        create: {
          before: async (account) => isAuthorizedOwnerGoogleAccount(account),
        },
      },
      session: {
        create: {
          before: async (session) => isAuthorizedOwnerSession(session),
        },
      },
    },
    onAPIError: {
      onError(error) {
        // Better Auth can surface database-backed account-creation failures as
        // client-status API errors. Log sanitized diagnostics for every auth
        // API error so the underlying SQLSTATE/auth code is not silently lost.
        // logAuthError intentionally strips messages, credentials and tokens.
        logAuthError("auth.request_failed", error);
      },
    },
    rateLimit: {
      enabled: process.env.NODE_ENV === "production",
      storage: "database",
      window: 60,
      max: 100,
    },
    plugins: [
      organization(),
      nextCookies(),
    ],
    advanced: {
      database: {
        // Better Auth 1.7 reads custom ID generation from advanced.database.
        // Keep the fixed owner ID aligned with the clean-development bootstrap guard.
        generateId: ({ model }: { model: string }) => model === "user" ? OEG_OWNER.id : randomUUID(),
      },
      cookiePrefix: "oeg",
      useSecureCookies:
        process.env.NODE_ENV === "production" ||
        baseURL?.startsWith("https://") === true,
      defaultCookieAttributes: {
        sameSite: "lax",
        path: "/",
      },
      trustedProxyHeaders: false,
    },
  });
}

export type AuthInstance = ReturnType<typeof createAuth>;

// Only initialize Better Auth when a database pool exists; route handlers
// check getAuthConfigError() before servicing requests.
export const auth: AuthInstance | null = db ? createAuth(db) : null;
