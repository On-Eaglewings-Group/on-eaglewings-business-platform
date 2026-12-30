import assert from "node:assert/strict";
import test from "node:test";
import {
  STAGING_HOSTNAMES,
  STAGING_TARGET,
  CLEAN_DEVELOPMENT_TARGET,
  CLEAN_DEVELOPMENT_HOSTNAMES,
  parseCleanDevelopmentDatabaseUrl,
  parseStagingDatabaseUrl,
  resolveDatabaseUrl,
} from "../src/lib/db/database-url.ts";

// The approved staging endpoint (never printed as a real credential — these are
// synthetic fixtures only).
const STAGING_HOST = STAGING_HOSTNAMES[0];
const CLEAN_HOST = CLEAN_DEVELOPMENT_HOSTNAMES[0];
const cleanAppUrl = `postgresql://oeg_office_dev_app:synthetic@${CLEAN_HOST}/oeg_office_dev?sslmode=verify-full&channel_binding=require`;

const stagingAppUrl = `postgresql://oeg_app:synthetic@${STAGING_HOST}/neondb?sslmode=verify-full`;
const stagingOwnerUrl = `postgresql://owner:synthetic@${STAGING_HOST}/neondb?sslmode=verify-full`;
const oldStagingUrl =
  "postgresql://oeg_app:synthetic@ep-weathered-meadow-bhmx8z4j.c-10.eu-central-1.aws.neon.tech/neondb?sslmode=require";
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

test("local application runtime requires the least-privilege app role", () => {
  assert.throws(
    () => resolveDatabaseUrl({ NODE_ENV: "test", OEG_STAGING_DATABASE_URL: stagingOwnerUrl }),
    /OEG_STAGING_APP_DATABASE_URL is required/,
  );
  assert.throws(
    () => parseStagingDatabaseUrl(stagingOwnerUrl, "OEG_STAGING_APP_DATABASE_URL"),
    /least-privilege oeg_app role/,
  );
});

test("local development fails closed when neither staging URL is set", () => {
  assert.throws(
    () => resolveDatabaseUrl({ NODE_ENV: "development" }),
    /OEG_STAGING_APP_DATABASE_URL is required for local application runtime/,
  );
});

// ---------------------------------------------------------------------------
// Vercel Preview uses the pinned clean-development runtime URL.
// ---------------------------------------------------------------------------

test("Vercel Preview selects only the clean-development application role", () => {
  const resolved = resolveDatabaseUrl({
    NODE_ENV: "production",
    VERCEL_ENV: "preview",
    OEG_STAGING_APP_DATABASE_URL: stagingAppUrl,
    OEG_STAGING_DATABASE_URL: stagingOwnerUrl,
    DATABASE_URL: productionUrl,
    OEG_CLEAN_DEVELOPMENT_APP_DATABASE_URL: cleanAppUrl,
  });
  assert.equal(resolved, cleanAppUrl);
});

test("Vercel Preview rejects a missing clean-development application URL (no fallback)", () => {
  assert.throws(
    () =>
      resolveDatabaseUrl({
        NODE_ENV: "production",
        VERCEL_ENV: "preview",
        OEG_STAGING_DATABASE_URL: stagingOwnerUrl,
      }),
    /OEG_CLEAN_DEVELOPMENT_APP_DATABASE_URL is required/,
  );
});

test("Vercel Preview rejects an invalid hostname", () => {
  assert.throws(
    () =>
      resolveDatabaseUrl({
        NODE_ENV: "production",
        VERCEL_ENV: "preview",
        OEG_CLEAN_DEVELOPMENT_APP_DATABASE_URL: cleanAppUrl.replace(CLEAN_HOST, "not-the-clean-host.example"),
      }),
    /exact clean-development endpoint/,
  );
});

test("only the verified rehearsal endpoint is accepted for staging", () => {
  assert.equal(STAGING_TARGET.projectId, "autumn-paper-57951420");
  assert.equal(STAGING_TARGET.branchId, "br-purple-silence-bhexzvvh");
  assert.equal(STAGING_TARGET.branchName, "oeg-office-reconciliation-rehearsal-20261216");
  assert.equal(STAGING_TARGET.parentBranchId, "br-lively-heart-bhhc2fce");
  assert.equal(STAGING_TARGET.endpointId, "ep-solitary-dew-bhcvubip");
  assert.equal(STAGING_HOST, "ep-solitary-dew-bhcvubip.c-10.eu-central-1.aws.neon.tech");
  assert.throws(
    () => parseStagingDatabaseUrl(oldStagingUrl, "OEG_STAGING_APP_DATABASE_URL"),
    /approved Neon staging hostname/,
  );
  assert.throws(
    () => parseStagingDatabaseUrl(productionUrl, "OEG_STAGING_APP_DATABASE_URL"),
    /approved Neon staging hostname/,
  );
  assert.throws(
    () => parseStagingDatabaseUrl(`${stagingAppUrl}&host=production.example.com`, "OEG_STAGING_APP_DATABASE_URL"),
    /unsupported connection option/,
  );
  assert.throws(
    () => parseStagingDatabaseUrl(`${stagingAppUrl}&port=5432`, "OEG_STAGING_APP_DATABASE_URL"),
    /unsupported connection option/,
  );
});

test("Vercel Preview rejects a missing or invalid TLS requirement", () => {
  for (const url of [
    cleanAppUrl.replace("?sslmode=verify-full&channel_binding=require", ""),
    cleanAppUrl.replace("sslmode=verify-full", "sslmode=require"),
    `${cleanAppUrl}&sslmode=verify-full`,
  ]) {
    assert.throws(
      () =>
        resolveDatabaseUrl({
          NODE_ENV: "production",
          VERCEL_ENV: "preview",
          OEG_CLEAN_DEVELOPMENT_APP_DATABASE_URL: url,
        }),
      /exact clean-development endpoint/,
    );
  }
});

test("Vercel Preview rejects the wrong database path", () => {
  assert.throws(
    () =>
      resolveDatabaseUrl({
        NODE_ENV: "production",
        VERCEL_ENV: "preview",
        OEG_CLEAN_DEVELOPMENT_APP_DATABASE_URL: cleanAppUrl.replace("/oeg_office_dev?", "/other?"),
      }),
    /exact clean-development endpoint/,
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
  }, /OEG_CLEAN_DEVELOPMENT_APP_DATABASE_URL is required/);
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
  for (const url of [stagingAppUrl, stagingOwnerUrl, oldStagingUrl]) {
    assert.throws(
      () => resolveDatabaseUrl({ NODE_ENV: "production", DATABASE_URL: url }),
      /production database, not a development or staging endpoint/,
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

test("production rejects URL query parameters that can override the connection target", () => {
  assert.throws(
    () => resolveDatabaseUrl({
      NODE_ENV: "production",
      DATABASE_URL: `${productionUrl}&host=${STAGING_HOST}`,
    }),
    /must not contain connection parameters that override its target/,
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
        `postgresql://oeg_app:synthetic@${STAGING_HOST}/other?sslmode=verify-full`,
        "VAR",
      ),
    /neondb database/,
  );
  assert.throws(
    () =>
      parseStagingDatabaseUrl(
        `postgresql://oeg_app:synthetic@${STAGING_HOST}/neondb?sslmode=require`,
        "VAR",
      ),
    /sslmode=verify-full/,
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
    "OEG_CLEAN_DEVELOPMENT_APP_DATABASE_URL",
  ];
  const original = Object.fromEntries(keys.map((key) => [key, process.env[key]]));

  try {
    process.env.NODE_ENV = "production";
    process.env.VERCEL_ENV = "preview";
    process.env.DATABASE_URL = productionUrl;
    process.env.OEG_STAGING_APP_DATABASE_URL = stagingAppUrl;
    process.env.OEG_CLEAN_DEVELOPMENT_APP_DATABASE_URL = cleanAppUrl;
    delete process.env.OEG_STAGING_DATABASE_URL;

    assert.equal(resolveDatabaseUrl(), cleanAppUrl);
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

test("clean development is independently pinned to the exact database, endpoint and runtime role", () => {
  assert.deepEqual(CLEAN_DEVELOPMENT_TARGET, {
    projectId: "autumn-paper-57951420", branchId: "br-billowing-hat-bhauot74",
    branchName: "oeg-office-clean-development-20261224", database: "oeg_office_dev", databaseId: 392924,
    endpointId: "ep-billowing-resonance-bheuduj6", hostname: "ep-billowing-resonance-bheuduj6.c-10.eu-central-1.aws.neon.tech",
    postgresMajor: 18, operatorRole: "neondb_owner", runtimeRole: "oeg_office_dev_app",
  });
  assert.equal(parseCleanDevelopmentDatabaseUrl(cleanAppUrl), cleanAppUrl);
  for (const url of [
    cleanAppUrl.replace("oeg_office_dev_app", "neondb_owner"),
    cleanAppUrl.replace("oeg_office_dev", "neondb"),
    cleanAppUrl.replace(CLEAN_HOST, STAGING_HOST),
    cleanAppUrl.replace(CLEAN_HOST, "pooled-clean.example.neon.tech"),
    cleanAppUrl.replace("sslmode=verify-full", "sslmode=require"),
    cleanAppUrl.replace("channel_binding=require", "channel_binding=prefer"),
    `${cleanAppUrl}&host=other.example`,
  ]) assert.throws(() => parseCleanDevelopmentDatabaseUrl(url), /exact clean-development endpoint/);
});

test("local clean target takes precedence and Preview rejects any staging fallback", () => {
  assert.equal(resolveDatabaseUrl({ NODE_ENV: "development", OEG_CLEAN_DEVELOPMENT_APP_DATABASE_URL: cleanAppUrl }), cleanAppUrl);
  assert.throws(() => resolveDatabaseUrl({ NODE_ENV: "development", OEG_CLEAN_DEVELOPMENT_APP_DATABASE_URL: cleanAppUrl.replace(CLEAN_HOST, STAGING_HOST), OEG_STAGING_APP_DATABASE_URL: stagingAppUrl }), /exact clean-development/);
  assert.equal(resolveDatabaseUrl({ NODE_ENV: "production", VERCEL_ENV: "preview", OEG_CLEAN_DEVELOPMENT_APP_DATABASE_URL: cleanAppUrl, OEG_STAGING_APP_DATABASE_URL: stagingAppUrl }), cleanAppUrl);
  assert.throws(() => resolveDatabaseUrl({ NODE_ENV: "production", DATABASE_URL: cleanAppUrl }), /development or staging endpoint/);
});
