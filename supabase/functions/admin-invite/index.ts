import { createClient } from "https://esm.sh/@supabase/supabase-js@2.119.2";

const supabaseUrl = Deno.env.get("SUPABASE_URL");
const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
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
    },
  },
);

Deno.serve(async (request) => {
  const origin = request.headers.get("Origin");
  if (!supabaseUrl || !anonKey || !serviceRoleKey || !appUrl) {
    return json({ error: "The administrator invitation service is not configured." }, 500, null);
  }
  let allowedOrigin: string;
  try {
    allowedOrigin = new URL(appUrl).origin;
  } catch {
    return json({ error: "The administrator invitation service has an invalid app URL." }, 500, null);
  }
  if (origin && allowedOrigin !== origin) return json({ error: "This app origin is not allowed." }, 403, null);
  if (request.method === "OPTIONS") return json({}, 204, origin);
  if (request.method !== "POST") return json({ error: "Method not allowed" }, 405, origin);

  const authorization = request.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) {
    return json({ error: "Sign in with an administrator account first." }, 401, origin);
  }

  const caller = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: userData, error: userError } = await caller.auth.getUser();
  if (userError || !userData.user) return json({ error: "Your session is invalid or expired." }, 401, origin);

  const { data: canManageTeam, error: permissionError } = await caller.rpc("admin_has_capability", {
    p_capability: "manage_team",
  });
  if (permissionError) return json({ error: permissionError.message }, 403, origin);
  if (!canManageTeam) return json({ error: "Administrator team management access is required." }, 403, origin);

  let payload: { email?: unknown; tierId?: unknown };
  try {
    payload = await request.json();
  } catch {
    return json({ error: "Provide a valid invitation request." }, 400, origin);
  }
  const emailValue = payload && typeof payload === "object" ? payload.email : "";
  const tierId = payload && typeof payload === "object" ? payload.tierId : "";
  const email = typeof emailValue === "string" ? emailValue.trim().toLowerCase() : "";
  if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !tierId) {
    return json({ error: "Enter a valid email address and administrator tier." }, 400, origin);
  }
  if (typeof tierId !== "string") return json({ error: "The selected administrator tier is invalid." }, 400, origin);

  const [{ data: tiers, error: tiersError }, { data: context, error: contextError }] = await Promise.all([
    caller.rpc("admin_list_tiers"),
    caller.rpc("admin_get_context"),
  ]);
  if (tiersError || contextError) return json({ error: tiersError?.message || contextError?.message }, 403, origin);
  if (!tiers || !context) return json({ error: "Administrator access could not be verified." }, 403, origin);
  const tier = tiers.find((item: { id: string }) => item.id === tierId);
  if (!tier) return json({ error: "The selected administrator tier was not found." }, 400, origin);
  const rank: Record<string, number> = { owner: 4, manager: 3, reviewer: 2, viewer: 1 };
  if (context.preset !== "owner" && rank[tier.preset] >= rank[context.preset]) {
    return json({ error: "You cannot invite an administrator at or above your own authority." }, 403, origin);
  }

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: invited, error: inviteError } = await admin.auth.admin.inviteUserByEmail(email, {
    redirectTo: new URL("/admin", appUrl).toString(),
  });
  if (inviteError || !invited.user) return json({ error: inviteError?.message || "The invitation could not be created." }, 400, origin);

  const { error: assignError } = await caller.rpc("admin_assign_tier", {
    p_user_id: invited.user.id,
    p_tier_id: tierId,
  });
  if (assignError) {
    const { error: cleanupError } = await admin.auth.admin.deleteUser(invited.user.id);
    const cleanupStatus = cleanupError
      ? ` The unassigned invitation could not be removed: ${cleanupError.message}`
      : " The unassigned invitation was removed.";
    return json({ error: `Invitation was not completed: ${assignError.message}.${cleanupStatus}` }, 500, origin);
  }
  return json({ invited: true }, 200, origin);
});
