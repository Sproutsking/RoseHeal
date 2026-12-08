import test from "node:test";
import assert from "node:assert/strict";
import { otherWorkspacePortals } from "./workspacePortals.js";

test("hides workspace switching when only the current portal is authorized", () => {
  assert.deepEqual(otherWorkspacePortals(["doctor"], "doctor"), []);
  assert.deepEqual(otherWorkspacePortals([], "doctor"), []);
});

test("returns only other known portals when multiple are authorized", () => {
  assert.deepEqual(
    otherWorkspacePortals(["doctor", "lab", "admin", "unknown", "lab"], "doctor"),
    [
      { key: "lab", href: "/partners?role=lab", label: "Fastgate Laboratory" },
      { key: "admin", href: "/admin", label: "Admin dashboard" },
    ],
  );
});
