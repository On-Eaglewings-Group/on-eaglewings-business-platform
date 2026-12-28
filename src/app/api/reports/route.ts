import { and, eq, gte, lte } from "drizzle-orm";
import { connection } from "next/server";
import { businessSchema, withTenantDatabase } from "@/db/database";
import { requireActiveOrganization } from "@/lib/auth/organization-access";
import { aggregateCurrencyTotals } from "@/lib/finance/currency-totals";
import {
  ApiInputError,
  NO_STORE_HEADERS,
  apiErrorResponse,
  requireDatabase,
} from "@/lib/api/helpers";

const { crmAccounts, opportunities, clientProjects, followUps } = businessSchema;
const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;
const PIPELINE_STAGES = [
  "Prospecting",
  "Qualification",
  "Proposal",
  "Negotiation",
  "Closed Won",
  "Closed Lost",
] as const;

function buildMonthList(fromMonth: string, toMonth: string): string[] {
  const [fromY, fromM] = fromMonth.split("-").map(Number);
  const [toY, toM] = toMonth.split("-").map(Number);
  const months: string[] = [];
  let y = fromY;
  let m = fromM;
  while (y < toY || (y === toY && m <= toM)) {
    months.push(`${y}-${String(m).padStart(2, "0")}`);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
    if (months.length > 36) {
      throw new ApiInputError("Date range cannot exceed 36 months.");
    }
  }
  return months;
}

function getMonthKey(date: Date): string {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

function formatMonthLabel(monthKey: string): string {
  const [y, m] = monthKey.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-GB", {
    month: "short",
    year: "2-digit",
    timeZone: "UTC",
  });
}

export async function GET(request: Request) {
  await connection();
  try {
    const context = await requireActiveOrganization(request.headers);

    return await withTenantDatabase(context.organizationId, async () => {
    const database = requireDatabase();

    const now = new Date();
    const defaultTo = getMonthKey(now);
    const sixMonthsAgo = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 5, 1),
    );
    const defaultFrom = getMonthKey(sixMonthsAgo);

    const url = new URL(request.url);
    const fromMonth = url.searchParams.get("from") || defaultFrom;
    const toMonth = url.searchParams.get("to") || defaultTo;

    if (!MONTH_PATTERN.test(fromMonth) || !MONTH_PATTERN.test(toMonth)) {
      throw new ApiInputError("from and to must use YYYY-MM format.");
    }
    if (fromMonth > toMonth) {
      throw new ApiInputError("Start month must be earlier than or equal to end month.");
    }

    const months = buildMonthList(fromMonth, toMonth);
    const rangeStart = new Date(`${fromMonth}-01T00:00:00.000Z`);
    const [toY, toM] = toMonth.split("-").map(Number);
    const rangeEnd = new Date(Date.UTC(toY, toM, 0, 23, 59, 59, 999));

    const [accountRows, opportunityRows, projectRows, followUpRows] =
      await Promise.all([
        database
          .select({ createdAt: crmAccounts.createdAt })
          .from(crmAccounts)
          .where(
            and(
              eq(crmAccounts.organizationId, context.organizationId),
              gte(crmAccounts.createdAt, rangeStart),
              lte(crmAccounts.createdAt, rangeEnd),
            ),
          ),
        database
          .select({
            stage: opportunities.stage,
            value: opportunities.value,
            actualRevenue: opportunities.actualRevenue,
            currency: opportunities.currency,
            createdAt: opportunities.createdAt,
          })
          .from(opportunities)
          .where(eq(opportunities.organizationId, context.organizationId)),
        database
          .select({
            status: clientProjects.status,
            actualExpense: clientProjects.actualExpense,
            currency: clientProjects.currency,
            createdAt: clientProjects.createdAt,
            completedAt: clientProjects.completedAt,
          })
          .from(clientProjects)
          .where(eq(clientProjects.organizationId, context.organizationId)),
        database
          .select({
            status: followUps.status,
            completedAt: followUps.completedAt,
          })
          .from(followUps)
          .where(eq(followUps.organizationId, context.organizationId)),
      ]);

    const buckets = new Map<
      string,
      {
        month: string;
        label: string;
        newAccounts: number;
        pipelineValueByCurrency: Record<string, number>;
        projectsCreated: number;
        completedProjects: number;
      }
    >();
    for (const month of months) {
      buckets.set(month, {
        month,
        label: formatMonthLabel(month),
        newAccounts: 0,
        pipelineValueByCurrency: {},
        projectsCreated: 0,
        completedProjects: 0,
      });
    }

    for (const row of accountRows) {
      const bucket = buckets.get(getMonthKey(row.createdAt));
      if (bucket) bucket.newAccounts += 1;
    }

    const stageStats = new Map<string, { count: number; valueByCurrency: Record<string, number> }>();
    for (const stage of PIPELINE_STAGES) {
      stageStats.set(stage, { count: 0, valueByCurrency: {} });
    }

    const openPipelineValueByCurrency: Record<string, number> = {};
    for (const row of opportunityRows) {
      const val = Number(row.value ?? 0);
      const currency = row.currency || "GBP";
      const stageEntry = stageStats.get(row.stage) ?? { count: 0, valueByCurrency: {} };
      stageEntry.count += 1;
      stageEntry.valueByCurrency[currency] = (stageEntry.valueByCurrency[currency] ?? 0) + val;
      stageStats.set(row.stage, stageEntry);

      if (row.stage !== "Closed Won" && row.stage !== "Closed Lost") {
        openPipelineValueByCurrency[currency] = (openPipelineValueByCurrency[currency] ?? 0) + val;
      }
      if (row.createdAt >= rangeStart && row.createdAt <= rangeEnd) {
        const bucket = buckets.get(getMonthKey(row.createdAt));
        if (bucket) {
          bucket.pipelineValueByCurrency[currency] =
            (bucket.pipelineValueByCurrency[currency] ?? 0) + val;
        }
      }
    }

    for (const row of projectRows) {
      if (row.createdAt >= rangeStart && row.createdAt <= rangeEnd) {
        const bucket = buckets.get(getMonthKey(row.createdAt));
        if (bucket) bucket.projectsCreated += 1;
      }
      if (
        row.completedAt &&
        row.completedAt >= rangeStart &&
        row.completedAt <= rangeEnd
      ) {
        const bucket = buckets.get(getMonthKey(row.completedAt));
        if (bucket) bucket.completedProjects += 1;
      }
    }

    const completedFollowUps = followUpRows.filter(
      (f) => f.status === "Completed",
    ).length;
    const actualRevenueByCurrency = aggregateCurrencyTotals(
      opportunityRows.map((row) => ({ amount: row.actualRevenue, currency: row.currency })),
    );
    const actualExpensesByCurrency = aggregateCurrencyTotals(
      projectRows.map((row) => ({ amount: row.actualExpense, currency: row.currency })),
    );

    return Response.json(
      {
        fromMonth,
        toMonth,
        monthly: Array.from(buckets.values()),
        pipelineStages: PIPELINE_STAGES.map((stage) => ({
          name: stage,
          count: stageStats.get(stage)?.count ?? 0,
          valueByCurrency: stageStats.get(stage)?.valueByCurrency ?? {},
        })),
        summary: {
          totalNewAccounts: accountRows.length,
          openPipelineValueByCurrency,
          actualRevenueByCurrency,
          actualExpensesByCurrency,
          totalProjects: projectRows.length,
          completedFollowUps,
        },
      },
      { headers: NO_STORE_HEADERS },
    );
    });
  } catch (error) {
    return apiErrorResponse(error, "Unable to generate report.", "Reports", request.headers);
  }
}
