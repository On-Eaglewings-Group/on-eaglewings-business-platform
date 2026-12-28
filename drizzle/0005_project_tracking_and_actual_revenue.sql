-- Add internal project classification, project delivery tracking, and actual
-- opportunity revenue. Existing client project rows retain their account and
-- receive the safe default project_type='client', priority='Normal', progress=0.
-- This migration is journal-managed and must only run after the reviewed schema
-- reconciliation has created the current application tables.
ALTER TABLE "public"."client_projects"
  ALTER COLUMN "client_account_id" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "public"."client_projects"
  ADD COLUMN "project_type" varchar(20) DEFAULT 'client' NOT NULL,
  ADD COLUMN "priority" varchar(20) DEFAULT 'Normal' NOT NULL,
  ADD COLUMN "progress" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "public"."client_projects"
  ADD CONSTRAINT "client_projects_project_type_check"
    CHECK ("project_type" IN ('client', 'internal')),
  ADD CONSTRAINT "client_projects_project_type_account_check"
    CHECK (("project_type" = 'client' AND "client_account_id" IS NOT NULL)
        OR ("project_type" = 'internal' AND "client_account_id" IS NULL
            AND "responsible_division_id" IS NOT NULL)),
  ADD CONSTRAINT "client_projects_priority_check"
    CHECK ("priority" IN ('Urgent', 'High', 'Normal', 'Low')),
  ADD CONSTRAINT "client_projects_progress_check"
    CHECK ("progress" BETWEEN 0 AND 100);
--> statement-breakpoint
CREATE INDEX "client_projects_project_type_idx"
  ON "public"."client_projects" USING btree ("project_type");
--> statement-breakpoint
ALTER TABLE "public"."opportunities"
  ADD COLUMN "actual_revenue" numeric(14, 2);
--> statement-breakpoint
ALTER TABLE "public"."opportunities"
  ADD CONSTRAINT "opportunities_actual_revenue_check"
    CHECK ("actual_revenue" IS NULL OR "actual_revenue" >= 0::numeric);
