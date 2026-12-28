-- Reviewed staging migration for opportunities and follow_ups (tenant-scoped)
CREATE TABLE IF NOT EXISTS "public"."opportunities" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" text NOT NULL REFERENCES "auth"."organizations"("id") ON DELETE RESTRICT,
  "account_id" uuid REFERENCES "public"."crm_accounts"("id") ON DELETE SET NULL,
  "division_id" uuid REFERENCES "public"."divisions"("id") ON DELETE SET NULL,
  "title" varchar(200) NOT NULL,
  "value" numeric,
  "currency" char(3),
  "stage" varchar(50) DEFAULT 'Prospecting' NOT NULL,
  "probability" numeric(5, 2) DEFAULT '0',
  "expected_close_date" date,
  "source" varchar(100),
  "owner_id" uuid REFERENCES "public"."app_users"("id") ON DELETE SET NULL,
  "next_action" text,
  "follow_up_date" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "opportunities_title_not_blank" CHECK (length(TRIM(BOTH FROM "title")) > 0),
  CONSTRAINT "opportunities_value_check" CHECK ("value" IS NULL OR "value" >= 0::numeric),
  CONSTRAINT "opportunities_currency_check" CHECK ("currency" IS NULL OR "currency" ~ '^[A-Z]{3}$'),
  CONSTRAINT "opportunities_stage_check" CHECK ("stage"::text = ANY (ARRAY['Prospecting', 'Qualification', 'Proposal', 'Negotiation', 'Closed Won', 'Closed Lost']::text[])),
  CONSTRAINT "opportunities_organization_id_required_check" CHECK ("organization_id" IS NOT NULL),
  CONSTRAINT "opportunities_id_organization_id_unique" UNIQUE ("id", "organization_id"),
  CONSTRAINT "opportunities_account_organization_fk" FOREIGN KEY ("account_id", "organization_id") REFERENCES "public"."crm_accounts"("id", "organization_id") ON DELETE SET NULL (account_id),
  CONSTRAINT "opportunities_division_organization_fk" FOREIGN KEY ("division_id", "organization_id") REFERENCES "public"."divisions"("id", "organization_id") ON DELETE SET NULL (division_id)
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "opportunities_organization_id_index" ON "public"."opportunities" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "opportunities_account_id_index" ON "public"."opportunities" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "opportunities_division_id_index" ON "public"."opportunities" USING btree ("division_id");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "public"."follow_ups" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" text NOT NULL REFERENCES "auth"."organizations"("id") ON DELETE RESTRICT,
  "account_id" uuid REFERENCES "public"."crm_accounts"("id") ON DELETE SET NULL,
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
  CONSTRAINT "follow_ups_id_organization_id_unique" UNIQUE ("id", "organization_id"),
  CONSTRAINT "follow_ups_account_organization_fk" FOREIGN KEY ("account_id", "organization_id") REFERENCES "public"."crm_accounts"("id", "organization_id") ON DELETE SET NULL (account_id)
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "follow_ups_organization_id_index" ON "public"."follow_ups" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "follow_ups_account_id_index" ON "public"."follow_ups" USING btree ("account_id");
