import { Fragment, useEffect, useRef, useState } from "react";
import { STATUS } from "../data/config.js";
import { Avatar, DashboardHero, Field, Icon, Messages, Metrics, MiniBarChart, sentence, Sheet, Tasks } from "../components/ui.jsx";
import { AttachmentList } from "../components/Attachments.jsx";

export default function Lab({ sec, s, dispatch, setSec, setBadges, actionError }) {
  const [c, setC] = useState({ o: "", p: "" }); const [err, setErr] = useState(""); const [ok, setOk] = useState(null);
  const [ent, setEnt] = useState(null); const [vals, setVals] = useState({}); const [spend, setSpend] = useState({}); const [resultErr, setResultErr] = useState(""); const [q, setQ] = useState(""); const [nt, setNt] = useState(""); const [catalogueDrafts, setCatalogueDrafts] = useState({}); const [declineReasons, setDeclineReasons] = useState({});
  const [busyActions, setBusyActions] = useState(new Set()); const busyRef = useRef(new Set()); const [labCatalogueQuery, setLabCatalogueQuery] = useState(""); const [labImportBusy, setLabImportBusy] = useState(false); const [labImportMessage, setLabImportMessage] = useState("");
  const [sel, setSel] = useState(null);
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
  useEffect(() => setBadges({ queue: open }), [open]);
  const verify = async (e) => {
    e.preventDefault();
    setOk(null);
    setErr("");
    const requestCode = c.o.trim().toUpperCase();
    const patientCode = c.p.trim().toUpperCase();
    if (!requestCode || !patientCode) {
      setErr("Enter both codes.");
      return;
    }
    const saved = await runAction("verify", { type: "order:verify", requestCode, patientCode });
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
  const Card = ({ o, children }) => (<article className="lab-workflow-card">
    <div className="lab-workflow-card-head"><div className="lab-workflow-person"><Avatar name={o.patient} /><div><span className="eyebrow">LAB REQUEST</span><b>{o.patient}</b><span className="code">{o.orderCode}</span></div></div>{o.urgent && <span className="st warn">Urgent</span>}</div>
    <div className="lab-workflow-tests"><span className="eyebrow">REQUESTED TESTS</span><p>{o.tests.join(", ")}</p></div>
    {o.notes && <div className="cd-note"><Icon n="doc" s={15} /><span>{o.notes}</span></div>}
    <AttachmentList attachments={o.attachments} />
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
        {urgent.length > 0 && <><h2 className="serif sec">Urgent first</h2><Tasks list={urgent.map((o) => ({ k: o.id, t: o.patient, d: o.tests.join(", "), a: "Open queue", f: () => setSec("queue") }))} /></>}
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
        {ok && <p className="lab-verification-success" role="status"><Icon n="check" s={16} />Patient verified. The request is in the lab queue.</p>}
      </div>)}
      {sec === "queue" && (<div className="board lab-queue-board">
        <div className="col lab-incoming-col"><h3>New requests <span>{by("sent").length}</span></h3>{by("sent").map((o) => (<Card key={o.id} o={o}><div className="lab-request-review"><label className="field"><span className="lbl">Decline reason</span><input className="in" maxLength={500} value={declineReasons[o.id] || ""} onChange={(event) => setDeclineReasons((current) => ({ ...current, [o.id]: event.target.value }))} placeholder="Required only when declining" /></label><div className="acts"><button className="btn sm line" disabled={!declineReasons[o.id]?.trim() || busyActions.has(`review:${o.id}`)} onClick={() => runAction(`review:${o.id}`, { type: "order:review", id: o.id, accept: false, reason: declineReasons[o.id] })}>{busyActions.has(`review:${o.id}`) ? "Saving…" : "Decline"}</button><button className="btn sm" disabled={busyActions.has(`review:${o.id}`)} onClick={() => runAction(`review:${o.id}`, { type: "order:review", id: o.id, accept: true })}>{busyActions.has(`review:${o.id}`) ? "Saving…" : "Accept request"}</button></div></div></Card>))}{!by("sent").length && <div className="empty">New doctor requests appear here.</div>}</div>
        <div className="col"><h3>Accepted · verify patient <span>{by("accepted").length}</span></h3>{by("accepted").map((o) => <Card key={o.id} o={o}><p className="note">Request accepted. Verify the patient codes when they arrive.</p></Card>)}{!by("accepted").length && <div className="empty">Accepted requests waiting for patient verification.</div>}</div>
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
        <div className="catalogue-toolbar">
          <div className="srch"><Icon n="search" /><input className="in" placeholder="Search test catalogue" aria-label="Search test catalogue" value={labCatalogueQuery} onChange={(event) => setLabCatalogueQuery(event.target.value)} /></div>
          <label className="btn sm line catalogue-import"><input type="file" accept=".csv,text/csv" onChange={async (event) => {
            const file = event.target.files?.[0];
            if (!file) return;
            setLabImportBusy(true); setLabImportMessage("");
            try {
              const text = await file.text();
              const rows = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
              const parsed = rows.slice(rows[0]?.toLowerCase().includes("test") ? 1 : 0).map((line) => {
                const [test, price = "", hours = ""] = line.split(',').map((value) => value.trim().replace(/^"|"$/g, ""));
                return { test, price: Number(price.replace(/[^0-9]/g,"")) || 0, hours: Number(hours.replace(/[^0-9]/g,"")) || 1 };
              }).filter((item) => item.test);
              for (const item of parsed) await runAction(`catalogue:import:${item.test}`, { type: "cat+", test: item.test, price: item.price, hours: item.hours, active: true });
              setLabImportMessage(`${parsed.length} catalogue item${parsed.length === 1 ? "" : "s"} processed`);
            } catch (error) {
              setLabImportMessage(error.message || "The CSV could not be imported.");
            } finally {
              setLabImportBusy(false); event.target.value = "";
            }
          }} />{labImportBusy ? "Importing…" : "Import CSV"}</label>
        </div>
        {labImportMessage && <p className="catalogue-import-message" role="status">{labImportMessage}</p>}
        <div className="cat-table-head"><span>Test name</span><span>Price (₦)</span><span>Hours</span><span /></div>
        {s.catalogue.filter((t) => t.test.toLowerCase().includes(labCatalogueQuery.trim().toLowerCase())).map((t) => {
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
      {sec === "msgs" && <Messages s={s} dispatch={dispatch} me="lab" sel={sel} setSel={setSel} />}
      {entO && (
        <Sheet title="Enter lab results" onClose={() => { setEnt(null); setResultErr(""); }} className="lab-results-sheet">
          <div className="lab-result-content">
            <div className="lab-result-patient">
              <span className="eyebrow">PATIENT</span>
              <b>{entO.patient}</b>
              <span className="code">{entO.orderCode}</span>
            </div>
            <section className="workflow-section">
              <div className="workflow-section-heading"><span className="eyebrow">RESULTS</span><b>Enter each requested test</b><small>Results will be shared securely with the ordering doctor.</small></div>
              {entO.tests.map((test) => (
                <Field key={test} label={test}>
                  <input className="in" placeholder="Result and unit" value={vals[entO.id + test] || ""} onChange={(event) => setVals({ ...vals, [entO.id + test]: event.target.value })} />
                </Field>
              ))}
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
