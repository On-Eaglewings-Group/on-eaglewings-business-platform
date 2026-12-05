-- ============================================================================
-- OEG Office — runtime application role provisioning
-- ----------------------------------------------------------------------------
-- NOT A DRIZZLE MIGRATION. This file is intentionally NOT named with a numeric
-- migration prefix and is NOT registered in drizzle/meta/_journal.json, so
-- `drizzle-kit migrate` and the application build never execute it.
--
-- Run it manually, once, as a privileged administrator role (one that owns the
-- objects and can create roles — e.g. the Neon project owner) against the
-- approved STAGING database. Do NOT run it against production from the app
-- repository.
--
-- SECRET HANDLING
--   The password is supplied at run time through a psql variable and is never
--   stored in this file, the repository, or shell history:
--
--     # PowerShell example (password read interactively, not echoed to a file)
--     psql "$env:OEG_ADMIN_DATABASE_URL" `
--       -v app_password="$env:OEG_APP_DB_PASSWORD" `
--       -f drizzle/runtime-app-role.provisioning.sql
--
--   Never commit OEG_APP_DB_PASSWORD or the resulting connection string. Put the
--   application's connection URL in the platform secret store and point
--   OEG_STAGING_DATABASE_URL (non-prod) / DATABASE_URL (prod) at it. The app
--   guards in src/db/database.ts still apply (approved hostname, neondb,
--   sslmode=require).
--
-- ROLE CHOICE
--   Replace `oeg_app` below if a different role name is required. The role is:
--     * LOGIN, not superuser, cannot create databases or roles
--     * NOINHERIT (uses only its own privileges)
--     * NOBYPASSRLS  (so FORCE-less RLS enforcement holds)
--     * does NOT own any table (created fresh, and ownership is never granted)
--     * has no privileges on the `drizzle` schema (no migration/admin access)
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Create the login role. If the administrator is a non-superuser and the
--    `NOBYPASSRLS` token is rejected, remove just that token: NOBYPASSRLS is the
--    default for newly created roles, and the verification in step 5 confirms
--    the effective attribute.
-- ---------------------------------------------------------------------------
CREATE ROLE oeg_app
  LOGIN
  NOSUPERUSER
  NOCREATEDB
  NOCREATEROLE
  NOINHERIT
  NOBYPASSRLS
  CONNECTION LIMIT 40
  PASSWORD :'app_password';

-- ---------------------------------------------------------------------------
-- 2. Database + schema usage. The application reads/writes both the `public`
--    business schema and Better Auth's `auth` schema, so it needs USAGE on both.
--    It deliberately gets no USAGE on the `drizzle` schema.
--
--    Replace <database> with the actual database name (staging: neondb).
-- ---------------------------------------------------------------------------
GRANT CONNECT ON DATABASE neondb TO oeg_app;
GRANT USAGE ON SCHEMA "public" TO oeg_app;
GRANT USAGE ON SCHEMA "auth" TO oeg_app;

-- ---------------------------------------------------------------------------
-- 3. Business table privileges (public schema). The app performs full CRUD on
--    the tenant tables; the reference/permission tables are read-only for it.
--    No ownership is granted, so the role is never a table owner.
-- ---------------------------------------------------------------------------
-- Tenant-scoped tables (also covered by the RLS policies).
GRANT SELECT, INSERT, UPDATE, DELETE ON
  "public"."divisions",
  "public"."crm_accounts",
  "public"."crm_contacts",
  "public"."crm_notes",
  "public"."crm_account_relationships",
  "public"."client_projects",
  "public"."opportunities",
  "public"."follow_ups",
  "public"."audit_logs"
TO oeg_app;

-- Non-RLS business tables the application reads/writes directly.
GRANT SELECT, INSERT, UPDATE, DELETE ON
  "public"."app_users",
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

-- ---------------------------------------------------------------------------
-- 5. Default privileges (optional, run as the table owner). Ensures tables
--    created later by the owner in these schemas are usable without a manual
--    re-grant. Keeps migration ownership with the administrator role only.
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
