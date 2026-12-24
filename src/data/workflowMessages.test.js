import assert from "node:assert/strict";
import test from "node:test";
import {
  createWorkflowReference,
  parseWorkflowMessage,
  serializeWorkflowMessage,
  workflowMessagePreview,
} from "./workflowMessages.js";

test("workflow chat messages round-trip event links, quoted updates, and body text", () => {
  const reference = createWorkflowReference("lab", {
    id: "request-1",
    patient: "Ada Patient",
    status: "processing",
  }, {
    id: "event-1",
    status: "processing",
    event_type: "status_changed",
    created_at: "2026-03-20T12:00:00Z",
    detail: "The sample is being processed.",
  });
  const text = serializeWorkflowMessage(reference, reference.quote, "Please confirm the sample.");
  assert.deepEqual(parseWorkflowMessage(text), {
    reference,
    quote: "The sample is being processed.",
    body: "Please confirm the sample.",
  });
  assert.equal(workflowMessagePreview(text), "The sample is being processed.\nPlease confirm the sample.");
});

test("workflow message parsing leaves legacy and malformed chat text intact", () => {
  assert.equal(parseWorkflowMessage("A legacy message"), null);
  assert.equal(parseWorkflowMessage("[[roseheal-workflow:v1:bad]]\ntext"), null);
  assert.equal(workflowMessagePreview("A legacy message"), "A legacy message");
});
