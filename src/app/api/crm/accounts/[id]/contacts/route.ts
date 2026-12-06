import { and, desc, eq } from "drizzle-orm";
import { connection } from "next/server";
import { businessSchema, withTenantDatabase } from "@/db/database";
import {
  requireActiveOrganization,
  requireSameOrigin,
} from "@/lib/auth/organization-access";
import {
  ApiInputError,
  NO_STORE_HEADERS,
  apiErrorResponse,
  assertAccountInOrganization,
  parseJsonObject,
  parseUuid,
  readOptionalBooleanField,
  readStringField,
  recordAuditLog,
  requireDatabase,
  validateOptionalHttpUrl,
} from "@/lib/api/helpers";

const { crmContacts } = businessSchema;

const contactAllowedKeys = new Set([
  "firstName",
  "lastName",
  "jobTitle",
  "email",
  "telephone",
  "linkedinUrl",
  "isPrimary",
  "notes",
]);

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
    const contacts = await database
      .select()
      .from(crmContacts)
      .where(
        and(
          eq(crmContacts.accountId, accountId),
          eq(crmContacts.organizationId, context.organizationId),
        ),
      )
      .orderBy(desc(crmContacts.isPrimary), desc(crmContacts.createdAt));

    return Response.json({ contacts }, { headers: NO_STORE_HEADERS });
    });
  } catch (error) {
    return apiErrorResponse(error, "Unable to load contacts.", "CRM contacts list", request.headers);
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

    const body = await parseJsonObject(request, contactAllowedKeys);
    const firstName = readStringField(body, "firstName", {
      required: true,
      maxLength: 100,
    })!;
    const lastName = readStringField(body, "lastName", { maxLength: 100 }) ?? null;
    const jobTitle = readStringField(body, "jobTitle", { maxLength: 120 }) ?? null;
    const email = readStringField(body, "email", { maxLength: 320 }) ?? null;
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new ApiInputError("email is invalid.");
    }
    const telephone = readStringField(body, "telephone", { maxLength: 50 }) ?? null;
    const linkedinUrl =
      readStringField(body, "linkedinUrl", { maxLength: 2048 }) ?? null;
    validateOptionalHttpUrl(linkedinUrl, "linkedinUrl");
    const isPrimary = readOptionalBooleanField(body, "isPrimary") ?? false;
    const notes = readStringField(body, "notes", { maxLength: 5000 }) ?? null;

    const database = requireDatabase();
    const contact = await database.transaction(async (tx) => {
      if (isPrimary) {
        await tx
          .update(crmContacts)
          .set({ isPrimary: false, updatedAt: new Date() })
          .where(
            and(
              eq(crmContacts.accountId, accountId),
              eq(crmContacts.organizationId, context.organizationId),
              eq(crmContacts.isPrimary, true),
            ),
          );
      }

      const [created] = await tx
        .insert(crmContacts)
        .values({
          organizationId: context.organizationId,
          accountId,
          firstName,
          lastName,
          jobTitle,
          email,
          telephone,
          linkedinUrl,
          isPrimary,
          notes,
        })
        .returning();
      return created;
    });

    await recordAuditLog({
      organizationId: context.organizationId,
      authUserId: context.userId,
      action: "crm.contact.create",
      entityType: "crm_contact",
      entityId: contact.id,
      details: { accountId },
    });

    return Response.json(
      { contact },
      { status: 201, headers: NO_STORE_HEADERS },
    );
    });
  } catch (error) {
    return apiErrorResponse(error, "Unable to create contact.", "CRM contact create", request.headers);
  }
}
