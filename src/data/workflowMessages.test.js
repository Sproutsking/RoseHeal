import assert from "node:assert/strict";
import test from "node:test";
import {
  createWorkflowReference,
  parseWorkflowMessage,
  serializeReplyMessage,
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

test("replies preserve an embedded message snapshot above the new reply text", () => {
  const text = serializeReplyMessage({
    author: "Albany Pharmacy",
    text: "The doctor approved the alternative.",
  }, "Thank you for confirming.");

  assert.deepEqual(parseWorkflowMessage(text), {
    reference: null,
    quote: "",
    reply: {
      author: "Albany Pharmacy",
      text: "The doctor approved the alternative.",
      reference: null,
      quote: "",
    },
    body: "Thank you for confirming.",
  });
  assert.equal(workflowMessagePreview(text), "↪ Albany Pharmacy: The doctor approved the alternative. Thank you for confirming.");
});

test("replies to workflow updates keep the update link inside the embedded reply", () => {
  const reference = createWorkflowReference("rx", {
    id: "prescription-1",
    patient: "Ada Patient",
    status: "accepted",
  });
  const text = serializeReplyMessage({
    author: "Doctor",
    text: "",
    reference,
    quote: "Prescription accepted.",
  }, "Please proceed.");
  const parsed = parseWorkflowMessage(text);

  assert.equal(parsed.reply.reference.recordId, "prescription-1");
  assert.equal(parsed.reply.quote, "Prescription accepted.");
  assert.equal(parsed.body, "Please proceed.");
  assert.match(workflowMessagePreview(text), /↪ Doctor: Prescription accepted\. Please proceed\./);
});
