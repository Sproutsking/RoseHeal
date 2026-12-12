import test from "node:test";
import assert from "node:assert/strict";
import { getAdminTeamStatus } from "./adminTeam.js";

const now = Date.parse("2026-12-12T13:00:00.000Z");

test("shows unaccepted email invitations as pending", () => {
  assert.equal(getAdminTeamStatus({ email_verified: false }, now).state, "invited");
});

test("distinguishes an accepted invitation from a first dashboard sign-in", () => {
  assert.equal(getAdminTeamStatus({ email_verified: true }, now).state, "accepted");
});

test("shows recent dashboard activity as online", () => {
  const status = getAdminTeamStatus({
    email_verified: true,
    last_sign_in_at: "2026-12-12T12:50:00.000Z",
    last_seen_at: "2026-12-12T12:59:00.000Z",
  }, now);

  assert.equal(status.state, "online");
});

test("expires online status just after the two-minute heartbeat window", () => {
  const member = {
    email_verified: true,
    last_sign_in_at: "2026-12-12T12:50:00.000Z",
    last_seen_at: "2026-12-12T12:58:00.000Z",
  };

  assert.equal(getAdminTeamStatus(member, now).state, "online");
  assert.equal(getAdminTeamStatus(member, now + 1).state, "offline");
});

test("shows stale dashboard activity as offline", () => {
  const status = getAdminTeamStatus({
    email_verified: true,
    last_sign_in_at: "2026-12-12T12:00:00.000Z",
    last_seen_at: "2026-12-12T12:55:00.000Z",
  }, now);

  assert.equal(status.state, "offline");
});
