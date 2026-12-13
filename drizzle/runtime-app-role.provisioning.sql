-- ============================================================================
-- OEG Office — runtime application role provisioning
-- ----------------------------------------------------------------------------
-- NOT A DRIZZLE MIGRATION. This file is intentionally NOT named with a numeric
-- migration prefix and is NOT registered in drizzle/meta/_journal.json, so
-- `drizzle-kit migrate` and the application build never execute it.
--
-- EXECUTION TARGET — READ BEFORE RUNNING
--   This provisioning script is intended ONLY for the isolated Neon verification
--   branch `baseline-verify-20261208` (Neon branch ID `br-spring-leaf-bgirsia0`).
--   It must NOT be run against staging or production.
--   The operator must independently confirm the Neon project, database, and
--   branch identity before execution. This SQL file does NOT itself verify the
--   Neon branch identity; branch confirmation is a manual operator step.
--
-- Run it manually, once, as a privileged administrator role (one that owns the
-- objects and can create roles — e.g. the Neon project owner).
--
-- SECRET HANDLING
--   The application-role password is supplied at run time through the
--   `OEG_APP_DB_PASSWORD` environment variable, read by psql via `\getenv`.
--   It is never stored in this file, the repository, or shell history, and
--   is never passed as a command-line argument or echoed to the terminal.
--
--     $env:OEG_ADMIN_DATABASE_URL = "<admin connection string from Neon>"
--     $env:OEG_APP_DB_PASSWORD = "<app-role password>"
--     psql "$env:OEG_ADMIN_DATABASE_URL" `
--       -v ON_ERROR_STOP=1 `
--       -f drizzle/runtime-app-role.provisioning.sql
--
--   Clear both variables after execution. Never commit either value.
--
-- ATOMIC EXECUTION
--   Role creation and all grants run inside a single transaction (BEGIN/COMMIT).
--   ON_ERROR_STOP=1 ensures any failure aborts the transaction and prevents
--   partial provisioning. Read-only verification queries run after COMMIT.
--
-- ROLE CHOICE
--   Replace `oeg_app` below if a different role name is required. The role is:
--     * LOGIN, not superuser, cannot create databases or roles
--     * NOINHERIT (uses only its own privileges)
--     * NOBYPASSRLS (the role cannot bypass row-level security; tenant
--       predicates and FORCE ROW LEVEL SECURITY remain enforced for it)
--     * does NOT own any table (created fresh, and ownership is never granted)
--     * has no privileges on the `drizzle` schema (no migration/admin access)
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Create the login role. The password is supplied via the psql variable
--    `app_password` (set by the `\getenv` from `OEG_APP_DB_PASSWORD`). NOBYPASSRLS means
--    the role cannot bypass row-level security; tenant predicates and FORCE
--    ROW LEVEL SECURITY remain enforced for it. NOBYPASSRLS is stated
--    explicitly for audit clarity. The verification step after COMMIT confirms
--    the effective attribute.
-- ---------------------------------------------------------------------------
\set ON_ERROR_STOP=1
\getenv app_password OEG_APP_DB_PASSWORD

BEGIN;
CREATE ROLE oeg_app
  LOGIN
  NOSUPERUSER
  NOCREATEDB
  NOCREATEROLE
  NOINHERIT
  NOBYPASSRLS
  CONNECTION LIMIT 40
  PASSWORD :'app_password';

-- Unset the password variable immediately after role creation so it is not
-- retained in the psql session for the remainder of the script.
\unset app_password

-- ---------------------------------------------------------------------------
-- 2. Database + schema usage. The application reads/writes both the `public`
--    business schema and Better Auth's `auth` schema, so it needs USAGE on both.
--    It deliberately gets no USAGE on the `drizzle` schema.
--
--    neondb is the database on the isolated Neon verification branch; confirm
--    branch identity before running.
-- ---------------------------------------------------------------------------
GRANT CONNECT ON DATABASE neondb TO oeg_app;
GRANT USAGE ON SCHEMA "public" TO oeg_app;
GRANT USAGE ON SCHEMA "auth" TO oeg_app;

-- ---------------------------------------------------------------------------
-- 3. Business table privileges (public schema). Grants follow verified
--    application source usage (Phase I.1 / I.2), not blanket full CRUD.
--    No ownership is granted, so the role is never a table owner.
-- ---------------------------------------------------------------------------
-- Tenant-scoped tables with verified full CRUD (SELECT, INSERT, UPDATE, DELETE):
-- divisions, crm_contacts, client_projects, opportunities, follow_ups.
GRANT SELECT, INSERT, UPDATE, DELETE ON
  "public"."divisions",
  "public"."crm_contacts",
  "public"."client_projects",
  "public"."opportunities",
  "public"."follow_ups"
TO oeg_app;

-- crm_accounts: verified usage is SELECT, INSERT, UPDATE.
-- DELETE is WITHHELD: no application source performs DELETE on crm_accounts.
GRANT SELECT, INSERT, UPDATE ON
  "public"."crm_accounts"
TO oeg_app;

-- crm_notes: verified usage is SELECT, INSERT, DELETE.
-- UPDATE is WITHHELD: no application source performs UPDATE on crm_notes.
GRANT SELECT, INSERT, DELETE ON
  "public"."crm_notes"
TO oeg_app;

-- crm_account_relationships: verified usage is SELECT, INSERT, DELETE.
-- UPDATE is WITHHELD: no application source performs UPDATE on
-- crm_account_relationships.
GRANT SELECT, INSERT, DELETE ON
  "public"."crm_account_relationships"
TO oeg_app;

-- audit_logs: SELECT and INSERT only. The application records audit entries but
-- never updates or deletes them. RLS policies permit SELECT/INSERT under the
-- active tenant context.
GRANT SELECT, INSERT ON
  "public"."audit_logs"
TO oeg_app;

-- Non-RLS business tables.
-- app_users: SELECT only (actor resolution via resolveActorAppUserId).
-- Bootstrap writes to auth.* via Better Auth APIs, never to public.app_users.
-- INSERT/UPDATE/DELETE on app_users are WITHHELD: not justified by source.
GRANT SELECT ON
  "public"."app_users"
TO oeg_app;

-- user_roles: SELECT only. No application code currently performs INSERT,
-- UPDATE or DELETE on this table. Full DML will be granted when the
-- fine-grained RBAC model is implemented via a separately reviewed migration.
GRANT SELECT ON
  "public"."user_roles"
TO oeg_app;
-- Shared reference data: read-only.
GRANT SELECT ON
  "public"."roles",
  "public"."permissions",
  "public"."role_permissions"
TO oeg_app;

-- ---------------------------------------------------------------------------
-- 4. Better Auth table privileges (auth schema). Better Auth manages its own
--    tables, so the runtime role needs full DML there. These tables are NOT
--    RLS-protected (see the scope note in 0004_rls_tenant_isolation.draft.sql).
-- ---------------------------------------------------------------------------
GRANT SELECT, INSERT, UPDATE, DELETE ON
  "auth"."users",
  "auth"."sessions",
  "auth"."accounts",
  "auth"."verifications",
  "auth"."organizations",
  "auth"."members",
  "auth"."invitations",
  "auth"."rate_limits"
TO oeg_app;

COMMIT;
-- ---------------------------------------------------------------------------
-- 5. Default privileges (deliberately disabled). Future tables receive explicit
--    privilege review and explicit grants in their relevant migrations. No
--    object is automatically exposed to oeg_app.
-- ---------------------------------------------------------------------------
-- ALTER DEFAULT PRIVILEGES IN SCHEMA "public"
--   GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO oeg_app;
-- ALTER DEFAULT PRIVILEGES IN SCHEMA "auth"
--   GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO oeg_app;
--
-- Sequences: the business tables use uuid/text primary keys. The one numeric
-- key, audit_logs.id, is a GENERATED ALWAYS AS IDENTITY column, whose backing
-- sequence is owned by the column and exercised implicitly through the table's
-- INSERT privilege — so no separate sequence grant is required for it. (A
-- plain serial column would instead need a separate USAGE/SELECT grant.) If a
-- future column uses a standalone serial sequence, grant USAGE, SELECT on that
-- sequence explicitly — never grant ownership.

-- ---------------------------------------------------------------------------
-- 6. Verification (read-only). Expect: rolsuper=false, rolbypassrls=false,
--    rolcreatedb=false, rolcreaterole=false, rolcanlogin=true.
-- ---------------------------------------------------------------------------
SELECT rolname, rolsuper, rolbypassrls, rolcreatedb, rolcreaterole, rolcanlogin
FROM pg_roles
WHERE rolname = 'oeg_app';

-- Expect zero rows: the runtime role must own no relation.
SELECT c.relname
FROM pg_class c
JOIN pg_roles r ON r.oid = c.relowner
WHERE r.rolname = 'oeg_app';

-- Expect zero rows: the runtime role must have no privilege on the migration
-- bookkeeping schema.
SELECT nspname
FROM pg_namespace
WHERE nspname = 'drizzle'
  AND has_schema_privilege('oeg_app', 'drizzle', 'USAGE');

-- ---------------------------------------------------------------------------
-- ROLLBACK (revoke access and remove the role).
--   DROP OWNED BY oeg_app;   -- revokes all privileges granted to the role
--   DROP ROLE oeg_app;
-- Run only after the application has been switched off this role.
-- ============================================================================
