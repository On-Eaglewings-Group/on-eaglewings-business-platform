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
  assertDivisionInOrganization,
  isUuid,
  parseJsonObject,
  readEnumField,
  readOptionalDateString,
  readOptionalNumberField,
  readStringField,
  recordAuditLog,
  requireDatabase,
  resolveActorAppUserId,
} from "@/lib/api/helpers";

const { clientProjects, crmAccounts, divisions } = businessSchema;
const allowedStatuses = [
  "planning",
  "active",
  "on_hold",
  "completed",
  "cancelled",
] as const;

const allowedKeys = new Set([
  "clientAccountId",
  "responsibleDivisionId",
  "projectName",
  "clientBrandName",
  "description",
  "serviceCategory",
  "status",
  "startDate",
  "targetEndDate",
  "contractValue",
  "currency",
]);

function isAllowedStatus(
  value: string,
): value is (typeof allowedStatuses)[number] {
  return allowedStatuses.includes(value as (typeof allowedStatuses)[number]);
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

    if (search.length > 100) {
      throw new ApiInputError("search is too long.");
    }
    if (status && status !== "all" && !isAllowedStatus(status)) {
      throw new ApiInputError("status is invalid.");
    }

    const conditions: SQL[] = [
      eq(clientProjects.organizationId, context.organizationId),
    ];
    if (search) {
      const pattern = `%${search}%`;
      conditions.push(
        or(
          ilike(clientProjects.projectName, pattern),
          ilike(clientProjects.clientBrandName, pattern),
          ilike(clientProjects.serviceCategory, pattern),
          ilike(crmAccounts.name, pattern),
        )!,
      );
    }
    if (status && status !== "all") {
      conditions.push(eq(clientProjects.status, status));
    }

    const where = and(...conditions);
    const [rows, totalResult] = await Promise.all([
      database
        .select({
          id: clientProjects.id,
          clientAccountId: clientProjects.clientAccountId,
          clientAccountName: crmAccounts.name,
          responsibleDivisionId: clientProjects.responsibleDivisionId,
          responsibleDivisionName: divisions.name,
          projectName: clientProjects.projectName,
          clientBrandName: clientProjects.clientBrandName,
          description: clientProjects.description,
          serviceCategory: clientProjects.serviceCategory,
          status: clientProjects.status,
          startDate: clientProjects.startDate,
          targetEndDate: clientProjects.targetEndDate,
          completedAt: clientProjects.completedAt,
          contractValue: clientProjects.contractValue,
          currency: clientProjects.currency,
          createdAt: clientProjects.createdAt,
          updatedAt: clientProjects.updatedAt,
        })
        .from(clientProjects)
        .leftJoin(
          crmAccounts,
          and(
            eq(clientProjects.clientAccountId, crmAccounts.id),
            eq(crmAccounts.organizationId, context.organizationId),
          ),
        )
        .leftJoin(
          divisions,
          and(
            eq(clientProjects.responsibleDivisionId, divisions.id),
            eq(divisions.organizationId, context.organizationId),
          ),
        )
        .where(where)
        .orderBy(desc(clientProjects.updatedAt))
        .limit(100),
      database
        .select({ total: count() })
        .from(clientProjects)
        .leftJoin(
          crmAccounts,
          and(
            eq(clientProjects.clientAccountId, crmAccounts.id),
            eq(crmAccounts.organizationId, context.organizationId),
          ),
        )
        .where(where),
    ]);

    return Response.json(
      { projects: rows, total: totalResult[0]?.total ?? 0 },
      { headers: NO_STORE_HEADERS },
    );
    });
  } catch (error) {
    return apiErrorResponse(error, "Unable to load projects.", "Projects list", request.headers);
  }
}

export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    const context = await requireActiveOrganization(request.headers);

    return await withTenantDatabase(context.organizationId, async () => {
    const body = await parseJsonObject(request, allowedKeys);

    const projectName = readStringField(body, "projectName", {
      required: true,
      maxLength: 200,
    })!;
    const clientAccountId = readStringField(body, "clientAccountId", {
      required: true,
      maxLength: 36,
    })!;
    if (!isUuid(clientAccountId)) {
      throw new ApiInputError("clientAccountId is invalid.");
    }
    await assertAccountInOrganization(context.organizationId, clientAccountId);

    const divisionRaw = readStringField(body, "responsibleDivisionId", {
      maxLength: 36,
    });
    let responsibleDivisionId: string | null = null;
    if (divisionRaw) {
      if (!isUuid(divisionRaw)) {
        throw new ApiInputError("responsibleDivisionId is invalid.");
      }
      await assertDivisionInOrganization(context.organizationId, divisionRaw);
      responsibleDivisionId = divisionRaw;
    }

    const clientBrandName =
      readStringField(body, "clientBrandName", { maxLength: 200 }) ?? null;
    const description =
      readStringField(body, "description", { maxLength: 5000 }) ?? null;
    const serviceCategory =
      readStringField(body, "serviceCategory", { maxLength: 100 }) ?? null;
    const status =
      readEnumField(body, "status", allowedStatuses, false) ?? "planning";

    const startDateStr = readOptionalDateString(body, "startDate");
    const targetEndDateStr = readOptionalDateString(body, "targetEndDate");
    if (startDateStr && targetEndDateStr && targetEndDateStr < startDateStr) {
      throw new ApiInputError("targetEndDate cannot precede startDate.");
    }

    const contractValue = readOptionalNumberField(body, "contractValue", {
      min: 0,
    });
    const currencyRaw = readStringField(body, "currency", { maxLength: 3 });
    const currency = currencyRaw ? currencyRaw.toUpperCase() : "GBP";
    if (currency && !/^[A-Z]{3}$/.test(currency)) {
      throw new ApiInputError("currency must be a 3-letter uppercase ISO code.");
    }

    const database = requireDatabase();
    const createdBy = await resolveActorAppUserId(context.userId);
    const [project] = await database
      .insert(clientProjects)
      .values({
        organizationId: context.organizationId,
        clientAccountId,
        responsibleDivisionId,
        projectName,
        clientBrandName,
        description,
        serviceCategory,
        status,
        startDate: startDateStr ? new Date(`${startDateStr}T00:00:00Z`) : null,
        targetEndDate: targetEndDateStr
          ? new Date(`${targetEndDateStr}T00:00:00Z`)
          : null,
        completedAt: status === "completed" ? new Date() : null,
        contractValue:
          contractValue !== undefined && contractValue !== null
            ? String(contractValue)
            : null,
        currency,
        createdBy,
      })
      .returning();

    await recordAuditLog({
      organizationId: context.organizationId,
      authUserId: context.userId,
      action: "project.create",
      entityType: "client_project",
      entityId: project.id,
      details: { projectName, status },
    });

    return Response.json(
      { project },
      { status: 201, headers: NO_STORE_HEADERS },
    );
    });
  } catch (error) {
    return apiErrorResponse(error, "Unable to create project.", "Project create", request.headers);
  }
}
