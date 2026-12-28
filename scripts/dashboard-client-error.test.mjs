import assert from "node:assert/strict";
import test from "node:test";
import { readApiErrorMessage } from "../src/lib/api/client-error.ts";

test("dashboard client uses the safe API error message", async () => {
  const response = new Response(JSON.stringify({ error: "Organization membership is required." }), {
    status: 403,
    headers: { "Content-Type": "application/json" },
  });
  assert.equal(await readApiErrorMessage(response, "fallback"), "Organization membership is required.");
});

test("dashboard client falls back for malformed and non-error API payloads", async () => {
  const fallback = "Unable to load dashboard statistics.";
  assert.equal(await readApiErrorMessage(new Response("not json"), fallback), fallback);
  assert.equal(await readApiErrorMessage(new Response(JSON.stringify({ error: 42 })), fallback), fallback);
  assert.equal(await readApiErrorMessage(new Response(JSON.stringify({ message: "unsafe alternate shape" })), fallback), fallback);
});
