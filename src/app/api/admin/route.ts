import { and, asc, desc, eq } from "drizzle-orm";
import { connection } from "next/server";
import { authTables, businessSchema, withTenantDatabase } from "@/db/database";
import { auth } from "@/lib/auth";
import {
  OrganizationAccessError,
  requireActiveOrganization,
  requireSameOrigin,
} from "@/lib/auth/organization-access";
import {
  ApiInputError,
  ApiNotFoundError,
  NO_STORE_HEADERS,
  apiErrorResponse,
  parseJsonObject,
  readEnumField,
  readStringField,
  recordAuditLog,
  requireDatabase,
  requireGlobalDatabase,
} from "@/lib/api/helpers";

const { members, users, invitations } = authTables;
const { roles, permissions, rolePermissions, auditLogs } = businessSchema;
const memberRoles = ["owner", "admin", "member"] as const;

export async function GET(request: Request) {
  await connection();
  try {
    const context = await requireActiveOrganization(request.headers, "admin");

    // Better Auth tables (members, users, invitations) are not protected by
    // row-level security, but audit_logs is. Running the whole read inside the
    // tenant transaction keeps the audit rows visible and keeps every query on
    // a single pooled connection (the pool has a limit of one).
    return await withTenantDatabase(context.organizationId, async () => {
    const database = requireDatabase();

    const [
      memberRows,
      invitationRows,
      roleRows,
      permissionRows,
      rolePermissionRows,
      auditRows,
    ] = await Promise.all([
      database
        .select({
          id: members.id,
          userId: members.userId,
          role: members.role,
          createdAt: members.createdAt,
          name: users.name,
          email: users.email,
        })
        .from(members)
        .innerJoin(users, eq(members.userId, users.id))
        .where(eq(members.organizationId, context.organizationId))
        .orderBy(asc(users.name)),
      database
        .select({
          id: invitations.id,
          email: invitations.email,
          role: invitations.role,
          status: invitations.status,
          expiresAt: invitations.expiresAt,
          createdAt: invitations.createdAt,
        })
        .from(invitations)
        .where(eq(invitations.organizationId, context.organizationId))
        .orderBy(desc(invitations.createdAt))
        .limit(50),
      database.select().from(roles).orderBy(asc(roles.name)),
      database.select().from(permissions).orderBy(asc(permissions.permissionKey)),
      database.select().from(rolePermissions),
      database
        .select({
          id: auditLogs.id,
          action: auditLogs.action,
          entityType: auditLogs.entityType,
          entityId: auditLogs.entityId,
          createdAt: auditLogs.createdAt,
        })
        .from(auditLogs)
        .where(eq(auditLogs.organizationId, context.organizationId))
        .orderBy(desc(auditLogs.createdAt))
        .limit(20),
    ]);

    return Response.json(
      {
        actorRole: context.role,
        members: memberRows,
        invitations: invitationRows,
        roles: roleRows,
        permissions: permissionRows,
        rolePermissions: rolePermissionRows,
        auditLogs: auditRows,
      },
      { headers: NO_STORE_HEADERS },
    );
    });
  } catch (error) {
    return apiErrorResponse(
      error,
      "Unable to load administration data.",
      "Administration get",
      request.headers,
    );
  }
}

export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    const context = await requireActiveOrganization(request.headers, "admin");
    if (!auth) {
      throw new OrganizationAccessError(
        "Authentication is temporarily unavailable.",
        503,
      );
    }

    const body = await parseJsonObject(request);
    const action = readStringField(body, "action", {
      required: true,
      maxLength: 50,
    });

    // Only Better Auth tables are written directly here (never RLS-protected),
    // so the process-wide handle is used. Better Auth also needs its own pool
    // connection (`createInvitation` below), which cannot be borrowed while a
    // tenant transaction is open on the single-connection pool. The audit log
    // insert opens and commits its own tenant transaction.
    const database = requireGlobalDatabase();

    if (action === "updateMemberRole") {
      const memberId = readStringField(body, "memberId", {
        required: true,
        maxLength: 100,
      })!;
      const nextRole = readEnumField(body, "role", memberRoles, true)!;

      if (nextRole === "owner" && context.role !== "owner") {
        throw new OrganizationAccessError(
          "Only an owner can assign the owner role.",
          403,
        );
      }

      const [target] = await database
        .select()
        .from(members)
        .where(
          and(
            eq(members.id, memberId),
            eq(members.organizationId, context.organizationId),
          ),
        )
        .limit(1);

      if (!target) {
        throw new ApiNotFoundError("Organization member not found.");
      }
      if (target.role === "owner" && context.role !== "owner") {
        throw new OrganizationAccessError(
          "Only an owner can modify another owner.",
          403,
        );
      }

      if (target.role === "owner" && nextRole !== "owner") {
        const owners = await database
          .select({ id: members.id })
          .from(members)
          .where(
            and(
              eq(members.organizationId, context.organizationId),
              eq(members.role, "owner"),
            ),
          );
        if (owners.length <= 1) {
          throw new ApiInputError(
            "The organization must retain at least one owner.",
          );
        }
      }

      const [updated] = await database
        .update(members)
        .set({ role: nextRole })
        .where(
          and(
            eq(members.id, memberId),
            eq(members.organizationId, context.organizationId),
          ),
        )
        .returning();

      await recordAuditLog({
        organizationId: context.organizationId,
        authUserId: context.userId,
        action: "admin.member.role_update",
        entityType: "organization_member",
        entityId: memberId,
        details: { previousRole: target.role, nextRole },
      });

      return Response.json({ member: updated }, { headers: NO_STORE_HEADERS });
    }

    if (action === "inviteMember") {
      const email = readStringField(body, "email", {
        required: true,
        maxLength: 320,
      })!.toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        throw new ApiInputError("email is invalid.");
      }
      const role = readEnumField(body, "role", memberRoles, true)!;
      if (role === "owner" && context.role !== "owner") {
        throw new OrganizationAccessError(
          "Only an owner can invite an owner.",
          403,
        );
      }

      const invitation = await auth.api.createInvitation({
        body: {
          email,
          role,
          organizationId: context.organizationId,
        },
        headers: request.headers,
      });

      await recordAuditLog({
        organizationId: context.organizationId,
        authUserId: context.userId,
        action: "admin.invitation.create",
        entityType: "organization_invitation",
        entityId: invitation?.id ?? null,
        details: { email, role },
      });

      return Response.json(
        { invitation },
        { status: 201, headers: NO_STORE_HEADERS },
      );
    }

    if (action === "cancelInvitation") {
      const invitationId = readStringField(body, "invitationId", {
        required: true,
        maxLength: 100,
      })!;
      const [cancelled] = await database
        .update(invitations)
        .set({ status: "canceled" })
        .where(
          and(
            eq(invitations.id, invitationId),
            eq(invitations.organizationId, context.organizationId),
          ),
        )
        .returning();

      if (!cancelled) {
        throw new ApiNotFoundError("Invitation not found.");
      }

      await recordAuditLog({
        organizationId: context.organizationId,
        authUserId: context.userId,
        action: "admin.invitation.cancel",
        entityType: "organization_invitation",
        entityId: invitationId,
      });

      return Response.json(
        { invitation: cancelled },
        { headers: NO_STORE_HEADERS },
      );
    }

    throw new ApiInputError("Unsupported administration action.");
  } catch (error) {
    return apiErrorResponse(
      error,
      "Unable to complete administration action.",
      "Administration post",
      request.headers,
    );
  }
}
