import { createClient } from "https://esm.sh/@supabase/supabase-js@2.119.2";

const supabaseUrl = Deno.env.get("SUPABASE_URL");
const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const appUrl = Deno.env.get("APP_URL");

const json = (body: unknown, status: number, origin: string | null) => new Response(
  status === 204 ? null : JSON.stringify(body),
  {
    status,
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": origin || "",
      "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      Vary: "Origin",
      "Cache-Control": "no-store",
    },
  },
);

async function hashSecret(secret: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function portalRedirectPath(role: string) {
  if (role === "doctor") return "/doctors";
  if (role === "lab" || role === "pharmacy") return `/partners?role=${role}`;
  if (role === "admin") return "/admin";
  throw new Error("The approved portal is invalid.");
}

Deno.serve(async (request) => {
  const origin = request.headers.get("Origin");
  if (!supabaseUrl || !serviceRoleKey || !appUrl) {
    return json({ error: "QR sign-in is not configured for this workspace." }, 500, null);
  }

  let canonicalOrigin: string;
  try {
    canonicalOrigin = new URL(appUrl).origin;
  } catch {
    return json({ error: "QR sign-in has an invalid app URL configuration." }, 500, null);
  }
  const allowedOrigins = new Set([canonicalOrigin, "https://roseheal.vercel.app"]);
  if (request.method === "OPTIONS") {
    if (origin && !allowedOrigins.has(origin)) return json({ error: "This app origin is not allowed." }, 403, null);
    return json({}, 204, origin);
  }
  if (request.method !== "POST") return json({ error: "Method not allowed." }, 405, origin);
  if (!origin || !allowedOrigins.has(origin)) return json({ error: "This app origin is not allowed." }, 403, null);

  let payload: { pairing_id?: unknown; poll_secret?: unknown };
  try {
    payload = await request.json();
  } catch {
    return json({ error: "The QR sign-in request is invalid." }, 400, origin);
  }
  const pairingId = typeof payload.pairing_id === "string" ? payload.pairing_id : "";
  const pollSecret = typeof payload.poll_secret === "string" ? payload.poll_secret : "";
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(pairingId)
    || !/^[A-Za-z0-9_-]{40,50}$/.test(pollSecret)) {
    return json({ error: "The QR sign-in request is invalid." }, 400, origin);
  }

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: claimRows, error: claimError } = await admin.rpc("claim_qr_signin_request", {
    p_pairing_id: pairingId,
    p_poll_secret_hash: await hashSecret(pollSecret),
  });
  if (claimError) return json({ error: "Could not check the QR sign-in request." }, 503, origin);
  const claim = Array.isArray(claimRows) ? claimRows[0] : claimRows;
  if (!claim || claim.claim_status === "invalid") {
    return json({ error: "This QR sign-in request is invalid or expired." }, 404, origin);
  }
  if (claim.claim_status !== "approved") return json({ status: claim.claim_status }, 200, origin);

  try {
    const { data: account, error: accountError } = await admin.auth.admin.getUserById(claim.user_id);
    if (accountError) throw accountError;
    if (!account.user?.email) throw new Error("This account does not have an email sign-in address.");

    const { data: generated, error: linkError } = await admin.auth.admin.generateLink({
      type: "magiclink",
      email: account.user.email,
      options: { redirectTo: new URL(portalRedirectPath(claim.portal_role), canonicalOrigin).toString() },
    });
    if (linkError) throw linkError;
    const tokenHash = generated.properties?.hashed_token;
    if (!tokenHash) throw new Error("The one-time sign-in token could not be generated.");

    return json({
      status: "approved",
      role: claim.portal_role,
      device_id: claim.device_id,
      token_hash: tokenHash,
    }, 200, origin);
  } catch (error) {
    console.error("Could not issue approved QR sign-in.");
    return json({ error: "The approved sign-in could not be issued. Start a new QR sign-in and try again." }, 503, origin);
  }
});
