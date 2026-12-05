-- ============================================================================
-- OEG Office — migration 0004: row-level security tenant isolation
-- ----------------------------------------------------------------------------
-- Applied by hand as a reviewed migration (registered in drizzle/meta/_journal.json
-- as idx 4). It is executed directly against the approved STAGING database during
-- an approved change window; it must never be run against production from the app
-- repository.
--
-- PRECONDITIONS (both verified before apply)
--   1. The application must run every protected query inside a transaction that
--      first sets the tenant GUC:
--
--        await db.transaction(async (tx) => {
--          await tx.execute(
--            sql`select set_config('app.current_organization_id', ${organizationId}, true)`
--          );
--          // ... all reads/writes for this request use `tx` ...
--        });
--
--      This is implemented in src/db/database.ts (`withTenantDatabase`) and
--      applied by every protected route handler in src/app/api/**. The third
--      argument (`true`) makes the setting transaction-local, so it is discarded
--      on commit/rollback and can never leak onto a pooled connection.
--   2. The runtime role must be the dedicated least-privilege application role
--      (see drizzle/runtime-app-role.provisioning.sql), which is NOT superuser,
--      does NOT have BYPASSRLS, and does NOT own the protected tables. FORCE ROW
--      LEVEL SECURITY is still set below so the policies also bind a table owner
--      during any administrative session.
--
-- FAIL-CLOSED SEMANTICS
--   `current_setting('app.current_organization_id', true)` returns NULL when the
--   setting is absent. `organization_id = NULL` evaluates to NULL, so every
--   USING filter matches no rows and every WITH CHECK rejects the write. A
--   request that forgets to establish the tenant context therefore sees nothing
--   and writes nothing — it never falls back to "all rows".
--
-- LEGACY ROWS
--   The seven original business tables keep a NULLABLE organization_id with a
--   `CHECK (organization_id IS NOT NULL) NOT VALID` constraint. Rows whose
--   organization_id is NULL match no policy (NULL = '<org>' is NULL) and are
--   therefore invisible/unwritable through tenant APIs — which is the intended
--   quarantine. Do NOT invent an owner, do NOT validate the NOT VALID checks and
--   do NOT add NOT NULL here.
--
-- RELATIONSHIP CONSTRAINTS
--   Cross-tenant links are already prevented by the composite foreign keys
--   (e.g. crm_contacts.(account_id, organization_id) -> crm_accounts.(id,
--   organization_id)). RLS is defence in depth on top of those keys: the INSERT
--   WITH CHECK pins the new row to the active organisation, and the FK then
--   requires the referenced parent to belong to the same organisation.
--
-- SCOPE
--   Better Auth tables live in the `auth` schema (auth/users, auth/sessions,
--   auth/members, auth/organizations, auth/invitations, auth/accounts,
--   auth/verifications, auth/rate_limits) and are deliberately NOT covered. They
--   are read by Better Auth itself outside the tenant transaction and would need
--   a separate, separately-justified design before any policy is added.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- crm_accounts
-- ---------------------------------------------------------------------------
ALTER TABLE "public"."crm_accounts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."crm_accounts" FORCE ROW LEVEL SECURITY;
CREATE POLICY "crm_accounts_tenant_select" ON "public"."crm_accounts"
  FOR SELECT
  USING ("organization_id" = current_setting('app.current_organization_id', true));
CREATE POLICY "crm_accounts_tenant_insert" ON "public"."crm_accounts"
  FOR INSERT
  WITH CHECK ("organization_id" = current_setting('app.current_organization_id', true));
CREATE POLICY "crm_accounts_tenant_update" ON "public"."crm_accounts"
  FOR UPDATE
  USING ("organization_id" = current_setting('app.current_organization_id', true))
  WITH CHECK ("organization_id" = current_setting('app.current_organization_id', true));
CREATE POLICY "crm_accounts_tenant_delete" ON "public"."crm_accounts"
  FOR DELETE
  USING ("organization_id" = current_setting('app.current_organization_id', true));

-- ---------------------------------------------------------------------------
-- crm_contacts
-- ---------------------------------------------------------------------------
ALTER TABLE "public"."crm_contacts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."crm_contacts" FORCE ROW LEVEL SECURITY;
CREATE POLICY "crm_contacts_tenant_select" ON "public"."crm_contacts"
  FOR SELECT
  USING ("organization_id" = current_setting('app.current_organization_id', true));
CREATE POLICY "crm_contacts_tenant_insert" ON "public"."crm_contacts"
  FOR INSERT
  WITH CHECK ("organization_id" = current_setting('app.current_organization_id', true));
CREATE POLICY "crm_contacts_tenant_update" ON "public"."crm_contacts"
  FOR UPDATE
  USING ("organization_id" = current_setting('app.current_organization_id', true))
  WITH CHECK ("organization_id" = current_setting('app.current_organization_id', true));
CREATE POLICY "crm_contacts_tenant_delete" ON "public"."crm_contacts"
  FOR DELETE
  USING ("organization_id" = current_setting('app.current_organization_id', true));

-- ---------------------------------------------------------------------------
-- crm_notes
-- ---------------------------------------------------------------------------
ALTER TABLE "public"."crm_notes" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."crm_notes" FORCE ROW LEVEL SECURITY;
CREATE POLICY "crm_notes_tenant_select" ON "public"."crm_notes"
  FOR SELECT
  USING ("organization_id" = current_setting('app.current_organization_id', true));
CREATE POLICY "crm_notes_tenant_insert" ON "public"."crm_notes"
  FOR INSERT
  WITH CHECK ("organization_id" = current_setting('app.current_organization_id', true));
CREATE POLICY "crm_notes_tenant_update" ON "public"."crm_notes"
  FOR UPDATE
  USING ("organization_id" = current_setting('app.current_organization_id', true))
  WITH CHECK ("organization_id" = current_setting('app.current_organization_id', true));
CREATE POLICY "crm_notes_tenant_delete" ON "public"."crm_notes"
  FOR DELETE
  USING ("organization_id" = current_setting('app.current_organization_id', true));

-- ---------------------------------------------------------------------------
-- crm_account_relationships
-- ---------------------------------------------------------------------------
ALTER TABLE "public"."crm_account_relationships" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."crm_account_relationships" FORCE ROW LEVEL SECURITY;
CREATE POLICY "crm_account_relationships_tenant_select" ON "public"."crm_account_relationships"
  FOR SELECT
  USING ("organization_id" = current_setting('app.current_organization_id', true));
CREATE POLICY "crm_account_relationships_tenant_insert" ON "public"."crm_account_relationships"
  FOR INSERT
  WITH CHECK ("organization_id" = current_setting('app.current_organization_id', true));
CREATE POLICY "crm_account_relationships_tenant_update" ON "public"."crm_account_relationships"
  FOR UPDATE
  USING ("organization_id" = current_setting('app.current_organization_id', true))
  WITH CHECK ("organization_id" = current_setting('app.current_organization_id', true));
CREATE POLICY "crm_account_relationships_tenant_delete" ON "public"."crm_account_relationships"
  FOR DELETE
  USING ("organization_id" = current_setting('app.current_organization_id', true));

-- ---------------------------------------------------------------------------
-- divisions
-- ---------------------------------------------------------------------------
ALTER TABLE "public"."divisions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."divisions" FORCE ROW LEVEL SECURITY;
CREATE POLICY "divisions_tenant_select" ON "public"."divisions"
  FOR SELECT
  USING ("organization_id" = current_setting('app.current_organization_id', true));
CREATE POLICY "divisions_tenant_insert" ON "public"."divisions"
  FOR INSERT
  WITH CHECK ("organization_id" = current_setting('app.current_organization_id', true));
CREATE POLICY "divisions_tenant_update" ON "public"."divisions"
  FOR UPDATE
  USING ("organization_id" = current_setting('app.current_organization_id', true))
  WITH CHECK ("organization_id" = current_setting('app.current_organization_id', true));
CREATE POLICY "divisions_tenant_delete" ON "public"."divisions"
  FOR DELETE
  USING ("organization_id" = current_setting('app.current_organization_id', true));

-- ---------------------------------------------------------------------------
-- client_projects
-- ---------------------------------------------------------------------------
ALTER TABLE "public"."client_projects" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."client_projects" FORCE ROW LEVEL SECURITY;
CREATE POLICY "client_projects_tenant_select" ON "public"."client_projects"
  FOR SELECT
  USING ("organization_id" = current_setting('app.current_organization_id', true));
CREATE POLICY "client_projects_tenant_insert" ON "public"."client_projects"
  FOR INSERT
  WITH CHECK ("organization_id" = current_setting('app.current_organization_id', true));
CREATE POLICY "client_projects_tenant_update" ON "public"."client_projects"
  FOR UPDATE
  USING ("organization_id" = current_setting('app.current_organization_id', true))
  WITH CHECK ("organization_id" = current_setting('app.current_organization_id', true));
CREATE POLICY "client_projects_tenant_delete" ON "public"."client_projects"
  FOR DELETE
  USING ("organization_id" = current_setting('app.current_organization_id', true));

-- ---------------------------------------------------------------------------
-- opportunities
-- ---------------------------------------------------------------------------
ALTER TABLE "public"."opportunities" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."opportunities" FORCE ROW LEVEL SECURITY;
CREATE POLICY "opportunities_tenant_select" ON "public"."opportunities"
  FOR SELECT
  USING ("organization_id" = current_setting('app.current_organization_id', true));
CREATE POLICY "opportunities_tenant_insert" ON "public"."opportunities"
  FOR INSERT
  WITH CHECK ("organization_id" = current_setting('app.current_organization_id', true));
CREATE POLICY "opportunities_tenant_update" ON "public"."opportunities"
  FOR UPDATE
  USING ("organization_id" = current_setting('app.current_organization_id', true))
  WITH CHECK ("organization_id" = current_setting('app.current_organization_id', true));
CREATE POLICY "opportunities_tenant_delete" ON "public"."opportunities"
  FOR DELETE
  USING ("organization_id" = current_setting('app.current_organization_id', true));

-- ---------------------------------------------------------------------------
-- follow_ups
-- ---------------------------------------------------------------------------
ALTER TABLE "public"."follow_ups" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."follow_ups" FORCE ROW LEVEL SECURITY;
CREATE POLICY "follow_ups_tenant_select" ON "public"."follow_ups"
  FOR SELECT
  USING ("organization_id" = current_setting('app.current_organization_id', true));
CREATE POLICY "follow_ups_tenant_insert" ON "public"."follow_ups"
  FOR INSERT
  WITH CHECK ("organization_id" = current_setting('app.current_organization_id', true));
CREATE POLICY "follow_ups_tenant_update" ON "public"."follow_ups"
  FOR UPDATE
  USING ("organization_id" = current_setting('app.current_organization_id', true))
  WITH CHECK ("organization_id" = current_setting('app.current_organization_id', true));
CREATE POLICY "follow_ups_tenant_delete" ON "public"."follow_ups"
  FOR DELETE
  USING ("organization_id" = current_setting('app.current_organization_id', true));

-- ---------------------------------------------------------------------------
-- audit_logs
-- Awarded the same tenant scope as the entity it records. The audit insert
-- always assigns organization_id from the verified context (see recordAuditLog
-- in src/lib/api/helpers.ts), so the INSERT WITH CHECK always passes.
-- ---------------------------------------------------------------------------
ALTER TABLE "public"."audit_logs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."audit_logs" FORCE ROW LEVEL SECURITY;
CREATE POLICY "audit_logs_tenant_select" ON "public"."audit_logs"
  FOR SELECT
  USING ("organization_id" = current_setting('app.current_organization_id', true));
CREATE POLICY "audit_logs_tenant_insert" ON "public"."audit_logs"
  FOR INSERT
  WITH CHECK ("organization_id" = current_setting('app.current_organization_id', true));
CREATE POLICY "audit_logs_tenant_update" ON "public"."audit_logs"
  FOR UPDATE
  USING ("organization_id" = current_setting('app.current_organization_id', true))
  WITH CHECK ("organization_id" = current_setting('app.current_organization_id', true));
CREATE POLICY "audit_logs_tenant_delete" ON "public"."audit_logs"
  FOR DELETE
  USING ("organization_id" = current_setting('app.current_organization_id', true));

-- ============================================================================
-- ROLLBACK (only if this migration has been applied and must be reversed)
-- ----------------------------------------------------------------------------
-- Policies are dropped first, then RLS is disabled and de-forced. This restores
-- the previous behaviour (application-level tenant predicates only) and does not
-- touch any data.
--
--   DO $$
--   DECLARE t text;
--   BEGIN
--     FOREACH t IN ARRAY ARRAY[
--       'crm_accounts','crm_contacts','crm_notes','crm_account_relationships',
--       'divisions','client_projects','opportunities','follow_ups','audit_logs'
--     ] LOOP
--       EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_tenant_select', 'public.' || t);
--       EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_tenant_insert', 'public.' || t);
--       EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_tenant_update', 'public.' || t);
--       EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_tenant_delete', 'public.' || t);
--       EXECUTE format('ALTER TABLE %I NO FORCE ROW LEVEL SECURITY', 'public.' || t);
--       EXECUTE format('ALTER TABLE %I DISABLE ROW LEVEL SECURITY', 'public.' || t);
--     END LOOP;
--   END $$;
--
-- The application `withTenantDatabase` wrapper is harmless with RLS disabled
-- (the transaction-local GUC is simply unused), so it may stay in place.
-- ============================================================================
