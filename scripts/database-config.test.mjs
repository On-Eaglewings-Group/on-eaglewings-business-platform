import assert from "node:assert/strict";
import test from "node:test";
import {
  STAGING_HOSTNAMES,
  parseStagingDatabaseUrl,
  resolveDatabaseUrl,
} from "../src/lib/db/database-url.ts";

// The approved staging endpoint (never printed as a real credential — these are
// synthetic fixtures only).
const STAGING_HOST = STAGING_HOSTNAMES[0];

const stagingAppUrl = `postgresql://oeg_app:synthetic@${STAGING_HOST}/neondb?sslmode=require`;
const stagingOwnerUrl = `postgresql://owner:synthetic@${STAGING_HOST}/neondb?sslmode=require`;
const productionUrl =
  "postgresql://prod_user:synthetic@prod-db.example.internal/neondb?sslmode=require";
const invalidHostUrl =
  "postgresql://oeg_app:synthetic@not-the-staging-host.example.com/neondb?sslmode=require";

// ---------------------------------------------------------------------------
// Local development (NODE_ENV !== "production")
// ---------------------------------------------------------------------------

test("local development selects the staging application role", () => {
  const resolved = resolveDatabaseUrl({
    NODE_ENV: "development",
    OEG_STAGING_APP_DATABASE_URL: stagingAppUrl,
    OEG_STAGING_DATABASE_URL: stagingOwnerUrl,
  });
  assert.equal(resolved, stagingAppUrl);
});

test("local development falls back to the staging owner URL", () => {
  const resolved = resolveDatabaseUrl({
    NODE_ENV: "test",
    OEG_STAGING_DATABASE_URL: stagingOwnerUrl,
  });
  assert.equal(resolved, stagingOwnerUrl);
});

test("local development fails closed when neither staging URL is set", () => {
  assert.throws(
    () => resolveDatabaseUrl({ NODE_ENV: "development" }),
    /required when NODE_ENV is not production/,
  );
});

// ---------------------------------------------------------------------------
// Vercel Preview (VERCEL_ENV === "preview", NODE_ENV === "production")
// ---------------------------------------------------------------------------

test("Vercel Preview selects only the staging application role", () => {
  const resolved = resolveDatabaseUrl({
    NODE_ENV: "production",
    VERCEL_ENV: "preview",
    OEG_STAGING_APP_DATABASE_URL: stagingAppUrl,
    OEG_STAGING_DATABASE_URL: stagingOwnerUrl,
    DATABASE_URL: productionUrl,
  });
  assert.equal(resolved, stagingAppUrl);
});

test("Vercel Preview rejects a missing staging application URL (no broader-role fallback)", () => {
  assert.throws(
    () =>
      resolveDatabaseUrl({
        NODE_ENV: "production",
        VERCEL_ENV: "preview",
        OEG_STAGING_DATABASE_URL: stagingOwnerUrl,
      }),
    /OEG_STAGING_APP_DATABASE_URL is required/,
  );
});

test("Vercel Preview rejects an invalid hostname", () => {
  assert.throws(
    () =>
      resolveDatabaseUrl({
        NODE_ENV: "production",
        VERCEL_ENV: "preview",
        OEG_STAGING_APP_DATABASE_URL: invalidHostUrl,
      }),
    /approved Neon staging hostname/,
  );
});

test("Vercel Preview rejects a missing or invalid TLS requirement", () => {
  for (const url of [
    `postgresql://oeg_app:synthetic@${STAGING_HOST}/neondb`,
    `postgresql://oeg_app:synthetic@${STAGING_HOST}/neondb?sslmode=prefer`,
    `postgresql://oeg_app:synthetic@${STAGING_HOST}/neondb?sslmode=require&sslmode=require`,
  ]) {
    assert.throws(
      () =>
        resolveDatabaseUrl({
          NODE_ENV: "production",
          VERCEL_ENV: "preview",
          OEG_STAGING_APP_DATABASE_URL: url,
        }),
      /sslmode=require/,
    );
  }
});

test("Vercel Preview rejects the wrong database path", () => {
  assert.throws(
    () =>
      resolveDatabaseUrl({
        NODE_ENV: "production",
        VERCEL_ENV: "preview",
        OEG_STAGING_APP_DATABASE_URL: `postgresql://oeg_app:synthetic@${STAGING_HOST}/other?sslmode=require`,
      }),
    /neondb database/,
  );
});

test("Vercel Preview never falls back to DATABASE_URL", () => {
  let resolved;
  assert.throws(() => {
    resolved = resolveDatabaseUrl({
      NODE_ENV: "production",
      VERCEL_ENV: "preview",
      DATABASE_URL: productionUrl,
    });
  }, /OEG_STAGING_APP_DATABASE_URL is required/);
  assert.equal(resolved, undefined);
});

// ---------------------------------------------------------------------------
// Production (NODE_ENV === "production" and not Preview)
// ---------------------------------------------------------------------------

test("production selects only DATABASE_URL", () => {
  const resolved = resolveDatabaseUrl({
    NODE_ENV: "production",
    DATABASE_URL: productionUrl,
    OEG_STAGING_APP_DATABASE_URL: stagingAppUrl,
    OEG_STAGING_DATABASE_URL: stagingOwnerUrl,
  });
  assert.equal(resolved, productionUrl);
});

test("production rejects the staging hostname", () => {
  for (const url of [stagingAppUrl, stagingOwnerUrl]) {
    assert.throws(
      () => resolveDatabaseUrl({ NODE_ENV: "production", DATABASE_URL: url }),
      /production database, not the staging endpoint/,
    );
  }
});

test("production ignores OEG_STAGING_* variables", () => {
  const resolved = resolveDatabaseUrl({
    NODE_ENV: "production",
    OEG_STAGING_APP_DATABASE_URL: stagingAppUrl,
    OEG_STAGING_DATABASE_URL: stagingOwnerUrl,
  });
  assert.equal(resolved, undefined);
});

test("production fails closed without DATABASE_URL", () => {
  assert.equal(resolveDatabaseUrl({ NODE_ENV: "production" }), undefined);
});

test("production rejects a malformed DATABASE_URL", () => {
  assert.throws(
    () =>
      resolveDatabaseUrl({ NODE_ENV: "production", DATABASE_URL: "not-a-url" }),
    /valid PostgreSQL URL/,
  );
});

// ---------------------------------------------------------------------------
// Staging allow-list parser contract
// ---------------------------------------------------------------------------

test("parseStagingDatabaseUrl preserves the hostname, database and TLS checks", () => {
  assert.equal(
    parseStagingDatabaseUrl(stagingAppUrl, "OEG_STAGING_APP_DATABASE_URL"),
    stagingAppUrl,
  );
  assert.throws(
    () => parseStagingDatabaseUrl("http://x/y", "VAR"),
    /approved Neon staging hostname/,
  );
  assert.throws(
    () => parseStagingDatabaseUrl(invalidHostUrl, "VAR"),
    /approved Neon staging hostname/,
  );
  assert.throws(
    () =>
      parseStagingDatabaseUrl(
        `postgresql://oeg_app:synthetic@${STAGING_HOST}/other?sslmode=require`,
        "VAR",
      ),
    /neondb database/,
  );
  assert.throws(
    () =>
      parseStagingDatabaseUrl(
        `postgresql://oeg_app:synthetic@${STAGING_HOST}/neondb?sslmode=prefer`,
        "VAR",
      ),
    /sslmode=require/,
  );
});

// ---------------------------------------------------------------------------
// Default argument reads process.env and process state is restored
// ---------------------------------------------------------------------------

test("resolveDatabaseUrl defaults to process.env and tests restore process state", () => {
  const keys = [
    "NODE_ENV",
    "VERCEL_ENV",
    "DATABASE_URL",
    "OEG_STAGING_APP_DATABASE_URL",
    "OEG_STAGING_DATABASE_URL",
  ];
  const original = Object.fromEntries(keys.map((key) => [key, process.env[key]]));

  try {
    process.env.NODE_ENV = "production";
    process.env.VERCEL_ENV = "preview";
    process.env.DATABASE_URL = productionUrl;
    process.env.OEG_STAGING_APP_DATABASE_URL = stagingAppUrl;
    delete process.env.OEG_STAGING_DATABASE_URL;

    assert.equal(resolveDatabaseUrl(), stagingAppUrl);
  } finally {
    for (const key of keys) {
      const value = original[key];
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  }

  for (const key of keys) {
    assert.equal(process.env[key], original[key], `${key} must be restored`);
  }
});
