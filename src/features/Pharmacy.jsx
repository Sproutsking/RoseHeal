import { useEffect, useRef, useState } from "react";
import { RX_STATUS } from "../data/config.js";
import { Avatar, DashboardHero, Field, Icon, Messages, Metrics, MiniBarChart, sentence, Tasks } from "../components/ui.jsx";
import { AttachmentList } from "../components/Attachments.jsx";

export default function Pharmacy({ sec, s, dispatch, setSec, setBadges }) {
  const [sub, setSub] = useState({}); const [spend, setSpend] = useState({}); const [declineReason, setDeclineReason] = useState({}); const [sel, setSel] = useState(null); const [nd, setNd] = useState(""); const [strengthDraft, setStrengthDraft] = useState(""); const [priceDraft, setPriceDraft] = useState(""); const [catalogueQuery, setCatalogueQuery] = useState(""); const [importBusy, setImportBusy] = useState(false); const [importMessage, setImportMessage] = useState(""); const [spendError, setSpendError] = useState("");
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
        {s.rx.filter((r) => ["sent", "accepted", "substitute"].includes(r.status)).length === 0 && <div className="empty">Prescriptions from doctors arrive here.</div>}
        {s.rx.filter((r) => ["sent", "accepted", "substitute"].includes(r.status)).map((r) => (<article key={r.id} className="pharmacy-workflow-card">
          <div className="pharmacy-workflow-head"><div className="pharmacy-workflow-person"><Avatar name={r.patient} /><div><span className="eyebrow">PRESCRIPTION</span><b>{r.patient}</b>{r.interim && <small>Tests still running</small>}</div></div><span className={"st rx-status" + (r.status === "substitute" ? " warn" : "")}>{RX_STATUS[r.status]}</span></div>
          <div className="pharmacy-medicine-list">{r.items.map((i, k) => (<div key={k}><span>{String(k + 1).padStart(2, "0")}</span><div><b>{i.drug}</b><small>{i.how}</small></div></div>))}</div>
          {r.note && <p className="note">{r.status === "substitute" ? "Proposed alternative, awaiting doctor approval:" : "Doctor-approved pharmacy alternative:"} {r.note}</p>}
          <AttachmentList attachments={r.attachments} />
          <div className="rx-actions">
            {r.status === "sent" && <button className="btn sm" disabled={busyActions.has(`prescription:${r.id}`)} onClick={() => updatePrescription(r, "accepted")}>{busyActions.has(`prescription:${r.id}`) ? "Saving…" : "Accept as written"}</button>}
            {r.status === "sent" && <div className="pharmacy-decline"><input className="in" maxLength={500} aria-label="Reason for declining this prescription" placeholder="Reason required to decline" value={declineReason[r.id] || ""} onChange={(event) => setDeclineReason((current) => ({ ...current, [r.id]: event.target.value }))} /><button className="btn sm line" disabled={!declineReason[r.id]?.trim() || busyActions.has(`prescription:${r.id}`)} onClick={() => runAction(`prescription:${r.id}`, { type: "rx~", id: r.id, patch: { status: "rejected", note: declineReason[r.id] } })}>{busyActions.has(`prescription:${r.id}`) ? "Saving…" : "Decline"}</button></div>}
            {r.status === "substitute" && <span className="note">Awaiting doctor approval</span>}
            {r.status === "accepted" && <label className="spend-field"><span>Patient spend (₦)</span><input className="in" type="number" min="1" step="1" inputMode="numeric" value={spend[r.id] || ""} onChange={(event) => setSpend({ ...spend, [r.id]: event.target.value })} /></label>}
            {r.status === "accepted" && <button className="btn sm" disabled={busyActions.has(`prescription:${r.id}`)} onClick={() => updatePrescription(r, "dispensed")}>{busyActions.has(`prescription:${r.id}`) ? "Saving…" : r.note ? "Dispense approved alternative" : "Mark dispensed"}</button>}
            <button className="btn sm line" onClick={() => { setSel(r.id); setSec("msgs"); }}>Chat with doctor</button>
          </div>
          {r.status === "accepted" && <p className="note">The configured doctor earning percentage is applied after the prescription is dispensed.</p>}
          {r.status === "accepted" && spendError && <p className="attachment-error" role="alert">{spendError}</p>}
          {r.status === "sent" && <div className="send rx-propose"><input className="in" placeholder="Alternative medicine, strength and directions" aria-label="Substitute medicine, strength and directions" value={sub[r.id] || ""} onChange={(e) => setSub({ ...sub, [r.id]: e.target.value })} /><button className="btn sm line" disabled={!sub[r.id]?.trim() || busyActions.has(`prescription:${r.id}`)} onClick={() => propose(r)}>{busyActions.has(`prescription:${r.id}`) ? "Sending…" : "Propose"}</button></div>}
        </article>))}
      </>)}
      {sec === "msgs" && <Messages s={s} dispatch={dispatch} me="pharmacy" sel={sel} setSel={setSel} />}
      {sec === "done" && (<>{s.rx.filter((r) => r.status === "dispensed").map((r) => (<div key={r.id} className="lr"><div><b>{r.patient}</b>{r.items.map((i, k) => (<div key={k} className="muted">{i.drug}</div>))}</div><span className="st ok">Dispensed</span></div>))}{!s.rx.some((r) => r.status === "dispensed") && <div className="empty">Dispensed prescriptions are kept here.</div>}</>)}
      {sec === "stock" && (<>
        <div className="catalogue-toolbar">
          <div className="srch"><Icon n="search" /><input className="in" placeholder="Search medicine catalogue" aria-label="Search medicine catalogue" value={catalogueQuery} onChange={(event) => setCatalogueQuery(event.target.value)} /></div>
          <label className="btn sm line catalogue-import"><input type="file" accept=".csv,text/csv" onChange={async (event) => {
            const file = event.target.files?.[0];
            if (!file) return;
            setImportBusy(true); setImportMessage("");
            try {
              const text = await file.text();
              const rows = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
              const parsed = rows.slice(rows[0]?.toLowerCase().includes("drug") ? 1 : 0).map((line) => {
                const [drug, strength = "", price = ""] = line.split(',').map((value) => value.trim().replace(/^"|"$/g, ""));
                return { drug, strength, price: Number(price.replace(/[^0-9]/g,"")) || 0 };
              }).filter((item) => item.drug);
              for (const item of parsed) await runAction(`stock:import:${item.drug}`, { type: "stock+", drug: item.drug, strength: item.strength, price: item.price, active: true });
              setImportMessage(`${parsed.length} catalogue item${parsed.length === 1 ? "" : "s"} processed`);
            } catch (error) {
              setImportMessage(error.message || "The CSV could not be imported.");
            } finally {
              setImportBusy(false); event.target.value = "";
            }
          }} />{importBusy ? "Importing…" : "Import CSV"}</label>
        </div>
        {importMessage && <p className="catalogue-import-message" role="status">{importMessage}</p>}
        <div className="medicine-catalogue">
          {s.stock.filter((x) => `${x.drug} ${x.strength}`.toLowerCase().includes(catalogueQuery.trim().toLowerCase())).map((x) => (
            <article key={x.id} className="medicine-catalogue-row">
              <div className="medicine-catalogue-name"><b>{x.drug}</b><small>{x.strength || "Strength not set"}</small></div>
              <label><span>Strength</span><input className="in" value={x.strength} onChange={(event) => dispatch({ type: "stock~", id: x.id, patch: { strength: event.target.value } })} /></label>
              <label><span>Price (₦)</span><input className="in" type="number" min="0" value={x.price} onChange={(event) => dispatch({ type: "stock~", id: x.id, patch: { price_ngn: Number(event.target.value) || 0 } })} /></label>
              <label className="catalogue-active"><span>Available</span><button type="button" className={`catalogue-toggle ${x.active ? "on" : ""}`} aria-pressed={x.active} onClick={() => dispatch({ type: "stock~", id: x.id, patch: { active: !x.active } })}><i /></button></label>
              <div className="step"><button aria-label={`Decrease ${x.drug}`} disabled={busyActions.has(`stock:${x.id}`)} onClick={() => runAction(`stock:${x.id}`, { type: "stock~", drug: x.drug, d: -1 })}>−</button><b>{x.qty}</b><button aria-label={`Increase ${x.drug}`} disabled={busyActions.has(`stock:${x.id}`)} onClick={() => runAction(`stock:${x.id}`, { type: "stock~", drug: x.drug, d: 1 })}>+</button></div>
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
    </>
  );
}
