import { createClient } from "https://esm.sh/@supabase/supabase-js@2.119.2";

const supabaseUrl = Deno.env.get("SUPABASE_URL");
const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const workerSecret = Deno.env.get("NOTIFICATION_WORKER_SECRET");

function constantTimeEqual(left: string, right: string) {
  if (left.length !== right.length) return false;
  let mismatch = 0;
  for (let index = 0; index < left.length; index += 1) mismatch |= left.charCodeAt(index) ^ right.charCodeAt(index);
  return mismatch === 0;
}

Deno.serve(async (request) => {
  if (request.method !== "POST") return Response.json({ error: "Method not allowed." }, { status: 405 });
  if (!supabaseUrl || !serviceRoleKey || !workerSecret) {
    return Response.json({ error: "The daily report worker is not configured." }, { status: 500 });
  }
  const supplied = request.headers.get("Authorization")?.replace(/^Bearer\s+/i, "") || "";
  if (!constantTimeEqual(supplied, workerSecret)) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }

  let payload: { day?: unknown };
  try {
    payload = await request.json();
  } catch {
    payload = {};
  }
  const day = typeof payload.day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(payload.day)
    ? payload.day
    : new Date().toISOString().slice(0, 10);

  const client = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await client.rpc("create_doctor_daily_reports", { p_day: day });
  if (error) return Response.json({ error: error.message }, { status: 500 });
  return Response.json(data || { report_date: day, created_count: 0 });
});
