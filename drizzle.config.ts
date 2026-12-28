import dotenv from "dotenv";
import { defineConfig } from "drizzle-kit";
import { parseStagingDatabaseUrl } from "./src/lib/db/database-url";

dotenv.config({ path: ".env.local" });
dotenv.config();

const rawStagingDatabaseUrl = process.env.OEG_STAGING_DATABASE_URL?.trim();

if (!rawStagingDatabaseUrl) {
  throw new Error("OEG_STAGING_DATABASE_URL is required for Drizzle operations.");
}
const stagingDatabaseUrl = parseStagingDatabaseUrl(
  rawStagingDatabaseUrl,
  "OEG_STAGING_DATABASE_URL",
);

export default defineConfig({
  dialect: "postgresql",
  schema: ["./src/db/auth-schema.ts"],
  out: "./drizzle",
  schemaFilter: ["auth"],
  migrations: {
    schema: "drizzle",
  },
  dbCredentials: {
    url: stagingDatabaseUrl,
  },
});
