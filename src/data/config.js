export const ROLES = [
  { key: "doctor", label: "Doctor", line: "Your virtual hospital.", name: "Doctor", icon: "steth", image: "/asset/clinician-using-phone.png", imageAlt: "Doctor in a white coat using a smartphone" },
  { key: "lab", label: "Lab", line: "Fastgate Diagnostic Laboratory", name: "Fastgate Diagnostic Laboratory", icon: "flask", image: "/asset/laboratory-scientist.jpg", imageAlt: "Laboratory scientist working at a lab bench" },
  { key: "pharmacy", label: "Pharmacy", line: "Albany Pharmacy", name: "Albany Pharmacy", icon: "pill", image: "/asset/pharmacy.jpg", imageAlt: "Pharmacist handling medication in a pharmacy" },
];
/* FUTURE ROLES: switch on after the pilot -----------------------------------
  nurse      Sees nearby patient signals on a radar, accepts, gives first response,
             hands off to the nearest lab or hospital.
  radiology  Scans and imaging reports.      dentist  Dental consults and referrals.
  agent      Collects samples at home, delivers to lab.
  patient    Goes online, raises a signal, tracks their own case.
  Also planned: licence verification against regulators, geo-radius broadcast,
  pickup tracking, multi-user staff accounts per lab / pharmacy.
------------------------------------------------------------------------------- */

/* Keep navigation compact; partner chat is available in the lab workspace too. */
export const NAVS = {
  doctor: [
    { k: "home", l: "Home", m: "Home", i: "home" }, { k: "patients", l: "Patients", m: "Patients", i: "users" },
    { k: "requests", l: "Lab requests", m: "Labs", i: "flask" }, { k: "rx", l: "Prescriptions", m: "Meds", i: "pill" },
    { k: "msgs", l: "Messages", m: "Chats", i: "chat" },
  ],
  lab: [
    { k: "home", l: "Overview", m: "Home", i: "home" }, { k: "verify", l: "Verify", m: "Verify", i: "scan" },
    { k: "queue", l: "Queue", m: "Queue", i: "list" }, { k: "results", l: "Results", m: "Results", i: "doc" },
    { k: "tests", l: "Test catalogue", m: "Tests", i: "box" }, { k: "msgs", l: "Messages", m: "Chats", i: "chat" },
  ],
  pharmacy: [
    { k: "home", l: "Overview", m: "Home", i: "home" }, { k: "incoming", l: "Incoming", m: "New", i: "inbox" },
    { k: "msgs", l: "Conversations", m: "Chats", i: "chat" }, { k: "done", l: "Dispensed", m: "Done", i: "check" },
    { k: "stock", l: "Stock", m: "Stock", i: "box" },
  ],
};

export const P = {
  home: "M3 11l9-8 9 8M5 10v10h14V10", users: "M16 19v-1a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v1M9.5 10a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7M21 19v-1a4 4 0 0 0-3-3.9M15 3.2a3.5 3.5 0 0 1 0 6.6",
  flask: "M9 3h6M10 3v6l-5 9a2 2 0 0 0 1.8 3h10.4a2 2 0 0 0 1.8-3l-5-9V3", pill: "M10.5 20.5a5 5 0 0 1-7-7l10-10a5 5 0 0 1 7 7zM8.5 8.5l7 7",
  chat: "M21 12a8 8 0 0 1-11.5 7.2L3 21l1.8-5.5A8 8 0 1 1 21 12", check: "M4 12l5 5L20 6", list: "M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01",
  doc: "M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5M9 13h6M9 17h6", box: "M21 8l-9-5-9 5v8l9 5 9-5zM3 8l9 5 9-5M12 13v8",
  scan: "M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M8 12h8", inbox: "M3 13l3-8h12l3 8v6H3zM3 13h5l1 3h6l1-3h5",
  moon: "M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5", sun: "M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10M12 1v2M12 21v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M1 12h2M21 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4", menu: "M3 6h18M3 12h18M3 18h18",
  bell: "M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4",
  wallet: "M3 7a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v12H5a2 2 0 0 1-2-2zm0 3h18M16 14h2",
  chart: "M4 20V10M10 20V4M16 20v-7M22 20V7",
  user: "M20 21v-1a5 5 0 0 0-5-5H9a5 5 0 0 0-5 5v1M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8", swap: "M7 4L3 8l4 4M3 8h14M17 20l4-4-4-4M21 16H7", logout: "M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9", plus: "M12 5v14M5 12h14", search: "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14M21 21l-5-5", back: "M15 5l-7 7 7 7", x: "M6 6l12 12M18 6L6 18", send: "M22 2 11 13M22 2l-7 20-4-9-9-4z",
  steth: "M6 3v6a4 4 0 0 0 8 0V3M10 13v2a5 5 0 0 0 10 0v-1M20 12a2 2 0 1 0 0 4 2 2 0 0 0 0-4", shield: "M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z",
  more: "M5 12h.01M12 12h.01M19 12h.01",
};

export const AUTH = ["Google", "Apple", "Microsoft"];

export const STEPS = ["Requested", "Accepted", "Processing", "Results ready"];
export const RX_STEPS = ["New request", "Accepted", "In progress", "Dispensed"];
export const STATUS = { sent: "Awaiting lab review", accepted: "Accepted by lab", rejected: "Declined by lab", verified: "Patient verified", processing: "Processing", ready: "Results ready", cancelled: "Cancelled by doctor" };
export const RX_STATUS = { sent: "New request", accepted: "Accepted", processing: "In progress", substitute: "Substitute proposed", rejected: "Declined by pharmacy", dispensed: "Dispensed", cancelled: "Cancelled by doctor" };
export const ALNUM = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const rand = (set, n) => {
  if (!globalThis.crypto?.getRandomValues) throw new Error("Secure random number generation is unavailable.");
  const limit = Math.floor(256 / set.length) * set.length;
  const values = [];
  while (values.length < n) {
    const bytes = globalThis.crypto.getRandomValues(new Uint8Array(Math.max(8, n - values.length)));
    for (const byte of bytes) {
      if (byte < limit) values.push(set[byte % set.length]);
      if (values.length === n) break;
    }
  }
  return values.join("");
};
export const now = () => new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
export const naira = (n) => "₦" + Number(n || 0).toLocaleString();
export const stageOf = (o) => {
  return { sent: 0, accepted: 1, rejected: 0, cancelled: 0, verified: 1, processing: 2, ready: 3 }[o.status] ?? 0;
};
export const rxStageOf = (status) => ({ sent: 0, accepted: 1, processing: 2, substitute: 2, rejected: 1, cancelled: 0, dispensed: 3 })[status] ?? 0;
