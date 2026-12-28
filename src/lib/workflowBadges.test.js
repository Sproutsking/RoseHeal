import assert from "node:assert/strict";
import test from "node:test";
import { countUnseenWorkflowRecords, markWorkflowRecordsSeen } from "./workflowBadges.js";

function createStorage() {
  const values = new Map();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  };
}

test("viewing a passive workflow stage clears its unread badge", () => {
  const storage = createStorage();
  const records = [
    { id: "cancelled-1", status: "cancelled" },
    { id: "cancelled-2", status: "cancelled" },
    { id: "sent-1", status: "sent" },
  ];

  assert.equal(countUnseenWorkflowRecords(records, "pharmacy-user", ["cancelled"], storage), 2);
  assert.equal(markWorkflowRecordsSeen(records, "pharmacy-user", ["cancelled"], storage), true);
  assert.equal(countUnseenWorkflowRecords(records, "pharmacy-user", ["cancelled"], storage), 0);
  assert.equal(countUnseenWorkflowRecords(records, "pharmacy-user", ["sent"], storage), 1);
});

test("a later status change creates a new unseen workflow event", () => {
  const storage = createStorage();
  const records = [{ id: "request-1", status: "cancelled" }];

  markWorkflowRecordsSeen(records, "pharmacy-user", ["cancelled"], storage);
  const updatedRecords = [{ id: "request-1", status: "rejected" }];

  assert.equal(countUnseenWorkflowRecords(updatedRecords, "pharmacy-user", ["rejected"], storage), 1);
});

test("viewing a new status replaces the previous seen event even when the count stays unchanged", () => {
  const storage = createStorage();
  const cancelled = [{ id: "request-1", status: "cancelled" }];
  markWorkflowRecordsSeen(cancelled, "pharmacy-user", ["cancelled"], storage);
  const rejected = [{ id: "request-1", status: "rejected" }];

  assert.equal(markWorkflowRecordsSeen(rejected, "pharmacy-user", ["rejected"], storage), true);
  assert.equal(countUnseenWorkflowRecords(rejected, "pharmacy-user", ["rejected"], storage), 0);
});

test("seen workflow state is isolated per signed-in user", () => {
  const storage = createStorage();
  const records = [{ id: "cancelled-1", status: "cancelled" }];

  markWorkflowRecordsSeen(records, "pharmacy-user", ["cancelled"], storage);

  assert.equal(countUnseenWorkflowRecords(records, "pharmacy-user", ["cancelled"], storage), 0);
  assert.equal(countUnseenWorkflowRecords(records, "another-user", ["cancelled"], storage), 1);
});
