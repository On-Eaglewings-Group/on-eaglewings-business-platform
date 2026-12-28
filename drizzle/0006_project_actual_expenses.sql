-- Track one current actual-expense total per project in its existing currency.
-- Existing rows remain NULL; this migration does not invent historical amounts.
ALTER TABLE "public"."client_projects"
  ADD COLUMN "actual_expense" numeric(14, 2);
--> statement-breakpoint
ALTER TABLE "public"."client_projects"
  ADD CONSTRAINT "client_projects_actual_expense_check"
    CHECK ("actual_expense" IS NULL OR "actual_expense" >= 0::numeric);
