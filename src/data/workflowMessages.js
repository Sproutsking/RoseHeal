import { RX_STATUS, STATUS } from "./config.js";

const WORKFLOW_MESSAGE_PREFIX = "[[roseheal-workflow:v1:";

export function createWorkflowReference(kind, record, event = record.timeline?.at(-1)) {
  const statusLabel = STATUS[event?.status] || RX_STATUS[event?.status] || event?.status;
  const eventLabel = event?.event_type === "baseline"
    ? "Tracking started"
    : event?.event_type === "request_created" || event?.event_type === "prescription_created"
      ? kind === "lab" ? "Request created" : "Prescription created"
      : statusLabel
        ? `Status: ${statusLabel}`
        : "Care update";
  return {
    kind,
    recordId: String(record.id),
    eventId: event?.id ? String(event.id) : null,
    status: event?.status || record.status || null,
    eventLabel,
    at: event?.created_at || record.createdAt || null,
    patient: record.patient || "Patient",
    quote: String(event?.detail || eventLabel).slice(0, 500),
  };
}

export function serializeWorkflowMessage(reference, quote, body = "") {
  const payload = encodeURIComponent(JSON.stringify({ reference, quote: String(quote || "") }));
  return `${WORKFLOW_MESSAGE_PREFIX}${payload}]]\n${body}`;
}

export function parseWorkflowMessage(value) {
  if (typeof value !== "string" || !value.startsWith(WORKFLOW_MESSAGE_PREFIX)) return null;
  const markerEnd = value.indexOf("]]\n", WORKFLOW_MESSAGE_PREFIX.length);
  if (markerEnd < 0) return null;
  try {
    const payload = JSON.parse(decodeURIComponent(value.slice(WORKFLOW_MESSAGE_PREFIX.length, markerEnd)));
    const { reference, quote } = payload;
    if (!reference || !["lab", "rx"].includes(reference.kind) || typeof reference.recordId !== "string") return null;
    return { reference, quote: typeof quote === "string" ? quote : "", body: value.slice(markerEnd + 3) };
  } catch {
    return null;
  }
}

export function workflowRecordDomId(reference) {
  return `workflow-record-${reference.kind}-${reference.recordId}`;
}

export function focusWorkflowRecord(reference) {
  const record = document.getElementById(workflowRecordDomId(reference));
  if (!record) return false;
  if (record instanceof HTMLDetailsElement) record.open = true;
  let event = reference.eventId
    ? document.getElementById(`workflow-event-${reference.eventId}`)
    : null;
  if (!event && reference.status) {
    event = [...record.querySelectorAll("[data-workflow-event-status]")]
      .reverse()
      .find((item) => item.dataset.workflowEventStatus === reference.status) || null;
  }
  const target = event || record;
  requestAnimationFrame(() => {
    target.scrollIntoView({ block: "center", behavior: "smooth" });
    target.classList.add("workflow-target-highlight");
    window.setTimeout(() => target.classList.remove("workflow-target-highlight"), 2000);
  });
  return true;
}

export function workflowMessagePreview(value) {
  const parsed = parseWorkflowMessage(value);
  if (!parsed) return value;
  return [parsed.quote, parsed.body].filter(Boolean).join("\n");
}
