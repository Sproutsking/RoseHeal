import { Fragment, useEffect, useRef, useState } from "react";
import { STATUS } from "../data/config.js";
import { Avatar, DashboardHero, Field, Icon, Messages, Metrics, MiniBarChart, sentence, Sheet, Tasks } from "../components/ui.jsx";
import { AttachmentList, CareTimeline } from "../components/Attachments.jsx";

export default function Lab({ sec, s, dispatch, setSec, setBadges }) {
  const [c, setC] = useState({ o: "", p: "" }); const [err, setErr] = useState(""); const [ok, setOk] = useState(null);
  const [ent, setEnt] = useState(null); const [vals, setVals] = useState({}); const [spend, setSpend] = useState({}); const [resultErr, setResultErr] = useState(""); const [q, setQ] = useState(""); const [nt, setNt] = useState(""); const [catalogueDrafts, setCatalogueDrafts] = useState({});
  const [focusEntryId, setFocusEntryId] = useState(null);
  const [busyActions, setBusyActions] = useState(new Set()); const busyRef = useRef(new Set());
  const [sel, setSel] = useState(() => s.conversations?.[0]?.id ?? null);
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
  const openTimeline = (entryId) => {
    const entry = s.careTimeline.find((timelineEntry) => timelineEntry.id === entryId);
    if (!entry || !s.orders.some((order) => order.caseId === entry.caseId)) return;
    setFocusEntryId(entryId);
    setSec("queue");
  };
  const open = by("verified").length + by("processing").length;
  useEffect(() => setBadges({ queue: open }), [open]);
  const verify = async (e) => {
    e.preventDefault();
    setOk(null);
    setErr("");
    const saved = await runAction("verify", { type: "order:verify", requestCode: c.o.trim().toUpperCase(), patientCode: c.p.trim().toUpperCase() });
    if (saved) { setErr(""); setOk(true); setC({ o: "", p: "" }); }
  };
  const release = async (o) => {
    const results = o.tests.map((test) => ({ t: test, v: vals[o.id + test]?.trim() || "" }));
    const amount = Number(spend[o.id]);
    if (results.some((result) => !result.v)) {
      setResultErr("Enter a result for every requested test.");
      return;
    }
    if (!Number.isInteger(amount) || amount <= 0) {
      setResultErr("Enter the patient spend amount in whole naira.");
      return;
    }
    setResultErr("");
    if (await runAction(`release:${o.id}`, { type: "order~", id: o.id, patch: { status: "ready", results, amount } })) setEnt(null);
  };
  const Card = ({ o, children }) => (<article className="cd">
    <div className="cd-head"><Avatar name={o.patient} /><div className="cd-patient"><b>{o.patient}</b><span className="code">{o.orderCode}</span></div>{o.urgent && <span className="st warn">Urgent</span>}</div>
    <div className="cd-tests"><span className="eyebrow">REQUESTED TESTS</span><p>{o.tests.join(", ")}</p></div>
    {o.notes && <div className="cd-note"><Icon n="doc" s={15} /><span>{o.notes}</span></div>}
    <AttachmentList attachments={o.attachments} />
    <CareTimeline entries={o.timeline} caseId={o.caseId} dispatch={dispatch} focusEntryId={focusEntryId} />
    {children}
  </article>);
  const entO = s.orders.find((o) => o.id === ent);
  const urgent = s.orders.filter((o) => o.urgent && (o.status === "verified" || o.status === "processing"));
  const results = by("ready").filter((o) => o.patient.toLowerCase().includes(q.toLowerCase()));
  const saveCatalogue = async (test, draft) => {
    if (await runAction(`catalogue:${test.id}`, { type: "cat~", test: test.test, patch: { price: Number(draft.price), hrs: Number(draft.hrs) } })) {
      setCatalogueDrafts((current) => {
        const next = { ...current };
        delete next[test.id];
        return next;
      });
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
        <article className="partner-chart-card">
          <div className="partner-chart-heading"><div><span className="eyebrow">LAB WORKFLOW</span><h3>Request movement</h3></div><span>{s.orders.length} total</span></div>
          <MiniBarChart label="Lab request status" compact items={[
            { label: "Verified", value: by("verified").length, color: "#168f84" },
            { label: "Processing", value: by("processing").length, color: "#36b9a9" },
            { label: "Released", value: by("ready").length, color: "#705cf4" },
          ]} />
        </article>
        {urgent.length > 0 && <><h2 className="serif sec">Urgent first</h2><Tasks list={urgent.map((o) => ({ k: o.id, t: o.patient, d: o.tests.join(", "), a: "Open queue", f: () => setSec("queue") }))} /></>}
      </>)}
      {sec === "verify" && (<div className="verify">
        <h2 className="serif big">Enter both codes</h2>
        <div onKeyDown={(e) => { if (e.key === "Enter" && e.target.tagName === "INPUT") (verify)(e); }} style={{ display: "grid", gap: 12, marginTop: 28 }}>
          <input className="in" placeholder="LB-0000" aria-label="Request code" value={c.o} onChange={(e) => setC({ ...c, o: e.target.value })} />
          <input className="in" placeholder="PT-XXXX" aria-label="Patient code" value={c.p} onChange={(e) => setC({ ...c, p: e.target.value })} />
          {err && <p role="alert" className="st warn" style={{ margin: 0 }}>{err}</p>}
          <button onClick={verify} className="btn" disabled={!c.o || !c.p || busyActions.has("verify")}>{busyActions.has("verify") ? "Verifying…" : "Verify and accept"}</button>
        </div>
        {ok && <div className="cd" style={{ marginTop: 20, textAlign: "left" }}><span className="st ok">Patient verification complete. The request is now in the lab queue.</span></div>}
      </div>)}
      {sec === "queue" && (<div className="board">
        <div className="col"><h3>Ready to start <span>{by("verified").length}</span></h3>{by("verified").map((o) => (<Card key={o.id} o={o}><div className="acts"><button className="btn sm" disabled={busyActions.has(`process:${o.id}`)} onClick={() => runAction(`process:${o.id}`, { type: "order~", id: o.id, patch: { status: "processing" } })}>{busyActions.has(`process:${o.id}`) ? "Starting…" : "Start processing"}</button></div></Card>))}{!by("verified").length && <div className="empty">Verify a request to fill this.</div>}</div>
        <div className="col"><h3>Processing <span>{by("processing").length}</span></h3>{by("processing").map((o) => (<Card key={o.id} o={o}><div className="acts"><button className="btn sm" onClick={() => setEnt(o.id)}>Enter results</button></div></Card>))}{!by("processing").length && <div className="empty">Nothing running.</div>}</div>
        <div className="col"><h3>Released <span>{by("ready").length}</span></h3>{by("ready").map((o) => (<Card key={o.id} o={o}><span className="st ok">Sent to doctor</span></Card>))}{!by("ready").length && <div className="empty">Released results show here.</div>}</div>
      </div>)}
      {sec === "results" && (<>
        <div className="ph"><div className="srch"><Icon n="search" /><input className="in" placeholder="Search results" aria-label="Search results" value={q} onChange={(e) => setQ(e.target.value)} /></div></div>
        {results.map((o) => (<article key={o.id} className="lr result-card"><div className="result-head"><div><span className="eyebrow">PATIENT RESULT</span><b>{o.patient}</b></div><span className="code">{o.orderCode}</span></div><div className="res">{o.results.map((r) => <Fragment key={r.t}><span>{r.t}</span><b>{r.v}</b></Fragment>)}</div></article>))}
        {results.length === 0 && <div className="empty">{q ? `No released results match “${q}”.` : "Released results are kept here."}</div>}
      </>)}
      {sec === "tests" && (<>
        <div className="cat-table-head"><span>Test name</span><span>Price (₦)</span><span>Hours</span><span /></div>
        {s.catalogue.map((t) => {
          const draft = catalogueDrafts[t.id] || { price: String(t.price), hrs: String(t.hrs) };
          const changed = Number(draft.price) !== Number(t.price) || Number(draft.hrs) !== Number(t.hrs);
          return <form key={t.id} className="cat" onSubmit={(event) => { event.preventDefault(); saveCatalogue(t, draft); }}>
            <b>{t.test}</b>
            <input className="in" aria-label={t.test + " price"} value={draft.price} inputMode="numeric" onChange={(event) => setCatalogueDrafts((current) => ({ ...current, [t.id]: { ...draft, price: event.target.value.replace(/\D/g, "") } }))} />
            <input className="in" aria-label={t.test + " hours"} value={draft.hrs} inputMode="numeric" onChange={(event) => setCatalogueDrafts((current) => ({ ...current, [t.id]: { ...draft, hrs: event.target.value.replace(/\D/g, "") } }))} />
            <button type="submit" className="btn sm line" disabled={!changed || !Number(draft.hrs) || busyActions.has(`catalogue:${t.id}`)}>{busyActions.has(`catalogue:${t.id}`) ? "Saving…" : "Save"}</button>
          </form>;
        })}
        <p className="note">₦ price · hours</p>
        <form className="send" style={{ marginTop: 12 }} onSubmit={async (event) => {
          event.preventDefault();
          const test = nt.trim();
          if (!test || busyActions.has("catalogue:add")) return;
          if (await runAction("catalogue:add", { type: "cat+", test })) setNt("");
        }}><input className="in" placeholder="Add a test" aria-label="New test" value={nt} onChange={(event) => setNt(event.target.value)} /><button type="submit" className="btn sm" disabled={!nt.trim() || busyActions.has("catalogue:add")}>{busyActions.has("catalogue:add") ? "Adding…" : "Add"}</button></form>
      </>)}
      {sec === "msgs" && <Messages s={s} dispatch={dispatch} me="lab" sel={sel} setSel={setSel} onOpenTimeline={openTimeline} />}
      {entO && (<Sheet title={entO.patient} onClose={() => { setEnt(null); setResultErr(""); }}><p className="note">Enter the result and unit for each requested test. Results are shared with the ordering doctor.</p>{entO.tests.map((t) => (<Field key={t} label={t}><input className="in" placeholder="Result and unit" value={vals[entO.id + t] || ""} onChange={(e) => setVals({ ...vals, [entO.id + t]: e.target.value })} /></Field>))}<Field label="Patient spend (₦)"><input className="in" type="number" min="1" step="1" inputMode="numeric" value={spend[entO.id] || ""} onChange={(event) => setSpend({ ...spend, [entO.id]: event.target.value })} /></Field><p className="note">The configured doctor earning percentage is applied after the result is released.</p>{resultErr && <p className="attachment-error" role="alert">{resultErr}</p>}<div className="acts"><button className="btn" disabled={busyActions.has(`release:${entO.id}`)} onClick={() => release(entO)}>{busyActions.has(`release:${entO.id}`) ? "Sending results…" : "Send to doctor"}</button></div></Sheet>)}
    </>
  );
}
