import { normalizeCatalogueName } from "../lib/catalogueCsv.js";

const fail = (error) => {
  if (error) throw error;
};

const signedUrlCache = new WeakMap();
const SIGNED_URL_CACHE_MS = 50 * 60 * 1000;

async function getSignedUrls(client, bucket, paths) {
  const now = Date.now();
  const signedUrls = new Map();
  const missing = [];
  let clientCache = signedUrlCache.get(client);
  if (!clientCache) {
    clientCache = new Map();
    signedUrlCache.set(client, clientCache);
  }
  for (const path of paths) {
    const key = `${bucket}:${path}`;
    const cached = clientCache.get(key);
    if (cached && cached.expiresAt > now) signedUrls.set(path, cached.url);
    else missing.push(path);
  }
  const batches = [];
  for (let offset = 0; offset < missing.length; offset += 100) {
    batches.push(missing.slice(offset, offset + 100));
  }
  const results = await Promise.all(batches.map(async (batch) => {
    const { data, error } = await client.storage.from(bucket).createSignedUrls(batch, 3600);
    return { batch, data, error };
  }));
  for (const { batch, data, error } of results) {
    if (error) continue;
    for (const item of data || []) {
      if (!item.path || item.error || !item.signedUrl) continue;
      signedUrls.set(item.path, item.signedUrl);
      clientCache.set(`${bucket}:${item.path}`, {
        url: item.signedUrl,
        expiresAt: now + SIGNED_URL_CACHE_MS,
      });
    }
  }
  return signedUrls;
}

async function getActivePartnerOrganization(client, role) {
  const partner = role === "lab"
    ? { slug: "fastgate-gwarinpa", unavailable: "No active laboratory is available right now. Contact a RoseHeal administrator." }
    : role === "pharmacy"
      ? { slug: "albany-gwarinpa", unavailable: "No active pharmacy is available right now. Contact a RoseHeal administrator." }
      : null;
  if (!partner) throw new Error("The requested partner workspace is not supported.");

  const { data, error } = await client.from("organizations")
    .select("id")
    .eq("slug", partner.slug)
    .eq("role", role)
    .eq("active", true)
    .maybeSingle();
  fail(error);
  if (!data) throw new Error(partner.unavailable);
  return data;
}

const shortTime = (value) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Time unavailable" : date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
};

const mapMessages = (messages = [], userId, role, partnerRole = "pharmacy") => [...messages]
  .sort((a, b) => {
    const first = Date.parse(a.created_at);
    const second = Date.parse(b.created_at);
    return (Number.isNaN(first) ? Number.POSITIVE_INFINITY : first) - (Number.isNaN(second) ? Number.POSITIVE_INFINITY : second);
  })
  .map((message) => ({
    id: message.id,
    senderId: message.sender_id,
    from: message.sender_id === userId ? role : partnerRole,
    text: message.body,
    createdAt: message.created_at,
    editedAt: message.edited_at,
    at: shortTime(message.created_at),
    attachments: Array.isArray(message.attachments) ? message.attachments : [],
  }));

const firstRelated = (relation) => Array.isArray(relation) ? relation[0] : relation;

const isMissingPatientRecordSchema = (error) => (
  ["PGRST205", "42P01"].includes(error?.code)
  || /doctor_patient_(comments|reports).*(not found|schema cache)|could not find the table.*doctor_patient_(comments|reports)/i.test(error?.message || "")
);

export async function mapAttachments(client, records = [], bucket = "care-files") {
  const objectPaths = [...new Set(records.map((record) => record.object_path).filter(Boolean))];
  const unavailablePaths = new Set();
  const signedUrls = await getSignedUrls(client, bucket, objectPaths);
  objectPaths.forEach((path) => {
    if (!signedUrls.has(path)) unavailablePaths.add(path);
  });
  return records.map((record) => ({
    id: record.id,
    name: record.name,
    url: record.object_path ? signedUrls.get(record.object_path) : record.shared_url,
    unavailable: Boolean(record.object_path && (unavailablePaths.has(record.object_path) || !signedUrls.has(record.object_path))),
    contentType: record.content_type,
    size: record.byte_size,
    objectPath: record.object_path || null,
    bucket: record.object_path ? bucket : null,
  }));
}

async function mapPatientAvatars(client, patients) {
  const paths = [...new Set(patients.map((patient) => patient.avatarPath).filter(Boolean))];
  const unavailablePaths = new Set();
  const signedUrls = await getSignedUrls(client, "patient-avatars", paths);
  paths.forEach((path) => {
    if (!signedUrls.has(path)) unavailablePaths.add(path);
  });
  return patients.map((patient) => ({
    ...patient,
    avatarUrl: patient.avatarPath ? signedUrls.get(patient.avatarPath) : "",
    avatarUnavailable: Boolean(patient.avatarPath && (unavailablePaths.has(patient.avatarPath) || !signedUrls.has(patient.avatarPath))),
  }));
}

async function uploadAttachments(client, attachments = [], { caseId, prescriptionId, userId }) {
  for (const attachment of attachments) {
    if (attachment.file) {
      const path = `${userId}/${prescriptionId || caseId}/${crypto.randomUUID()}`;
      const contentType = attachment.file.type || "application/pdf";
      const { error: uploadError } = await client.storage.from("care-files").upload(path, attachment.file, {
        contentType,
        upsert: false,
      });
      fail(uploadError);
      const { error: metadataError } = await client.from("attachments").insert({
        case_id: prescriptionId ? null : caseId,
        prescription_id: prescriptionId || null,
        name: attachment.name,
        object_path: path,
        content_type: contentType,
        byte_size: attachment.file.size,
      });
      fail(metadataError);
    } else if (attachment.url) {
      const { error } = await client.from("attachments").insert({
        case_id: prescriptionId ? null : caseId,
        prescription_id: prescriptionId || null,
        name: attachment.name,
        shared_url: attachment.url,
      });
      fail(error);
    }
  }
}

export async function uploadChatAttachments(client, attachments = [], { targetId, targetType, userId }) {
  const uploadedPaths = [];
  const metadata = [];
  try {
    for (const attachment of attachments) {
      if (!attachment.file) continue;
      const path = `${userId}/${targetType}/${targetId}/${crypto.randomUUID()}`;
      const contentType = attachment.file.type || "application/pdf";
      const { error } = await client.storage.from("chat-files").upload(path, attachment.file, {
        contentType,
        upsert: false,
      });
      fail(error);
      uploadedPaths.push(path);
      metadata.push({
        id: crypto.randomUUID(),
        name: attachment.name,
        object_path: path,
        content_type: contentType,
        byte_size: attachment.file.size,
      });
    }
    return { metadata, uploadedPaths };
  } catch (error) {
    if (uploadedPaths.length) {
      const { error: cleanupError } = await client.storage.from("chat-files").remove(uploadedPaths);
      if (cleanupError) {
        throw new Error(`${error.message || "Attachment upload failed."} Cleanup also failed: ${cleanupError.message}`);
      }
    }
    throw error;
  }
}

export async function throwAfterChatCleanup(client, paths, error) {
  if (paths.length) {
    const { error: cleanupError } = await client.storage.from("chat-files").remove(paths);
    if (cleanupError) {
      throw new Error(`${error.message || "Message could not be sent."} Uploaded files could not be removed: ${cleanupError.message}`);
    }
  }
  throw error;
}

async function uploadPatientAvatar(client, userId, patientId, file) {
  const extensions = new Map([
    ["image/jpeg", "jpg"],
    ["image/png", "png"],
    ["image/webp", "webp"],
  ]);
  const extension = extensions.get(file?.type);
  if (!extension) throw new Error("Choose a JPEG, PNG, or WebP patient photo.");
  if (file.size <= 0 || file.size > 5 * 1024 * 1024) {
    throw new Error("Patient photos must be smaller than 5 MB.");
  }
  if (!globalThis.crypto?.randomUUID) throw new Error("Secure photo storage is unavailable.");
  const path = `${userId}/${patientId}/${globalThis.crypto.randomUUID()}.${extension}`;
  const { error } = await client.storage.from("patient-avatars").upload(path, file, {
    contentType: file.type,
    upsert: false,
  });
  fail(error);
  return path;
}

async function removePatientAvatar(client, path) {
  if (!path) return;
  const { error } = await client.storage.from("patient-avatars").remove([path]);
  fail(error);
}

async function uploadPatientReport(client, userId, patientId, reportId, file) {
  const extensions = new Map([
    ["application/pdf", "pdf"],
    ["image/jpeg", "jpg"],
    ["image/png", "png"],
    ["image/webp", "webp"],
  ]);
  const extension = extensions.get(file?.type);
  if (!extension) throw new Error("Choose a PDF, JPEG, PNG, or WebP patient report.");
  if (file.size <= 0 || file.size > 10 * 1024 * 1024) {
    throw new Error("Patient report files must be 10 MB or smaller.");
  }
  if (!globalThis.crypto?.randomUUID) throw new Error("Secure patient report storage is unavailable.");
  const path = `${userId}/${patientId}/${reportId}/${globalThis.crypto.randomUUID()}.${extension}`;
  const { error } = await client.storage.from("patient-reports").upload(path, file, {
    contentType: file.type,
    upsert: false,
  });
  fail(error);
  return path;
}

async function updatePatientProfile(client, patient, avatarPath) {
  const { error } = await client.rpc("update_doctor_patient_profile", {
    p_patient_id: patient.id,
    p_display_name: patient.displayName,
    p_patient_age: patient.age ? Number(patient.age) : null,
    p_location: patient.location || null,
    p_avatar_style: patient.avatarStyle || "initials",
    p_avatar_path: avatarPath,
    p_phone: patient.phone || null,
    p_sex: patient.sex || null,
  });
  fail(error);
}

function partialSaveError(error, recordName) {
  const partialError = new Error(`${recordName} was saved, but an attachment failed to upload. Do not resubmit; the saved record may be missing files.`);
  partialError.cause = error;
  partialError.partialSave = true;
  partialError.partialSaveRecord = recordName;
  return partialError;
}

async function loadCoreConversations(client, role, userId, organizationId) {
  const direct = await queryConversations(client, role, userId, organizationId, true);
  fail(direct.error);
  if (direct.data?.length) return direct.data;
  const { error } = await client.rpc("ensure_doctor_partner_conversations");
  fail(error);
  const ensured = await queryConversations(client, role, userId, organizationId, true);
  fail(ensured.error);
  return ensured.data || [];
}

function queryConversations(client, role, userId, organizationId, core = false) {
  const query = client.from("partner_conversations");
  const messages = core
    ? ""
    : "partner_messages(id,sender_id,body,created_at,edited_at,attachments)";
  const messageSelect = messages ? `, ${messages}` : "";
  if (role === "doctor") {
    return query
      .select(`id, doctor_id, owner_user_id, organization_id, counterpart_organization_id, conversation_type, updated_at, organization:organizations!partner_conversations_organization_id_fkey(id,name,role), counterpart:organizations!partner_conversations_counterpart_organization_id_fkey(id,name,role)${messageSelect}`)
      .or(`doctor_id.eq.${userId},owner_user_id.eq.${userId}`)
      .order("updated_at", { ascending: false });
  }

  return query
    .select(`id, doctor_id, owner_user_id, organization_id, counterpart_organization_id, conversation_type, updated_at, organization:organizations!partner_conversations_organization_id_fkey(id,name,role), counterpart:organizations!partner_conversations_counterpart_organization_id_fkey(id,name,role), profiles(display_name)${messageSelect}`)
    .or(`organization_id.eq.${organizationId},counterpart_organization_id.eq.${organizationId},owner_user_id.eq.${userId}`)
    .order("updated_at", { ascending: false });
}

function mapConversations(rows, role, userId, organizationId) {
  return (rows || []).map((conversation) => {
    const organization = conversation.organization || {};
    const counterpart = conversation.counterpart || {};
    const isSupport = conversation.conversation_type === "support";
    const isPartnerPair = conversation.conversation_type === "partner_partner";
    const partnerRole = isSupport ? "support" : isPartnerPair
      ? (organization.id === organizationId ? counterpart.role : organization.role)
      : role === "doctor" ? organization.role : "doctor";
    const partnerName = isSupport
      ? "RoseHeal Support"
      : isPartnerPair
        ? (organization.id === organizationId ? counterpart.name : organization.name)
        : role === "doctor"
          ? organization.name
          : conversation.profiles?.display_name || "Doctor";
    return {
      id: conversation.id,
      patient: partnerName,
      partnerName,
      partnerRole,
      partnerOrganizationId: role === "doctor" ? organization.id || null : null,
      context: isSupport ? "RoseHeal support" : isPartnerPair ? `${partnerName} care team` : role === "doctor" ? `${organization.name} care team` : "Doctor care conversation",
      dispatchType: "partner-chat",
      chat: mapMessages(conversation.partner_messages, userId, role, partnerRole),
    };
  });
}

export async function loadCoreSection(client, role, userId, organizationId, sec, onPartial) {
  const conversations = sec === "msgs"
    ? loadCoreConversations(client, role, userId, organizationId)
      .then((data) => ({ data, error: null }))
    : Promise.resolve({ data: [], error: null });
  const labOrders = role === "lab" && ["home", "queue", "verify", "results"].includes(sec)
    ? client.from("cases")
      .select("id, patient_name, patient_age, clinical_notes, urgent, attachments(*), lab_requests(id,request_code,tests,status,created_at,lab_organization_id,cancellation_reason,cancelled_at,lab_results(test_name,value),lab_request_secrets(patient_code))")
      .order("created_at", { ascending: false })
    : Promise.resolve({ data: [], error: null });
  const pharmacyRx = role === "pharmacy" && ["home", "incoming", "done"].includes(sec)
    ? Promise.all([
      client.rpc("pharmacy_workspace"),
      client.from("prescriptions")
        .select("id,pharmacy_organization_id,status,interim,note,cancellation_reason,cancelled_at,patient_verified_at,created_at,prescription_items(drug,instructions),attachments(*)")
        .eq("pharmacy_organization_id", organizationId)
        .order("created_at", { ascending: false }),
    ])
    : Promise.resolve(null);
  const doctorCases = role === "doctor" && ["home", "cases", "rx", "patients"].includes(sec)
    ? client.from("cases")
        .select("id, patient_name, patient_age, clinical_notes, urgent, doctor_patient_id, lab_requests(id,request_code,tests,status,created_at,cancellation_reason,cancelled_at)")
        .order("created_at", { ascending: false })
    : Promise.resolve({ data: [], error: null });
  const doctorRx = role === "doctor" && ["home", "cases", "rx", "patients"].includes(sec)
    ? client.from("prescriptions")
        .select("id,doctor_patient_id,case_id,status,interim,note,cancellation_reason,cancelled_at,created_at,prescription_items(drug,instructions)")
        .eq("doctor_id", userId)
        .order("created_at", { ascending: false })
        .then(async (result) => {
          fail(result.error);
          const codes = await client.rpc("doctor_pharmacy_patient_codes");
          fail(codes.error);
          return { ...result, patientCodes: codes.data || [] };
        })
    : Promise.resolve({ data: [], error: null });
  const doctorPatients = role === "doctor" && ["home", "cases", "rx", "patients"].includes(sec)
    ? client.from("doctor_patients")
        .select("id,display_name,patient_age,location,phone,sex,avatar_style,avatar_path,created_at,updated_at,patient_identities(patient_code)")
        .order("updated_at", { ascending: false })
    : Promise.resolve({ data: [], error: null });
  const stock = role === "pharmacy" && sec === "stock"
    ? client.from("pharmacy_stock").select("id,drug,quantity,strength,price_ngn,active").eq("organization_id", organizationId).order("drug").order("strength")
    : Promise.resolve({ data: [], error: null });
  const catalogue = role === "lab" && sec === "tests"
    ? client.from("lab_catalogue").select("id,test_name,price_ngn,turnaround_hours").eq("organization_id", organizationId).order("test_name")
    : Promise.resolve({ data: [], error: null });
  const publish = (partial) => {
    if (onPartial) onPartial(partial);
  };
  conversations.then((result) => {
    if (!result.error) publish({ conversations: mapConversations(result.data, role, userId, organizationId) });
  });
  labOrders.then(async (result) => {
    if (!result.error) publish({ orders: await mapLabOrders(client, result.data) });
  });
  pharmacyRx?.then(async (result) => {
    if (!result?.[0]?.data || !result?.[1]?.data || result?.[0]?.error || result?.[1]?.error) return;
    publish({ rx: await mapPharmacyRx(client, result) });
  });
  doctorCases.then((result) => {
    if (!result.error) publish({ orders: mapDoctorOrders(result.data) });
  });
  doctorRx.then((result) => {
    if (!result.error) publish({ rx: mapDoctorRx(result.data, doctorPatients, new Map(), new Map(), result.patientCodes) });
  });
  doctorPatients.then((result) => {
    if (!result.error) publish({ patients: mapDoctorPatients(result.data) });
  });
  stock.then((result) => {
    if (!result.error) publish({ stock: mapStock(result.data) });
  });
  catalogue.then((result) => {
    if (!result.error) publish({ catalogue: mapCatalogue(result.data) });
  });
  const [conversationResult, labResult, pharmacyResult, doctorCaseResult, doctorRxResult, doctorPatientResult, stockResult, catalogueResult] = await Promise.all([
    conversations, labOrders, pharmacyRx, doctorCases, doctorRx, doctorPatients, stock, catalogue,
  ]);
  fail(conversationResult.error);
  fail(labResult.error);
  fail(stockResult.error);
  fail(catalogueResult.error);
  if (pharmacyResult) {
    fail(pharmacyResult[0].error);
    fail(pharmacyResult[1].error);
  }
  fail(doctorCaseResult.error);
  fail(doctorRxResult.error);
  fail(doctorPatientResult.error);
  const result = {
    conversations: mapConversations(conversationResult.data, role, userId, organizationId),
    orders: [],
    rx: [],
    patients: [],
    stock: (stockResult.data || []).map((item) => ({
      id: item.id, drug: item.drug, qty: item.quantity, strength: item.strength || "",
      price: item.price_ngn || 0, active: item.active !== false,
    })),
    catalogue: (catalogueResult.data || []).map((item) => ({
      id: item.id, test: item.test_name, price: item.price_ngn, hrs: item.turnaround_hours,
    })),
  };
  if (labResult.data) {
    result.orders = await mapLabOrders(client, labResult.data);
  }
  if (pharmacyResult) {
    result.rx = await mapPharmacyRx(client, pharmacyResult);
  }
  if (role === "doctor") {
    const caseResult = doctorCaseResult;
    const prescriptionResult = doctorRxResult;
    const patientResult = doctorPatientResult;
    const patientCodes = await client.rpc("doctor_pharmacy_patient_codes");
    fail(patientCodes.error);
    const patientById = new Map((patientResult.data || []).map((patient) => [patient.id, {
      displayName: patient.display_name,
    }]));
    const caseById = new Map((caseResult.data || []).map((item) => [item.id, item]));
    result.orders = mapDoctorOrders(caseResult.data);
    const orderByCase = new Map(result.orders.map((order) => [order.caseId, order.id]));
    result.rx = mapDoctorRx(prescriptionResult.data, patientResult, caseById, orderByCase, patientCodes.data || []);
    result.patients = mapDoctorPatients(patientResult.data);
  }
  return result;
}

async function mapLabOrders(client, rows) {
  const mapped = (rows || []).flatMap((item) => {
      const request = firstRelated(item.lab_requests);
      if (!request) return [];
      const secret = firstRelated(request.lab_request_secrets);
      return [{
        id: request.id, caseId: item.id, patient: item.patient_name,
        age: item.patient_age == null ? "" : String(item.patient_age),
        patientCode: secret?.patient_code || "", orderCode: request.request_code,
        createdAt: request.created_at, tests: request.tests, notes: item.clinical_notes,
        urgent: item.urgent, status: request.status,
        cancellationReason: request.cancellation_reason || "",
        cancelledAt: request.cancelled_at || null,
        results: request.lab_results?.map((entry) => ({ t: entry.test_name, v: entry.value })) || null,
        timeline: [], attachmentRecords: item.attachments || [], at: shortTime(request.created_at),
      }];
  });
  const attachments = await mapAttachments(client, mapped.flatMap((order) => order.attachmentRecords));
  const attachmentsById = new Map(attachments.map((attachment) => [attachment.id, attachment]));
  return mapped.map((order) => ({
    ...order,
    attachments: order.attachmentRecords.map((attachment) => attachmentsById.get(attachment.id)).filter(Boolean),
  }));
}

async function mapPharmacyRx(client, result) {
  if (!result?.[0]?.data || !result?.[1]?.data) return [];
  const detailsById = new Map(result[0].data.map((item) => [item.prescription_id, item]));
  const mapped = (result[1].data || []).flatMap((prescription) => {
      const details = detailsById.get(prescription.id);
      if (!details) return [];
      return [{
        id: prescription.id, patient: details.patient_name,
        items: prescription.prescription_items?.map((item) => ({ drug: item.drug, how: item.instructions })) || [],
        interim: prescription.interim, status: prescription.status, note: prescription.note,
        patientVerifiedAt: prescription.patient_verified_at || null,
        cancellationReason: prescription.cancellation_reason || "",
        cancelledAt: prescription.cancelled_at || null,
        timeline: [], chat: [], attachmentRecords: prescription.attachments || [],
      }];
  });
  const attachments = await mapAttachments(client, mapped.flatMap((prescription) => prescription.attachmentRecords));
  const attachmentsById = new Map(attachments.map((attachment) => [attachment.id, attachment]));
  return mapped.map((prescription) => ({
    ...prescription,
    attachments: prescription.attachmentRecords.map((attachment) => attachmentsById.get(attachment.id)).filter(Boolean),
  }));
}

function mapDoctorOrders(rows) {
  return (rows || []).flatMap((item) => {
      const request = firstRelated(item.lab_requests);
      if (!request) return [];
      return [{
        id: request.id, caseId: item.id, patientId: item.doctor_patient_id,
        patient: item.patient_name, age: item.patient_age == null ? "" : String(item.patient_age),
        createdAt: request.created_at, tests: request.tests, urgent: item.urgent,
        status: request.status, cancellationReason: request.cancellation_reason || "",
        cancelledAt: request.cancelled_at || null, timeline: [], attachmentRecords: [],
      }];
  });
}

function mapDoctorRx(rows, patientResult, caseById = new Map(), orderByCase = new Map(), patientCodes = []) {
  const patientById = new Map((patientResult?.data || []).map((patient) => [patient.id, {
    displayName: patient.display_name,
  }]));
  const patientCodeByPrescription = new Map(patientCodes.map((item) => [item.prescription_id, item.patient_code]));
  return (rows || []).map((prescription) => ({
      id: prescription.id,
      orderId: orderByCase.get(prescription.case_id) || null,
      patientId: prescription.doctor_patient_id,
      patient: patientById.get(prescription.doctor_patient_id)?.displayName
        || caseById.get(prescription.case_id)?.patient_name
        || "Patient",
      createdAt: prescription.created_at,
      items: prescription.prescription_items?.map((item) => ({ drug: item.drug, how: item.instructions })) || [],
      interim: prescription.interim, status: prescription.status, note: prescription.note,
      cancellationReason: prescription.cancellation_reason || "",
      cancelledAt: prescription.cancelled_at || null,
      patientCode: patientCodeByPrescription.get(prescription.id) || "",
      timeline: [], chat: [], attachmentRecords: [],
  }));
}

function mapDoctorPatients(rows) {
  return (rows || []).map((patient) => ({
      id: patient.id, displayName: patient.display_name,
      age: patient.patient_age == null ? "" : String(patient.patient_age),
      patientCode: patient.patient_identities?.patient_code || "",
      location: patient.location || "", avatarStyle: patient.avatar_style || "initials",
      avatarPath: patient.avatar_path || null, phone: patient.phone || "", sex: patient.sex || "",
      createdAt: patient.created_at, updatedAt: patient.updated_at,
  }));
}

function mapStock(rows) {
  return (rows || []).map((item) => ({
    id: item.id, drug: item.drug, qty: item.quantity, strength: item.strength || "",
    price: item.price_ngn || 0, active: item.active !== false,
  }));
}

function mapCatalogue(rows) {
  return (rows || []).map((item) => ({
    id: item.id, test: item.test_name, price: item.price_ngn, hrs: item.turnaround_hours,
  }));
}

export async function loadWorkspace(client, role, userId, organizationId) {
  const conversationQuery = client.rpc("ensure_doctor_partner_conversations")
    .then(async ({ error }) => {
      fail(error);
      const query = client.from("partner_conversations");
      if (role === "doctor") {
        return query
          .select("id, doctor_id, owner_user_id, organization_id, counterpart_organization_id, conversation_type, updated_at, organization:organizations!partner_conversations_organization_id_fkey(id,name,role), counterpart:organizations!partner_conversations_counterpart_organization_id_fkey(id,name,role), partner_messages(id,sender_id,body,created_at,edited_at,attachments)")
          .or(`doctor_id.eq.${userId},owner_user_id.eq.${userId}`)
          .order("updated_at", { ascending: false });
      }
      return query
        .select("id, doctor_id, owner_user_id, organization_id, counterpart_organization_id, conversation_type, updated_at, organization:organizations!partner_conversations_organization_id_fkey(id,name,role), counterpart:organizations!partner_conversations_counterpart_organization_id_fkey(id,name,role), profiles(display_name), partner_messages(id,sender_id,body,created_at,edited_at,attachments)")
        .or(`organization_id.eq.${organizationId},counterpart_organization_id.eq.${organizationId},owner_user_id.eq.${userId}`)
        .order("updated_at", { ascending: false });
    });
  const [caseResult, prescriptionResult, pharmacyResult, stockResult, catalogueResult, patientResult, patientReportResult, conversationResult, workflowEventResult, patientCommentResult] = await Promise.all([
    role === "pharmacy"
      ? Promise.resolve({ data: [], error: null })
      : client.from("cases")
        .select("*, attachments(*), lab_requests(*, lab_results(*), lab_request_secrets(patient_code))")
        .order("created_at", { ascending: false }),
    role === "doctor"
      ? client.from("prescriptions")
        .select("*, prescription_items(*), messages(*), attachments(*)")
        .eq("doctor_id", userId)
        .order("created_at", { ascending: false })
      : Promise.resolve({ data: [], error: null }),
    role === "pharmacy"
      ? Promise.all([
        client.rpc("pharmacy_workspace"),
        client.from("prescriptions")
          .select("*, prescription_items(*), messages(*), attachments(*)")
          .eq("pharmacy_organization_id", organizationId)
          .order("created_at", { ascending: false }),
      ])
      : Promise.resolve(null),
    role === "pharmacy"
      ? client.from("pharmacy_stock").select("*").eq("organization_id", organizationId).order("drug").order("strength")
      : role === "doctor"
        ? client.from("pharmacy_stock").select("*").eq("active", true).order("drug").order("strength")
        : Promise.resolve({ data: [], error: null }),
    role === "lab"
      ? client.from("lab_catalogue").select("*").eq("organization_id", organizationId).order("test_name")
      : role === "doctor"
        ? client.from("lab_catalogue").select("*").eq("active", true).order("test_name")
        : Promise.resolve({ data: [], error: null }),
    role === "doctor"
      ? client.from("doctor_patients")
        .select("id, doctor_id, patient_identity_id, display_name, patient_age, location, phone, sex, avatar_style, avatar_path, created_at, updated_at, patient_identities(patient_code)")
        .order("updated_at", { ascending: false })
      : Promise.resolve({ data: [], error: null }),
    role === "doctor"
      ? client.from("doctor_patient_reports")
        .select("id, doctor_patient_id, parent_lab_request_id, parent_prescription_id, title, note, report_date, object_path, attachment_name, content_type, byte_size, created_at")
        .order("report_date", { ascending: false })
        .order("created_at", { ascending: false })
      : Promise.resolve({ data: [], error: null }),
    conversationQuery,
    client.from("care_workflow_events")
      .select("id, lab_request_id, prescription_id, event_type, status, detail, actor_id, created_at")
      .order("created_at", { ascending: true }),
    role === "doctor"
      ? client.from("doctor_patient_comments")
        .select("id, doctor_patient_id, body, created_at")
        .order("created_at", { ascending: false })
      : Promise.resolve({ data: [], error: null }),
  ]);
  fail(caseResult.error);
  fail(prescriptionResult.error);
  fail(stockResult.error);
  fail(catalogueResult.error);
  fail(patientResult.error);
  fail(conversationResult.error);
  fail(workflowEventResult.error);
  if (pharmacyResult) {
    fail(pharmacyResult[0].error);
    fail(pharmacyResult[1].error);
  }

  let patientComments = [];
  let patientReports = [];
  let patientRecordsError = "";
  if (role === "doctor") {
    const schemaError = [patientCommentResult.error, patientReportResult.error].find(isMissingPatientRecordSchema);
    if (schemaError) {
      patientRecordsError = "Patient comments and reports are unavailable until the patient profile comments and reports migration is applied and the Supabase schema cache is refreshed.";
    } else {
      fail(patientCommentResult.error);
      fail(patientReportResult.error);
      patientComments = (patientCommentResult.data || []).map((comment) => ({
        id: comment.id,
        patientId: comment.doctor_patient_id,
        body: comment.body,
        createdAt: comment.created_at,
      }));
      const reportRows = patientReportResult.data || [];
      const reportAttachments = await mapAttachments(client, reportRows
        .filter((report) => report.object_path)
        .map((report) => ({
          id: report.id,
          name: report.attachment_name,
          object_path: report.object_path,
          content_type: report.content_type,
          byte_size: report.byte_size,
        })), "patient-reports");
      const reportAttachmentById = new Map(reportAttachments.map((attachment) => [attachment.id, attachment]));
      patientReports = reportRows.map((report) => ({
        id: report.id,
        patientId: report.doctor_patient_id,
        parentLabRequestId: report.parent_lab_request_id,
        parentPrescriptionId: report.parent_prescription_id,
        title: report.title,
        body: report.note,
        note: report.note,
        reportDate: report.report_date,
        createdAt: report.created_at,
        attachment: report.object_path ? reportAttachmentById.get(report.id) : null,
      }));
    }
  }

  const cases = caseResult.data || [];
  const patientProfiles = (patientResult.data || []).map((patient) => ({
    id: patient.id,
    displayName: patient.display_name,
    age: patient.patient_age == null ? "" : String(patient.patient_age),
    patientCode: patient.patient_identities?.patient_code || "",
    location: patient.location || "",
    avatarStyle: patient.avatar_style || (patient.sex === "male" ? "male" : patient.sex === "female" ? "female" : "initials"),
    avatarPath: patient.avatar_path || null,
    phone: patient.phone || "",
    sex: patient.sex || "",
    createdAt: patient.created_at,
    updatedAt: patient.updated_at,
  }));
  const patients = await mapPatientAvatars(client, patientProfiles);
  const patientById = new Map(patients.map((patient) => [patient.id, patient]));
  const orders = [];
  const rx = [];
  const labEvents = new Map();
  const prescriptionEvents = new Map();
  for (const event of workflowEventResult.data || []) {
    const map = event.lab_request_id ? labEvents : prescriptionEvents;
    const key = event.lab_request_id || event.prescription_id;
    map.set(key, [...(map.get(key) || []), event]);
  }
  const conversations = (conversationResult.data || []).map((conversation) => {
    const organization = conversation.organization || {};
    const counterpart = conversation.counterpart || {};
    const isSupport = conversation.conversation_type === "support";
    const isPartnerPair = conversation.conversation_type === "partner_partner";
    const partnerRole = isSupport ? "support" : isPartnerPair
      ? (organization.id === organizationId ? counterpart.role : organization.role)
      : role === "doctor" ? organization.role : "doctor";
    const partnerName = isSupport
      ? "RoseHeal Support"
      : isPartnerPair
        ? (organization.id === organizationId ? counterpart.name : organization.name)
        : role === "doctor"
          ? organization.name
          : conversation.profiles?.display_name || "Doctor";
    return {
      id: conversation.id,
      patient: partnerName,
      partnerName,
      partnerRole,
      partnerOrganizationId: role === "doctor" ? organization.id || null : null,
      context: isSupport ? "RoseHeal support" : isPartnerPair ? `${partnerName} care team` : role === "doctor" ? `${organization.name} care team` : "Doctor care conversation",
      dispatchType: "partner-chat",
      chat: mapMessages(conversation.partner_messages, userId, role, partnerRole),
    };
  });
  const attachmentGroups = [];
  if (pharmacyResult) {
    const patientByPrescription = new Map(pharmacyResult[0].data.map((item) => [item.prescription_id, item]));
    for (const prescription of pharmacyResult[1].data || []) {
      const details = patientByPrescription.get(prescription.id);
      if (!details) continue;
      const rxItem = {
        id: prescription.id,
        orderId: null,
        patient: details.patient_name,
        items: prescription.prescription_items?.map((drug) => ({ drug: drug.drug, how: drug.instructions })) || [],
        interim: prescription.interim,
        status: prescription.status,
        note: prescription.note,
        cancellationReason: prescription.cancellation_reason || "",
        cancelledAt: prescription.cancelled_at || null,
        timeline: prescriptionEvents.get(prescription.id) || [],
        chat: mapMessages(prescription.messages, userId, role),
        attachmentRecords: prescription.attachments || [],
      };
      rx.push(rxItem);
      attachmentGroups.push(rxItem);
    }
  }
  for (const item of cases) {
    const request = firstRelated(item.lab_requests);
    if (request) {
      const patient = patientById.get(item.doctor_patient_id);
      const requestSecret = firstRelated(request.lab_request_secrets);
      const results = request.lab_results?.map((result) => ({ t: result.test_name, v: result.value })) || [];
      const order = {
        id: request.id,
        caseId: item.id,
        labOrganizationId: request.lab_organization_id || null,
        patientId: item.doctor_patient_id || null,
        patientCardCode: patient?.patientCode || "",
        orderCode: request.request_code,
        patientCode: requestSecret?.patient_code || "",
        patient: patient?.displayName || item.patient_name,
        age: patient?.age || (item.patient_age == null ? "" : String(item.patient_age)),
        createdAt: request.created_at,
        tests: request.tests,
        notes: item.clinical_notes,
        urgent: item.urgent,
        status: request.status,
        rejectionReason: request.rejection_reason || "",
        cancellationReason: request.cancellation_reason || "",
        cancelledAt: request.cancelled_at || null,
        results: results.length ? results : null,
        timeline: labEvents.get(request.id) || [],
        attachmentRecords: item.attachments || [],
        at: shortTime(request.created_at),
      };
      orders.push(order);
      attachmentGroups.push(order);
    }
  }
  const caseById = new Map(cases.map((item) => [item.id, item]));
  for (const prescription of prescriptionResult.data || []) {
    const item = prescription.case_id ? caseById.get(prescription.case_id) : null;
    const patientId = prescription.doctor_patient_id || item?.doctor_patient_id || null;
    const rxItem = {
      id: prescription.id,
      orderId: orders.find((order) => order.caseId === prescription.case_id)?.id || null,
      pharmacyOrganizationId: prescription.pharmacy_organization_id || null,
      patientId,
      patient: patientById.get(patientId)?.displayName || item?.patient_name || "Patient",
      createdAt: prescription.created_at,
      items: prescription.prescription_items?.map((drug) => ({ drug: drug.drug, how: drug.instructions })) || [],
      interim: prescription.interim,
      status: prescription.status,
      note: prescription.note,
      cancellationReason: prescription.cancellation_reason || "",
      cancelledAt: prescription.cancelled_at || null,
      timeline: prescriptionEvents.get(prescription.id) || [],
      chat: mapMessages(prescription.messages, userId, role),
      attachmentRecords: prescription.attachments || [],
    };
    rx.push(rxItem);
    attachmentGroups.push(rxItem);
  }

  const chatMessages = [
    ...conversations.flatMap((conversation) => conversation.chat),
    ...rx.flatMap((prescription) => prescription.chat),
  ];
  const messageAttachmentRecords = chatMessages.flatMap((message) => message.attachments);
  const [mappedAttachments, mappedMessageAttachments] = await Promise.all([
    mapAttachments(client, attachmentGroups.flatMap((group) => group.attachmentRecords)),
    mapAttachments(client, messageAttachmentRecords, "chat-files"),
  ]);
  const attachmentById = new Map(mappedAttachments.map((attachment) => [attachment.id, attachment]));
  for (const group of attachmentGroups) {
    group.attachments = group.attachmentRecords.map((record) => attachmentById.get(record.id));
    delete group.attachmentRecords;
  }
  const messageAttachmentById = new Map(mappedMessageAttachments.map((attachment) => [attachment.id, attachment]));
  for (const message of chatMessages) {
    message.attachments = message.attachments.map((record) => messageAttachmentById.get(record.id));
  }

  const catalogue = (catalogueResult.data || []).map((item) => ({
    id: item.id,
    test: item.test_name,
    price: item.price_ngn,
    hrs: item.turnaround_hours,
    active: item.active !== false,
  }));
  const stock = (stockResult.data || []).map((item) => ({
    id: item.id,
    drug: item.drug,
    qty: item.quantity,
    strength: item.strength || "",
    price: item.price_ngn || 0,
    active: item.active !== false,
  }));
  return { orders, rx, stock, catalogue, patients, conversations, patientComments, patientReports, patientRecordsError };
}

export function workflowCommentQuote(role, action) {
  const comment = role === "lab" && action.type === "order:review" && !action.accept
    ? action.reason?.trim()
    : role === "pharmacy" && action.type === "rx~" && ["rejected", "substitute"].includes(action.patch?.status)
      ? action.patch.note?.trim()
      : "";
  if (!comment) return null;
  const sender = role === "lab" ? "Laboratory" : "Pharmacy";
  return `“${comment}”\n\n— ${sender} workflow update`;
}

export async function persistAction(client, action, { role, userId, organizationId }) {
  switch (action.type) {
    case "partner:availability": {
      const partner = await getActivePartnerOrganization(client, action.role);
      return partner.id;
    }
    case "order+": {
      const lab = await getActivePartnerOrganization(client, "lab");
      const { data: request, error } = await client.rpc("create_lab_request_for_patient", {
        p_patient_id: action.order.patientId,
        p_clinical_notes: action.order.notes,
        p_is_urgent: action.order.urgent,
        p_lab_id: lab.id,
        p_request_code: action.order.orderCode,
        p_verification_code: action.order.patientCode,
        p_requested_tests: action.order.tests,
      });
      fail(error);
      try {
        await uploadAttachments(client, action.order.attachments, {
          caseId: request.case_id,
          userId,
        });
      } catch (attachmentError) {
        throw partialSaveError(attachmentError, "Lab request");
      }
      return;
    }
    case "patient+": {
      if (role !== "doctor") throw new Error("Only a doctor can create patient profiles");
      const { data, error } = await client.rpc("register_doctor_patient_profile", {
        p_display_name: action.patient.displayName,
        p_patient_age: action.patient.age ? Number(action.patient.age) : null,
        p_patient_code: action.patient.patientCode || null,
        p_location: action.patient.location || null,
        p_avatar_style: action.patient.avatarStyle || "initials",
        p_phone: action.patient.phone || null,
        p_sex: action.patient.sex || null,
      });
      fail(error);
      return data;
    }
    case "patient~": {
      if (role !== "doctor") throw new Error("Only a doctor can update patient profiles");
      const previousAvatarPath = action.patient.avatarPath || null;
      const avatarPath = action.patient.avatarFile
        ? await uploadPatientAvatar(client, userId, action.patient.id, action.patient.avatarFile)
        : action.patient.clearAvatar ? null : previousAvatarPath;
      try {
        await updatePatientProfile(client, action.patient, avatarPath);
      } catch (caught) {
        if (avatarPath && avatarPath !== previousAvatarPath) {
          try {
            await removePatientAvatar(client, avatarPath);
          } catch (cleanupError) {
            throw new Error(`${caught.message || "Patient profile could not be updated."} The new photo also could not be cleaned up: ${cleanupError.message}`);
          }
        }
        throw caught;
      }
      if (previousAvatarPath && avatarPath !== previousAvatarPath) {
        try {
          await removePatientAvatar(client, previousAvatarPath);
        } catch (cleanupError) {
          throw new Error(`Patient profile was saved, but its previous photo could not be removed: ${cleanupError.message}`);
        }
      }
      return;
    }
    case "patient-comment+": {
      if (role !== "doctor") throw new Error("Only a doctor can add patient comments");
      const { error } = await client.rpc("add_doctor_patient_comment", {
        p_patient_id: action.patientId,
        p_body: action.body,
      });
      fail(error);
      return;
    }
    case "patient-report+": {
      if (role !== "doctor") throw new Error("Only a doctor can add patient reports");
      const reportId = action.report.id || globalThis.crypto?.randomUUID?.();
      if (!reportId) {
        throw new Error("Secure patient report storage is unavailable.");
      }
      let objectPath = null;
      if (action.report.file) {
        objectPath = await uploadPatientReport(client, userId, action.patientId, reportId, action.report.file);
      }
      try {
        const { error } = await client.rpc("add_doctor_patient_report_to_event", {
          p_report_id: reportId,
          p_patient_id: action.patientId,
          p_title: action.report.title,
          p_note: action.report.note,
          p_report_date: action.report.reportDate,
          p_object_path: objectPath,
          p_attachment_name: action.report.file?.name.trim().slice(0, 255) || null,
          p_content_type: action.report.file?.type || null,
          p_byte_size: action.report.file?.size || null,
          p_lab_request_id: action.report.parentKind === "lab" ? action.report.parentId : null,
          p_prescription_id: action.report.parentKind === "rx" ? action.report.parentId : null,
        });
        fail(error);
      } catch (caught) {
        if (objectPath) {
          try {
            const { error } = await client.storage.from("patient-reports").remove([objectPath]);
            fail(error);
          } catch (cleanupError) {
            throw new Error(`${caught.message || "Patient report could not be saved."} The report may already exist; reload before retrying. The uploaded file could not be cleaned up: ${cleanupError.message}`);
          }
        }
        throw caught;
      }
      return;
    }
    case "patient:link": {
      if (role !== "doctor") throw new Error("Only a doctor can link their cases to patient profiles");
      const { error } = await client.rpc("link_doctor_case_to_patient", {
        p_case_id: action.caseId,
        p_patient_id: action.patientId,
      });
      fail(error);
      return;
    }
    case "order:verify": {
      const { error } = await client.rpc("verify_lab_request", {
        request_code: action.requestCode,
        patient_code: action.patientCode,
      });
      fail(error);
      return;
    }
    case "order:review": {
      const { error } = await client.rpc("review_lab_request", {
        p_request_id: action.id,
        p_accept: action.accept,
        p_reason: action.reason || null,
      });
      fail(error);
      return;
    }
    case "request:cancel": {
      if (role !== "doctor") throw new Error("Only a doctor can cancel care requests");
      const reason = action.reason?.trim();
      if (!["lab", "prescription"].includes(action.kind) || !reason || reason.length > 500) {
        throw new Error("Choose a request type and provide a cancellation reason of 1 to 500 characters.");
      }
      const { error } = await client.rpc("cancel_doctor_care_request", {
        p_request_kind: action.kind,
        p_request_id: action.id,
        p_reason: reason,
      });
      fail(error);
      return;
    }
    case "order~": {
      if (action.patch.status === "ready") {
        const { error } = await client.rpc("release_lab_results_with_spend", {
          request_id: action.id,
          result_rows: action.patch.results.map((result) => ({ test_name: result.t, value: result.v })),
          p_amount_ngn: action.patch.amount,
        });
        fail(error);
        if (action.patch.attachments?.length) {
          try {
            const order = await client.from("lab_requests").select("case_id").eq("id", action.id).single();
            fail(order.error);
            await uploadAttachments(client, action.patch.attachments, {
              caseId: order.data.case_id,
              userId,
            });
          } catch (attachmentError) {
            throw partialSaveError(attachmentError, "Lab results");
          }
        }
        return;
      }
      if (action.patch.status !== "processing") throw new Error("Unsupported lab request status transition");
      const { error } = await client.rpc("advance_lab_request", { p_request_id: action.id });
      fail(error);
      return;
    }
    case "rx+": {
      if (role !== "doctor") throw new Error("Only a doctor can create prescriptions");
      if (!action.rx.patientId) throw new Error("Choose a patient before creating a prescription");
      const pharmacy = await getActivePartnerOrganization(client, "pharmacy");
      const { data: prescriptionId, error: prescriptionError } = await client.rpc("create_patient_prescription", {
        p_patient_id: action.rx.patientId,
        p_case_id: action.rx.caseId || null,
        p_pharmacy_id: pharmacy.id,
        p_interim: action.rx.interim,
        p_items: action.rx.items.map((item) => ({ drug: item.drug, instructions: item.how })),
      });
      fail(prescriptionError);
      try {
        await uploadAttachments(client, action.rx.attachments, {
          caseId: action.rx.caseId || null,
          prescriptionId,
          userId,
        });
      } catch (attachmentError) {
        throw partialSaveError(attachmentError, "Prescription");
      }
      return;
    }
    case "rx:verify": {
      if (role !== "pharmacy") throw new Error("Only an active pharmacy can verify prescription patients");
      const { error } = await client.rpc("verify_pharmacy_patient", {
        p_prescription_id: action.id,
        p_patient_code: action.patientCode,
      });
      fail(error);
      return;
    }
    case "rx~": {
      const rpcName = action.patch.status === "dispensed"
        ? "update_prescription_status_with_spend"
        : "update_prescription_status";
      const args = action.patch.status === "dispensed"
        ? {
          p_prescription_id: action.id,
          p_status: action.patch.status,
          p_note: action.patch.note || "",
          p_amount_ngn: action.patch.amount,
        }
        : {
          p_prescription_id: action.id,
          p_status: action.patch.status,
          p_note: action.patch.note || "",
        };
      const { error } = await client.rpc(rpcName, {
        ...args,
      });
      fail(error);
      return;
    }
    case "rx:approve": {
      const { error } = await client.rpc("approve_prescription_substitute", {
        p_prescription_id: action.id,
      });
      fail(error);
      return;
    }
    case "chat": {
      const { metadata, uploadedPaths } = await uploadChatAttachments(client, action.msg.attachments, {
        targetId: action.id,
        targetType: "prescription",
        userId,
      });
      try {
        const { error } = await client.from("messages").insert({
          prescription_id: action.id,
          sender_id: userId,
          body: action.msg.text,
          attachments: metadata,
        });
        fail(error);
        return true;
      } catch (error) {
        return throwAfterChatCleanup(client, uploadedPaths, error);
      }
    }
    case "partner-chat": {
      const { metadata, uploadedPaths } = await uploadChatAttachments(client, action.msg.attachments, {
        targetId: action.id,
        targetType: "partner",
        userId,
      });
      try {
        const { data, error } = await client.rpc("send_partner_message", {
          p_conversation_id: action.id,
          p_body: action.msg.text,
          p_attachments: metadata,
        });
        fail(error);
        return data;
      } catch (error) {
        return throwAfterChatCleanup(client, uploadedPaths, error);
      }
    }
    case "partner-chat:edit": {
      const { error } = await client.rpc("update_partner_message", {
        p_message_id: action.id,
        p_body: action.text,
      });
      fail(error);
      return true;
    }
    case "partner-chat:delete": {
      const { error } = await client.rpc("delete_partner_message", {
        p_message_id: action.id,
      });
      fail(error);
      return true;
    }
    case "stock~": {
      if (action.patch) {
        const { error } = await client.from("pharmacy_stock").update(action.patch).eq("organization_id", organizationId).eq("id", action.id);
        fail(error);
        return;
      }
      const { error } = await client.rpc("adjust_pharmacy_stock_item", {
        p_stock_id: action.id,
        quantity_delta: action.d,
      });
      fail(error);
      return;
    }
    case "stock+": {
      const { error } = await client.from("pharmacy_stock").upsert({
        organization_id: organizationId,
        drug: action.drug,
        strength: action.strength || "",
        price_ngn: Number(action.price) || 0,
        active: action.active !== false,
      }, { onConflict: "organization_id,drug,strength" });
      fail(error);
      return;
    }
    case "stock:import": {
      if (role !== "pharmacy") throw new Error("Only a pharmacy can update its medicine catalogue");
      if (!Array.isArray(action.items) || action.items.length === 0) throw new Error("Choose a CSV with at least one medicine.");
      if (action.items.length > 5000) throw new Error("Import up to 5,000 medicine entries at a time.");
      const seen = new Set();
      const rows = action.items.map((item, index) => {
        const drug = typeof item.drug === "string" ? item.drug.trim() : "";
        const strength = typeof item.strength === "string" ? item.strength.trim() : "";
        if (!drug) throw new Error(`Medicine row ${index + 1} needs a name.`);
        if (drug.length > 160 || strength.length > 100) throw new Error(`Medicine row ${index + 1} is too long.`);
        if (!Number.isSafeInteger(item.price) || item.price < 0) throw new Error(`Medicine row ${index + 1} has an invalid price.`);
        const key = `${normalizeCatalogueName(drug)}\u0000${normalizeCatalogueName(strength)}`;
        if (seen.has(key)) throw new Error("The medicine import contains duplicate entries.");
        seen.add(key);
        return {
          organization_id: organizationId,
          drug,
          strength,
          price_ngn: item.price,
        };
      });
      const { error } = await client.from("pharmacy_stock").upsert(rows, {
        onConflict: "organization_id,drug,strength",
      });
      fail(error);
      return;
    }
    case "cat~": {
      const updates = {};
      if (action.patch.price !== undefined) updates.price_ngn = action.patch.price;
      if (action.patch.hrs !== undefined) updates.turnaround_hours = action.patch.hrs;
      if (action.patch.active !== undefined) updates.active = action.patch.active;
      if (Object.keys(updates).length === 0) throw new Error("Choose a catalogue setting to update.");
      const { error } = await client.from("lab_catalogue").update(updates)
        .eq("organization_id", organizationId).eq("test_name", action.test);
      fail(error);
      return;
    }
    case "cat:import": {
      if (role !== "lab") throw new Error("Only a laboratory can update its test catalogue.");
      if (!Array.isArray(action.items) || action.items.length === 0) throw new Error("Choose a CSV with at least one laboratory test.");
      if (action.items.length > 5000) throw new Error("Import up to 5,000 laboratory tests at a time.");
      const seen = new Set();
      const rows = action.items.map((item, index) => {
        const test = typeof item.test === "string" ? item.test.trim() : "";
        if (!test) throw new Error(`Laboratory test row ${index + 1} needs a name.`);
        if (test.length > 200) throw new Error(`Laboratory test row ${index + 1} is too long.`);
        if (!Number.isSafeInteger(item.price) || item.price < 0) throw new Error(`Laboratory test row ${index + 1} has an invalid price.`);
        if (item.hours !== null && (!Number.isSafeInteger(item.hours) || item.hours < 1)) {
          throw new Error(`Laboratory test row ${index + 1} has invalid turnaround hours.`);
        }
        const key = normalizeCatalogueName(test);
        if (seen.has(key)) throw new Error("The laboratory test import contains duplicate entries.");
        seen.add(key);
        return {
          organization_id: organizationId,
          test_name: test,
          price_ngn: item.price,
          turnaround_hours: item.hours,
        };
      });
      const { error } = await client.from("lab_catalogue").upsert(rows, {
        onConflict: "organization_id,test_name",
      });
      fail(error);
      return;
    }
    case "cat+": {
      const { error } = await client.from("lab_catalogue").upsert({
        organization_id: organizationId,
        test_name: action.test,
        price_ngn: Number(action.price) || 0,
        turnaround_hours: Number(action.hours) || 1,
        active: action.active !== false,
      }, { onConflict: "organization_id,test_name" });
      fail(error);
      return;
    }
    default:
      throw new Error(`Unsupported workspace action: ${action.type}`);
  }
}
