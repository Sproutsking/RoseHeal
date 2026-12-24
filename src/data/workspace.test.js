import assert from "node:assert/strict";
import test from "node:test";
import { loadWorkspace, persistAction, workflowCommentQuote } from "./workspace.js";

function createClient({ cases = [], catalogue = [], patients = [], patientReports = [], prescriptions = [], pharmacyWorkspace = [], partnerConversations = [] }, signFiles = async (paths) => paths.map((path) => ({
  path,
  signedUrl: `https://files.example/${encodeURIComponent(path)}`,
  error: null,
}))) {
  const rows = { cases, lab_catalogue: catalogue, doctor_patients: patients, doctor_patient_reports: patientReports, prescriptions, partner_conversations: partnerConversations };
  const signedUrlBatches = [];
  const rpcCalls = [];
  return {
    signedUrlBatches,
    rpcCalls,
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
    async rpc(name, args) {
      rpcCalls.push({ name, args });
      if (name === "ensure_doctor_partner_conversations") return { data: null, error: null };
      if (name === "pharmacy_workspace") return { data: pharmacyWorkspace, error: null };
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

test("keeps the workspace available when a private attachment cannot be signed", async () => {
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

  const workspace = await loadWorkspace(client, "doctor", "doctor-1", null);

  assert.equal(workspace.orders.length, 1);
  assert.equal(workspace.orders[0].attachments[0].url, undefined);
  assert.equal(workspace.orders[0].attachments[0].unavailable, true);
});

test("keeps pharmacy prescriptions visible when an attachment cannot be signed", async () => {
  const prescription = {
    id: "prescription-1",
    pharmacy_organization_id: "pharmacy-org",
    status: "sent",
    prescription_items: [{ drug: "Medicine", instructions: "Once daily" }],
    messages: [],
    attachments: [{
      id: "file-1",
      name: "file.pdf",
      object_path: "doctor/prescription-1/file",
      content_type: "application/pdf",
      byte_size: 10,
    }],
  };
  const pharmacyWorkspace = [{
    prescription_id: prescription.id,
    patient_name: "Test Patient",
  }];
  const client = createClient({ prescriptions: [prescription], pharmacyWorkspace }, async (paths) => paths.map((path) => ({
    path,
    signedUrl: null,
    error: "Either the object does not exist or you do not have access to it",
  })));

  const workspace = await loadWorkspace(client, "pharmacy", "pharmacy-user", "pharmacy-org");

  assert.equal(workspace.rx.length, 1);
  assert.equal(workspace.rx[0].status, "sent");
  assert.equal(workspace.rx[0].attachments[0].unavailable, true);
});

test("keeps a patient card identity linked to the doctor's private case timeline", async () => {
  const patient = {
    id: "doctor-patient-1",
    display_name: "Registry Patient",
    patient_age: 38,
    location: "Abuja",
    avatar_style: "female",
    avatar_path: "doctor-1/doctor-patient-1/avatar.webp",
    patient_identities: { patient_code: "RH-1234567890ABCDEF" },
    created_at: "2026-11-01T10:00:00Z",
    updated_at: "2026-12-01T10:00:00Z",
  };
  const record = doctorCase([]);
  record.doctor_patient_id = patient.id;
  const client = createClient({ cases: [record], patients: [patient] });

  const workspace = await loadWorkspace(client, "doctor", "doctor-1", null);

  assert.equal(workspace.patients[0].patientCode, "RH-1234567890ABCDEF");
  assert.equal(workspace.patients[0].location, "Abuja");
  assert.equal(workspace.patients[0].avatarStyle, "female");
  assert.equal(workspace.patients[0].avatarUrl, "https://files.example/doctor-1%2Fdoctor-patient-1%2Favatar.webp");
  assert.equal(workspace.orders[0].patientId, patient.id);
  assert.equal(workspace.orders[0].patient, patient.display_name);
});

test("uses the default avatar if a private patient photo cannot be signed", async () => {
  const patient = {
    id: "doctor-patient-1",
    display_name: "Registry Patient",
    patient_age: 38,
    avatar_style: "female",
    avatar_path: "doctor-1/doctor-patient-1/avatar.webp",
    patient_identities: { patient_code: "RH-1234567890ABCDEF" },
  };
  const client = createClient({ patients: [patient] }, async (paths) => paths.map((path) => ({
    path,
    signedUrl: null,
    error: "Either the object does not exist or you do not have access to it",
  })));

  const workspace = await loadWorkspace(client, "doctor", "doctor-1", null);

  assert.equal(workspace.patients[0].avatarUrl, undefined);
  assert.equal(workspace.patients[0].avatarUnavailable, true);
});

test("maps one-to-one lab request embeds returned as objects", async () => {
  const record = doctorCase([]);
  record.lab_requests = {
    ...record.lab_requests[0],
    lab_request_secrets: { patient_code: "PT-ABCD2345" },
  };
  const client = createClient({ cases: [record] });

  const workspace = await loadWorkspace(client, "doctor", "doctor-1", null);

  assert.equal(workspace.orders.length, 1);
  assert.equal(workspace.orders[0].orderCode, "LB-12345678");
  assert.equal(workspace.orders[0].patientCode, "PT-ABCD2345");
});

test("registers patient profiles with compact profile details", async () => {
  const calls = [];
  const client = {
    async rpc(name, args) {
      calls.push({ name, args });
      return { data: { id: "patient-1", patient_code: "RH-1234567890ABCDEF" }, error: null };
    },
  };

  await persistAction(client, {
    type: "patient+",
    patient: { displayName: "A Patient", age: "36", location: "Abuja", patientCode: "" },
  }, { role: "doctor", userId: "doctor-1", organizationId: null });

  assert.deepEqual(calls, [{
    name: "register_doctor_patient_profile",
    args: {
      p_display_name: "A Patient",
      p_patient_age: 36,
      p_patient_code: null,
      p_location: "Abuja",
      p_avatar_style: "initials",
      p_phone: null,
      p_sex: null,
    },
  }]);
});

test("loads patient reports with their care-event links", async () => {
  const patient = {
    id: "patient-1",
    doctor_id: "doctor-1",
    display_name: "Test Patient",
    patient_age: 40,
    patient_identities: { patient_code: "RH-1234567890ABCDEF" },
  };
  const record = doctorCase([]);
  record.doctor_patient_id = patient.id;
  const report = {
    id: "report-1",
    doctor_patient_id: patient.id,
    parent_lab_request_id: "request-1",
    parent_prescription_id: null,
    title: "Follow-up note",
    body: "Discussed next steps with the patient.",
    created_at: "2026-12-03T10:00:00Z",
  };
  const workspace = await loadWorkspace(createClient({ cases: [record], patients: [patient], patientReports: [report] }), "doctor", "doctor-1", null);

  assert.deepEqual(workspace.patientReports, [{
    id: "report-1",
    patientId: patient.id,
    parentLabRequestId: "request-1",
    parentPrescriptionId: null,
    title: "Follow-up note",
    body: "Discussed next steps with the patient.",
    createdAt: report.created_at,
  }]);
});

test("creates a patient report linked to its care event", async () => {
  const client = createClient({});

  await persistAction(client, {
    type: "patient-report+",
    report: {
      patientId: "patient-1",
      title: " Follow-up ",
      body: " Care note ",
      parentKind: "lab",
      parentId: "request-1",
    },
  }, { role: "doctor", userId: "doctor-1", organizationId: null });

  assert.deepEqual(client.rpcCalls.find(({ name }) => name === "create_doctor_patient_report"), {
    name: "create_doctor_patient_report",
    args: {
      p_patient_id: "patient-1",
      p_title: "Follow-up",
      p_body: "Care note",
      p_lab_request_id: "request-1",
      p_prescription_id: null,
    },
  });
});

test("rejects patient reports from non-doctor workspaces", async () => {
  const client = createClient({});

  await assert.rejects(
    persistAction(client, {
      type: "patient-report+",
      report: { patientId: "patient-1", title: "Report", body: "Note" },
    }, { role: "pharmacy", userId: "pharmacy-1", organizationId: "pharmacy-org" }),
    /Only a doctor can add patient reports/,
  );
  assert.equal(client.rpcCalls.some(({ name }) => name === "create_doctor_patient_report"), false);
});

test("sends manually entered test names with a lab request", async () => {
  const rpcCalls = [];
  const client = {
    from(table) {
      assert.equal(table, "organizations");
      const query = {
        select() { return query; },
        eq() { return query; },
        async maybeSingle() { return { data: { id: "lab-1" }, error: null }; },
      };
      return query;
    },
    async rpc(name, args) {
      rpcCalls.push({ name, args });
      return { data: { case_id: "case-1" }, error: null };
    },
  };

  await persistAction(client, {
    type: "order+",
    order: {
      patientId: "patient-1",
      notes: "",
      urgent: false,
      orderCode: "LB-12345678",
      patientCode: "PT-ABCD2345",
      tests: ["Custom test requested by doctor"],
      attachments: [],
    },
  }, { role: "doctor", userId: "doctor-1", organizationId: null });

  assert.deepEqual(rpcCalls, [{
    name: "create_lab_request_for_patient",
    args: {
      p_patient_id: "patient-1",
      p_clinical_notes: "",
      p_is_urgent: false,
      p_lab_id: "lab-1",
      p_request_code: "LB-12345678",
      p_verification_code: "PT-ABCD2345",
      p_requested_tests: ["Custom test requested by doctor"],
    },
  }]);
});

test("uploads patient photos privately before saving their profile path", async () => {
  const rpcCalls = [];
  const uploads = [];
  const client = {
    storage: {
      from(bucket) {
        assert.equal(bucket, "patient-avatars");
        return {
          async upload(path, file, options) {
            uploads.push({ path, file, options });
            return { error: null };
          },
        };
      },
    },
    async rpc(name, args) {
      rpcCalls.push({ name, args });
      return { error: null };
    },
  };
  const photo = { type: "image/png", size: 1024 };

  await persistAction(client, {
    type: "patient~",
    patient: {
      id: "patient-1",
      displayName: "A Patient",
      age: "",
      location: "Abuja",
      avatarStyle: "female",
      avatarPath: null,
      avatarFile: photo,
      clearAvatar: false,
    },
  }, { role: "doctor", userId: "doctor-1", organizationId: null });

  assert.equal(uploads.length, 1);
  assert.match(uploads[0].path, /^doctor-1\/patient-1\/.+\.png$/);
  assert.equal(uploads[0].file, photo);
  assert.deepEqual(uploads[0].options, { contentType: "image/png", upsert: false });
  assert.equal(rpcCalls[0].name, "update_doctor_patient_profile");
  assert.equal(rpcCalls[0].args.p_avatar_path, uploads[0].path);
});

test("loads prescription messages in chronological order with their timestamps", async () => {
  const record = doctorCase([]);
  const prescription = {
    id: "prescription-1",
    case_id: "case-1",
    patient_name: "Test Patient",
    created_at: "2026-12-02T10:00:00Z",
    prescription_items: [{ drug: "Medicine", instructions: "Once daily" }],
    messages: [
      { sender_id: "pharmacy-1", body: "Second message", created_at: "2026-12-02T10:02:00Z" },
      { sender_id: "doctor-1", body: "First message", created_at: "2026-12-02T10:01:00Z" },
    ],
    attachments: [],
  };
  const client = createClient({ cases: [record], prescriptions: [prescription] });

  const workspace = await loadWorkspace(client, "doctor", "doctor-1", null);

  assert.deepEqual(workspace.rx[0].chat.map(({ text, from, createdAt }) => ({ text, from, createdAt })), [
    { text: "First message", from: "doctor", createdAt: "2026-12-02T10:01:00Z" },
    { text: "Second message", from: "pharmacy", createdAt: "2026-12-02T10:02:00Z" },
  ]);
});

test("loads a patient-linked prescription without a lab case", async () => {
  const patient = {
    id: "patient-1",
    display_name: "Registry Patient",
    patient_age: 38,
    location: "Abuja",
    avatar_style: "initials",
    avatar_path: null,
    patient_identities: { patient_code: "RH-1234567890ABCDEF" },
  };
  const prescription = {
    id: "prescription-1",
    case_id: null,
    doctor_patient_id: patient.id,
    created_at: "2026-12-18T10:00:00Z",
    prescription_items: [{ drug: "Medicine", instructions: "Once daily" }],
    messages: [],
    attachments: [],
  };
  const client = createClient({ patients: [patient], prescriptions: [prescription] });

  const workspace = await loadWorkspace(client, "doctor", "doctor-1", null);

  assert.equal(workspace.rx[0].patientId, patient.id);
  assert.equal(workspace.rx[0].patient, patient.display_name);
  assert.equal(workspace.rx[0].orderId, null);
});

test("loads lab, pharmacy, and support conversations for a doctor", async () => {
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
      {
        id: "doctor-support",
        conversation_type: "support",
        owner_user_id: "doctor-1",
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

  test("loads the support conversation for a pharmacy account", async () => {
    const client = createClient({
      partnerConversations: [{
        id: "pharmacy-support",
        conversation_type: "support",
        owner_user_id: "pharmacy-user",
        partner_messages: [],
      }],
    });

    const workspace = await loadWorkspace(client, "pharmacy", "pharmacy-user", "pharmacy-org");

    assert.deepEqual(workspace.conversations.map(({ partnerRole, patient }) => ({ partnerRole, patient })), [
      { partnerRole: "support", patient: "RoseHeal Support" },
    ]);
  });

  const workspace = await loadWorkspace(client, "doctor", "doctor-1", null);

  assert.deepEqual(workspace.conversations.map(({ partnerRole, patient }) => ({ partnerRole, patient })), [
    { partnerRole: "lab", patient: "Fastgate Diagnostic Laboratory" },
    { partnerRole: "pharmacy", patient: "Albany Pharmacy" },
    { partnerRole: "support", patient: "RoseHeal Support" },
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
        async maybeSingle() { return { data: { id: "lab-1" }, error: null }; },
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

test("checks laboratory availability before allowing a new lab request flow", async () => {
  const client = {
    from(table) {
      assert.equal(table, "organizations");
      return {
        select() { return this; },
        eq() { return this; },
        async maybeSingle() { return { data: null, error: null }; },
      };
    },
    async rpc() {
      assert.fail("A lab request must not be submitted without an active laboratory.");
    },
  };

  await assert.rejects(
    persistAction(client, { type: "partner:availability", role: "lab" }, {
      role: "doctor", userId: "doctor-1", organizationId: null,
    }),
    /No active laboratory is available/,
  );
});

test("refuses a prescription with a clear error when no active pharmacy is configured", async () => {
  const client = {
    from(table) {
      assert.equal(table, "organizations");
      return {
        select() { return this; },
        eq() { return this; },
        async maybeSingle() { return { data: null, error: null }; },
      };
    },
    async rpc() {
      assert.fail("A prescription must not be submitted without an active pharmacy.");
    },
  };

  await assert.rejects(
    persistAction(client, { type: "rx+", rx: { patientId: "patient-1", items: [], attachments: [] } }, {
      role: "doctor", userId: "doctor-1", organizationId: null,
    }),
    /No active pharmacy is available/,
  );
});

test("creates a prescription for the active Albany pharmacy", async () => {
  const calls = [];
  const queriedTables = [];
  const client = {
    from(table) {
      queriedTables.push(table);
      return {
        select() { return this; },
        eq() { return this; },
        async maybeSingle() { return { data: { id: "pharmacy-1" }, error: null }; },
      };
    },
    async rpc(name, args) {
      calls.push({ name, args });
      return { data: "prescription-1", error: null };
    },
  };

  await persistAction(client, {
    type: "rx+",
    rx: { patientId: "patient-1", caseId: null, interim: false, items: [{ drug: "Medicine", how: "Daily" }], attachments: [] },
  }, { role: "doctor", userId: "doctor-1", organizationId: null });

  assert.deepEqual(queriedTables, ["organizations"]);
  assert.deepEqual(calls, [{
    name: "create_patient_prescription",
    args: {
      p_patient_id: "patient-1",
      p_case_id: null,
      p_pharmacy_id: "pharmacy-1",
      p_interim: false,
      p_items: [{ drug: "Medicine", instructions: "Daily" }],
    },
  }]);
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

test("quotes lab decline reasons and pharmacy comments into workflow chat", () => {
  assert.equal(
    workflowCommentQuote("lab", { type: "order:review", accept: false, reason: "  Sample could not be processed.  " }),
    "“Sample could not be processed.”\n\n— Laboratory workflow update",
  );
  assert.equal(
    workflowCommentQuote("pharmacy", { type: "rx~", patch: { status: "substitute", note: "Alternative unavailable" } }),
    "“Alternative unavailable”\n\n— Pharmacy workflow update",
  );
  assert.equal(
    workflowCommentQuote("pharmacy", { type: "rx~", patch: { status: "accepted", note: "Existing note" } }),
    null,
  );
  assert.equal(
    workflowCommentQuote("lab", { type: "order:review", accept: true, reason: "" }),
    null,
  );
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
