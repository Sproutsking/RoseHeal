import { createClient } from "https://esm.sh/@supabase/supabase-js@2.119.2";

const supabaseUrl = Deno.env.get("SUPABASE_URL");
const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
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

Deno.serve(async (request) => {
  const origin = request.headers.get("Origin");
  if (!supabaseUrl || !anonKey || !paystackSecret || !appUrl) {
    return response({ error: "The Paystack treasury service is not configured." }, 500, null);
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
    return response({ error: "Sign in with an administrator account first." }, 401, origin);
  }
  const caller = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: userData, error: userError } = await caller.auth.getUser();
  if (userError || !userData.user) {
    return response({ error: "Your session is invalid or expired." }, 401, origin);
  }
  const { data: doctorOperationsAccess, error: permissionError } = await caller.rpc("admin_has_capability", {
    p_capability: "manage_doctor_operations",
  });
  if (permissionError || !doctorOperationsAccess) {
    return response({ error: "Doctor operations access is required." }, 403, origin);
  }

  let payload: { action?: unknown };
  try {
    payload = await request.json();
  } catch {
    return response({ error: "Provide a valid treasury request." }, 400, origin);
  }
  if (payload.action !== "balance") {
    return response({ error: "Choose the balance action." }, 400, origin);
  }

  const result = await fetch("https://api.paystack.co/balance", {
    headers: {
      Authorization: `Bearer ${paystackSecret}`,
      "Content-Type": "application/json",
    },
  });
  const data = await result.json().catch(() => null);
  if (!result.ok || !data?.status) {
    return response({ error: data?.message || `Paystack returned HTTP ${result.status}.` }, 502, origin);
  }

  const ngn = (data.data || []).find((balance: { currency?: string }) => balance.currency === "NGN");
  if (!ngn) return response({ error: "Paystack returned no NGN balance." }, 502, origin);

  return response({
    currency: "NGN",
    available_ngn: Number(ngn.available_balance || 0) / 100,
    pending_ngn: Number(ngn.pending_balance || 0) / 100,
  }, 200, origin);
});
