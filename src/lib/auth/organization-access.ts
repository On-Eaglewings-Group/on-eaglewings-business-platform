import "server-only";
import { and, eq } from "drizzle-orm";
import { auth } from "@/lib/auth";
import { authTables, db } from "@/db/database";
import { isSameOriginRequest } from "@/lib/security/request-origin";
import { OrganizationAccessError } from "@/lib/auth/access-error";

export type OrganizationRole = "owner" | "admin" | "member";
export type MinimumOrganizationRole = OrganizationRole;

const roleRank: Record<OrganizationRole, number> = {
  member: 1,
  admin: 2,
  owner: 3,
};

function isOrganizationRole(role: string): role is OrganizationRole {
  return Object.hasOwn(roleRank, role);
}

// Re-exported so existing importers keep working while the error stays
// dependency-free and unit-testable.
export { OrganizationAccessError };

export function requireSameOrigin(request: Request): void {
  if (!isSameOriginRequest(request)) {
    throw new OrganizationAccessError("This request is not allowed.", 403);
  }
}

export async function requireActiveOrganization(
  requestHeaders: Headers,
  minimumRole: MinimumOrganizationRole = "member",
) {
  if (!auth || !db) {
    throw new OrganizationAccessError(
      "Authentication is temporarily unavailable.",
      503,
    );
  }

  const session = await auth.api.getSession({ headers: requestHeaders });
  if (!session?.user) {
    throw new OrganizationAccessError("Authentication is required.", 401);
  }

  const organizationId = session.session.activeOrganizationId;
  if (!organizationId) {
    throw new OrganizationAccessError(
      "An active organization is required.",
      403,
    );
  }

  const [membership] = await db
    .select({ role: authTables.members.role })
    .from(authTables.members)
    .where(
      and(
        eq(authTables.members.userId, session.user.id),
        eq(authTables.members.organizationId, organizationId),
      ),
    )
    .limit(1);

  if (!membership || !isOrganizationRole(membership.role)) {
    throw new OrganizationAccessError(
      "Organization membership is required.",
      403,
    );
  }

  const role = membership.role;
  if (roleRank[role] < roleRank[minimumRole]) {
    throw new OrganizationAccessError(
      "The organization role does not permit this action.",
      403,
    );
  }

  return {
    userId: session.user.id,
    organizationId,
    role,
  };
}
