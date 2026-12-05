import assert from "node:assert/strict";
import test from "node:test";
import {
  readBoundedRequestBody,
  RequestBodyError,
} from "../src/lib/crm/request-body.ts";
import { isSameOriginRequest } from "../src/lib/security/request-origin.ts";

test("same-origin validation accepts the exact request origin", () => {
  const request = new Request("https://office.example/api", {
    method: "POST",
    headers: { origin: "https://office.example" },
  });

  assert.equal(isSameOriginRequest(request), true);
});

test("same-origin validation rejects missing, malformed, and cross-site origins", () => {
  const missingOrigin = new Request("https://office.example/api", {
    method: "POST",
  });
  const malformedOrigin = new Request("https://office.example/api", {
    method: "POST",
    headers: { origin: "null" },
  });
  const crossSiteOrigin = new Request("https://office.example/api", {
    method: "POST",
    headers: { origin: "https://attacker.example" },
  });

  assert.equal(isSameOriginRequest(missingOrigin), false);
  assert.equal(isSameOriginRequest(malformedOrigin), false);
  assert.equal(isSameOriginRequest(crossSiteOrigin), false);
});

test("bounded body reader accepts a body at the byte limit", async () => {
  const request = new Request("https://office.example/api", {
    method: "POST",
    body: "1234",
  });

  assert.equal(await readBoundedRequestBody(request, 4), "1234");
});

test("bounded body reader rejects declared and streamed oversize bodies", async () => {
  const declaredOversize = new Request("https://office.example/api", {
    method: "POST",
    headers: { "content-length": "5" },
    body: "1",
  });
  const streamedOversize = new Request("https://office.example/api", {
    method: "POST",
    body: "12345",
  });

  await assert.rejects(
    readBoundedRequestBody(declaredOversize, 4),
    RequestBodyError,
  );
  await assert.rejects(
    readBoundedRequestBody(streamedOversize, 4),
    RequestBodyError,
  );
});

test("bounded body reader rejects malformed UTF-8", async () => {
  const request = new Request("https://office.example/api", {
    method: "POST",
    body: new Uint8Array([0xc3, 0x28]),
  });

  await assert.rejects(readBoundedRequestBody(request, 4), RequestBodyError);
});
