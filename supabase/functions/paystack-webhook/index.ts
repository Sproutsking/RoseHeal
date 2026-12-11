import { createClient } from "https://esm.sh/@supabase/supabase-js@2.119.2";

const supabaseUrl = Deno.env.get("SUPABASE_URL");
const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const paystackSecret = Deno.env.get("PAYSTACK_SECRET_KEY");

function constantTimeEqual(left: string, right: string) {
  if (left.length !== right.length) return false;
  let mismatch = 0;
  for (let index = 0; index < left.length; index += 1) {
    mismatch |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return mismatch === 0;
}

async function signatureFor(rawBody: string) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(paystackSecret || ""),
    { name: "HMAC", hash: "SHA-512" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(rawBody));
  return [...new Uint8Array(signature)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async (request) => {
  if (!supabaseUrl || !serviceRoleKey || !paystackSecret) {
    return new Response("Webhook service is not configured.", { status: 500 });
  }
  if (request.method !== "POST") return new Response("Method not allowed.", { status: 405 });

  const rawBody = await request.text();
  const signature = request.headers.get("x-paystack-signature") || "";
  if (!constantTimeEqual(signature, await signatureFor(rawBody))) {
    return new Response("Invalid signature.", { status: 401 });
  }

  let event: { event?: unknown; data?: { reference?: unknown; transfer_code?: unknown; reason?: unknown } };
  try {
    event = JSON.parse(rawBody);
  } catch {
    return new Response("Invalid JSON.", { status: 400 });
  }

  const reference = typeof event.data?.reference === "string" ? event.data.reference : "";
  const transferCode = typeof event.data?.transfer_code === "string" ? event.data.transfer_code : "";
  if (!reference || !reference.startsWith("withdrawal:")) {
    return new Response("Ignored.", { status: 200 });
  }

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  if (event.event === "transfer.success") {
    const { error } = await admin.rpc("complete_doctor_withdrawal", {
      p_reference: reference,
      p_paystack_transfer_code: transferCode,
    });
    if (error) return new Response(error.message, { status: 500 });
  } else if (event.event === "transfer.failed") {
    const reason = typeof event.data?.reason === "string" ? event.data.reason : "Paystack returned a failed transfer.";
    const { error } = await admin.rpc("fail_doctor_withdrawal", {
      p_reference: reference,
      p_failure_reason: reason,
    });
    if (error) return new Response(error.message, { status: 500 });
  } else if (event.event === "transfer.reversed") {
    const reason = typeof event.data?.reason === "string" ? event.data.reason : "Paystack reversed the transfer.";
    const { error } = await admin.rpc("reverse_doctor_withdrawal", {
      p_reference: reference,
      p_failure_reason: reason,
    });
    if (error) return new Response(error.message, { status: 500 });
  }
  return new Response("Received.", { status: 200 });
});
