import { useEffect, useState } from "react";
import { ALNUM, now, rand, RX_STATUS, STATUS, STEPS, stageOf } from "../data/config.js";
import { Avatar, DashboardHero, Field, Icon, Journey, Messages, Metrics, sentence, Sheet, Tasks } from "../components/ui.jsx";
import { AttachmentList, AttachmentPicker } from "../components/Attachments.jsx";

function CaseRow({ o, s, open }) {
  const n = stageOf(o, s);
  return (<button className="cs" onClick={open}><div className="cs-head"><Avatar name={o.patient} /><div className="cs-info"><div className="nm">{o.patient}</div>{o.age && <span className="muted cs-age">{o.age} years old</span>}<span className="muted cs-tests">{o.tests.join(", ")}</span></div></div><div className="cs-status">{o.urgent && <span className="st warn">Urgent</span>}<span className={"st" + (n >= 3 ? " ok" : "")}>{STEPS[n]}</span></div><Journey n={n} /></button>);
}
function NewRequest({ s, user, dispatch, onClose }) {
  const [f, setF] = useState({ name: "", age: "", notes: "", tests: [], attachments: [], urgent: false }); const [made, setMade] = useState(null);
  const tog = (t) => setF((x) => ({ ...x, tests: x.tests.includes(t) ? x.tests.filter((y) => y !== t) : [...x.tests, t] }));
  const send = async (e) => { e.preventDefault(); const o = { id: rand(ALNUM, 6), orderCode: "LB-" + rand("0123456789", 8), patientCode: "PT-" + rand(ALNUM, 8), doctor: user.id, patient: f.name.trim(), age: f.age, tests: f.tests, notes: f.notes, attachments: f.attachments, urgent: f.urgent, status: "sent", results: null, at: now() }; if (await dispatch({ type: "order+", order: o })) setMade(o); };
  if (made) return (<Sheet title="Request sent" onClose={onClose}><p className="sub">Give {made.patient} both codes.</p><div className="acts"><span className="code">{made.orderCode}</span><span className="code">{made.patientCode}</span></div><div className="acts"><button className="btn" onClick={onClose}>Done</button></div></Sheet>);
  return (
    <Sheet title="New lab request" onClose={onClose}>
      <div onKeyDown={(e) => { if (e.key === "Enter" && e.target.tagName === "INPUT") (send)(e); }}>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 90px", gap: 10 }}><Field label="Patient name"><input className="in" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field><Field label="Age"><input className="in" inputMode="numeric" value={f.age} onChange={(e) => setF({ ...f, age: e.target.value.replace(/\D/g, "").slice(0, 3) })} /></Field></div>
        <span className="lbl">Tests offered by the lab</span><div className="chips">{s.catalogue.map(({ test }) => (<button type="button" key={test} className="chip" aria-pressed={f.tests.includes(test)} onClick={() => tog(test)}>{test}</button>))}</div>
        {!s.catalogue.length && <p className="note">The lab has not published its test catalogue yet.</p>}
        <Field label="Clinical notes"><textarea className="in" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} placeholder="Symptoms, history" /></Field>
        <AttachmentPicker attachments={f.attachments} onChange={(attachments) => setF((current) => ({ ...current, attachments }))} />
        <label style={{ display: "flex", gap: 10, alignItems: "center", marginTop: 16 }}><input type="checkbox" checked={f.urgent} onChange={(e) => setF({ ...f, urgent: e.target.checked })} /> Mark urgent</label>
        <div className="acts"><button onClick={send} className="btn" disabled={!f.name.trim() || !f.tests.length}>Send to labs</button></div>
      </div>
    </Sheet>
  );
}
function NewRx({ s, orderId, dispatch, onClose, onSent }) {
  const [oid, setOid] = useState(orderId || s.orders[0]?.id); const [items, setItems] = useState([{ drug: "", how: "" }]); const [attachments, setAttachments] = useState([]);
  const o = s.orders.find((x) => x.id === oid); const set = (i, k, v) => setItems((a) => a.map((x, j) => (j === i ? { ...x, [k]: v } : x)));
  const go = async (e) => { e.preventDefault(); if (await dispatch({ type: "rx+", rx: { id: rand(ALNUM, 6), orderId: o.id, patient: o.patient, items, attachments, interim: o.status !== "ready", status: "sent", note: "", chat: [] } })) onSent(); };
  return (
    <Sheet title="New prescription" onClose={onClose}>
      <div onKeyDown={(e) => { if (e.key === "Enter" && e.target.tagName === "INPUT") (go)(e); }}>
        <Field label="Patient"><select className="in" value={oid} onChange={(e) => setOid(e.target.value)} disabled={!!orderId}>{s.orders.map((x) => (<option key={x.id} value={x.id}>{x.patient} · {STATUS[x.status]}</option>))}</select></Field>
        {o && o.status !== "ready" && <p className="note">Tests still running. Sent as interim treatment.</p>}
        {items.map((it, i) => (<div key={i} style={{ display: "grid", gap: 8, marginTop: 14 }}><input className="in" placeholder="Drug and strength" aria-label="Drug" value={it.drug} onChange={(e) => set(i, "drug", e.target.value)} /><input className="in" placeholder="How to take it" aria-label="Instructions" value={it.how} onChange={(e) => set(i, "how", e.target.value)} /></div>))}
        <AttachmentPicker attachments={attachments} onChange={setAttachments} />
        <div className="acts"><button type="button" className="btn sm line" onClick={() => setItems([...items, { drug: "", how: "" }])}>Add drug</button><button onClick={go} className="btn" disabled={!o || !items.every((i) => i.drug.trim() && i.how.trim())}>Send to pharmacy</button></div>
      </div>
    </Sheet>
  );
}
function CaseSheet({ o, s, onClose, prescribe, chat }) {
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
      {rx.length > 0 && <><h2 className="serif sp" style={{ fontSize: 22, margin: "28px 0 0" }}>Prescribed</h2>{rx.map((r) => (<div key={r.id} className="lr"><div>{r.items.map((i, k) => (<div key={k}><b>{i.drug}</b><div className="muted">{i.how}</div></div>))}<AttachmentList attachments={r.attachments} /></div><span className="st">{RX_STATUS[r.status]}</span></div>))}</>}
      <div className="acts"><button className="btn" onClick={prescribe}>{o.status === "ready" ? "Prescribe" : "Give treatment now"}</button>{rx.length > 0 && <button className="btn line" onClick={() => chat(rx[0].id)}>Open chat</button>}</div>
    </Sheet>
  );
}
export default function Doctor({ sec, s, dispatch, user, setSec, setBadges }) {
  const [sheet, setSheet] = useState(null); const [sel, setSel] = useState(() => s.rx[0]?.id ?? null); const [q, setQ] = useState(""); const [flt, setFlt] = useState("all");
  const chat = (id) => { setSheet(null); setSel(id); setSec("msgs"); };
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
        <DashboardHero icon="steth" caption="Your patient cases, results and prescriptions in one coordinated workspace.">{sentence(tasks.length, "thing needs you.", "things need you.", "You’re all caught up.")}</DashboardHero>
        <Tasks list={tasks} />
        <Metrics items={[
          { value: s.orders.filter((o) => o.status !== "ready").length, label: "Tests in progress", detail: "Across active cases", icon: "flask" },
          { value: s.orders.filter((o) => o.status === "ready").length, label: "Results back", detail: "Ready for review", icon: "doc" },
          { value: s.rx.filter((r) => r.status !== "dispensed").length, label: "With pharmacy", detail: "Prescriptions in care", icon: "pill" },
        ]} />
        <div className="section-heading cases-heading"><div><span className="eyebrow">PATIENT WORKSPACE</span><h2 className="serif">Active cases</h2></div><span className="section-total">{s.orders.length} patients</span></div>
        {s.orders.slice(0, 4).map((o) => <CaseRow key={o.id} o={o} s={s} open={() => setSheet({ k: "case", id: o.id })} />)}
      </>)}
      {sec === "patients" && (<>
        <div className="ph"><div className="srch"><Icon n="search" /><input className="in" placeholder="Search patients" aria-label="Search patients" value={q} onChange={(e) => setQ(e.target.value)} /></div><button className="btn" onClick={() => setSheet({ k: "new" })}>New request</button></div>
        {cases.length === 0 && <div className="empty">No patient matches “{q}”.</div>}{cases.map((o) => <CaseRow key={o.id} o={o} s={s} open={() => setSheet({ k: "case", id: o.id })} />)}
      </>)}
      {sec === "requests" && (<>
        <div className="ph"><div className="seg">{[["all", "All"], ["active", "In progress"], ["ready", "Results back"]].map(([k, l]) => (<button key={k} aria-pressed={flt === k} onClick={() => setFlt(k)}>{l}</button>))}</div><button className="btn" onClick={() => setSheet({ k: "new" })}>New request</button></div>
        {reqs.length === 0 && <div className="empty">Nothing here yet.</div>}
        {reqs.map((o) => (<div key={o.id} className="lr"><div><b>{o.patient}</b>{o.urgent && <span className="st warn">Urgent</span>}<div className="muted">{o.tests.join(", ")}</div><div className="acts" style={{ margin: "8px 0 0" }}><span className="code">{o.orderCode}</span><span className="code">{o.patientCode}</span></div></div><div style={{ textAlign: "right" }}><div className={"st" + (o.status === "ready" ? " ok" : "")}>{STATUS[o.status]}</div><button className="btn sm line" style={{ marginTop: 8 }} onClick={() => setSheet({ k: "case", id: o.id })}>Open</button></div></div>))}
      </>)}
      {sec === "rx" && (<>
        <div className="ph"><span /><button className="btn" onClick={() => setSheet({ k: "rx" })}>New prescription</button></div>
        {s.rx.length === 0 && <div className="empty">Prescriptions you send appear here.</div>}
        {s.rx.map((r) => (<div key={r.id} className="lr"><div><b>{r.patient}</b>{r.interim && <span className="muted"> · while tests run</span>}{r.items.map((i, k) => (<div key={k} className="muted">{i.drug} — {i.how}</div>))}{r.status === "substitute" && <p className="note">Pharmacy proposed: {r.note}</p>}<AttachmentList attachments={r.attachments} /></div><div style={{ textAlign: "right" }}><div className={"st" + (r.status === "dispensed" ? " ok" : r.status === "substitute" ? " warn" : "")}>{RX_STATUS[r.status]}</div>{r.status === "substitute" && <button className="btn sm" style={{ marginTop: 8 }} onClick={() => dispatch({ type: "rx:approve", id: r.id })}>Approve substitute</button>}<button className="btn sm line" style={{ marginTop: 8 }} onClick={() => chat(r.id)}>Chat</button></div></div>))}
      </>)}
      {sec === "msgs" && <Messages s={s} dispatch={dispatch} me="doctor" sel={sel} setSel={setSel} />}
      {sheet?.k === "new" && <NewRequest s={s} user={user} dispatch={dispatch} onClose={() => setSheet(null)} />}
      {sheet?.k === "rx" && <NewRx s={s} orderId={sheet.id} dispatch={dispatch} onClose={() => setSheet(null)} onSent={() => { setSheet(null); setSec("rx"); }} />}
      {caseO && <CaseSheet o={caseO} s={s} onClose={() => setSheet(null)} chat={chat} prescribe={() => setSheet({ k: "rx", id: caseO.id })} />}
    </>
  );
}
