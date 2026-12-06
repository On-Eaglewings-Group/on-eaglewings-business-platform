import { and, eq } from "drizzle-orm";
import { businessSchema, withTenantDatabase } from "@/db/database";
import {
  requireActiveOrganization,
  requireSameOrigin,
} from "@/lib/auth/organization-access";
import {
  ApiNotFoundError,
  NO_STORE_HEADERS,
  apiErrorResponse,
  assertAccountInOrganization,
  parseUuid,
  recordAuditLog,
  requireDatabase,
} from "@/lib/api/helpers";

const { crmAccountRelationships } = businessSchema;

type RouteContext = {
  params: Promise<{ id: string; relationshipId: string }>;
};

export async function DELETE(request: Request, { params }: RouteContext) {
  try {
    requireSameOrigin(request);
    const context = await requireActiveOrganization(request.headers);

    return await withTenantDatabase(context.organizationId, async () => {
    const { id, relationshipId: rawRelId } = await params;
    const accountId = parseUuid(id, "Account ID");
    const relationshipId = parseUuid(rawRelId, "Relationship ID");
    await assertAccountInOrganization(context.organizationId, accountId);

    const database = requireDatabase();
    const [deleted] = await database
      .delete(crmAccountRelationships)
      .where(
        and(
          eq(crmAccountRelationships.id, relationshipId),
          eq(crmAccountRelationships.accountId, accountId),
          eq(crmAccountRelationships.organizationId, context.organizationId),
        ),
      )
      .returning({ id: crmAccountRelationships.id });

    if (!deleted) {
      throw new ApiNotFoundError("Account relationship not found.");
    }

    await recordAuditLog({
      organizationId: context.organizationId,
      authUserId: context.userId,
      action: "crm.relationship.delete",
      entityType: "crm_account_relationship",
      entityId: relationshipId,
      details: { accountId },
    });

    return Response.json({ deleted: true }, { headers: NO_STORE_HEADERS });
    });
  } catch (error) {
    return apiErrorResponse(
      error,
      "Unable to remove account relationship.",
      "CRM relationship delete",
      request.headers,
    );
  }
}
