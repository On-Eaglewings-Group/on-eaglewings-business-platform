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

const { crmNotes } = businessSchema;

type RouteContext = {
  params: Promise<{ id: string; noteId: string }>;
};

export async function DELETE(request: Request, { params }: RouteContext) {
  try {
    requireSameOrigin(request);
    const context = await requireActiveOrganization(request.headers);

    return await withTenantDatabase(context.organizationId, async () => {
    const { id, noteId: rawNoteId } = await params;
    const accountId = parseUuid(id, "Account ID");
    const noteId = parseUuid(rawNoteId, "Note ID");
    await assertAccountInOrganization(context.organizationId, accountId);

    const database = requireDatabase();
    const [deleted] = await database
      .delete(crmNotes)
      .where(
        and(
          eq(crmNotes.id, noteId),
          eq(crmNotes.accountId, accountId),
          eq(crmNotes.organizationId, context.organizationId),
        ),
      )
      .returning({ id: crmNotes.id });

    if (!deleted) {
      throw new ApiNotFoundError("Note not found.");
    }

    await recordAuditLog({
      organizationId: context.organizationId,
      authUserId: context.userId,
      action: "crm.note.delete",
      entityType: "crm_note",
      entityId: noteId,
      details: { accountId },
    });

    return Response.json({ deleted: true }, { headers: NO_STORE_HEADERS });
    });
  } catch (error) {
    return apiErrorResponse(error, "Unable to delete note.", "CRM note delete", request.headers);
  }
}
