import { CLEAN_DEVELOPMENT_TARGET, parseCleanDevelopmentDatabaseUrl } from "../db/database-url.ts";
import { OEG_OWNER } from "./google-owner-policy.ts";

type Environment = Record<string, string | undefined>;

export function isCleanDevelopmentOwnerBootstrapEnabled(env: Environment = process.env): boolean {
  // Permit the one-time owner bootstrap in local development or on the
  // explicitly pinned Vercel Preview deployment. Production deployments
  // must never bootstrap, even if an operator flag is accidentally present.
  const isLocalDevelopment = env.NODE_ENV !== "production" && !env.VERCEL_ENV;
  const isPinnedPreview = env.NODE_ENV === "production" && env.VERCEL_ENV === "preview";
  if ((!isLocalDevelopment && !isPinnedPreview) || env.OEG_CLEAN_DEVELOPMENT_OWNER_BOOTSTRAP !== "enabled") return false;
  const databaseUrl = env.OEG_CLEAN_DEVELOPMENT_APP_DATABASE_URL?.trim();
  if (!databaseUrl) return false;
  try { parseCleanDevelopmentDatabaseUrl(databaseUrl); return true; } catch { return false; }
}

export function isExactCleanOwnerCreation(user: { id?: unknown; email?: unknown; emailVerified?: unknown }, enabled: boolean): boolean {
  return enabled && user.id === OEG_OWNER.id && typeof user.email === "string" &&
    user.email.trim().toLowerCase() === OEG_OWNER.email && user.emailVerified === true &&
    CLEAN_DEVELOPMENT_TARGET.runtimeRole === "oeg_office_dev_app";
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
