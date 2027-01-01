import assert from "node:assert/strict";
import test from "node:test";
import { logAuthError } from "../src/lib/auth/log-auth-error.ts";

test("auth diagnostics keep the SQLSTATE but remove SQL, query parameters, and secrets", () => {
  const lines = [];
  const original = console.error;
  console.error = (...args) => lines.push(args.map(String).join(" "));
  try {
    const databaseError = Object.assign(
      new Error("Failed query: select * from auth.users where email=$1 params: owner@example.com token=secret-value"),
      { cause: Object.assign(new Error("relation auth.users does not exist"), { code: "42P01" }) },
    );
    logAuthError("auth.request_failed", databaseError, { path: "/api/auth/sign-in/social" });
  } finally {
    console.error = original;
  }

  assert.equal(lines.length, 1);
  const record = JSON.parse(lines[0]);
  assert.equal(record.event, "auth.request_failed");
  assert.equal(record.error.code, "42P01");
  assert.equal(record.error.message, "An authentication database object is missing.");
  assert.equal(record.path, "/api/auth/sign-in/social");
  assert.doesNotMatch(lines[0], /owner@example\.com|secret-value|select \* from auth\.users|params:/i);
});

test("auth diagnostics retain only an allowlisted error type and code", () => {
  const lines = [];
  const original = console.error;
  console.error = (...args) => lines.push(args.map(String).join(" "));
  try {
    const error = Object.assign(new Error("secret=do-not-log"), {
      body: { code: "PROVIDER_NOT_FOUND" },
    });
    error.name = "APIError";
    logAuthError("auth.request_failed", error);
    const unsafe = Object.assign(new Error("private-value"), {
      code: "private-value",
    });
    logAuthError("auth.request_failed", unsafe);
  } finally {
    console.error = original;
  }

  assert.equal(lines.length, 2);
  const record = JSON.parse(lines[0]);
  assert.equal(record.authErrorType, "APIError");
  assert.equal(record.authErrorCode, "PROVIDER_NOT_FOUND");
  assert.doesNotMatch(lines[0], /do-not-log|private-value/);
  assert.equal("authErrorCode" in JSON.parse(lines[1]), false);
});
