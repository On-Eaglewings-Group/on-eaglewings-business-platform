import "server-only";
import { and, eq } from "drizzle-orm";
import {
  businessSchema,
  db,
  getActiveTenantDatabase,
  type TenantDatabase,
  withTenantDatabase,
} from "@/db/database";
import { OrganizationAccessError } from "@/lib/auth/organization-access";
import { logError } from "@/lib/observability/logger";
import { readBoundedRequestBody, RequestBodyError } from "@/lib/crm/request-body";
import {
  ApiConflictError,
  ApiInputError,
  ApiNotFoundError,
} from "./validation";

export * from "./validation";

export const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;
const MAX_REQUEST_BODY_BYTES = 20_000;

/**
 * Returns the tenant-scoped database handle for the current request. Fails
 * closed (503) when no verified organisation context is active, so a protected
 * query can never run without the transaction-local RLS context.
 */
export function requireDatabase(): TenantDatabase {
  const database = getActiveTenantDatabase();
  if (!database) {
    throw new OrganizationAccessError(
      "The organization database context is unavailable.",
      503,
    );
  }
  return database;
}

/**
 * Returns the process-wide database handle. Only for access to tables that are
 * not protected by row-level security (Better Auth tables and shared reference
 * data). Must not be used while a tenant transaction is open on the same pool.
 */
export function requireGlobalDatabase() {
  if (!db) {
    throw new OrganizationAccessError(
      "Database service is temporarily unavailable.",
      503,
    );
  }
  return db;
}

export async function parseJsonObject(
  request: Request,
  allowedKeys?: ReadonlySet<string>,
): Promise<Record<string, unknown>> {
  const contentType = request.headers
    .get("content-type")
    ?.split(";")[0]
    .trim()
    .toLowerCase();
  if (contentType !== "application/json") {
    throw new ApiInputError("Content-Type must be application/json.");
  }

  let bodyText: string;
  try {
    bodyText = await readBoundedRequestBody(request, MAX_REQUEST_BODY_BYTES);
  } catch (error) {
    if (error instanceof RequestBodyError) {
      throw new ApiInputError(error.message);
    }
    throw error;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(bodyText);
  } catch {
    throw new ApiInputError("The request body must be valid JSON.");
  }

  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new ApiInputError("The request body must be an object.");
  }

  const record = parsed as Record<string, unknown>;
  if (allowedKeys) {
    for (const key of Object.keys(record)) {
      if (!allowedKeys.has(key)) {
        throw new ApiInputError(`Unsupported field: ${key}.`);
      }
    }
  }
  return record;
}

export async function assertAccountInOrganization(
  organizationId: string,
  accountId: string,
): Promise<void> {
  const database = requireDatabase();
  const [account] = await database
    .select({ id: businessSchema.crmAccounts.id })
    .from(businessSchema.crmAccounts)
    .where(
      and(
        eq(businessSchema.crmAccounts.id, accountId),
        eq(businessSchema.crmAccounts.organizationId, organizationId),
      ),
    )
    .limit(1);
  if (!account) {
    throw new ApiNotFoundError("Account not found.");
  }
}

export async function assertDivisionInOrganization(
  organizationId: string,
  divisionId: string,
): Promise<void> {
  const database = requireDatabase();
  const [division] = await database
    .select({ id: businessSchema.divisions.id })
    .from(businessSchema.divisions)
    .where(
      and(
        eq(businessSchema.divisions.id, divisionId),
        eq(businessSchema.divisions.organizationId, organizationId),
      ),
    )
    .limit(1);
  if (!division) {
    throw new ApiNotFoundError("Division not found.");
  }
}

export async function resolveActorAppUserId(
  authUserId: string,
): Promise<string | null> {
  const database = requireDatabase();
  const [appUser] = await database
    .select({ id: businessSchema.appUsers.id })
    .from(businessSchema.appUsers)
    .where(
      and(
        eq(businessSchema.appUsers.authProvider, "better-auth"),
        eq(businessSchema.appUsers.authSubject, authUserId),
      ),
    )
    .limit(1);
  return appUser?.id ?? null;
}

export async function recordAuditLog(params: {
  organizationId: string;
  authUserId: string;
  action: string;
  entityType: string;
  entityId?: string | null;
  details?: Record<string, unknown>;
}): Promise<void> {
  try {
    // Establishes (or reuses) the tenant transaction that carries the RLS
    // context. When called from inside an existing tenant transaction the same
    // transaction is reused, so the audit row commits atomically with the
    // caller's protected work. A failing insert is logged, never propagated.
    await withTenantDatabase(params.organizationId, async () => {
      const database = requireDatabase();
      const actorUserId = await resolveActorAppUserId(params.authUserId);
      // `audit_logs.id` is a database-generated identity column, so it is not
      // supplied here; an explicit value is rejected by GENERATED ALWAYS.
      await database.insert(businessSchema.auditLogs).values({
        organizationId: params.organizationId,
        actorUserId,
        action: params.action,
        entityType: params.entityType,
        entityId: params.entityId ?? null,
        details: {
          authUserId: params.authUserId,
          ...(params.details ?? {}),
        },
      });
    });
  } catch (auditError) {
    logError("audit_log.insert_failed", auditError, {
      organizationId: params.organizationId,
      action: params.action,
      entityType: params.entityType,
      entityId: params.entityId ?? undefined,
    });
  }
}

export function apiErrorResponse(
  error: unknown,
  fallbackMessage: string,
  logLabel: string,
  requestHeaders?: Headers,
): Response {
  if (error instanceof OrganizationAccessError) {
    return Response.json(
      { error: error.message },
      { status: error.status, headers: NO_STORE_HEADERS },
    );
  }
  if (error instanceof ApiInputError) {
    return Response.json(
      { error: error.message },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }
  if (error instanceof ApiNotFoundError) {
    return Response.json(
      { error: error.message },
      { status: 404, headers: NO_STORE_HEADERS },
    );
  }
  if (error instanceof ApiConflictError) {
    return Response.json(
      { error: error.message },
      { status: 409, headers: NO_STORE_HEADERS },
    );
  }

  const pgCode =
    typeof error === "object" && error !== null && "code" in error
      ? String((error as { code?: unknown }).code)
      : undefined;
  if (pgCode === "23505") {
    return Response.json(
      { error: "A record with that unique value already exists." },
      { status: 409, headers: NO_STORE_HEADERS },
    );
  }
  if (pgCode === "23503" || pgCode === "23514") {
    return Response.json(
      { error: "The request violates a data relationship or constraint." },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  logError(logLabel, error, undefined, requestHeaders);
  return Response.json(
    { error: fallbackMessage },
    { status: 500, headers: NO_STORE_HEADERS },
  );
}
