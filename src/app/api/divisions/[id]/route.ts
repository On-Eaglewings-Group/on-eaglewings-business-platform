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
  parseJsonObject,
  parseUuid,
  readOptionalBooleanField,
  readStringField,
  recordAuditLog,
  requireDatabase,
} from "@/lib/api/helpers";

const { divisions } = businessSchema;
const SLUG_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const allowedKeys = new Set(["name", "slug", "description", "isActive"]);

type RouteContext = {
  params: Promise<{ id: string }>;
};

export async function PATCH(request: Request, { params }: RouteContext) {
  try {
    requireSameOrigin(request);
    const context = await requireActiveOrganization(request.headers, "admin");

    return await withTenantDatabase(context.organizationId, async () => {
    const { id } = await params;
    const divisionId = parseUuid(id, "Division ID");

    const body = await parseJsonObject(request, allowedKeys);
    const updates: Partial<typeof divisions.$inferInsert> = {};

    const name = readStringField(body, "name", { maxLength: 120 });
    if (name === null) throw new ApiInputError("name cannot be blank.");
    if (name !== undefined) updates.name = name;

    const slugRaw = readStringField(body, "slug", { maxLength: 140 });
    if (slugRaw === null) throw new ApiInputError("slug cannot be blank.");
    if (slugRaw !== undefined) {
      const slug = slugRaw.toLowerCase();
      if (!SLUG_PATTERN.test(slug)) {
        throw new ApiInputError(
          "slug must contain lowercase letters, numbers, and hyphens only.",
        );
      }
      updates.slug = slug;
    }

    const description = readStringField(body, "description", { maxLength: 5000 });
    if (description !== undefined) updates.description = description;

    const isActive = readOptionalBooleanField(body, "isActive");
    if (isActive !== undefined) updates.isActive = isActive;

    if (Object.keys(updates).length === 0) {
      throw new ApiInputError("At least one field is required.");
    }

    const database = requireDatabase();
    const [updated] = await database
      .update(divisions)
      .set({ ...updates, updatedAt: new Date() })
      .where(
        and(
          eq(divisions.id, divisionId),
          eq(divisions.organizationId, context.organizationId),
        ),
      )
      .returning();

    if (!updated) {
      throw new ApiNotFoundError("Division not found.");
    }

    await recordAuditLog({
      organizationId: context.organizationId,
      authUserId: context.userId,
      action: "division.update",
      entityType: "division",
      entityId: updated.id,
      details: { name: updated.name, isActive: updated.isActive },
    });

    return Response.json({ division: updated }, { headers: NO_STORE_HEADERS });
    });
  } catch (error) {
    return apiErrorResponse(error, "Unable to update division.", "Division update", request.headers);
  }
}

export async function DELETE(request: Request, { params }: RouteContext) {
  try {
    requireSameOrigin(request);
    const context = await requireActiveOrganization(request.headers, "admin");

    return await withTenantDatabase(context.organizationId, async () => {
    const { id } = await params;
    const divisionId = parseUuid(id, "Division ID");

    const database = requireDatabase();
    const [deleted] = await database
      .delete(divisions)
      .where(
        and(
          eq(divisions.id, divisionId),
          eq(divisions.organizationId, context.organizationId),
        ),
      )
      .returning({ id: divisions.id });

    if (!deleted) {
      throw new ApiNotFoundError("Division not found.");
    }

    await recordAuditLog({
      organizationId: context.organizationId,
      authUserId: context.userId,
      action: "division.delete",
      entityType: "division",
      entityId: divisionId,
    });

    return Response.json({ deleted: true }, { headers: NO_STORE_HEADERS });
    });
  } catch (error) {
    return apiErrorResponse(error, "Unable to delete division.", "Division delete", request.headers);
  }
}
