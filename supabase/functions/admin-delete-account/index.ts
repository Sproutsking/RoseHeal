import { createClient } from "https://esm.sh/@supabase/supabase-js@2.119.2";

const supabaseUrl = Deno.env.get("SUPABASE_URL");
const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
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
  if (!supabaseUrl || !anonKey || !appUrl) {
    return response({ error: "The workspace access service is not configured." }, 500, null);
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
    return response({ error: "Sign in with the owner administrator account first." }, 401, origin);
  }
  const caller = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: userData, error: userError } = await caller.auth.getUser();
  if (userError || !userData.user) {
    return response({ error: "Your session is invalid or expired." }, 401, origin);
  }

  let payload: { user_id?: unknown; role?: unknown };
  try {
    payload = await request.json();
  } catch {
    return response({ error: "Provide a valid workspace access request." }, 400, origin);
  }
  const targetUserId = typeof payload.user_id === "string" ? payload.user_id.trim() : "";
  const targetRole = payload.role;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(targetUserId)) {
    return response({ error: "A valid account ID is required." }, 400, origin);
  }
  if (!["doctor", "lab", "pharmacy"].includes(String(targetRole))) {
    return response({ error: "Choose a supported clinical workspace." }, 400, origin);
  }
  if (targetUserId === userData.user.id) {
    return response({ error: "You cannot remove your own clinical access." }, 400, origin);
  }

  const { data: hasOtherPortalAccess, error: removalError } = await caller.rpc("admin_remove_clinical_access", {
    p_user_id: targetUserId,
    p_role: targetRole,
  });
  if (removalError || typeof hasOtherPortalAccess !== "boolean") {
    return response({ error: removalError?.message || "This workspace access could not be removed." }, 403, origin);
  }
  return response({
    accessRemoved: true,
    otherAccessRetained: hasOtherPortalAccess,
    role: targetRole,
  }, 200, origin);
});
