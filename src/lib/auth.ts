import "server-only";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { nextCookies } from "better-auth/next-js";
import { organization } from "better-auth/plugins";
import { authTables, db } from "../db/database";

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
