import { useState, useReducer, useMemo, useEffect, useRef } from "react";

/* ==========================================================================
   CARELINK — pilot build v2
   Doctor · Lab · Pharmacy, one app, one shell.
   Navigation: sidebar (laptop/desktop) · icon rail (tablet) · 5-item bottom
   bar (phone). Profile + theme live in the header, never in the nav.
   Screens: min 320px · phone <640 · tablet 640–1023 · laptop 1024–1439 ·
   desktop 1440+ (content capped so ultra-wide never stretches).
   All data is in-memory and seeded so every screen has something real.
   ========================================================================== */

/* ---------- ROLES (pilot) -------------------------------------------------
   To switch on a new practice: add it here, add its NAVS entry, add its
   screen to SCREENS. The shell, header, profile and chat are shared. */
const ROLES = [
  { key: "doctor", label: "Doctor", line: "Request tests. Prescribe. No hospital needed.", idLabel: "Doctor ID", hint: "e.g. MDCN-48213", name: "Dr. Adaeze Okafor", icon: "steth" },
  { key: "lab", label: "Lab", line: "Verify codes. Run tests. Send results.", idLabel: "Lab licence ID", hint: "e.g. LAB-0091", name: "Medlab Diagnostics", icon: "flask" },
  { key: "pharmacy", label: "Pharmacy", line: "Receive prescriptions. Settle substitutes.", idLabel: "Pharmacy licence ID", hint: "e.g. PCN-7720", name: "Greenleaf Pharmacy", icon: "pill" },
];
/* FUTURE ROLES — switch on after the pilot ----------------------------------
  nurse      Sees nearby patient signals on a radar, accepts, gives first response,
             hands off to the nearest lab or hospital.
  radiology  Scans and imaging reports.      dentist  Dental consults and referrals.
  agent      Collects samples at home, delivers to lab.
  patient    Goes online, raises a signal, tracks their own case.
  Also planned: licence verification against regulators, geo-radius broadcast,
  pickup tracking, multi-user staff accounts per lab / pharmacy.
------------------------------------------------------------------------------- */

/* Five items max per role, so the phone bar stays clean. */
const NAVS = {
  doctor: [
    { k: "home", l: "Home", m: "Home", i: "home" }, { k: "patients", l: "Patients", m: "Patients", i: "users" },
    { k: "requests", l: "Lab requests", m: "Labs", i: "flask" }, { k: "rx", l: "Prescriptions", m: "Meds", i: "pill" },
    { k: "msgs", l: "Messages", m: "Chats", i: "chat" },
  ],
  lab: [
    { k: "home", l: "Overview", m: "Home", i: "home" }, { k: "verify", l: "Verify", m: "Verify", i: "scan" },
    { k: "queue", l: "Queue", m: "Queue", i: "list" }, { k: "results", l: "Results", m: "Results", i: "doc" },
    { k: "tests", l: "Test catalogue", m: "Tests", i: "box" },
  ],
  pharmacy: [
    { k: "home", l: "Overview", m: "Home", i: "home" }, { k: "incoming", l: "Incoming", m: "New", i: "inbox" },
    { k: "msgs", l: "Conversations", m: "Chats", i: "chat" }, { k: "done", l: "Dispensed", m: "Done", i: "check" },
    { k: "stock", l: "Stock", m: "Stock", i: "box" },
  ],
};

const P = {
  home: "M3 11l9-8 9 8M5 10v10h14V10", users: "M16 19v-1a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v1M9.5 10a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7M21 19v-1a4 4 0 0 0-3-3.9M15 3.2a3.5 3.5 0 0 1 0 6.6",
  flask: "M9 3h6M10 3v6l-5 9a2 2 0 0 0 1.8 3h10.4a2 2 0 0 0 1.8-3l-5-9V3", pill: "M10.5 20.5a5 5 0 0 1-7-7l10-10a5 5 0 0 1 7 7zM8.5 8.5l7 7",
  chat: "M21 12a8 8 0 0 1-11.5 7.2L3 21l1.8-5.5A8 8 0 1 1 21 12", check: "M4 12l5 5L20 6", list: "M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01",
  doc: "M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5M9 13h6M9 17h6", box: "M21 8l-9-5-9 5v8l9 5 9-5zM3 8l9 5 9-5M12 13v8",
  scan: "M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M8 12h8", inbox: "M3 13l3-8h12l3 8v6H3zM3 13h5l1 3h6l1-3h5",
  moon: "M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5", sun: "M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10M12 1v2M12 21v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M1 12h2M21 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4",
  user: "M20 21v-1a5 5 0 0 0-5-5H9a5 5 0 0 0-5 5v1M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8", swap: "M7 4L3 8l4 4M3 8h14M17 20l4-4-4-4M21 16H7", logout: "M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9", plus: "M12 5v14M5 12h14", search: "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14M21 21l-5-5", back: "M15 5l-7 7 7 7", x: "M6 6l12 12M18 6L6 18",
  steth: "M6 3v6a4 4 0 0 0 8 0V3M10 13v2a5 5 0 0 0 10 0v-1M20 12a2 2 0 1 0 0 4 2 2 0 0 0 0-4", shield: "M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z",
};
const Icon = ({ n, s = 20 }) => (<svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={P[n]} /></svg>);

const TESTS = ["Full blood count", "Malaria parasite", "Typhoid (Widal)", "Blood glucose", "Urinalysis", "Liver function", "Kidney function", "Lipid profile", "HIV screen", "Pregnancy test", "COVID-19 antigen", "Hepatitis B"];
const AUTH = ["Google", "Apple", "Microsoft"];
const AuthIcon = ({ provider }) => {
  if (provider === "Google") return <svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#4285F4" d="M21.8 12.2c0-.7-.1-1.4-.2-2H12v3.8h5.5a4.7 4.7 0 0 1-2 3.1v2.5h3.2c1.9-1.8 3.1-4.3 3.1-7.4Z" /><path fill="#34A853" d="M12 22c2.7 0 5-.9 6.7-2.4l-3.2-2.5c-.9.6-2 1-3.5 1-2.7 0-5-1.8-5.8-4.2H3v2.6A10 10 0 0 0 12 22Z" /><path fill="#FBBC05" d="M6.2 13.9a6 6 0 0 1 0-3.8V7.5H3a10 10 0 0 0 0 9l3.2-2.6Z" /><path fill="#EA4335" d="M12 5.9c1.5 0 2.8.5 3.8 1.5l2.8-2.8C17 3 14.7 2 12 2a10 10 0 0 0-9 5.5l3.2 2.6c.8-2.4 3.1-4.2 5.8-4.2Z" /></svg>;
  if (provider === "Apple") return <svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M16.8 12.7c0-2.3 1.9-3.4 2-3.5a4.4 4.4 0 0 0-3.5-1.9c-1.5-.2-2.9.9-3.6.9-.8 0-1.9-.9-3.2-.9A4.7 4.7 0 0 0 4.6 9.7c-1.8 3.1-.5 7.7 1.3 10.2.9 1.2 1.9 2.5 3.3 2.4 1.3-.1 1.8-.8 3.3-.8 1.5 0 2 .8 3.3.8 1.4 0 2.3-1.2 3.2-2.5a10 10 0 0 0 1.5-2.9 4.3 4.3 0 0 1-2.7-4.2Zm-2.4-7c.7-.9 1.2-2.1 1.1-3.3-1.1.1-2.4.7-3.1 1.6-.7.8-1.3 2-1.1 3.2 1.2.1 2.4-.6 3.1-1.5Z" /></svg>;
  return <svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#F35325" d="M2 2h9.5v9.5H2z" /><path fill="#81BC06" d="M12.5 2H22v9.5h-9.5z" /><path fill="#05A6F0" d="M2 12.5h9.5V22H2z" /><path fill="#FFBA08" d="M12.5 12.5H22V22h-9.5z" /></svg>;
};
const STEPS = ["Requested", "At lab", "Processing", "Results", "Prescribed", "Dispensed"];
const STATUS = { sent: "Waiting for patient at lab", verified: "Verified", processing: "Processing", ready: "Results ready" };
const RX_STATUS = { sent: "Sent", accepted: "Accepted", substitute: "Substitute proposed", dispensed: "Dispensed" };
const ALNUM = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const rand = (set, n) => Array.from({ length: n }, () => set[Math.floor(Math.random() * set.length)]).join("");
const now = () => new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
const naira = (n) => "₦" + Number(n || 0).toLocaleString();
const stageOf = (o, s) => { const r = s.rx.filter((x) => x.orderId === o.id); return r.some((x) => x.status === "dispensed") ? 5 : r.length ? 4 : { sent: 0, verified: 1, processing: 2, ready: 3 }[o.status]; };

/* ---------- STORE + SEED ------------------------------------------------- */
const seed = () => ({
  orders: [
    { id: "o1", orderCode: "LB-4821", patientCode: "PT-7K2M", patient: "Amaka Obi", age: "34", tests: ["Malaria parasite", "Full blood count"], notes: "Fever 3 days, chills", urgent: false, status: "ready", results: [{ t: "Malaria parasite", v: "Positive (+2)" }, { t: "Full blood count", v: "Hb 11.2 g/dL" }], at: "09:12" },
    { id: "o2", orderCode: "LB-1096", patientCode: "PT-X4QN", patient: "Tunde Bello", age: "52", tests: ["Blood glucose", "Lipid profile", "Kidney function"], notes: "Known hypertensive, fatigue", urgent: true, status: "processing", results: null, at: "09:40" },
    { id: "o3", orderCode: "LB-5530", patientCode: "PT-9HDE", patient: "Ngozi Eze", age: "27", tests: ["Typhoid (Widal)"], notes: "", urgent: false, status: "sent", results: null, at: "10:05" },
    { id: "o4", orderCode: "LB-3377", patientCode: "PT-C2VR", patient: "Ibrahim Musa", age: "41", tests: ["Liver function", "Hepatitis B"], notes: "Jaundice", urgent: false, status: "verified", results: null, at: "10:21" },
  ],
  rx: [
    { id: "r1", orderId: "o1", patient: "Amaka Obi", items: [{ drug: "Artemether-lumefantrine 80/480mg", how: "Twice daily for 3 days with food" }], interim: false, status: "substitute", note: "Out of the 80/480 pack, have a 20/120 equivalent.", chat: [{ from: "pharmacy", text: "Out of the 80/480 pack. I have the 20/120 tablets, 4 tablets twice daily. Works?", at: "11:02" }] },
    { id: "r2", orderId: "o2", patient: "Tunde Bello", items: [{ drug: "Metformin 500mg", how: "One tablet twice daily after meals" }], interim: true, status: "accepted", note: "", chat: [] },
  ],
  stock: [{ drug: "Artemether-lumefantrine 20/120mg", qty: 42 }, { drug: "Metformin 500mg", qty: 120 }, { drug: "Amoxicillin 500mg", qty: 8 }, { drug: "Paracetamol 500mg", qty: 260 }, { drug: "Amlodipine 5mg", qty: 6 }],
  catalogue: [{ test: "Full blood count", price: 6000, hrs: 4 }, { test: "Malaria parasite", price: 2500, hrs: 1 }, { test: "Typhoid (Widal)", price: 3500, hrs: 3 }, { test: "Blood glucose", price: 1500, hrs: 1 }, { test: "Liver function", price: 9000, hrs: 8 }],
});
function reducer(s, a) {
  switch (a.type) {
    case "order+": return { ...s, orders: [a.order, ...s.orders] };
    case "order~": return { ...s, orders: s.orders.map((o) => (o.id === a.id ? { ...o, ...a.patch } : o)) };
    case "rx+": return { ...s, rx: [a.rx, ...s.rx] };
    case "rx~": return { ...s, rx: s.rx.map((r) => (r.id === a.id ? { ...r, ...a.patch } : r)) };
    case "chat": return { ...s, rx: s.rx.map((r) => (r.id === a.id ? { ...r, chat: [...r.chat, a.msg] } : r)) };
    case "stock~": return { ...s, stock: s.stock.map((x) => (x.drug === a.drug ? { ...x, qty: Math.max(0, x.qty + a.d) } : x)) };
    case "stock+": return { ...s, stock: [...s.stock, { drug: a.drug, qty: 0 }] };
    case "cat~": return { ...s, catalogue: s.catalogue.map((x) => (x.test === a.test ? { ...x, ...a.patch } : x)) };
    case "cat+": return { ...s, catalogue: [...s.catalogue, { test: a.test, price: 0, hrs: 1 }] };
    default: return s;
  }
}

/* ---------- STYLES ------------------------------------------------------- */
const CSS = `
@import url('https://fonts.googleapis.com/css2?family=Figtree:wght@400;500;600;700&family=Fraunces:opsz,wght@9..144,400;9..144,500&display=swap');
.cl{--bg:#fff;--page:#f5f5fb;--card:#fff;--bg2:#f2f2fa;--bg3:#e8e8f5;--ink:#0d0d21;--ink2:#51517a;--line:rgba(30,30,90,.09);--line2:rgba(30,30,90,.17);--ins:inset 0 1px 2px rgba(30,30,90,.06);--gb:linear-gradient(135deg,rgba(106,85,243,.8),rgba(78,134,255,.5) 45%,rgba(30,30,90,.14));--v:#5744e4;--bad:#d4323a;--tint:rgba(87,68,228,.09);--grad:linear-gradient(120deg,#6a55f3,#4e86ff);--ok:#0b8a59;--okbg:#e2f6ed;--warn:#a65d00;--warnbg:#fff0d6;--sh:inset 0 1px 0 rgba(255,255,255,.9),0 1px 2px rgba(20,20,60,.05),0 8px 18px -10px rgba(40,34,140,.18),0 24px 40px -30px rgba(40,34,140,.24);--glow:0 8px 18px -8px rgba(87,68,228,.65),inset 0 1px 0 rgba(255,255,255,.28);--aura:radial-gradient(60% 55% at 50% 0%,rgba(110,90,245,.2),rgba(80,134,255,.08) 55%,transparent 78%);--scrim:rgba(13,13,33,.36);
font-family:Figtree,system-ui,sans-serif;color:var(--ink);background:var(--bg);width:100%;min-height:100dvh;min-width:320px;font-size:16px;line-height:1.5;-webkit-font-smoothing:antialiased}
.cl[data-theme=light]{color-scheme:light}.cl[data-theme=dark]{color-scheme:dark}
.cl[data-theme=dark]{--bg:#000;--page:#000;--card:#0b0b12;--bg2:#10101a;--bg3:#1b1b29;--ink:#f7f7ff;--ink2:#acacc9;--line:rgba(190,190,255,.17);--line2:rgba(190,190,255,.3);--ins:inset 0 1px 0 rgba(255,255,255,.04);--gb:linear-gradient(135deg,rgba(160,140,255,.9),rgba(90,150,255,.55) 45%,rgba(190,190,255,.22));--v:#ab9fff;--bad:#ff7b80;--tint:rgba(171,159,255,.16);--grad:linear-gradient(120deg,#7c68fa,#4c88f6);--ok:#52deaa;--okbg:rgba(82,222,170,.14);--warn:#f4b659;--warnbg:rgba(244,182,89,.15);--sh:inset 0 1px 0 rgba(255,255,255,.07),0 14px 30px -20px rgba(124,104,250,.4);--glow:0 8px 22px -10px rgba(124,104,250,.9),inset 0 1px 0 rgba(255,255,255,.22);--aura:radial-gradient(60% 55% at 50% 0%,rgba(130,110,255,.3),rgba(76,136,246,.1) 55%,transparent 80%);--scrim:rgba(0,0,0,.72)}
.cl *{box-sizing:border-box}.cl button,.cl input,.cl textarea,.cl select{font:inherit;color:inherit}
.cl :focus-visible{outline:2px solid var(--v);outline-offset:2px}
.serif{font-family:Fraunces,Georgia,serif;font-weight:400;letter-spacing:-.02em}
.muted{color:var(--ink2);font-size:14px}.sub{color:var(--ink2);margin:0}
.mark{width:28px;height:28px;border-radius:10px;background:var(--grad);flex:none;box-shadow:var(--glow);position:relative}.mark:after{content:"";position:absolute;inset:7px;border-radius:50%;border:2px solid #fff;border-right-color:transparent}
.pill{display:inline-flex;align-items:center;gap:6px;padding:4px 12px;border-radius:999px;background:var(--tint);color:var(--v);font-size:13px;font-weight:600}.pill.ok{background:var(--okbg);color:var(--ok)}.pill.lg{padding:7px 14px;font-size:14px}
.btn{background:var(--grad);color:#fff;border:0;border-radius:14px;padding:12px 22px;font-weight:600;cursor:pointer;min-height:46px;box-shadow:var(--glow);transition:filter .15s,transform .1s}.btn:hover:not(:disabled){filter:brightness(1.07)}.btn:active:not(:disabled){transform:translateY(1px)}
.btn:disabled{opacity:.4;cursor:not-allowed;box-shadow:none}.btn.sm{padding:7px 16px;min-height:38px;border-radius:12px}.btn.wide{width:100%}
.btn.line{background:var(--card);color:var(--ink);border:1px solid var(--line2);box-shadow:none}.btn.line:hover:not(:disabled){border-color:var(--v);filter:none}
.ghost{background:var(--card);border:1px solid var(--line2);border-radius:999px;padding:8px 16px;cursor:pointer;color:var(--ink2);min-height:40px}.ghost:hover{color:var(--ink);border-color:var(--v)}
.ic{width:42px;height:42px;border-radius:50%;border:1px solid var(--line2);background:var(--card);display:grid;place-items:center;cursor:pointer;color:var(--ink2);flex:none}.ic:hover{color:var(--ink);border-color:var(--v)}
.ib{display:grid;place-items:center;flex:none}
.ibx{width:56px;height:56px;border-radius:18px;background:var(--tint);color:var(--v);display:grid;place-items:center;border:1px solid color-mix(in srgb,var(--v) 25%,transparent)}
.in{width:100%;background:var(--card);border:1px solid var(--line2);border-radius:12px;padding:11px 14px;min-height:46px;transition:border-color .15s,box-shadow .15s}.in:focus{border-color:var(--v);outline:none;box-shadow:0 0 0 4px var(--tint)}.in::placeholder{color:var(--ink2);opacity:.6}
textarea.in{resize:vertical;min-height:80px}.lbl{display:block;font-size:14px;font-weight:600;margin:16px 0 6px}
.chips{display:flex;flex-wrap:wrap;gap:8px}.chip{border:1px solid var(--line2);background:var(--card);border-radius:999px;padding:7px 14px;cursor:pointer;font-size:14px;min-height:36px}.chip:hover{border-color:var(--v)}
.chip[aria-pressed=true]{background:var(--grad);color:#fff;border-color:transparent;box-shadow:var(--glow)}
.acts{display:flex;gap:8px;flex-wrap:wrap;margin-top:14px}.code{font-variant-numeric:tabular-nums;letter-spacing:.06em;font-weight:600;background:var(--bg3);border:1px solid var(--line);border-radius:10px;padding:3px 10px;font-size:14px;display:inline-block}
.st{display:inline-block;margin-left:8px;padding:2px 10px;border-radius:999px;font-size:12.5px;font-weight:600;background:var(--tint);color:var(--v);vertical-align:middle}.st.ok{background:var(--okbg);color:var(--ok)}.st.warn{background:var(--warnbg);color:var(--warn)}
.av{width:44px;height:44px;border-radius:50%;display:grid;place-items:center;font-weight:600;background:var(--tint);color:var(--v);border:1px solid color-mix(in srgb,var(--v) 22%,transparent);flex:none}.av.sm{width:34px;height:34px;font-size:13px;background:var(--grad);color:#fff;border:0}.av.lg{width:84px;height:84px;font-size:28px;background:var(--grad);color:#fff;border:0;box-shadow:var(--glow)}
.empty{border:1.5px dashed var(--line2);border-radius:20px;padding:36px 22px;text-align:center;color:var(--ink2)}.sp{border-top:1px solid var(--line);margin:28px 0 0;padding-top:28px}
/* entry */
.entry{position:relative;overflow:hidden;min-height:100dvh;background:var(--bg)}
.entry:before{content:"";position:absolute;inset:0 0 auto 0;height:720px;background:var(--aura);pointer-events:none}
.entry:after{content:"";position:absolute;inset:0;background-image:radial-gradient(circle,color-mix(in srgb,var(--v) 60%,transparent) 1.2px,transparent 1.7px);background-size:26px 26px;background-position:center top;-webkit-mask-image:radial-gradient(75% 55% at 50% 20%,#000 15%,transparent 78%);mask-image:radial-gradient(75% 55% at 50% 20%,#000 15%,transparent 78%);opacity:.6;pointer-events:none}.cl[data-theme=dark] .entry:after{opacity:.8}
.wrap{position:relative;z-index:1;max-width:1280px;margin:0 auto;padding:0 clamp(16px,3vw,32px)}
.bar{display:flex;align-items:center;justify-content:space-between;padding:16px 0}.brand{display:flex;align-items:center;gap:10px;font-weight:600;font-size:18px;letter-spacing:-.01em}
.hero{text-align:center;padding:clamp(28px,6vw,72px) 0 clamp(28px,5vw,56px)}.hero h1{font-size:clamp(44px,8.5vw,100px);line-height:1;margin:0 auto 20px;max-width:14ch}.hero p{font-family:Fraunces,Georgia,serif;letter-spacing:-.02em;color:var(--ink);max-width:22ch;margin:0 auto;font-size:clamp(30px,5.6vw,60px);line-height:1.08}
.roles{display:grid;grid-template-columns:repeat(3,1fr);gap:14px;padding-bottom:64px;max-width:1080px;margin-inline:auto}
.role{position:relative;text-align:left;background:var(--card);border:1px solid var(--line2);box-shadow:var(--sh);border-radius:22px;padding:18px 22px;cursor:pointer;min-height:0;display:flex;flex-direction:row;align-items:center;justify-content:flex-start;gap:16px;transition:border-color .2s,transform .2s,box-shadow .2s}
.role:after{content:"→";position:absolute;right:22px;top:calc(50% - 15px);color:var(--ink2);font-size:20px;transition:transform .2s,color .2s}.role:hover{border-color:var(--v);transform:translateY(-3px);box-shadow:0 0 0 5px var(--tint)}.role:hover:after{color:var(--v);transform:translateX(4px)}
.role b{font-size:19px;font-weight:600;letter-spacing:-.015em;display:block;margin-bottom:2px}.role div{padding-right:30px;min-width:0}.role div span{color:var(--ink2);font-size:14px;line-height:1.35;display:block}.role .ibx{color:var(--v);width:48px;height:48px;border-radius:15px}
.solo{min-height:calc(100dvh - 84px);display:flex;align-items:center;justify-content:center;padding:8px 0 clamp(24px,9vh,90px)}
.gate{width:100%;max-width:480px;background:var(--card);border:1px solid var(--line2);border-radius:28px;box-shadow:var(--sh);padding:clamp(24px,5vw,40px);display:flex;flex-direction:column;align-items:center;text-align:center}
.gtop{width:100%;display:flex;justify-content:space-between;align-items:center;margin-bottom:30px}.dots{display:flex;gap:6px}.dots i{width:22px;height:5px;border-radius:5px;background:var(--line2)}.dots i.on{background:var(--grad)}
.gate .pill{margin-bottom:18px}.gate h2{font-size:clamp(30px,6vw,44px);margin:0 0 12px;line-height:1.06}.gate .sub{max-width:34ch;margin:0 0 30px}.gate .note{margin-top:22px}
.idf{width:100%;display:grid;gap:14px}.lnk{margin-top:16px;background:none;border:0;color:var(--v);font-weight:600;cursor:pointer;padding:8px 12px;border-radius:10px}.lnk:hover{background:var(--tint)}
.idin{font-size:22px;min-height:62px;letter-spacing:.06em;font-weight:600;text-transform:uppercase;text-align:center}.idin::placeholder{text-transform:none;letter-spacing:0;font-weight:400;font-size:16px}
.auth{display:grid;gap:12px;width:100%;margin:0}.auth button{display:flex;align-items:center;gap:12px;justify-content:center;background:var(--card);border:1px solid var(--line2);box-shadow:var(--sh);border-radius:16px;padding:13px;cursor:pointer;min-height:54px;font-weight:600}.auth button:hover:not(:disabled){border-color:var(--v)}.auth svg{width:20px;height:20px;flex:none}
.note{color:var(--ink2);font-size:13px;margin:0}
/* shell */
.app{display:grid;grid-template-columns:minmax(0,1fr);min-height:100dvh}
.side{position:sticky;top:0;height:100dvh;border-right:1px solid var(--line);padding:22px 14px;display:none;flex-direction:column;gap:32px;background:var(--bg)}
.brandwrap{display:flex;align-items:center;gap:10px;font-weight:600;font-size:18px;padding:0 8px;letter-spacing:-.01em}
.nav{display:grid;gap:6px}
.nv{display:flex;align-items:center;gap:12px;padding:6px 14px 6px 6px;border-radius:18px;border:0;background:none;cursor:pointer;color:var(--ink2);font-weight:500;text-align:left;position:relative;min-height:50px;transition:background .15s,color .15s}
.nv .ib{width:38px;height:38px;border-radius:12px;color:var(--ink2);background:var(--bg2);border:1px solid var(--line);transition:background .2s,color .2s}
.nv:hover{color:var(--ink);background:var(--bg2)}.nv:hover .ib{border-color:var(--line2)}
.nv[aria-current=page]{background:var(--tint);color:var(--ink);font-weight:600}.nv[aria-current=page] .ib{background:var(--grad);color:#fff;border-color:transparent;box-shadow:var(--glow)}
.nv .short{display:none}.bd{position:absolute;right:12px;top:50%;transform:translateY(-50%);font-style:normal;font-size:12px;font-weight:700;background:var(--grad);color:#fff;border-radius:999px;min-width:22px;height:22px;display:grid;place-items:center;padding:0 6px;box-shadow:0 0 0 2px var(--bg)}
.main{background:var(--page);min-width:0}
.top{position:sticky;top:0;z-index:20;display:grid;grid-template-columns:1fr auto 1fr;align-items:center;gap:12px;padding:14px max(clamp(16px,3vw,40px),calc((100% - 1180px)/2 + clamp(16px,3vw,40px)));background:color-mix(in srgb,var(--page) 84%,transparent);backdrop-filter:blur(16px);-webkit-backdrop-filter:blur(16px)}
.top:after{content:"";position:absolute;left:0;right:0;bottom:0;height:1px;background:linear-gradient(90deg,transparent,var(--line2),transparent)}
.top h1{margin:0;font-size:clamp(22px,3vw,28px)}.ttl{display:none;align-items:center;gap:10px}.ttl .mark{display:none}.tools{display:flex;align-items:center;gap:10px;justify-self:end}
.me{display:flex;align-items:center;gap:10px;background:var(--card);border:1px solid var(--line2);border-radius:999px;padding:4px 14px 4px 4px;cursor:pointer;min-height:44px}.me:hover{border-color:var(--v)}
.meT{display:grid;text-align:left;line-height:1.2}.meT small{color:var(--ink2);font-size:12px}
.menu{position:absolute;right:0;top:calc(100% + 8px);min-width:min(280px,calc(100vw - 32px));background:var(--card);border:1px solid var(--line2);border-radius:16px;padding:6px;z-index:40;display:grid;box-shadow:0 18px 40px -14px rgba(0,0,0,.45)}
.menu button{display:flex;align-items:center;gap:12px;background:none;border:0;text-align:left;padding:12px 14px;border-radius:10px;cursor:pointer}.menu .out{color:var(--bad)}.menu .out:hover{background:color-mix(in srgb,var(--bad) 12%,transparent)}.mh{display:flex;gap:12px;align-items:center;padding:10px 12px 14px;border-bottom:1px solid var(--line);margin-bottom:6px}.mh small{display:block;color:var(--ink2);font-size:12px}.menu button:hover{background:var(--tint)}.ov{position:fixed;inset:0;z-index:35}
.page{padding:clamp(10px,2vw,22px) clamp(16px,3vw,40px) 96px;max-width:1180px;width:100%;margin:0 auto}.page:has(.m2){padding-bottom:0}
.hero2{position:relative;overflow:hidden;border:1px solid var(--line);border-radius:28px;padding:clamp(22px,4vw,40px);background:var(--card);box-shadow:var(--sh);margin-bottom:20px}
.hero2:before{content:"";position:absolute;inset:0;background:var(--aura);pointer-events:none}.hero2>*{position:relative;z-index:1}.hero2:after{content:"";position:absolute;inset:0;z-index:0;background-image:radial-gradient(circle,color-mix(in srgb,var(--v) 50%,transparent) 1.1px,transparent 1.6px);background-size:22px 22px;-webkit-mask-image:radial-gradient(55% 95% at 100% 0%,#000,transparent 72%);mask-image:radial-gradient(55% 95% at 100% 0%,#000,transparent 72%);opacity:.65;pointer-events:none}
.big{font-size:clamp(36px,6vw,64px);line-height:1.03;margin:14px 0 0;max-width:15ch}
.ph{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:20px}
.stats{display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin:0 0 8px}.stats>div{border:1px solid var(--line);border-radius:22px;padding:18px 20px;background:var(--card);box-shadow:var(--sh)}
.stats b{display:block;font-family:Fraunces,Georgia,serif;font-weight:400;font-size:clamp(32px,5vw,52px);line-height:1;letter-spacing:-.02em;margin-bottom:6px}.stats span{color:var(--ink2);font-size:14px}
h2.sec{font-size:24px;margin:36px 0 14px}
.tk,.lr,.cs{border:1px solid var(--line);border-radius:20px;background:var(--card);box-shadow:var(--sh);margin-bottom:12px;transition:border-color .15s,box-shadow .15s}
.tk{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:12px;align-items:center;padding:16px 20px}.tk b{display:block}.tk>div{min-width:0}.tk .muted{display:block;overflow-wrap:anywhere}
.rx-card{display:block}.rx-head{display:flex;align-items:center;justify-content:space-between;gap:12px}.rx-person{display:flex;align-items:center;gap:12px;min-width:0}.rx-person>div{min-width:0}.rx-person b{display:block;overflow-wrap:anywhere}.rx-status{flex:none}.rx-items{margin-top:12px;padding:12px 14px;border:1px solid var(--line);border-radius:14px;background:var(--bg2)}.rx-actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:14px}.rx-propose{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px;margin-top:12px}.rx-propose .in{min-width:0}
.lr{display:grid;grid-template-columns:1fr auto;gap:12px;align-items:center;padding:16px 20px}
.cs{display:block;width:100%;text-align:left;padding:18px 20px 22px;cursor:pointer}.cs:hover{border-color:var(--v);box-shadow:0 0 0 4px var(--tint)}.cs:hover .nm{color:var(--v)}
.cs-head{display:flex;align-items:flex-start;gap:14px}.cs-info{flex:1;min-width:0}.nm{font-weight:600;transition:color .15s}.cs-age{display:block;margin-top:1px}.cs-tests{display:block;margin-top:6px;overflow-wrap:anywhere}.cs-status{display:flex;flex-wrap:wrap;gap:8px;margin:12px 0 0}.cs-status .st{margin:0}
.jr{position:relative;display:grid;grid-template-columns:repeat(6,1fr);margin-top:18px}
.jr:before,.jr:after{content:"";position:absolute;top:5.5px;left:calc(100% / 12);height:3px;border-radius:3px}.jr:before{right:calc(100% / 12);background:var(--line2)}.jr:after{width:calc((100% - 100% / 6) * var(--p));background:var(--grad)}
.js{display:grid;justify-items:center;gap:7px;font-size:12px;color:var(--ink2);position:relative;z-index:1;white-space:nowrap}
.js i{width:14px;height:14px;border-radius:50%;background:var(--card);border:2px solid var(--line2)}.js.done i{background:var(--v);border-color:var(--v)}
.js.cur i{border-color:var(--v);box-shadow:0 0 0 5px color-mix(in srgb,var(--v) 22%,transparent)}.js.cur{color:var(--ink);font-weight:600}
.seg{display:inline-flex;background:var(--bg3);border-radius:999px;padding:4px}.seg button{border:0;background:none;padding:7px 16px;border-radius:999px;cursor:pointer;color:var(--ink2)}.seg button[aria-pressed=true]{background:var(--card);color:var(--ink);font-weight:600;box-shadow:var(--sh)}
.srch{position:relative;max-width:360px;flex:1}.srch svg{position:absolute;left:14px;top:13px;color:var(--ink2)}.srch .in{padding-left:42px;border-radius:999px}
.res{display:grid;grid-template-columns:1fr auto;gap:8px 16px;margin-top:10px}
.scrim{position:fixed;inset:0;background:var(--scrim);z-index:50}.sheet{position:fixed;top:0;right:0;bottom:0;width:min(560px,100%);background:var(--bg);z-index:51;overflow:auto;padding:22px clamp(18px,3vw,32px) 40px;animation:sl .25s ease;border-left:1px solid var(--line2);box-shadow:-30px 0 70px -30px rgba(0,0,0,.5)}
@keyframes sl{from{transform:translateX(28px);opacity:0}}.sh{display:flex;justify-content:space-between;align-items:center;margin-bottom:18px}.sh h2{margin:0;font-size:28px}
.board{display:grid;grid-template-columns:repeat(3,1fr);gap:16px}.col{background:var(--bg2);border:1px solid var(--line);border-radius:24px;padding:16px;align-content:start}.col h3{margin:0 0 12px;font-size:16px;display:flex;justify-content:space-between}.col h3 span{color:var(--v);background:var(--tint);border-radius:999px;padding:0 10px;font-weight:600;font-size:13px}
.cd{background:var(--card);border:1px solid var(--line);box-shadow:var(--sh);border-radius:18px;padding:16px;margin-bottom:12px}
.verify{max-width:520px;margin:4vh auto 0;text-align:center}.verify .big{margin-inline:auto}.verify .in{font-size:26px;letter-spacing:.08em;text-align:center;min-height:66px;font-weight:600;text-transform:uppercase}
.brandD{display:flex;align-items:center;gap:10px;font-weight:600;font-size:18px;letter-spacing:-.01em}
.tnav{display:flex;gap:4px;background:var(--bg2);border:1px solid var(--line);border-radius:999px;padding:4px}
.tn{display:flex;align-items:center;gap:8px;padding:9px 16px;border-radius:999px;border:0;background:none;cursor:pointer;color:var(--ink2);font-weight:500;white-space:nowrap;transition:background .15s,color .15s}
.tn:hover{color:var(--ink);background:var(--card)}.tn[aria-current=page]{background:var(--grad);color:#fff;font-weight:600;box-shadow:var(--glow)}
.tn .full{display:none}.tn .short{display:inline}.tn .bd{position:static;transform:none;box-shadow:none;margin-left:2px;min-width:20px;height:20px;background:var(--tint);color:var(--v)}.tn[aria-current=page] .bd{background:rgba(255,255,255,.28);color:#fff}
.ptitle{display:none;font-size:clamp(34px,4vw,48px);line-height:1.05;margin:6px 0 22px}
.flow{display:flex;justify-content:center;gap:10px;flex-wrap:wrap;list-style:none;padding:0;margin:30px 0 0}
.flow li{display:flex;align-items:center;gap:10px;background:var(--card);border:1px solid var(--line2);border-radius:999px;padding:7px 18px 7px 7px;font-size:14px;font-weight:500;box-shadow:var(--sh)}
.flow b{width:26px;height:26px;border-radius:50%;background:var(--grad);color:#fff;display:grid;place-items:center;font-size:13px}
@media (min-width:1024px){.ptitle{display:block}}
@media (min-width:1280px){.tn .full{display:inline}.tn .short{display:none}}
@media (min-width:1024px) and (max-width:1199px){.meT{display:none}.me{padding:4px}}
/* refinement: hairline borders, depth, details */
.cl{text-rendering:optimizeLegibility}.cl *{scrollbar-width:thin;scrollbar-color:var(--line2) transparent}.cl ::selection{background:color-mix(in srgb,var(--v) 28%,transparent)}
.cl input[type=checkbox]{accent-color:var(--v);width:18px;height:18px}
select.in{appearance:none;-webkit-appearance:none;padding-right:40px;background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='16' viewBox='0 0 24 24' fill='none' stroke='%238a8aa8' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M6 9l6 6 6-6'/%3E%3C/svg%3E");background-repeat:no-repeat;background-position:right 14px center}
.in{border-radius:14px;box-shadow:var(--ins)}.in:focus{box-shadow:0 0 0 4px var(--tint),var(--ins)}
.ic,.ghost,.tnav,.seg{box-shadow:var(--ins)}
.st:before{content:"";display:inline-block;width:6px;height:6px;border-radius:50%;background:currentColor;margin-right:6px;position:relative;top:-1px}
.code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:13px;letter-spacing:.05em}
.stats>div{position:relative}.stats>div:before{content:"";position:absolute;left:20px;top:0;width:28px;height:3px;border-radius:0 0 3px 3px;background:var(--grad)}
.hero2,.role:hover,.cs:hover{border-color:transparent;background:linear-gradient(var(--card),var(--card)) padding-box,var(--gb) border-box;background-origin:border-box}
.empty{background:color-mix(in srgb,var(--v) 3%,transparent)}
.sheet .sh{padding-bottom:16px;border-bottom:1px solid var(--line)}
.tk b,.lr b,.cd b,.cs .nm{font-weight:600}
.menu{box-shadow:0 0 0 1px var(--line),0 24px 48px -16px rgba(0,0,0,.5)}
/* messages: a section, not a card */
.m2{display:grid;grid-template-columns:minmax(280px,340px) minmax(0,1fr);height:calc(100dvh - 76px);min-height:460px;margin-inline:calc(-1 * clamp(16px,3vw,40px));border-top:1px solid var(--line)}
.tl{border-right:1px solid var(--line);overflow:auto;background:var(--bg)}.tlh{display:flex;justify-content:space-between;align-items:center;padding:18px 18px 12px;position:sticky;top:0;background:var(--bg);z-index:1;border-bottom:1px solid var(--line)}.tlh b{font-size:22px;font-weight:400}
.th{display:grid;grid-template-columns:auto 1fr auto;gap:12px;align-items:center;width:100%;text-align:left;background:none;border:0;border-bottom:1px solid var(--line);padding:14px 18px;cursor:pointer;position:relative}.th:hover{background:var(--bg2)}
.th span{min-width:0;display:grid}.th small{color:var(--ink2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.th em{font-style:normal;color:var(--ink2);font-size:12px}
.th[aria-current=true]{background:var(--tint)}.th[aria-current=true]:before{content:"";position:absolute;left:0;top:12px;bottom:12px;width:3px;border-radius:0 3px 3px 0;background:var(--grad)}
.cv{display:flex;flex-direction:column;min-height:0;min-width:0;background:var(--page)}
.cvh{display:flex;gap:12px;align-items:center;padding:12px 18px;border-bottom:1px solid var(--line);background:var(--bg)}.cvh>div{flex:1;min-width:0}.cvh .muted{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.back{display:none}
.chat{display:flex;flex-direction:column;flex:1;min-height:0}.msgs{display:flex;flex-direction:column;gap:8px;flex:1;min-height:0;overflow:auto;padding:18px}
.msg{max-width:min(78%,520px);align-self:flex-start;padding:10px 14px;border-radius:18px 18px 18px 6px;background:var(--card);border:1px solid var(--line);font-size:15px}.msg.me{align-self:flex-end;background:var(--grad);color:#fff;border:0;border-radius:18px 18px 6px 18px;box-shadow:var(--glow)}
.msg small{display:block;opacity:.65;font-size:11px;margin-top:2px}
.send{display:flex;gap:8px}.send .in{border-radius:999px}.chat .send{padding:12px 18px calc(12px + env(safe-area-inset-bottom));border-top:1px solid var(--line);background:var(--bg)}
.blank{margin:auto;text-align:center;display:grid;gap:6px;justify-items:center;padding:24px}
.step{display:flex;align-items:center;gap:10px}.step button{width:36px;height:36px;border-radius:50%;border:1px solid var(--line2);background:var(--card);cursor:pointer}.step button:hover{border-color:var(--v)}.step b{min-width:36px;text-align:center}
.cat{display:grid;grid-template-columns:1fr 130px 90px;gap:10px;align-items:center;padding:10px 16px;margin-bottom:8px;background:var(--card);border:1px solid var(--line);border-radius:16px}
.sw{display:flex;gap:16px;align-items:center;flex-wrap:wrap;margin:8px 0 24px}
@media (max-width:1023px){.app{grid-template-columns:84px minmax(0,1fr)}.side{display:flex}.ttl{display:flex}.brandD,.tnav{display:none}.top{display:flex;justify-content:space-between}.nv .t,.brandname{display:none}.nv{justify-content:center;padding:6px}.bd{right:10px;top:4px;transform:none;min-width:18px;height:18px;font-size:11px}.brandwrap{justify-content:center;padding:0}.board{grid-template-columns:1fr}.m2{grid-template-columns:280px minmax(0,1fr)}}
@media (max-width:759px){.roles{grid-template-columns:1fr}.role{min-height:0}.flow{flex-direction:column;align-items:center}}
@media (max-width:639px){
.app{grid-template-columns:1fr}.side{position:fixed;inset:auto 0 0 0;height:auto;flex-direction:row;padding:8px 6px calc(8px + env(safe-area-inset-bottom));border-right:0;border-top:1px solid var(--line2);z-index:30;gap:0;background:color-mix(in srgb,var(--bg) 92%,transparent);backdrop-filter:blur(18px);-webkit-backdrop-filter:blur(18px)}
.brandwrap{display:none}.nav{grid-auto-flow:column;grid-auto-columns:1fr;width:100%;gap:0}
.nv{flex-direction:column;gap:4px;padding:2px 0;min-height:60px;font-size:11px;justify-content:flex-start;border-radius:0;background:none!important}.nv .t{display:block}.nv .full{display:none}.nv .short{display:inline}
.nv .ib{width:62px;height:34px;border-radius:17px;background:none;border:0}.nv[aria-current=page]{color:var(--v);font-weight:700}.bd{right:calc(50% - 36px);top:-2px}
.gate{background:none;border:0;box-shadow:none;padding:0 2px}.page{padding-bottom:110px}.ttl .mark{display:block}.meT{display:none}.me{padding:4px}.hero2{border-radius:24px}.stats{gap:8px}.stats>div{padding:14px 11px;border-radius:18px}.stats span{font-size:12px;line-height:1.35}
.tk{grid-template-columns:minmax(0,1fr);gap:12px;padding:16px}.tk>.btn{justify-self:stretch;width:100%}
.lr{grid-template-columns:minmax(0,1fr);align-items:start;padding:16px}.lr>div:last-child{text-align:left!important}
.cs{padding:16px}.cs-head{gap:12px}.cs-status{margin-top:12px}.jr{margin-top:16px}.js{font-size:11px}
.rx-head{align-items:flex-start;flex-wrap:wrap}.rx-status{margin-left:46px}.rx-actions{display:grid;grid-template-columns:1fr}.rx-actions .btn{width:100%}.rx-propose{grid-template-columns:minmax(0,1fr) auto}
.jr .js:not(.cur) span{display:none}.cat{grid-template-columns:1fr 100px 70px}.sheet{padding-bottom:90px}
.page:has(.m2){padding-bottom:110px}.m2{display:block;height:auto;min-height:0}.tl{border-right:0;overflow:visible}.m2:not(.open) .cv{display:none}
.m2.open .cv{position:fixed;inset:0;z-index:60;padding-top:env(safe-area-inset-top);background:var(--page);animation:openDown .34s cubic-bezier(.2,.8,.2,1)}.back{display:grid}}
@keyframes openDown{from{clip-path:inset(0 0 100% 0)}to{clip-path:inset(0 0 0 0)}}
@media (prefers-reduced-motion:reduce){.cl *{transition:none!important;animation:none!important}}
`;

/* ---------- SHARED PIECES ------------------------------------------------ */
const Field = ({ label, children }) => (<label><span className="lbl">{label}</span>{children}</label>);
const Avatar = ({ name, cls = "" }) => <span className={"av " + cls}>{name.split(" ").filter((w) => !/^dr\.?$/i.test(w)).map((w) => w[0]).slice(0, 2).join("")}</span>;
const Journey = ({ n }) => (<div className="jr" style={{ "--p": n / 5 }}>{STEPS.map((x, i) => (<div key={x} className={"js" + (i < n ? " done" : "") + (i === n ? " cur" : "")}><i /><span>{x}</span></div>))}</div>);
function Sheet({ title, onClose, children }) {
  useEffect(() => { const k = (e) => e.key === "Escape" && onClose(); window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [onClose]);
  return (<><div className="scrim" onClick={onClose} /><aside className="sheet" role="dialog" aria-label={title}><div className="sh"><h2 className="serif">{title}</h2><button className="ic" onClick={onClose} aria-label="Close"><Icon n="x" /></button></div>{children}</aside></>);
}
function Chat({ rx, me, dispatch, tall }) {
  const [t, setT] = useState(""); const end = useRef(null);
  useEffect(() => { end.current?.scrollIntoView({ block: "nearest" }); }, [rx.chat.length]);
  const go = (e) => { e.preventDefault(); if (!t.trim()) return; dispatch({ type: "chat", id: rx.id, msg: { from: me, text: t.trim(), at: now() } }); setT(""); };
  return (
    <div className={"chat" + (tall ? " tall" : "")}>
      <div className="msgs" role="log" aria-live="polite">
        {rx.chat.length === 0 && <span className="muted">No messages yet.</span>}
        {rx.chat.map((m, i) => (<div key={i} className={"msg" + (m.from === me ? " me" : "")}>{m.text}<small>{m.from === "doctor" ? "Doctor" : "Pharmacy"} · {m.at}</small></div>))}
        <div ref={end} />
      </div>
      <div className="send" onKeyDown={(e) => { if (e.key === "Enter" && e.target.tagName === "INPUT") (go)(e); }}><input className="in" value={t} onChange={(e) => setT(e.target.value)} placeholder="Message" aria-label="Message" /><button onClick={go} className="btn sm" disabled={!t.trim()}>Send</button></div>
    </div>
  );
}
function Messages({ s, dispatch, me, sel, setSel }) {
  const cur = s.rx.find((r) => r.id === sel);
  return (
    <div className={"m2" + (cur ? " open" : "")}>
      <div className="tl">
        <div className="tlh"><b className="serif">Conversations</b><span className="pill">{s.rx.length}</span></div>
        {s.rx.length === 0 && <div className="empty" style={{ margin: 16 }}>Conversations start with a prescription.</div>}
        {s.rx.map((r) => { const last = r.chat[r.chat.length - 1]; return (
          <button key={r.id} className="th" aria-current={r.id === sel} onClick={() => setSel(r.id)}>
            <Avatar name={r.patient} /><span><b>{r.patient}</b><small>{last ? last.text : r.items[0].drug}</small></span><em>{last ? last.at : ""}</em>
          </button>); })}
      </div>
      <div className="cv">
        {cur ? (<>
          <div className="cvh"><button className="ic back" onClick={() => setSel(null)} aria-label="Back to conversations"><Icon n="back" /></button><Avatar name={cur.patient} /><div><b>{cur.patient}</b><div className="muted">{cur.items.map((i) => i.drug).join(", ")}</div></div><span className={"st" + (cur.status === "dispensed" ? " ok" : cur.status === "substitute" ? " warn" : "")}>{RX_STATUS[cur.status]}</span></div>
          <Chat rx={cur} me={me} dispatch={dispatch} />
        </>) : (<div className="blank"><span className="ibx"><Icon n="chat" s={26} /></span><b>Select a conversation</b></div>)}
      </div>
    </div>
  );
}
const Tasks = ({ list }) => list.map((t) => (<div key={t.k} className="tk"><div><b>{t.t}</b><span className="muted">{t.d}</span></div><button className="btn sm" onClick={t.f}>{t.a}</button></div>));
const sentence = (n, one, many, none) => (n === 0 ? none : `${n} ${n === 1 ? one : many}`);

/* ---------- SHELL -------------------------------------------------------- */
function Shell({ role, sec, setSec, user, theme, setTheme, exit, badges, children }) {
  const items = NAVS[role]; const R = ROLES.find((r) => r.key === role); const [menu, setMenu] = useState(false);
  const title = sec === "profile" ? "Profile" : items.find((i) => i.k === sec)?.l;
  const badge = (k) => (badges[k] > 0 ? <em className="bd">{badges[k]}</em> : null);
  const labels = (i) => (<span className="t"><span className="full">{i.l}</span><span className="short">{i.m}</span></span>);
  const go = (k) => { setSec(k); setMenu(false); };
  return (
    <div className="app">
      {/* Tablet rail + phone bottom bar. Max five items, profile never in the nav. */}
      <aside className="side">
        <div className="brandwrap"><span className="mark" /><span className="brandname">CareLink</span></div>
        <nav className="nav" aria-label="Main">
          {items.map((i) => (<button key={i.k} className="nv" title={i.l} aria-current={sec === i.k ? "page" : undefined} onClick={() => go(i.k)}><span className="ib"><Icon n={i.i} /></span>{labels(i)}{badge(i.k)}</button>))}
        </nav>
      </aside>
      <div className="main">
        <header className="top">
          <div className="brandD"><span className="mark" />CareLink</div>
          <div className="ttl"><span className="mark" /><h1 className="serif">{title}</h1></div>
          {/* Laptop + desktop: navigation moves into the header as a centred pill bar. */}
          <nav className="tnav" aria-label="Main">
            {items.map((i) => (<button key={i.k} className="tn" aria-current={sec === i.k ? "page" : undefined} onClick={() => go(i.k)}><Icon n={i.i} s={18} />{labels(i)}{badge(i.k)}</button>))}
          </nav>
          <div className="tools">
            <button className="ic" onClick={() => setTheme(theme === "light" ? "dark" : "light")} aria-label="Switch theme"><Icon n={theme === "light" ? "moon" : "sun"} /></button>
            <div style={{ position: "relative" }}>
              <button className="me" onClick={() => setMenu(!menu)} aria-haspopup="menu" aria-expanded={menu}><Avatar name={user.name} cls="sm" /><span className="meT"><b>{user.name}</b><small>{R.label}</small></span></button>
              {menu && (<><div className="ov" onClick={() => setMenu(false)} />
                <div className="menu" role="menu">
                  <div className="mh"><Avatar name={user.name} cls="sm" /><div><b>{user.name}</b><small>{R.label} · {user.id}</small></div></div>
                  <button role="menuitem" onClick={() => go("profile")}><Icon n="user" s={18} />Profile</button>
                  <button role="menuitem" onClick={exit}><Icon n="swap" s={18} />Switch role</button>
                  <button role="menuitem" className="out" onClick={exit}><Icon n="logout" s={18} />Log out</button>
                </div></>)}
            </div>
          </div>
        </header>
        <main className="page">{!["home", "msgs", "verify"].includes(sec) && <h1 className="ptitle serif">{title}</h1>}{children}</main>
      </div>
    </div>
  );
}

function Profile({ role, user, setUser, theme, setTheme }) {
  const extra = { doctor: ["Specialty", "Clinic address"], lab: ["Opening hours", "Home pickup area"], pharmacy: ["Opening hours", "Delivery area"] }[role];
  return (
    <div style={{ maxWidth: 560 }}>
      <div className="sw"><Avatar name={user.name} cls="lg" /><div><h2 className="serif" style={{ margin: 0, fontSize: 32 }}>{user.name}</h2><span className="st ok">Licence verified (demo)</span><div className="muted">{user.id} · signed in with {user.provider}</div></div></div>
      <Field label="Display name"><input className="in" value={user.name} onChange={(e) => setUser({ ...user, name: e.target.value })} /></Field>
      {extra.map((x) => (<Field key={x} label={x}><input className="in" value={user.x?.[x] || ""} onChange={(e) => setUser({ ...user, x: { ...user.x, [x]: e.target.value } })} /></Field>))}
      <span className="lbl">Appearance</span>
      <div className="seg"><button aria-pressed={theme === "light"} onClick={() => setTheme("light")}>Light</button><button aria-pressed={theme === "dark"} onClick={() => setTheme("dark")}>Dark</button></div>
    </div>
  );
}

/* ---------- DOCTOR ------------------------------------------------------- */
function CaseRow({ o, s, open }) {
  const n = stageOf(o, s);
  return (<button className="cs" onClick={open}><div className="cs-head"><Avatar name={o.patient} /><div className="cs-info"><div className="nm">{o.patient}</div>{o.age && <span className="muted cs-age">{o.age} years old</span>}<span className="muted cs-tests">{o.tests.join(", ")}</span></div></div><div className="cs-status">{o.urgent && <span className="st warn">Urgent</span>}<span className={"st" + (n >= 3 ? " ok" : "")}>{STEPS[n]}</span></div><Journey n={n} /></button>);
}
function NewRequest({ user, dispatch, onClose }) {
  const [f, setF] = useState({ name: "", age: "", notes: "", tests: [], urgent: false }); const [made, setMade] = useState(null);
  const tog = (t) => setF((x) => ({ ...x, tests: x.tests.includes(t) ? x.tests.filter((y) => y !== t) : [...x.tests, t] }));
  const send = (e) => { e.preventDefault(); const o = { id: rand(ALNUM, 6), orderCode: "LB-" + rand("0123456789", 4), patientCode: "PT-" + rand(ALNUM, 4), doctor: user.id, patient: f.name.trim(), age: f.age, tests: f.tests, notes: f.notes, urgent: f.urgent, status: "sent", results: null, at: now() }; dispatch({ type: "order+", order: o }); setMade(o); };
  if (made) return (<Sheet title="Request sent" onClose={onClose}><p className="sub">Give {made.patient} both codes.</p><div className="acts"><span className="code">{made.orderCode}</span><span className="code">{made.patientCode}</span></div><div className="acts"><button className="btn" onClick={onClose}>Done</button></div></Sheet>);
  return (
    <Sheet title="New lab request" onClose={onClose}>
      <div onKeyDown={(e) => { if (e.key === "Enter" && e.target.tagName === "INPUT") (send)(e); }}>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 90px", gap: 10 }}><Field label="Patient name"><input className="in" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field><Field label="Age"><input className="in" inputMode="numeric" value={f.age} onChange={(e) => setF({ ...f, age: e.target.value.replace(/\D/g, "").slice(0, 3) })} /></Field></div>
        <span className="lbl">Tests</span><div className="chips">{TESTS.map((t) => (<button type="button" key={t} className="chip" aria-pressed={f.tests.includes(t)} onClick={() => tog(t)}>{t}</button>))}</div>
        <Field label="Clinical notes"><textarea className="in" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} placeholder="Symptoms, history" /></Field>
        <label style={{ display: "flex", gap: 10, alignItems: "center", marginTop: 16 }}><input type="checkbox" checked={f.urgent} onChange={(e) => setF({ ...f, urgent: e.target.checked })} /> Mark urgent</label>
        <div className="acts"><button onClick={send} className="btn" disabled={!f.name.trim() || !f.tests.length}>Send to labs</button></div>
      </div>
    </Sheet>
  );
}
function NewRx({ s, orderId, dispatch, onClose, onSent }) {
  const [oid, setOid] = useState(orderId || s.orders[0]?.id); const [items, setItems] = useState([{ drug: "", how: "" }]);
  const o = s.orders.find((x) => x.id === oid); const set = (i, k, v) => setItems((a) => a.map((x, j) => (j === i ? { ...x, [k]: v } : x)));
  const go = (e) => { e.preventDefault(); dispatch({ type: "rx+", rx: { id: rand(ALNUM, 6), orderId: o.id, patient: o.patient, items, interim: o.status !== "ready", status: "sent", note: "", chat: [] } }); onSent(); };
  return (
    <Sheet title="New prescription" onClose={onClose}>
      <div onKeyDown={(e) => { if (e.key === "Enter" && e.target.tagName === "INPUT") (go)(e); }}>
        <Field label="Patient"><select className="in" value={oid} onChange={(e) => setOid(e.target.value)} disabled={!!orderId}>{s.orders.map((x) => (<option key={x.id} value={x.id}>{x.patient} · {STATUS[x.status]}</option>))}</select></Field>
        {o && o.status !== "ready" && <p className="note">Tests still running. Sent as interim treatment.</p>}
        {items.map((it, i) => (<div key={i} style={{ display: "grid", gap: 8, marginTop: 14 }}><input className="in" placeholder="Drug and strength" aria-label="Drug" value={it.drug} onChange={(e) => set(i, "drug", e.target.value)} /><input className="in" placeholder="How to take it" aria-label="Instructions" value={it.how} onChange={(e) => set(i, "how", e.target.value)} /></div>))}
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
      {rx.length > 0 && <><h2 className="serif sp" style={{ fontSize: 22, margin: "28px 0 0" }}>Prescribed</h2>{rx.map((r) => (<div key={r.id} className="lr"><div>{r.items.map((i, k) => (<div key={k}><b>{i.drug}</b><div className="muted">{i.how}</div></div>))}</div><span className="st">{RX_STATUS[r.status]}</span></div>))}</>}
      <div className="acts"><button className="btn" onClick={prescribe}>{o.status === "ready" ? "Prescribe" : "Give treatment now"}</button>{rx.length > 0 && <button className="btn line" onClick={() => chat(rx[0].id)}>Open chat</button>}</div>
    </Sheet>
  );
}
function Doctor({ sec, s, dispatch, user, setSec, setBadges }) {
  const [sheet, setSheet] = useState(null); const [sel, setSel] = useState(null); const [q, setQ] = useState(""); const [flt, setFlt] = useState("all");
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
        <div className="hero2"><span className="pill">Today</span><h2 className="serif big">{sentence(tasks.length, "thing needs you.", "things need you.", "You’re all caught up.")}</h2></div>
        <Tasks list={tasks} />
        <div className="stats"><div><b>{s.orders.filter((o) => o.status !== "ready").length}</b><span>tests in progress</span></div><div><b>{s.orders.filter((o) => o.status === "ready").length}</b><span>results back</span></div><div><b>{s.rx.filter((r) => r.status !== "dispensed").length}</b><span>with pharmacy</span></div></div>
        <h2 className="serif sec">Active cases</h2>{s.orders.slice(0, 4).map((o) => <CaseRow key={o.id} o={o} s={s} open={() => setSheet({ k: "case", id: o.id })} />)}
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
        {s.rx.map((r) => (<div key={r.id} className="lr"><div><b>{r.patient}</b>{r.interim && <span className="muted"> · while tests run</span>}{r.items.map((i, k) => (<div key={k} className="muted">{i.drug} — {i.how}</div>))}</div><div style={{ textAlign: "right" }}><div className={"st" + (r.status === "dispensed" ? " ok" : r.status === "substitute" ? " warn" : "")}>{RX_STATUS[r.status]}</div><button className="btn sm line" style={{ marginTop: 8 }} onClick={() => chat(r.id)}>Chat</button></div></div>))}
      </>)}
      {sec === "msgs" && <Messages s={s} dispatch={dispatch} me="doctor" sel={sel} setSel={setSel} />}
      {sheet?.k === "new" && <NewRequest user={user} dispatch={dispatch} onClose={() => setSheet(null)} />}
      {sheet?.k === "rx" && <NewRx s={s} orderId={sheet.id} dispatch={dispatch} onClose={() => setSheet(null)} onSent={() => { setSheet(null); setSec("rx"); }} />}
      {caseO && <CaseSheet o={caseO} s={s} onClose={() => setSheet(null)} chat={chat} prescribe={() => setSheet({ k: "rx", id: caseO.id })} />}
    </>
  );
}

/* ---------- LAB ---------------------------------------------------------- */
function Lab({ sec, s, dispatch, setSec, setBadges }) {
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
  const Card = ({ o, children }) => (<div className="cd"><b>{o.patient}</b>{o.urgent && <span className="st warn">Urgent</span>}<div className="muted">{o.tests.join(", ")}</div>{o.notes && <div className="muted">Note: {o.notes}</div>}{children}</div>);
  const entO = s.orders.find((o) => o.id === ent);
  const urgent = s.orders.filter((o) => o.urgent && (o.status === "verified" || o.status === "processing"));
  return (
    <>
      {sec === "home" && (<>
        <div className="hero2"><span className="pill">Today</span><h2 className="serif big">{sentence(open, "request is in your queue.", "requests are in your queue.", "Your queue is clear.")}</h2></div>
        <div className="stats"><div><b>{by("verified").length}</b><span>ready to start</span></div><div><b>{by("processing").length}</b><span>processing</span></div><div><b>{by("ready").length}</b><span>released</span></div></div>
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
        {by("ready").filter((o) => o.patient.toLowerCase().includes(q.toLowerCase())).map((o) => (<div key={o.id} className="lr" style={{ display: "block" }}><b>{o.patient}</b> <span className="code">{o.orderCode}</span><div className="res">{o.results.map((r) => (<><span key={r.t}>{r.t}</span><b key={r.t + "v"}>{r.v}</b></>))}</div></div>))}
        {!by("ready").length && <div className="empty">Released results are kept here.</div>}
      </>)}
      {sec === "tests" && (<>
        
        {s.catalogue.map((t) => (<div key={t.test} className="cat"><b>{t.test}</b><input className="in" aria-label={t.test + " price"} value={t.price} inputMode="numeric" onChange={(e) => dispatch({ type: "cat~", test: t.test, patch: { price: +e.target.value.replace(/\D/g, "") } })} /><input className="in" aria-label={t.test + " hours"} value={t.hrs} inputMode="numeric" onChange={(e) => dispatch({ type: "cat~", test: t.test, patch: { hrs: +e.target.value.replace(/\D/g, "") } })} /></div>))}
        <p className="note">₦ price · hours</p>
        <div className="send" style={{ marginTop: 12 }} onKeyDown={(e) => { if (e.key === "Enter" && e.target.tagName === "INPUT") ((e) => { e.preventDefault(); dispatch({ type: "cat+", test: nt.trim() }); setNt(""); })(e); }}><input className="in" placeholder="Add a test" aria-label="New test" value={nt} onChange={(e) => setNt(e.target.value)} /><button onClick={(e) => { e.preventDefault(); dispatch({ type: "cat+", test: nt.trim() }); setNt(""); }} className="btn sm" disabled={!nt.trim()}>Add</button></div>
      </>)}
      {entO && (<Sheet title={entO.patient} onClose={() => setEnt(null)}>{entO.tests.map((t) => (<Field key={t} label={t}><input className="in" placeholder="Result and unit" value={vals[entO.id + t] || ""} onChange={(e) => setVals({ ...vals, [entO.id + t]: e.target.value })} /></Field>))}<div className="acts"><button className="btn" onClick={() => release(entO)}>Send to doctor</button></div></Sheet>)}
    </>
  );
}

/* ---------- PHARMACY ----------------------------------------------------- */
function Pharmacy({ sec, s, dispatch, setSec, setBadges }) {
  const [sub, setSub] = useState({}); const [sel, setSel] = useState(null); const [nd, setNd] = useState("");
  const waiting = s.rx.filter((r) => r.status === "sent" || r.status === "substitute");
  useEffect(() => setBadges({ incoming: waiting.length }), [waiting.length]);
  const low = s.stock.filter((x) => x.qty < 10);
  const propose = (r) => { const t = sub[r.id].trim(); dispatch({ type: "rx~", id: r.id, patch: { status: "substitute", note: t } }); dispatch({ type: "chat", id: r.id, msg: { from: "pharmacy", text: "Proposed substitute: " + t, at: now() } }); setSub({ ...sub, [r.id]: "" }); };
  return (
    <>
      {sec === "home" && (<>
        <div className="hero2"><span className="pill">Today</span><h2 className="serif big">{sentence(waiting.length, "prescription is waiting.", "prescriptions are waiting.", "Nothing is waiting.")}</h2></div>
        <Tasks list={waiting.map((r) => ({ k: r.id, t: r.patient, d: r.items.map((i) => i.drug).join(", "), a: "Open", f: () => setSec("incoming") }))} />
        <div className="stats"><div><b>{s.rx.filter((r) => r.status === "accepted").length}</b><span>ready to dispense</span></div><div><b>{s.rx.filter((r) => r.status === "dispensed").length}</b><span>dispensed</span></div><div><b>{low.length}</b><span>low on stock</span></div></div>
      </>)}
      {sec === "incoming" && (<>
        {s.rx.filter((r) => r.status !== "dispensed").length === 0 && <div className="empty">Prescriptions from doctors arrive here.</div>}
        {s.rx.filter((r) => r.status !== "dispensed").map((r) => (<div key={r.id} className="lr rx-card">
          <div className="rx-head"><div className="rx-person"><Avatar name={r.patient} /><div><b>{r.patient}</b>{r.interim && <span className="muted">Tests still running</span>}</div></div><span className={"st rx-status" + (r.status === "substitute" ? " warn" : "")}>{RX_STATUS[r.status]}</span></div>
          <div className="rx-items">{r.items.map((i, k) => (<div key={k} style={{ marginTop: k ? 10 : 0 }}><b>{i.drug}</b><div className="muted">{i.how}</div></div>))}</div>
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
const SCREENS = { doctor: Doctor, lab: Lab, pharmacy: Pharmacy };

/* ---------- APP ----------------------------------------------------------
   Entry is three singular screens: 1) pick role  2) enter ID  3) sign in.
   After that you are inside that role's workspace. */
export default function App() {
  const [theme, setTheme] = useState("light"); const [role, setRole] = useState(null); const [step, setStep] = useState("role");
  useEffect(() => { document.querySelector('meta[name="theme-color"]')?.setAttribute("content", theme === "dark" ? "#000000" : "#f5f5fb"); }, [theme]);
  const [user, setUser] = useState(null); const [id, setId] = useState(""); const [chk, setChk] = useState(false); const [err, setErr] = useState("");
  const [sec, setSec] = useState("home"); const [badges, setBadges] = useState({});
  const [s, dispatch] = useReducer(reducer, null, seed);
  const R = useMemo(() => ROLES.find((r) => r.key === role), [role]);
  const exit = () => { setUser(null); setRole(null); setStep("role"); setId(""); setErr(""); setChk(false); setSec("home"); setBadges({}); };
  /* Demo checks. Replace with a server-side licence lookup and real OAuth
     (Google / Apple / Microsoft) before going live. */
  const checkId = (e) => { e.preventDefault(); if (id.trim().length < 4) return setErr("That ID looks too short. Check it and try again."); setErr(""); setChk(true); setTimeout(() => { setChk(false); setStep("auth"); }, 900); };
  const signIn = (provider) => { setUser({ id: id.trim().toUpperCase(), provider, name: R.name, x: {} }); setSec("home"); };
  const Screen = role && user ? SCREENS[role] : null;
  const toggle = <button className="ic" onClick={() => setTheme(theme === "light" ? "dark" : "light")} aria-label="Switch theme"><Icon n={theme === "light" ? "moon" : "sun"} /></button>;
  return (
    <div className="cl" data-theme={theme}>
      <style>{CSS}</style>
      {Screen ? (
        <Shell role={role} sec={sec} setSec={setSec} user={user} theme={theme} setTheme={setTheme} exit={exit} badges={badges}>
          {sec === "profile" ? <Profile role={role} user={user} setUser={setUser} theme={theme} setTheme={setTheme} /> : <Screen sec={sec} s={s} dispatch={dispatch} user={user} setSec={setSec} setBadges={setBadges} />}
        </Shell>
      ) : (
        <div className="entry"><div className="wrap">
          <header className="bar"><div className="brand"><span className="mark" />CareLink</div>{toggle}</header>
          {step === "role" && (<><div className="hero"><p>Doctors, labs and pharmacies on one thread.</p>{/* PATIENT PHASE: show this once patients use the app.
              <ol className="flow"><li><b>1</b>Your doctor requests the test</li><li><b>2</b>You show a code at the lab</li><li><b>3</b>Results and medicine follow</li></ol> */}</div>
            <div className="roles">{ROLES.map((r) => (<button key={r.key} className="role" onClick={() => { setRole(r.key); setStep("id"); }}><span className="ibx"><Icon n={r.icon} s={26} /></span><div><b>{r.label}</b><span>{r.line}</span></div></button>))}</div></>)}
          {step === "id" && R && (<div className="solo"><div className="gate">
            <div className="gtop"><button className="ghost" onClick={() => { setRole(null); setStep("role"); setId(""); setErr(""); }}>Back</button><div className="dots" aria-label="Step 2 of 3"><i className="on" /><i className="on" /><i /></div></div>
            <span className="pill lg"><Icon n={R.icon} s={16} />{R.label} mode</span>
            <h2 className="serif">Enter your {R.idLabel}</h2>
            
            <div className="idf" onKeyDown={(e) => { if (e.key === "Enter" && e.target.tagName === "INPUT") checkId(e); }}>
              <input className="in idin" autoFocus placeholder={R.hint} aria-label={R.idLabel} value={id} onChange={(e) => { setId(e.target.value); setErr(""); }} />
              {err && <p role="alert" className="st warn" style={{ margin: 0, justifySelf: "center" }}>{err}</p>}
              <button onClick={checkId} className="btn wide" disabled={!id.trim() || chk}>{chk ? "Checking licence…" : "Continue"}</button>
            </div>
            <p className="note">Demo: any 4+ characters work.</p>
          </div></div>)}
          {step === "auth" && R && (<div className="solo"><div className="gate">
            <div className="gtop"><button className="ghost" onClick={() => setStep("id")}>Back</button><div className="dots" aria-label="Step 3 of 3"><i className="on" /><i className="on" /><i className="on" /></div></div>
            <span className="pill ok lg"><Icon n="shield" s={16} />ID verified · {id.trim().toUpperCase()}</span>
            <h2 className="serif">Sign in</h2>
            <div className="auth">{AUTH.map((n) => (<button key={n} onClick={() => signIn(n)}><AuthIcon provider={n} />Continue with {n}</button>))}</div>
            <button className="lnk" onClick={() => setStep("id")}>Use a different ID</button>
          </div></div>)}
        </div></div>
      )}
    </div>
  );
}