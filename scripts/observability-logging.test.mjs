import assert from "node:assert/strict";
import test from "node:test";
import { logError, resolveRequestId } from "../src/lib/observability/logger.ts";

// ---------------------------------------------------------------------------
// Task 4 (Phase 1A) — structured logging guard.
//
// The logger emits one JSON line per error through console.error (captured by
// the platform log drain), redacts secrets and PostgreSQL connection strings,
// attaches a request id for correlation, and never throws. These tests stub
// console.error, capture the emitted lines and assert the contract.
// ---------------------------------------------------------------------------

function captureConsoleError(run) {
  const lines = [];
  const original = console.error;
  console.error = (...args) => {
    lines.push(args.map((arg) => String(arg)).join(" "));
  };
  try {
    run();
  } finally {
    console.error = original;
  }
  return lines;
}

test("resolveRequestId prefers x-request-id then falls back to platform ids", () => {
  assert.equal(
    resolveRequestId(
      new Headers({ "x-request-id": "req-1", "x-vercel-id": "ver-1", "cf-ray": "ray-1" }),
    ),
    "req-1",
  );
  assert.equal(
    resolveRequestId(new Headers({ "x-vercel-id": "ver-1", "cf-ray": "ray-1" })),
    "ver-1",
  );
  assert.equal(resolveRequestId(new Headers({ "cf-ray": "ray-1" })), "ray-1");
  assert.equal(resolveRequestId(new Headers({})), undefined);
  assert.equal(resolveRequestId(new Headers({ "x-request-id": "   " })), undefined);
  assert.equal(resolveRequestId(undefined), undefined);
});

test("logError emits exactly one structured JSON line with the error context", () => {
  const lines = captureConsoleError(() => {
    logError("audit_log.insert_failed", new Error("boom"), {
      organizationId: "org-1",
      action: "create",
    });
  });

  assert.equal(lines.length, 1);
  const record = JSON.parse(lines[0]);
  assert.equal(record.level, "error");
  assert.equal(record.event, "audit_log.insert_failed");
  assert.equal(record.organizationId, "org-1");
  assert.equal(record.action, "create");
  assert.equal(record.error.name, "Error");
  assert.equal(record.error.message, "boom");
  assert.equal(typeof record.time, "string");
});

test("logError redacts sensitive fields", () => {
  const lines = captureConsoleError(() => {
    logError("auth.failed", new Error("nope"), {
      password: "hunter2",
      secret: "s",
      token: "t",
      authorization: "Bearer abc",
      cookie: "session=xyz",
      credential: "c",
      apiKey: "k",
      api_key: "k2",
      safe: "visible",
    });
  });

  const record = JSON.parse(lines[0]);
  for (const key of [
    "password",
    "secret",
    "token",
    "authorization",
    "cookie",
    "credential",
    "apiKey",
    "api_key",
  ]) {
    assert.equal(record[key], "[redacted]", `${key} must be redacted`);
  }
  assert.equal(record.safe, "visible");
});

test("logError redacts PostgreSQL connection strings in free text and messages", () => {
  const lines = captureConsoleError(() => {
    logError(
      "db.failed",
      new Error("connect failed: postgresql://user:pw@host:5432/neondb"),
      { dsn: "postgres://user:pw@host:5432/neondb" },
    );
  });

  const serialised = lines[0];
  assert.ok(!serialised.includes("postgresql://user"), "connection string must be redacted");
  assert.ok(!serialised.includes("postgres://user"), "connection string must be redacted");
  assert.ok(serialised.includes("[redacted]"));
});

test("logError attaches the request id from the incoming headers", () => {
  const lines = captureConsoleError(() => {
    logError(
      "crm_account.operation_failed",
      new Error("x"),
      undefined,
      new Headers({ "x-request-id": "req-42" }),
    );
  });

  const record = JSON.parse(lines[0]);
  assert.equal(record.requestId, "req-42");
});

test("logError never throws on a throwing getter and still emits a safe line", () => {
  const hostile = {
    get boom() {
      throw new Error("getter exploded");
    },
  };

  const lines = captureConsoleError(() => {
    assert.doesNotThrow(() => logError("hostile.fields", new Error("x"), hostile));
  });

  assert.equal(lines.length, 1);
  const record = JSON.parse(lines[0]);
  assert.equal(record.level, "error");
  assert.equal(record.event, "hostile.fields");
});

test("logError does not throw on a circular structure", () => {
  const circular = { name: "loop" };
  circular.self = circular;

  const lines = captureConsoleError(() => {
    assert.doesNotThrow(() => logError("circular", new Error("x"), { circular }));
  });

  assert.equal(lines.length, 1);
  assert.doesNotThrow(() => JSON.parse(lines[0]));
});
