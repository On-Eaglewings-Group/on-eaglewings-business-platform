-- ============================================================================
-- OEG Office — reproducible FULL schema baseline (fresh install / recovery)
-- ----------------------------------------------------------------------------
-- THIS IS NOT A DRIZZLE JOURNAL MIGRATION.
-- It lives under drizzle/baseline/ and is never referenced by
-- drizzle/meta/_journal.json, so `drizzle-kit migrate` never reads or applies
-- it. It is the reviewed equivalent of `runtime-app-role.provisioning.sql`.
--
-- WHY IT EXISTS
--   Committed journal migrations 0001-0005 CREATE/ALTER a `public` business
--   schema (app_users, divisions, roles, permissions, crm_accounts, crm_contacts,
--   crm_notes, crm_account_relationships, opportunities, client_projects,
--   audit_logs, role_permissions, follow_ups, user_roles) that no committed
--   migration ever CREATEs. A brand-new database therefore cannot be rebuilt
--   from the repository alone. This file supplies the missing DDL in one
--   idempotent file matching the current application schema, including the
--   effects represented by migrations 0000-0006.
--
-- HOW IT IS USED (see docs/production/database-migrations.md)
--   Fresh install / disaster recovery ONLY:
--     1. Create an empty PostgreSQL database.
--     2. Apply this file once (as a privileged administrator role).
--     3. Do not stamp numbered migration rows. This consolidated artifact is
--        not evidence that numbered migration SQL was executed. A separately
--        reviewed clean-baseline ledger adoption procedure is required before
--        any future staged migration.
--   It is NEVER applied to the existing staging database and is not part of the
--   normal migration chain.
--
-- FIDELITY
--   Mirrors src/db/schema.ts and src/db/auth-schema.ts and the terminal
--   application schema represented by 0000-0006. It creates no application
--   data, runtime role, grants, or Drizzle migration ledger.
--
-- SAFETY
--   Every statement is idempotent (IF NOT EXISTS / guarded DO blocks /
--   DROP POLICY IF EXISTS). The file contains NO DROP TABLE, TRUNCATE, DELETE
--   or ALTER COLUMN. Applying it where the objects already exist is a no-op.
-- ============================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Schemas
-- ---------------------------------------------------------------------------
CREATE SCHEMA IF NOT EXISTS "auth";

-- ---------------------------------------------------------------------------
-- 2. Better Auth tables (mirrors 0000_common_gauntlet.sql + 0003)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "auth"."users" (
  "id" text PRIMARY KEY NOT NULL,
  "name" text NOT NULL,
  "email" text NOT NULL,
  "email_verified" boolean DEFAULT false NOT NULL,
  "image" text,
  "created_at" timestamp DEFAULT now() NOT NULL,
  "updated_at" timestamp DEFAULT now() NOT NULL,
  CONSTRAINT "users_email_unique" UNIQUE ("email")
);

CREATE TABLE IF NOT EXISTS "auth"."sessions" (
  "id" text PRIMARY KEY NOT NULL,
  "expires_at" timestamp NOT NULL,
  "token" text NOT NULL,
  "created_at" timestamp DEFAULT now() NOT NULL,
  "updated_at" timestamp NOT NULL,
  "ip_address" text,
  "user_agent" text,
  "user_id" text NOT NULL,
  "active_organization_id" text,
  CONSTRAINT "sessions_token_unique" UNIQUE ("token")
);

CREATE TABLE IF NOT EXISTS "auth"."accounts" (
  "id" text PRIMARY KEY NOT NULL,
  "account_id" text NOT NULL,
  "provider_id" text NOT NULL,
  "user_id" text NOT NULL,
  "access_token" text,
  "refresh_token" text,
  "id_token" text,
  "access_token_expires_at" timestamp,
  "refresh_token_expires_at" timestamp,
  "scope" text,
  "password" text,
  "created_at" timestamp DEFAULT now() NOT NULL,
  "updated_at" timestamp NOT NULL
);

CREATE TABLE IF NOT EXISTS "auth"."verifications" (
  "id" text PRIMARY KEY NOT NULL,
  "identifier" text NOT NULL,
  "value" text NOT NULL,
  "expires_at" timestamp NOT NULL,
  "created_at" timestamp DEFAULT now() NOT NULL,
  "updated_at" timestamp DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "auth"."organizations" (
  "id" text PRIMARY KEY NOT NULL,
  "name" text NOT NULL,
  "slug" text NOT NULL,
  "logo" text,
  "created_at" timestamp NOT NULL,
  "metadata" text,
  CONSTRAINT "organizations_slug_unique" UNIQUE ("slug")
);

CREATE TABLE IF NOT EXISTS "auth"."members" (
  "id" text PRIMARY KEY NOT NULL,
  "organization_id" text NOT NULL,
  "user_id" text NOT NULL,
  "role" text DEFAULT 'member' NOT NULL,
  "created_at" timestamp DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "auth"."invitations" (
  "id" text PRIMARY KEY NOT NULL,
  "organization_id" text NOT NULL,
  "email" text NOT NULL,
  "role" text,
  "status" text DEFAULT 'pending' NOT NULL,
  "expires_at" timestamp NOT NULL,
  "created_at" timestamp DEFAULT now() NOT NULL,
  "inviter_id" text NOT NULL
);

CREATE TABLE IF NOT EXISTS "auth"."rate_limits" (
  "id" text PRIMARY KEY NOT NULL,
  "key" text NOT NULL,
  "count" integer NOT NULL,
  "last_request" bigint NOT NULL,
  CONSTRAINT "rate_limits_key_unique" UNIQUE ("key")
);

-- Better Auth foreign keys (idempotent via guarded DO block).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'accounts_user_id_users_id_fk') THEN
    ALTER TABLE "auth"."accounts" ADD CONSTRAINT "accounts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invitations_organization_id_organizations_id_fk') THEN
    ALTER TABLE "auth"."invitations" ADD CONSTRAINT "invitations_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "auth"."organizations"("id") ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invitations_inviter_id_users_id_fk') THEN
    ALTER TABLE "auth"."invitations" ADD CONSTRAINT "invitations_inviter_id_users_id_fk" FOREIGN KEY ("inviter_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'members_organization_id_organizations_id_fk') THEN
    ALTER TABLE "auth"."members" ADD CONSTRAINT "members_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "auth"."organizations"("id") ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'members_user_id_users_id_fk') THEN
    ALTER TABLE "auth"."members" ADD CONSTRAINT "members_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'sessions_user_id_users_id_fk') THEN
    ALTER TABLE "auth"."sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "accounts_userId_idx" ON "auth"."accounts" USING btree ("user_id");
CREATE INDEX IF NOT EXISTS "invitations_organizationId_idx" ON "auth"."invitations" USING btree ("organization_id");
CREATE INDEX IF NOT EXISTS "invitations_email_idx" ON "auth"."invitations" USING btree ("email");
CREATE INDEX IF NOT EXISTS "members_organizationId_idx" ON "auth"."members" USING btree ("organization_id");
CREATE INDEX IF NOT EXISTS "members_userId_idx" ON "auth"."members" USING btree ("user_id");
CREATE INDEX IF NOT EXISTS "sessions_userId_idx" ON "auth"."sessions" USING btree ("user_id");
CREATE INDEX IF NOT EXISTS "verifications_identifier_idx" ON "auth"."verifications" USING btree ("identifier");

-- ---------------------------------------------------------------------------
-- 3. Public business tables
--    Order respects foreign-key dependencies: app_users and auth.organizations
--    first, then divisions, then crm_accounts, then their children.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "public"."app_users" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "auth_provider" varchar(40),
  "auth_subject" varchar(255),
  "email" varchar(320),
  "display_name" varchar(160) NOT NULL,
  "status" varchar(20) DEFAULT 'invited' NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "app_users_auth_identity_check" CHECK (("auth_provider" IS NULL AND "auth_subject" IS NULL) OR ("auth_provider" IS NOT NULL AND "auth_subject" IS NOT NULL)),
  CONSTRAINT "app_users_status_check" CHECK ("status"::text = ANY (ARRAY['invited', 'active', 'disabled']::text[]))
);
CREATE UNIQUE INDEX IF NOT EXISTS "app_users_auth_identity_uidx" ON "public"."app_users" USING btree ("auth_provider", "auth_subject") WHERE "auth_provider" IS NOT NULL AND "auth_subject" IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "app_users_email_lower_uidx" ON "public"."app_users" USING btree (lower("email")) WHERE "email" IS NOT NULL;

CREATE TABLE IF NOT EXISTS "public"."divisions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "name" varchar(120) NOT NULL,
  "slug" varchar(140) NOT NULL,
  "description" text,
  "is_active" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "organization_id" text,
  CONSTRAINT "divisions_name_not_blank" CHECK (length(TRIM(BOTH FROM "name")) > 0),
  CONSTRAINT "divisions_slug_format" CHECK ("slug"::text ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  CONSTRAINT "divisions_slug_key" UNIQUE ("slug"),
  CONSTRAINT "divisions_id_organization_id_unique" UNIQUE ("id", "organization_id"),
  CONSTRAINT "divisions_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "auth"."organizations"("id") ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "divisions_organization_id_index" ON "public"."divisions" USING btree ("organization_id");

CREATE TABLE IF NOT EXISTS "public"."roles" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "role_key" varchar(40) NOT NULL,
  "name" varchar(80) NOT NULL,
  "description" text,
  "is_system_role" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "roles_role_key_key" UNIQUE ("role_key")
);

CREATE TABLE IF NOT EXISTS "public"."permissions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "permission_key" varchar(100) NOT NULL,
  "description" text NOT NULL,
  CONSTRAINT "permissions_permission_key_key" UNIQUE ("permission_key")
);

CREATE TABLE IF NOT EXISTS "public"."crm_accounts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "account_type" varchar(20) NOT NULL,
  "name" varchar(200) NOT NULL,
  "legal_name" varchar(240),
  "email" varchar(320),
  "telephone" varchar(50),
  "website_url" text,
  "linkedin_url" text,
  "country_code" char(2),
  "region" varchar(120),
  "city" varchar(120),
  "address" text,
  "account_status" varchar(20) DEFAULT 'prospect' NOT NULL,
  "lead_source" varchar(100),
  "identified_need" text,
  "proposed_solution" text,
  "created_by" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "organization_id" text,
  CONSTRAINT "crm_accounts_country_code_check" CHECK ("country_code" IS NULL OR "country_code" ~ '^[A-Z]{2}$'),
  CONSTRAINT "crm_accounts_name_not_blank" CHECK (length(TRIM(BOTH FROM "name")) > 0),
  CONSTRAINT "crm_accounts_status_check" CHECK ("account_status"::text = ANY (ARRAY['prospect', 'active', 'inactive', 'archived']::text[])),
  CONSTRAINT "crm_accounts_type_check" CHECK ("account_type"::text = ANY (ARRAY['individual', 'business']::text[])),
  CONSTRAINT "crm_accounts_id_organization_id_unique" UNIQUE ("id", "organization_id"),
  CONSTRAINT "crm_accounts_created_by_app_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_users"("id") ON DELETE SET NULL,
  CONSTRAINT "crm_accounts_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "auth"."organizations"("id") ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "crm_accounts_name_idx" ON "public"."crm_accounts" USING btree (lower("name"));
CREATE INDEX IF NOT EXISTS "crm_accounts_status_idx" ON "public"."crm_accounts" USING btree ("account_status");
CREATE INDEX IF NOT EXISTS "crm_accounts_organization_id_index" ON "public"."crm_accounts" USING btree ("organization_id");

CREATE TABLE IF NOT EXISTS "public"."crm_contacts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "account_id" uuid NOT NULL,
  "first_name" varchar(100) NOT NULL,
  "last_name" varchar(100),
  "job_title" varchar(120),
  "email" varchar(320),
  "telephone" varchar(50),
  "linkedin_url" text,
  "is_primary" boolean DEFAULT false NOT NULL,
  "notes" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "organization_id" text,
  CONSTRAINT "crm_contacts_first_name_not_blank" CHECK (length(TRIM(BOTH FROM "first_name")) > 0),
  CONSTRAINT "crm_contacts_account_id_crm_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."crm_accounts"("id") ON DELETE CASCADE,
  CONSTRAINT "crm_contacts_account_organization_fk" FOREIGN KEY ("account_id", "organization_id") REFERENCES "public"."crm_accounts"("id", "organization_id") ON DELETE CASCADE,
  CONSTRAINT "crm_contacts_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "auth"."organizations"("id") ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "crm_contacts_account_idx" ON "public"."crm_contacts" USING btree ("account_id");
CREATE UNIQUE INDEX IF NOT EXISTS "crm_contacts_one_primary_per_account_uidx" ON "public"."crm_contacts" USING btree ("account_id") WHERE "is_primary" = true;
CREATE INDEX IF NOT EXISTS "crm_contacts_organization_id_index" ON "public"."crm_contacts" USING btree ("organization_id");

CREATE TABLE IF NOT EXISTS "public"."crm_notes" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "account_id" uuid NOT NULL,
  "note" text NOT NULL,
  "created_by" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "organization_id" text,
  CONSTRAINT "crm_notes_not_blank" CHECK (length(TRIM(BOTH FROM "note")) > 0),
  CONSTRAINT "crm_notes_account_id_crm_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."crm_accounts"("id") ON DELETE CASCADE,
  CONSTRAINT "crm_notes_account_organization_fk" FOREIGN KEY ("account_id", "organization_id") REFERENCES "public"."crm_accounts"("id", "organization_id") ON DELETE CASCADE,
  CONSTRAINT "crm_notes_created_by_app_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_users"("id") ON DELETE SET NULL,
  CONSTRAINT "crm_notes_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "auth"."organizations"("id") ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "crm_notes_account_created_idx" ON "public"."crm_notes" USING btree ("account_id", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "crm_notes_organization_id_index" ON "public"."crm_notes" USING btree ("organization_id");

CREATE TABLE IF NOT EXISTS "public"."crm_account_relationships" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "account_id" uuid NOT NULL,
  "relationship_type" varchar(30) NOT NULL,
  "notes" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "organization_id" text,
  CONSTRAINT "crm_relationship_type_check" CHECK ("relationship_type"::text = ANY (ARRAY['customer', 'supplier', 'partner', 'investor', 'strategic_relationship', 'other']::text[])),
  CONSTRAINT "crm_account_relationship_unique" UNIQUE ("account_id", "relationship_type"),
  CONSTRAINT "crm_account_relationships_account_id_crm_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."crm_accounts"("id") ON DELETE CASCADE,
  CONSTRAINT "crm_account_relationships_account_organization_fk" FOREIGN KEY ("account_id", "organization_id") REFERENCES "public"."crm_accounts"("id", "organization_id") ON DELETE CASCADE,
  CONSTRAINT "crm_account_relationships_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "auth"."organizations"("id") ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "crm_account_relationships_organization_id_index" ON "public"."crm_account_relationships" USING btree ("organization_id");

CREATE TABLE IF NOT EXISTS "public"."opportunities" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" text NOT NULL,
  "account_id" uuid,
  "division_id" uuid,
  "title" varchar(200) NOT NULL,
  "value" numeric,
  "actual_revenue" numeric(14, 2),
  "currency" char(3),
  "stage" varchar(50) DEFAULT 'Prospecting' NOT NULL,
  "probability" numeric(5, 2) DEFAULT '0',
  "expected_close_date" date,
  "source" varchar(100),
  "owner_id" uuid,
  "next_action" text,
  "follow_up_date" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "opportunities_title_not_blank" CHECK (length(TRIM(BOTH FROM "title")) > 0),
  CONSTRAINT "opportunities_value_check" CHECK ("value" IS NULL OR "value" >= 0::numeric),
  CONSTRAINT "opportunities_actual_revenue_check" CHECK ("actual_revenue" IS NULL OR "actual_revenue" >= 0::numeric),
  CONSTRAINT "opportunities_currency_check" CHECK ("currency" IS NULL OR "currency" ~ '^[A-Z]{3}$'),
  CONSTRAINT "opportunities_stage_check" CHECK ("stage"::text = ANY (ARRAY['Prospecting', 'Qualification', 'Proposal', 'Negotiation', 'Closed Won', 'Closed Lost']::text[])),
  CONSTRAINT "opportunities_organization_id_required_check" CHECK ("organization_id" IS NOT NULL),
  CONSTRAINT "opportunities_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "auth"."organizations"("id") ON DELETE RESTRICT,
  CONSTRAINT "opportunities_account_id_crm_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."crm_accounts"("id") ON DELETE SET NULL,
  CONSTRAINT "opportunities_account_organization_fk" FOREIGN KEY ("account_id", "organization_id") REFERENCES "public"."crm_accounts"("id", "organization_id") ON DELETE SET NULL ("account_id"),
  CONSTRAINT "opportunities_division_id_divisions_id_fk" FOREIGN KEY ("division_id") REFERENCES "public"."divisions"("id") ON DELETE SET NULL,
  CONSTRAINT "opportunities_division_organization_fk" FOREIGN KEY ("division_id", "organization_id") REFERENCES "public"."divisions"("id", "organization_id") ON DELETE SET NULL ("division_id"),
  CONSTRAINT "opportunities_owner_id_app_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."app_users"("id") ON DELETE SET NULL,
  CONSTRAINT "opportunities_id_organization_id_unique" UNIQUE ("id", "organization_id")
);
CREATE INDEX IF NOT EXISTS "opportunities_organization_id_index" ON "public"."opportunities" USING btree ("organization_id");
CREATE INDEX IF NOT EXISTS "opportunities_account_id_index" ON "public"."opportunities" USING btree ("account_id");
CREATE INDEX IF NOT EXISTS "opportunities_division_id_index" ON "public"."opportunities" USING btree ("division_id");

CREATE TABLE IF NOT EXISTS "public"."client_projects" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "project_type" varchar(20) DEFAULT 'client' NOT NULL,
  "client_account_id" uuid,
  "responsible_division_id" uuid,
  "project_name" varchar(200) NOT NULL,
  "client_brand_name" varchar(200),
  "description" text,
  "service_category" varchar(100),
  "status" varchar(20) DEFAULT 'planning' NOT NULL,
  "priority" varchar(20) DEFAULT 'Normal' NOT NULL,
  "progress" integer DEFAULT 0 NOT NULL,
  "start_date" date,
  "target_end_date" date,
  "completed_at" timestamp with time zone,
  "contract_value" numeric(14, 2),
  "actual_expense" numeric(14, 2),
  "currency" char(3),
  "created_by" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "organization_id" text,
  CONSTRAINT "client_projects_currency_check" CHECK ("currency" IS NULL OR "currency" ~ '^[A-Z]{3}$'),
  CONSTRAINT "client_projects_actual_expense_check" CHECK ("actual_expense" IS NULL OR "actual_expense" >= 0::numeric),
  CONSTRAINT "client_projects_dates_check" CHECK ("target_end_date" IS NULL OR "start_date" IS NULL OR "target_end_date" >= "start_date"),
  CONSTRAINT "client_projects_name_not_blank" CHECK (length(TRIM(BOTH FROM "project_name")) > 0),
  CONSTRAINT "client_projects_project_type_check" CHECK ("project_type" IN ('client', 'internal')),
  CONSTRAINT "client_projects_project_type_account_check" CHECK (("project_type" = 'client' AND "client_account_id" IS NOT NULL) OR ("project_type" = 'internal' AND "client_account_id" IS NULL AND "responsible_division_id" IS NOT NULL)),
  CONSTRAINT "client_projects_priority_check" CHECK ("priority" IN ('Urgent', 'High', 'Normal', 'Low')),
  CONSTRAINT "client_projects_progress_check" CHECK ("progress" BETWEEN 0 AND 100),
  CONSTRAINT "client_projects_status_check" CHECK ("status"::text = ANY (ARRAY['planning', 'active', 'on_hold', 'completed', 'cancelled']::text[])),
  CONSTRAINT "client_projects_value_check" CHECK ("contract_value" IS NULL OR "contract_value" >= 0::numeric),
  CONSTRAINT "client_projects_client_account_id_crm_accounts_id_fk" FOREIGN KEY ("client_account_id") REFERENCES "public"."crm_accounts"("id") ON DELETE RESTRICT,
  CONSTRAINT "client_projects_account_organization_fk" FOREIGN KEY ("client_account_id", "organization_id") REFERENCES "public"."crm_accounts"("id", "organization_id") ON DELETE RESTRICT,
  CONSTRAINT "client_projects_responsible_division_id_divisions_id_fk" FOREIGN KEY ("responsible_division_id") REFERENCES "public"."divisions"("id") ON DELETE SET NULL,
  CONSTRAINT "client_projects_division_organization_fk" FOREIGN KEY ("responsible_division_id", "organization_id") REFERENCES "public"."divisions"("id", "organization_id") ON DELETE SET NULL ("responsible_division_id"),
  CONSTRAINT "client_projects_created_by_app_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_users"("id") ON DELETE SET NULL,
  CONSTRAINT "client_projects_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "auth"."organizations"("id") ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "client_projects_client_idx" ON "public"."client_projects" USING btree ("client_account_id");
CREATE INDEX IF NOT EXISTS "client_projects_division_idx" ON "public"."client_projects" USING btree ("responsible_division_id");
CREATE INDEX IF NOT EXISTS "client_projects_status_idx" ON "public"."client_projects" USING btree ("status");
CREATE INDEX IF NOT EXISTS "client_projects_project_type_idx" ON "public"."client_projects" USING btree ("project_type");
CREATE INDEX IF NOT EXISTS "client_projects_organization_id_index" ON "public"."client_projects" USING btree ("organization_id");

CREATE TABLE IF NOT EXISTS "public"."audit_logs" (
  "id" bigint GENERATED ALWAYS AS IDENTITY (SEQUENCE NAME "audit_logs_id_seq") PRIMARY KEY NOT NULL,
  "actor_user_id" uuid,
  "action" varchar(100) NOT NULL,
  "entity_type" varchar(100) NOT NULL,
  "entity_id" text,
  "details" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "organization_id" text,
  CONSTRAINT "audit_logs_actor_user_id_app_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."app_users"("id") ON DELETE SET NULL,
  CONSTRAINT "audit_logs_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "auth"."organizations"("id") ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "audit_logs_created_idx" ON "public"."audit_logs" USING btree ("created_at" DESC);
CREATE INDEX IF NOT EXISTS "audit_logs_entity_idx" ON "public"."audit_logs" USING btree ("entity_type", "entity_id");
CREATE INDEX IF NOT EXISTS "audit_logs_organization_id_index" ON "public"."audit_logs" USING btree ("organization_id");

CREATE TABLE IF NOT EXISTS "public"."role_permissions" (
  "role_id" uuid NOT NULL,
  "permission_id" uuid NOT NULL,
  CONSTRAINT "role_permissions_role_id_permission_id_pk" PRIMARY KEY ("role_id", "permission_id"),
  CONSTRAINT "role_permissions_role_id_roles_id_fk" FOREIGN KEY ("role_id") REFERENCES "public"."roles"("id") ON DELETE CASCADE,
  CONSTRAINT "role_permissions_permission_id_permissions_id_fk" FOREIGN KEY ("permission_id") REFERENCES "public"."permissions"("id") ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS "public"."follow_ups" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" text NOT NULL,
  "account_id" uuid,
  "contact_name" varchar(120) NOT NULL,
  "type" varchar(20) DEFAULT 'Call' NOT NULL,
  "subject" varchar(200) NOT NULL,
  "description" text,
  "due_date" timestamp with time zone,
  "priority" varchar(20) DEFAULT 'Normal' NOT NULL,
  "status" varchar(20) DEFAULT 'Outstanding' NOT NULL,
  "completed_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "follow_ups_organization_id_required_check" CHECK ("organization_id" IS NOT NULL),
  CONSTRAINT "follow_ups_type_check" CHECK ("type"::text = ANY (ARRAY['Call', 'Email', 'Meeting', 'Task']::text[])),
  CONSTRAINT "follow_ups_priority_check" CHECK ("priority"::text = ANY (ARRAY['Urgent', 'High', 'Normal', 'Low']::text[])),
  CONSTRAINT "follow_ups_status_check" CHECK ("status"::text = ANY (ARRAY['Outstanding', 'Completed']::text[])),
  CONSTRAINT "follow_ups_subject_not_blank" CHECK (length(TRIM(BOTH FROM "subject")) > 0),
  CONSTRAINT "follow_ups_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "auth"."organizations"("id") ON DELETE RESTRICT,
  CONSTRAINT "follow_ups_account_id_crm_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."crm_accounts"("id") ON DELETE SET NULL,
  CONSTRAINT "follow_ups_account_organization_fk" FOREIGN KEY ("account_id", "organization_id") REFERENCES "public"."crm_accounts"("id", "organization_id") ON DELETE SET NULL ("account_id"),
  CONSTRAINT "follow_ups_id_organization_id_unique" UNIQUE ("id", "organization_id")
);
CREATE INDEX IF NOT EXISTS "follow_ups_organization_id_index" ON "public"."follow_ups" USING btree ("organization_id");
CREATE INDEX IF NOT EXISTS "follow_ups_account_id_index" ON "public"."follow_ups" USING btree ("account_id");

CREATE TABLE IF NOT EXISTS "public"."user_roles" (
  "user_id" uuid NOT NULL,
  "role_id" uuid NOT NULL,
  "assigned_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "user_roles_user_id_role_id_pk" PRIMARY KEY ("user_id", "role_id"),
  CONSTRAINT "user_roles_user_id_app_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."app_users"("id") ON DELETE CASCADE,
  CONSTRAINT "user_roles_role_id_roles_id_fk" FOREIGN KEY ("role_id") REFERENCES "public"."roles"("id") ON DELETE RESTRICT
);

-- ---------------------------------------------------------------------------
-- 4. Tenant "required" checks that are intentionally NOT VALID
--    (legacy-row quarantine, exactly as migration 0001 leaves them).
--    Added via guarded ALTER so the semantics match the live schema.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  chk record;
BEGIN
  FOR chk IN
    SELECT * FROM (VALUES
      ('divisions', 'divisions_organization_id_required_check'),
      ('crm_accounts', 'crm_accounts_organization_id_required_check'),
      ('crm_contacts', 'crm_contacts_organization_id_required_check'),
      ('crm_notes', 'crm_notes_organization_id_required_check'),
      ('crm_account_relationships', 'crm_account_relationships_organization_id_required_check'),
      ('client_projects', 'client_projects_organization_id_required_check'),
      ('audit_logs', 'audit_logs_organization_id_required_check')
    ) AS t(tbl, con)
  LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = chk.con) THEN
      EXECUTE format(
        'ALTER TABLE "public".%I ADD CONSTRAINT %I CHECK ("organization_id" IS NOT NULL) NOT VALID',
        chk.tbl, chk.con
      );
    END IF;
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- 5. Row-level security (mirrors 0004_rls_tenant_isolation.sql)
--    ENABLE + FORCE + one SELECT/INSERT/UPDATE/DELETE policy per table,
--    keyed on the transaction-local GUC app.current_organization_id.
--    Fail-closed: an absent GUC is NULL, so no rows match.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  t text;
  tables text[] := ARRAY[
    'crm_accounts','crm_contacts','crm_notes','crm_account_relationships',
    'divisions','client_projects','opportunities','follow_ups','audit_logs'
  ];
BEGIN
  FOREACH t IN ARRAY tables LOOP
    EXECUTE format('ALTER TABLE "public".%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE "public".%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON "public".%I', t || '_tenant_select', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON "public".%I', t || '_tenant_insert', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON "public".%I', t || '_tenant_update', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON "public".%I', t || '_tenant_delete', t);
    EXECUTE format(
      'CREATE POLICY %I ON "public".%I FOR SELECT USING ("organization_id" = current_setting(''app.current_organization_id'', true))',
      t || '_tenant_select', t
    );
    EXECUTE format(
      'CREATE POLICY %I ON "public".%I FOR INSERT WITH CHECK ("organization_id" = current_setting(''app.current_organization_id'', true))',
      t || '_tenant_insert', t
    );
    EXECUTE format(
      'CREATE POLICY %I ON "public".%I FOR UPDATE USING ("organization_id" = current_setting(''app.current_organization_id'', true)) WITH CHECK ("organization_id" = current_setting(''app.current_organization_id'', true))',
      t || '_tenant_update', t
    );
    EXECUTE format(
      'CREATE POLICY %I ON "public".%I FOR DELETE USING ("organization_id" = current_setting(''app.current_organization_id'', true))',
      t || '_tenant_delete', t
    );
  END LOOP;
END $$;

COMMIT;

-- ============================================================================
-- Rollback (only if this baseline must be reversed on a fresh database):
--   This file only creates objects; reversing it means dropping the database
--   (fresh install) or dropping the created objects explicitly. There is NO
--   in-place rollback that preserves data, because it is a full-schema create.
--   Never run such a rollback against the live staging or production database.
-- ============================================================================
