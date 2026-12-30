import { CLEAN_DEVELOPMENT_TARGET, parseCleanDevelopmentDatabaseUrl } from "../db/database-url.ts";
import { OEG_OWNER } from "./owner-identity.ts";

type Environment = Record<string, string | undefined>;

function requireLocalCleanDevelopment(env: Environment) {
  if (env.NODE_ENV === "production" || env.VERCEL_ENV) {
    throw new Error("Clean-development owner tools run only from a local non-production process.");
  }
  const value = env.OEG_CLEAN_DEVELOPMENT_APP_DATABASE_URL?.trim();
  if (!value) throw new Error("OEG_CLEAN_DEVELOPMENT_APP_DATABASE_URL is required.");
  parseCleanDevelopmentDatabaseUrl(value);
  return value;
}

function exactFlags(args: string[], expected: string[], env: Environment) {
  requireLocalCleanDevelopment(env);
  if (args.length !== expected.length || !expected.every((flag) => args.includes(flag))) {
    throw new Error("The exact clean-development confirmation flags are required.");
  }
}

export function assertCleanOwnerBootstrapInvocation(args: string[], env: Environment = process.env): string {
  const value = requireLocalCleanDevelopment(env);
  exactFlags(args, ["--confirm-clean-development-owner", "--environment=clean-development"], env);
  return value;
}

export function assertCleanOwnerRecoveryInvocation(args: string[], env: Environment = process.env): string {
  const value = requireLocalCleanDevelopment(env);
  exactFlags(args, ["--confirm-clean-development-owner-recovery", "--environment=clean-development"], env);
  return value;
}

export function assertCleanOwnerBootstrapState(state: Record<string, number>) {
  for (const table of ["users", "accounts", "sessions", "verifications", "organizations", "members", "invitations"]) {
    if (state[table] !== 0) throw new Error(`Clean owner bootstrap requires an empty auth.${table} table.`);
  }
  // rate_limits may contain harmless Better Auth request counters and is not
  // owner, organization, credential, or invitation state.
  return true;
}

export function assertExistingCleanOwner(state: {
  users: Array<{ id: string; email: string }>;
  organizations: Array<{ id: string; slug: string }>;
  memberships: Array<{ userId: string; organizationId: string; role: string }>;
}) {
  if (state.users.length !== 1 || state.users[0].id !== OEG_OWNER.id || state.users[0].email.trim().toLowerCase() !== OEG_OWNER.email ||
      state.organizations.length !== 1 || state.organizations[0].slug !== OEG_OWNER.organizationSlug ||
      state.memberships.length !== 1 || state.memberships[0].userId !== OEG_OWNER.id ||
      state.memberships[0].organizationId !== state.organizations[0].id || state.memberships[0].role !== "owner") {
    throw new Error("Owner recovery requires the exact existing OEG owner and owner membership.");
  }
  return true;
}

export function cleanOwnerOrganizationState(
  organizations: Array<{ id: string; slug: string }>,
  memberships: Array<{ id: string; organizationId: string; userId: string; role: string }>,
): "create" | "ready" {
  if (organizations.length === 0 && memberships.length === 0) return "create";
  if (organizations.length === 1 && organizations[0].slug === OEG_OWNER.organizationSlug &&
      memberships.length === 1 && memberships[0].organizationId === organizations[0].id &&
      memberships[0].userId === OEG_OWNER.id && memberships[0].role === "owner") return "ready";
  throw new Error("The clean OEG owner organization state is not safe to adopt.");
}

export const cleanOwnerTarget = CLEAN_DEVELOPMENT_TARGET;
