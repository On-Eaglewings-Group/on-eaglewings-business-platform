import assert from "node:assert/strict";
import test from "node:test";
import { copyResetLinkToLocalClipboard } from "./recover-clean-development-owner-password.mjs";

test("password recovery only copies Better Auth links for the exact local reset endpoint", () => {
  let copied;
  const run = (command, args, options) => {
    copied = { command, args, input: options.input };
    return { status: 0 };
  };
  copyResetLinkToLocalClipboard("http://localhost:3000/api/auth/reset-password/opaque-token", { platform: "win32", run });
  assert.equal(copied.command, "clip.exe");
  assert.equal(copied.input, "http://localhost:3000/api/auth/reset-password/opaque-token");
  assert.throws(() => copyResetLinkToLocalClipboard("https://outside.example/api/auth/reset-password/token", { platform: "win32", run }));
  assert.throws(() => copyResetLinkToLocalClipboard("http://localhost:3000/auth/reset-password?token=x", { platform: "win32", run }));
  assert.throws(() => copyResetLinkToLocalClipboard("http://localhost:3000/api/auth/reset-password/token", { platform: "linux", run }));
});

test("clipboard failure does not fall back to printing a recovery URL", () => {
  assert.throws(() => copyResetLinkToLocalClipboard("http://localhost:3000/api/auth/reset-password/token", { platform: "win32", run: () => ({ status: 1 }) }));
});
