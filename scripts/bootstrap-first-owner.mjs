import { existsSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { Pool } from "pg";
import { config as loadDotEnv } from "dotenv";
import { and, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { organization } from "better-auth/plugins";
import { authTables } from "../src/db/auth-schema.ts";
import { OEG_OWNER } from "../src/lib/auth/google-owner-policy.ts";

const STAGING_HOSTNAMES = new Set([
  "ep-solitary-dew-bhcvubip.c-10.eu-central-1.aws.neon.tech",
]);
const STAGING_DATABASE = "neondb";
const INTERNAL_AUTH_ORIGIN = "https://oeg-office-bootstrap.invalid";
const SESSION_COOKIE_NAME = "__Secure-oeg-bootstrap.session_token";
const BOOTSTRAP_LOCK = sql`SELECT pg_advisory_xact_lock(74120311, 1)`;
const OWNER_EMAIL = OEG_OWNER.email;
const ORGANIZATION_NAME = "OEG Office";
const ORGANIZATION_SLUG = "oeg-office";
const PASSWORD_MIN_LENGTH = 8;
const PASSWORD_MAX_LENGTH = 128;

export class BootstrapAbort extends Error {
  constructor(message) {
    super(message);
    this.name = "BootstrapAbort";
  }
}

export function generateBootstrapId({ model }) {
  return model === "user" ? OEG_OWNER.id : randomUUID();
}

export function assertInvocation(args, nodeEnv) {
  const expectedFlags = ["--confirm-staging-bootstrap", "--environment=staging"];
  if (
    nodeEnv === "production" ||
    args.length !== expectedFlags.length ||
    !expectedFlags.every((flag) => args.includes(flag))
  ) {
    throw new BootstrapAbort(
      "Refusing to run. Use the staging environment and both required confirmation flags from a local non-production shell."
    );
  }
}

export function validateStagingDatabaseUrl(connectionString) {
  let url;
  try {
    url = new URL(connectionString);
  } catch {
    throw new BootstrapAbort("The staging database target is invalid.");
  }

  const sslModes = url.searchParams.getAll("sslmode");
  const channelBindingModes = url.searchParams.getAll("channel_binding");
  const allowedQueryKeys = new Set(["sslmode", "channel_binding"]);
  const hasUnexpectedQueryKey = [...url.searchParams.keys()].some(
    (key) => !allowedQueryKeys.has(key),
  );

  if (
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    !STAGING_HOSTNAMES.has(url.hostname) ||
    url.pathname !== `/${STAGING_DATABASE}` ||
    !url.username ||
    ["oeg_app", "oeg_office_app"].includes(decodeURIComponent(url.username).toLowerCase()) ||
    !url.password ||
    url.hash ||
    (url.port && url.port !== "5432") ||
    sslModes.length !== 1 ||
    sslModes[0].toLowerCase() !== "require" ||
    channelBindingModes.length > 1 ||
    (channelBindingModes.length === 1 &&
      channelBindingModes[0].toLowerCase() !== "require") ||
    hasUnexpectedQueryKey
  ) {
    throw new BootstrapAbort(
      "Refusing to run: the configured endpoint, database, or SSL options are outside the staging allowlist."
    );
  }

  return url;
}

export function assertNoExistingRecords({ hasUsers, hasOrganizations }) {
  if (hasUsers) {
    throw new BootstrapAbort(
      "Refusing to run: an existing user was found. Use a separately reviewed recovery procedure."
    );
  }
  if (hasOrganizations) {
    throw new BootstrapAbort(
      "Refusing to run: an existing organization was found. Use a separately reviewed recovery procedure."
    );
  }
}

export async function withBootstrapAdvisoryLock(database, callback) {
  return database.transaction(async (transaction) => {
    await transaction.execute(BOOTSTRAP_LOCK);
    return callback(transaction);
  });
}

export function validatePassword(password, confirmation) {
  const length = password.length;
  if (length < PASSWORD_MIN_LENGTH || length > PASSWORD_MAX_LENGTH) {
    throw new BootstrapAbort(
      `Use a password of ${PASSWORD_MIN_LENGTH}-${PASSWORD_MAX_LENGTH} characters.`
    );
  }
  if (password !== confirmation) {
    throw new BootstrapAbort("The passwords did not match.");
  }
  return password;
}

export function createHiddenTerminalPrompt({
  input = process.stdin,
  output = process.stdout,
} = {}) {
  if (!input.isTTY || typeof input.setRawMode !== "function" || !output.isTTY) {
    throw new BootstrapAbort(
      "A local interactive terminal with hidden password input is required."
    );
  }

  let closed = false;
  let currentReject;

  return {
    ask(prompt) {
      if (closed) {
        return Promise.reject(
          new BootstrapAbort("Password entry was interrupted."),
        );
      }

      return new Promise((resolvePrompt, rejectPrompt) => {
        const chars = [];
        let finished = false;
        const wasPaused = input.isPaused?.() ?? false;
        const wasRaw = input.isRaw ?? false;
        const cleanup = () => {
          if (finished) return;
          finished = true;
          input.removeListener("data", onData);
          input.removeListener("end", onEnd);
          input.removeListener("close", onEnd);
          try {
            input.setRawMode(wasRaw);
          } catch {
            // Best effort restoration; the original terminal error is reported safely.
          }
          if (wasPaused) input.pause();
          currentReject = undefined;
        };
        const fail = (message) => {
          cleanup();
          chars.fill("");
          rejectPrompt(new BootstrapAbort(message));
        };
        currentReject = fail;
        const onData = (chunk) => {
          for (const char of Buffer.isBuffer(chunk) ? chunk.toString("utf8") : String(chunk)) {
            if (char === "\u0003") return fail("Password entry was cancelled.");
            if (char === "\u0004") return fail("Password entry was interrupted.");
            if (char === "\r" || char === "\n") {
              cleanup();
              resolvePrompt(chars.join(""));
              return;
            }
            if (char === "\u007f" || char === "\b") {
              chars.pop();
              continue;
            }
            if (char >= " ") chars.push(char);
          }
        };
        try {
          input.setRawMode(true);
          input.on("data", onData);
          input.once("end", onEnd);
          input.once("close", onEnd);
          input.resume();
          output.write(prompt);
        } catch {
          fail("Hidden password input could not be enabled.");
        }
        function onEnd() {
          fail("Password entry was interrupted.");
        }
      });
    },
    close() {
      if (closed) return;
      closed = true;
      currentReject?.("Password entry was interrupted.");
    },
  };
}

export async function collectInitialOwnerPassword(ask) {
  const password = await ask("Initial owner password: ");
  const confirmation = await ask("Confirm password: ");
  return validatePassword(password, confirmation);
}

function makeBootstrapAuth(transaction, secret) {
  return betterAuth({
    appName: "OEG Office initial owner bootstrap",
    database: drizzleAdapter(transaction, {
      provider: "pg",
      schema: authTables,
      usePlural: true,
      schemaName: "auth",
      transaction: false,
    }),
    secret,
    baseURL: INTERNAL_AUTH_ORIGIN,
    trustedOrigins: [INTERNAL_AUTH_ORIGIN],
    emailAndPassword: {
      enabled: true,
      disableSignUp: false,
      autoSignIn: true,
      minPasswordLength: PASSWORD_MIN_LENGTH,
      maxPasswordLength: PASSWORD_MAX_LENGTH,
    },
    plugins: [organization({ creatorRole: "owner" })],
    advanced: {
      cookiePrefix: "oeg-bootstrap",
      useSecureCookies: true,
      trustedProxyHeaders: false,
      generateId: generateBootstrapId,
    },
  });
}

function getCookieHeader(response, previousCookieHeader = "") {
  if (typeof response.headers.getSetCookie !== "function") {
    throw new BootstrapAbort(
      "This Node.js runtime cannot safely process Better Auth session cookies."
    );
  }

  const cookiePairs = new Map(
    previousCookieHeader
      .split(";")
      .map((pair) => pair.trim())
      .filter(Boolean)
      .map((pair) => {
        const separator = pair.indexOf("=");
        return [pair.slice(0, separator), pair.slice(separator + 1)];
      }),
  );

  for (const setCookie of response.headers.getSetCookie()) {
    const pair = setCookie.split(";", 1)[0];
    const separator = pair.indexOf("=");
    if (separator <= 0) continue;

    const name = pair.slice(0, separator);
    const value = pair.slice(separator + 1);
    if (!value || /(?:^|;)\s*Max-Age=0(?:;|$)/i.test(setCookie)) {
      cookiePairs.delete(name);
    } else {
      cookiePairs.set(name, value);
    }
  }

  return [...cookiePairs]
    .map(([name, value]) => `${name}=${value}`)
    .join("; ");
}

function makeAuthRequest(path, { method = "GET", body, cookie } = {}) {
  const headers = new Headers({ origin: INTERNAL_AUTH_ORIGIN });
  if (body !== undefined) headers.set("content-type", "application/json");
  if (cookie) headers.set("cookie", cookie);

  return new Request(`${INTERNAL_AUTH_ORIGIN}/api/auth/${path}`, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

async function requireSuccessfulResponse(response, operation) {
  if (!response.ok) {
    throw new BootstrapAbort(
      `${operation} failed. The enclosing transaction will be rolled back.`
    );
  }
  try {
    return await response.json();
  } catch {
    throw new BootstrapAbort(
      `${operation} returned an invalid response. The enclosing transaction will be rolled back.`
    );
  }
}

async function verifyWithinTransaction(
  transaction,
  { userId, organizationId },
) {
  const [user] = await transaction
    .select({ id: authTables.users.id, email: authTables.users.email })
    .from(authTables.users)
    .where(eq(authTables.users.id, userId))
    .limit(1);
  const [organizationRow] = await transaction
    .select({
      id: authTables.organizations.id,
      slug: authTables.organizations.slug,
    })
    .from(authTables.organizations)
    .where(eq(authTables.organizations.id, organizationId))
    .limit(1);
  const [membership] = await transaction
    .select({
      userId: authTables.members.userId,
      organizationId: authTables.members.organizationId,
      role: authTables.members.role,
    })
    .from(authTables.members)
    .where(
      and(
        eq(authTables.members.userId, userId),
        eq(authTables.members.organizationId, organizationId),
      ),
    )
    .limit(1);
  const [activeSession] = await transaction
    .select({ id: authTables.sessions.id })
    .from(authTables.sessions)
    .where(
      and(
        eq(authTables.sessions.userId, userId),
        eq(authTables.sessions.activeOrganizationId, organizationId),
      ),
    )
    .limit(1);

  if (
    user?.id !== OEG_OWNER.id ||
    user?.email !== OWNER_EMAIL ||
    organizationRow?.slug !== ORGANIZATION_SLUG ||
    membership?.role !== "owner" ||
    !activeSession
  ) {
    throw new BootstrapAbort(
      "Owner membership or active organization verification failed. The enclosing transaction will be rolled back."
    );
  }
}

async function verifyCommittedState(database, { userId, organizationId }) {
  const [user] = await database
    .select({ id: authTables.users.id, email: authTables.users.email })
    .from(authTables.users)
    .where(eq(authTables.users.id, userId))
    .limit(1);
  const [organizationRow] = await database
    .select({
      id: authTables.organizations.id,
      slug: authTables.organizations.slug,
    })
    .from(authTables.organizations)
    .where(eq(authTables.organizations.id, organizationId))
    .limit(1);
  const [membership] = await database
    .select({ role: authTables.members.role })
    .from(authTables.members)
    .where(
      and(
        eq(authTables.members.userId, userId),
        eq(authTables.members.organizationId, organizationId),
      ),
    )
    .limit(1);
  const [remainingSession] = await database
    .select({ id: authTables.sessions.id })
    .from(authTables.sessions)
    .where(eq(authTables.sessions.userId, userId))
    .limit(1);

  if (
    user?.id !== OEG_OWNER.id ||
    user?.email !== OWNER_EMAIL ||
    organizationRow?.slug !== ORGANIZATION_SLUG ||
    membership?.role !== "owner" ||
    remainingSession
  ) {
    throw new BootstrapAbort(
      "The transaction committed, but post-commit verification did not match. Do not rerun; request read-only review."
    );
  }
}

export async function runBootstrap(
  database,
  secret,
  password,
  authFactory = makeBootstrapAuth,
) {
  let created;
  try {
    created = await withBootstrapAdvisoryLock(database, async (transaction) => {
      const [existingUser] = await transaction
        .select({ id: authTables.users.id })
        .from(authTables.users)
        .limit(1);
      const [existingOrganization] = await transaction
        .select({ id: authTables.organizations.id })
        .from(authTables.organizations)
        .limit(1);

      assertNoExistingRecords({
        hasUsers: Boolean(existingUser),
        hasOrganizations: Boolean(existingOrganization),
      });

      const auth = authFactory(transaction, secret);
      const signUpResponse = await auth.handler(
        makeAuthRequest("sign-up/email", {
          method: "POST",
          body: {
            name: "OEG Office Owner",
            email: OWNER_EMAIL,
            password,
          },
        }),
      );
      const signUpData = await requireSuccessfulResponse(
        signUpResponse,
        "User creation",
      );
      const userId = signUpData?.user?.id;
      if (
        userId !== OEG_OWNER.id ||
        typeof signUpData?.token !== "string"
      ) {
        throw new BootstrapAbort(
          "User creation did not establish a session. The enclosing transaction will be rolled back."
        );
      }

      let cookie = getCookieHeader(signUpResponse);
      if (
        !cookie
          .split(";")
          .some((pair) => pair.trim().startsWith(`${SESSION_COOKIE_NAME}=`))
      ) {
        throw new BootstrapAbort(
          "The temporary bootstrap session was not established. The enclosing transaction will be rolled back."
        );
      }

      const organizationResponse = await auth.handler(
        makeAuthRequest("organization/create", {
          method: "POST",
          body: {
            name: ORGANIZATION_NAME,
            slug: ORGANIZATION_SLUG,
          },
          cookie,
        }),
      );
      const organizationData = await requireSuccessfulResponse(
        organizationResponse,
        "Organization creation",
      );
      const organizationId = organizationData?.id;
      const ownerMember = organizationData?.members?.find(
        (member) => member.userId === userId && member.role === "owner",
      );
      if (typeof organizationId !== "string" || !ownerMember) {
        throw new BootstrapAbort(
          "Owner membership was not returned by Better Auth. The enclosing transaction will be rolled back."
        );
      }

      cookie = getCookieHeader(organizationResponse, cookie);
      const sessionResponse = await auth.handler(
        makeAuthRequest("get-session", { cookie }),
      );
      const sessionData = await requireSuccessfulResponse(
        sessionResponse,
        "Session verification",
      );
      if (
        sessionData?.user?.id !== userId ||
        sessionData?.session?.activeOrganizationId !== organizationId
      ) {
        throw new BootstrapAbort(
          "The active organization could not be verified. The enclosing transaction will be rolled back."
        );
      }

      await verifyWithinTransaction(transaction, { userId, organizationId });

      const signOutResponse = await auth.handler(
        makeAuthRequest("sign-out", {
          method: "POST",
          body: {},
          cookie,
        }),
      );
      if (!signOutResponse.ok) {
        throw new BootstrapAbort(
          "The temporary bootstrap session could not be revoked. The enclosing transaction will be rolled back."
        );
      }

      const [remainingSession] = await transaction
        .select({ id: authTables.sessions.id })
        .from(authTables.sessions)
        .where(eq(authTables.sessions.userId, userId))
        .limit(1);
      if (remainingSession) {
        throw new BootstrapAbort(
          "The temporary bootstrap session remains active. The enclosing transaction will be rolled back."
        );
      }

      return { userId, organizationId };
    });
  } catch (error) {
    if (error instanceof BootstrapAbort) throw error;
    throw new BootstrapAbort(
      "The transaction failed or its outcome is uncertain. Do not rerun until staging has been checked read-only."
    );
  }

  try {
    await verifyCommittedState(database, created);
  } catch {
    throw new BootstrapAbort(
      "The transaction committed, but post-commit verification failed. Do not rerun; request read-only review."
    );
  }
}

async function main() {
  assertInvocation(process.argv.slice(2), process.env.NODE_ENV);

  const envFile = resolve(process.cwd(), ".env.local");
  if (existsSync(envFile)) {
    const result = loadDotEnv({ path: envFile, override: false });
    if (result.error) {
      throw new BootstrapAbort(
        "The local environment file could not be loaded."
      );
    }
  }

  assertInvocation(process.argv.slice(2), process.env.NODE_ENV);

  const connectionString = process.env.OEG_STAGING_DATABASE_URL;
  if (!connectionString) {
    throw new BootstrapAbort(
      "OEG_STAGING_DATABASE_URL is required; DATABASE_URL is never used by this command."
    );
  }
  const target = validateStagingDatabaseUrl(connectionString);

  const secret = process.env.BETTER_AUTH_SECRET?.trim();
  if (!secret || secret.length < 32) {
    throw new BootstrapAbort(
      "A valid BETTER_AUTH_SECRET is required for Better Auth."
    );
  }
  if (typeof new Headers().getSetCookie !== "function") {
    throw new BootstrapAbort(
      "Use a Node.js runtime that supports Headers.getSetCookie()."
    );
  }

  let password = "";
  let pool;
  try {
    const terminalPrompt = createHiddenTerminalPrompt();
    try {
      password = await collectInitialOwnerPassword(terminalPrompt.ask);
    } finally {
      terminalPrompt.close();
    }

    pool = new Pool({
      connectionString,
      max: 1,
      connectionTimeoutMillis: 10000,
    });
    const identity = (await pool.query(
      `SELECT current_user AS role, current_database() AS database`,
    )).rows[0];
    if (
      identity.role !== decodeURIComponent(target.username) ||
      ["oeg_app", "oeg_office_app"].includes(identity.role.toLowerCase()) ||
      identity.database !== STAGING_DATABASE
    ) {
      throw new BootstrapAbort(
        "The connected database role or database does not match the approved staging operator target."
      );
    }
    const database = drizzle(pool, { schema: authTables });
    await runBootstrap(database, secret, password);
    process.stdout.write(
      "Initial owner and OEG Office organization created and verified. Temporary bootstrap session revoked.\n",
    );
  } finally {
    password = "";
    if (pool) await pool.end();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main().catch((error) => {
    if (error instanceof BootstrapAbort) {
      process.stderr.write(`${error.message}\n`);
    } else {
      process.stderr.write(
        "Bootstrap failed. No credentials or internal error details were emitted; verify the staging outcome read-only before retrying.\n",
      );
    }
    process.exitCode = 1;
  });
}
