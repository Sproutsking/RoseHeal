import { useEffect, useRef, useState } from "react";
import { RX_STATUS } from "../data/config.js";
import { Avatar, DashboardHero, Icon, Messages, Metrics, MiniBarChart, sentence, Tasks } from "../components/ui.jsx";
import { AttachmentList, CareTimeline } from "../components/Attachments.jsx";

export default function Pharmacy({ sec, s, dispatch, setSec, setBadges }) {
  const [sub, setSub] = useState({}); const [spend, setSpend] = useState({}); const [sel, setSel] = useState(() => s.conversations?.[0]?.id ?? s.rx[0]?.id ?? null); const [nd, setNd] = useState(""); const [spendError, setSpendError] = useState("");
  const [focusEntryId, setFocusEntryId] = useState(null);
  const [busyActions, setBusyActions] = useState(new Set()); const busyRef = useRef(new Set());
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
  const waiting = s.rx.filter((r) => r.status === "sent" || r.status === "substitute");
  const openTimeline = (entryId) => {
    const entry = s.careTimeline.find((timelineEntry) => timelineEntry.id === entryId);
    const prescription = s.rx.find((item) => item.id === entry?.prescriptionId);
    if (!entry || !prescription) return;
    setFocusEntryId(entryId);
    setSec(prescription.status === "dispensed" ? "done" : "incoming");
  };
  useEffect(() => setBadges({ incoming: waiting.length }), [waiting.length]);
  const low = s.stock.filter((x) => x.qty < 10);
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
  return (
    <>
      {sec === "home" && (<>
        <DashboardHero icon="pill">{sentence(waiting.length, "prescription is waiting.", "prescriptions are waiting.", "Nothing is waiting.")}</DashboardHero>
        <Tasks list={waiting.map((r) => ({ k: r.id, t: r.patient, d: r.items.map((i) => i.drug).join(", "), a: "Open", f: () => setSec("incoming") }))} />
        <Metrics items={[
          { value: s.rx.filter((r) => r.status === "accepted").length, label: "Ready to dispense", detail: "Accepted prescriptions", icon: "pill" },
          { value: s.rx.filter((r) => r.status === "dispensed").length, label: "Dispensed", detail: "Completed today", icon: "check" },
          { value: low.length, label: "Low on stock", detail: "Needs a restock check", icon: "box" },
        ]} />
        <article className="partner-chart-card">
          <div className="partner-chart-heading"><div><span className="eyebrow">PHARMACY WORKFLOW</span><h3>Prescription movement</h3></div><span>{s.rx.length} total</span></div>
          <MiniBarChart label="Prescription status" compact items={[
            { label: "Waiting", value: s.rx.filter((r) => r.status === "sent").length, color: "#b85d78" },
            { label: "Accepted", value: s.rx.filter((r) => r.status === "accepted").length, color: "#8a6af1" },
            { label: "Dispensed", value: s.rx.filter((r) => r.status === "dispensed").length, color: "#168f84" },
          ]} />
        </article>
      </>)}
      {sec === "incoming" && (<>
        {s.rx.filter((r) => r.status !== "dispensed").length === 0 && <div className="empty">Prescriptions from doctors arrive here.</div>}
        {s.rx.filter((r) => r.status !== "dispensed").map((r) => (<div key={r.id} className="lr rx-card">
          <div className="rx-head"><div className="rx-person"><Avatar name={r.patient} /><div><b>{r.patient}</b>{r.interim && <span className="muted">Tests still running</span>}</div></div><span className={"st rx-status" + (r.status === "substitute" ? " warn" : "")}>{RX_STATUS[r.status]}</span></div>
          <div className="rx-items">{r.items.map((i, k) => (<div key={k} style={{ marginTop: k ? 10 : 0 }}><b>{i.drug}</b><div className="muted">{i.how}</div></div>))}</div>
          {r.note && <p className="note">{r.status === "substitute" ? "Proposed alternative, awaiting doctor approval:" : "Doctor-approved pharmacy alternative:"} {r.note}</p>}
          <AttachmentList attachments={r.attachments} />
          <CareTimeline entries={r.timeline} caseId={r.caseId} prescriptionId={r.id} dispatch={dispatch} title="Prescription timeline" focusEntryId={focusEntryId} />
          <div className="rx-actions">
            {r.status === "sent" && <button className="btn sm" disabled={busyActions.has(`prescription:${r.id}`)} onClick={() => updatePrescription(r, "accepted")}>{busyActions.has(`prescription:${r.id}`) ? "Saving…" : "Accept as written"}</button>}
            {r.status === "substitute" && <span className="note">Awaiting doctor approval</span>}
            {r.status === "accepted" && <label className="spend-field"><span>Patient spend (₦)</span><input className="in" type="number" min="1" step="1" inputMode="numeric" value={spend[r.id] || ""} onChange={(event) => setSpend({ ...spend, [r.id]: event.target.value })} /></label>}
            {r.status === "accepted" && <button className="btn sm" disabled={busyActions.has(`prescription:${r.id}`)} onClick={() => updatePrescription(r, "dispensed")}>{busyActions.has(`prescription:${r.id}`) ? "Saving…" : r.note ? "Dispense approved alternative" : "Mark dispensed"}</button>}
            <button className="btn sm line" onClick={() => { setSel(r.id); setSec("msgs"); }}>Chat with doctor</button>
          </div>
          {r.status === "accepted" && <p className="note">The configured doctor earning percentage is applied after the prescription is dispensed.</p>}
          {r.status === "accepted" && spendError && <p className="attachment-error" role="alert">{spendError}</p>}
          {r.status === "sent" && <div className="send rx-propose"><input className="in" placeholder="Alternative medicine, strength and directions" aria-label="Substitute medicine, strength and directions" value={sub[r.id] || ""} onChange={(e) => setSub({ ...sub, [r.id]: e.target.value })} /><button className="btn sm line" disabled={!sub[r.id]?.trim() || busyActions.has(`prescription:${r.id}`)} onClick={() => propose(r)}>{busyActions.has(`prescription:${r.id}`) ? "Sending…" : "Propose"}</button></div>}
        </div>))}
      </>)}
      {sec === "msgs" && <Messages s={s} dispatch={dispatch} me="pharmacy" sel={sel} setSel={setSel} onOpenTimeline={openTimeline} />}
      {sec === "done" && (<>{s.rx.filter((r) => r.status === "dispensed").map((r) => (<div key={r.id} className="lr"><div><b>{r.patient}</b>{r.items.map((i, k) => (<div key={k} className="muted">{i.drug}</div>))}<CareTimeline entries={r.timeline} caseId={r.caseId} prescriptionId={r.id} dispatch={dispatch} title="Prescription timeline" focusEntryId={focusEntryId} /></div><span className="st ok">Dispensed</span></div>))}{!s.rx.some((r) => r.status === "dispensed") && <div className="empty">Dispensed prescriptions are kept here.</div>}</>)}
      {sec === "stock" && (<>
        {s.stock.map((x) => (<div key={x.drug} className="lr"><div><b>{x.drug}</b>{x.qty < 10 && <span className="st warn">Low</span>}</div><div className="step"><button aria-label={`Decrease ${x.drug}`} disabled={busyActions.has(`stock:${x.id}`)} onClick={() => runAction(`stock:${x.id}`, { type: "stock~", drug: x.drug, d: -1 })}>−</button><b>{x.qty}</b><button aria-label={`Increase ${x.drug}`} disabled={busyActions.has(`stock:${x.id}`)} onClick={() => runAction(`stock:${x.id}`, { type: "stock~", drug: x.drug, d: 1 })}>+</button></div></div>))}
        <form className="send" style={{ marginTop: 16 }} onSubmit={async (event) => {
          event.preventDefault();
          const drug = nd.trim();
          if (!drug || busyActions.has("stock:add")) return;
          if (await runAction("stock:add", { type: "stock+", drug })) setNd("");
        }}><input className="in" placeholder="Add a drug" aria-label="New drug" value={nd} onChange={(event) => setNd(event.target.value)} /><button type="submit" className="btn sm" disabled={!nd.trim() || busyActions.has("stock:add")}>{busyActions.has("stock:add") ? "Adding…" : "Add"}</button></form>
      </>)}
    </>
  );
}
