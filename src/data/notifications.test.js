import test from "node:test";
import assert from "node:assert/strict";
import { markAllNotificationsRead } from "./notifications.js";

test("marks only the signed-in user's unread notifications as read", async () => {
  const calls = [];
  const query = {
    update: (values) => { calls.push(["update", values]); return query; },
    eq: (column, value) => { calls.push(["eq", column, value]); return query; },
    is: (column, value) => { calls.push(["is", column, value]); return query; },
    select: (columns) => {
      calls.push(["select", columns]);
      return Promise.resolve({ data: [{ id: "notification-1" }, { id: "notification-2" }], error: null });
    },
  };
  const client = { from: (table) => { calls.push(["from", table]); return query; } };

  const ids = await markAllNotificationsRead(client, "user-1", "2026-12-08T00:00:00.000Z");

  assert.deepEqual(ids, ["notification-1", "notification-2"]);
  assert.deepEqual(calls, [
    ["from", "user_notifications"],
    ["update", { read_at: "2026-12-08T00:00:00.000Z" }],
    ["eq", "user_id", "user-1"],
    ["is", "read_at", null],
    ["select", "id"],
  ]);
});

test("surfaces database errors instead of claiming notifications were read", async () => {
  const failure = new Error("Permission denied");
  const query = {
    update: () => query,
    eq: () => query,
    is: () => query,
    select: async () => ({ data: null, error: failure }),
  };
  const client = { from: () => query };

  await assert.rejects(markAllNotificationsRead(client, "user-1"), failure);
});
