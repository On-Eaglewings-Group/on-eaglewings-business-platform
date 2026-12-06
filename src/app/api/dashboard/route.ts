import { and, asc, count, desc, eq, inArray } from "drizzle-orm";
import { connection } from "next/server";
import { businessSchema, withTenantDatabase } from "@/db/database";
import { requireActiveOrganization } from "@/lib/auth/organization-access";
import {
  NO_STORE_HEADERS,
  apiErrorResponse,
  requireDatabase,
} from "@/lib/api/helpers";

const {
  crmAccounts,
  opportunities,
  clientProjects,
  followUps,
  auditLogs,
} = businessSchema;

const PIPELINE_STAGES = [
  "Prospecting",
  "Qualification",
  "Proposal",
  "Negotiation",
  "Closed Won",
  "Closed Lost",
] as const;

export async function GET(request: Request) {
  await connection();
  try {
    const context = await requireActiveOrganization(request.headers);

    return await withTenantDatabase(context.organizationId, async () => {
      const database = requireDatabase();

      const [
      statusCounts,
      totalResult,
      stageRows,
      recentAccounts,
      activeProjects,
      upcomingFollowUps,
      recentActivity,
    ] = await Promise.all([
      database
        .select({
          status: crmAccounts.accountStatus,
          total: count(),
        })
        .from(crmAccounts)
        .where(eq(crmAccounts.organizationId, context.organizationId))
        .groupBy(crmAccounts.accountStatus),
      database
        .select({ total: count() })
        .from(crmAccounts)
        .where(eq(crmAccounts.organizationId, context.organizationId)),
      database
        .select({
          stage: opportunities.stage,
          value: opportunities.value,
        })
        .from(opportunities)
        .where(eq(opportunities.organizationId, context.organizationId)),
      database
        .select({
          id: crmAccounts.id,
          name: crmAccounts.name,
          accountType: crmAccounts.accountType,
          accountStatus: crmAccounts.accountStatus,
          updatedAt: crmAccounts.updatedAt,
        })
        .from(crmAccounts)
        .where(eq(crmAccounts.organizationId, context.organizationId))
        .orderBy(desc(crmAccounts.updatedAt))
        .limit(5),
      database
        .select({
          id: clientProjects.id,
          projectName: clientProjects.projectName,
          status: clientProjects.status,
          targetEndDate: clientProjects.targetEndDate,
          clientAccountName: crmAccounts.name,
        })
        .from(clientProjects)
        .leftJoin(
          crmAccounts,
          and(
            eq(clientProjects.clientAccountId, crmAccounts.id),
            eq(crmAccounts.organizationId, context.organizationId),
          ),
        )
        .where(
          and(
            eq(clientProjects.organizationId, context.organizationId),
            inArray(clientProjects.status, ["planning", "active", "on_hold"]),
          ),
        )
        .orderBy(desc(clientProjects.updatedAt))
        .limit(5),
      database
        .select({
          id: followUps.id,
          subject: followUps.subject,
          contactName: followUps.contactName,
          type: followUps.type,
          priority: followUps.priority,
          dueDate: followUps.dueDate,
          status: followUps.status,
        })
        .from(followUps)
        .where(
          and(
            eq(followUps.organizationId, context.organizationId),
            eq(followUps.status, "Outstanding"),
          ),
        )
        .orderBy(asc(followUps.dueDate), desc(followUps.createdAt))
        .limit(5),
      database
        .select({
          id: auditLogs.id,
          action: auditLogs.action,
          entityType: auditLogs.entityType,
          entityId: auditLogs.entityId,
          createdAt: auditLogs.createdAt,
        })
        .from(auditLogs)
        .where(eq(auditLogs.organizationId, context.organizationId))
        .orderBy(desc(auditLogs.createdAt))
        .limit(6),
    ]);

    const accounts = {
      total: totalResult[0]?.total ?? 0,
      active: 0,
      prospect: 0,
      inactive: 0,
      archived: 0,
    };
    for (const result of statusCounts) {
      if (result.status === "active") accounts.active = result.total;
      if (result.status === "prospect") accounts.prospect = result.total;
      if (result.status === "inactive") accounts.inactive = result.total;
      if (result.status === "archived") accounts.archived = result.total;
    }

    const stageMap = new Map<string, { count: number; value: number }>();
    for (const stage of PIPELINE_STAGES) {
      stageMap.set(stage, { count: 0, value: 0 });
    }
    for (const row of stageRows) {
      const entry = stageMap.get(row.stage) ?? { count: 0, value: 0 };
      entry.count += 1;
      entry.value += Number(row.value ?? 0);
      stageMap.set(row.stage, entry);
    }

    const pipeline = PIPELINE_STAGES.map((stage) => ({
      stage,
      count: stageMap.get(stage)?.count ?? 0,
      value: stageMap.get(stage)?.value ?? 0,
    }));

    return Response.json(
      {
        ...accounts,
        accounts,
        pipeline,
        recentAccounts,
        activeProjects,
        upcomingFollowUps,
        recentActivity,
      },
      { headers: NO_STORE_HEADERS },
    );
    });
  } catch (error) {
    return apiErrorResponse(
      error,
      "Unable to load dashboard statistics.",
      "Dashboard statistics",
      request.headers,
    );
  }
}
