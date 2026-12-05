import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as businessSchema from "./schema";
import { authTables } from "./auth-schema";
import { OrganizationAccessError } from "@/lib/auth/access-error";
import { resolveDatabaseUrl } from "@/lib/db/database-url";
import {
  TENANT_ORGANIZATION_SETTING,
  isValidTenantOrganizationId,
} from "@/lib/db/tenant-context";

// Database URL selection (local development, Vercel Preview and production) is
// defined in the dependency-free `@/lib/db/database-url` module so the contract
// can be unit tested in isolation. It fails closed: production reads only
// DATABASE_URL and rejects the staging hostnames, while a Vercel Preview may
// only use the least-privilege staging application role.
const databaseUrl = resolveDatabaseUrl();

// Pool creation is lazy; no connection is opened until a query is issued.
const pool = databaseUrl
  ? new Pool({
      connectionString: databaseUrl,
      max: 1,
      connectionTimeoutMillis: 10_000,
    })
  : undefined;

export const schema = {
  ...businessSchema,
  ...authTables,
};

export { authTables, businessSchema };

// Export the Drizzle instance only when the runtime database URL is configured.
export const db = pool ? drizzle(pool, { schema }) : undefined;

type RootDatabase = NonNullable<typeof db>;

/**
 * A Drizzle client bound to a single PostgreSQL connection inside a
 * transaction. Used to type the tenant-scoped database handle.
 */
export type TenantDatabase = Parameters<
  Parameters<RootDatabase["transaction"]>[0]
>[0];

type TenantScope = {
  organizationId: string;
  database: TenantDatabase;
};

// Request-scoped storage for the transaction that carries the tenant GUC.
// AsyncLocalStorage keeps concurrent/awaited request work isolated, so a
// connection can never observe another request's organisation context.
const tenantScopeStorage = new AsyncLocalStorage<TenantScope>();

/**
 * Returns the tenant-scoped transaction for the current request, or undefined
 * when the caller is not running inside `withTenantDatabase`.
 */
export function getActiveTenantDatabase(): TenantDatabase | undefined {
  return tenantScopeStorage.getStore()?.database;
}

/**
 * Runs `work` inside a transaction whose first statement establishes the
 * transaction-local organisation context that the row-level security policies
 * read. The context is set with `set_config(..., true)` so it is discarded when
 * the transaction ends and cannot leak between pooled requests.
 *
 * If a transaction for the same organisation is already active (nested call),
 * the existing transaction is reused so all protected queries stay on the same
 * connection. A conflicting organisation fails closed.
 */
export async function withTenantDatabase<T>(
  organizationId: string,
  work: (database: TenantDatabase) => Promise<T>,
): Promise<T> {
  if (!isValidTenantOrganizationId(organizationId)) {
    throw new OrganizationAccessError("An active organization is required.", 403);
  }

  const active = tenantScopeStorage.getStore();
  if (active) {
    if (active.organizationId !== organizationId) {
      throw new OrganizationAccessError(
        "The request attempted to use a conflicting organization context.",
        403,
      );
    }
    return work(active.database);
  }

  if (!db) {
    throw new OrganizationAccessError(
      "Database service is temporarily unavailable.",
      503,
    );
  }

  return db.transaction(async (tx) => {
    await tx.execute(
      sql`select set_config(${TENANT_ORGANIZATION_SETTING}, ${organizationId}, true)`,
    );
    return tenantScopeStorage.run(
      { organizationId, database: tx },
      () => work(tx),
    );
  });
}
