import { and, count, desc, eq, ilike, or, type SQL } from "drizzle-orm";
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
  isUuid,
  parseJsonObject,
  readEnumField,
  readOptionalTimestamp,
  readStringField,
  recordAuditLog,
  requireDatabase,
} from "@/lib/api/helpers";

const { followUps: followUpTable, crmAccounts } = businessSchema;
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

function isOneOf<T extends string>(
  value: string,
  allowed: readonly T[],
): value is T {
  return allowed.includes(value as T);
}

export async function GET(request: Request) {
  await connection();
  try {
    const context = await requireActiveOrganization(request.headers);

    return await withTenantDatabase(context.organizationId, async () => {
    const database = requireDatabase();

    const url = new URL(request.url);
    const search = url.searchParams.get("search")?.trim() ?? "";
    const status = url.searchParams.get("status") ?? "";
    const priority = url.searchParams.get("priority") ?? "";
    const accountId = url.searchParams.get("accountId");

    if (search.length > 100) {
      throw new ApiInputError("search is too long.");
    }
    if (status && status !== "All" && !isOneOf(status, allowedStatuses)) {
      throw new ApiInputError("status is invalid.");
    }
    if (priority && priority !== "All" && !isOneOf(priority, allowedPriorities)) {
      throw new ApiInputError("priority is invalid.");
    }
    if (accountId && !isUuid(accountId)) {
      throw new ApiInputError("accountId is invalid.");
    }

    const conditions: SQL[] = [
      eq(followUpTable.organizationId, context.organizationId),
    ];

    if (search) {
      const pattern = `%${search}%`;
      conditions.push(
        or(
          ilike(followUpTable.subject, pattern),
          ilike(followUpTable.contactName, pattern),
          ilike(followUpTable.description, pattern),
          ilike(crmAccounts.name, pattern),
        )!,
      );
    }
    if (status && status !== "All") {
      conditions.push(eq(followUpTable.status, status));
    }
    if (priority && priority !== "All") {
      conditions.push(eq(followUpTable.priority, priority));
    }
    if (accountId) {
      conditions.push(eq(followUpTable.accountId, accountId));
    }

    const where = and(...conditions);
    const [rows, totalCount] = await Promise.all([
      database
        .select({
          id: followUpTable.id,
          accountId: followUpTable.accountId,
          accountName: crmAccounts.name,
          contactName: followUpTable.contactName,
          type: followUpTable.type,
          subject: followUpTable.subject,
          description: followUpTable.description,
          dueDate: followUpTable.dueDate,
          priority: followUpTable.priority,
          status: followUpTable.status,
          completedAt: followUpTable.completedAt,
          createdAt: followUpTable.createdAt,
          updatedAt: followUpTable.updatedAt,
        })
        .from(followUpTable)
        .leftJoin(
          crmAccounts,
          and(
            eq(followUpTable.accountId, crmAccounts.id),
            eq(crmAccounts.organizationId, context.organizationId),
          ),
        )
        .where(where)
        .orderBy(desc(followUpTable.dueDate), desc(followUpTable.createdAt))
        .limit(100),
      database
        .select({ total: count() })
        .from(followUpTable)
        .leftJoin(
          crmAccounts,
          and(
            eq(followUpTable.accountId, crmAccounts.id),
            eq(crmAccounts.organizationId, context.organizationId),
          ),
        )
        .where(where),
    ]);

    return Response.json(
      { followUps: rows, total: totalCount[0]?.total ?? 0 },
      { headers: NO_STORE_HEADERS },
    );
    });
  } catch (error) {
    return apiErrorResponse(error, "Unable to load follow-ups.", "Follow-up listing", request.headers);
  }
}

export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    const context = await requireActiveOrganization(request.headers);

    return await withTenantDatabase(context.organizationId, async () => {
    const body = await parseJsonObject(request, allowedKeys);

    const subject = readStringField(body, "subject", {
      required: true,
      maxLength: 200,
    })!;
    const contactName = readStringField(body, "contactName", {
      required: true,
      maxLength: 120,
    })!;

    const accountIdRaw = readStringField(body, "accountId", { maxLength: 36 });
    let accountId: string | null = null;
    if (accountIdRaw) {
      if (!isUuid(accountIdRaw)) throw new ApiInputError("accountId is invalid.");
      await assertAccountInOrganization(context.organizationId, accountIdRaw);
      accountId = accountIdRaw;
    }

    const type = readEnumField(body, "type", allowedTypes, false) ?? "Call";
    const priority =
      readEnumField(body, "priority", allowedPriorities, false) ?? "Normal";
    const status =
      readEnumField(body, "status", allowedStatuses, false) ?? "Outstanding";
    const description =
      readStringField(body, "description", { maxLength: 5000 }) ?? null;
    const dueDate = readOptionalTimestamp(body, "dueDate") ?? null;

    const database = requireDatabase();
    const [created] = await database
      .insert(followUpTable)
      .values({
        organizationId: context.organizationId,
        accountId,
        contactName,
        type,
        subject,
        description,
        dueDate,
        priority,
        status,
        completedAt: status === "Completed" ? new Date() : null,
      })
      .returning();

    await recordAuditLog({
      organizationId: context.organizationId,
      authUserId: context.userId,
      action: "follow_up.create",
      entityType: "follow_up",
      entityId: created.id,
      details: { subject, priority },
    });

    return Response.json(
      { followUp: created },
      { status: 201, headers: NO_STORE_HEADERS },
    );
    });
  } catch (error) {
    return apiErrorResponse(
      error,
      "Unable to create follow-up.",
      "Follow-up create",
      request.headers,
    );
  }
}
