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
  assertDivisionInOrganization,
  hasField,
  isUuid,
  parseJsonObject,
  parseUuid,
  readEnumField,
  readOptionalDateString,
  readOptionalNumberField,
  readStringField,
  validateProjectClassification,
  validateProjectProgress,
  recordAuditLog,
  requireDatabase,
} from "@/lib/api/helpers";

const { clientProjects } = businessSchema;
const allowedStatuses = [
  "planning",
  "active",
  "on_hold",
  "completed",
  "cancelled",
] as const;
const allowedProjectTypes = ["client", "internal"] as const;
const allowedPriorities = ["Urgent", "High", "Normal", "Low"] as const;

const allowedKeys = new Set([
  "projectType",
  "clientAccountId",
  "responsibleDivisionId",
  "projectName",
  "clientBrandName",
  "description",
  "serviceCategory",
  "status",
  "priority",
  "progress",
  "startDate",
  "targetEndDate",
  "contractValue",
  "actualExpense",
  "currency",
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
    const projectId = parseUuid(id, "Project ID");

    const database = requireDatabase();
    const [existing] = await database
      .select()
      .from(clientProjects)
      .where(
        and(
          eq(clientProjects.id, projectId),
          eq(clientProjects.organizationId, context.organizationId),
        ),
      )
      .limit(1);

    if (!existing) {
      throw new ApiNotFoundError("Project not found.");
    }

    const body = await parseJsonObject(request, allowedKeys);
    const updates: Partial<typeof clientProjects.$inferInsert> = {};

    let effectiveProjectType = existing.projectType as (typeof allowedProjectTypes)[number];
    if (Object.hasOwn(body, "projectType")) {
      effectiveProjectType = readEnumField(body, "projectType", allowedProjectTypes, true)!;
      updates.projectType = effectiveProjectType;
    }

    let effectiveClientAccountId: string | null = existing.clientAccountId;
    if (hasField(body, "clientAccountId")) {
      const accountId = readStringField(body, "clientAccountId", { maxLength: 36 });
      if (accountId) {
        if (!isUuid(accountId)) throw new ApiInputError("clientAccountId is invalid.");
        await assertAccountInOrganization(context.organizationId, accountId);
        effectiveClientAccountId = accountId;
      } else {
        effectiveClientAccountId = null;
      }
      updates.clientAccountId = effectiveClientAccountId;
    }

    let effectiveDivisionId: string | null = existing.responsibleDivisionId;
    if (hasField(body, "responsibleDivisionId")) {
      const divisionId = readStringField(body, "responsibleDivisionId", { maxLength: 36 });
      if (divisionId) {
        if (!isUuid(divisionId)) throw new ApiInputError("responsibleDivisionId is invalid.");
        await assertDivisionInOrganization(context.organizationId, divisionId);
        effectiveDivisionId = divisionId;
      } else {
        effectiveDivisionId = null;
      }
      updates.responsibleDivisionId = effectiveDivisionId;
    }
    validateProjectClassification(
      effectiveProjectType,
      effectiveClientAccountId,
      effectiveDivisionId,
    );

    const projectName = readStringField(body, "projectName", { maxLength: 200 });
    if (projectName === null) {
      throw new ApiInputError("projectName cannot be blank.");
    }
    if (projectName !== undefined) updates.projectName = projectName;

    const clientBrandName = readStringField(body, "clientBrandName", {
      maxLength: 200,
    });
    if (clientBrandName !== undefined) updates.clientBrandName = clientBrandName;

    const description = readStringField(body, "description", { maxLength: 5000 });
    if (description !== undefined) updates.description = description;

    const serviceCategory = readStringField(body, "serviceCategory", {
      maxLength: 100,
    });
    if (serviceCategory !== undefined) updates.serviceCategory = serviceCategory;

    const status = readEnumField(body, "status", allowedStatuses, false);
    if (status !== undefined) {
      updates.status = status;
      updates.completedAt = status === "completed" ? new Date() : null;
    }

    const priority = readEnumField(body, "priority", allowedPriorities, false);
    if (priority !== undefined) updates.priority = priority;

    if (hasField(body, "progress")) {
      updates.progress = validateProjectProgress(
        readOptionalNumberField(body, "progress", { min: 0, max: 100 }),
      );
    }

    let effectiveStartDate = existing.startDate;
    if (hasField(body, "startDate")) {
      const startDateStr = readOptionalDateString(body, "startDate");
      effectiveStartDate = startDateStr
        ? new Date(`${startDateStr}T00:00:00Z`)
        : null;
      updates.startDate = effectiveStartDate;
    }

    let effectiveTargetEndDate = existing.targetEndDate;
    if (hasField(body, "targetEndDate")) {
      const targetStr = readOptionalDateString(body, "targetEndDate");
      effectiveTargetEndDate = targetStr
        ? new Date(`${targetStr}T00:00:00Z`)
        : null;
      updates.targetEndDate = effectiveTargetEndDate;
    }

    if (
      effectiveStartDate &&
      effectiveTargetEndDate &&
      effectiveTargetEndDate.getTime() < effectiveStartDate.getTime()
    ) {
      throw new ApiInputError("targetEndDate cannot precede startDate.");
    }

    if (hasField(body, "contractValue")) {
      const contractValue = readOptionalNumberField(body, "contractValue", {
        min: 0,
      });
      updates.contractValue =
        contractValue !== undefined && contractValue !== null
          ? String(contractValue)
          : null;
    }

    if (hasField(body, "actualExpense")) {
      const actualExpense = readOptionalNumberField(body, "actualExpense", {
        min: 0,
        max: 999_999_999_999.99,
      });
      updates.actualExpense =
        actualExpense !== undefined && actualExpense !== null
          ? String(actualExpense)
          : null;
    }

    const currencyRaw = readStringField(body, "currency", { maxLength: 3 });
    if (currencyRaw !== undefined) {
      const currency = currencyRaw ? currencyRaw.toUpperCase() : null;
      if (currency && !/^[A-Z]{3}$/.test(currency)) {
        throw new ApiInputError("currency must be a 3-letter uppercase ISO code.");
      }
      updates.currency = currency;
    }

    if (Object.keys(updates).length === 0) {
      throw new ApiInputError("At least one field is required.");
    }

    const [updated] = await database
      .update(clientProjects)
      .set({ ...updates, updatedAt: new Date() })
      .where(
        and(
          eq(clientProjects.id, projectId),
          eq(clientProjects.organizationId, context.organizationId),
        ),
      )
      .returning();

    await recordAuditLog({
      organizationId: context.organizationId,
      authUserId: context.userId,
      action: "project.update",
      entityType: "client_project",
      entityId: updated.id,
      details: { status: updated.status },
    });

    return Response.json({ project: updated }, { headers: NO_STORE_HEADERS });
    });
  } catch (error) {
    return apiErrorResponse(error, "Unable to update project.", "Project update", request.headers);
  }
}

export async function DELETE(request: Request, { params }: RouteContext) {
  try {
    requireSameOrigin(request);
    const context = await requireActiveOrganization(request.headers);

    return await withTenantDatabase(context.organizationId, async () => {
    const { id } = await params;
    const projectId = parseUuid(id, "Project ID");

    const database = requireDatabase();
    const [deleted] = await database
      .delete(clientProjects)
      .where(
        and(
          eq(clientProjects.id, projectId),
          eq(clientProjects.organizationId, context.organizationId),
        ),
      )
      .returning({ id: clientProjects.id });

    if (!deleted) {
      throw new ApiNotFoundError("Project not found.");
    }

    await recordAuditLog({
      organizationId: context.organizationId,
      authUserId: context.userId,
      action: "project.delete",
      entityType: "client_project",
      entityId: projectId,
    });

    return Response.json({ deleted: true }, { headers: NO_STORE_HEADERS });
    });
  } catch (error) {
    return apiErrorResponse(error, "Unable to delete project.", "Project delete", request.headers);
  }
}
