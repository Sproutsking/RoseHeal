import { Fragment, useEffect, useRef, useState } from "react";
import { STATUS, STEPS, stageOf } from "../data/config.js";
import { Avatar, DashboardHero, Field, Icon, Journey, Messages, Metrics, MiniBarChart, sentence, Sheet, Tasks, WorkflowTimeline } from "../components/ui.jsx";
import { AttachmentList, AttachmentPicker } from "../components/Attachments.jsx";
import { CatalogueImportPreview } from "../components/CatalogueImportPreview.jsx";
import { parseLabCatalogueCsv, prepareLabCatalogueImport } from "../lib/catalogueCsv.js";
import { createWorkflowReference, focusWorkflowRecord, workflowRecordDomId } from "../data/workflowMessages.js";
import { countUnseenWorkflowRecords, markWorkflowRecordsSeen } from "../lib/workflowBadges.js";

export default function Lab({ sec, s, dispatch, client, theme, setSec, setBadges, actionError, authUserId }) {
  const [c, setC] = useState({ o: "", p: "" }); const [err, setErr] = useState("");
  const [ent, setEnt] = useState(null); const [vals, setVals] = useState({}); const [manualResults, setManualResults] = useState({}); const [resultAttachments, setResultAttachments] = useState({}); const [spend, setSpend] = useState({}); const [resultErr, setResultErr] = useState(""); const [q, setQ] = useState(""); const [nt, setNt] = useState(""); const [catalogueDrafts, setCatalogueDrafts] = useState({}); const [declineReasons, setDeclineReasons] = useState({});
  const [busyActions, setBusyActions] = useState(new Set()); const busyRef = useRef(new Set()); const [labCatalogueQuery, setLabCatalogueQuery] = useState(""); const [labImportBusy, setLabImportBusy] = useState(false); const [labImportMessage, setLabImportMessage] = useState(""); const [labImportPreview, setLabImportPreview] = useState(null);
  const [sel, setSel] = useState(null);
  const [chatContext, setChatContext] = useState(null);
  const [workflowFocus, setWorkflowFocus] = useState(null);
  const [queueTab, setQueueTab] = useState("new");
  const [, setBadgeVersion] = useState(0);
  const [chatError, setChatError] = useState("");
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
  const by = (st) => s.orders.filter((o) => o.status === st);
  const open = by("sent").length + by("accepted").length + by("verified").length + by("processing").length;
  const messageDoctor = (order, event = order.timeline?.at(-1)) => {
    const conversation = s.conversations?.find((item) => item.partnerRole === "doctor");
    if (!conversation) {
      setChatError("The doctor conversation is not available yet. Try again after the request refreshes.");
      return;
    }
    setChatError("");
    setChatContext(createWorkflowReference("lab", order, event));
    setSel(conversation.id);
    setSec("msgs");
  };
  const openWorkflowEvent = (reference) => {
    const tabByStatus = { sent: "new", accepted: "accepted", verified: "start", processing: "processing", ready: "released", rejected: "closed", cancelled: "closed" };
    setSel(null);
    setChatContext(null);
    setWorkflowFocus(reference);
    setQueueTab(tabByStatus[reference.status] || "new");
    setSec("queue");
  };
  useEffect(() => {
    if (!workflowFocus || sec !== "queue") return;
    if (focusWorkflowRecord(workflowFocus)) setWorkflowFocus(null);
  }, [workflowFocus, sec, queueTab, s.orders]);
  useEffect(() => setBadges({ queue: open }), [open]);
  const tabStatuses = { new: ["sent"], accepted: ["accepted"], start: ["verified"], processing: ["processing"], released: ["ready"], closed: ["rejected", "cancelled"] };
  const passiveStatuses = ["ready", "rejected", "cancelled"];
  const tabCount = (tab) => tabStatuses[tab.key].some((status) => passiveStatuses.includes(status))
    ? countUnseenWorkflowRecords(s.orders, authUserId, tabStatuses[tab.key])
    : s.orders.filter((order) => tabStatuses[tab.key].includes(order.status)).length;
  useEffect(() => {
    if (sec !== "queue") return;
    const statuses = tabStatuses[queueTab];
    if (statuses.some((status) => passiveStatuses.includes(status))
      && markWorkflowRecordsSeen(s.orders, authUserId, statuses)) {
      setBadgeVersion((version) => version + 1);
    }
  }, [authUserId, queueTab, s.orders, sec]);
  const verify = async (e) => {
    e.preventDefault();
    setErr("");
    const requestCode = c.o.trim().toUpperCase();
    const patientCode = c.p.trim().toUpperCase();
    if (!requestCode || !patientCode) {
      setErr("Enter both codes.");
      return;
    }
    const saved = await runAction("verify", { type: "order:verify", requestCode, patientCode });
    if (saved) {
      setErr("");
      setC({ o: "", p: "" });
      setQueueTab("start");
      setSec("queue");
    }
  };
  const release = async (o) => {
    const results = o.tests.length
      ? o.tests.map((test) => ({ t: test, v: vals[o.id + test]?.trim() || "" }))
      : (manualResults[o.id] || []).map((item) => ({ t: item.test.trim(), v: item.value.trim() }));
    const amount = Number(spend[o.id]);
    if (!results.length || results.some((result) => !result.t || !result.v)) {
      setResultErr(o.tests.length ? "Enter a result for every requested test." : "Enter at least one test name and result from the attached request.");
      return;
    }
    if (!Number.isInteger(amount) || amount <= 0) {
      setResultErr("Enter the patient spend amount in whole naira.");
      return;
    }
    setResultErr("");
    if (await runAction(`release:${o.id}`, { type: "order~", id: o.id, patch: { status: "ready", results, amount, attachments: resultAttachments[o.id] || [] } })) setEnt(null);
  };
  const Card = ({ o, children }) => (
    <details id={workflowRecordDomId(createWorkflowReference("lab", o))} className="lab-workflow-card lab-workflow-accordion">
      <summary className="lab-workflow-summary">
        <span className="lab-workflow-person"><Avatar name={o.patient} /><span><span className="eyebrow">LAB REQUEST</span><b>{o.patient}</b></span></span>
        <span className="lab-workflow-summary-tests">{o.tests.length ? o.tests.join(", ") : "Handwritten request attached"}</span>
        <span className="lab-workflow-summary-status">{o.urgent && <span className="st warn">Urgent</span>}<span className={`st${o.status === "ready" ? " ok" : o.status === "cancelled" ? " cancelled" : ""}`}>{STATUS[o.status]}</span></span>
        <i className="patient-timeline-chevron" aria-hidden="true" />
      </summary>
      <div className="lab-workflow-content">
        {o.status !== "rejected" && o.status !== "cancelled" && <Journey n={stageOf(o)} steps={STEPS} />}
        <div className="lab-workflow-tests"><span className="eyebrow">REQUESTED TESTS</span><p>{o.tests.length ? o.tests.join(", ") : "Review the attached handwritten request and enter the tests."}</p></div>
        {o.notes && <div className="cd-note"><Icon n="doc" s={15} /><span>{o.notes}</span></div>}
        <AttachmentList attachments={o.attachments} client={client} />
        <WorkflowTimeline events={o.timeline} onMessage={(event) => messageDoctor(o, event)} />
        {chatError && <p className="attachment-error" role="alert">{chatError}</p>}
        <div className="acts"><button type="button" className="btn sm line" onClick={() => messageDoctor(o)}>Message doctor</button></div>
        {children}
      </div>
    </details>
  );
  const entO = s.orders.find((o) => o.id === ent);
  const urgent = s.orders.filter((o) => o.urgent && (o.status === "verified" || o.status === "processing"));
  const results = by("ready").filter((o) => o.patient.toLowerCase().includes(q.toLowerCase()));
  const saveCatalogue = async (test, draft) => {
    if (await runAction(`catalogue:${test.id}`, {
      type: "cat~",
      test: test.test,
      patch: { price: Number(draft.price) || 0, hrs: draft.hrs.trim() ? Number(draft.hrs) : null },
    })) {
      setCatalogueDrafts((current) => {
        const next = { ...current };
        delete next[test.id];
        return next;
      });
    }
  };
  const confirmLabImport = async () => {
    if (!labImportPreview) return;
    setLabImportBusy(true);
    setLabImportMessage("");
    try {
      const saved = await runAction("catalogue:import", { type: "cat:import", items: labImportPreview });
      if (!saved) {
        setLabImportMessage("Import failed. No catalogue rows were saved; review the reported error and try again.");
        return;
      }
      const added = labImportPreview.filter((item) => item.disposition === "add").length;
      const updated = labImportPreview.length - added;
      setLabImportMessage(`Imported ${labImportPreview.length} tests: ${added} added and ${updated} updated. Existing availability was preserved.`);
      setLabImportPreview(null);
    } catch (error) {
      setLabImportMessage(error.message || "Import failed. No catalogue rows were saved.");
    } finally {
      setLabImportBusy(false);
    }
  };
  return (
    <>
      {sec === "home" && (<>
        <DashboardHero icon="flask">{sentence(open, "request is in your queue.", "requests are in your queue.", "Your queue is clear.")}</DashboardHero>
        <Metrics items={[
          { value: by("verified").length, label: "Ready to start", detail: "Verified requests", icon: "scan" },
          { value: by("processing").length, label: "Processing", detail: "Tests underway", icon: "flask" },
          { value: by("ready").length, label: "Results released", detail: "Shared with doctors", icon: "doc" },
        ]} />
        <section className="lab-quick-actions" aria-label="Quick actions">
          {[
            { label: "Verify request", detail: "Match patient codes", icon: "scan", target: "verify" },
            { label: "Open queue", detail: "Process active tests", icon: "list", target: "queue" },
            { label: "View results", detail: "Find released results", icon: "doc", target: "results" },
            { label: "Manage tests", detail: "Update test catalogue", icon: "box", target: "tests" },
          ].map((action) => (
            <button type="button" className="lab-quick-action" key={action.target} onClick={() => setSec(action.target)}>
              <span className="lab-quick-icon"><Icon n={action.icon} s={17} /></span>
              <span className="lab-quick-copy"><b>{action.label}</b><small>{action.detail}</small></span>
              <span className="lab-quick-arrow" aria-hidden="true">→</span>
            </button>
          ))}
        </section>
        <article className="partner-chart-card">
          <div className="partner-chart-heading"><div><span className="eyebrow">LAB WORKFLOW</span><h3>Request movement</h3></div><span>{s.orders.length} total</span></div>
          <MiniBarChart label="Lab request status" compact items={[
            { label: "Verified", value: by("verified").length, color: "#168f84" },
            { label: "Processing", value: by("processing").length, color: "#36b9a9" },
            { label: "Released", value: by("ready").length, color: "#705cf4" },
          ]} />
        </article>
        {urgent.length > 0 && <><h2 className="serif sec">Urgent first</h2><Tasks list={urgent.map((o) => ({ k: o.id, kind: "lab", t: o.patient, d: o.tests.join(", "), a: "Open queue", f: () => { setQueueTab(o.status === "verified" ? "start" : "processing"); setSec("queue"); } }))} /></>}
      </>)}
      {sec === "verify" && (<div className="verify">
        <h2 className="serif big">Enter both codes</h2>
        <p className="lab-verify-intro">Confirm the request and patient before accepting a sample.</p>
        <form className="lab-verify-form" onSubmit={verify}>
          <Field label="Lab request code">
            <input className="in" autoComplete="off" placeholder="LB-0000" value={c.o} onChange={(e) => { setC({ ...c, o: e.target.value }); setErr(""); }} />
          </Field>
          <Field label="Patient code">
            <input className="in" autoComplete="off" placeholder="PT-XXXX" value={c.p} onChange={(e) => { setC({ ...c, p: e.target.value }); setErr(""); }} />
          </Field>
          {err && <p role="alert" className="st warn" style={{ margin: 0 }}>{err}</p>}
          <button type="submit" className="btn" disabled={!c.o.trim() || !c.p.trim() || busyActions.has("verify")}>{busyActions.has("verify") ? "Verifying…" : "Verify and accept"}</button>
        </form>
      </div>)}
      {sec === "queue" && (<section className="lab-queue">
        <div className="workflow-tabs" role="tablist" aria-label="Lab request status">
          {[
            { key: "new", label: "New requests", short: "New", statuses: ["sent"] },
            { key: "accepted", label: "Accepted", short: "Accepted", statuses: ["accepted"] },
            { key: "start", label: "Ready to start", short: "Start", statuses: ["verified"] },
            { key: "processing", label: "Processing", short: "Running", statuses: ["processing"] },
            { key: "released", label: "Released", short: "Ready", statuses: ["ready"] },
            { key: "closed", label: "Closed", short: "Closed", statuses: ["rejected", "cancelled"] },
          ].map((tab) => {
            const count = tabCount(tab);
            return <button type="button" role="tab" aria-selected={queueTab === tab.key} key={tab.key} onClick={() => setQueueTab(tab.key)}>
              <span className="workflow-tab-label">{tab.label}</span><span className="workflow-tab-short">{tab.short}</span>{count > 0 && <span className="workflow-tab-count">{count > 99 ? "99+" : count}</span>}
            </button>;
          })}
        </div>
        <div className="lab-queue-list">
          {s.orders.filter((order) => {
            const statuses = { new: ["sent"], accepted: ["accepted"], start: ["verified"], processing: ["processing"], released: ["ready"], closed: ["rejected", "cancelled"] }[queueTab];
            return statuses.includes(order.status);
          }).map((o) => <Card key={o.id} o={o}>
            {o.status === "sent" && <div className="lab-request-review"><label className="field"><span className="lbl">Decline reason</span><input className="in" maxLength={500} value={declineReasons[o.id] || ""} onChange={(event) => setDeclineReasons((current) => ({ ...current, [o.id]: event.target.value }))} placeholder="Required only when declining" /></label><div className="acts"><button className="btn sm line" disabled={!declineReasons[o.id]?.trim() || busyActions.has(`review:${o.id}`)} onClick={() => runAction(`review:${o.id}`, { type: "order:review", id: o.id, accept: false, reason: declineReasons[o.id] })}>{busyActions.has(`review:${o.id}`) ? "Saving…" : "Decline"}</button><button className="btn sm" disabled={busyActions.has(`review:${o.id}`)} onClick={() => runAction(`review:${o.id}`, { type: "order:review", id: o.id, accept: true })}>{busyActions.has(`review:${o.id}`) ? "Saving…" : "Accept request"}</button></div></div>}
            {o.status === "accepted" && <div className="lab-stage-action"><p className="note">When the patient arrives, verify both codes to move this request to Ready to start.</p><button type="button" className="btn sm" onClick={() => { setC({ o: o.orderCode || "", p: "" }); setErr(""); setSec("verify"); }}>Verify patient &amp; continue</button></div>}
            {o.status === "verified" && <div className="acts"><button className="btn sm" disabled={busyActions.has(`process:${o.id}`)} onClick={() => runAction(`process:${o.id}`, { type: "order~", id: o.id, patch: { status: "processing" } })}>{busyActions.has(`process:${o.id}`) ? "Starting…" : "Start processing"}</button></div>}
            {o.status === "processing" && <div className="acts"><button className="btn sm" onClick={() => setEnt(o.id)}>Enter results</button></div>}
            {o.status === "ready" && <span className="st ok">Sent to doctor</span>}
            {o.status === "rejected" && <p className="note">Declined: {o.rejectionReason || "No reason provided."}</p>}
            {o.status === "cancelled" && <p className="doctor-cancellation-reason"><b>Cancelled by doctor:</b> {o.cancellationReason || "Reason unavailable."}</p>}
          </Card>)}
          {!s.orders.some((order) => ({ new: ["sent"], accepted: ["accepted"], start: ["verified"], processing: ["processing"], released: ["ready"], closed: ["rejected", "cancelled"] }[queueTab].includes(order.status))) && <div className="empty">No requests in this stage.</div>}
        </div>
      </section>)}
      {sec === "results" && (<>
        <div className="ph"><div className="srch"><Icon n="search" /><input className="in" placeholder="Search results" aria-label="Search results" value={q} onChange={(e) => setQ(e.target.value)} /></div></div>
        {results.map((o) => (
          <details key={o.id} className="lab-result-card">
            <summary><span><b>{o.patient}</b><small>{o.results?.length || 0} recorded results</small></span><span className="code">{o.orderCode}</span><i className="patient-timeline-chevron" aria-hidden="true" /></summary>
            <div className="lab-result-card-body">
              <div className="res">{(o.results || []).map((r) => <Fragment key={r.t}><span>{r.t}</span><b>{r.v}</b></Fragment>)}</div>
              <AttachmentList attachments={o.attachments} client={client} />
            </div>
          </details>
        ))}
        {results.length === 0 && <div className="empty">{q ? `No released results match “${q}”.` : "Released results are kept here."}</div>}
      </>)}
      {sec === "tests" && (<>
        <div className="catalogue-toolbar">
          <div className="srch"><Icon n="search" /><input className="in" placeholder="Search test catalogue" aria-label="Search test catalogue" value={labCatalogueQuery} onChange={(event) => setLabCatalogueQuery(event.target.value)} /></div>
          <label className="btn sm line catalogue-import"><input type="file" accept=".csv,text/csv" onChange={async (event) => {
            const input = event.currentTarget;
            const file = event.target.files?.[0];
            if (!file) return;
            setLabImportBusy(true); setLabImportMessage(""); setLabImportPreview(null);
            try {
              if (file.size > 10 * 1024 * 1024) throw new Error("Catalogue CSV files must be smaller than 10 MB.");
              const parsed = parseLabCatalogueCsv(await file.text());
              setLabImportPreview(prepareLabCatalogueImport(parsed, s.catalogue));
            } catch (error) {
              setLabImportMessage(error.message || "The CSV could not be imported.");
            } finally {
              setLabImportBusy(false); input.value = "";
            }
          }} />{labImportBusy ? "Importing…" : "Import CSV"}</label>
        </div>
        <p className="note">Upload a CSV exported from Excel with test name and optional price or turnaround-hours columns. Exact test-name matches update in place; new tests are added after you review the preview.</p>
        {labImportMessage && <p className="catalogue-import-message" role="status">{labImportMessage}</p>}
        {labImportPreview && <CatalogueImportPreview
          kind="lab"
          items={labImportPreview}
          busy={labImportBusy}
          onCancel={() => setLabImportPreview(null)}
          onConfirm={confirmLabImport}
        />}
        {s.catalogue.filter((t) => t.test.toLowerCase().includes(labCatalogueQuery.trim().toLowerCase())).map((t) => {
          const draft = catalogueDrafts[t.id] || { price: t.price ? String(t.price) : "", hrs: t.hrs ? String(t.hrs) : "" };
          const draftHours = draft.hrs.trim() ? Number(draft.hrs) : null;
          const changed = Number(draft.price) !== Number(t.price) || draftHours !== t.hrs;
          return <form key={t.id} className="cat lab-catalogue-card" onSubmit={(event) => { event.preventDefault(); saveCatalogue(t, draft); }}>
            <div className="lab-catalogue-card-title"><span className="lab-catalogue-icon"><Icon n="flask" s={16} /></span><div><span className="eyebrow">{t.active ? "AVAILABLE TEST" : "NOT AVAILABLE TO DOCTORS"}</span><b>{t.test}</b></div>
              <label className="catalogue-active"><span>Available</span><button type="button" className={`catalogue-toggle ${t.active ? "on" : ""}`} aria-pressed={t.active} disabled={busyActions.has(`catalogue-availability:${t.id}`)} onClick={() => runAction(`catalogue-availability:${t.id}`, { type: "cat~", test: t.test, patch: { active: !t.active } })}><i /></button></label>
            </div>
            <label className="lab-catalogue-field"><span>Price (₦)</span><input className="in" aria-label={t.test + " price"} value={draft.price} inputMode="numeric" onChange={(event) => setCatalogueDrafts((current) => ({ ...current, [t.id]: { ...draft, price: event.target.value.replace(/\D/g, "") } }))} /></label>
            <label className="lab-catalogue-field"><span>Turnaround (hours)</span><input className="in" aria-label={t.test + " hours"} value={draft.hrs} inputMode="numeric" placeholder="Not set" onChange={(event) => setCatalogueDrafts((current) => ({ ...current, [t.id]: { ...draft, hrs: event.target.value.replace(/\D/g, "") } }))} /></label>
            <button type="submit" className="btn sm line" disabled={!changed || (draft.hrs && !Number(draft.hrs)) || busyActions.has(`catalogue:${t.id}`)}>{busyActions.has(`catalogue:${t.id}`) ? "Saving…" : "Save"}</button>
          </form>;
        })}
        <form className="send" style={{ marginTop: 12 }} onSubmit={async (event) => {
          event.preventDefault();
          const test = nt.trim();
          if (!test || busyActions.has("catalogue:add")) return;
          if (await runAction("catalogue:add", { type: "cat+", test })) setNt("");
        }}><input className="in" placeholder="Add a test" aria-label="New test" value={nt} onChange={(event) => setNt(event.target.value)} /><button type="submit" className="btn sm" disabled={!nt.trim() || busyActions.has("catalogue:add")}>{busyActions.has("catalogue:add") ? "Adding…" : "Add"}</button></form>
      </>)}
      {sec === "msgs" && <Messages s={s} dispatch={dispatch} me="lab" sel={sel} setSel={setSel} theme={theme} workflowContext={chatContext} setWorkflowContext={setChatContext} onOpenWorkflowEvent={openWorkflowEvent} />}
      {entO && (
        <Sheet title="Enter lab results" onClose={() => { setEnt(null); setResultErr(""); }} className="lab-results-sheet">
          <div className="lab-result-content">
            <div className="lab-result-patient">
              <span className="eyebrow">PATIENT</span>
              <b>{entO.patient}</b>
              <span className="code">{entO.orderCode}</span>
            </div>
            <section className="workflow-section">
              <div className="workflow-section-heading"><span className="eyebrow">RESULTS</span><b>Enter each requested test</b><small>Results and attached reports will be shared securely with the ordering doctor.</small></div>
              {entO.tests.length ? entO.tests.map((test) => (
                <Field key={test} label={test}>
                  <input className="in" placeholder="Result and unit" value={vals[entO.id + test] || ""} onChange={(event) => setVals({ ...vals, [entO.id + test]: event.target.value })} />
                </Field>
              )) : <div className="manual-lab-results">
                {(manualResults[entO.id] || [{ test: "", value: "" }]).map((result, index) => <div className="manual-lab-result-row" key={index}>
                  <Field label={`Test ${index + 1}`}><input className="in" value={result.test} onChange={(event) => setManualResults((current) => ({ ...current, [entO.id]: (current[entO.id] || [{ test: "", value: "" }]).map((item, row) => row === index ? { ...item, test: event.target.value } : item) }))} /></Field>
                  <Field label="Result and unit"><input className="in" value={result.value} onChange={(event) => setManualResults((current) => ({ ...current, [entO.id]: (current[entO.id] || [{ test: "", value: "" }]).map((item, row) => row === index ? { ...item, value: event.target.value } : item) }))} /></Field>
                </div>)}
                <button type="button" className="btn sm line" onClick={() => setManualResults((current) => ({ ...current, [entO.id]: [...(current[entO.id] || [{ test: "", value: "" }]), { test: "", value: "" }] }))}>Add test result</button>
              </div>}
              <AttachmentPicker
                title="Attach report files (optional)"
                hint="Add the signed lab report or supporting images/PDFs. These files will be shared with the ordering doctor."
                attachments={resultAttachments[entO.id] || []}
                onChange={(attachments) => setResultAttachments((current) => ({ ...current, [entO.id]: attachments }))}
              />
            </section>
            <section className="workflow-section">
              <div className="workflow-section-heading"><b>Patient spend</b><small>Used to calculate the configured doctor earning.</small></div>
              <Field label="Amount (₦)">
                <input className="in" type="number" min="1" step="1" inputMode="numeric" value={spend[entO.id] || ""} onChange={(event) => setSpend({ ...spend, [entO.id]: event.target.value })} />
              </Field>
            </section>
            {resultErr && <p className="attachment-error" role="alert">{resultErr}</p>}
            {actionError && <p className="attachment-error" role="alert">{actionError}</p>}
            <div className="acts workflow-actions">
              <button type="button" className="btn line" onClick={() => { setEnt(null); setResultErr(""); }}>Cancel</button>
              <button className="btn" disabled={busyActions.has(`release:${entO.id}`)} onClick={() => release(entO)}>{busyActions.has(`release:${entO.id}`) ? "Sending results…" : "Send results"}</button>
            </div>
          </div>
        </Sheet>
      )}
    </>
  );
}
