import assert from "node:assert/strict";
import test from "node:test";
import { getSafeAuthErrorMessage } from "../src/lib/auth/safe-auth-error.ts";

const options = { isProduction: false, localOrigin: "http://localhost:3000" };

test("maps credential, origin, and server failures to safe actionable messages", () => {
  assert.match(getSafeAuthErrorMessage({ status: 401 }, options), /Email or password/);
  assert.match(getSafeAuthErrorMessage({ code: "INVALID_ORIGIN" }, options), /localhost:3000/);
  assert.match(getSafeAuthErrorMessage({ status: 503 }, options), /auth\.request_failed/);
  assert.doesNotMatch(getSafeAuthErrorMessage({ status: 503 }, options), /secret|password|postgresql:\/\//i);
});

test("distinguishes network failures from unexpected sign-in flow errors without exposing details", () => {
  assert.match(getSafeAuthErrorMessage(new TypeError("Failed to fetch"), options), /could not be reached/);
  const unexpected = getSafeAuthErrorMessage(new Error("sensitive internal detail"), options);
  assert.match(unexpected, /browser network request/);
  assert.doesNotMatch(unexpected, /sensitive internal detail/);
});
