import test from "node:test";
import assert from "node:assert/strict";
import { shouldPreserveAccountOnError, shouldReloadAccount } from "./authSession.js";

test("keeps an existing session when auth emits a foreground signed-in event", () => {
  assert.equal(shouldReloadAccount("SIGNED_IN", "doctor-1", "doctor-1"), false);
});

test("reloads for a new signed-in account", () => {
  assert.equal(shouldReloadAccount("SIGNED_IN", "doctor-1", "doctor-2"), true);
});

test("keeps an existing session when the auth library repeats its initial session event", () => {
  assert.equal(shouldReloadAccount("INITIAL_SESSION", "doctor-1", "doctor-1"), false);
});

test("ignores token refresh events", () => {
  assert.equal(shouldReloadAccount("TOKEN_REFRESHED", "doctor-1", "doctor-1"), false);
});

test("preserves an existing account when a background access check fails", () => {
  assert.equal(shouldPreserveAccountOnError(true, "doctor-1", "doctor-1"), true);
  assert.equal(shouldPreserveAccountOnError(false, "doctor-1", "doctor-1"), false);
  assert.equal(shouldPreserveAccountOnError(true, "doctor-1", "doctor-2"), false);
});
