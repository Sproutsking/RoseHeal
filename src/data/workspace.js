const fail = (error) => {
  if (error) throw error;
};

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
    careTimelineEntryId: message.care_timeline_entry_id || null,
    at: shortTime(message.created_at),
  }));

async function mapAttachments(client, records = []) {
  const objectPaths = [...new Set(records.map((record) => record.object_path).filter(Boolean))];
  const signedUrls = new Map();
  for (let offset = 0; offset < objectPaths.length; offset += 100) {
    const paths = objectPaths.slice(offset, offset + 100);
    const { data, error } = await client.storage.from("care-files").createSignedUrls(paths, 3600);
    fail(error);
    for (const item of data || []) {
      if (item.error) throw new Error(item.error);
      if (item.path && item.signedUrl) signedUrls.set(item.path, item.signedUrl);
    }
  }
  if (signedUrls.size !== objectPaths.length) {
    throw new Error("Could not create secure links for all workspace attachments.");
  }
  return records.map((record) => ({
    id: record.id,
    name: record.name,
    url: record.object_path ? signedUrls.get(record.object_path) : record.shared_url,
    contentType: record.content_type,
    size: record.byte_size,
  }));
}

async function uploadAttachments(client, attachments = [], { caseId, prescriptionId, userId }) {
  for (const attachment of attachments) {
    if (attachment.file) {
      const path = `${userId}/${caseId}/${crypto.randomUUID()}`;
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

async function uploadTimelineAttachments(client, attachments = [], { caseId, entryId, userId }) {
  for (const attachment of attachments) {
    if (!attachment.file) throw new Error("Timeline evidence must be uploaded as a private file.");
    const contentType = attachment.file.type;
    if (!["image/jpeg", "image/png", "image/webp", "application/pdf"].includes(contentType)
      || attachment.file.size > 10 * 1024 * 1024) {
      throw new Error("Choose a JPEG, PNG, WebP, or PDF file no larger than 10 MB.");
    }

    const path = `${userId}/${caseId}/${entryId}/${crypto.randomUUID()}`;
    const { error: uploadError } = await client.storage.from("care-files").upload(path, attachment.file, {
      contentType,
      upsert: false,
    });
    fail(uploadError);

    const { error: metadataError } = await client.from("care_timeline_attachments").insert({
      timeline_entry_id: entryId,
      case_id: caseId,
      uploaded_by: userId,
      name: attachment.name,
      object_path: path,
      content_type: contentType,
      byte_size: attachment.file.size,
    });
    if (metadataError) {
      const { error: cleanupError } = await client.storage.from("care-files").remove([path]);
      if (cleanupError) {
        throw new AggregateError([metadataError, cleanupError], "Attachment metadata failed and the uploaded file could not be removed.");
      }
      throw metadataError;
    }
  }
}

function partialSaveError(error, recordName) {
  const partialError = new Error(`${recordName} was saved, but an attachment failed to upload. Do not resubmit; the saved record may be missing files.`);
  partialError.cause = error;
  return partialError;
}

export async function loadWorkspace(client, role, userId, organizationId) {
  const conversationQuery = client.rpc("ensure_doctor_partner_conversations")
    .then(async ({ error }) => {
      fail(error);
      const query = client.from("partner_conversations");
      if (role === "doctor") {
        return query
          .select("id, doctor_id, owner_user_id, organization_id, counterpart_organization_id, conversation_type, updated_at, organization:organizations!partner_conversations_organization_id_fkey(id,name,role), counterpart:organizations!partner_conversations_counterpart_organization_id_fkey(id,name,role), partner_messages(id,sender_id,body,created_at,edited_at,care_timeline_entry_id)")
          .or(`doctor_id.eq.${userId},owner_user_id.eq.${userId}`)
          .order("updated_at", { ascending: false });
      }
      return query
        .select("id, doctor_id, owner_user_id, organization_id, counterpart_organization_id, conversation_type, updated_at, organization:organizations!partner_conversations_organization_id_fkey(id,name,role), counterpart:organizations!partner_conversations_counterpart_organization_id_fkey(id,name,role), profiles(display_name), partner_messages(id,sender_id,body,created_at,edited_at,care_timeline_entry_id)")
        .or(`organization_id.eq.${organizationId},counterpart_organization_id.eq.${organizationId},owner_user_id.eq.${userId}`)
        .order("updated_at", { ascending: false });
    });
  const [caseResult, pharmacyResult, stockResult, catalogueResult, patientResult, conversationResult, historyResult, timelineResult] = await Promise.all([
    role === "pharmacy"
      ? Promise.resolve({ data: [], error: null })
      : client.from("cases")
        .select("*, attachments(*), lab_requests(*, lab_results(*), lab_request_secrets(patient_code)), prescriptions(*, prescription_items(*), messages(*), attachments(*))")
        .order("created_at", { ascending: false }),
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
      ? client.from("pharmacy_stock").select("*").eq("organization_id", organizationId).order("drug")
      : Promise.resolve({ data: [], error: null }),
    role === "lab"
      ? client.from("lab_catalogue").select("*").eq("organization_id", organizationId).order("test_name")
      : role === "doctor"
        ? client.from("lab_catalogue").select("*").eq("active", true).order("test_name")
        : Promise.resolve({ data: [], error: null }),
    role === "doctor"
      ? client.from("doctor_patients")
        .select("id, doctor_id, patient_identity_id, display_name, patient_age, created_at, updated_at, patient_identities(patient_code)")
        .order("updated_at", { ascending: false })
      : Promise.resolve({ data: [], error: null }),
    conversationQuery,
    role === "doctor"
      ? client.from("doctor_patient_history")
        .select("id, doctor_patient_id, category, entry, source_type, source_details, recorded_on, created_at, supersedes_id")
        .order("recorded_on", { ascending: false })
      : Promise.resolve({ data: [], error: null }),
    client.from("care_timeline_entries")
      .select("id, case_id, prescription_id, actor_user_id, actor_role, stage, note, created_at, care_timeline_attachments(id,case_id,uploaded_by,name,object_path,content_type,byte_size,created_at)")
      .order("created_at", { ascending: true }),
  ]);
  fail(caseResult.error);
  fail(stockResult.error);
  fail(catalogueResult.error);
  fail(patientResult.error);
  fail(conversationResult.error);
  fail(historyResult.error);
  fail(timelineResult.error);
  if (pharmacyResult) {
    fail(pharmacyResult[0].error);
    fail(pharmacyResult[1].error);
  }

  const cases = caseResult.data || [];
  const patients = (patientResult.data || []).map((patient) => ({
    id: patient.id,
    displayName: patient.display_name,
    age: patient.patient_age == null ? "" : String(patient.patient_age),
    patientCode: patient.patient_identities?.patient_code || "",
    createdAt: patient.created_at,
    updatedAt: patient.updated_at,
  }));
  const patientHistory = (historyResult.data || []).map((entry) => ({
    id: entry.id,
    patientId: entry.doctor_patient_id,
    category: entry.category,
    entry: entry.entry,
    sourceType: entry.source_type,
    sourceDetails: entry.source_details,
    recordedOn: entry.recorded_on,
    createdAt: entry.created_at,
    supersedesId: entry.supersedes_id,
  }));
  const careTimeline = (timelineResult.data || []).map((entry) => ({
    id: entry.id,
    caseId: entry.case_id,
    prescriptionId: entry.prescription_id,
    actorUserId: entry.actor_user_id,
    actorRole: entry.actor_role,
    stage: entry.stage,
    note: entry.note,
    createdAt: entry.created_at,
    attachmentRecords: entry.care_timeline_attachments || [],
  }));
  const patientById = new Map(patients.map((patient) => [patient.id, patient]));
  const orders = [];
  const rx = [];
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
      context: isSupport ? "RoseHeal support" : isPartnerPair ? `${partnerName} care team` : role === "doctor" ? `${organization.name} care team` : "Doctor care conversation",
      dispatchType: "partner-chat",
      chat: mapMessages(conversation.partner_messages, userId, role, partnerRole),
    };
  });
  const attachmentGroups = [];
  const encounters = [];
  if (pharmacyResult) {
    const patientByPrescription = new Map(pharmacyResult[0].data.map((item) => [item.prescription_id, item]));
    for (const prescription of pharmacyResult[1].data || []) {
      const details = patientByPrescription.get(prescription.id);
      if (!details) continue;
      const rxItem = {
        id: prescription.id,
        orderId: null,
        caseId: prescription.case_id,
        patient: details.patient_name,
        items: prescription.prescription_items?.map((drug) => ({ drug: drug.drug, how: drug.instructions })) || [],
        interim: prescription.interim,
        status: prescription.status,
        note: prescription.note,
        chat: mapMessages(prescription.messages, userId, role),
        attachmentRecords: prescription.attachments || [],
      };
      rx.push(rxItem);
      attachmentGroups.push(rxItem);
    }
  }
  for (const item of cases) {
    const request = item.lab_requests?.[0];
    const patient = patientById.get(item.doctor_patient_id);
    const encounter = {
      id: item.id,
      patientId: item.doctor_patient_id || null,
      patient: patient?.displayName || item.patient_name,
      age: patient?.age || (item.patient_age == null ? "" : String(item.patient_age)),
      title: item.encounter_title || "Clinical encounter",
      type: item.encounter_type || "other",
      date: item.encounter_date || item.created_at,
      createdAt: item.created_at,
      notes: item.clinical_notes || "",
      urgent: Boolean(item.urgent),
      labRequestId: request?.id || null,
      labStatus: request?.status || null,
      lab: request ? {
        id: request.id,
        requestCode: request.request_code,
        patientCode: request.lab_request_secrets?.[0]?.patient_code || "",
        status: request.status,
        tests: request.tests || [],
        results: request.lab_results?.map((result) => ({ t: result.test_name, v: result.value })) || null,
      } : null,
      prescriptions: [],
      timeline: careTimeline.filter((entry) => entry.caseId === item.id && !entry.prescriptionId),
      attachmentRecords: item.attachments || [],
    };
    encounters.push(encounter);
    attachmentGroups.push(encounter);
    if (request) {
      const order = {
        id: request.id,
        caseId: item.id,
        patientId: item.doctor_patient_id || null,
        patientCardCode: patient?.patientCode || "",
        orderCode: request.request_code,
        patientCode: request.lab_request_secrets?.[0]?.patient_code || "",
        patient: patient?.displayName || item.patient_name,
        age: patient?.age || (item.patient_age == null ? "" : String(item.patient_age)),
        createdAt: request.created_at,
        tests: request.tests,
        notes: item.clinical_notes,
        urgent: item.urgent,
        status: request.status,
        results: request.lab_results?.map((result) => ({ t: result.test_name, v: result.value })) || null,
        attachmentRecords: item.attachments || [],
        at: shortTime(request.created_at),
        title: encounter.title,
        encounterType: encounter.type,
        encounterDate: encounter.date,
        timeline: encounter.timeline,
      };
      orders.push(order);
      attachmentGroups.push(order);
    }
    for (const prescription of item.prescriptions || []) {
      const rxItem = {
        id: prescription.id,
        orderId: request?.id,
        caseId: item.id,
        patient: encounter.patient,
        items: prescription.prescription_items?.map((drug) => ({ drug: drug.drug, how: drug.instructions })) || [],
        interim: prescription.interim,
        status: prescription.status,
        note: prescription.note,
        chat: mapMessages(prescription.messages, userId, role),
        attachmentRecords: prescription.attachments || [],
        timeline: careTimeline.filter((entry) => entry.prescriptionId === prescription.id),
      };
      rx.push(rxItem);
      encounter.prescriptions.push(rxItem);
      attachmentGroups.push(rxItem);
    }
  }

  const allAttachments = [
    ...attachmentGroups.flatMap((group) => group.attachmentRecords),
    ...careTimeline.flatMap((entry) => entry.attachmentRecords),
  ];
  const mappedAttachments = await mapAttachments(client, allAttachments);
  const attachmentById = new Map(mappedAttachments.map((attachment) => [attachment.id, attachment]));
  for (const group of attachmentGroups) {
    group.attachments = group.attachmentRecords.map((record) => attachmentById.get(record.id));
    delete group.attachmentRecords;
  }
  for (const entry of careTimeline) {
    entry.attachments = entry.attachmentRecords.map((record) => {
      const attachment = attachmentById.get(record.id);
      return attachment ? {
        ...attachment,
        uploadedBy: record.uploaded_by,
        createdAt: record.created_at,
      } : attachment;
    });
    delete entry.attachmentRecords;
  }
  for (const encounter of encounters) {
    encounter.attachments = (encounter.attachmentRecords || []).map((record) => attachmentById.get(record.id));
    delete encounter.attachmentRecords;
  }

  const catalogue = (catalogueResult.data || []).map((item) => ({
    id: item.id,
    test: item.test_name,
    price: item.price_ngn,
    hrs: item.turnaround_hours,
  }));
  const stock = (stockResult.data || []).map((item) => ({
    id: item.id,
    drug: item.drug,
    qty: item.quantity,
  }));
  return { orders, rx, stock, catalogue, patients, patientHistory, encounters, careTimeline, conversations };
}

export async function persistAction(client, action, { role, userId, organizationId }) {
  switch (action.type) {
    case "encounter+": {
      if (role !== "doctor") throw new Error("Only a doctor can create patient encounters");
      const { data, error } = await client.rpc("create_doctor_encounter", {
        p_patient_id: action.encounter.patientId,
        p_title: action.encounter.title,
        p_type: action.encounter.type,
        p_clinical_notes: action.encounter.notes || "",
      });
      fail(error);
      return data;
    }
    case "patient-history+": {
      if (role !== "doctor") throw new Error("Only a doctor can update patient history");
      const { data, error } = await client.rpc("add_doctor_patient_history", {
        p_patient_id: action.entry.patientId,
        p_category: action.entry.category,
        p_entry: action.entry.entry,
        p_source_type: action.entry.sourceType,
        p_source_details: action.entry.sourceDetails || "",
        p_recorded_on: action.entry.recordedOn,
        p_supersedes_id: action.entry.supersedesId || null,
      });
      fail(error);
      return data;
    }
    case "timeline+": {
      const { data: entryId, error } = await client.rpc("create_care_timeline_entry", {
        p_case_id: action.entry.caseId,
        p_prescription_id: action.entry.prescriptionId || null,
        p_note: action.entry.note,
        p_checkpoint_entry_id: action.entry.checkpointId || null,
      });
      fail(error);
      if (!entryId) throw new Error("The care update was not saved.");
      try {
        await uploadTimelineAttachments(client, action.entry.attachments || [], {
          caseId: action.entry.caseId,
          entryId,
          userId,
        });
      } catch (attachmentError) {
        throw partialSaveError(attachmentError, "Care update");
      }
      return entryId;
    }
    case "order+": {
      let request;
      let error;
      if (action.order.caseId) {
        const { data: lab, error: labError } = await client.from("organizations")
          .select("id").eq("slug", "fastgate-gwarinpa").eq("role", "lab").eq("active", true).single();
        fail(labError);
        ({ data: request, error } = await client.rpc("create_lab_request_for_encounter", {
          p_case_id: action.order.caseId,
          p_lab_id: lab.id,
          p_request_code: action.order.orderCode,
          p_verification_code: action.order.patientCode,
          p_requested_tests: action.order.tests,
          p_is_urgent: action.order.urgent,
        }));
      } else {
        const { data: lab, error: labError } = await client.from("organizations")
          .select("id").eq("slug", "fastgate-gwarinpa").eq("role", "lab").eq("active", true).single();
        fail(labError);
        ({ data: request, error } = await client.rpc("create_lab_request_for_patient", {
          p_patient_id: action.order.patientId,
          p_clinical_notes: action.order.notes,
          p_is_urgent: action.order.urgent,
          p_lab_id: lab.id,
          p_request_code: action.order.orderCode,
          p_verification_code: action.order.patientCode,
          p_requested_tests: action.order.tests,
        }));
      }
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
      const { data, error } = await client.rpc("register_doctor_patient", {
        p_display_name: action.patient.displayName,
        p_patient_age: action.patient.age ? Number(action.patient.age) : null,
        p_patient_code: action.patient.patientCode || null,
      });
      fail(error);
      return data;
    }
    case "patient~": {
      if (role !== "doctor") throw new Error("Only a doctor can update patient profiles");
      const { error } = await client.rpc("update_doctor_patient", {
        p_patient_id: action.patient.id,
        p_display_name: action.patient.displayName,
        p_patient_age: action.patient.age ? Number(action.patient.age) : null,
      });
      fail(error);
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
    case "order~": {
      if (action.patch.status === "ready") {
        const { error } = await client.rpc("release_lab_results_with_spend", {
          request_id: action.id,
          result_rows: action.patch.results.map((result) => ({ test_name: result.t, value: result.v })),
          p_amount_ngn: action.patch.amount,
        });
        fail(error);
        return;
      }
      if (action.patch.status !== "processing") throw new Error("Unsupported lab request status transition");
      const { error } = await client.rpc("advance_lab_request", { p_request_id: action.id });
      fail(error);
      return;
    }
    case "rx+": {
      const { data: pharmacy, error: pharmacyError } = await client.from("organizations")
        .select("id").eq("slug", "albany-gwarinpa").eq("role", "pharmacy").eq("active", true).single();
      fail(pharmacyError);
      let caseId = action.rx.caseId;
      if (!caseId) {
        const { data: request, error: requestError } = await client.from("lab_requests")
          .select("case_id").eq("id", action.rx.orderId).single();
        fail(requestError);
        caseId = request.case_id;
      }
      const { data: prescriptionId, error: prescriptionError } = await client.rpc("create_prescription", {
        p_case_id: caseId,
        p_pharmacy_id: pharmacy.id,
        p_interim: action.rx.interim,
        p_items: action.rx.items.map((item) => ({ drug: item.drug, instructions: item.how })),
      });
      fail(prescriptionError);
      try {
        await uploadAttachments(client, action.rx.attachments, {
          caseId,
          prescriptionId,
          userId,
        });
      } catch (attachmentError) {
        throw partialSaveError(attachmentError, "Prescription");
      }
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
      const { error } = await client.from("messages").insert({
        prescription_id: action.id,
        sender_id: userId,
        body: action.msg.text,
      });
      fail(error);
      return;
    }
    case "partner-chat": {
      const { data, error } = await client.rpc("send_partner_message", {
        p_conversation_id: action.id,
        p_body: action.msg.text,
      });
      fail(error);
      return data;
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
      const { error } = await client.rpc("adjust_pharmacy_stock", {
        drug_name: action.drug,
        quantity_delta: action.d,
      });
      fail(error);
      return;
    }
    case "stock+": {
      const { error } = await client.from("pharmacy_stock").insert({
        organization_id: organizationId,
        drug: action.drug,
        quantity: 0,
      });
      fail(error);
      return;
    }
    case "cat~": {
      const { error } = await client.from("lab_catalogue").update({
        price_ngn: action.patch.price,
        turnaround_hours: action.patch.hrs,
      }).eq("organization_id", organizationId).eq("test_name", action.test);
      fail(error);
      return;
    }
    case "cat+": {
      const { error } = await client.from("lab_catalogue").insert({
        organization_id: organizationId,
        test_name: action.test,
      });
      fail(error);
      return;
    }
    default:
      throw new Error(`Unsupported workspace action: ${action.type}`);
  }
}
