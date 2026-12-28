-- Staging migration for Better Auth database-backed rate limiting
CREATE TABLE IF NOT EXISTS "auth"."rate_limits" (
  "id" text PRIMARY KEY NOT NULL,
  "key" text NOT NULL,
  "count" integer NOT NULL,
  "last_request" bigint NOT NULL,
  CONSTRAINT "rate_limits_key_unique" UNIQUE ("key")
);
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "auth"."rate_limits" TO "oeg_app";
