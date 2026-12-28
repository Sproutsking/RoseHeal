import assert from "node:assert/strict";
import test from "node:test";
import { getDeviceName, parseQrSignInPayload } from "./qrSignIn.js";

test("accepts a complete RoseHeal pairing QR payload", () => {
  const payload = {
    version: 1,
    pairing_id: "8a570931-7e42-4a56-a0a8-b15db5c18b18",
    approval_secret: "A".repeat(43),
  };

  assert.deepEqual(parseQrSignInPayload(JSON.stringify(payload)), payload);
});

test("rejects malformed or unsupported QR pairing payloads", () => {
  assert.throws(() => parseQrSignInPayload("not-json"), /not a RoseHeal sign-in request/);
  assert.throws(() => parseQrSignInPayload(JSON.stringify({
    version: 1,
    pairing_id: "not-an-id",
    approval_secret: "short",
    role: "admin",
    device_name: "Browser",
  })), /incomplete or invalid/);
});

test("does not trust role or device labels supplied by the QR code", () => {
  const payload = {
    version: 1,
    pairing_id: "8a570931-7e42-4a56-a0a8-b15db5c18b18",
    approval_secret: "A".repeat(43),
    role: "admin",
    device_name: "Untrusted label",
  };

  assert.deepEqual(parseQrSignInPayload(JSON.stringify(payload)), {
    version: payload.version,
    pairing_id: payload.pairing_id,
    approval_secret: payload.approval_secret,
  });
});

test("describes common browsers and platforms without exposing user agent details", () => {
  assert.equal(getDeviceName("Mozilla/5.0 Chrome/120.0", "MacIntel"), "Chrome on Mac");
  assert.equal(getDeviceName("Mozilla/5.0 (iPhone) Safari/605.1", "iPhone"), "Safari on iPhone or iPad");
});
