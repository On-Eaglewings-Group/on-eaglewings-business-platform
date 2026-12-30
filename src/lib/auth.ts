import "server-only";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { nextCookies } from "better-auth/next-js";
import { organization } from "better-auth/plugins";
import { authTables, db, type TenantDatabase } from "../db/database";
import { logAuthError } from "@/lib/auth/log-auth-error";
import { randomUUID } from "node:crypto";

const MIN_SECRET_LENGTH = 32;
const LOCAL_AUTH_ORIGIN = "http://localhost:3000";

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

  return null;
}

export const authConfigStatus = {
  hasDatabaseConnection: Boolean(db),
  hasAuthSecret: Boolean(process.env.BETTER_AUTH_SECRET?.trim()),
  hasStrongAuthSecret:
    (process.env.BETTER_AUTH_SECRET?.trim().length ?? 0) >= MIN_SECRET_LENGTH,
  hasAuthUrl: Boolean(getAuthBaseURL()),
  emailAndPasswordEnabled: true,
  publicRegistrationEnabled: false,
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
      enabled: true,
      disableSignUp: true,
      minPasswordLength: 8,
      maxPasswordLength: 128,
      revokeSessionsOnPasswordReset: true,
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

/**
 * A private Better Auth instance used only after the invitation route has
 * locked and validated a pending invitation. The public auth instance above
 * keeps signup disabled; this handler is never mounted as an HTTP route.
 */
export function createInvitationSignupAuth(database: NonNullable<typeof db> | TenantDatabase) {
  const baseURL = getAuthBaseURL();
  if (!baseURL || !process.env.BETTER_AUTH_SECRET?.trim()) {
    throw new Error("Authentication is not configured.");
  }

  return betterAuth({
    appName: "OEG Office",
    database: drizzleAdapter(database, {
      provider: "pg",
      schema: authTables,
      usePlural: true,
      schemaName: "auth",
      transaction: false,
    }),
    secret: process.env.BETTER_AUTH_SECRET,
    baseURL,
    trustedOrigins: [new URL(baseURL).origin],
    emailAndPassword: {
      enabled: true,
      disableSignUp: false,
      minPasswordLength: 8,
      maxPasswordLength: 128,
    },
    plugins: [
      organization({
        invitationExpiresIn: 60 * 60 * 24 * 2,
        // A private, administrator-created invitation is the out-of-band
        // approval. Better Auth still checks the stored email, expiry, and
        // single-use status. This instance is never mounted as a public route.
        requireEmailVerificationOnInvitation: false,
      }),
      nextCookies(),
    ],
    advanced: {
      database: { generateId: () => randomUUID() },
      cookiePrefix: "oeg",
      useSecureCookies: baseURL.startsWith("https://"),
      defaultCookieAttributes: { sameSite: "lax", path: "/" },
      trustedProxyHeaders: false,
    },
  });
}

export type AuthInstance = ReturnType<typeof createAuth>;

// Only initialize Better Auth when a database pool exists; route handlers
// check getAuthConfigError() before servicing requests.
export const auth: AuthInstance | null = db ? createAuth(db) : null;
