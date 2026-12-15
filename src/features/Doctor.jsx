import { useEffect, useRef, useState } from "react";
import { ALNUM, now, rand, RX_STATUS, STATUS, STEPS, stageOf } from "../data/config.js";
import { Avatar, DashboardHero, Field, Icon, Journey, Messages, Metrics, sentence, Sheet, Tasks, ToggleRow } from "../components/ui.jsx";
import { AttachmentList, AttachmentPicker, CareTimeline } from "../components/Attachments.jsx";

function CaseRow({ o, s, open }) {
  const n = stageOf(o, s);
  return (<button className="cs" onClick={open}><div className="cs-head"><Avatar name={o.patient} /><div className="cs-info"><div className="nm">{o.patient}</div>{o.age && <span className="muted cs-age">{o.age} years old</span>}<span className="muted cs-tests">{o.tests.join(", ")}</span></div></div><div className="cs-status">{o.urgent && <span className="st warn">Urgent</span>}<span className={"st" + (n >= 3 ? " ok" : "")}>{STEPS[n]}</span></div><Journey n={n} /></button>);
}
function NewRequest({ s, user, dispatch, onClose, initialPatient = null, initialCaseId = null }) {
  const [f, setF] = useState({ name: "", age: "", patientCode: "", notes: "", tests: [], attachments: [], urgent: false });
  const [selectedPatient, setSelectedPatient] = useState(initialPatient);
  const [selectedCaseId, setSelectedCaseId] = useState(initialCaseId || "");
  const [patientQuery, setPatientQuery] = useState("");
  const [made, setMade] = useState(null);
  const [sending, setSending] = useState(false);
  const tog = (t) => setF((x) => ({ ...x, tests: x.tests.includes(t) ? x.tests.filter((y) => y !== t) : [...x.tests, t] }));
  const matchingPatients = patientQuery.trim()
    ? s.patients.filter((patient) => `${patient.displayName} ${patient.patientCode}`.toLowerCase().includes(patientQuery.trim().toLowerCase())).slice(0, 5)
    : [];
  const ageValid = !f.age || (Number(f.age) >= 0 && Number(f.age) <= 130);
  const choosePatient = (patient) => {
    setSelectedPatient(patient);
    setSelectedCaseId("");
    setF((current) => ({ ...current, name: patient.displayName, age: patient.age, patientCode: patient.patientCode }));
    setPatientQuery("");
  };
  const clearPatient = () => {
    setSelectedPatient(null);
    setSelectedCaseId("");
    setF((current) => ({ ...current, name: "", age: "", patientCode: "" }));
  };
  const send = async (e) => {
    e.preventDefault();
    if (sending) return;
    setSending(true);
    try {
      let patient = selectedPatient;
      if (!patient) {
        const registered = await dispatch({
          type: "patient+",
          patient: { displayName: f.name.trim(), age: f.age, patientCode: f.patientCode.trim() },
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
        caseId: selectedCaseId || null,
        patientCardCode: patient.patientCode,
        orderCode: "LB-" + rand("0123456789", 8),
        patientCode: "PT-" + rand(ALNUM, 8),
        doctor: user.id,
        patient: patient.displayName,
        age: patient.age,
        tests: f.tests,
        notes: f.notes,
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
  if (made) return (<Sheet title="Request sent" onClose={onClose}><p className="sub">Give {made.patient} the lab request and verification codes. Their RoseHeal card ID is for future visits with a doctor.</p><div className="request-codes"><span><small>Lab request</small><b className="code">{made.orderCode}</b></span><span><small>Patient verification</small><b className="code">{made.patientCode}</b></span><span><small>RoseHeal patient card</small><b className="code">{made.patientCardCode}</b></span></div><div className="acts"><button className="btn" onClick={onClose}>Done</button></div></Sheet>);
  return (
    <Sheet title="New lab request" onClose={onClose}>
      <div onKeyDown={(e) => { if (e.key === "Enter" && e.target.tagName === "INPUT" && e.target.name !== "patient-search") (send)(e); }}>
        <Field label="Find a patient by name or RoseHeal card ID"><input className="in" name="patient-search" autoComplete="off" value={patientQuery} onChange={(event) => setPatientQuery(event.target.value)} placeholder="Search your private patient registry" /></Field>
        {matchingPatients.length > 0 && <div className="patient-suggestions" role="listbox" aria-label="Matching patients">{matchingPatients.map((patient) => <button key={patient.id} type="button" role="option" aria-selected={selectedPatient?.id === patient.id} onClick={() => choosePatient(patient)}><span><b>{patient.displayName}</b><small>{patient.age ? `${patient.age} years · ` : ""}{patient.patientCode}</small></span><span>Select</span></button>)}</div>}
        {selectedPatient
          ? <>
            <div className="selected-patient"><span><b>{selectedPatient.displayName}</b><small>{selectedPatient.age ? `${selectedPatient.age} years · ` : ""}{selectedPatient.patientCode}</small></span>{!initialPatient && <button type="button" className="lnk" onClick={clearPatient}>Change patient</button>}</div>
            <Field label="Care encounter">
              <select className="in" value={selectedCaseId} disabled={Boolean(initialCaseId)} onChange={(event) => setSelectedCaseId(event.target.value)}>
                <option value="">Start a new laboratory encounter</option>
                {s.encounters.filter((encounter) => encounter.patientId === selectedPatient.id && !encounter.labRequestId).map((encounter) => <option key={encounter.id} value={encounter.id}>{new Date(encounter.date).toLocaleDateString()} · {encounter.title}</option>)}
              </select>
            </Field>
          </>
          : <div className="new-patient-fields">
            <p className="note">Select the patient’s existing profile, or create a private profile for this doctor. Enter their card ID to connect a returning patient while keeping every doctor’s records separate.</p>
            <div className="new-patient-fields-row">
              <Field label="Patient name"><input className="in" autoComplete="off" value={f.name} onChange={(event) => setF({ ...f, name: event.target.value })} /></Field>
              <Field label="Age (optional)"><input className="in" type="number" inputMode="numeric" min="0" max="130" value={f.age} onChange={(event) => setF({ ...f, age: event.target.value })} /></Field>
            </div>
            <Field label="Existing RoseHeal card ID (optional)"><input className="in" autoComplete="off" value={f.patientCode} onChange={(event) => setF({ ...f, patientCode: event.target.value.toUpperCase() })} placeholder="RH-0000000000000000" /></Field>
          </div>}
        <span className="lbl">Tests offered by the lab</span><div className="chips">{s.catalogue.map(({ test }) => (<button type="button" key={test} className="chip" aria-pressed={f.tests.includes(test)} onClick={() => tog(test)}>{test}</button>))}</div>
        {!s.catalogue.length && <p className="note">The lab has not published its test catalogue yet.</p>}
        <Field label="Clinical notes"><textarea className="in" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} placeholder="Symptoms, history" /></Field>
        <AttachmentPicker attachments={f.attachments} onChange={(attachments) => setF((current) => ({ ...current, attachments }))} />
        <ToggleRow className="urgent-toggle" label="Mark urgent" checked={f.urgent} onChange={(value) => setF({ ...f, urgent: value })} />
        {!ageValid && <p className="attachment-error" role="alert">Age must be between 0 and 130.</p>}
        <div className="acts"><button onClick={send} className="btn" disabled={(!selectedPatient && !f.name.trim()) || !ageValid || !f.tests.length || sending}>{sending ? "Sending…" : "Send to labs"}</button></div>
      </div>
    </Sheet>
  );
}

function NewPatient({ dispatch, onClose, onCreated }) {
  const [name, setName] = useState("");
  const [age, setAge] = useState("");
  const [patientCode, setPatientCode] = useState("");
  const [saving, setSaving] = useState(false);
  const save = async (event) => {
    event.preventDefault();
    if (saving || !name.trim() || (age && (Number(age) < 0 || Number(age) > 130))) return;
    setSaving(true);
    try {
      const patient = await dispatch({ type: "patient+", patient: { displayName: name.trim(), age, patientCode: patientCode.trim() } });
      if (patient && patient !== true) onCreated(patient);
    } finally {
      setSaving(false);
    }
  };
  return <Sheet title="Add patient to your registry" onClose={onClose}>
    <p className="note">This creates a profile and timeline private to your doctor account. If the patient already has a RoseHeal card, enter its ID to connect their identity without sharing another doctor’s records.</p>
    <form className="patient-profile-form" onSubmit={save}>
      <Field label="Patient name"><input className="in" value={name} onChange={(event) => setName(event.target.value)} required maxLength={160} /></Field>
      <Field label="Age (optional)"><input className="in" type="number" min="0" max="130" value={age} onChange={(event) => setAge(event.target.value)} /></Field>
      <Field label="Existing RoseHeal card ID (optional)"><input className="in" value={patientCode} onChange={(event) => setPatientCode(event.target.value.toUpperCase())} placeholder="RH-0000000000000000" /></Field>
      <button className="btn" disabled={saving || !name.trim() || (age && (Number(age) < 0 || Number(age) > 130))}>{saving ? "Saving profile…" : "Save patient profile"}</button>
    </form>
  </Sheet>;
}

function NewEncounter({ patient, dispatch, onClose, onCreated }) {
  const [title, setTitle] = useState("");
  const [type, setType] = useState("consultation");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const save = async (event) => {
    event.preventDefault();
    if (saving || !title.trim()) return;
    setSaving(true);
    try {
      const encounterId = await dispatch({
        type: "encounter+",
        encounter: { patientId: patient.id, title: title.trim(), type, notes: notes.trim() },
      });
      if (encounterId) onCreated(encounterId);
    } finally {
      setSaving(false);
    }
  };
  return <Sheet title={`New encounter · ${patient.displayName}`} onClose={onClose}>
    <p className="note">The patient does not need a RoseHeal account; you manage this private profile and encounter. Lab requests, results, prescriptions, notes, and progress evidence can be linked as care proceeds.</p>
    <form className="patient-profile-form" onSubmit={save}>
      <Field label="Encounter title"><input className="in" value={title} onChange={(event) => setTitle(event.target.value)} required maxLength={160} placeholder="e.g. Initial consultation" /></Field>
      <Field label="Encounter type"><select className="in" value={type} onChange={(event) => setType(event.target.value)}><option value="consultation">Consultation</option><option value="follow_up">Follow-up</option><option value="treatment">Treatment</option><option value="procedure">Procedure</option><option value="other">Other</option></select></Field>
      <Field label="Clinical notes"><textarea className="in" value={notes} onChange={(event) => setNotes(event.target.value)} maxLength={10000} placeholder="Document the encounter." /></Field>
      <button className="btn" disabled={saving || !title.trim()}>{saving ? "Opening encounter…" : "Open encounter"}</button>
    </form>
  </Sheet>;
}

const HISTORY_CATEGORIES = [
  ["conditions", "Conditions"],
  ["allergies", "Allergies"],
  ["current_medications", "Current medicines"],
  ["medical_surgical_history", "Medical and surgical history"],
];
const HISTORY_SOURCES = [
  ["doctor_assessed", "Clinician assessed"],
  ["patient_reported", "Patient reported"],
  ["external_record", "External record"],
];

function PatientRecord({ patient, encounters, prescriptions, patientHistory, dispatch, onClose, onNewEncounter, onNewLabRequest, onNewPrescription, focusEntryId = null }) {
  const [name, setName] = useState(patient.displayName);
  const [age, setAge] = useState(patient.age);
  const [saving, setSaving] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyBusy, setHistoryBusy] = useState(false);
  const [historyDraft, setHistoryDraft] = useState({
    category: "conditions",
    entry: "",
    sourceType: "patient_reported",
    sourceDetails: "",
    recordedOn: new Date().toISOString().slice(0, 10),
    supersedesId: "",
  });
  const history = patientHistory.filter((entry) => entry.patientId === patient.id);
  const supersededIds = new Set(history.map((entry) => entry.supersedesId).filter(Boolean));
  const currentHistory = history.filter((entry) => !supersededIds.has(entry.id));
  const orderedEncounters = [...encounters]
    .filter((encounter) => encounter.patientId === patient.id)
    .sort((left, right) => Date.parse(right.date) - Date.parse(left.date));
  const encountersByYear = new Map();
  for (const encounter of orderedEncounters) {
    const year = String(new Date(encounter.date).getFullYear());
    encountersByYear.set(year, [...(encountersByYear.get(year) || []), encounter]);
  }
  const save = async (event) => {
    event.preventDefault();
    if (saving || !name.trim() || (age && (Number(age) < 0 || Number(age) > 130))) return;
    setSaving(true);
    try {
      if (await dispatch({ type: "patient~", patient: { id: patient.id, displayName: name.trim(), age } })) onClose();
    } finally {
      setSaving(false);
    }
  };
  const saveHistory = async (event) => {
    event.preventDefault();
    if (historyBusy || !historyDraft.entry.trim()) return;
    setHistoryBusy(true);
    try {
      if (await dispatch({
        type: "patient-history+",
        entry: { ...historyDraft, patientId: patient.id, supersedesId: historyDraft.supersedesId || null },
      })) {
        setHistoryDraft({
          category: "conditions",
          entry: "",
          sourceType: "patient_reported",
          sourceDetails: "",
          recordedOn: new Date().toISOString().slice(0, 10),
          supersedesId: "",
        });
        setHistoryOpen(false);
      }
    } finally {
      setHistoryBusy(false);
    }
  };
  const beginCorrection = (entry) => {
    setHistoryDraft({
      category: entry.category,
      entry: entry.entry,
      sourceType: entry.sourceType,
      sourceDetails: entry.sourceDetails,
      recordedOn: new Date().toISOString().slice(0, 10),
      supersedesId: entry.id,
    });
    setHistoryOpen(true);
  };
  return <Sheet title={patient.displayName} onClose={onClose}>
    <div className="patient-card-id"><span>RoseHeal patient ID</span><b className="code">{patient.patientCode}</b><small>For identification at a future visit. The patient does not sign in to RoseHeal, and another doctor cannot see your clinical records.</small></div>
    <form className="patient-profile-form compact" onSubmit={save}>
      <Field label="Patient name"><input className="in" value={name} onChange={(event) => setName(event.target.value)} required maxLength={160} /></Field>
      <Field label="Age (optional)"><input className="in" type="number" min="0" max="130" value={age} onChange={(event) => setAge(event.target.value)} /></Field>
      <button className="btn line" disabled={saving || !name.trim() || (age && (Number(age) < 0 || Number(age) > 130))}>{saving ? "Saving…" : "Save profile"}</button>
    </form>
    <section className="patient-history-summary">
      <div className="patient-timeline-heading"><span className="eyebrow">PRIVATE TO YOUR ACCOUNT</span><h3 className="serif">Clinical history</h3></div>
      {HISTORY_CATEGORIES.map(([category, label]) => {
        const entries = currentHistory.filter((entry) => entry.category === category).sort((a, b) => b.recordedOn.localeCompare(a.recordedOn));
        return <article className="patient-history-category" key={category}>
          <div className="patient-history-category-heading"><b>{label}</b>{!entries.length && <span className="muted">No entries recorded</span>}</div>
          {entries.map((entry) => <div className="patient-history-entry" key={entry.id}>
            <p>{entry.entry}</p>
            <small>{entry.recordedOn} · {HISTORY_SOURCES.find(([source]) => source === entry.sourceType)?.[1] || "Source not specified"}{entry.sourceDetails ? ` · ${entry.sourceDetails}` : ""}</small>
            <button type="button" className="lnk" onClick={() => beginCorrection(entry)}>Add correction</button>
          </div>)}
        </article>;
      })}
      <button type="button" className="btn line sm" onClick={() => setHistoryOpen((open) => !open)}>{historyOpen ? "Cancel history entry" : "Add medical history"}</button>
      {historyOpen && <form className="patient-history-form" onSubmit={saveHistory}>
        <Field label="History section"><select className="in" value={historyDraft.category} onChange={(event) => setHistoryDraft({ ...historyDraft, category: event.target.value })}>{HISTORY_CATEGORIES.map(([category, label]) => <option key={category} value={category}>{label}</option>)}</select></Field>
        <Field label={historyDraft.supersedesId ? "Corrected history" : "History entry"}><textarea className="in" value={historyDraft.entry} maxLength={4000} required onChange={(event) => setHistoryDraft({ ...historyDraft, entry: event.target.value })} /></Field>
        <Field label="Information source"><select className="in" value={historyDraft.sourceType} onChange={(event) => setHistoryDraft({ ...historyDraft, sourceType: event.target.value })}>{HISTORY_SOURCES.map(([source, label]) => <option key={source} value={source}>{label}</option>)}</select></Field>
        <Field label="Source details (optional)"><input className="in" value={historyDraft.sourceDetails} maxLength={500} onChange={(event) => setHistoryDraft({ ...historyDraft, sourceDetails: event.target.value })} placeholder="e.g. patient interview or referral summary" /></Field>
        <Field label="Date recorded"><input className="in" type="date" value={historyDraft.recordedOn} max={new Date().toISOString().slice(0, 10)} required onChange={(event) => setHistoryDraft({ ...historyDraft, recordedOn: event.target.value })} /></Field>
        <button className="btn" disabled={historyBusy || !historyDraft.entry.trim()}>{historyBusy ? "Saving history…" : historyDraft.supersedesId ? "Save correction" : "Save history entry"}</button>
      </form>}
    </section>
    <div className="patient-timeline-heading"><span className="eyebrow">PATIENT PROFILE · ENCOUNTERS BY YEAR</span><h3 className="serif">Care history</h3></div>
    <div className="acts"><button className="btn" type="button" onClick={onNewEncounter}>Start new encounter</button><button className="btn line" type="button" onClick={onNewLabRequest}>New lab request</button></div>
    {!orderedEncounters.length && <div className="empty">No encounters are linked to this profile yet.</div>}
    {[...encountersByYear.entries()].map(([year, yearEncounters]) => <section className="patient-encounter-year" key={year}>
      <h4>{year}</h4>
      {yearEncounters.map((encounter) => {
        const relatedPrescriptions = prescriptions.filter((prescription) => prescription.caseId === encounter.id);
        const status = encounter.labStatus ? STATUS[encounter.labStatus] : "Clinical encounter";
        return <article className="patient-timeline-item" key={encounter.id}>
          <div className="patient-timeline-date"><b>{new Date(encounter.date).toLocaleDateString()}</b><span className={`st${encounter.labStatus === "ready" ? " ok" : ""}`}>{status}</span></div>
          <b>{encounter.title}</b><span className="muted">{encounter.type.replaceAll("_", " ")}</span>
          {encounter.notes && <p>{encounter.notes}</p>}
          {encounter.lab && <div className="patient-timeline-result"><span>Laboratory tests</span><b>{encounter.lab.tests.join(", ")}</b></div>}
          {encounter.lab?.results?.map((result) => <div className="patient-timeline-result" key={result.t}><span>{result.t}</span><b>{result.v}</b></div>)}
          <AttachmentList attachments={encounter.attachments} />
          <CareTimeline entries={encounter.timeline} caseId={encounter.id} dispatch={dispatch} focusEntryId={focusEntryId} />
          {relatedPrescriptions.map((prescription) => <div className="patient-timeline-rx" key={prescription.id}>
            <span className="eyebrow">PRESCRIPTION · {RX_STATUS[prescription.status]}</span>
            {prescription.items.map((item, index) => <div key={`${prescription.id}-${index}`}><b>{item.drug}</b><span>{item.how}</span></div>)}
            {prescription.note && <p>{prescription.status === "substitute" ? "Pharmacy proposed:" : "Approved alternative:"} {prescription.note}</p>}
            <AttachmentList attachments={prescription.attachments} />
            <CareTimeline entries={prescription.timeline} caseId={encounter.id} prescriptionId={prescription.id} dispatch={dispatch} title="Prescription timeline" focusEntryId={focusEntryId} />
          </div>)}
          <div className="acts"><button className="btn sm line" type="button" onClick={() => onNewPrescription(encounter.id)}>Prescribe</button></div>
        </article>;
      })}
    </section>)}
  </Sheet>;
}
function NewRx({ s, caseId, dispatch, onClose, onSent }) {
  const [selectedCaseId, setSelectedCaseId] = useState(caseId || s.encounters[0]?.id || ""); const [items, setItems] = useState([{ drug: "", how: "" }]); const [attachments, setAttachments] = useState([]); const [sending, setSending] = useState(false);
  const o = s.encounters.find((encounter) => encounter.id === selectedCaseId); const set = (i, k, v) => setItems((a) => a.map((x, j) => (j === i ? { ...x, [k]: v } : x)));
  const go = async (e) => {
    e.preventDefault();
    if (sending || !o || !items.every((item) => item.drug.trim() && item.how.trim())) return;
    setSending(true);
    try {
      if (await dispatch({ type: "rx+", rx: { id: rand(ALNUM, 6), caseId: o.id, orderId: o.labRequestId, patient: o.patient, items, attachments, interim: Boolean(o.labStatus && o.labStatus !== "ready"), status: "sent", note: "", chat: [] } })) onSent();
    } finally {
      setSending(false);
    }
  };
  return (
    <Sheet title="New prescription" onClose={onClose}>
      <div onKeyDown={(e) => { if (e.key === "Enter" && e.target.tagName === "INPUT") (go)(e); }}>
        <Field label="Patient encounter"><select className="in" value={selectedCaseId} onChange={(e) => setSelectedCaseId(e.target.value)} disabled={!!caseId}>{s.encounters.map((x) => (<option key={x.id} value={x.id}>{x.patient} · {x.title} · {new Date(x.date).toLocaleDateString()}</option>))}</select></Field>
        {o?.labStatus && o.labStatus !== "ready" && <p className="note">Tests still running. Sent as interim treatment.</p>}
        {items.map((it, i) => (<div key={i} style={{ display: "grid", gap: 8, marginTop: 14 }}><input className="in" placeholder="Drug and strength" aria-label="Drug" value={it.drug} onChange={(e) => set(i, "drug", e.target.value)} /><input className="in" placeholder="How to take it" aria-label="Instructions" value={it.how} onChange={(e) => set(i, "how", e.target.value)} /></div>))}
        <AttachmentPicker attachments={attachments} onChange={setAttachments} />
        <div className="acts"><button type="button" className="btn sm line" onClick={() => setItems([...items, { drug: "", how: "" }])}>Add drug</button><button onClick={go} className="btn" disabled={!o || !items.every((i) => i.drug.trim() && i.how.trim()) || sending}>{sending ? "Sending…" : "Send to pharmacy"}</button></div>
      </div>
    </Sheet>
  );
}
function CaseSheet({ o, s, dispatch, onClose, prescribe, chat, focusEntryId = null }) {
  const rx = s.rx.filter((r) => r.orderId === o.id);
  return (
    <Sheet title={o.patient} onClose={onClose}>
      <p className="sub">{o.age && o.age + " years · "}requested {o.at}</p>
      <div className="acts"><span className="code">{o.orderCode}</span><span className="code">{o.patientCode}</span></div>
      <Journey n={stageOf(o, s)} />
      <h2 className="serif sp" style={{ fontSize: 22, margin: "28px 0 0" }}>Tests</h2>
      {o.results ? <div className="res">{o.results.map((r) => (<><span key={r.t}>{r.t}</span><b key={r.t + "v"}>{r.v}</b></>))}</div> : <p className="muted">{o.tests.join(", ")}. {STATUS[o.status]}.</p>}
      {o.notes && <p className="muted">Notes: {o.notes}</p>}
      <AttachmentList attachments={o.attachments} />
      <CareTimeline entries={o.timeline} caseId={o.caseId} dispatch={dispatch} focusEntryId={focusEntryId} />
      {rx.length > 0 && <><h2 className="serif sp" style={{ fontSize: 22, margin: "28px 0 0" }}>Prescribed</h2>{rx.map((r) => (<div key={r.id} className="lr"><div>{r.items.map((i, k) => (<div key={k}><b>{i.drug}</b><div className="muted">{i.how}</div></div>))}<AttachmentList attachments={r.attachments} /><CareTimeline entries={r.timeline} caseId={o.caseId} prescriptionId={r.id} dispatch={dispatch} title="Prescription timeline" focusEntryId={focusEntryId} /></div><span className="st">{RX_STATUS[r.status]}</span></div>))}</>}
      <div className="acts"><button className="btn" onClick={prescribe}>{o.status === "ready" ? "Prescribe" : "Give treatment now"}</button>{rx.length > 0 && <button className="btn line" onClick={() => chat(rx[0].id)}>Open chat</button>}</div>
    </Sheet>
  );
}
export default function Doctor({ sec, s, dispatch, user, setSec, setBadges }) {
  const [sheet, setSheet] = useState(null); const [sel, setSel] = useState(() => s.conversations?.[0]?.id ?? s.rx[0]?.id ?? null); const [q, setQ] = useState(""); const [flt, setFlt] = useState("all");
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
  const chat = (id) => { setSheet(null); setSel(id); setSec("msgs"); };
  const openTimeline = (entryId) => {
    const entry = s.careTimeline.find((timelineEntry) => timelineEntry.id === entryId);
    if (!entry) return;
    const encounter = s.encounters.find((item) => item.id === entry.caseId);
    if (encounter?.patientId) {
      setSec("patients");
      setSheet({ k: "patient", id: encounter.patientId, focusEntryId: entryId });
      return;
    }
    const order = s.orders.find((item) => item.caseId === entry.caseId);
    if (order) {
      setSec("requests");
      setSheet({ k: "case", id: order.id, focusEntryId: entryId });
    }
  };
  const patients = s.patients || [];
  const legacyCases = s.orders.filter((order) => !order.patientId);
  const matchingRegistry = patients.filter((patient) => `${patient.displayName} ${patient.patientCode}`.toLowerCase().includes(q.trim().toLowerCase()));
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
    ...s.orders.filter((o) => o.status === "ready" && !s.rx.some((r) => r.orderId === o.id)).map((o) => ({ k: "o" + o.id, t: `Review results for ${o.patient}`, d: o.tests.join(", "), a: "Review", f: () => setSheet({ k: "case", id: o.id }) })),
    ...s.rx.filter((r) => r.status === "substitute").map((r) => ({ k: "r" + r.id, t: `Pharmacy proposed a substitute for ${r.patient}`, d: r.note, a: "Reply", f: () => chat(r.id) })),
  ];
  useEffect(() => setBadges({ home: tasks.length, msgs: s.rx.filter((r) => r.status === "substitute").length }), [tasks.length, s.rx]);
  const cases = s.orders.filter((o) => o.patient.toLowerCase().includes(q.toLowerCase()));
  const reqs = s.orders.filter((o) => flt === "all" || (flt === "ready" ? o.status === "ready" : o.status !== "ready"));
  const caseO = sheet?.k === "case" && s.orders.find((o) => o.id === sheet.id);
  return (
    <>
      {sec === "home" && (<>
        <DashboardHero icon="steth">{sentence(tasks.length, "thing needs you.", "things need you.", "You’re all caught up.")}</DashboardHero>
        <Tasks list={tasks} />
        <Metrics items={[
          { value: s.orders.filter((o) => o.status !== "ready").length, label: "Tests in progress", detail: "Across active cases", icon: "flask" },
          { value: s.orders.filter((o) => o.status === "ready").length, label: "Results back", detail: "Ready for review", icon: "doc" },
          { value: s.rx.filter((r) => r.status !== "dispensed").length, label: "With pharmacy", detail: "Prescriptions in care", icon: "pill" },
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
          const encounterCount = s.encounters.filter((encounter) => encounter.patientId === patient.id).length;
          return <button type="button" className="patient-registry-card" key={patient.id} onClick={() => setSheet({ k: "patient", id: patient.id })}>
            <Avatar name={patient.displayName} />
            <span className="patient-registry-info"><b>{patient.displayName}</b><small>{patient.age ? `${patient.age} years · ` : ""}{patient.patientCode}</small><small>{encounterCount} {encounterCount === 1 ? "encounter" : "encounters"} in your timeline</small></span>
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
        <div className="ph"><div className="seg">{[["all", "All"], ["active", "In progress"], ["ready", "Results back"]].map(([k, l]) => (<button key={k} aria-pressed={flt === k} onClick={() => setFlt(k)}>{l}</button>))}</div><button className="btn" onClick={() => setSheet({ k: "new" })}>New request</button></div>
        {reqs.length === 0 && <div className="empty">Nothing here yet.</div>}
        {reqs.map((o) => (<div key={o.id} className="lr"><div><b>{o.patient}</b>{o.urgent && <span className="st warn">Urgent</span>}<div className="muted">{o.tests.join(", ")}</div><div className="acts" style={{ margin: "8px 0 0" }}><span className="code">{o.orderCode}</span><span className="code">{o.patientCode}</span></div></div><div style={{ textAlign: "right" }}><div className={"st" + (o.status === "ready" ? " ok" : "")}>{STATUS[o.status]}</div><button className="btn sm line" style={{ marginTop: 8 }} onClick={() => setSheet({ k: "case", id: o.id })}>Open</button></div></div>))}
      </>)}
      {sec === "rx" && (<>
        <div className="ph"><span /><button className="btn" onClick={() => setSheet({ k: "rx" })}>New prescription</button></div>
        {s.rx.length === 0 && <div className="empty">Prescriptions you send appear here.</div>}
        {s.rx.map((r) => (<div key={r.id} className="lr"><div><b>{r.patient}</b>{r.interim && <span className="muted"> · while tests run</span>}{r.items.map((i, k) => (<div key={k} className="muted">{i.drug}: {i.how}</div>))}{r.note && <p className="note">{r.status === "substitute" ? "Pharmacy proposed:" : "Approved pharmacy alternative:"} {r.note}</p>}<AttachmentList attachments={r.attachments} /></div><div style={{ textAlign: "right" }}><div className={"st" + (r.status === "dispensed" ? " ok" : r.status === "substitute" ? " warn" : "")}>{RX_STATUS[r.status]}</div>{r.status === "substitute" && <button className="btn sm" style={{ marginTop: 8 }} disabled={approving.has(r.id)} onClick={() => approveSubstitute(r.id)}>{approving.has(r.id) ? "Approving…" : "Approve substitute"}</button>}<button className="btn sm line" style={{ marginTop: 8 }} onClick={() => chat(r.id)}>Chat</button></div></div>))}
      </>)}
      {sec === "msgs" && <Messages s={s} dispatch={dispatch} me="doctor" sel={sel} setSel={setSel} onOpenTimeline={openTimeline} />}
      {sheet?.k === "new" && !sheet.patientId && <NewRequest s={s} user={user} dispatch={dispatch} onClose={() => setSheet(null)} />}
      {sheet?.k === "patient-new" && <NewPatient dispatch={dispatch} onClose={() => setSheet(null)} onCreated={patientCreated} />}
      {sheet?.k === "encounter" && patients.find((patient) => patient.id === sheet.patientId) && <NewEncounter patient={patients.find((patient) => patient.id === sheet.patientId)} dispatch={dispatch} onClose={() => setSheet(null)} onCreated={() => setSheet({ k: "patient", id: sheet.patientId })} />}
      {sheet?.k === "patient" && patients.find((patient) => patient.id === sheet.id) && <PatientRecord key={sheet.id} patient={patients.find((patient) => patient.id === sheet.id)} encounters={s.encounters} prescriptions={s.rx} patientHistory={s.patientHistory} dispatch={dispatch} onClose={() => setSheet(null)} focusEntryId={sheet.focusEntryId} onNewEncounter={() => setSheet({ k: "encounter", patientId: sheet.id })} onNewLabRequest={() => setSheet({ k: "new", patientId: sheet.id })} onNewPrescription={(caseId) => setSheet({ k: "rx", caseId })} />}
      {sheet?.k === "new" && sheet.patientId && <NewRequest s={s} user={user} initialPatient={patients.find((patient) => patient.id === sheet.patientId)} dispatch={dispatch} onClose={() => setSheet(null)} />}
      {sheet?.k === "rx" && <NewRx s={s} caseId={sheet.caseId} dispatch={dispatch} onClose={() => setSheet(null)} onSent={() => { setSheet(null); setSec("rx"); }} />}
      {caseO && <CaseSheet o={caseO} s={s} dispatch={dispatch} onClose={() => setSheet(null)} chat={chat} focusEntryId={sheet.focusEntryId} prescribe={() => setSheet({ k: "rx", caseId: caseO.caseId })} />}
    </>
  );
}
