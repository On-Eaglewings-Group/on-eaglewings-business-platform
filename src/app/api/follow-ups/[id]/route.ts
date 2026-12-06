import { and, eq } from "drizzle-orm";
import { businessSchema, withTenantDatabase } from "@/db/database";
import {
  requireActiveOrganization,
  requireSameOrigin,
} from "@/lib/auth/organization-access";
import {
  ApiInputError,
  ApiNotFoundError,
  NO_STORE_HEADERS,
  apiErrorResponse,
  assertAccountInOrganization,
  hasField,
  isUuid,
  parseJsonObject,
  parseUuid,
  readEnumField,
  readOptionalTimestamp,
  readStringField,
  recordAuditLog,
  requireDatabase,
} from "@/lib/api/helpers";

const { followUps: followUpTable } = businessSchema;
const allowedStatuses = ["Outstanding", "Completed"] as const;
const allowedPriorities = ["Urgent", "High", "Normal", "Low"] as const;
const allowedTypes = ["Call", "Email", "Meeting", "Task"] as const;

const allowedKeys = new Set([
  "accountId",
  "contactName",
  "type",
  "subject",
  "description",
  "dueDate",
  "priority",
  "status",
]);

type RouteContext = {
  params: Promise<{ id: string }>;
};

export async function PATCH(request: Request, { params }: RouteContext) {
  try {
    requireSameOrigin(request);
    const context = await requireActiveOrganization(request.headers);

    return await withTenantDatabase(context.organizationId, async () => {
    const { id } = await params;
    const followUpId = parseUuid(id, "Follow-up ID");

    const body = await parseJsonObject(request, allowedKeys);
    const updates: Partial<typeof followUpTable.$inferInsert> = {};

    const subject = readStringField(body, "subject", { maxLength: 200 });
    if (subject === null) throw new ApiInputError("subject cannot be blank.");
    if (subject !== undefined) updates.subject = subject;

    const contactName = readStringField(body, "contactName", { maxLength: 120 });
    if (contactName === null) {
      throw new ApiInputError("contactName cannot be blank.");
    }
    if (contactName !== undefined) updates.contactName = contactName;

    if (hasField(body, "accountId")) {
      const accountIdRaw = readStringField(body, "accountId", { maxLength: 36 });
      if (accountIdRaw) {
        if (!isUuid(accountIdRaw)) throw new ApiInputError("accountId is invalid.");
        await assertAccountInOrganization(context.organizationId, accountIdRaw);
        updates.accountId = accountIdRaw;
      } else {
        updates.accountId = null;
      }
    }

    const type = readEnumField(body, "type", allowedTypes, false);
    if (type !== undefined) updates.type = type;

    const priority = readEnumField(body, "priority", allowedPriorities, false);
    if (priority !== undefined) updates.priority = priority;

    const status = readEnumField(body, "status", allowedStatuses, false);
    if (status !== undefined) {
      updates.status = status;
      updates.completedAt = status === "Completed" ? new Date() : null;
    }

    const description = readStringField(body, "description", { maxLength: 5000 });
    if (description !== undefined) updates.description = description;

    if (hasField(body, "dueDate")) {
      updates.dueDate = readOptionalTimestamp(body, "dueDate") ?? null;
    }

    if (Object.keys(updates).length === 0) {
      throw new ApiInputError("At least one field is required.");
    }

    const database = requireDatabase();
    const [updated] = await database
      .update(followUpTable)
      .set({ ...updates, updatedAt: new Date() })
      .where(
        and(
          eq(followUpTable.id, followUpId),
          eq(followUpTable.organizationId, context.organizationId),
        ),
      )
      .returning();

    if (!updated) {
      throw new ApiNotFoundError("Follow-up not found.");
    }

    await recordAuditLog({
      organizationId: context.organizationId,
      authUserId: context.userId,
      action: "follow_up.update",
      entityType: "follow_up",
      entityId: updated.id,
      details: { status: updated.status },
    });

    return Response.json({ followUp: updated }, { headers: NO_STORE_HEADERS });
    });
  } catch (error) {
    return apiErrorResponse(
      error,
      "Unable to update follow-up.",
      "Follow-up update",
      request.headers,
    );
  }
}

export async function DELETE(request: Request, { params }: RouteContext) {
  try {
    requireSameOrigin(request);
    const context = await requireActiveOrganization(request.headers);

    return await withTenantDatabase(context.organizationId, async () => {
    const { id } = await params;
    const followUpId = parseUuid(id, "Follow-up ID");

    const database = requireDatabase();
    const [deleted] = await database
      .delete(followUpTable)
      .where(
        and(
          eq(followUpTable.id, followUpId),
          eq(followUpTable.organizationId, context.organizationId),
        ),
      )
      .returning({ id: followUpTable.id });

    if (!deleted) {
      throw new ApiNotFoundError("Follow-up not found.");
    }

    await recordAuditLog({
      organizationId: context.organizationId,
      authUserId: context.userId,
      action: "follow_up.delete",
      entityType: "follow_up",
      entityId: followUpId,
    });

    return Response.json({ deleted: true }, { headers: NO_STORE_HEADERS });
    });
  } catch (error) {
    return apiErrorResponse(
      error,
      "Unable to delete follow-up.",
      "Follow-up delete",
      request.headers,
    );
  }
}
