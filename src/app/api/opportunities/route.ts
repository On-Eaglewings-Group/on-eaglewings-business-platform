import {
  and,
  count,
  desc,
  eq,
  ilike,
  or,
  type SQL,
} from "drizzle-orm";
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
  assertDivisionInOrganization,
  isUuid,
  parseJsonObject,
  readEnumField,
  readOptionalDateString,
  readOptionalNumberField,
  readOptionalTimestamp,
  readStringField,
  recordAuditLog,
  requireDatabase,
  resolveActorAppUserId,
} from "@/lib/api/helpers";

const { opportunities: opportunityTable, crmAccounts, divisions } = businessSchema;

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

function isAllowedStage(value: string): value is (typeof allowedStages)[number] {
  return allowedStages.includes(value as (typeof allowedStages)[number]);
}

export async function GET(request: Request) {
  await connection();
  try {
    const context = await requireActiveOrganization(request.headers);

    return await withTenantDatabase(context.organizationId, async () => {
    const database = requireDatabase();

    const url = new URL(request.url);
    const search = url.searchParams.get("search")?.trim() ?? "";
    const stage = url.searchParams.get("stage") ?? "";
    const accountId = url.searchParams.get("accountId");
    const divisionId = url.searchParams.get("divisionId");

    if (search.length > 100) {
      throw new ApiInputError("search is too long.");
    }
    if (stage && stage !== "All" && !isAllowedStage(stage)) {
      throw new ApiInputError("stage is invalid.");
    }
    if (accountId && !isUuid(accountId)) {
      throw new ApiInputError("accountId is invalid.");
    }
    if (divisionId && !isUuid(divisionId)) {
      throw new ApiInputError("divisionId is invalid.");
    }

    const conditions: SQL[] = [
      eq(opportunityTable.organizationId, context.organizationId),
    ];
    if (search) {
      const pattern = `%${search}%`;
      conditions.push(
        or(
          ilike(opportunityTable.title, pattern),
          ilike(opportunityTable.source, pattern),
          ilike(opportunityTable.nextAction, pattern),
          ilike(crmAccounts.name, pattern),
        )!,
      );
    }
    if (stage && stage !== "All") {
      conditions.push(eq(opportunityTable.stage, stage));
    }
    if (accountId) conditions.push(eq(opportunityTable.accountId, accountId));
    if (divisionId) conditions.push(eq(opportunityTable.divisionId, divisionId));

    const where = and(...conditions);
    const [rows, totalResult] = await Promise.all([
      database
        .select({
          id: opportunityTable.id,
          title: opportunityTable.title,
          accountId: opportunityTable.accountId,
          accountName: crmAccounts.name,
          divisionId: opportunityTable.divisionId,
          divisionName: divisions.name,
          value: opportunityTable.value,
          actualRevenue: opportunityTable.actualRevenue,
          currency: opportunityTable.currency,
          stage: opportunityTable.stage,
          probability: opportunityTable.probability,
          expectedCloseDate: opportunityTable.expectedCloseDate,
          source: opportunityTable.source,
          nextAction: opportunityTable.nextAction,
          followUpDate: opportunityTable.followUpDate,
          createdAt: opportunityTable.createdAt,
          updatedAt: opportunityTable.updatedAt,
        })
        .from(opportunityTable)
        .leftJoin(
          crmAccounts,
          and(
            eq(opportunityTable.accountId, crmAccounts.id),
            eq(crmAccounts.organizationId, context.organizationId),
          ),
        )
        .leftJoin(
          divisions,
          and(
            eq(opportunityTable.divisionId, divisions.id),
            eq(divisions.organizationId, context.organizationId),
          ),
        )
        .where(where)
        .orderBy(desc(opportunityTable.updatedAt))
        .limit(100),
      database
        .select({ total: count() })
        .from(opportunityTable)
        .leftJoin(
          crmAccounts,
          and(
            eq(opportunityTable.accountId, crmAccounts.id),
            eq(crmAccounts.organizationId, context.organizationId),
          ),
        )
        .where(where),
    ]);

    return Response.json(
      { opportunities: rows, total: totalResult[0]?.total ?? 0 },
      { headers: NO_STORE_HEADERS },
    );
    });
  } catch (error) {
    return apiErrorResponse(
      error,
      "Unable to load opportunities.",
      "Opportunity listing",
      request.headers,
    );
  }
}

export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    const context = await requireActiveOrganization(request.headers);

    return await withTenantDatabase(context.organizationId, async () => {
    const body = await parseJsonObject(request, allowedKeys);

    const title = readStringField(body, "title", {
      required: true,
      maxLength: 200,
    })!;

    const accountIdRaw = readStringField(body, "accountId", { maxLength: 36 });
    let accountId: string | null = null;
    if (accountIdRaw) {
      if (!isUuid(accountIdRaw)) throw new ApiInputError("accountId is invalid.");
      await assertAccountInOrganization(context.organizationId, accountIdRaw);
      accountId = accountIdRaw;
    }

    const divisionIdRaw = readStringField(body, "divisionId", { maxLength: 36 });
    let divisionId: string | null = null;
    if (divisionIdRaw) {
      if (!isUuid(divisionIdRaw)) throw new ApiInputError("divisionId is invalid.");
      await assertDivisionInOrganization(context.organizationId, divisionIdRaw);
      divisionId = divisionIdRaw;
    }

    const valueNum = readOptionalNumberField(body, "value", { min: 0 });
    const actualRevenueNum = readOptionalNumberField(body, "actualRevenue", { min: 0 });
    const currencyRaw = readStringField(body, "currency", { maxLength: 3 });
    const currency = currencyRaw ? currencyRaw.toUpperCase() : "GBP";
    if (currency && !/^[A-Z]{3}$/.test(currency)) {
      throw new ApiInputError("currency must be a 3-letter uppercase ISO code.");
    }

    const stage =
      readEnumField(body, "stage", allowedStages, false) ?? "Prospecting";
    const probabilityNum = readOptionalNumberField(body, "probability", {
      min: 0,
      max: 100,
    });
    const expectedCloseDate =
      readOptionalDateString(body, "expectedCloseDate") ?? null;
    const source = readStringField(body, "source", { maxLength: 100 }) ?? null;
    const nextAction =
      readStringField(body, "nextAction", { maxLength: 2000 }) ?? null;
    const followUpDate = readOptionalTimestamp(body, "followUpDate") ?? null;

    const database = requireDatabase();
    const ownerId = await resolveActorAppUserId(context.userId);
    const [created] = await database
      .insert(opportunityTable)
      .values({
        organizationId: context.organizationId,
        accountId,
        divisionId,
        title,
        value: valueNum !== undefined && valueNum !== null ? String(valueNum) : null,
        actualRevenue:
          actualRevenueNum !== undefined && actualRevenueNum !== null
            ? String(actualRevenueNum)
            : null,
        currency,
        stage,
        probability:
          probabilityNum !== undefined && probabilityNum !== null
            ? String(probabilityNum)
            : "0",
        expectedCloseDate,
        source,
        ownerId,
        nextAction,
        followUpDate,
      })
      .returning();

    await recordAuditLog({
      organizationId: context.organizationId,
      authUserId: context.userId,
      action: "opportunity.create",
      entityType: "opportunity",
      entityId: created.id,
      details: { title, stage },
    });

    return Response.json(
      { opportunity: created },
      { status: 201, headers: NO_STORE_HEADERS },
    );
    });
  } catch (error) {
    return apiErrorResponse(
      error,
      "Unable to create opportunity.",
      "Opportunity create",
      request.headers,
    );
  }
}
