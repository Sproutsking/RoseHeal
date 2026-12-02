import { createClient } from "https://esm.sh/@supabase/supabase-js@2.119.2";

const supabaseUrl = Deno.env.get("SUPABASE_URL");
const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const appUrl = Deno.env.get("APP_URL");

const response = (body: unknown, status: number, origin: string | null) => new Response(
  status === 204 ? null : JSON.stringify(body),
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
    return response({ error: "The partner invitation service is not configured." }, 500, null);
  }
  let allowedOrigin: string;
  try {
    allowedOrigin = new URL(appUrl).origin;
  } catch {
    return response({ error: "The partner invitation service has an invalid app URL." }, 500, null);
  }
  if (origin && allowedOrigin !== origin) return response({ error: "This app origin is not allowed." }, 403, null);
  if (request.method === "OPTIONS") return response({}, 204, origin);
  if (request.method !== "POST") return response({ error: "Method not allowed" }, 405, origin);

  const authorization = request.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) {
    return response({ error: "Sign in with the CEO administrator account first." }, 401, origin);
  }
  const caller = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: userData, error: userError } = await caller.auth.getUser();
  if (userError || !userData.user) return response({ error: "Your session is invalid or expired." }, 401, origin);
  const { data: canManageTeam, error: permissionError } = await caller.rpc("admin_has_capability", {
    p_capability: "manage_team",
  });
  if (permissionError) return response({ error: permissionError.message }, 403, origin);
  if (!canManageTeam) return response({ error: "Only the CEO with verified MFA can invite partner users." }, 403, origin);

  let payload: { email?: unknown; role?: unknown; displayName?: unknown };
  try {
    payload = await request.json();
  } catch {
    return response({ error: "Provide a valid partner invitation request." }, 400, origin);
  }
  const email = typeof payload?.email === "string" ? payload.email.trim().toLowerCase() : "";
  const role = payload?.role;
  const displayName = typeof payload?.displayName === "string" ? payload.displayName.trim() : "";
  if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
    || !["lab", "pharmacy"].includes(String(role))
    || displayName.length < 1 || displayName.length > 100) {
    return response({ error: "Enter a valid email, partner workspace, and display name." }, 400, origin);
  }

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: invited, error: inviteError } = await admin.auth.admin.inviteUserByEmail(email, {
    redirectTo: new URL(`/partners?role=${role}`, appUrl).toString(),
  });
  if (inviteError || !invited.user) {
    return response({ error: inviteError?.message || "The partner invitation could not be created." }, 400, origin);
  }

  const { error: provisionError } = await caller.rpc("admin_provision_partner", {
    p_user_id: invited.user.id,
    p_role: role,
    p_display_name: displayName,
  });
  if (provisionError) {
    return response({
      error: `Partner access could not be confirmed: ${provisionError.message}. The Auth account was not deleted; verify its status before retrying.`,
    }, 500, origin);
  }
  return response({ invited: true }, 200, origin);
});
