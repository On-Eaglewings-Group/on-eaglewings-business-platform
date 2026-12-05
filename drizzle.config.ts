import dotenv from "dotenv";
import { defineConfig } from "drizzle-kit";

dotenv.config({ path: ".env.local" });
dotenv.config();

const expectedStagingHostname = "ep-weathered-meadow-bhmx8z4j.c-10.eu-central-1.aws.neon.tech";
const stagingDatabaseUrl = process.env.OEG_STAGING_DATABASE_URL?.trim();

if (!stagingDatabaseUrl) {
  throw new Error("OEG_STAGING_DATABASE_URL is required for Drizzle operations.");
}

let stagingUrl: URL;
try {
  stagingUrl = new URL(stagingDatabaseUrl);
} catch {
  throw new Error("OEG_STAGING_DATABASE_URL must be a valid PostgreSQL connection URL.");
}

if (
  (stagingUrl.protocol !== "postgres:" && stagingUrl.protocol !== "postgresql:") ||
  stagingUrl.hostname !== expectedStagingHostname
) {
  throw new Error("OEG_STAGING_DATABASE_URL must target the approved staging hostname.");
}

if (stagingUrl.pathname !== "/neondb") {
  throw new Error("OEG_STAGING_DATABASE_URL must target the approved staging database.");
}

if (stagingUrl.searchParams.get("sslmode")?.toLowerCase() !== "require") {
  throw new Error("OEG_STAGING_DATABASE_URL must require SSL.");
}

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
