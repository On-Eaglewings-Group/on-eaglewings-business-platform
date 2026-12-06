import { and, asc, count, eq, ilike, or, type SQL } from "drizzle-orm";
import { connection } from "next/server";
import { businessSchema, withTenantDatabase } from "@/db/database";
import {
  requireActiveOrganization,
  requireSameOrigin,
} from "@/lib/auth/organization-access";
import {
  ApiConflictError,
  ApiInputError,
  NO_STORE_HEADERS,
  apiErrorResponse,
  parseJsonObject,
  readOptionalBooleanField,
  readStringField,
  recordAuditLog,
  requireDatabase,
} from "@/lib/api/helpers";

const { divisions, clientProjects, opportunities } = businessSchema;
const SLUG_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const allowedKeys = new Set(["name", "slug", "description", "isActive"]);

function slugify(name: string): string {
  return name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export async function GET(request: Request) {
  await connection();
  try {
    const context = await requireActiveOrganization(request.headers);

    return await withTenantDatabase(context.organizationId, async () => {
    const database = requireDatabase();

    const url = new URL(request.url);
    const search = url.searchParams.get("search")?.trim() ?? "";
    const status = url.searchParams.get("status") ?? "all";

    if (search.length > 100) {
      throw new ApiInputError("search is too long.");
    }
    if (status !== "all" && status !== "active" && status !== "inactive") {
      throw new ApiInputError("status is invalid.");
    }

    const conditions: SQL[] = [
      eq(divisions.organizationId, context.organizationId),
    ];
    if (search) {
      const pattern = `%${search}%`;
      conditions.push(
        or(
          ilike(divisions.name, pattern),
          ilike(divisions.slug, pattern),
          ilike(divisions.description, pattern),
        )!,
      );
    }
    if (status === "active") conditions.push(eq(divisions.isActive, true));
    if (status === "inactive") conditions.push(eq(divisions.isActive, false));

    const [rows, projectCounts, opportunityCounts] = await Promise.all([
      database
        .select()
        .from(divisions)
        .where(and(...conditions))
        .orderBy(asc(divisions.name)),
      database
        .select({
          divisionId: clientProjects.responsibleDivisionId,
          total: count(),
        })
        .from(clientProjects)
        .where(eq(clientProjects.organizationId, context.organizationId))
        .groupBy(clientProjects.responsibleDivisionId),
      database
        .select({
          divisionId: opportunities.divisionId,
          total: count(),
        })
        .from(opportunities)
        .where(eq(opportunities.organizationId, context.organizationId))
        .groupBy(opportunities.divisionId),
    ]);

    const projectMap = new Map<string, number>();
    for (const row of projectCounts) {
      if (row.divisionId) projectMap.set(row.divisionId, row.total);
    }
    const opportunityMap = new Map<string, number>();
    for (const row of opportunityCounts) {
      if (row.divisionId) opportunityMap.set(row.divisionId, row.total);
    }

    const enriched = rows.map((row) => ({
      ...row,
      projectCount: projectMap.get(row.id) ?? 0,
      opportunityCount: opportunityMap.get(row.id) ?? 0,
    }));

    return Response.json({ divisions: enriched }, { headers: NO_STORE_HEADERS });
    });
  } catch (error) {
    return apiErrorResponse(error, "Unable to load divisions.", "Divisions list", request.headers);
  }
}

export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    const context = await requireActiveOrganization(request.headers, "admin");

    return await withTenantDatabase(context.organizationId, async () => {
    const body = await parseJsonObject(request, allowedKeys);

    const name = readStringField(body, "name", {
      required: true,
      maxLength: 120,
    })!;
    const rawSlug = readStringField(body, "slug", { maxLength: 140 });
    const slug = rawSlug ? rawSlug.toLowerCase() : slugify(name);
    if (!slug || !SLUG_PATTERN.test(slug)) {
      throw new ApiInputError(
        "slug must contain lowercase letters, numbers, and hyphens only.",
      );
    }
    const description =
      readStringField(body, "description", { maxLength: 5000 }) ?? null;
    const isActive = readOptionalBooleanField(body, "isActive") ?? true;

    const database = requireDatabase();
    const [existingSlug] = await database
      .select({ id: divisions.id })
      .from(divisions)
      .where(eq(divisions.slug, slug))
      .limit(1);
    if (existingSlug) {
      throw new ApiConflictError("A division with this slug already exists.");
    }

    const [division] = await database
      .insert(divisions)
      .values({
        organizationId: context.organizationId,
        name,
        slug,
        description,
        isActive,
      })
      .returning();

    await recordAuditLog({
      organizationId: context.organizationId,
      authUserId: context.userId,
      action: "division.create",
      entityType: "division",
      entityId: division.id,
      details: { name, slug },
    });

    return Response.json(
      { division },
      { status: 201, headers: NO_STORE_HEADERS },
    );
    });
  } catch (error) {
    return apiErrorResponse(error, "Unable to create division.", "Division create", request.headers);
  }
}
