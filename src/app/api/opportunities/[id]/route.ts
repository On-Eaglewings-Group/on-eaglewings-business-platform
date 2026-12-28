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
  readOptionalTimestamp,
  readStringField,
  recordAuditLog,
  requireDatabase,
} from "@/lib/api/helpers";

const { opportunities: opportunityTable } = businessSchema;
const allowedStages = [
  "Prospecting",
  "Qualification",
  "Proposal",
  "Negotiation",
  "Closed Won",
  "Closed Lost",
] as const;

const allowedKeys = new Set([
  "title",
  "accountId",
  "divisionId",
  "value",
  "actualRevenue",
  "currency",
  "stage",
  "probability",
  "expectedCloseDate",
  "source",
  "nextAction",
  "followUpDate",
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
    const opportunityId = parseUuid(id, "Opportunity ID");

    const body = await parseJsonObject(request, allowedKeys);
    const updates: Partial<typeof opportunityTable.$inferInsert> = {};

    const title = readStringField(body, "title", { maxLength: 200 });
    if (title === null) throw new ApiInputError("title cannot be blank.");
    if (title !== undefined) updates.title = title;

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

    if (hasField(body, "divisionId")) {
      const divisionIdRaw = readStringField(body, "divisionId", { maxLength: 36 });
      if (divisionIdRaw) {
        if (!isUuid(divisionIdRaw)) throw new ApiInputError("divisionId is invalid.");
        await assertDivisionInOrganization(context.organizationId, divisionIdRaw);
        updates.divisionId = divisionIdRaw;
      } else {
        updates.divisionId = null;
      }
    }

    if (hasField(body, "value")) {
      const valueNum = readOptionalNumberField(body, "value", { min: 0 });
      updates.value =
        valueNum !== undefined && valueNum !== null ? String(valueNum) : null;
    }

    if (hasField(body, "actualRevenue")) {
      const actualRevenue = readOptionalNumberField(body, "actualRevenue", { min: 0 });
      updates.actualRevenue =
        actualRevenue !== undefined && actualRevenue !== null
          ? String(actualRevenue)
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

    const stage = readEnumField(body, "stage", allowedStages, false);
    if (stage !== undefined) updates.stage = stage;

    if (hasField(body, "probability")) {
      const probabilityNum = readOptionalNumberField(body, "probability", {
        min: 0,
        max: 100,
      });
      updates.probability =
        probabilityNum !== undefined && probabilityNum !== null
          ? String(probabilityNum)
          : "0";
    }

    if (hasField(body, "expectedCloseDate")) {
      updates.expectedCloseDate =
        readOptionalDateString(body, "expectedCloseDate") ?? null;
    }

    const source = readStringField(body, "source", { maxLength: 100 });
    if (source !== undefined) updates.source = source;

    const nextAction = readStringField(body, "nextAction", { maxLength: 2000 });
    if (nextAction !== undefined) updates.nextAction = nextAction;

    if (hasField(body, "followUpDate")) {
      updates.followUpDate = readOptionalTimestamp(body, "followUpDate") ?? null;
    }

    if (Object.keys(updates).length === 0) {
      throw new ApiInputError("At least one field is required.");
    }

    const database = requireDatabase();
    const [updated] = await database
      .update(opportunityTable)
      .set({ ...updates, updatedAt: new Date() })
      .where(
        and(
          eq(opportunityTable.id, opportunityId),
          eq(opportunityTable.organizationId, context.organizationId),
        ),
      )
      .returning();

    if (!updated) {
      throw new ApiNotFoundError("Opportunity not found.");
    }

    await recordAuditLog({
      organizationId: context.organizationId,
      authUserId: context.userId,
      action: "opportunity.update",
      entityType: "opportunity",
      entityId: updated.id,
      details: { stage: updated.stage },
    });

    return Response.json({ opportunity: updated }, { headers: NO_STORE_HEADERS });
    });
  } catch (error) {
    return apiErrorResponse(
      error,
      "Unable to update opportunity.",
      "Opportunity update",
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
    const opportunityId = parseUuid(id, "Opportunity ID");

    const database = requireDatabase();
    const [deleted] = await database
      .delete(opportunityTable)
      .where(
        and(
          eq(opportunityTable.id, opportunityId),
          eq(opportunityTable.organizationId, context.organizationId),
        ),
      )
      .returning({ id: opportunityTable.id });

    if (!deleted) {
      throw new ApiNotFoundError("Opportunity not found.");
    }

    await recordAuditLog({
      organizationId: context.organizationId,
      authUserId: context.userId,
      action: "opportunity.delete",
      entityType: "opportunity",
      entityId: opportunityId,
    });

    return Response.json({ deleted: true }, { headers: NO_STORE_HEADERS });
    });
  } catch (error) {
    return apiErrorResponse(
      error,
      "Unable to delete opportunity.",
      "Opportunity delete",
      request.headers,
    );
  }
}
