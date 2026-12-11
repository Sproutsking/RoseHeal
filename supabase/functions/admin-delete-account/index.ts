import { createClient } from "https://esm.sh/@supabase/supabase-js@2.119.2";

const supabaseUrl = Deno.env.get("SUPABASE_URL");
const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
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
  if (!supabaseUrl || !anonKey || !serviceRoleKey || !appUrl) {
    return response({ error: "The account deletion service is not configured." }, 500, null);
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

  let payload: { user_id?: unknown };
  try {
    payload = await request.json();
  } catch {
    return response({ error: "Provide a valid account deletion request." }, 400, origin);
  }
  const targetUserId = typeof payload.user_id === "string" ? payload.user_id.trim() : "";
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(targetUserId)) {
    return response({ error: "A valid account ID is required." }, 400, origin);
  }
  if (targetUserId === userData.user.id) {
    return response({ error: "You cannot delete your own administrator account." }, 400, origin);
  }

  const { data: role, error: validationError } = await caller.rpc("admin_validate_clinical_account_delete", {
    p_user_id: targetUserId,
  });
  if (validationError || !role) {
    return response({ error: validationError?.message || "This account cannot be deleted." }, 403, origin);
  }

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { error: deleteError } = await admin.auth.admin.deleteUser(targetUserId);
  if (deleteError) {
    return response({ error: deleteError.message || "The account could not be deleted." }, 500, origin);
  }
  return response({ deleted: true, role }, 200, origin);
});
