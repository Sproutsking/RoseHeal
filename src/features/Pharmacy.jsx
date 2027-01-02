import { useEffect, useRef, useState } from "react";
import { RX_STATUS, RX_STEPS, rxStageOf } from "../data/config.js";
import { Avatar, DashboardHero, Field, Icon, Journey, Messages, Metrics, MiniBarChart, sentence, Sheet, Tasks, WorkflowTimeline } from "../components/ui.jsx";
import { AttachmentList } from "../components/Attachments.jsx";
import { CatalogueImportPreview } from "../components/CatalogueImportPreview.jsx";
import { parseMedicineCsv, prepareMedicineImport } from "../lib/catalogueCsv.js";
import { createWorkflowReference, focusWorkflowRecord, workflowRecordDomId } from "../data/workflowMessages.js";
import { countUnseenWorkflowRecords, markWorkflowRecordsSeen } from "../lib/workflowBadges.js";

export default function Pharmacy({ sec, s, dispatch, client, theme, setSec, setBadges, authUserId }) {
  const [sub, setSub] = useState({}); const [spend, setSpend] = useState({}); const [declineReason, setDeclineReason] = useState({}); const [declineRequest, setDeclineRequest] = useState(null); const [declineError, setDeclineError] = useState(""); const [sel, setSel] = useState(null); const [chatContext, setChatContext] = useState(null); const [workflowFocus, setWorkflowFocus] = useState(null); const [nd, setNd] = useState(""); const [strengthDraft, setStrengthDraft] = useState(""); const [priceDraft, setPriceDraft] = useState(""); const [catalogueQuery, setCatalogueQuery] = useState(""); const [importBusy, setImportBusy] = useState(false); const [importMessage, setImportMessage] = useState(""); const [spendError, setSpendError] = useState("");
  const [patientCodes, setPatientCodes] = useState({});
  const [patientVerifyErrors, setPatientVerifyErrors] = useState({});
  const [verifiedLocally, setVerifiedLocally] = useState(new Set());
  const [importPreview, setImportPreview] = useState(null);
  const [busyActions, setBusyActions] = useState(new Set()); const busyRef = useRef(new Set());
  const [incomingTab, setIncomingTab] = useState("new");
  const [, setBadgeVersion] = useState(0);
  const runAction = async (key, action) => {
    if (busyRef.current.has(key)) return false;
    busyRef.current.add(key);
    setBusyActions(new Set(busyRef.current));
    try {
      return await dispatch(action);
    } finally {
      busyRef.current.delete(key);
      setBusyActions(new Set(busyRef.current));
    }
  };
  const waiting = s.rx.filter((r) => r.status === "sent");
  const openDoctorChat = (prescription, event = prescription.timeline?.at(-1)) => {
    const conversation = s.conversations?.find((item) => item.partnerRole === "doctor");
    setChatContext(createWorkflowReference("rx", prescription, event));
    setSel(conversation?.id || prescription.id);
    setSec("msgs");
  };
  const openWorkflowEvent = (reference) => {
    const status = reference.status;
    setSel(null);
    setChatContext(null);
    setWorkflowFocus(reference);
    if (status === "dispensed") {
      setSec("done");
    } else {
      const tabByStatus = { sent: "new", accepted: "accepted", processing: "processing", substitute: "review", rejected: "declined", cancelled: "cancelled" };
      setIncomingTab(tabByStatus[status] || "new");
      setSec("incoming");
    }
  };
  useEffect(() => {
    if (!workflowFocus) return;
    const targetSection = workflowFocus.status === "dispensed" ? "done" : "incoming";
    if (sec !== targetSection) return;
    if (focusWorkflowRecord(workflowFocus)) setWorkflowFocus(null);
  }, [workflowFocus, sec, incomingTab, s.rx]);
  const pharmacyActionQueue = s.rx.filter((request) => ["sent", "accepted", "processing"].includes(request.status));
  useEffect(() => setBadges({ incoming: pharmacyActionQueue.length }), [pharmacyActionQueue.length]);
  const tabStatuses = { new: ["sent"], accepted: ["accepted"], processing: ["processing"], review: ["substitute"], declined: ["rejected"], cancelled: ["cancelled"] };
  const passiveStatuses = ["substitute", "rejected", "cancelled"];
  const tabCount = (tab) => passiveStatuses.some((status) => tabStatuses[tab.key].includes(status))
    ? countUnseenWorkflowRecords(s.rx, authUserId, tabStatuses[tab.key])
    : s.rx.filter((request) => tabStatuses[tab.key].includes(request.status)).length;
  useEffect(() => {
    if (sec !== "incoming") return;
    const statuses = tabStatuses[incomingTab];
    if (passiveStatuses.some((status) => statuses.includes(status))
      && markWorkflowRecordsSeen(s.rx, authUserId, statuses)) {
      setBadgeVersion((version) => version + 1);
    }
  }, [authUserId, incomingTab, s.rx, sec]);
  /*
   * Intentionally inactive: this catalogue tracks availability, not quantity.
   * Keep the former quantity-based metric available for a future approved workflow.
   * const low = s.stock.filter((x) => x.qty < 10);
   */
  const availableMedicines = s.stock.filter((item) => item.active).length;
  const propose = async (r) => { const t = (sub[r.id] || "").trim(); if (await runAction(`prescription:${r.id}`, { type: "rx~", id: r.id, patch: { status: "substitute", note: t } })) setSub((current) => ({ ...current, [r.id]: "" })); };
  const updatePrescription = (r, status) => {
    const amount = Number(spend[r.id]);
    if (status === "dispensed" && (!Number.isInteger(amount) || amount <= 0)) {
      setSpendError("Enter the patient spend amount in whole naira.");
      return;
    }
    setSpendError("");
    return runAction(`prescription:${r.id}`, { type: "rx~", id: r.id, patch: { status, note: r.note || "", amount } });
  };
  const verifyPatient = async (request) => {
    const patientCode = (patientCodes[request.id] || "").trim().toUpperCase();
    if (!patientCode) {
      setPatientVerifyErrors((current) => ({ ...current, [request.id]: "Enter the patient code provided by the doctor." }));
      return;
    }
    setPatientVerifyErrors((current) => ({ ...current, [request.id]: "" }));
    try {
      if (await runAction(`verify:${request.id}`, { type: "rx:verify", id: request.id, patientCode })) {
        setVerifiedLocally((current) => new Set(current).add(request.id));
      }
    } catch (error) {
      setPatientVerifyErrors((current) => ({ ...current, [request.id]: error.message || "Patient verification failed." }));
    }
  };
  const confirmMedicineImport = async () => {
    if (!importPreview) return;
    setImportBusy(true);
    setImportMessage("");
    try {
      const saved = await runAction("stock:import", { type: "stock:import", items: importPreview });
      if (!saved) {
        setImportMessage("Import failed. No catalogue rows were saved; review the reported error and try again.");
        return;
      }
      const added = importPreview.filter((item) => item.disposition === "add").length;
      const updated = importPreview.length - added;
      setImportMessage(`Imported ${importPreview.length} medicines: ${added} added and ${updated} updated. Existing availability and quantities were preserved.`);
      setImportPreview(null);
    } catch (error) {
      setImportMessage(error.message || "Import failed. No catalogue rows were saved.");
    } finally {
      setImportBusy(false);
    }
  };
  const closeDecline = () => {
    if (declineRequest) {
      setDeclineReason((current) => {
        const next = { ...current };
        delete next[declineRequest.id];
        return next;
      });
    }
    setDeclineRequest(null);
    setDeclineError("");
  };
  const submitDecline = async (event) => {
    event.preventDefault();
    const request = declineRequest;
    const reason = request && declineReason[request.id]?.trim();
    if (!request || !reason || busyActions.has(`prescription:${request.id}`)) return;
    setDeclineError("");
    try {
      const saved = await runAction(`prescription:${request.id}`, {
        type: "rx~",
        id: request.id,
        patch: { status: "rejected", note: reason },
      });
      if (saved) closeDecline();
      else setDeclineError("The decline was not saved. Please try again.");
    } catch (error) {
      setDeclineError(error.message || "The decline could not be saved.");
    }
  };
  return (
    <>
      {sec === "home" && (<>
        <DashboardHero icon="pill">{sentence(waiting.length, "prescription is waiting.", "prescriptions are waiting.", "Nothing is waiting.")}</DashboardHero>
        <Tasks list={waiting.map((r) => ({ k: r.id, kind: "rx", t: r.patient, d: r.items.length ? r.items.map((i) => i.drug).join(", ") : "Handwritten prescription attached", a: "Open", f: () => { setIncomingTab(r.status === "substitute" ? "review" : "new"); setSec("incoming"); } }))} />
        <Metrics items={[
          { value: s.rx.filter((r) => r.status === "accepted").length, label: "Ready to prepare", detail: "Accepted prescriptions", icon: "pill" },
          { value: s.rx.filter((r) => r.status === "processing").length, label: "In progress", detail: "Being prepared", icon: "flask" },
          { value: s.rx.filter((r) => r.status === "dispensed").length, label: "Dispensed", detail: "Completed today", icon: "check" },
          /*
           * Intentionally hidden while the catalogue is availability-only;
           * retain the quantity-based metric for a future workflow.
           * { value: low.length, label: "Low on stock", detail: "Needs a restock check", icon: "box" },
           */
          { value: availableMedicines, label: "Available medicines", detail: "Visible in doctor searches", icon: "box" },
        ]} />
        <article className="partner-chart-card">
          <div className="partner-chart-heading"><div><span className="eyebrow">PHARMACY WORKFLOW</span><h3>Prescription movement</h3></div><span>{s.rx.length} total</span></div>
          <MiniBarChart label="Prescription status" compact items={[
            { label: "Waiting", value: s.rx.filter((r) => r.status === "sent").length, color: "#b85d78" },
            { label: "Accepted", value: s.rx.filter((r) => r.status === "accepted").length, color: "#8a6af1" },
            { label: "In progress", value: s.rx.filter((r) => r.status === "processing").length, color: "#36b9a9" },
            { label: "Dispensed", value: s.rx.filter((r) => r.status === "dispensed").length, color: "#168f84" },
          ]} />
        </article>
      </>)}
      {sec === "incoming" && (<>
        <div className="workflow-tabs" role="tablist" aria-label="Prescription status">
          {[
            { key: "new", label: "New requests", short: "New", status: "sent" },
            { key: "accepted", label: "Accepted", short: "Accepted", status: "accepted" },
            { key: "processing", label: "In progress", short: "Working", status: "processing" },
            { key: "review", label: "Doctor reply", short: "Reply", status: "substitute" },
            { key: "declined", label: "Declined", short: "Declined", status: "rejected" },
            { key: "cancelled", label: "Cancelled", short: "Cancelled", status: "cancelled" },
          ].map((tab) => {
            const count = tabCount(tab);
            return <button type="button" role="tab" aria-selected={incomingTab === tab.key} key={tab.key} onClick={() => setIncomingTab(tab.key)}>
              <span className="workflow-tab-label">{tab.label}</span><span className="workflow-tab-short">{tab.short}</span>{count > 0 && <span className="workflow-tab-count">{count > 99 ? "99+" : count}</span>}
            </button>;
          })}
        </div>
        {s.rx.filter((r) => ({ new: "sent", accepted: "accepted", processing: "processing", review: "substitute", declined: "rejected", cancelled: "cancelled" })[incomingTab] === r.status).length === 0 && <div className="empty">No prescriptions in this stage.</div>}
        {s.rx.filter((r) => ({ new: "sent", accepted: "accepted", processing: "processing", review: "substitute", declined: "rejected", cancelled: "cancelled" })[incomingTab] === r.status).map((r) => (
          <details key={r.id} id={workflowRecordDomId(createWorkflowReference("rx", r))} className="pharmacy-workflow-card pharmacy-workflow-accordion">
            <summary className="pharmacy-workflow-summary">
              <span className="pharmacy-workflow-person"><Avatar name={r.patient} /><span><span className="eyebrow">PRESCRIPTION</span><b>{r.patient}</b>{r.interim && <small>Tests still running</small>}</span></span>
              <span className="pharmacy-workflow-summary-item">{r.items.length ? r.items[0].drug : "Handwritten prescription"}{r.items.length > 1 ? ` +${r.items.length - 1}` : ""}</span>
              <span className={"st rx-status" + (r.status === "substitute" ? " warn" : r.status === "cancelled" ? " cancelled" : "")}>{RX_STATUS[r.status]}</span>
              <i className="patient-timeline-chevron" aria-hidden="true" />
            </summary>
            <div className="pharmacy-workflow-content">
              {r.status !== "cancelled" && <Journey n={rxStageOf(r.status)} steps={RX_STEPS} />}
              {r.items.length > 0
                ? <div className="pharmacy-medicine-list">{r.items.map((i, k) => (<div key={k}><span>{String(k + 1).padStart(2, "0")}</span><div><b>{i.drug}</b><small>{i.how}</small></div></div>))}</div>
                : <p className="note">Review the attached handwritten prescription and confirm the medicines with the doctor before dispensing.</p>}
              {r.note && <p className="note">{r.status === "substitute" ? "Proposed alternative, awaiting doctor approval:" : "Doctor-approved pharmacy alternative:"} {r.note}</p>}
              {r.status === "cancelled" && <p className="doctor-cancellation-reason"><b>Cancelled by doctor:</b> {r.cancellationReason || "Reason unavailable."}</p>}
              <AttachmentList attachments={r.attachments} client={client} />
              <WorkflowTimeline events={r.timeline} onMessage={(event) => openDoctorChat(r, event)} />
              <div className={`rx-actions${r.status === "sent" ? " rx-actions-review" : r.status === "processing" ? " dispensing-actions" : ""}`}>
                {r.status === "sent" && <button className="btn sm rx-accept" disabled={busyActions.has(`prescription:${r.id}`)} onClick={() => updatePrescription(r, "accepted")}>{busyActions.has(`prescription:${r.id}`) ? "Saving…" : "Accept as written"}</button>}
                {r.status === "sent" && <button type="button" className="btn sm line rx-decline" disabled={busyActions.has(`prescription:${r.id}`)} onClick={() => { setDeclineError(""); setDeclineRequest(r); }}>{busyActions.has(`prescription:${r.id}`) ? "Saving…" : "Decline"}</button>}
                {r.status === "substitute" && <span className="note">Awaiting doctor approval</span>}
                {["accepted", "processing"].includes(r.status) && !(r.patientVerifiedAt || verifiedLocally.has(r.id)) && <div className="pharmacy-patient-verification">
                  <label className="spend-field"><span>Patient verification code</span><input className="in" autoComplete="off" maxLength={15} value={patientCodes[r.id] || ""} onChange={(event) => {
                    setPatientCodes((current) => ({ ...current, [r.id]: event.target.value.toUpperCase() }));
                    setPatientVerifyErrors((current) => ({ ...current, [r.id]: "" }));
                  }} /></label>
                  <button type="button" className="btn sm" disabled={!patientCodes[r.id]?.trim() || busyActions.has(`verify:${r.id}`)} onClick={() => verifyPatient(r)}>{busyActions.has(`verify:${r.id}`) ? "Verifying…" : "Verify patient"}</button>
                </div>}
                {r.status === "accepted" && (r.patientVerifiedAt || verifiedLocally.has(r.id)) && <><span className="st ok">Patient verified</span><button className="btn sm" disabled={busyActions.has(`prescription:${r.id}`)} onClick={() => updatePrescription(r, "processing")}>{busyActions.has(`prescription:${r.id}`) ? "Saving…" : "Start preparing"}</button></>}
                {["accepted", "processing"].includes(r.status) && patientVerifyErrors[r.id] && <p className="attachment-error" role="alert">{patientVerifyErrors[r.id]}</p>}
                {r.status === "processing" && (r.patientVerifiedAt || verifiedLocally.has(r.id)) && <label className="spend-field"><span>Patient spend (₦)</span><input className="in" type="number" min="1" step="1" inputMode="numeric" value={spend[r.id] || ""} onChange={(event) => setSpend({ ...spend, [r.id]: event.target.value })} /></label>}
                {r.status === "processing" && (r.patientVerifiedAt || verifiedLocally.has(r.id)) && <button className="btn sm" disabled={busyActions.has(`prescription:${r.id}`)} onClick={() => updatePrescription(r, "dispensed")}>{busyActions.has(`prescription:${r.id}`) ? "Saving…" : r.note ? "Dispense approved alternative" : "Mark dispensed"}</button>}
                <button className="btn sm line rx-chat" onClick={() => openDoctorChat(r)}>Chat with doctor</button>
              </div>
              {r.status === "processing" && <div className="pharmacy-earning-card"><span>DOCTOR EARNINGS</span><b>Configured earning percentage</b><p>The percentage is applied after this prescription is dispensed.</p></div>}
              {r.status === "processing" && spendError && <p className="attachment-error" role="alert">{spendError}</p>}
              {r.status === "sent" && <div className="send rx-propose"><input className="in" placeholder="Alternative medicine, strength and directions" aria-label="Substitute medicine, strength and directions" value={sub[r.id] || ""} onChange={(e) => setSub({ ...sub, [r.id]: e.target.value })} /><button className="btn sm line" disabled={!sub[r.id]?.trim() || busyActions.has(`prescription:${r.id}`)} onClick={() => propose(r)}>{busyActions.has(`prescription:${r.id}`) ? "Sending…" : "Propose"}</button></div>}
            </div>
          </details>
        ))}
      </>)}
      {sec === "msgs" && <Messages s={s} dispatch={dispatch} me="pharmacy" sel={sel} setSel={setSel} theme={theme} workflowContext={chatContext} setWorkflowContext={setChatContext} onOpenWorkflowEvent={openWorkflowEvent} />}
      {sec === "done" && (<>{s.rx.filter((r) => r.status === "dispensed").map((r) => (<article key={r.id} id={workflowRecordDomId(createWorkflowReference("rx", r))} className="lr pharmacy-completed-card"><div><b>{r.patient}</b>{r.items.map((i, k) => (<div key={k} className="muted">{i.drug}</div>))}<WorkflowTimeline events={r.timeline} onMessage={(event) => openDoctorChat(r, event)} /><button type="button" className="btn sm line" onClick={() => openDoctorChat(r)}>Chat with doctor</button></div><span className="st ok">Dispensed</span></article>))}{!s.rx.some((r) => r.status === "dispensed") && <div className="empty">Dispensed prescriptions are kept here.</div>}</>)}
      {sec === "stock" && (<>
        <div className="catalogue-toolbar">
          <div className="srch"><Icon n="search" /><input className="in" placeholder="Search medicine catalogue" aria-label="Search medicine catalogue" value={catalogueQuery} onChange={(event) => setCatalogueQuery(event.target.value)} /></div>
          <label className="btn sm line catalogue-import"><input type="file" accept=".csv,text/csv" onChange={async (event) => {
            const input = event.currentTarget;
            const file = event.target.files?.[0];
            if (!file) return;
            setImportBusy(true); setImportMessage(""); setImportPreview(null);
            try {
              if (file.size > 10 * 1024 * 1024) throw new Error("Catalogue CSV files must be smaller than 10 MB.");
              const parsed = parseMedicineCsv(await file.text());
              setImportPreview(prepareMedicineImport(parsed, s.stock));
            } catch (error) {
              setImportMessage(error.message || "The CSV could not be imported.");
            } finally {
              setImportBusy(false); input.value = "";
            }
          }} />{importBusy ? "Importing…" : "Import CSV"}</label>
        </div>
        <p className="note">Upload a CSV exported from Excel with medicine, strength, and optional price columns. Exact medicine/strength matches update in place; new entries are added after you review the preview.</p>
        {importMessage && <p className="catalogue-import-message" role="status">{importMessage}</p>}
        {importPreview && <CatalogueImportPreview
          kind="medicine"
          items={importPreview}
          busy={importBusy}
          onCancel={() => setImportPreview(null)}
          onConfirm={confirmMedicineImport}
        />}
        <div className="medicine-catalogue">
          {s.stock.filter((x) => `${x.drug} ${x.strength}`.toLowerCase().includes(catalogueQuery.trim().toLowerCase())).map((x) => (
            <article key={x.id} className="medicine-catalogue-row">
              <div className="medicine-catalogue-name"><span className="medicine-catalogue-icon"><Icon n="pill" s={17} /></span><div><span className="eyebrow">MEDICINE CATALOGUE</span><b>{x.drug}</b><small>{x.strength || "Strength not set"}</small></div></div>
              <label><span>Strength</span><input className="in" value={x.strength} onChange={(event) => dispatch({ type: "stock~", id: x.id, patch: { strength: event.target.value } })} /></label>
              <label><span>Price (₦)</span><input className="in" type="number" min="0" value={x.price || ""} onChange={(event) => dispatch({ type: "stock~", id: x.id, patch: { price_ngn: Number(event.target.value) || 0 } })} /></label>
              <label className="catalogue-active"><span>Available</span><button type="button" className={`catalogue-toggle ${x.active ? "on" : ""}`} aria-pressed={x.active} onClick={() => dispatch({ type: "stock~", id: x.id, patch: { active: !x.active } })}><i /></button></label>
              {/*
                Intentionally hidden: inventory is availability-only for now.
                Retain this quantity display and editor for a possible future workflow.
                <small>{x.strength || (x.qty > 0 ? `${x.qty} in stock` : "No stock recorded")}</small>
                <div className="step"><button aria-label={`Decrease ${x.drug}`} disabled={busyActions.has(`stock:${x.id}`)} onClick={() => runAction(`stock:${x.id}`, { type: "stock~", drug: x.drug, d: -1 })}>−</button><b>{x.qty}</b><button aria-label={`Increase ${x.drug}`} disabled={busyActions.has(`stock:${x.id}`)} onClick={() => runAction(`stock:${x.id}`, { type: "stock~", drug: x.drug, d: 1 })}>+</button></div>
              */}
            </article>
          ))}
        </div>
        <form className="medicine-add-form" onSubmit={async (event) => {
          event.preventDefault();
          const drug = nd.trim();
          if (!drug || busyActions.has("stock:add")) return;
          if (await runAction("stock:add", { type: "stock+", drug, strength: strengthDraft.trim(), price: priceDraft, active: true })) { setNd(""); setStrengthDraft(""); setPriceDraft(""); }
        }}>
          <Field label="Medicine name"><input className="in" placeholder="e.g. Amoxicillin" value={nd} onChange={(event) => setNd(event.target.value)} /></Field>
          <Field label="Strength"><input className="in" placeholder="e.g. 500 mg" value={strengthDraft} onChange={(event) => setStrengthDraft(event.target.value)} /></Field>
          <Field label="Price (₦, optional)"><input className="in" type="number" min="0" placeholder="0" value={priceDraft} onChange={(event) => setPriceDraft(event.target.value)} /></Field>
          <button type="submit" className="btn sm" disabled={!nd.trim() || busyActions.has("stock:add")}>{busyActions.has("stock:add") ? "Adding…" : "Add medicine"}</button>
        </form>
      </>)}
      {declineRequest && <Sheet title="Decline prescription" onClose={closeDecline} className="pharmacy-decline-sheet">
        <form className="pharmacy-decline-form" onSubmit={submitDecline}>
          <div className="pharmacy-decline-summary">
            <span className="eyebrow">PRESCRIPTION FOR</span>
            <b>{declineRequest.patient}</b>
            <span>{declineRequest.items?.map((item) => item.drug).filter(Boolean).join(", ") || "Handwritten prescription"}</span>
          </div>
          <label className="pharmacy-decline-reason">
            <span>Reason for declining <b aria-hidden="true">*</b></span>
            <textarea className="in" required maxLength={500} autoFocus value={declineReason[declineRequest.id] || ""} onChange={(event) => setDeclineReason((current) => ({ ...current, [declineRequest.id]: event.target.value }))} placeholder="Tell the doctor why this prescription cannot be accepted." />
          </label>
          <p className="note">The doctor will see this reason in the request timeline.</p>
          {declineError && <p className="attachment-error" role="alert">{declineError}</p>}
          <div className="pharmacy-decline-actions">
            <button type="button" className="btn sm line" onClick={closeDecline}>Keep request</button>
            <button type="submit" className="btn sm" disabled={!declineReason[declineRequest.id]?.trim() || busyActions.has(`prescription:${declineRequest.id}`)}>
              {busyActions.has(`prescription:${declineRequest.id}`) ? "Saving…" : "Confirm decline"}
            </button>
          </div>
        </form>
      </Sheet>}
    </>
  );
}
