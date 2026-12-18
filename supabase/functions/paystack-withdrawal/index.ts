import { createClient } from "https://esm.sh/@supabase/supabase-js@2.119.2";

const supabaseUrl = Deno.env.get("SUPABASE_URL");
const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const paystackSecret = Deno.env.get("PAYSTACK_SECRET_KEY");
const appUrl = Deno.env.get("APP_URL");

const response = (body: unknown, status: number, origin: string | null) => new Response(
  JSON.stringify(body),
  {
    status,
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": origin || "",
      "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      Vary: "Origin",
    },
  },
);

async function paystackRequest(path: string, options: RequestInit = {}) {
  if (!paystackSecret) throw new Error("Paystack is not configured.");
  const headers = new Headers(options.headers);
  headers.set("Authorization", `Bearer ${paystackSecret}`);
  headers.set("Content-Type", "application/json");
  const result = await fetch(`https://api.paystack.co${path}`, {
    ...options,
    headers,
  });
  const data = await result.json().catch(() => null);
  if (!result.ok || !data?.status) {
    throw new Error(data?.message || `Paystack returned HTTP ${result.status}.`);
  }
  return data;
}

async function failWithdrawal(admin: ReturnType<typeof createClient>, reference: string, reason: string) {
  const { error } = await admin.rpc("fail_doctor_withdrawal", {
    p_reference: reference,
    p_failure_reason: reason,
  });
  if (error) throw error;
}

Deno.serve(async (request) => {
  const origin = request.headers.get("Origin");
  if (!supabaseUrl || !anonKey || !serviceRoleKey || !paystackSecret || !appUrl) {
    return response({ error: "The Paystack withdrawal service is not configured." }, 500, null);
  }
  let allowedOrigin: string;
  try {
    allowedOrigin = new URL(appUrl).origin;
  } catch {
    return response({ error: "The app URL is invalid." }, 500, null);
  }
  if (origin && allowedOrigin !== origin) return response({ error: "This app origin is not allowed." }, 403, null);
  if (request.method === "OPTIONS") return response({}, 204, origin);
  if (request.method !== "POST") return response({ error: "Method not allowed" }, 405, origin);

  const authorization = request.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) {
    return response({ error: "Sign in to your doctor account first." }, 401, origin);
  }
  const caller = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: userData, error: userError } = await caller.auth.getUser();
  if (userError || !userData.user) {
    return response({ error: "Your session is invalid or expired." }, 401, origin);
  }

  let payload: {
    action?: unknown;
    amount_ngn?: unknown;
    bank_code?: unknown;
    account_number?: unknown;
    idempotency_key?: unknown;
    otp?: unknown;
  };
  try {
    payload = await request.json();
  } catch {
    return response({ error: "Provide a valid withdrawal request." }, 400, origin);
  }

  if (payload.action === "banks") {
    try {
      const data = await paystackRequest("/bank?currency=NGN&perPage=100");
      return response({
        banks: (data.data || []).map((bank: { code?: string; name?: string }) => ({
          code: bank.code,
          name: bank.name,
        })).filter((bank: { code?: string; name?: string }) => bank.code && bank.name),
      }, 200, origin);
    } catch (caught) {
      return response({ error: caught instanceof Error ? caught.message : "The bank list could not be loaded." }, 502, origin);
    }
  }

  if (payload.action !== "withdraw" && payload.action !== "finalize") {
    return response({ error: "Choose a supported withdrawal action." }, 400, origin);
  }

  const amount = payload.amount_ngn;
  const bankCode = typeof payload.bank_code === "string" ? payload.bank_code.trim() : "";
  const accountNumber = typeof payload.account_number === "string" ? payload.account_number.trim() : "";
  const idempotencyKey = typeof payload.idempotency_key === "string" ? payload.idempotency_key.trim() : "";
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(idempotencyKey)) {
    return response({ error: "Enter a valid amount, bank code, account number and idempotency key." }, 400, origin);
  }

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const reference = `withdrawal:${userData.user.id}:${idempotencyKey}`;

  if (payload.action === "finalize") {
    const otp = typeof payload.otp === "string" ? payload.otp.trim() : "";
    if (!/^\d{6}$/.test(otp)) {
      return response({ error: "Enter the 6-digit Paystack transfer OTP." }, 400, origin);
    }
    const { data: request, error: requestError } = await admin
      .from("doctor_withdrawal_requests")
      .select("status, paystack_transfer_code, otp_required")
      .eq("reference", reference)
      .maybeSingle();
    if (requestError || !request || request.status !== "pending"
      || !request.otp_required || !request.paystack_transfer_code) {
      return response({ error: "This withdrawal is not awaiting a transfer OTP." }, 409, origin);
    }
    try {
      const finalized = await paystackRequest("/transfer/finalize_transfer", {
        method: "POST",
        body: JSON.stringify({ transfer_code: request.paystack_transfer_code, otp }),
      });
      const transferStatus = String(finalized.data?.status || "");
      if (transferStatus === "success") {
        const { error: completeError } = await admin.rpc("complete_doctor_withdrawal", {
          p_reference: reference,
          p_paystack_transfer_code: request.paystack_transfer_code,
        });
        if (completeError) throw completeError;
        return response({ status: "completed", reference }, 200, origin);
      }
      if (transferStatus === "pending" || transferStatus === "otp") {
        return response({ status: "pending", reference }, 200, origin);
      }
      throw new Error(finalized.data?.message || "Paystack could not finalize the transfer.");
    } catch (caught) {
      const reason = caught instanceof Error ? caught.message : "The Paystack transfer could not be finalized.";
      try {
        await failWithdrawal(admin, reference, reason);
      } catch (rollbackError) {
        return response({ error: `${reason} Wallet rollback failed: ${rollbackError instanceof Error ? rollbackError.message : "Unknown database error"}` }, 500, origin);
      }
      return response({ error: reason }, 502, origin);
    }
  }

  if (typeof amount !== "number" || !Number.isInteger(amount) || amount < 100
    || !/^\d{3,10}$/.test(bankCode)
    || !/^\d{10}$/.test(accountNumber)) {
    return response({ error: "Enter a valid amount, bank code, account number and idempotency key." }, 400, origin);
  }

  const { data: wallet, error: walletError } = await caller.rpc("doctor_wallet_summary");
  if (walletError || !wallet) {
    return response({ error: "Your doctor wallet is unavailable." }, 403, origin);
  }
  if (Number(amount) > Number(wallet.max_withdrawable_ngn || 0)) {
    return response({ error: "The withdrawal amount exceeds your balance after the $1 standby reserve." }, 400, origin);
  }

  const { data: existingRequest, error: existingError } = await admin
    .from("doctor_withdrawal_requests")
    .select("status, paystack_transfer_code, otp_required, bank_code, account_number_last4, paystack_recipient_code")
    .eq("reference", reference)
    .maybeSingle();
  if (existingError) return response({ error: "The withdrawal status could not be checked." }, 500, origin);
  if (existingRequest
    && (existingRequest.bank_code !== bankCode
      || existingRequest.account_number_last4 !== accountNumber.slice(-4))) {
    return response({ error: "This idempotency key belongs to a different bank account." }, 409, origin);
  }
  if (existingRequest?.status === "completed") {
    return response({ status: "completed", reference }, 200, origin);
  }
  if (existingRequest?.status === "failed") {
    return response({ error: "This withdrawal already failed. Start a new withdrawal." }, 409, origin);
  }
  if (existingRequest?.status === "pending" && existingRequest.otp_required) {
    return response({ status: "otp_required", reference }, 200, origin);
  }
  if (existingRequest?.status === "pending" && existingRequest.paystack_transfer_code) {
    return response({ status: "pending", reference }, 200, origin);
  }
  if (wallet.can_withdraw === false) {
    return response({ error: "Admin approval of your MDCN registration is required to withdraw." }, 403, origin);
  }
  if (wallet.can_withdraw !== true) {
    return response({ error: "Withdrawal eligibility could not be confirmed. Refresh and try again." }, 503, origin);
  }

  let accountName = "";
  let recipientCode = "";
  try {
    const resolved = await paystackRequest(`/bank/resolve?account_number=${accountNumber}&bank_code=${bankCode}`);
    accountName = String(resolved.data?.account_name || "").trim();
    if (!accountName) throw new Error("Paystack could not resolve this bank account.");
    const recipient = await paystackRequest("/transferrecipient", {
      method: "POST",
      body: JSON.stringify({
        type: "nuban",
        name: accountName,
        account_number: accountNumber,
        bank_code: bankCode,
        currency: "NGN",
      }),
    });
    recipientCode = String(recipient.data?.recipient_code || "");
    if (!recipientCode) throw new Error("Paystack could not create the transfer recipient.");
  } catch (caught) {
    return response({ error: caught instanceof Error ? caught.message : "The bank account could not be verified." }, 400, origin);
  }

  const { data: requestId, error: reserveError } = await admin.rpc("reserve_doctor_withdrawal", {
    p_doctor_id: userData.user.id,
    p_amount_ngn: amount,
    p_reference: reference,
    p_bank_code: bankCode,
    p_account_number_last4: accountNumber.slice(-4),
    p_paystack_recipient_code: recipientCode,
  });
  if (reserveError || !requestId) {
    return response({ error: reserveError?.message || "The withdrawal could not be reserved." }, 400, origin);
  }

  try {
    const transfer = await paystackRequest("/transfer", {
      method: "POST",
      body: JSON.stringify({
        source: "balance",
        amount: Number(amount) * 100,
        recipient: recipientCode,
        reason: "RoseHeal doctor withdrawal",
        reference,
      }),
    });
    const transferCode = String(transfer.data?.transfer_code || "");
    const transferStatus = String(transfer.data?.status || "");
    if (!transferCode) throw new Error("Paystack did not return a transfer code.");
    if (transferStatus === "success") {
      const { error: completeError } = await admin.rpc("complete_doctor_withdrawal", {
        p_reference: reference,
        p_paystack_transfer_code: transferCode,
      });
      if (completeError) throw completeError;
      return response({ status: "completed", account_name: accountName, reference }, 200, origin);
    }
    if (transferStatus === "pending") {
      const { error: pendingError } = await admin.rpc("mark_doctor_withdrawal_pending", {
        p_reference: reference,
        p_paystack_transfer_code: transferCode,
        p_otp_required: false,
      });
      if (pendingError) throw pendingError;
      return response({ status: "pending", account_name: accountName, reference }, 200, origin);
    }
    if (transferStatus === "otp") {
      const { error: pendingError } = await admin.rpc("mark_doctor_withdrawal_pending", {
        p_reference: reference,
        p_paystack_transfer_code: transferCode,
        p_otp_required: true,
      });
      if (pendingError) throw pendingError;
      return response({ status: "otp_required", account_name: accountName, reference }, 200, origin);
    }
    throw new Error(transfer.data?.message || "Paystack could not complete the transfer.");
  } catch (caught) {
    const reason = caught instanceof Error ? caught.message : "The Paystack transfer failed.";
    try {
      await failWithdrawal(admin, reference, reason);
    } catch (rollbackError) {
      return response({ error: `${reason} Wallet rollback failed: ${rollbackError instanceof Error ? rollbackError.message : "Unknown database error"}` }, 500, origin);
    }
    return response({ error: reason }, 502, origin);
  }
});
