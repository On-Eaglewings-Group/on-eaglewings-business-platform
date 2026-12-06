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
  params: Promise<{ id: string; contactId: string }>;
};

export async function PATCH(request: Request, { params }: RouteContext) {
  try {
    requireSameOrigin(request);
    const context = await requireActiveOrganization(request.headers);

    return await withTenantDatabase(context.organizationId, async () => {
    const { id, contactId: rawContactId } = await params;
    const accountId = parseUuid(id, "Account ID");
    const contactId = parseUuid(rawContactId, "Contact ID");
    await assertAccountInOrganization(context.organizationId, accountId);

    const body = await parseJsonObject(request, contactAllowedKeys);
    const updates: Partial<typeof crmContacts.$inferInsert> = {};

    const firstName = readStringField(body, "firstName", {
      required: false,
      maxLength: 100,
    });
    if (firstName === null) {
      throw new ApiInputError("firstName cannot be blank.");
    }
    if (firstName !== undefined) updates.firstName = firstName;

    const lastName = readStringField(body, "lastName", { maxLength: 100 });
    if (lastName !== undefined) updates.lastName = lastName;

    const jobTitle = readStringField(body, "jobTitle", { maxLength: 120 });
    if (jobTitle !== undefined) updates.jobTitle = jobTitle;

    const email = readStringField(body, "email", { maxLength: 320 });
    if (email !== undefined) {
      if (email !== null && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        throw new ApiInputError("email is invalid.");
      }
      updates.email = email;
    }

    const telephone = readStringField(body, "telephone", { maxLength: 50 });
    if (telephone !== undefined) updates.telephone = telephone;

    const linkedinUrl = readStringField(body, "linkedinUrl", {
      maxLength: 2048,
    });
    if (linkedinUrl !== undefined) {
      validateOptionalHttpUrl(linkedinUrl, "linkedinUrl");
      updates.linkedinUrl = linkedinUrl;
    }

    const isPrimary = readOptionalBooleanField(body, "isPrimary");
    if (isPrimary !== undefined) updates.isPrimary = isPrimary;

    const notes = readStringField(body, "notes", { maxLength: 5000 });
    if (notes !== undefined) updates.notes = notes;

    if (Object.keys(updates).length === 0) {
      throw new ApiInputError("At least one contact field is required.");
    }

    const database = requireDatabase();
    const contact = await database.transaction(async (tx) => {
      const [existing] = await tx
        .select({ id: crmContacts.id })
        .from(crmContacts)
        .where(
          and(
            eq(crmContacts.id, contactId),
            eq(crmContacts.accountId, accountId),
            eq(crmContacts.organizationId, context.organizationId),
          ),
        )
        .limit(1);
      if (!existing) {
        throw new ApiNotFoundError("Contact not found.");
      }

      if (updates.isPrimary === true) {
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

      const [updated] = await tx
        .update(crmContacts)
        .set({ ...updates, updatedAt: new Date() })
        .where(
          and(
            eq(crmContacts.id, contactId),
            eq(crmContacts.accountId, accountId),
            eq(crmContacts.organizationId, context.organizationId),
          ),
        )
        .returning();
      return updated;
    });

    await recordAuditLog({
      organizationId: context.organizationId,
      authUserId: context.userId,
      action: "crm.contact.update",
      entityType: "crm_contact",
      entityId: contact.id,
      details: { accountId },
    });

    return Response.json({ contact }, { headers: NO_STORE_HEADERS });
    });
  } catch (error) {
    return apiErrorResponse(error, "Unable to update contact.", "CRM contact update", request.headers);
  }
}

export async function DELETE(request: Request, { params }: RouteContext) {
  try {
    requireSameOrigin(request);
    const context = await requireActiveOrganization(request.headers);

    return await withTenantDatabase(context.organizationId, async () => {
    const { id, contactId: rawContactId } = await params;
    const accountId = parseUuid(id, "Account ID");
    const contactId = parseUuid(rawContactId, "Contact ID");
    await assertAccountInOrganization(context.organizationId, accountId);

    const database = requireDatabase();
    const [deleted] = await database
      .delete(crmContacts)
      .where(
        and(
          eq(crmContacts.id, contactId),
          eq(crmContacts.accountId, accountId),
          eq(crmContacts.organizationId, context.organizationId),
        ),
      )
      .returning({ id: crmContacts.id });

    if (!deleted) {
      throw new ApiNotFoundError("Contact not found.");
    }

    await recordAuditLog({
      organizationId: context.organizationId,
      authUserId: context.userId,
      action: "crm.contact.delete",
      entityType: "crm_contact",
      entityId: contactId,
      details: { accountId },
    });

    return Response.json({ deleted: true }, { headers: NO_STORE_HEADERS });
    });
  } catch (error) {
    return apiErrorResponse(error, "Unable to delete contact.", "CRM contact delete", request.headers);
  }
}
