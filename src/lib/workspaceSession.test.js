import assert from "node:assert/strict";
import test from "node:test";
import { getWorkspaceSessionKey } from "./workspaceSession.js";

test("keeps a stable key when the same workspace profile is reloaded", () => {
  const profile = { role: "doctor", organization_id: null, verification_status: "active" };
  const refreshedProfile = { ...profile, display_name: "Updated name" };

  assert.equal(getWorkspaceSessionKey("doctor-1", refreshedProfile), getWorkspaceSessionKey("doctor-1", profile));
});

test("uses a separate key when the account or partner workspace changes", () => {
  const profile = { role: "lab", organization_id: "lab-1", verification_status: "active" };

  assert.notEqual(getWorkspaceSessionKey("lab-user-1", profile), getWorkspaceSessionKey("lab-user-2", profile));
  assert.notEqual(
    getWorkspaceSessionKey("lab-user-1", profile),
    getWorkspaceSessionKey("lab-user-1", { ...profile, organization_id: "lab-2" }),
  );
});

test("only doctors can open a pending workspace", () => {
  assert.ok(getWorkspaceSessionKey("doctor-1", {
    role: "doctor",
    organization_id: null,
    verification_status: "pending",
  }));
  assert.equal(getWorkspaceSessionKey("lab-1", {
    role: "lab",
    organization_id: "lab-org",
    verification_status: "pending",
  }), null);
});
