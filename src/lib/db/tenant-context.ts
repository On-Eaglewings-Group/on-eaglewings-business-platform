/**
 * Transaction-local tenant context used by the row-level security policies.
 *
 * The verified organisation id from the authenticated session is applied with
 * `set_config('app.current_organization_id', <id>, true)` inside the same
 * transaction as the protected queries. Because the `true` third argument makes
 * the setting transaction-local, it can never leak onto a pooled connection and
 * be observed by a different request.
 *
 * This module is intentionally dependency-free (no `server-only`, no database
 * client) so the contract can be unit tested in isolation.
 */
export const TENANT_ORGANIZATION_SETTING = "app.current_organization_id";

/**
 * Narrowing guard for a usable tenant organisation id. The value must originate
 * from the server-verified session/membership and never from the request body.
 */
export function isValidTenantOrganizationId(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}
