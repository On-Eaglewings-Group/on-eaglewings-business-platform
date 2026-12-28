import assert from "node:assert/strict";
import test from "node:test";
import { CAPTURE_TARGETS, resolveCaptureTarget } from "./capture-staging-state.mjs";
import { parseOperatorConnectionString, verifiedTlsConnectionString } from "./staging-migration-core.mjs";

test("read-only capture targets pin distinct rehearsal and historical endpoints", () => {
  const rehearsal = resolveCaptureTarget("rehearsal");
  const historical = resolveCaptureTarget("historicalBaseline");
  assert.equal(rehearsal.branchId, "br-purple-silence-bhexzvvh");
  assert.equal(rehearsal.endpointId, "ep-solitary-dew-bhcvubip");
  assert.equal(rehearsal.connectionVariable, "OEG_STAGING_DATABASE_URL");
  assert.equal(historical.branchId, "br-dry-meadow-bha3a51l");
  assert.equal(historical.endpointId, "ep-snowy-boat-bh4r2myl");
  assert.equal(historical.connectionVariable, "OEG_HISTORICAL_BASELINE_DATABASE_URL");
  assert.notEqual(historical.hostname, rehearsal.hostname);
  assert.throws(() => resolveCaptureTarget("production"), /must be rehearsal or historicalBaseline/);
});

test("operator URL validation stays pinned to the selected capture target and TLS", () => {
  const target = CAPTURE_TARGETS.historicalBaseline;
  const valid = `postgresql://neondb_owner:unit-test-only@${target.hostname}/neondb?sslmode=require&channel_binding=require`;
  assert.equal(parseOperatorConnectionString(valid, target).hostname, target.hostname);
  const otherHost = valid.replace(target.hostname, CAPTURE_TARGETS.rehearsal.hostname);
  assert.throws(() => parseOperatorConnectionString(otherHost, target), /pinned endpoint/);
  const noTls = valid.replace("sslmode=require", "sslmode=disable");
  assert.throws(() => parseOperatorConnectionString(noTls, target), /pinned endpoint/);
  assert.equal(new URL(verifiedTlsConnectionString(valid)).searchParams.get("sslmode"), "verify-full");
});
