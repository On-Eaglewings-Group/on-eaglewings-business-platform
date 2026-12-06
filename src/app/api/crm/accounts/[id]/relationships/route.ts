import { and, desc, eq } from "drizzle-orm";
import { connection } from "next/server";
import { businessSchema, withTenantDatabase } from "@/db/database";
import {
  requireActiveOrganization,
  requireSameOrigin,
} from "@/lib/auth/organization-access";
import {
  NO_STORE_HEADERS,
  apiErrorResponse,
  assertAccountInOrganization,
  parseJsonObject,
  parseUuid,
  readEnumField,
  readStringField,
  recordAuditLog,
  requireDatabase,
} from "@/lib/api/helpers";

const { crmAccountRelationships } = businessSchema;
const relationshipTypes = [
  "customer",
  "supplier",
  "partner",
  "investor",
  "strategic_relationship",
  "other",
] as const;
const allowedKeys = new Set(["relationshipType", "notes"]);

type RouteContext = {
  params: Promise<{ id: string }>;
};

export async function GET(request: Request, { params }: RouteContext) {
  await connection();
  try {
    const context = await requireActiveOrganization(request.headers);

    return await withTenantDatabase(context.organizationId, async () => {
    const { id } = await params;
    const accountId = parseUuid(id, "Account ID");
    await assertAccountInOrganization(context.organizationId, accountId);

    const database = requireDatabase();
    const relationships = await database
      .select()
      .from(crmAccountRelationships)
      .where(
        and(
          eq(crmAccountRelationships.accountId, accountId),
          eq(crmAccountRelationships.organizationId, context.organizationId),
        ),
      )
      .orderBy(desc(crmAccountRelationships.createdAt));

    return Response.json({ relationships }, { headers: NO_STORE_HEADERS });
    });
  } catch (error) {
    return apiErrorResponse(
      error,
      "Unable to load account relationships.",
      "CRM relationships list",
      request.headers,
    );
  }
}

export async function POST(request: Request, { params }: RouteContext) {
  try {
    requireSameOrigin(request);
    const context = await requireActiveOrganization(request.headers);

    return await withTenantDatabase(context.organizationId, async () => {
    const { id } = await params;
    const accountId = parseUuid(id, "Account ID");
    await assertAccountInOrganization(context.organizationId, accountId);

    const body = await parseJsonObject(request, allowedKeys);
    const relationshipType = readEnumField(
      body,
      "relationshipType",
      relationshipTypes,
      true,
    )!;
    const notes = readStringField(body, "notes", { maxLength: 2000 }) ?? null;

    const database = requireDatabase();
    const [relationship] = await database
      .insert(crmAccountRelationships)
      .values({
        organizationId: context.organizationId,
        accountId,
        relationshipType,
        notes,
      })
      .returning();

    await recordAuditLog({
      organizationId: context.organizationId,
      authUserId: context.userId,
      action: "crm.relationship.create",
      entityType: "crm_account_relationship",
      entityId: relationship.id,
      details: { accountId, relationshipType },
    });

    return Response.json(
      { relationship },
      { status: 201, headers: NO_STORE_HEADERS },
    );
    });
  } catch (error) {
    return apiErrorResponse(
      error,
      "Unable to add account relationship.",
      "CRM relationship create",
      request.headers,
    );
  }
}
