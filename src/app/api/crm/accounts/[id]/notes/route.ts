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
  readStringField,
  recordAuditLog,
  requireDatabase,
  resolveActorAppUserId,
} from "@/lib/api/helpers";

const { crmNotes } = businessSchema;
const noteAllowedKeys = new Set(["note"]);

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
    const notes = await database
      .select()
      .from(crmNotes)
      .where(
        and(
          eq(crmNotes.accountId, accountId),
          eq(crmNotes.organizationId, context.organizationId),
        ),
      )
      .orderBy(desc(crmNotes.createdAt));

    return Response.json({ notes }, { headers: NO_STORE_HEADERS });
    });
  } catch (error) {
    return apiErrorResponse(error, "Unable to load notes.", "CRM notes list", request.headers);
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

    const body = await parseJsonObject(request, noteAllowedKeys);
    const noteText = readStringField(body, "note", {
      required: true,
      maxLength: 5000,
    })!;

    const database = requireDatabase();
    const createdBy = await resolveActorAppUserId(context.userId);
    const [note] = await database
      .insert(crmNotes)
      .values({
        organizationId: context.organizationId,
        accountId,
        note: noteText,
        createdBy,
      })
      .returning();

    await recordAuditLog({
      organizationId: context.organizationId,
      authUserId: context.userId,
      action: "crm.note.create",
      entityType: "crm_note",
      entityId: note.id,
      details: { accountId },
    });

    return Response.json({ note }, { status: 201, headers: NO_STORE_HEADERS });
    });
  } catch (error) {
    return apiErrorResponse(error, "Unable to save note.", "CRM note create", request.headers);
  }
}
