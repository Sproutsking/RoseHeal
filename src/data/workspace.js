const fail = (error) => {
  if (error) throw error;
};

const shortTime = (value) => new Date(value).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

async function mapAttachments(client, records = []) {
  return Promise.all(records.map(async (record) => {
    let url = record.shared_url;
    if (record.object_path) {
      const { data, error } = await client.storage.from("care-files").createSignedUrl(record.object_path, 3600);
      fail(error);
      url = data.signedUrl;
    }
    return {
      id: record.id,
      name: record.name,
      url,
      contentType: record.content_type,
      size: record.byte_size,
    };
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

function partialSaveError(error, recordName) {
  const partialError = new Error(`${recordName} was saved, but an attachment failed to upload. Do not resubmit; the saved record may be missing files.`);
  partialError.cause = error;
  return partialError;
}

export async function loadWorkspace(client, role, userId, organizationId) {
  const [caseResult, pharmacyResult, stockResult, catalogueResult] = await Promise.all([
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
  ]);
  fail(caseResult.error);
  fail(stockResult.error);
  fail(catalogueResult.error);
  if (pharmacyResult) {
    fail(pharmacyResult[0].error);
    fail(pharmacyResult[1].error);
  }

  const cases = caseResult.data || [];
  const orders = [];
  const rx = [];
  if (pharmacyResult) {
    const patientByPrescription = new Map(pharmacyResult[0].data.map((item) => [item.prescription_id, item]));
    for (const prescription of pharmacyResult[1].data || []) {
      const details = patientByPrescription.get(prescription.id);
      if (!details) continue;
      rx.push({
        id: prescription.id,
        orderId: null,
        patient: details.patient_name,
        items: prescription.prescription_items?.map((drug) => ({ drug: drug.drug, how: drug.instructions })) || [],
        interim: prescription.interim,
        status: prescription.status,
        note: prescription.note,
        chat: prescription.messages?.map((message) => ({
          from: message.sender_id === userId ? role : "doctor",
          text: message.body,
          at: shortTime(message.created_at),
        })) || [],
        attachments: await mapAttachments(client, prescription.attachments),
      });
    }
  }
  for (const item of cases) {
    const request = item.lab_requests?.[0];
    if (request) {
      orders.push({
        id: request.id,
        caseId: item.id,
        orderCode: request.request_code,
        patientCode: request.lab_request_secrets?.[0]?.patient_code || "",
        patient: item.patient_name,
        age: item.patient_age == null ? "" : String(item.patient_age),
        tests: request.tests,
        notes: item.clinical_notes,
        urgent: item.urgent,
        status: request.status,
        results: request.lab_results?.map((result) => ({ t: result.test_name, v: result.value })) || null,
        attachments: await mapAttachments(client, item.attachments),
        at: shortTime(request.created_at),
      });
    }
    for (const prescription of item.prescriptions || []) {
      rx.push({
        id: prescription.id,
        orderId: request?.id,
        patient: item.patient_name,
        items: prescription.prescription_items?.map((drug) => ({ drug: drug.drug, how: drug.instructions })) || [],
        interim: prescription.interim,
        status: prescription.status,
        note: prescription.note,
        chat: prescription.messages?.map((message) => ({
          from: message.sender_id === userId ? role : role === "doctor" ? "pharmacy" : "doctor",
          text: message.body,
          at: shortTime(message.created_at),
        })) || [],
        attachments: await mapAttachments(client, prescription.attachments),
      });
    }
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
  return { orders, rx, stock, catalogue };
}

export async function persistAction(client, action, { role, userId, organizationId }) {
  switch (action.type) {
    case "order+": {
      const { data: lab, error: labError } = await client.from("organizations")
        .select("id").eq("slug", "fastgate-gwarinpa").eq("role", "lab").eq("active", true).single();
      fail(labError);
      const { data: request, error } = await client.rpc("create_lab_request", {
        patient_name: action.order.patient,
        patient_age: action.order.age ? Number(action.order.age) : null,
        clinical_notes: action.order.notes,
        is_urgent: action.order.urgent,
        lab_id: lab.id,
        request_code: action.order.orderCode,
        patient_code: action.order.patientCode,
        requested_tests: action.order.tests,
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
        const { error } = await client.rpc("release_lab_results", {
          request_id: action.id,
          result_rows: action.patch.results.map((result) => ({ test_name: result.t, value: result.v })),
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
      const { data: request, error: requestError } = await client.from("lab_requests")
        .select("case_id").eq("id", action.rx.orderId).single();
      fail(requestError);
      const { data: pharmacy, error: pharmacyError } = await client.from("organizations")
        .select("id").eq("slug", "albany-gwarinpa").eq("role", "pharmacy").eq("active", true).single();
      fail(pharmacyError);
      const { data: prescriptionId, error: prescriptionError } = await client.rpc("create_prescription", {
        p_case_id: request.case_id,
        p_pharmacy_id: pharmacy.id,
        p_interim: action.rx.interim,
        p_items: action.rx.items.map((item) => ({ drug: item.drug, instructions: item.how })),
      });
      fail(prescriptionError);
      try {
        await uploadAttachments(client, action.rx.attachments, {
          caseId: request.case_id,
          prescriptionId,
          userId,
        });
      } catch (attachmentError) {
        throw partialSaveError(attachmentError, "Prescription");
      }
      return;
    }
    case "rx~": {
      const { error } = await client.rpc("update_prescription_status", {
        p_prescription_id: action.id,
        p_status: action.patch.status,
        p_note: action.patch.note || "",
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
