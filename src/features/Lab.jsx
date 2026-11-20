import { Fragment, useEffect, useState } from "react";
import { STATUS } from "../data/config.js";
import { Avatar, DashboardHero, Field, Icon, Metrics, sentence, Sheet, Tasks } from "../components/ui.jsx";
import { AttachmentList } from "../components/Attachments.jsx";

export default function Lab({ sec, s, dispatch, setSec, setBadges }) {
  const [c, setC] = useState({ o: "", p: "" }); const [err, setErr] = useState(""); const [ok, setOk] = useState(null);
  const [ent, setEnt] = useState(null); const [vals, setVals] = useState({}); const [q, setQ] = useState(""); const [nt, setNt] = useState("");
  const by = (st) => s.orders.filter((o) => o.status === st);
  const open = by("verified").length + by("processing").length;
  useEffect(() => setBadges({ queue: open }), [open]);
  const verify = (e) => {
    e.preventDefault(); const hit = s.orders.find((o) => o.orderCode === c.o.trim().toUpperCase() && o.patientCode === c.p.trim().toUpperCase());
    if (!hit) return setErr("Codes don’t match. Check both with the patient.");
    if (hit.status !== "sent") return setErr("This request was already verified.");
    dispatch({ type: "order~", id: hit.id, patch: { status: "verified" } }); setErr(""); setOk(hit); setC({ o: "", p: "" });
  };
  const release = (o) => { dispatch({ type: "order~", id: o.id, patch: { status: "ready", results: o.tests.map((t) => ({ t, v: vals[o.id + t] || "—" })) } }); setEnt(null); };
  const Card = ({ o, children }) => (<article className="cd">
    <div className="cd-head"><Avatar name={o.patient} /><div className="cd-patient"><b>{o.patient}</b><span className="code">{o.orderCode}</span></div>{o.urgent && <span className="st warn">Urgent</span>}</div>
    <div className="cd-tests"><span className="eyebrow">REQUESTED TESTS</span><p>{o.tests.join(", ")}</p></div>
    {o.notes && <div className="cd-note"><Icon n="doc" s={15} /><span>{o.notes}</span></div>}
    <AttachmentList attachments={o.attachments} />
    {children}
  </article>);
  const entO = s.orders.find((o) => o.id === ent);
  const urgent = s.orders.filter((o) => o.urgent && (o.status === "verified" || o.status === "processing"));
  const results = by("ready").filter((o) => o.patient.toLowerCase().includes(q.toLowerCase()));
  return (
    <>
      {sec === "home" && (<>
        <DashboardHero icon="flask" caption="Accept requests, move work forward and release verified results.">{sentence(open, "request is in your queue.", "requests are in your queue.", "Your queue is clear.")}</DashboardHero>
        <Metrics items={[
          { value: by("verified").length, label: "Ready to start", detail: "Verified requests", icon: "scan" },
          { value: by("processing").length, label: "Processing", detail: "Tests underway", icon: "flask" },
          { value: by("ready").length, label: "Results released", detail: "Shared with doctors", icon: "doc" },
        ]} />
        {urgent.length > 0 && <><h2 className="serif sec">Urgent first</h2><Tasks list={urgent.map((o) => ({ k: o.id, t: o.patient, d: o.tests.join(", "), a: "Open queue", f: () => setSec("queue") }))} /></>}
      </>)}
      {sec === "verify" && (<div className="verify">
        <h2 className="serif big">Enter both codes</h2>
        <div onKeyDown={(e) => { if (e.key === "Enter" && e.target.tagName === "INPUT") (verify)(e); }} style={{ display: "grid", gap: 12, marginTop: 28 }}>
          <input className="in" placeholder="LB-0000" aria-label="Request code" value={c.o} onChange={(e) => setC({ ...c, o: e.target.value })} />
          <input className="in" placeholder="PT-XXXX" aria-label="Patient code" value={c.p} onChange={(e) => setC({ ...c, p: e.target.value })} />
          {err && <p role="alert" className="st warn" style={{ margin: 0 }}>{err}</p>}
          <button onClick={verify} className="btn" disabled={!c.o || !c.p}>Verify and accept</button>
        </div>
        {ok && <div className="cd" style={{ marginTop: 20, textAlign: "left" }}><span className="st ok">Verified. The patient can leave.</span><div><b>{ok.patient}</b></div><div className="muted">{ok.tests.join(", ")}</div></div>}
      </div>)}
      {sec === "queue" && (<div className="board">
        <div className="col"><h3>Ready to start <span>{by("verified").length}</span></h3>{by("verified").map((o) => (<Card key={o.id} o={o}><div className="acts"><button className="btn sm" onClick={() => dispatch({ type: "order~", id: o.id, patch: { status: "processing" } })}>Start processing</button></div></Card>))}{!by("verified").length && <div className="empty">Verify a request to fill this.</div>}</div>
        <div className="col"><h3>Processing <span>{by("processing").length}</span></h3>{by("processing").map((o) => (<Card key={o.id} o={o}><div className="acts"><button className="btn sm" onClick={() => setEnt(o.id)}>Enter results</button></div></Card>))}{!by("processing").length && <div className="empty">Nothing running.</div>}</div>
        <div className="col"><h3>Released <span>{by("ready").length}</span></h3>{by("ready").map((o) => (<Card key={o.id} o={o}><span className="st ok">Sent to doctor</span></Card>))}{!by("ready").length && <div className="empty">Released results show here.</div>}</div>
      </div>)}
      {sec === "results" && (<>
        <div className="ph"><div className="srch"><Icon n="search" /><input className="in" placeholder="Search results" aria-label="Search results" value={q} onChange={(e) => setQ(e.target.value)} /></div></div>
        {results.map((o) => (<article key={o.id} className="lr result-card"><div className="result-head"><div><span className="eyebrow">PATIENT RESULT</span><b>{o.patient}</b></div><span className="code">{o.orderCode}</span></div><div className="res">{o.results.map((r) => <Fragment key={r.t}><span>{r.t}</span><b>{r.v}</b></Fragment>)}</div></article>))}
        {results.length === 0 && <div className="empty">{q ? `No released results match “${q}”.` : "Released results are kept here."}</div>}
      </>)}
      {sec === "tests" && (<>
        <div className="cat-table-head"><span>Test name</span><span>Price (₦)</span><span>Hours</span></div>
        {s.catalogue.map((t) => (<div key={t.test} className="cat"><b>{t.test}</b><input className="in" aria-label={t.test + " price"} value={t.price} inputMode="numeric" onChange={(e) => dispatch({ type: "cat~", test: t.test, patch: { price: +e.target.value.replace(/\D/g, "") } })} /><input className="in" aria-label={t.test + " hours"} value={t.hrs} inputMode="numeric" onChange={(e) => dispatch({ type: "cat~", test: t.test, patch: { hrs: +e.target.value.replace(/\D/g, "") } })} /></div>))}
        <p className="note">₦ price · hours</p>
        <div className="send" style={{ marginTop: 12 }} onKeyDown={(e) => { if (e.key === "Enter" && e.target.tagName === "INPUT") ((e) => { e.preventDefault(); dispatch({ type: "cat+", test: nt.trim() }); setNt(""); })(e); }}><input className="in" placeholder="Add a test" aria-label="New test" value={nt} onChange={(e) => setNt(e.target.value)} /><button onClick={(e) => { e.preventDefault(); dispatch({ type: "cat+", test: nt.trim() }); setNt(""); }} className="btn sm" disabled={!nt.trim()}>Add</button></div>
      </>)}
      {entO && (<Sheet title={entO.patient} onClose={() => setEnt(null)}>{entO.tests.map((t) => (<Field key={t} label={t}><input className="in" placeholder="Result and unit" value={vals[entO.id + t] || ""} onChange={(e) => setVals({ ...vals, [entO.id + t]: e.target.value })} /></Field>))}<div className="acts"><button className="btn" onClick={() => release(entO)}>Send to doctor</button></div></Sheet>)}
    </>
  );
}
