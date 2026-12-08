import test from "node:test";
import assert from "node:assert/strict";
import { profileRequiresAuthenticator } from "./securityPolicy.js";

test("keeps authenticator protection optional until an account explicitly enables it", () => {
  assert.equal(profileRequiresAuthenticator({ security_method: null, security_setup_complete: false }), false);
  assert.equal(profileRequiresAuthenticator({ security_method: "password", security_setup_complete: true }), false);
  assert.equal(profileRequiresAuthenticator({ security_method: "authenticator" }), true);
  assert.equal(profileRequiresAuthenticator({ security_method: "both" }), true);
});
