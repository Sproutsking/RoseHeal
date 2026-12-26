import { Fragment, useEffect, useLayoutEffect, useRef, useState } from "react";
import { RX_STATUS, STATUS } from "../data/config.js";
import { AttachmentList } from "../components/Attachments.jsx";

const KIND = {
  event: { short: "Event", icon: "M3 12h4l3-8 4 16 3-8h4", name: "Health event", color: "#fbbf24" },
  lab: { short: "Test", icon: "M9 3h6M10 3v6l-5 9a2 2 0 0 0 2 3h10a2 2 0 0 0 2-3l-5-9V3M7.5 15h9", name: "Lab test", color: "#a78bfa" },
  rx: { short: "Treatment", icon: "M10.5 3.5a5 5 0 0 1 7 7l-7 7a5 5 0 0 1-7-7zM7 7l7 7", name: "Prescription", color: "#2dd4bf" },
  report: { short: "Report", icon: "M4 5h16v11H9l-5 4zM8 9h8M8 12h5", name: "Patient report", color: "#fb923c" },
};

const LAB_FLOW = ["Requested", "Accepted", "Processing", "Results ready"];
const RX_FLOW = ["Prescribed", "Accepted", "In progress", "Dispensed"];
const dateValue = (value) => {
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? 0 : parsed;
};
const stamp = (value) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Time unavailable"
    : date.toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
};
const dateHeading = (value) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Date unavailable"
    : date.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
};

function stageIndex(kind, status) {
  const stages = kind === "lab"
    ? { sent: 0, accepted: 1, verified: 1, processing: 2, ready: 3, rejected: 1, cancelled: 0 }
    : { sent: 0, accepted: 1, processing: 2, substitute: 2, dispensed: 3, rejected: 1, cancelled: 0 };
  return stages[status] ?? 0;
}

function stageLabel(kind, status) {
  if (status === "cancelled") return "Cancelled";
  if (status === "rejected") return "Rejected";
  if (kind === "lab") return ({ sent: "Requested", accepted: "Accepted", verified: "Patient verified", processing: "Processing", ready: "Results ready" })[status] || STATUS[status] || "Update";
  return ({ sent: "Prescribed", accepted: "Accepted", processing: "In progress", substitute: "Substitute proposed", dispensed: "Dispensed" })[status] || RX_STATUS[status] || "Update";
}

function statusFlow(kind, status, events = []) {
  const normalFlow = kind === "lab" ? LAB_FLOW : RX_FLOW;
  if (!["rejected", "cancelled"].includes(status)) return normalFlow;
  const previousStage = events.reduce((stage, event) => (
    event.status && !["rejected", "cancelled"].includes(event.status) ? Math.max(stage, stageIndex(kind, event.status)) : stage
  ), 0);
  return [...normalFlow.slice(0, previousStage + 1), status === "cancelled" ? "Cancelled" : "Rejected"];
}

function toHistoryRecords(orders, prescriptions, reports = []) {
  const mapEvents = (record, kind, flow) => {
    const events = [...(record.timeline || [])].sort((a, b) => dateValue(a.created_at) - dateValue(b.created_at));
    if (!events.length) {
      const stage = ["rejected", "cancelled"].includes(record.status) ? flow.length - 1 : stageIndex(kind, record.status);
      return [[kind === "lab" ? "Request created" : "Prescription created", record.createdAt, "Detailed status history is not available.", stage, "created"]];
    }
    return events.map((event) => {
      const label = event.event_type === "baseline"
        ? "Tracking started"
        : event.event_type === "request_created" || event.event_type === "prescription_created"
          ? kind === "lab" ? "Requested" : "Prescribed"
          : stageLabel(kind, event.status);
      const stage = ["rejected", "cancelled"].includes(event.status) ? flow.length - 1 : stageIndex(kind, event.status);
      return [label, event.created_at, event.detail || "", stage, event.event_type];
    });
  };
  const labRecords = orders.map((order) => {
    const results = order.results || [];
    const flow = statusFlow("lab", order.status, order.timeline);
    const stage = ["rejected", "cancelled"].includes(order.status) ? flow.length - 1 : Math.min(stageIndex("lab", order.status), flow.length - 1);
    return {
      id: `lab-${order.id}`,
      sourceId: order.id,
      orderId: order.id,
      kind: "lab",
      title: order.tests?.length ? order.tests.join(", ") : "Handwritten lab request",
      result: flow[stage] || STATUS[order.status] || "Status unavailable",
      createdAt: order.createdAt,
      status: order.status,
      flow,
      stage,
      steps: mapEvents(order, "lab", flow),
      notes: order.notes,
      rejectionReason: order.rejectionReason,
      results,
      attachments: order.attachments,
      organizationId: order.labOrganizationId,
      role: "lab",
    };
  });
  const rxRecords = prescriptions.map((prescription) => {
    const flow = statusFlow("rx", prescription.status, prescription.timeline);
    const stage = ["rejected", "cancelled"].includes(prescription.status) ? flow.length - 1 : Math.min(stageIndex("rx", prescription.status), flow.length - 1);
    return {
      id: `rx-${prescription.id}`,
      sourceId: prescription.id,
      kind: "rx",
      title: prescription.items?.length
        ? prescription.items.map((item) => item.drug).filter(Boolean).join(", ")
        : "Handwritten prescription",
      result: flow[stage] || RX_STATUS[prescription.status] || "Status unavailable",
      createdAt: prescription.createdAt,
      status: prescription.status,
      flow,
      stage,
      steps: mapEvents(prescription, "rx", flow),
      items: prescription.items || [],
      note: prescription.note,
      attachments: prescription.attachments,
      orderId: prescription.orderId,
      causedBy: prescription.orderId ? `lab-${prescription.orderId}` : null,
      why: prescription.interim ? "Started while lab results were pending." : "Linked to this lab care history.",
      organizationId: prescription.pharmacyOrganizationId,
      role: "pharmacy",
    };
  });
  const reportRecords = reports.map((report) => ({
    id: `report-${report.id}`,
    sourceId: report.id,
    kind: "report",
    title: report.title,
    result: "Patient report",
    createdAt: report.createdAt,
    status: "reported",
    flow: [],
    stage: 0,
    steps: [["Report added", report.createdAt, report.note || report.body, 0, "report"]],
    attachments: report.attachment ? [report.attachment] : [],
    causedBy: report.parentLabRequestId
      ? `lab-${report.parentLabRequestId}`
      : report.parentPrescriptionId ? `rx-${report.parentPrescriptionId}` : null,
  }));
  return [...labRecords, ...rxRecords, ...reportRecords];
}

const family = (record, records) => [
  record,
  ...records.filter((child) => child.causedBy === record.id).flatMap((child) => family(child, records)),
];

function fromStep(parent, child) {
  if (Number.isInteger(child.fromStep)) return child.fromStep;
  const childCreated = dateValue(child.createdAt);
  return parent.steps.reduce((step, item) => dateValue(item[1]) <= childCreated ? Math.max(step, item[3]) : step, 0);
}

function Thread({ rec, all, root = false, act, client }) {
  const [open, setOpen] = useState(false);
  const [peek, setPeek] = useState(null);
  const [wires, setWires] = useState([]);
  const card = useRef(null);
  const note = useRef(null);
  const nodes = useRef({});
  const kids = useRef({});
  const kind = KIND[rec.kind];
  const done = Math.max(0, Math.min(rec.stage, rec.flow.length - 1));
  const currentEventIndex = rec.steps.reduce((index, step, stepIndex) => step[3] <= done ? stepIndex : index, 0);
  const selectedEventIndex = peek === null
    ? currentEventIndex
    : rec.steps.reduce((index, step, stepIndex) => step[3] <= peek ? stepIndex : index, 0);
  const selectedEvent = rec.steps[selectedEventIndex] || rec.steps[0];
  const children = all.filter((child) => child.causedBy === rec.id).sort((a, b) => fromStep(rec, a) - fromStep(rec, b));
  const measure = () => {
    if (!open || !card.current) return;
    const base = card.current.getBoundingClientRect();
    const next = children.flatMap((child) => {
      const step = Math.min(fromStep(rec, child), rec.flow.length - 1);
      const lane = children.indexOf(child);
      const slot = nodes.current[step];
      const plus = slot?.querySelector(".hh-plus");
      const node = (plus || slot)?.getBoundingClientRect();
      const box = kids.current[child.id]?.firstElementChild?.getBoundingClientRect();
      const noteBox = note.current?.getBoundingClientRect();
      if (!node || !box) return [];
      const x = node.left - base.left + node.width / 2;
      const start = node.bottom - base.top;
      const turn = noteBox
        ? Math.max(start + 12, noteBox.top - base.top - 12 - lane * 5)
        : start + 8 + lane * 6;
      const gutter = noteBox
        ? Math.max(2, noteBox.left - base.left - 4 - lane * 5)
        : Math.max(4, 8 - lane * 5);
      const noteLeft = noteBox ? noteBox.left - base.left : null;
      const noteMiddle = noteBox ? noteBox.top - base.top + noteBox.height / 2 : null;
      const end = box.left - base.left;
      const cy = box.top - base.top + 26;
      return [{
        id: child.id,
        color: KIND[child.kind].color,
        end,
        cy,
        noteD: noteBox ? `M ${gutter} ${noteMiddle} H ${noteLeft}` : null,
        d: `M ${x} ${start} V ${turn - 8} Q ${x} ${turn} ${x - 8} ${turn} H ${gutter + 8} Q ${gutter} ${turn} ${gutter} ${turn + 8} V ${cy - 8} Q ${gutter} ${cy} ${gutter + 8} ${cy} H ${end}`,
      }];
    });
    setWires((old) => JSON.stringify(old) === JSON.stringify(next) ? old : next);
  };
  useLayoutEffect(measure);
  useEffect(() => {
    if (typeof ResizeObserver === "undefined" || !card.current) return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(card.current);
    return () => observer.disconnect();
  });
  const active = rec.kind !== "report" && !["ready", "dispensed", "rejected"].includes(rec.status);
  const selectedStage = selectedEvent?.[3] ?? done;
  const childrenOfRoot = root && !open ? family(rec, all) : [];
  const hasDetails = Boolean(
    rec.notes || rec.rejectionReason || rec.results?.length || rec.items?.length || rec.note || rec.attachments?.length,
  );

  return (
    <article className={`hh-card k-${rec.kind} ${root ? "root" : ""} ${open ? "open" : ""}`} style={{ "--c": kind.color }} ref={card} data-id={rec.id}>
      <button type="button" className="hh-head" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
        <span className="hh-ico">
          <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={kind.icon} /></svg>
        </span>
        <span className="hh-title">
          {!root && <small>{kind.name}</small>}
          <b>{rec.title}</b>
          {root && <small className="hh-date">{dateHeading(rec.createdAt)}</small>}
          {(!root || open) && <em>{active && <u />}{rec.result}</em>}
        </span>
        <i className="hh-chev" aria-hidden="true">
          <svg viewBox="0 0 28 12" width="24" height="11" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 3l11 6 11-6" /></svg>
        </i>
        {childrenOfRoot.length > 1 && (
          <span className="hh-path">
            {childrenOfRoot.map((child, index) => (
              <span key={child.id} style={{ "--c": KIND[child.kind].color }}>
                {index > 0 && <s />}
                <span title={child.title}>
                  <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={KIND[child.kind].icon} /></svg>
                  {KIND[child.kind].short}
                </span>
              </span>
            ))}
          </span>
        )}
      </button>
      {open && (
        <>
          <svg className="hh-wires" aria-hidden="true">
            {wires.map((wire) => (
              <g key={wire.id} style={{ color: wire.color }}>
                <path className="hh-glow" d={wire.d} />
                <path className="hh-wire" d={wire.d} />
                {wire.noteD && <><path className="hh-glow" d={wire.noteD} /><path className="hh-wire" d={wire.noteD} /></>}
                <circle className="hh-port" cx={wire.end} cy={wire.cy} r="3" />
              </g>
            ))}
          </svg>
          {rec.kind !== "report" && <ol className="hh-track">
            {rec.flow.map((step, index) => (
              <li key={`${step}-${index}`} className={`${index <= done ? "done" : ""} ${index === (peek ?? done) ? "on" : ""}`}>
                <button type="button" className="hh-label" disabled={index > done} onClick={() => setPeek(index)}>{step}</button>
                <span className="hh-slot" ref={(element) => { nodes.current[index] = element; }}>
                  {index === done ? (
                    <button type="button" className="hh-plus" aria-label={`Add an action from ${step}`} onClick={() => act.add(rec, index)}>+</button>
                  ) : (
                    <button type="button" className="hh-dot" disabled={index > done} aria-label={`Show ${step} update`} onClick={() => setPeek(index)} />
                  )}
                </span>
              </li>
            ))}
          </ol>}
          <div className={`hh-note ${rec.kind === "report" ? "hh-report-note" : ""}`} ref={note} key={`${rec.id}-${selectedEventIndex}`} aria-live="polite">
            {children.length > 0 && <span className="hh-note-port" aria-hidden="true" />}
            <time>{selectedEvent?.[0] || rec.flow[done]}, {stamp(selectedEvent?.[1])}</time>
            {selectedEvent?.[2] && <p>{selectedEvent[2]}</p>}
            {peek !== null && peek < done && <button type="button" onClick={() => act.add(rec, peek)}>Continue from this past step</button>}
          </div>
          {hasDetails && (
            <div className="hh-details">
              {rec.notes && <p><b>Clinical note</b>{rec.notes}</p>}
              {rec.rejectionReason && <p><b>Reason declined</b>{rec.rejectionReason}</p>}
              {rec.results?.length > 0 && <div className="hh-results" aria-label="Laboratory results"><small>LAB RESULTS</small>{rec.results.map((result, index) => <p key={`${rec.id}-result-${index}`}><b>{result.t}</b><span>{result.v}</span></p>)}</div>}
              {rec.items?.map((item, index) => <p key={`${rec.id}-item-${index}`}><b>{item.drug}</b><span>{item.how}</span></p>)}
              {rec.note && <p><b>Pharmacy update</b>{rec.note}</p>}
              <AttachmentList attachments={rec.attachments} client={client} />
            </div>
          )}
          {children.map((child) => (
            <div className="hh-child" key={child.id} ref={(element) => { kids.current[child.id] = element; }}>
              <Thread rec={child} all={all} act={act} client={client} />
              {child.why && <p className="hh-why">{child.why}</p>}
            </div>
          ))}
        </>
      )}
    </article>
  );
}

function TimelineActions({ target, onClose, onNewLab, onNewPrescription, onCreateReport, patientId }) {
  const rec = target?.rec;
  if (!rec) return null;
  const stage = rec.flow[target.step];
  return (
    <div className="hh-shade" onClick={onClose}>
      <div className="hh-sheet" role="dialog" aria-modal="true" aria-label="Continue this care journey" onClick={(event) => event.stopPropagation()} onKeyDown={(event) => event.key === "Escape" && onClose()}>
        <div className="hh-sheet-heading"><small>CARE JOURNEY</small><b>{rec.title}</b><span>From {stage}</span></div>
        <button type="button" className="hh-choice" style={{ "--c": KIND.lab.color }} onClick={() => onNewLab(patientId)}>Request a lab test</button>
        <button type="button" className="hh-choice" style={{ "--c": KIND.rx.color }} onClick={() => onNewPrescription(patientId, rec.orderId)}>Write a prescription</button>
        <button type="button" className="hh-choice" style={{ "--c": KIND.report.color }} onClick={() => onCreateReport(rec)}>Add patient report</button>
        <button type="button" className="hh-cancel" onClick={onClose}>Close</button>
      </div>
    </div>
  );
}

function localDateValue(date = new Date()) {
  const offset = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 10);
}

function PatientNotesAndReports({ patientId, comments = [], recordsError = "", actionError = "", dispatch, reportTarget, onClearReportTarget }) {
  const [comment, setComment] = useState("");
  const [title, setTitle] = useState("");
  const [note, setNote] = useState("");
  const [reportDate, setReportDate] = useState(() => localDateValue());
  const [file, setFile] = useState(null);
  const [formError, setFormError] = useState("");
  const [saving, setSaving] = useState(false);
  const reportId = useRef(null);
  const today = localDateValue();

  useEffect(() => {
    setComment("");
    setTitle(reportTarget?.title ? `Update: ${reportTarget.title}` : "");
    setNote("");
    setReportDate(localDateValue());
    setFile(null);
    setFormError("");
    setSaving(false);
    reportId.current = null;
  }, [patientId, reportTarget]);

  const addComment = async (event) => {
    event.preventDefault();
    const body = comment.trim();
    if (!body || saving) return;
    setSaving(true);
    setFormError("");
    try {
      if (await dispatch({ type: "patient-comment+", patientId, body })) setComment("");
      else setFormError("Comment was not saved. Review the error message and try again.");
    } finally {
      setSaving(false);
    }
  };

  const addReport = async (event) => {
    event.preventDefault();
    if (saving) return;
    const cleanTitle = title.trim();
    const cleanNote = note.trim();
    if (!cleanTitle || (!cleanNote && !file)) {
      setFormError("Enter a report title and either a note or an attachment.");
      return;
    }
    if (!reportDate || reportDate > today) {
      setFormError("Choose a valid report date that is not in the future.");
      return;
    }
    if (file && (!["application/pdf", "image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size <= 0 || file.size > 10 * 1024 * 1024)) {
      setFormError("Choose a non-empty PDF, JPEG, PNG, or WebP file that is 10 MB or smaller.");
      return;
    }
    reportId.current ||= globalThis.crypto?.randomUUID?.();
    if (!reportId.current) {
      setFormError("Secure patient report storage is unavailable on this device.");
      return;
    }
    setSaving(true);
    setFormError("");
    try {
      const saved = await dispatch({
        type: "patient-report+",
        patientId,
        report: {
          id: reportId.current,
          title: cleanTitle,
          note: cleanNote,
          reportDate,
          file,
          parentKind: reportTarget?.kind === "lab" || reportTarget?.kind === "rx" ? reportTarget.kind : null,
          parentId: reportTarget?.sourceId || null,
        },
      });
      if (saved) {
        reportId.current = null;
        setTitle("");
        setNote("");
        setReportDate(localDateValue());
        setFile(null);
        onClearReportTarget();
      } else {
        setFormError("Report was not saved. Review the error message and try again.");
      }
    } finally {
      setSaving(false);
    }
  };

  const chooseFile = (event) => {
    const selected = event.currentTarget.files?.[0] || null;
    event.currentTarget.value = "";
    setFormError("");
    if (!selected) return;
    if (!["application/pdf", "image/jpeg", "image/png", "image/webp"].includes(selected.type)) {
      setFormError("Choose a PDF, JPEG, PNG, or WebP file.");
      return;
    }
    if (selected.size <= 0 || selected.size > 10 * 1024 * 1024) {
      setFormError("Patient report files must be non-empty and 10 MB or smaller.");
      return;
    }
    setFile(selected);
  };

  return (
    <section className="patient-records" aria-label="Private patient comments and reports">
      <div className="patient-records-heading">
        <h3>Doctor comments</h3>
        <p>Private to your account. Comments are append-only; add a follow-up to correct an earlier entry.</p>
      </div>
      {recordsError && <p className="attachment-error" role="alert">{recordsError}</p>}
      {!recordsError && <form className="patient-record-form" onSubmit={addComment}>
        <label htmlFor="patient-comment">Add a comment</label>
        <textarea id="patient-comment" className="in" maxLength={4000} value={comment} onChange={(event) => setComment(event.target.value)} placeholder="Add a private note to this patient profile" disabled={saving} />
        <div className="patient-record-form-footer"><small>{comment.trim().length}/4000</small><button className="btn sm" disabled={saving || !comment.trim()}>{saving ? "Saving…" : "Add comment"}</button></div>
      </form>}
      {actionError && <p className="attachment-error" role="alert">{actionError}</p>}
      {formError && <p className="attachment-error" role="alert">{formError}</p>}
      {!recordsError && comments.length === 0 && <p className="patient-record-empty">No comments have been recorded for this patient.</p>}
      {!recordsError && comments.map((entry) => (
        <article className="patient-comment" key={entry.id}>
          <time>{stamp(entry.createdAt)}</time>
          <p>{entry.body}</p>
          <small>Added by you · cannot be edited</small>
        </article>
      ))}

      <div className="patient-records-heading patient-reports-heading">
        <h3>Patient reports</h3>
        <p>Add a report note, a private PDF/image, or both. Reports are append-only and are not shared with labs or pharmacies.</p>
        {reportTarget && <p className="patient-report-context">Linked to {reportTarget.title} in the care timeline.</p>}
      </div>
      {!recordsError && <form className="patient-record-form" onSubmit={addReport}>
        <label htmlFor="patient-report-title">Report title</label>
        <input id="patient-report-title" className="in" maxLength={160} value={title} onChange={(event) => setTitle(event.target.value)} placeholder="e.g. Previous clinic report" disabled={saving} />
        <label htmlFor="patient-report-date">Report date</label>
        <input id="patient-report-date" className="in" type="date" max={today} value={reportDate} onChange={(event) => setReportDate(event.target.value)} disabled={saving} />
        <label htmlFor="patient-report-note">Report note <span>(optional when a file is attached)</span></label>
        <textarea id="patient-report-note" className="in" maxLength={10000} value={note} onChange={(event) => setNote(event.target.value)} placeholder="Summarize what this report records" disabled={saving} />
        <label className="patient-report-file">
          <span>{file ? file.name : "Choose PDF or image · up to 10 MB"}</span>
          <input type="file" accept="application/pdf,image/jpeg,image/png,image/webp" onChange={chooseFile} disabled={saving} />
          {file && <button type="button" onClick={(event) => { event.preventDefault(); event.stopPropagation(); setFile(null); }}>Remove file</button>}
        </label>
        <div className="patient-record-form-footer"><small>{note.trim().length}/10000</small><button className="btn sm" disabled={saving || !title.trim() || (!note.trim() && !file)}>{saving ? "Saving…" : "Add report"}</button></div>
      </form>}
    </section>
  );
}

export default function HealthHistory({ client, patientId, orders, prescriptions, reports = [], patientComments, patientRecordsError, actionError, dispatch, onNewLab, onNewPrescription }) {
  const [filter, setFilter] = useState("all");
  const [target, setTarget] = useState(null);
  const [reportTarget, setReportTarget] = useState(undefined);
  useEffect(() => {
    setFilter("all");
    setTarget(null);
  }, [patientId]);
  const records = toHistoryRecords(orders, prescriptions, reports);
  const act = { add: (rec, step) => setTarget({ rec, step }) };
  const roots = records
    .filter((record) => !records.some((parent) => parent.id === record.causedBy))
    .filter((record) => filter === "all" || family(record, records).some((item) => item.kind === filter || (filter === "event" && item.kind === "report")))
    .sort((a, b) => dateValue(b.createdAt) - dateValue(a.createdAt));
  const byYear = (value) => {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "Earlier" : String(date.getFullYear());
  };
  const keepInMind = records.filter((record) => record.keep);

  return (
    <section className="hh">
      <h2>Health history</h2>
      <p className="hh-sub">What happened, what was done, and what followed.</p>
      <div className="hh-request-actions">
        <button type="button" onClick={() => onNewLab(patientId)}>New lab request</button>
        <button type="button" onClick={() => onNewPrescription(patientId)}>New prescription</button>
        <button type="button" onClick={() => setReportTarget(null)}>Add report</button>
      </div>
      {keepInMind.map((record) => (
        <div key={record.id} className="hh-keep">
          <i aria-hidden="true" />
          <span><small>Keep in mind</small><b>{record.title}</b>{record.keep}</span>
        </div>
      ))}
      <div className="hh-tabs" role="group" aria-label="Filter health history">
        {[["all", "All"], ["event", "Events"], ["lab", "Tests"], ["rx", "Treatments"]].map(([key, label]) => (
          <button type="button" key={key} aria-pressed={filter === key} onClick={() => setFilter(key)}>{label}</button>
        ))}
      </div>
      {!roots.length && <p className="hh-why">{records.length ? "No records of this type yet." : "No health history has been recorded for this patient yet."}</p>}
      {roots.map((record, index) => (
        <Fragment key={record.id}>
          {byYear(record.createdAt) !== byYear(roots[index - 1]?.createdAt) && <h3>{byYear(record.createdAt)}</h3>}
          <Thread root rec={record} all={records} act={act} client={client} />
        </Fragment>
      ))}
      <PatientNotesAndReports
        patientId={patientId}
        comments={patientComments}
        recordsError={patientRecordsError}
        actionError={actionError}
        dispatch={dispatch}
        reportTarget={reportTarget}
        onClearReportTarget={() => setReportTarget(undefined)}
      />
      {target && <TimelineActions target={target} onClose={() => setTarget(null)} onNewLab={onNewLab} onNewPrescription={onNewPrescription} onCreateReport={(record) => { setTarget(null); setReportTarget(record); }} patientId={patientId} />}
    </section>
  );
}
