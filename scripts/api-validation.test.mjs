import assert from "node:assert/strict";
import test from "node:test";
import {
  ApiInputError,
  parseUuid,
  readEnumField,
  readOptionalDateString,
  readOptionalNumberField,
  readOptionalTimestamp,
  readStringField,
  validateOptionalHttpUrl,
} from "../src/lib/api/validation.ts";

test("parseUuid accepts valid UUIDs and rejects malformed strings", () => {
  const valid = "123e4567-e89b-12d3-a456-426614174000";
  assert.equal(parseUuid(valid, "Account ID"), valid);
  assert.throws(() => parseUuid("not-a-uuid", "Account ID"), ApiInputError);
});

test("readStringField trims whitespace, rejects blanks when required, and enforces maxLength", () => {
  assert.equal(
    readStringField({ title: "  Proposal  " }, "title", {
      required: true,
      maxLength: 50,
    }),
    "Proposal",
  );
  assert.throws(
    () =>
      readStringField({ title: "   " }, "title", {
        required: true,
        maxLength: 50,
      }),
    ApiInputError,
  );
  assert.throws(
    () =>
      readStringField({ title: "abcdef" }, "title", {
        required: true,
        maxLength: 5,
      }),
    ApiInputError,
  );
  assert.equal(
    readStringField({ note: "   " }, "note", {
      required: false,
      maxLength: 50,
    }),
    null,
  );
});

test("readEnumField validates allowed values", () => {
  const allowed = ["Prospecting", "Closed Won"];
  assert.equal(
    readEnumField({ stage: "Prospecting" }, "stage", allowed, true),
    "Prospecting",
  );
  assert.throws(
    () => readEnumField({ stage: "Invalid" }, "stage", allowed, true),
    ApiInputError,
  );
});

test("readOptionalNumberField checks finite values and bounds", () => {
  assert.equal(readOptionalNumberField({ value: "250.5" }, "value", { min: 0 }), 250.5);
  assert.equal(readOptionalNumberField({ value: "" }, "value", { min: 0 }), null);
  assert.throws(
    () => readOptionalNumberField({ value: -1 }, "value", { min: 0 }),
    ApiInputError,
  );
  assert.throws(
    () => readOptionalNumberField({ probability: 101 }, "probability", { min: 0, max: 100 }),
    ApiInputError,
  );
});

test("readOptionalDateString rejects impossible calendar dates and bad formats", () => {
  assert.equal(
    readOptionalDateString({ startDate: "2026-12-04" }, "startDate"),
    "2026-12-04",
  );
  assert.throws(
    () => readOptionalDateString({ startDate: "2026-02-30" }, "startDate"),
    ApiInputError,
  );
  assert.throws(
    () => readOptionalDateString({ startDate: "04/12/2026" }, "startDate"),
    ApiInputError,
  );
});

test("readOptionalTimestamp normalizes YYYY-MM-DD and rejects invalid timestamps", () => {
  const parsed = readOptionalTimestamp({ dueDate: "2026-12-10" }, "dueDate");
  assert.ok(parsed instanceof Date);
  assert.equal(parsed.toISOString(), "2026-12-10T09:00:00.000Z");
  assert.throws(
    () => readOptionalTimestamp({ dueDate: "not-a-date" }, "dueDate"),
    ApiInputError,
  );
});

test("validateOptionalHttpUrl allows http/https and rejects javascript or credential URLs", () => {
  assert.doesNotThrow(() => validateOptionalHttpUrl("https://oeg.example", "websiteUrl"));
  assert.throws(
    () => validateOptionalHttpUrl("javascript:alert(1)", "websiteUrl"),
    ApiInputError,
  );
  assert.throws(
    () => validateOptionalHttpUrl("https://user:pass@oeg.example", "websiteUrl"),
    ApiInputError,
  );
});
