import assert from "node:assert/strict";
import test from "node:test";
import { loadWorkspace, persistAction } from "./workspace.js";

function createClient({ cases = [], catalogue = [], patients = [], patientHistory = [], careTimeline = [], partnerConversations = [] }, signFiles = async (paths) => paths.map((path) => ({
  path,
  signedUrl: `https://files.example/${encodeURIComponent(path)}`,
  error: null,
}))) {
  const rows = {
    cases,
    lab_catalogue: catalogue,
    doctor_patients: patients,
    doctor_patient_history: patientHistory,
    care_timeline_entries: careTimeline,
    partner_conversations: partnerConversations,
  };
  const signedUrlBatches = [];
  return {
    signedUrlBatches,
    from(table) {
      const query = {
        select() { return this; },
        order() { return this; },
        eq() { return this; },
        or() { return this; },
        then(resolve, reject) {
          return Promise.resolve({ data: rows[table] || [], error: null }).then(resolve, reject);
        },
      };
      return query;
    },
    storage: {
      from() {
        return {
          async createSignedUrls(paths) {
            signedUrlBatches.push(paths);
            return { data: await signFiles(paths), error: null };
          },
        };
      },
    },
    async rpc(name) {
      if (name === "ensure_doctor_partner_conversations") return { data: null, error: null };
      return { data: null, error: null };
    },
  };
}

function doctorCase(attachments) {
  return {
    id: "case-1",
    patient_name: "Test Patient",
    patient_age: 40,
    clinical_notes: "",
    urgent: false,
    attachments,
    lab_requests: [{
      id: "request-1",
      request_code: "LB-12345678",
      tests: ["CBC"],
      status: "ready",
      created_at: "2026-12-01T10:00:00Z",
      lab_request_secrets: [{ patient_code: "PT-ABCD2345" }],
      lab_results: [],
    }],
    prescriptions: [],
  };
}

test("signs workspace attachments in batches of at most 100", async () => {
  const attachments = Array.from({ length: 205 }, (_, index) => ({
    id: `file-${index}`,
    name: `file-${index}.pdf`,
    object_path: `doctor/case-1/${index}`,
    shared_url: null,
    content_type: "application/pdf",
    byte_size: 10,
  }));
  const client = createClient({ cases: [doctorCase(attachments)] });

  const workspace = await loadWorkspace(client, "doctor", "doctor-1", null);

  assert.deepEqual(client.signedUrlBatches.map((batch) => batch.length), [100, 100, 5]);
  assert.equal(workspace.orders[0].attachments.length, attachments.length);
  assert.equal(workspace.orders[0].attachments[204].url, "https://files.example/doctor%2Fcase-1%2F204");
});

test("fails the workspace load if any private attachment cannot be signed", async () => {
  const attachments = [{
    id: "file-1",
    name: "file.pdf",
    object_path: "doctor/case-1/file",
    shared_url: null,
    content_type: "application/pdf",
    byte_size: 10,
  }];
  const client = createClient({ cases: [doctorCase(attachments)] }, async (paths) => paths.map((path) => ({
    path,
    signedUrl: null,
    error: "Object not found",
  })));

  await assert.rejects(loadWorkspace(client, "doctor", "doctor-1", null), /Object not found/);
});

test("keeps a patient card identity linked to the doctor's private case timeline", async () => {
  const patient = {
    id: "doctor-patient-1",
    display_name: "Registry Patient",
    patient_age: 38,
    patient_identities: { patient_code: "RH-1234567890ABCDEF" },
    created_at: "2026-11-01T10:00:00Z",
    updated_at: "2026-12-01T10:00:00Z",
  };
  const record = doctorCase([]);
  record.doctor_patient_id = patient.id;
  const client = createClient({ cases: [record], patients: [patient] });

  const workspace = await loadWorkspace(client, "doctor", "doctor-1", null);

  assert.equal(workspace.patients[0].patientCode, "RH-1234567890ABCDEF");
  assert.equal(workspace.orders[0].patientId, patient.id);
  assert.equal(workspace.orders[0].patient, patient.display_name);
});

test("loads prescription messages in chronological order with their timestamps", async () => {
  const record = doctorCase([]);
  record.prescriptions = [{
    id: "prescription-1",
    patient_name: "Test Patient",
    prescription_items: [{ drug: "Medicine", instructions: "Once daily" }],
    messages: [
      { sender_id: "pharmacy-1", body: "Second message", created_at: "2026-12-02T10:02:00Z" },
      { sender_id: "doctor-1", body: "First message", created_at: "2026-12-02T10:01:00Z" },
    ],
    attachments: [],
  }];
  const client = createClient({ cases: [record] });

  const workspace = await loadWorkspace(client, "doctor", "doctor-1", null);

  assert.deepEqual(workspace.rx[0].chat.map(({ text, from, createdAt }) => ({ text, from, createdAt })), [
    { text: "First message", from: "doctor", createdAt: "2026-12-02T10:01:00Z" },
    { text: "Second message", from: "pharmacy", createdAt: "2026-12-02T10:02:00Z" },
  ]);
});

test("loads permanent lab and pharmacy conversations for a doctor", async () => {
  const client = createClient({
    cases: [],
    partnerConversations: [
      {
        id: "lab-conversation",
        doctor_id: "doctor-1",
        organization_id: "lab-org",
        updated_at: "2026-12-02T10:00:00Z",
        organization: { id: "lab-org", name: "Fastgate Diagnostic Laboratory", role: "lab" },
        partner_messages: [
          { sender_id: "lab-user", body: "Lab reply", created_at: "2026-12-02T10:02:00Z" },
          { sender_id: "doctor-1", body: "Doctor question", created_at: "2026-12-02T10:01:00Z" },
        ],
      },
      {
        id: "pharmacy-conversation",
        doctor_id: "doctor-1",
        organization_id: "pharmacy-org",
        updated_at: "2026-12-01T10:00:00Z",
        organization: { id: "pharmacy-org", name: "Albany Pharmacy", role: "pharmacy" },
        partner_messages: [],
      },
    ],
  });

  test("loads pharmacy, doctor, and support conversations for a lab account", async () => {
    const client = createClient({
      cases: [],
      partnerConversations: [
        {
          id: "partner-pair",
          conversation_type: "partner_partner",
          organization_id: "lab-org",
          counterpart_organization_id: "pharmacy-org",
          organization: { id: "lab-org", name: "Fastgate Diagnostic Laboratory", role: "lab" },
          counterpart: { id: "pharmacy-org", name: "Albany Pharmacy", role: "pharmacy" },
          partner_messages: [],
        },
        {
          id: "doctor-thread",
          conversation_type: "doctor_partner",
          doctor_id: "doctor-1",
          organization_id: "lab-org",
          organizations: { id: "lab-org", name: "Fastgate Diagnostic Laboratory", role: "lab" },
          profiles: { display_name: "Dr. Ada" },
          partner_messages: [],
        },
        {
          id: "support-thread",
          conversation_type: "support",
          owner_user_id: "lab-user",
          partner_messages: [],
        },
      ],
    });

    const workspace = await loadWorkspace(client, "lab", "lab-user", "lab-org");

    assert.deepEqual(workspace.conversations.map(({ partnerRole, patient }) => ({ partnerRole, patient })), [
      { partnerRole: "pharmacy", patient: "Albany Pharmacy" },
      { partnerRole: "doctor", patient: "Dr. Ada" },
      { partnerRole: "support", patient: "RoseHeal Support" },
    ]);
  });

  const workspace = await loadWorkspace(client, "doctor", "doctor-1", null);

  assert.deepEqual(workspace.conversations.map(({ partnerRole, patient }) => ({ partnerRole, patient })), [
    { partnerRole: "lab", patient: "Fastgate Diagnostic Laboratory" },
    { partnerRole: "pharmacy", patient: "Albany Pharmacy" },
  ]);
  assert.deepEqual(workspace.conversations[0].chat.map(({ from, text }) => ({ from, text })), [
    { from: "doctor", text: "Doctor question" },
    { from: "lab", text: "Lab reply" },
  ]);
});

test("creates lab requests through the doctor-owned patient profile", async () => {
  const calls = [];
  const client = {
    from(table) {
      assert.equal(table, "organizations");
      return {
        select() { return this; },
        eq() { return this; },
        async single() { return { data: { id: "lab-1" }, error: null }; },
      };
    },
    async rpc(name, args) {
      calls.push({ name, args });
      return { data: { case_id: "case-1", request_id: "request-1" }, error: null };
    },
  };

  await persistAction(client, {
    type: "order+",
    order: {
      patientId: "doctor-patient-1",
      patient: "Registry Patient",
      age: "38",
      notes: "",
      urgent: false,
      orderCode: "LB-12345678",
      patientCode: "PT-ABCD2345",
      tests: ["CBC"],
      attachments: [],
    },
  }, { role: "doctor", userId: "doctor-1", organizationId: null });

  assert.equal(calls[0].name, "create_lab_request_for_patient");
  assert.equal(calls[0].args.p_patient_id, "doctor-patient-1");
  assert.equal("p_patient_name" in calls[0].args, false);
});

test("routes lab verification, processing, and result release through workflow RPCs", async () => {
  const calls = [];
  const client = {
    async rpc(name, args) {
      calls.push({ name, args });
      return { data: null, error: null };
    },
  };

  await persistAction(client, { type: "order:verify", requestCode: "LB-12345678", patientCode: "PT-ABCD2345" }, {
    role: "lab", userId: "lab-1", organizationId: "lab-org",
  });
  await persistAction(client, { type: "order~", id: "request-1", patch: { status: "processing" } }, {
    role: "lab", userId: "lab-1", organizationId: "lab-org",
  });
  await persistAction(client, { type: "order~", id: "request-1", patch: { status: "ready", results: [{ t: "CBC", v: "Normal" }], amount: 12000 } }, {
    role: "lab", userId: "lab-1", organizationId: "lab-org",
  });

  assert.deepEqual(calls, [
    { name: "verify_lab_request", args: { request_code: "LB-12345678", patient_code: "PT-ABCD2345" } },
    { name: "advance_lab_request", args: { p_request_id: "request-1" } },
    { name: "release_lab_results_with_spend", args: { request_id: "request-1", result_rows: [{ test_name: "CBC", value: "Normal" }], p_amount_ngn: 12000 } },
  ]);
});

test("persists pharmacy status changes and doctor-pharmacy messages", async () => {
  const calls = [];
  const inserted = [];
  const client = {
    from(table) {
      assert.equal(table, "messages");
      return {
        async insert(row) {
          inserted.push(row);
          return { error: null };
        },
      };
    },
    async rpc(name, args) {
      calls.push({ name, args });
      return { error: null };
    },
  };
  const context = { role: "pharmacy", userId: "pharmacy-user", organizationId: "pharmacy-org" };

  await persistAction(client, { type: "rx~", id: "prescription-1", patch: { status: "accepted" } }, context);
  await persistAction(client, { type: "rx~", id: "prescription-2", patch: { status: "dispensed", amount: 18000 } }, context);
  await persistAction(client, { type: "chat", id: "prescription-1", msg: { text: "Ready for pickup" } }, context);

  assert.deepEqual(calls, [
    {
      name: "update_prescription_status",
      args: { p_prescription_id: "prescription-1", p_status: "accepted", p_note: "" },
    },
    {
      name: "update_prescription_status_with_spend",
      args: { p_prescription_id: "prescription-2", p_status: "dispensed", p_note: "", p_amount_ngn: 18000 },
    },
  ]);
  assert.deepEqual(inserted, [{
    prescription_id: "prescription-1",
    sender_id: "pharmacy-user",
    body: "Ready for pickup",
  }]);
});

test("loads standalone doctor encounters, sourced history, and timeline entries", async () => {
  const patient = {
    id: "doctor-patient-1",
    display_name: "Registry Patient",
    patient_age: 38,
    patient_identities: { patient_code: "RH-1234567890ABCDEF" },
  };
  const historyEntry = {
    id: "history-1",
    doctor_patient_id: patient.id,
    category: "allergies",
    entry: "Penicillin",
    source_type: "patient_reported",
    source_details: "Patient interview",
    recorded_on: "2026-12-01",
    created_at: "2026-12-01T10:00:00Z",
    supersedes_id: null,
  };
  const timelineEntry = {
    id: "timeline-1",
    case_id: "encounter-1",
    prescription_id: null,
    actor_user_id: "doctor-1",
    actor_role: "doctor",
    stage: "encounter_opened",
    note: "Initial consultation",
    created_at: "2026-12-02T10:00:00Z",
    care_timeline_attachments: [],
  };
  const encounter = {
    id: "encounter-1",
    doctor_patient_id: patient.id,
    patient_name: patient.display_name,
    patient_age: patient.patient_age,
    encounter_title: "Initial consultation",
    encounter_type: "consultation",
    encounter_date: "2026-12-02T10:00:00Z",
    attachments: [],
    lab_requests: [],
    prescriptions: [],
  };
  const client = createClient({
    cases: [encounter],
    patients: [patient],
    patientHistory: [historyEntry],
    careTimeline: [timelineEntry],
  });

  const workspace = await loadWorkspace(client, "doctor", "doctor-1", null);

  assert.equal(workspace.orders.length, 0);
  assert.equal(workspace.encounters[0].patientId, patient.id);
  assert.equal(workspace.encounters[0].title, "Initial consultation");
  assert.equal(workspace.encounters[0].timeline[0].id, timelineEntry.id);
  assert.equal(workspace.patientHistory[0].sourceDetails, "Patient interview");
});

test("links encounter prescriptions and checkpoint updates without requiring a lab request", async () => {
  const calls = [];
  const client = {
    from(table) {
      assert.equal(table, "organizations");
      return {
        select() { return this; },
        eq() { return this; },
        async single() { return { data: { id: "pharmacy-1" }, error: null }; },
      };
    },
    async rpc(name, args) {
      calls.push({ name, args });
      if (name === "create_care_timeline_entry") return { data: "timeline-entry-1", error: null };
      return { data: "prescription-1", error: null };
    },
  };

  await persistAction(client, {
    type: "rx+",
    rx: {
      caseId: "encounter-1",
      items: [{ drug: "Medicine", how: "Once daily" }],
      interim: false,
      attachments: [],
    },
  }, { role: "doctor", userId: "doctor-1" });
  await persistAction(client, {
    type: "timeline+",
    entry: {
      caseId: "encounter-1",
      prescriptionId: "prescription-1",
      checkpointId: "checkpoint-1",
      note: "Follow-up evidence",
      attachments: [],
    },
  }, { role: "doctor", userId: "doctor-1" });

  assert.deepEqual(calls, [
    {
      name: "create_prescription",
      args: {
        p_case_id: "encounter-1",
        p_pharmacy_id: "pharmacy-1",
        p_interim: false,
        p_items: [{ drug: "Medicine", instructions: "Once daily" }],
      },
    },
    {
      name: "create_care_timeline_entry",
      args: {
        p_case_id: "encounter-1",
        p_prescription_id: "prescription-1",
        p_note: "Follow-up evidence",
        p_checkpoint_entry_id: "checkpoint-1",
      },
    },
  ]);
});

test("creates a lab request on an existing encounter and forwards urgency", async () => {
  const calls = [];
  const client = {
    from(table) {
      assert.equal(table, "organizations");
      return {
        select() { return this; },
        eq() { return this; },
        async single() { return { data: { id: "lab-1" }, error: null }; },
      };
    },
    async rpc(name, args) {
      calls.push({ name, args });
      return { data: { case_id: "encounter-1", request_id: "request-1" }, error: null };
    },
  };

  await persistAction(client, {
    type: "order+",
    order: {
      caseId: "encounter-1",
      orderCode: "LB-12345678",
      patientCode: "PT-ABCD2345",
      tests: ["CBC"],
      urgent: true,
      attachments: [],
    },
  }, { role: "doctor", userId: "doctor-1" });

  assert.equal(calls[0].name, "create_lab_request_for_encounter");
  assert.equal(calls[0].args.p_case_id, "encounter-1");
  assert.equal(calls[0].args.p_is_urgent, true);
});
