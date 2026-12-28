import { StagingMigrationError } from "./staging-migration-core.mjs";
import { CLEAN_DEVELOPMENT_TARGET } from "../src/lib/db/database-url.ts";

const authTables = ["accounts", "invitations", "members", "organizations", "rate_limits", "sessions", "users", "verifications"];
const tenantDmlTables = ["crm_accounts", "crm_contacts", "crm_notes", "crm_account_relationships", "divisions", "client_projects", "opportunities", "follow_ups"];

export const CLEAN_RUNTIME_PRIVILEGES = Object.freeze([
  ...["auth"].flatMap((schema) => ["USAGE"].map((privilege) => `schema:${schema}:${privilege}`)),
  ...["public"].flatMap((schema) => ["USAGE"].map((privilege) => `schema:${schema}:${privilege}`)),
  ...authTables.flatMap((table) => ["SELECT", "INSERT", "UPDATE", "DELETE"].map((privilege) => `table:auth.${table}:${privilege}`)),
  ...tenantDmlTables.flatMap((table) => ["SELECT", "INSERT", "UPDATE", "DELETE"].map((privilege) => `table:public.${table}:${privilege}`)),
  ...["app_users", "roles", "permissions", "role_permissions"].map((table) => `table:public.${table}:SELECT`),
  "table:public.audit_logs:SELECT", "table:public.audit_logs:INSERT",
  "sequence:public.audit_logs_id_seq:USAGE",
  "database:current:CONNECT",
].sort());

export function assertCleanRuntimeRole(role, target = CLEAN_DEVELOPMENT_TARGET) {
  if (!role || role.name !== target.runtimeRole || role.canLogin !== true || role.superuser || role.createDb || role.createRole || role.replication || role.bypassRls || Number(role.ownedProtectedObjects) !== 0 || Number(role.membershipCount) !== 0) {
    throw new StagingMigrationError("Clean runtime role must be the pinned login role with no elevation, memberships, or protected-object ownership.");
  }
  return true;
}

export function assertCleanRuntimePrivileges(actual) {
  const normalized = [...(actual ?? [])].map((item) => {
    if (item.grantable === true || item.grantable === "YES") throw new StagingMigrationError("Clean runtime privilege unexpectedly has grant option.");
    return `${item.kind}:${item.object}:${item.privilege}`;
  }).sort();
  if (JSON.stringify(normalized) !== JSON.stringify(CLEAN_RUNTIME_PRIVILEGES)) {
    throw new StagingMigrationError("Clean runtime effective privileges differ from the least-privilege contract.");
  }
  return true;
}
