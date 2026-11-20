export const seed = () => ({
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
export function reducer(s, a) {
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
