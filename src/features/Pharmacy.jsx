import { useEffect, useState } from "react";
import { now, RX_STATUS } from "../data/config.js";
import { Avatar, DashboardHero, Icon, Messages, Metrics, sentence, Tasks } from "../components/ui.jsx";
import { AttachmentList } from "../components/Attachments.jsx";

export default function Pharmacy({ sec, s, dispatch, setSec, setBadges }) {
  const [sub, setSub] = useState({}); const [sel, setSel] = useState(() => s.rx[0]?.id ?? null); const [nd, setNd] = useState("");
  const waiting = s.rx.filter((r) => r.status === "sent" || r.status === "substitute");
  useEffect(() => setBadges({ incoming: waiting.length }), [waiting.length]);
  const low = s.stock.filter((x) => x.qty < 10);
  const propose = (r) => { const t = sub[r.id].trim(); dispatch({ type: "rx~", id: r.id, patch: { status: "substitute", note: t } }); dispatch({ type: "chat", id: r.id, msg: { from: "pharmacy", text: "Proposed substitute: " + t, at: now() } }); setSub({ ...sub, [r.id]: "" }); };
  return (
    <>
      {sec === "home" && (<>
        <DashboardHero icon="pill" caption="Prescriptions, patient conversations and stock—clear, connected and in one place.">{sentence(waiting.length, "prescription is waiting.", "prescriptions are waiting.", "Nothing is waiting.")}</DashboardHero>
        <Tasks list={waiting.map((r) => ({ k: r.id, t: r.patient, d: r.items.map((i) => i.drug).join(", "), a: "Open", f: () => setSec("incoming") }))} />
        <Metrics items={[
          { value: s.rx.filter((r) => r.status === "accepted").length, label: "Ready to dispense", detail: "Accepted prescriptions", icon: "pill" },
          { value: s.rx.filter((r) => r.status === "dispensed").length, label: "Dispensed", detail: "Completed today", icon: "check" },
          { value: low.length, label: "Low on stock", detail: "Needs a restock check", icon: "box" },
        ]} />
      </>)}
      {sec === "incoming" && (<>
        {s.rx.filter((r) => r.status !== "dispensed").length === 0 && <div className="empty">Prescriptions from doctors arrive here.</div>}
        {s.rx.filter((r) => r.status !== "dispensed").map((r) => (<div key={r.id} className="lr rx-card">
          <div className="rx-head"><div className="rx-person"><Avatar name={r.patient} /><div><b>{r.patient}</b>{r.interim && <span className="muted">Tests still running</span>}</div></div><span className={"st rx-status" + (r.status === "substitute" ? " warn" : "")}>{RX_STATUS[r.status]}</span></div>
          <div className="rx-items">{r.items.map((i, k) => (<div key={k} style={{ marginTop: k ? 10 : 0 }}><b>{i.drug}</b><div className="muted">{i.how}</div></div>))}</div>
          <AttachmentList attachments={r.attachments} />
          <div className="rx-actions">
            {r.status === "sent" && <button className="btn sm" onClick={() => dispatch({ type: "rx~", id: r.id, patch: { status: "accepted" } })}>Accept as written</button>}
            {r.status === "substitute" && <button className="btn sm" onClick={() => dispatch({ type: "rx~", id: r.id, patch: { status: "accepted" } })}>Doctor agreed</button>}
            {r.status === "accepted" && <button className="btn sm" onClick={() => dispatch({ type: "rx~", id: r.id, patch: { status: "dispensed" } })}>Mark dispensed</button>}
            <button className="btn sm line" onClick={() => { setSel(r.id); setSec("msgs"); }}>Chat with doctor</button>
          </div>
          {r.status !== "accepted" && <div className="send rx-propose"><input className="in" placeholder="Suggest a substitute" aria-label="Substitute" value={sub[r.id] || ""} onChange={(e) => setSub({ ...sub, [r.id]: e.target.value })} /><button className="btn sm line" disabled={!sub[r.id]?.trim()} onClick={() => propose(r)}>Propose</button></div>}
        </div>))}
      </>)}
      {sec === "msgs" && <Messages s={s} dispatch={dispatch} me="pharmacy" sel={sel} setSel={setSel} />}
      {sec === "done" && (<>{s.rx.filter((r) => r.status === "dispensed").map((r) => (<div key={r.id} className="lr"><div><b>{r.patient}</b>{r.items.map((i, k) => (<div key={k} className="muted">{i.drug}</div>))}</div><span className="st ok">Dispensed</span></div>))}{!s.rx.some((r) => r.status === "dispensed") && <div className="empty">Dispensed prescriptions are kept here.</div>}</>)}
      {sec === "stock" && (<>
        {s.stock.map((x) => (<div key={x.drug} className="lr"><div><b>{x.drug}</b>{x.qty < 10 && <span className="st warn">Low</span>}</div><div className="step"><button aria-label="Decrease" onClick={() => dispatch({ type: "stock~", drug: x.drug, d: -1 })}>−</button><b>{x.qty}</b><button aria-label="Increase" onClick={() => dispatch({ type: "stock~", drug: x.drug, d: 1 })}>+</button></div></div>))}
        <div className="send" style={{ marginTop: 16 }} onKeyDown={(e) => { if (e.key === "Enter" && e.target.tagName === "INPUT") ((e) => { e.preventDefault(); dispatch({ type: "stock+", drug: nd.trim() }); setNd(""); })(e); }}><input className="in" placeholder="Add a drug" aria-label="New drug" value={nd} onChange={(e) => setNd(e.target.value)} /><button onClick={(e) => { e.preventDefault(); dispatch({ type: "stock+", drug: nd.trim() }); setNd(""); }} className="btn sm" disabled={!nd.trim()}>Add</button></div>
      </>)}
    </>
  );
}
