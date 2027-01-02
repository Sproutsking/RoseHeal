import { useEffect, useId, useRef, useState } from "react";
import { ALNUM, now, rand, RX_STATUS, RX_STEPS, STATUS, STEPS, rxStageOf, stageOf } from "../data/config.js";
import { Avatar, DashboardHero, Field, Icon, Journey, Messages, Metrics, sentence, Sheet, Tasks, ToggleRow, WorkflowTimeline } from "../components/ui.jsx";
import { AttachmentList, AttachmentPicker } from "../components/Attachments.jsx";
import { canSendPrescription } from "../lib/prescriptionValidation.js";
import { createWorkflowReference, focusWorkflowRecord, workflowRecordDomId } from "../data/workflowMessages.js";
import HealthHistory from "./HealthHistory.jsx";

function PatientAvatar({ patient, size = "", previewUrl = "", hideSavedPhoto = false }) {
  const photo = previewUrl || (!hideSavedPhoto ? patient.avatarUrl : "");
  const [imageFailed, setImageFailed] = useState(false);
  useEffect(() => setImageFailed(false), [photo]);
  const initials = patient.displayName.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join("").toUpperCase();
  return (
    <span className={`patient-avatar ${size}`.trim()} title={patient.avatarUnavailable || imageFailed ? "Profile photo unavailable; showing the selected avatar." : undefined}>
      {photo && !imageFailed ? <img src={photo} alt={`${patient.displayName} profile`} onError={() => setImageFailed(true)} /> : patient.avatarStyle === "male" || patient.avatarStyle === "female"
        ? <svg className={`patient-avatar-art ${patient.avatarStyle}`} viewBox="0 0 96 96" role="img" aria-label={`${patient.avatarStyle} avatar`}>
          <circle cx="48" cy="48" r="48" fill="currentColor" opacity=".12" />
          <path d="M17 96c2-20 13-31 31-31s29 11 31 31" fill="#6c8fb0" />
          <path d="M39 59h18v18H39z" fill="#c98264" />
          {patient.avatarStyle === "female" && <path d="M25 42c0-22 9-33 23-33s23 11 23 33v18c-6-4-10-11-11-18-8 7-20 10-35 9z" fill="#3b2b35" />}
          <ellipse cx="48" cy="42" rx="17" ry="21" fill="#d99a78" />
          {patient.avatarStyle === "male"
            ? <path d="M31 39c0-15 7-23 17-23 11 0 17 8 17 23l-5-7c-8 1-17-1-24-5z" fill="#302b32" />
            : <path d="M32 36c2-12 8-18 16-18 9 0 14 6 16 18-7-3-12-9-15-13-4 6-10 10-17 13" fill="#302b32" />}
          <circle cx="42" cy="43" r="1.5" fill="#392f30" />
          <circle cx="54" cy="43" r="1.5" fill="#392f30" />
          <path d="M44 52c2 2 6 2 8 0" fill="none" stroke="#985b50" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
        : <span aria-hidden="true">{initials}</span>}
    </span>
  );
}

const CANCELLATION_REASONS = [
  { value: "not_needed", label: "No longer needed" },
  { value: "symptoms_changed", label: "Symptoms or treatment changed" },
  { value: "duplicate", label: "Duplicate request" },
  { value: "entered_in_error", label: "Entered in error" },
  { value: "other", label: "Other" },
];

function CancelRequestSheet({ request, busy, error, onClose, onSubmit }) {
  const [reasonType, setReasonType] = useState("");
  const [otherReason, setOtherReason] = useState("");
  const chosenReason = CANCELLATION_REASONS.find((reason) => reason.value === reasonType);
  const reason = reasonType === "other" ? otherReason.trim() : chosenReason?.label || "";

  return (
    <Sheet title={`Cancel ${request.kind === "lab" ? "lab test" : "prescription"} request`} onClose={onClose} className="doctor-cancel-sheet">
      <form className="doctor-cancel-form" onSubmit={(event) => {
        event.preventDefault();
        if (reason) onSubmit(reason);
      }}>
        <div className="doctor-cancel-summary">
          <span className="eyebrow">{request.kind === "lab" ? "LAB REQUEST" : "PRESCRIPTION"}</span>
          <b>{request.patient}</b>
          <span>{request.kind === "lab"
            ? request.tests?.join(", ") || "Handwritten test request"
            : request.items?.map((item) => item.drug).filter(Boolean).join(", ") || "Handwritten prescription"}</span>
        </div>
        <fieldset className="doctor-cancel-reasons">
          <legend>Why are you cancelling? <b aria-hidden="true">*</b></legend>
          {CANCELLATION_REASONS.map((option) => (
            <label key={option.value}>
              <input type="radio" name="cancellation-reason" value={option.value} checked={reasonType === option.value} onChange={() => setReasonType(option.value)} required />
              <span>{option.label}</span>
            </label>
          ))}
        </fieldset>
        {reasonType === "other" && <label className="doctor-cancel-other">
          <span>Cancellation reason <b aria-hidden="true">*</b></span>
          <textarea className="in" required maxLength={500} autoFocus value={otherReason} onChange={(event) => setOtherReason(event.target.value)} placeholder="Briefly explain why this request is being cancelled." />
        </label>}
        <p className="note">The selected reason and cancellation time will be saved in the request history and shared with the partner.</p>
        {error && <p className="attachment-error" role="alert">{error}</p>}
        <div className="doctor-cancel-actions">
          <button type="button" className="btn sm line" onClick={onClose} disabled={busy}>Keep request</button>
          <button type="submit" className="btn sm doctor-cancel-confirm" disabled={!reason || busy}>{busy ? "Cancelling…" : "Confirm cancellation"}</button>
        </div>
      </form>
    </Sheet>
  );
}

function CaseRow({ o, s, open }) {
  const n = stageOf(o, s);
  const patient = s.patients.find((item) => item.id === o.patientId);
  return (<button className="cs" onClick={open}><div className="cs-head"><PatientAvatar patient={patient || { displayName: o.patient, avatarStyle: "initials" }} /><div className="cs-info"><div className="nm">{o.patient}</div>{o.age && <span className="muted cs-age">{o.age} years old</span>}<span className="muted cs-tests">{o.tests.join(", ")}</span></div></div><div className="cs-status">{o.urgent && <span className="st warn">Urgent</span>}<span className={"st" + (n >= 3 ? " ok" : o.status === "cancelled" ? " cancelled" : "")}>{o.status === "rejected" || o.status === "cancelled" ? STATUS[o.status] : STEPS[n]}</span></div>{o.status !== "rejected" && o.status !== "cancelled" && <Journey n={n} />}</button>);
}
function NewRequest({ s, user, dispatch, onClose, onSent, actionError, initialPatientId = "" }) {
  const initialPatient = s.patients.find((patient) => patient.id === initialPatientId) || null;
  const [f, setF] = useState(() => ({
    name: initialPatient?.displayName || "",
    age: initialPatient?.age || "",
    location: initialPatient?.location || "",
    patientCode: initialPatient?.patientCode || "",
    notes: "",
    tests: [],
    attachments: [],
    urgent: false,
  }));
  const [selectedPatient, setSelectedPatient] = useState(initialPatient);
  const [patientQuery, setPatientQuery] = useState("");
  const [patientSuggestionsOpen, setPatientSuggestionsOpen] = useState(false);
  const patientSearchRef = useRef(null);
  const [testDraft, setTestDraft] = useState("");
  const [testPickerOpen, setTestPickerOpen] = useState(false);
  const testPickerRef = useRef(null);
  const [attachmentOnly, setAttachmentOnly] = useState(false);
  const [testError, setTestError] = useState("");
  const [made, setMade] = useState(null);
  const [sending, setSending] = useState(false);
  useEffect(() => {
    if (!patientSuggestionsOpen) return undefined;
    const closeOnOutsideClick = (event) => {
      if (!patientSearchRef.current?.contains(event.target)) setPatientSuggestionsOpen(false);
    };
    document.addEventListener("pointerdown", closeOnOutsideClick);
    return () => document.removeEventListener("pointerdown", closeOnOutsideClick);
  }, [patientSuggestionsOpen]);
  useEffect(() => {
    if (!testPickerOpen) return undefined;
    const closeOnOutsideClick = (event) => {
      if (!testPickerRef.current?.contains(event.target)) setTestPickerOpen(false);
    };
    document.addEventListener("pointerdown", closeOnOutsideClick);
    return () => document.removeEventListener("pointerdown", closeOnOutsideClick);
  }, [testPickerOpen]);
  const addTest = (value = testDraft) => {
    const test = value.trim().replace(/\s+/g, " ");
    if (!test) return;
    if (f.tests.some((item) => item.toLowerCase() === test.toLowerCase())) {
      setTestError("That test is already in this request.");
      return;
    }
    setF((current) => ({ ...current, tests: [...current.tests, test] }));
    setTestDraft("");
    setTestError("");
    setTestPickerOpen(false);
  };
  const removeTest = (test) => setF((current) => ({
    ...current,
    tests: current.tests.filter((item) => item.toLowerCase() !== test.toLowerCase()),
  }));
  const matchingPatients = patientQuery.trim()
    ? s.patients.filter((patient) => `${patient.displayName} ${patient.patientCode}`.toLowerCase().includes(patientQuery.trim().toLowerCase())).slice(0, 5)
    : [];
  const matchingTests = s.catalogue.filter((item) => item.test.toLowerCase().includes(testDraft.trim().toLowerCase()));
  if (testDraft.trim()) matchingTests.sort((a, b) => Number(b.test.toLowerCase() === testDraft.trim().toLowerCase()) - Number(a.test.toLowerCase() === testDraft.trim().toLowerCase()));
  const visibleTests = matchingTests.slice(0, 60);
  const exactCatalogueTest = matchingTests.some((item) => item.test.toLowerCase() === testDraft.trim().toLowerCase());
  const ageValid = !f.age || (Number(f.age) >= 0 && Number(f.age) <= 130);
  const canSendRequest = Boolean(
    (selectedPatient || f.name.trim())
    && ageValid
    && (attachmentOnly ? f.attachments.length > 0 : f.tests.length > 0)
    && !sending,
  );
  const choosePatient = (patient) => {
    setSelectedPatient(patient);
    setF((current) => ({ ...current, name: patient.displayName, age: patient.age, location: patient.location || "", patientCode: patient.patientCode }));
    setPatientQuery("");
    setPatientSuggestionsOpen(false);
  };
  const clearPatient = () => {
    setSelectedPatient(null);
    setF((current) => ({ ...current, name: "", age: "", location: "", patientCode: "" }));
  };
  const send = async (e) => {
    e.preventDefault();
    if (sending) return;
    if (!canSendRequest) {
      setTestError(!attachmentOnly && !f.tests.length
        ? "Add a test or choose the attached-request option before sending."
        : attachmentOnly && !f.attachments.length
          ? "Attach the handwritten request before sending."
          : "");
      return;
    }
    setSending(true);
    try {
      if (!await dispatch({ type: "partner:availability", role: "lab" })) return;
      let patient = selectedPatient;
      if (!patient) {
        const registered = await dispatch({
          type: "patient+",
          patient: { displayName: f.name.trim(), age: f.age, location: f.location.trim(), patientCode: f.patientCode.trim() },
        });
        if (!registered || registered === true) return;
        patient = {
          id: registered.id,
          displayName: registered.display_name,
          age: registered.patient_age == null ? "" : String(registered.patient_age),
          patientCode: registered.patient_code,
        };
        setSelectedPatient(patient);
      }
      const o = {
        id: rand(ALNUM, 6),
        patientId: patient.id,
        patientCardCode: patient.patientCode,
        orderCode: "LB-" + rand("0123456789", 8),
        patientCode: "PT-" + rand(ALNUM, 8),
        doctor: user.id,
        patient: patient.displayName,
        age: patient.age,
        tests: attachmentOnly ? [] : f.tests,
        notes: !attachmentOnly
          ? f.notes
          : [f.notes.trim(), "Please review the attached handwritten request and confirm the requested tests."].filter(Boolean).join("\n\n"),
        attachments: f.attachments,
        urgent: f.urgent,
        status: "sent",
        results: null,
        at: now(),
      };
      if (await dispatch({ type: "order+", order: o })) setMade(o);
    } finally {
      setSending(false);
    }
  };
  if (made) return (<Sheet title="Request sent" onClose={onSent}><p className="sub">Give {made.patient} the lab request and verification codes. Their RoseHeal card ID is for future visits with a doctor.</p><div className="request-codes"><span><small>Lab request</small><b className="code">{made.orderCode}</b></span><span><small>Patient verification</small><b className="code">{made.patientCode}</b></span><span><small>RoseHeal patient card</small><b className="code">{made.patientCardCode}</b></span></div><div className="acts"><button className="btn" onClick={onSent}>Done</button></div></Sheet>);
  return (
    <Sheet title="New lab request" onClose={onClose} className="lab-request-sheet">
      <div onKeyDown={(e) => { if (e.key === "Enter" && e.target.tagName === "INPUT" && !["patient-search", "lab-test-entry"].includes(e.target.name)) (send)(e); }}>
        <div ref={patientSearchRef}>
          <Field label="Find a patient by name or RoseHeal card ID"><input className="in" name="patient-search" autoComplete="off" value={patientQuery} onFocus={() => setPatientSuggestionsOpen(true)} onChange={(event) => { setPatientQuery(event.target.value); setPatientSuggestionsOpen(true); }} placeholder="Search your private patient registry" /></Field>
          {patientSuggestionsOpen && matchingPatients.length > 0 && <div className="patient-suggestions" role="listbox" aria-label="Matching patients">{matchingPatients.map((patient) => <button key={patient.id} type="button" role="option" aria-selected={selectedPatient?.id === patient.id} onClick={() => choosePatient(patient)}><span><b>{patient.displayName}</b><small>{[patient.age && `${patient.age} years`, patient.location, patient.patientCode].filter(Boolean).join(" · ")}</small></span><span>Select</span></button>)}</div>}
        </div>
        {selectedPatient
          ? <div className="selected-patient"><span><b>{selectedPatient.displayName}</b><small>{[selectedPatient.age && `${selectedPatient.age} years`, selectedPatient.location, selectedPatient.patientCode].filter(Boolean).join(" · ")}</small></span><button type="button" className="lnk" onClick={clearPatient}>Change patient</button></div>
          : <div className="new-patient-fields">
            <span className="eyebrow">NEW PATIENT</span>
            <div className="new-patient-fields-row">
              <Field label="Patient name"><input className="in" autoComplete="off" value={f.name} onChange={(event) => setF({ ...f, name: event.target.value })} /></Field>
              <Field label="Age (optional)"><input className="in" type="number" inputMode="numeric" min="0" max="130" value={f.age} onChange={(event) => setF({ ...f, age: event.target.value })} /></Field>
            </div>
            <Field label="Location"><input className="in" autoComplete="address-level2" value={f.location} onChange={(event) => setF({ ...f, location: event.target.value })} placeholder="City or area" /></Field>
            <Field label="Existing RoseHeal card ID (optional)"><input className="in" autoComplete="off" value={f.patientCode} onChange={(event) => setF({ ...f, patientCode: event.target.value.toUpperCase() })} placeholder="RH-0000000000000000" /></Field>
          </div>}
        <section className="workflow-section">
          <div className="workflow-section-heading"><span className="eyebrow">LAB REQUEST</span><b>Select tests for this request</b><small>Search the laboratory catalogue or browse available tests. You can add a custom test if it is not listed.</small></div>
          <div className="prescription-source-toggle" role="group" aria-label="Lab request format">
            <button type="button" aria-pressed={!attachmentOnly} onClick={() => setAttachmentOnly(false)}>Choose tests</button>
            <button type="button" aria-pressed={attachmentOnly} onClick={() => setAttachmentOnly(true)}>Use attachment</button>
          </div>
          {!attachmentOnly && <>
          <div className="lab-test-entry">
            <Field label="Test name">
              <div className="lab-test-picker" ref={testPickerRef}>
                <div className="lab-test-picker-control">
                  <input
                    className="in"
                    name="lab-test-entry"
                    autoComplete="off"
                    maxLength={120}
                    value={testDraft}
                    aria-expanded={testPickerOpen}
                    aria-controls="lab-test-options"
                    onFocus={() => setTestPickerOpen(true)}
                    onChange={(event) => { setTestDraft(event.target.value); setTestError(""); setTestPickerOpen(true); }}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" && testDraft.trim()) {
                        event.preventDefault();
                        event.stopPropagation();
                        addTest(matchingTests.find((item) => item.test.toLowerCase() === testDraft.trim().toLowerCase())?.test || matchingTests[0]?.test || testDraft);
                      }
                    }}
                    placeholder="Search by test name"
                  />
                  <button type="button" className="lab-test-browse" aria-label="Browse laboratory test catalogue" aria-expanded={testPickerOpen} onClick={() => setTestPickerOpen((open) => !open)}>Browse <span aria-hidden="true">⌄</span></button>
                </div>
                {testPickerOpen && <div className="lab-test-options" id="lab-test-options" role="listbox" aria-label="Laboratory test catalogue">
                  <div className="lab-test-options-heading"><b>{testDraft.trim() ? "Matching tests" : "Available tests"}</b><span>{matchingTests.length}</span></div>
                  {visibleTests.map((item) => {
                    const selected = f.tests.some((test) => test.toLowerCase() === item.test.toLowerCase());
                    return <button type="button" role="option" key={item.id} aria-selected={selected} disabled={selected} onClick={() => addTest(item.test)}>
                      <span><b>{item.test}</b>{item.hrs ? <small>{item.hrs} hr turnaround</small> : <small>Turnaround to be confirmed</small>}</span>
                      <span className="lab-test-option-action">{selected ? "Added" : "Add"}</span>
                    </button>;
                  })}
                  {matchingTests.length > visibleTests.length && <p className="medicine-picker-empty">Showing the first {visibleTests.length} tests. Type more to narrow the catalogue.</p>}
                  {!matchingTests.length && !testDraft.trim() && <p className="medicine-picker-empty">No lab tests have been published to your catalogue yet.</p>}
                  {testDraft.trim() && !exactCatalogueTest && <button type="button" className="lab-test-custom" role="option" onClick={() => addTest(testDraft)}>
                    <span><b>Use “{testDraft.trim()}” as a custom test</b><small>The lab will confirm availability and details.</small></span><span className="lab-test-option-action">Add</span>
                  </button>}
                </div>}
              </div>
            </Field>
          </div>
          {testError && <p className="attachment-error" role="alert">{testError}</p>}
          {f.tests.length > 0 && <div className="lab-request-selected-tests" role="list" aria-label="Tests in this request">
            {f.tests.map((test) => <span className="lab-request-test" role="listitem" key={test}>{test}<button type="button" aria-label={`Remove ${test}`} onClick={() => removeTest(test)}>&times;</button></span>)}
          </div>}
          </>}
          {attachmentOnly && <p className="note">Attach the handwritten test request below. The lab can add the requested tests after reviewing it.</p>}
        </section>
        <section className="workflow-section">
          <div className="workflow-section-heading"><b>Clinical details</b><small>Include only information needed for this request.</small></div>
          <Field label="Clinical notes"><textarea className="in" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} placeholder="Symptoms or relevant history" /></Field>
          <AttachmentPicker attachments={f.attachments} onChange={(attachments) => {
            setF((current) => ({ ...current, attachments }));
            if (attachments.length && !f.tests.length) setAttachmentOnly(true);
            if (!attachments.length && attachmentOnly) setAttachmentOnly(false);
          }} />
          <ToggleRow className="urgent-toggle" label="Mark urgent" checked={f.urgent} onChange={(value) => setF({ ...f, urgent: value })} />
        </section>
        {attachmentOnly && f.attachments.length > 0 && <p className="note">The lab will review the attached handwritten request and enter the tests before processing.</p>}
        {!ageValid && <p className="attachment-error" role="alert">Age must be between 0 and 130.</p>}
        {actionError && <p className="attachment-error" role="alert">{actionError}</p>}
        {!canSendRequest && <p className="note" role="status">{!selectedPatient && !f.name.trim() ? "Add or select a patient before sending." : attachmentOnly ? "Attach the handwritten request to continue." : "Choose at least one test or use the attachment option."}</p>}
        <div className="acts workflow-actions"><button type="button" onClick={onClose} className="btn line">Cancel</button><button type="button" onClick={send} className="btn" disabled={!canSendRequest}>{sending ? "Sending…" : "Send to labs"}</button></div>
      </div>
    </Sheet>
  );
}

function NewPatient({ s, dispatch, onClose, onCreated, onExisting, actionError }) {
  const [name, setName] = useState("");
  const [age, setAge] = useState("");
  const [location, setLocation] = useState("");
  const [phone, setPhone] = useState("");
  const [sex, setSex] = useState("");
  const [patientCode, setPatientCode] = useState("");
  const [saving, setSaving] = useState(false);
  const existingPatient = s.patients.find((patient) => patient.patientCode === patientCode.trim().toUpperCase());
  const save = async (event) => {
    event.preventDefault();
    if (saving || !name.trim() || (age && (Number(age) < 0 || Number(age) > 130))) return;
    setSaving(true);
    try {
      const patient = await dispatch({
        type: "patient+",
        patient: { displayName: name.trim(), age, location: location.trim(), phone: phone.trim(), sex, patientCode: patientCode.trim(), avatarStyle: sex || "initials" },
      });
      if (patient && patient !== true) onCreated(patient);
    } finally {
      setSaving(false);
    }
  };
  return <Sheet title="Add patient" onClose={onClose} className="patient-sheet">
    <form className="patient-create-form" onSubmit={save}>
      {actionError && <p className="attachment-error" role="alert">{actionError}</p>}
      <div className="patient-create-fields">
        <Field label="Patient name"><input className="in" autoComplete="name" value={name} onChange={(event) => setName(event.target.value)} required maxLength={160} /></Field>
        <Field label="Location"><input className="in" autoComplete="address-level2" value={location} onChange={(event) => setLocation(event.target.value)} maxLength={160} placeholder="City or area" /></Field>
        <Field label="Phone number (optional)"><input className="in" type="tel" autoComplete="tel" value={phone} onChange={(event) => setPhone(event.target.value)} maxLength={24} placeholder="+234 ..." /></Field>
        <Field label="Age"><input className="in" type="number" inputMode="numeric" min="0" max="130" value={age} onChange={(event) => setAge(event.target.value)} placeholder="Optional" /></Field>
        <fieldset className="patient-sex-toggle"><legend>Sex (optional)</legend><div><button type="button" aria-pressed={sex === "male"} onClick={() => { setSex("male"); }}>Male</button><button type="button" aria-pressed={sex === "female"} onClick={() => { setSex("female"); }}>Female</button></div></fieldset>
      </div>
      <details className="patient-link-existing">
        <summary>Use an existing RoseHeal card</summary>
        <Field label="RoseHeal patient card ID"><input className="in" value={patientCode} onChange={(event) => {
          const value = event.target.value.toUpperCase();
          setPatientCode(value);
          const match = s.patients.find((item) => item.patientCode === value.trim());
          if (match) {
            setName(match.displayName);
            setAge(match.age);
            setLocation(match.location);
            setPhone(match.phone);
            setSex(match.sex);
          }
        }} placeholder="RH-0000000000000000" /></Field>
        {existingPatient
          ? <div className="selected-patient"><span><b>{existingPatient.displayName}</b><small>Already in your private patient registry</small></span><button type="button" className="lnk" onClick={() => onExisting(existingPatient)}>Open profile</button></div>
          : <p className="note">A valid card links this doctor's profile to the shared patient identity. It does not expose another doctor's records.</p>}
      </details>
      <div className="patient-create-actions">
        <button type="button" className="btn line" onClick={onClose}>Cancel</button>
        <button className="btn" disabled={saving || !name.trim() || (age && (Number(age) < 0 || Number(age) > 130))}>{saving ? "Saving…" : "Create patient"}</button>
      </div>
    </form>
  </Sheet>;
}

function PatientRecord({ patient, orders, prescriptions, patientComments, patientReports, patientRecordsError, client, dispatch, onClose, actionError, onNewLab, onNewPrescription }) {
  const [name, setName] = useState(patient.displayName);
  const [age, setAge] = useState(patient.age);
  const [location, setLocation] = useState(patient.location || "");
  const [phone, setPhone] = useState(patient.phone || "");
  const [sex, setSex] = useState(patient.sex || "");
  const [avatarStyle, setAvatarStyle] = useState(patient.avatarStyle || "initials");
  const [avatarFile, setAvatarFile] = useState(null);
  const [clearAvatar, setClearAvatar] = useState(false);
  const [previewUrl, setPreviewUrl] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [tab, setTab] = useState("profile");
  useEffect(() => {
    if (!avatarFile) {
      setPreviewUrl("");
      return undefined;
    }
    const url = URL.createObjectURL(avatarFile);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [avatarFile]);
  const timeline = orders.filter((order) => order.patientId === patient.id)
    .sort((left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt));
  const patientPrescriptions = prescriptions.filter((prescription) => prescription.patientId === patient.id);
  const patientCommentRecords = (patientComments || []).filter((entry) => entry.patientId === patient.id);
  const patientReportRecords = (patientReports || []).filter((entry) => entry.patientId === patient.id);
  const save = async (event) => {
    event.preventDefault();
    if (saving || !name.trim() || (age && (Number(age) < 0 || Number(age) > 130))) return;
    setSaving(true);
    setSaveError("");
    try {
      const saved = await dispatch({
        type: "patient~",
        patient: {
          id: patient.id,
          displayName: name.trim(),
          age,
          location: location.trim(),
          phone: phone.trim(),
          sex,
          avatarStyle,
          avatarPath: patient.avatarPath,
          avatarFile,
          clearAvatar,
        },
      });
      if (saved) onClose();
      else setSaveError("Your changes were not saved. Review the error message and try again.");
    } finally {
      setSaving(false);
    }
  };
  const selectAvatarStyle = (style) => {
    setAvatarStyle(style);
    setAvatarFile(null);
    setClearAvatar(true);
    setSaveError("");
  };
  const choosePhoto = (event) => {
    const file = event.currentTarget.files?.[0] || null;
    event.currentTarget.value = "";
    setSaveError("");
    if (!file) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      setSaveError("Choose a JPEG, PNG, or WebP photo.");
      return;
    }
    if (file.size <= 0 || file.size > 5 * 1024 * 1024) {
      setSaveError("Patient photos must be smaller than 5 MB.");
      return;
    }
    setAvatarFile(file);
    setClearAvatar(false);
  };
  const visiblePatient = { ...patient, displayName: name || patient.displayName, avatarStyle };
  const avatarIsPhoto = Boolean(previewUrl || (!clearAvatar && patient.avatarUrl));
  return <Sheet title="Patient profile" onClose={onClose} className="patient-sheet">
    <div className="patient-detail">
      <nav className="patient-tabs" role="tablist" aria-label="Patient profile sections">
        {[["profile", "Profile"], ["settings", "Settings"], ["health", "My Health"]].map(([key, label]) => (
          <button key={key} type="button" role="tab" id={`patient-tab-${key}`} aria-controls={`patient-panel-${key}`} aria-selected={tab === key} onClick={() => setTab(key)}>{label}</button>
        ))}
      </nav>
      {tab === "profile" && <section id="patient-panel-profile" className="patient-tab-panel" role="tabpanel" aria-labelledby="patient-tab-profile">
        <div className="patient-profile-hero">
          <PatientAvatar patient={visiblePatient} size="hero" previewUrl={previewUrl} hideSavedPhoto={clearAvatar} />
          <h3 className="serif">{patient.displayName}</h3>
          <p>{patient.location || "Location not added"}</p>
          <div className="patient-profile-facts">
            {patient.age && <span>{patient.age} years old</span>}
            <span>{timeline.length} {timeline.length === 1 ? "case" : "cases"}</span>
          </div>
        </div>
        <div className="patient-card-id">
          <span>ROSEHEAL PATIENT CARD</span>
          <b className="code">{patient.patientCode}</b>
          <small>Share this ID for future visits. Clinical records remain private to your doctor account.</small>
        </div>
        <button type="button" className="btn line patient-edit-link" onClick={() => setTab("settings")}>Edit patient details</button>
      </section>}
      {tab === "settings" && <section id="patient-panel-settings" className="patient-tab-panel" role="tabpanel" aria-labelledby="patient-tab-settings">
        <form className="patient-settings-form" onSubmit={save}>
          <div className="patient-avatar-settings">
            <PatientAvatar patient={visiblePatient} size="settings" previewUrl={previewUrl} hideSavedPhoto={clearAvatar} />
            <label className="btn line sm attachment-control">{avatarIsPhoto ? "Change photo" : "Upload photo"}
              <input className="attachment-input" type="file" accept="image/jpeg,image/png,image/webp" disabled={saving} onChange={choosePhoto} />
            </label>
            <small>JPEG, PNG or WebP · up to 5 MB</small>
          </div>
          <fieldset className="patient-avatar-choices">
            <legend>Default avatar</legend>
            {[["male", "Male"], ["female", "Female"], ["initials", "Initials"]].map(([style, label]) => (
              <button key={style} type="button" className="patient-avatar-choice" aria-pressed={!avatarIsPhoto && avatarStyle === style} onClick={() => selectAvatarStyle(style)}>
                <PatientAvatar patient={{ ...visiblePatient, avatarStyle: style }} size="choice" hideSavedPhoto />
                <span>{label}</span>
              </button>
            ))}
          </fieldset>
          <fieldset className="patient-sex-toggle"><legend>Sex (optional)</legend><div><button type="button" aria-pressed={sex === "male"} onClick={() => { setSex("male"); if (window.confirm("Update this patient's avatar to Male?")) { setAvatarStyle("male"); setAvatarFile(null); setClearAvatar(true); } }}>Male</button><button type="button" aria-pressed={sex === "female"} onClick={() => { setSex("female"); if (window.confirm("Update this patient's avatar to Female?")) { setAvatarStyle("female"); setAvatarFile(null); setClearAvatar(true); } }}>Female</button></div></fieldset>
          <Field label="Phone number (optional)"><input className="in" type="tel" autoComplete="tel" value={phone} onChange={(event) => setPhone(event.target.value)} maxLength={24} placeholder="+234 ..." /></Field>
          <Field label="Patient name"><input className="in" value={name} onChange={(event) => setName(event.target.value)} required maxLength={160} /></Field>
          <div className="patient-settings-row">
            <Field label="Age"><input className="in" type="number" inputMode="numeric" min="0" max="130" value={age} onChange={(event) => setAge(event.target.value)} placeholder="Optional" /></Field>
            <Field label="Location"><input className="in" value={location} onChange={(event) => setLocation(event.target.value)} maxLength={160} placeholder="City or area" /></Field>
          </div>
          {saveError && <p className="attachment-error" role="alert">{saveError}</p>}
          {actionError && <p className="attachment-error" role="alert">{actionError}</p>}
          <button className="btn patient-save-button" disabled={saving || !name.trim() || (age && (Number(age) < 0 || Number(age) > 130))}>{saving ? "Saving…" : "Save changes"}</button>
        </form>
      </section>}
      {tab === "health" && <section id="patient-panel-health" className="patient-tab-panel" role="tabpanel" aria-labelledby="patient-tab-health">
        <HealthHistory
          client={client}
          patientId={patient.id}
          orders={timeline}
          prescriptions={patientPrescriptions}
          reports={patientReportRecords}
          patientComments={patientCommentRecords}
          patientRecordsError={patientRecordsError}
          actionError={actionError}
          dispatch={dispatch}
          onNewLab={onNewLab}
          onNewPrescription={onNewPrescription}
        />
      </section>}
    </div>
  </Sheet>;
}
const DOSE_FORMATS = [
  "1 tablet", "½ tablet", "2 tablets", "1 capsule", "5 mL", "10 mL",
  "1 sachet", "1 puff", "2 puffs", "1 drop", "2 drops",
  "Apply a thin layer", "1 patch", "1 suppository", "1 vial",
];
const ROUTES = [
  "Oral (PO)", "Sublingual (SL)", "Buccal", "Feeding tube (NG/PEG)",
  "Topical", "Transdermal", "Inhaled", "Intramuscular (IM)",
  "Intravenous (IV)", "Subcutaneous (SC)", "Rectal", "Vaginal",
  "Ophthalmic", "Otic", "Intranasal",
];
const FREQUENCIES = [
  { label: "Once daily (OD)", detail: "Every 24 hours" },
  { label: "Twice daily (BD)", detail: "Every 12 hours" },
  { label: "Three times daily (TDS)", detail: "Every 8 hours" },
  { label: "Four times daily (QDS)", detail: "Every 6 hours" },
  { label: "Every 4 hours (q4h)", detail: "Around the clock" },
  { label: "Every 6 hours (q6h)", detail: "Around the clock" },
  { label: "Every 8 hours (q8h)", detail: "Three doses in 24 hours" },
  { label: "Every 12 hours (q12h)", detail: "Two doses in 24 hours" },
  { label: "At bedtime (HS)", detail: "Once nightly" },
  { label: "Before meals (AC)", detail: "Specify meal timing if needed" },
  { label: "After meals (PC)", detail: "Specify meal timing if needed" },
  { label: "As needed (PRN)", detail: "Add indication and maximum frequency" },
  { label: "Once now (STAT)", detail: "Single immediate dose" },
  { label: "Every other day", detail: "Every 48 hours" },
  { label: "Once weekly", detail: "Every 7 days" },
];

function SearchableDirectionPicker({ label, value, options, onChange, placeholder }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const pickerRef = useRef(null);
  const inputId = useId();
  const listId = useId();
  useEffect(() => {
    if (!open) return undefined;
    const closeOnOutsideClick = (event) => {
      if (!pickerRef.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener("pointerdown", closeOnOutsideClick);
    return () => document.removeEventListener("pointerdown", closeOnOutsideClick);
  }, [open]);
  const matches = options.filter((option) => {
    const text = typeof option === "string" ? option : `${option.label} ${option.detail}`;
    return text.toLowerCase().includes(query.trim().toLowerCase());
  });
  return (
    <div className="direction-picker" ref={pickerRef}>
      <label className="direction-picker-label" htmlFor={inputId}>{label}</label>
      <div className="direction-picker-control">
        <input id={inputId} name={label.toLowerCase()} className="in" value={value} aria-expanded={open} aria-controls={listId} onFocus={() => setOpen(true)} onChange={(event) => { onChange(event.target.value); setQuery(event.target.value); setOpen(true); }} onKeyDown={(event) => {
          if (event.key === "Enter" && open && matches.length) {
            event.preventDefault();
            event.stopPropagation();
            const first = matches[0];
            onChange(typeof first === "string" ? first : first.label);
            setQuery("");
            setOpen(false);
          }
        }} placeholder={placeholder} />
        <button type="button" className="direction-picker-toggle" aria-label={`Browse ${label.toLowerCase()} options`} aria-expanded={open} onClick={() => setOpen((current) => !current)}>⌄</button>
      </div>
      {open && <div className="direction-picker-options" id={listId} role="listbox" aria-label={`${label} options`}>
        {matches.map((option) => {
          const entry = typeof option === "string" ? { label: option } : option;
          return <button type="button" role="option" key={entry.label} aria-selected={value === entry.label} onClick={() => { onChange(entry.label); setQuery(""); setOpen(false); }}><b>{entry.label}</b>{entry.detail && <small>{entry.detail}</small>}</button>;
        })}
        {!matches.length && <div className="medicine-picker-empty">No match. Keep typing to enter a custom {label.toLowerCase()}.</div>}
      </div>}
    </div>
  );
}

function DirectionPicker({ item, onChange }) {
  const summary = [item.dose, item.route, item.frequency, item.note].filter(Boolean).join(" · ");
  return (
    <div className="prescription-directions">
      <div className="direction-builder">
        <SearchableDirectionPicker label="Dose" value={item.dose} options={DOSE_FORMATS} onChange={(value) => onChange("dose", value)} placeholder="Enter clinician-directed dose" />
        <Field label="Route"><select className="in" value={item.route} onChange={(event) => onChange("route", event.target.value)}><option value="">Choose route</option>{ROUTES.map((route) => <option key={route} value={route}>{route}</option>)}</select></Field>
        <SearchableDirectionPicker label="Frequency" value={item.frequency} options={FREQUENCIES} onChange={(value) => onChange("frequency", value)} placeholder="Search or choose frequency" />
      </div>
      <Field label="Additional instructions (optional)"><input className="in" value={item.note} onChange={(event) => onChange("note", event.target.value)} placeholder="For example: take with food" /></Field>
      <p className="direction-preview">{summary || "Dose, route and frequency will appear here"}</p>
    </div>
  );
}

function MedicinePicker({ stock, value, onChange }) {
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [query, setQuery] = useState("");
  const pickerRef = useRef(null);
  const listId = useId();
  useEffect(() => {
    if (!open && !expanded) return undefined;
    const closeOnOutsideClick = (event) => {
      if (!pickerRef.current?.contains(event.target)) {
        setOpen(false);
        setExpanded(false);
      }
    };
    document.addEventListener("pointerdown", closeOnOutsideClick);
    return () => document.removeEventListener("pointerdown", closeOnOutsideClick);
  }, [open, expanded]);
  const filteredStock = stock.filter((item) => `${item.drug} ${item.strength}`.toLowerCase().includes(query.trim().toLowerCase()));
  const matches = expanded ? filteredStock : filteredStock.slice(0, 60);
  return (
    <div className={`medicine-picker ${expanded ? "expanded" : ""}`} ref={pickerRef}>
      {expanded && <button type="button" className="medicine-picker-backdrop" aria-label="Close full-screen medicine catalogue" onClick={() => setExpanded(false)} />}
      <div className="medicine-picker-control">
        <input className="in" name="medicine-picker" value={value} aria-expanded={open} aria-controls={listId} onFocus={() => setOpen(true)} onChange={(event) => { onChange(event.target.value); setQuery(event.target.value); setOpen(true); }} onKeyDown={(event) => {
          if (event.key === "Enter" && open && matches.length) {
            event.preventDefault();
            event.stopPropagation();
            const item = matches[0];
            onChange([item.drug, item.strength].filter(Boolean).join(" · "));
            setOpen(false);
            setExpanded(false);
          }
        }} placeholder="Search medicine or strength" />
        <button type="button" className="medicine-picker-expand" aria-label="Browse full medicine catalogue" aria-controls={listId} onClick={() => { setQuery(""); setExpanded(true); setOpen(true); }}>Browse</button>
      </div>
      {open && <div className="medicine-picker-menu" id={listId} role="listbox" aria-label="Pharmacy medicine catalogue">
        <div className="medicine-picker-head"><span>{expanded ? "Medicine catalogue" : "Available medicines"}</span><small>{filteredStock.length} match{filteredStock.length === 1 ? "" : "es"}</small></div>
        <div className="medicine-picker-options">
          {matches.map((item) => {
            const label = [item.drug, item.strength].filter(Boolean).join(" · ");
            return <button type="button" role="option" key={item.id} aria-selected={value === label} onClick={() => { onChange(label); setQuery(""); setOpen(false); setExpanded(false); }}><span><b>{item.drug}</b>{item.strength && <small>{item.strength}</small>}</span></button>;
          })}
          {!expanded && filteredStock.length > matches.length && <div className="medicine-picker-empty">Showing the first {matches.length}. Search to narrow the list or browse the full catalogue.</div>}
          {matches.length === 0 && <div className="medicine-picker-empty">{stock.length ? "No catalogue match. You can still enter a medicine manually." : "Your pharmacy has not added catalogue items yet. You can enter a medicine manually."}</div>}
        </div>
      </div>}
    </div>
  );
}

function NewRx({ s, orderId, patientId: initialPatientId = "", dispatch, onClose, onSent, actionError }) {
  const initialOrder = s.orders.find((order) => order.id === orderId);
  const [patientId, setPatientId] = useState(initialOrder?.patientId || initialPatientId);
  const [caseId, setCaseId] = useState(initialOrder?.patientId ? initialOrder.caseId : "");
  const [items, setItems] = useState([{ drug: "", dose: "", route: "", frequency: "", note: "" }]);
  const [attachments, setAttachments] = useState([]);
  const [attachmentOnly, setAttachmentOnly] = useState(false);
  const [sending, setSending] = useState(false);
  const patient = s.patients.find((item) => item.id === patientId);
  const patientCases = s.orders.filter((order) => order.patientId === patientId);
  const selectedCase = patientCases.find((order) => order.caseId === caseId);
  const canSend = canSendPrescription({ patientSelected: Boolean(patient), items, attachmentOnly, attachmentCount: attachments.length });
  const set = (i, k, v) => setItems((a) => a.map((x, j) => (j === i ? { ...x, [k]: v } : x)));
  const go = async (e) => {
    e.preventDefault();
    if (sending || !canSend) return;
    setSending(true);
    try {
      const prescriptionItems = items.map((item) => ({
        drug: item.drug.trim(),
        how: [item.dose.trim(), item.route, item.frequency.trim(), item.note.trim()].filter(Boolean).join(" · "),
      }));
      if (await dispatch({ type: "rx+", rx: { id: rand(ALNUM, 6), patientId: patient.id, caseId: selectedCase?.caseId || null, patient: patient.displayName, items: attachmentOnly ? [] : prescriptionItems, attachments, interim: Boolean(selectedCase && !["ready", "rejected", "cancelled"].includes(selectedCase.status)), status: "sent", note: "", chat: [] } })) onSent();
    } finally {
      setSending(false);
    }
  };
  return (
    <Sheet title="New prescription" onClose={onClose} className="prescription-sheet">
      <div onKeyDown={(e) => { if (e.key === "Enter" && e.target.tagName === "INPUT" && !["medicine-picker", "dose", "frequency"].includes(e.target.name)) (go)(e); }}>
        <section className="workflow-section">
          <div className="workflow-section-heading"><span className="eyebrow">PRESCRIPTION</span><b>Choose patient</b><small>A lab case is optional.</small></div>
          <Field label="Patient"><select className="in" value={patientId} onChange={(event) => { setPatientId(event.target.value); setCaseId(""); }}>
            <option value="">Select a patient</option>
            {s.patients.map((item) => <option key={item.id} value={item.id}>{item.displayName}</option>)}
          </select></Field>
          <Field label="Related lab case (optional)"><select className="in" value={caseId} onChange={(event) => setCaseId(event.target.value)} disabled={!patient}>
            <option value="">No lab case</option>
            {patientCases.map((order) => <option key={order.caseId} value={order.caseId}>{order.tests.join(", ")} · {STATUS[order.status]}</option>)}
          </select></Field>
          {s.patients.length === 0 && <p className="note">Add a patient profile before creating a prescription.</p>}
          {selectedCase && !["ready", "rejected", "cancelled"].includes(selectedCase.status) && <p className="note">Tests are still running. This will be sent as interim treatment.</p>}
        </section>
        <section className="workflow-section">
          <div className="workflow-section-heading"><span className="eyebrow">PRESCRIPTION CONTENT</span><b>Choose how to send this prescription</b><small>Send structured medication details or attach a handwritten prescription instead.</small></div>
          <div className="prescription-source-toggle" role="group" aria-label="Prescription format">
            <button type="button" aria-pressed={!attachmentOnly} onClick={() => setAttachmentOnly(false)}>Enter details</button>
            <button type="button" aria-pressed={attachmentOnly} onClick={() => setAttachmentOnly(true)}>Use attachment</button>
          </div>
          {attachmentOnly ? (
            <div className="prescription-attachment-mode">
              <p className="note">Attach a prescription photo or document. You can send it without selecting medicines or entering directions.</p>
              <AttachmentPicker
                attachments={attachments}
                title="Prescription document"
                hint="Send a handwritten or scanned prescription without re-entering the medicines and directions."
                onChange={(nextAttachments) => {
                  setAttachments(nextAttachments);
                  if (!nextAttachments.length) setAttachmentOnly(false);
                }}
              />
            </div>
          ) : <>
          <div className="workflow-section-heading"><b>Medication</b><small>Search or browse the pharmacy catalogue. Enter the clinician-selected dose, route and frequency; suggestions are formats, not dosing advice.</small></div>
          <div className="prescription-items">{items.map((it, i) => (
            <div className="prescription-item" key={i}>
              <span className="prescription-item-number">{String(i + 1).padStart(2, "0")}</span>
              <Field label="Medicine and strength"><MedicinePicker stock={s.stock || []} value={it.drug} onChange={(value) => set(i, "drug", value)} /></Field>
              <div className="prescription-instructions"><span className="prescription-instructions-label">Dose, route and frequency</span><DirectionPicker item={it} onChange={(key, value) => set(i, key, value)} /></div>
              {items.length > 1 && <button type="button" className="lnk prescription-remove" onClick={() => setItems((current) => current.filter((_, index) => index !== i))}>Remove</button>}
            </div>
          ))}</div>
          <button type="button" className="btn sm line prescription-add" onClick={() => setItems([...items, { drug: "", dose: "", route: "", frequency: "", note: "" }])}>Add another medicine</button>
          <AttachmentPicker
            attachments={attachments}
            title="Supporting prescription files"
            hint="Add any supporting images or documents for the pharmacy."
            onChange={(nextAttachments) => {
              setAttachments(nextAttachments);
              const hasEnteredDetails = items.some((item) => (
                item.drug.trim() || item.dose.trim() || item.route || item.frequency.trim() || item.note.trim()
              ));
              if (nextAttachments.length && !hasEnteredDetails) setAttachmentOnly(true);
            }}
          />
          </>}
        </section>
        {actionError && <p className="attachment-error" role="alert">{actionError}</p>}
        {!canSend && <p className="note" role="status">{!patient ? "Select a patient before sending." : attachmentOnly ? "Attach a prescription photo or document to continue." : "Complete the medicine, dose, route and frequency, or choose Use attachment."}</p>}
        <div className="acts workflow-actions"><button type="button" className="btn line" onClick={onClose}>Cancel</button><button type="button" onClick={go} className="btn" disabled={!canSend || sending}>{sending ? "Sending…" : "Send to pharmacy"}</button></div>
      </div>
    </Sheet>
  );
}
function CaseSheet({ o, s, onClose, prescribe, onNewLab, onNewPrescription, chat }) {
  const rx = s.rx.filter((r) => r.orderId === o.id);
  return (
    <Sheet title={o.patient} onClose={onClose}>
      <p className="sub">{o.age && o.age + " years · "}requested {o.at}</p>
      <div className="acts"><span className="code">{o.orderCode}</span><span className="code">{o.patientCode}</span></div>
      {o.status !== "rejected" && o.status !== "cancelled" && <Journey n={stageOf(o, s)} />}
      {o.results ? <DoctorLabResults results={o.results} /> : <section className="doctor-lab-pending"><span className="eyebrow">REQUESTED TESTS</span><p>{o.tests.length ? o.tests.join(", ") : "Handwritten request attached"}. {STATUS[o.status]}.</p>{o.status === "cancelled" && <p className="doctor-cancellation-reason"><b>Cancellation reason:</b> {o.cancellationReason || "Reason unavailable."}</p>}</section>}
      {o.notes && <p className="muted">Notes: {o.notes}</p>}
      <AttachmentList attachments={o.attachments} client={client} />
      <WorkflowTimeline events={o.timeline} onAddLab={o.patientId ? onNewLab : undefined} onAddPrescription={o.patientId ? onNewPrescription : undefined} onMessage={(event) => chat(o.id, "lab", o.labOrganizationId, createWorkflowReference("lab", o, event))} />
      {rx.length > 0 && <>
        <h2 className="serif sp doctor-case-subheading">Prescriptions</h2>
        {rx.map((r) => (
          <div key={r.id} id={workflowRecordDomId(createWorkflowReference("rx", r))} className="lr">
            <div>
              {r.status !== "rejected" && r.status !== "cancelled" && <Journey n={rxStageOf(r.status)} steps={RX_STEPS} />}
              {r.items.length
                ? r.items.map((item, index) => <div key={index}><b>{item.drug}</b><div className="muted">{item.how}</div></div>)
                : <p className="note">Handwritten prescription attached.</p>}
              <AttachmentList attachments={r.attachments} client={client} />
              {r.status === "cancelled" && <p className="doctor-cancellation-reason"><b>Cancellation reason:</b> {r.cancellationReason || "Reason unavailable."}</p>}
              <WorkflowTimeline events={r.timeline} onAddLab={o.patientId ? onNewLab : undefined} onAddPrescription={o.patientId ? onNewPrescription : undefined} onMessage={(event) => chat(r.id, "pharmacy", r.pharmacyOrganizationId, createWorkflowReference("rx", r, event))} />
            </div>
            <span className={`st${r.status === "cancelled" ? " cancelled" : ""}`}>{RX_STATUS[r.status]}</span>
          </div>
        ))}
      </>}
      <div className="acts"><button className="btn" onClick={prescribe}>{o.status === "ready" || o.status === "cancelled" ? "Prescribe" : "Give treatment now"}</button>{rx.length > 0 && <button className="btn line" onClick={() => chat(rx[0].id, "pharmacy", rx[0].pharmacyOrganizationId, createWorkflowReference("rx", rx[0]))}>Open chat</button>}</div>
    </Sheet>
  );
}
function DoctorLabResults({ results = [] }) {
  return <details className="doctor-lab-report doctor-lab-report-accordion">
    <summary><span className="eyebrow">LAB RESULTS · {results.length} TESTS</span><span className="st ok">Ready</span><i className="patient-timeline-chevron" aria-hidden="true" /></summary>
    <div className="doctor-lab-report-rows">{results.map((result) => <div className="patient-timeline-result" key={result.t}><span>{result.t}</span><b>{result.v}</b></div>)}</div>
  </details>;
}
export default function Doctor({ sec, s, dispatch, client, user, theme, setSec, setBadges, actionError }) {
  const [sheet, setSheet] = useState(null); const [sel, setSel] = useState(null); const [chatContext, setChatContext] = useState(null); const [workflowFocus, setWorkflowFocus] = useState(null); const [q, setQ] = useState(""); const [flt, setFlt] = useState("all");
  const [cancelTarget, setCancelTarget] = useState(null); const [cancelBusy, setCancelBusy] = useState(false); const [cancelError, setCancelError] = useState("");
  const [legacyLink, setLegacyLink] = useState({}); const [linkingCase, setLinkingCase] = useState(""); const [patientNotice, setPatientNotice] = useState("");
  const [approving, setApproving] = useState(new Set()); const approvalLocks = useRef(new Set());
  const approveSubstitute = async (id) => {
    if (approvalLocks.current.has(id)) return;
    approvalLocks.current.add(id);
    setApproving(new Set(approvalLocks.current));
    try {
      await dispatch({ type: "rx:approve", id });
    } finally {
      approvalLocks.current.delete(id);
      setApproving(new Set(approvalLocks.current));
    }
  };
  const openCancelRequest = (kind, request) => {
    setCancelError("");
    setCancelTarget({ kind, ...request });
  };
  const submitCancellation = async (reason) => {
    if (!cancelTarget || cancelBusy) return;
    setCancelBusy(true);
    setCancelError("");
    try {
      const saved = await dispatch({
        type: "request:cancel",
        kind: cancelTarget.kind,
        id: cancelTarget.id,
        reason,
      });
      if (saved) setCancelTarget(null);
      else setCancelError(actionError || "The cancellation was not saved. Refresh the request and try again.");
    } finally {
      setCancelBusy(false);
    }
  };
  const chat = (id, partnerRole = "pharmacy", partnerOrganizationId = null, reference = null) => {
    const conversation = s.conversations?.find((item) =>
      item.partnerRole === partnerRole
      && (!partnerOrganizationId || item.partnerOrganizationId === partnerOrganizationId));
    const fallback = s.rx.some((item) => item.id === id) ? id : null;
    setSheet(null);
    setChatContext(reference);
    setSel(conversation?.id || fallback || "");
    setSec("msgs");
  };
  const openWorkflowEvent = (reference) => {
    setSel(null);
    setChatContext(null);
    setSheet(null);
    setWorkflowFocus(reference);
    if (reference.kind === "lab") {
      setQ("");
      setFlt("all");
      setSec("requests");
    } else {
      setSec("rx");
    }
  };
  useEffect(() => {
    if (!workflowFocus) return;
    const targetSection = workflowFocus.kind === "lab" ? "requests" : "rx";
    if (sec !== targetSection || (workflowFocus.kind === "lab" && (flt !== "all" || q))) return;
    if (focusWorkflowRecord(workflowFocus)) setWorkflowFocus(null);
  }, [workflowFocus, sec, flt, q, s.orders, s.rx]);
  const patients = s.patients || [];
  const legacyCases = s.orders.filter((order) => !order.patientId);
  const matchingRegistry = patients.filter((patient) => `${patient.displayName} ${patient.patientCode} ${patient.location}`.toLowerCase().includes(q.trim().toLowerCase()));
  const linkLegacyCase = async (order) => {
    const patientId = legacyLink[order.caseId];
    if (!patientId || linkingCase) return;
    setLinkingCase(order.caseId);
    try {
      if (await dispatch({ type: "patient:link", caseId: order.caseId, patientId })) {
        setLegacyLink((current) => ({ ...current, [order.caseId]: "" }));
      }
    } finally {
      setLinkingCase("");
    }
  };
  const patientCreated = (patient) => {
    setPatientNotice(`Patient profile saved. RoseHeal card ID: ${patient.patient_code}`);
    setSheet(null);
  };
  const tasks = [
    ...s.orders.filter((o) => o.status === "ready" && !s.rx.some((r) => r.orderId === o.id)).map((o) => ({ k: "o" + o.id, kind: "lab", t: `Review results for ${o.patient}`, d: o.tests.join(", "), a: "Review", f: () => setSheet({ k: "case", id: o.id }) })),
    ...s.rx.filter((r) => r.status === "substitute").map((r) => ({ k: "r" + r.id, kind: "rx", t: `Pharmacy proposed a substitute for ${r.patient}`, d: r.note, a: "Reply", f: () => chat(r.id, "pharmacy", r.pharmacyOrganizationId, createWorkflowReference("rx", r)) })),
  ];
  useEffect(() => setBadges({ home: tasks.length }), [tasks.length]);
  const cases = s.orders.filter((o) => o.patient.toLowerCase().includes(q.toLowerCase()));
  const reqs = s.orders.filter((o) => flt === "all"
    || (flt === "ready" ? o.status === "ready" : !["ready", "rejected", "cancelled"].includes(o.status)));
  const caseO = sheet?.k === "case" && s.orders.find((o) => o.id === sheet.id);
  return (
    <>
      {sec === "home" && (<>
        <DashboardHero icon="steth">{sentence(tasks.length, "thing needs you.", "things need you.", "You’re all caught up.")}</DashboardHero>
        <Tasks list={tasks} />
        <Metrics items={[
          { value: s.orders.filter((o) => !["ready", "rejected", "cancelled"].includes(o.status)).length, label: "Tests in progress", detail: "Across active cases", icon: "flask" },
          { value: s.orders.filter((o) => o.status === "ready").length, label: "Results back", detail: "Ready for review", icon: "doc" },
          { value: s.rx.filter((r) => !["dispensed", "rejected", "cancelled"].includes(r.status)).length, label: "With pharmacy", detail: "Prescriptions in care", icon: "pill" },
        ]} />
        <div className="section-heading cases-heading"><div><span className="eyebrow">PATIENT WORKSPACE</span><h2 className="serif">Recent cases</h2></div><span className="section-total">{s.orders.length} cases</span></div>
        {s.orders.slice(0, 4).map((o) => <CaseRow key={o.id} o={o} s={s} open={() => setSheet({ k: "case", id: o.id })} />)}
      </>)}
      {sec === "patients" && (<>
        <div className="ph"><div className="srch"><Icon n="search" /><input className="in" placeholder="Search name or RoseHeal card ID" aria-label="Search your patient registry" value={q} onChange={(e) => { setQ(e.target.value); setPatientNotice(""); }} /></div><div className="acts"><button className="btn line" onClick={() => setSheet({ k: "patient-new" })}>Add patient</button><button className="btn" onClick={() => setSheet({ k: "new" })}>New lab request</button></div></div>
        {patientNotice && <p className="admin-notice" role="status">{patientNotice}</p>}
        <div className="section-heading"><div><span className="eyebrow">YOUR PRIVATE REGISTRY</span><h2 className="serif">Patients</h2></div><span className="section-total">{patients.length} profiles</span></div>
        {matchingRegistry.length === 0 && <div className="empty">{patients.length ? `No patient profiles match “${q}”.` : "Your private patient registry is empty. Add a profile to begin."}</div>}
        <div className="patient-registry">{matchingRegistry.map((patient) => {
          const caseCount = s.orders.filter((order) => order.patientId === patient.id).length;
          return <button type="button" className="patient-registry-card" key={patient.id} onClick={() => setSheet({ k: "patient", id: patient.id })}>
            <PatientAvatar patient={patient} />
            <span className="patient-registry-info"><b>{patient.displayName}</b><small>{[patient.age && `${patient.age} years`, patient.location, patient.patientCode].filter(Boolean).join(" · ")}</small><small>{caseCount} {caseCount === 1 ? "case" : "cases"} in your timeline</small></span>
            <span className="patient-registry-open">Open profile <span aria-hidden="true">→</span></span>
          </button>;
        })}</div>
        {legacyCases.length > 0 && <section className="legacy-patient-cases">
          <div className="section-heading"><div><span className="eyebrow">REVIEW BEFORE LINKING</span><h2 className="serif">Unlinked older cases</h2></div><span className="section-total">{legacyCases.length}</span></div>
          <p className="note">Older cases are not matched by name automatically. Confirm the patient’s identity before adding a case to a profile timeline.</p>
          {legacyCases.map((order) => <div className="legacy-patient-row" key={order.caseId}>
            <div><b>{order.patient}</b><small>{order.tests.join(", ")} · {STATUS[order.status]}</small><span className="code">{order.orderCode}</span></div>
            <select className="in" aria-label={`Choose a patient for ${order.patient}`} value={legacyLink[order.caseId] || ""} onChange={(event) => setLegacyLink((current) => ({ ...current, [order.caseId]: event.target.value }))}>
              <option value="">Select verified patient</option>
              {patients.map((patient) => <option value={patient.id} key={patient.id}>{patient.displayName} · {patient.patientCode}</option>)}
            </select>
            <button type="button" className="btn sm line" disabled={!legacyLink[order.caseId] || linkingCase === order.caseId} onClick={() => linkLegacyCase(order)}>{linkingCase === order.caseId ? "Linking…" : "Link case"}</button>
          </div>)}
        </section>}
      </>)}
      {sec === "requests" && (<>
        <div className="ph request-toolbar"><div className="seg">{[["all", "All"], ["active", "In progress"], ["ready", "Results back"]].map(([k, l]) => (<button key={k} aria-pressed={flt === k} onClick={() => setFlt(k)}>{l}</button>))}</div><button className="btn request-toolbar-action" onClick={() => setSheet({ k: "new" })}><span className="request-action-full">New request</span><span className="request-action-short">New</span></button></div>
        {reqs.length === 0 && <div className="empty">Nothing here yet.</div>}
        {reqs.map((o) => (
          <details key={o.id} id={workflowRecordDomId(createWorkflowReference("lab", o))} className="workflow-request-card workflow-request-accordion">
            <summary className="workflow-request-summary">
              <div className="workflow-request-person"><PatientAvatar patient={s.patients.find((item) => item.id === o.patientId) || { displayName: o.patient, avatarStyle: "initials" }} /><div><span className="eyebrow">LAB REQUEST</span><b>{o.patient}</b></div></div>
              <p className="workflow-request-tests">{o.tests.length ? o.tests.join(", ") : "Handwritten request attached"}</p>
              <div className="workflow-request-statuses"><span className={"st" + (o.status === "ready" ? " ok" : o.status === "cancelled" ? " cancelled" : "")}>{STATUS[o.status]}</span>{o.urgent && <span className="st warn">Urgent</span>}</div>
              <i className="patient-timeline-chevron" aria-hidden="true" />
            </summary>
            <div className="workflow-request-details">
              <div className="workflow-request-codes"><span><small>Request</small><b className="code">{o.orderCode}</b></span><span><small>Patient</small><b className="code">{o.patientCode}</b></span></div>
              {o.status !== "rejected" && o.status !== "cancelled" && <Journey n={stageOf(o, s)} />}
              {o.status === "cancelled" && <p className="doctor-cancellation-reason"><b>Cancellation reason:</b> {o.cancellationReason || "Reason unavailable."}</p>}
              {o.notes && <p className="workflow-request-notes">{o.notes}</p>}
              {o.results?.length > 0 && <DoctorLabResults results={o.results} />}
              <AttachmentList attachments={o.attachments} client={client} />
              <WorkflowTimeline events={o.timeline} onAddLab={o.patientId ? () => setSheet({ k: "new", patientId: o.patientId }) : undefined} onAddPrescription={o.patientId ? () => setSheet({ k: "rx", patientId: o.patientId, id: o.id }) : undefined} onMessage={(event) => chat(o.id, "lab", o.labOrganizationId, createWorkflowReference("lab", o, event))} />
              {["sent", "accepted", "verified"].includes(o.status) && <button type="button" className="btn sm line doctor-cancel-trigger" onClick={() => openCancelRequest("lab", o)}>Cancel lab request</button>}
              {s.rx.filter((prescription) => prescription.orderId === o.id).map((prescription) => <div className="patient-timeline-rx" key={prescription.id} id={workflowRecordDomId(createWorkflowReference("rx", prescription))}>
                <div className="patient-timeline-branch"><span className="eyebrow">LINKED PRESCRIPTION</span><b>{prescription.interim ? "Started while lab results were pending" : "Started from this care history"}</b><span className={"st" + (prescription.status === "dispensed" ? " ok" : "")}>{RX_STATUS[prescription.status]}</span></div>
                {prescription.status !== "rejected" && prescription.status !== "cancelled" && <Journey n={rxStageOf(prescription.status)} steps={RX_STEPS} />}
                {prescription.items.map((item, index) => <div key={`${prescription.id}-${index}`}><b>{item.drug}</b><span>{item.how}</span></div>)}
                {!prescription.items.length && <p className="note">Handwritten prescription attached for pharmacy review.</p>}
                {prescription.status === "cancelled" && <p className="doctor-cancellation-reason"><b>Cancellation reason:</b> {prescription.cancellationReason || "Reason unavailable."}</p>}
                <AttachmentList attachments={prescription.attachments} client={client} />
                <WorkflowTimeline events={prescription.timeline} onMessage={(event) => chat(prescription.id, "pharmacy", prescription.pharmacyOrganizationId, createWorkflowReference("rx", prescription, event))} />
              </div>)}
              <button type="button" className="btn sm line" onClick={() => setSheet({ k: "case", id: o.id })}>Open full request</button>
            </div>
          </details>
        ))}
      </>)}
      {sec === "rx" && (<>
        <div className="ph prescription-toolbar"><span className="section-toolbar-title">Prescription history</span><button className="btn prescription-toolbar-action" onClick={() => setSheet({ k: "rx" })}>New prescription</button></div>
        {s.rx.length === 0 && <div className="empty">Prescriptions you send appear here.</div>}
        {s.rx.map((r) => (
          <details key={r.id} id={workflowRecordDomId(createWorkflowReference("rx", r))} className="workflow-prescription-card workflow-prescription-accordion">
            <summary className="workflow-prescription-summary">
              <div className="workflow-prescription-person"><PatientAvatar patient={s.patients.find((item) => item.id === r.patientId) || { displayName: r.patient, avatarStyle: "initials" }} /><div><span className="eyebrow">PRESCRIPTION</span><b>{r.patient}</b></div></div>
              <span className="workflow-prescription-summary-items">{r.items.length ? `${r.items[0].drug}${r.items.length > 1 ? ` +${r.items.length - 1}` : ""}` : "Handwritten prescription"}</span>
              <span className={`st${r.status === "dispensed" ? " ok" : r.status === "substitute" ? " warn" : r.status === "cancelled" ? " cancelled" : ""}`}>{RX_STATUS[r.status]}</span>
              <i className="patient-timeline-chevron" aria-hidden="true" />
            </summary>
            <div className="workflow-prescription-details">
              <div className="workflow-prescription-main">
                {r.interim && <p className="note">Interim while laboratory tests run.</p>}
                {r.patientCode && !["dispensed", "cancelled", "rejected"].includes(r.status) && <div className="workflow-request-codes pharmacy-patient-code"><span><small>Give this code to the patient for pharmacy verification</small><b className="code">{r.patientCode}</b></span></div>}
                {r.status !== "rejected" && r.status !== "cancelled" && <Journey n={rxStageOf(r.status)} steps={RX_STEPS} />}
                {r.items.length
                  ? <div className="workflow-medicine-list">{r.items.map((i, k) => <div key={k}><span>{String(k + 1).padStart(2, "0")}</span><div><b>{i.drug}</b><small>{i.how}</small></div></div>)}</div>
                  : <p className="note">Handwritten prescription attached for pharmacy review.</p>}
                {r.note && <p className="workflow-prescription-note">{r.status === "substitute" ? "Pharmacy proposed:" : "Approved alternative:"} {r.note}</p>}
                {r.status === "cancelled" && <p className="doctor-cancellation-reason"><b>Cancellation reason:</b> {r.cancellationReason || "Reason unavailable."}</p>}
                <AttachmentList attachments={r.attachments} client={client} />
                <WorkflowTimeline events={r.timeline} onMessage={(event) => chat(r.id, "pharmacy", r.pharmacyOrganizationId, createWorkflowReference("rx", r, event))} />
              </div>
              <div className="workflow-prescription-side">
                {r.status === "substitute" && <button className="btn sm" disabled={approving.has(r.id)} onClick={() => approveSubstitute(r.id)}>{approving.has(r.id) ? "Approving…" : "Approve substitute"}</button>}
                {["sent", "accepted", "substitute"].includes(r.status) && <button type="button" className="btn sm line doctor-cancel-trigger" onClick={() => openCancelRequest("prescription", r)}>Cancel prescription</button>}
                <button className="btn sm line" onClick={() => chat(r.id, "pharmacy", r.pharmacyOrganizationId, createWorkflowReference("rx", r))}>Chat pharmacy</button>
              </div>
            </div>
          </details>
        ))}
      </>)}
      {sec === "msgs" && <Messages s={s} dispatch={dispatch} me="doctor" sel={sel} setSel={setSel} theme={theme} workflowContext={chatContext} setWorkflowContext={setChatContext} onOpenWorkflowEvent={openWorkflowEvent} />}
      {sheet?.k === "new" && <NewRequest s={s} user={user} dispatch={dispatch} onClose={() => setSheet(null)} onSent={() => { setSheet(null); setSec("requests"); }} actionError={actionError} initialPatientId={sheet.patientId} />}
      {sheet?.k === "patient-new" && <NewPatient s={s} dispatch={dispatch} onClose={() => setSheet(null)} onCreated={patientCreated} onExisting={(patient) => setSheet({ k: "patient", id: patient.id })} actionError={actionError} />}
      {sheet?.k === "patient" && patients.find((patient) => patient.id === sheet.id) && <PatientRecord patient={patients.find((patient) => patient.id === sheet.id)} orders={s.orders} prescriptions={s.rx} patientComments={s.patientComments || []} patientReports={s.patientReports || []} patientRecordsError={s.patientRecordsError} client={client} dispatch={dispatch} onClose={() => setSheet(null)} actionError={actionError} onNewLab={(patientId) => setSheet({ k: "new", patientId })} onNewPrescription={(patientId, orderId) => setSheet({ k: "rx", patientId, id: orderId })} />}
      {sheet?.k === "rx" && <NewRx s={s} orderId={sheet.id} patientId={sheet.patientId} dispatch={dispatch} onClose={() => setSheet(null)} onSent={() => { setSheet(null); setSec("rx"); }} actionError={actionError} />}
      {caseO && <CaseSheet o={caseO} s={s} onClose={() => setSheet(null)} chat={chat} onNewLab={() => setSheet({ k: "new", patientId: caseO.patientId })} onNewPrescription={() => setSheet({ k: "rx", patientId: caseO.patientId, id: caseO.id })} prescribe={() => setSheet({ k: "rx", id: caseO.id })} />}
      {cancelTarget && <CancelRequestSheet request={cancelTarget} busy={cancelBusy} error={cancelError} onClose={() => { if (!cancelBusy) setCancelTarget(null); }} onSubmit={submitCancellation} />}
    </>
  );
}
