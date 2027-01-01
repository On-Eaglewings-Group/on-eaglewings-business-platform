import "server-only";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { nextCookies } from "better-auth/next-js";
import { organization } from "better-auth/plugins";
import { and, eq, gt, sql } from "drizzle-orm";
import { authTables, db, type TenantDatabase } from "../db/database";
import { logAuthError } from "@/lib/auth/log-auth-error";
import { OEG_OWNER } from "@/lib/auth/owner-identity";
import { hasGoogleOAuthCredentials, isApprovedGoogleIdentity } from "@/lib/auth/google-owner-policy";
import { randomUUID } from "node:crypto";

const MIN_SECRET_LENGTH = 32;
const LOCAL_AUTH_ORIGIN = "http://localhost:3000";
const googleClientId = process.env.GOOGLE_CLIENT_ID?.trim();
const googleClientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
const googleOAuthConfigured = hasGoogleOAuthCredentials(process.env);

async function validateGoogleIdentity(
  database: NonNullable<typeof db> | TenantDatabase,
  data: {
    user: Partial<{ id: string; email: string }>;
    source: {
      action: "create-user" | "link-account" | "sign-in";
      method: string;
      oauth?: { providerId: string; profile?: Record<string, unknown> };
    };
  },
) {
  const profile = data.source.oauth?.profile;
  const profileEmail = typeof profile?.email === "string" ? profile.email.trim().toLowerCase() : "";
  const localEmail = typeof data.user.email === "string" ? data.user.email.trim().toLowerCase() : "";
  const userId = typeof data.user.id === "string" ? data.user.id : "";

  if (
    data.source.method !== "oauth" || data.source.oauth?.providerId !== "google" ||
    profile?.email_verified !== true || !profileEmail || profileEmail !== localEmail || !userId
  ) {
    return false;
  }

  const [office] = await database
    .select({ id: authTables.organizations.id })
    .from(authTables.organizations)
    .where(eq(authTables.organizations.slug, OEG_OWNER.organizationSlug))
    .limit(2);
  if (!office) return false;

  const existingUsers = await database
    .select({ id: authTables.users.id, email: authTables.users.email })
    .from(authTables.users)
    .where(sql`lower(${authTables.users.email}) = ${profileEmail}`)
    .limit(2);
  const existingUser = existingUsers.length === 1 ? existingUsers[0] : undefined;
  const existingUserMatches = existingUser?.id === userId && existingUser.email.trim().toLowerCase() === profileEmail;

  const [membership] = existingUserMatches
    ? await database
      .select({ role: authTables.members.role })
      .from(authTables.members)
      .where(and(
        eq(authTables.members.userId, userId),
        eq(authTables.members.organizationId, office.id),
      ))
      .limit(1)
    : [];
  const [invitation] = await database
    .select({
      email: authTables.invitations.email,
      role: authTables.invitations.role,
      status: authTables.invitations.status,
      expiresAt: authTables.invitations.expiresAt,
      organizationSlug: authTables.organizations.slug,
    })
    .from(authTables.invitations)
    .innerJoin(authTables.organizations, eq(authTables.organizations.id, authTables.invitations.organizationId))
    .where(and(
      sql`lower(${authTables.invitations.email}) = ${profileEmail}`,
      eq(authTables.invitations.organizationId, office.id),
      eq(authTables.invitations.status, "pending"),
      gt(authTables.invitations.expiresAt, new Date()),
    ))
    .limit(1);

  return isApprovedGoogleIdentity({
    ownerId: OEG_OWNER.id,
    ownerEmail: OEG_OWNER.email,
    userId,
    userEmail: localEmail,
    profileEmail,
    profileEmailVerified: profile.email_verified === true,
    action: data.source.action,
    existingUserMatches,
    memberRole: membership?.role ?? null,
    pendingInvitation: invitation ?? null,
  });
}

export function getAuthBaseURL(): string | null {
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

  if (!googleOAuthConfigured) {
    return "GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are required for Google sign-in.";
  }

  return null;
}

export const authConfigStatus = {
  hasDatabaseConnection: Boolean(db),
  hasAuthSecret: Boolean(process.env.BETTER_AUTH_SECRET?.trim()),
  hasStrongAuthSecret:
    (process.env.BETTER_AUTH_SECRET?.trim().length ?? 0) >= MIN_SECRET_LENGTH,
  hasAuthUrl: Boolean(getAuthBaseURL()),
  emailAndPasswordEnabled: false,
  publicRegistrationEnabled: false,
  googleSignInEnabled: googleOAuthConfigured,
};

function createAuth(database: NonNullable<typeof db>) {
  const baseURL = getAuthBaseURL();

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
    socialProviders: googleOAuthConfigured
      ? {
        google: {
          clientId: googleClientId!,
          clientSecret: googleClientSecret!,
          disableSignUp: false,
          requireEmailVerification: true,
        },
      }
      : undefined,
    account: {
      encryptOAuthTokens: true,
      accountLinking: {
        enabled: true,
        trustedProviders: ["google"],
        allowDifferentEmails: false,
        allowUnlinkingAll: false,
        updateUserInfoOnLink: false,
        // This is safe only because validateUserInfo below requires Google's
        // verified exact email plus the preserved owner membership or a live
        // administrator-created invitation before Better Auth can link.
        requireLocalEmailVerified: false,
      },
    },
    user: {
      validateUserInfo: async (data) => {
        const allowed = await validateGoogleIdentity(database, {
          user: data.user,
          source: data.source,
        });
        return allowed
          ? undefined
          : {
            error: "oeg_access_required",
            errorDescription: "Use the Google account already approved for OEG Office or named in a current invitation.",
          };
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
      organization({ invitationExpiresIn: 60 * 60 * 24 * 2 }),
      nextCookies(),
    ],
    advanced: {
      database: {
        generateId: () => randomUUID(),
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
