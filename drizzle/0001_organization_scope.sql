ALTER TABLE "public"."divisions" ADD COLUMN "organization_id" text;--> statement-breakpoint
ALTER TABLE "public"."crm_accounts" ADD COLUMN "organization_id" text;--> statement-breakpoint
ALTER TABLE "public"."crm_contacts" ADD COLUMN "organization_id" text;--> statement-breakpoint
ALTER TABLE "public"."crm_notes" ADD COLUMN "organization_id" text;--> statement-breakpoint
ALTER TABLE "public"."crm_account_relationships" ADD COLUMN "organization_id" text;--> statement-breakpoint
ALTER TABLE "public"."client_projects" ADD COLUMN "organization_id" text;--> statement-breakpoint
ALTER TABLE "public"."audit_logs" ADD COLUMN "organization_id" text;--> statement-breakpoint
ALTER TABLE "public"."divisions" ADD CONSTRAINT "divisions_organization_id_required_check" CHECK ("organization_id" IS NOT NULL) NOT VALID;--> statement-breakpoint
ALTER TABLE "public"."crm_accounts" ADD CONSTRAINT "crm_accounts_organization_id_required_check" CHECK ("organization_id" IS NOT NULL) NOT VALID;--> statement-breakpoint
ALTER TABLE "public"."crm_contacts" ADD CONSTRAINT "crm_contacts_organization_id_required_check" CHECK ("organization_id" IS NOT NULL) NOT VALID;--> statement-breakpoint
ALTER TABLE "public"."crm_notes" ADD CONSTRAINT "crm_notes_organization_id_required_check" CHECK ("organization_id" IS NOT NULL) NOT VALID;--> statement-breakpoint
ALTER TABLE "public"."crm_account_relationships" ADD CONSTRAINT "crm_account_relationships_organization_id_required_check" CHECK ("organization_id" IS NOT NULL) NOT VALID;--> statement-breakpoint
ALTER TABLE "public"."client_projects" ADD CONSTRAINT "client_projects_organization_id_required_check" CHECK ("organization_id" IS NOT NULL) NOT VALID;--> statement-breakpoint
ALTER TABLE "public"."audit_logs" ADD CONSTRAINT "audit_logs_organization_id_required_check" CHECK ("organization_id" IS NOT NULL) NOT VALID;--> statement-breakpoint
ALTER TABLE "public"."crm_accounts" ADD CONSTRAINT "crm_accounts_id_organization_id_unique" UNIQUE ("id", "organization_id");--> statement-breakpoint
ALTER TABLE "public"."divisions" ADD CONSTRAINT "divisions_id_organization_id_unique" UNIQUE ("id", "organization_id");--> statement-breakpoint
ALTER TABLE "public"."divisions" ADD CONSTRAINT "divisions_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "auth"."organizations"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "public"."crm_accounts" ADD CONSTRAINT "crm_accounts_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "auth"."organizations"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "public"."crm_contacts" ADD CONSTRAINT "crm_contacts_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "auth"."organizations"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "public"."crm_notes" ADD CONSTRAINT "crm_notes_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "auth"."organizations"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "public"."crm_account_relationships" ADD CONSTRAINT "crm_account_relationships_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "auth"."organizations"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "public"."client_projects" ADD CONSTRAINT "client_projects_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "auth"."organizations"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "public"."audit_logs" ADD CONSTRAINT "audit_logs_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "auth"."organizations"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "public"."crm_contacts" ADD CONSTRAINT "crm_contacts_account_organization_fk" FOREIGN KEY ("account_id", "organization_id") REFERENCES "public"."crm_accounts"("id", "organization_id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "public"."crm_notes" ADD CONSTRAINT "crm_notes_account_organization_fk" FOREIGN KEY ("account_id", "organization_id") REFERENCES "public"."crm_accounts"("id", "organization_id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "public"."crm_account_relationships" ADD CONSTRAINT "crm_account_relationships_account_organization_fk" FOREIGN KEY ("account_id", "organization_id") REFERENCES "public"."crm_accounts"("id", "organization_id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "public"."client_projects" ADD CONSTRAINT "client_projects_account_organization_fk" FOREIGN KEY ("client_account_id", "organization_id") REFERENCES "public"."crm_accounts"("id", "organization_id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "public"."client_projects" ADD CONSTRAINT "client_projects_division_organization_fk" FOREIGN KEY ("responsible_division_id", "organization_id") REFERENCES "public"."divisions"("id", "organization_id") ON DELETE SET NULL (responsible_division_id);--> statement-breakpoint
CREATE INDEX "divisions_organization_id_index" ON "public"."divisions" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "crm_accounts_organization_id_index" ON "public"."crm_accounts" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "crm_contacts_organization_id_index" ON "public"."crm_contacts" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "crm_notes_organization_id_index" ON "public"."crm_notes" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "crm_account_relationships_organization_id_index" ON "public"."crm_account_relationships" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "client_projects_organization_id_index" ON "public"."client_projects" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "audit_logs_organization_id_index" ON "public"."audit_logs" USING btree ("organization_id");
