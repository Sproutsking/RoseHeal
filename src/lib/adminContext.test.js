import assert from "node:assert/strict";
import test from "node:test";
import { areAdminContextsEqual } from "./adminContext.js";

const context = {
  tier_name: "Super Admin",
  preset: "owner",
  mfa_required: false,
  can_view_dashboard: true,
  can_review_doctors: true,
  can_view_activity: true,
  can_manage_team: true,
  can_manage_tiers: true,
  can_manage_support: true,
  can_manage_partner_access: true,
  can_manage_doctor_operations: true,
};

test("treats equivalent administrator access checks as unchanged", () => {
  assert.equal(areAdminContextsEqual(context, { ...context }), true);
});

test("detects capability and status changes during access checks", () => {
  assert.equal(areAdminContextsEqual(context, { ...context, can_manage_support: false }), false);
  assert.equal(areAdminContextsEqual(context, { ...context, mfa_required: true }), false);
  assert.equal(areAdminContextsEqual(context, null), false);
});
