import { createClient } from "https://esm.sh/@supabase/supabase-js@2.119.2";
import webpush from "npm:web-push@3.6.7";

const supabaseUrl = Deno.env.get("SUPABASE_URL");
const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const workerSecret = Deno.env.get("NOTIFICATION_WORKER_SECRET");
const appUrl = Deno.env.get("APP_URL");
const resendApiKey = Deno.env.get("RESEND_API_KEY");
const resendFromEmail = Deno.env.get("RESEND_FROM_EMAIL");
const vapidPublicKey = Deno.env.get("VAPID_PUBLIC_KEY");
const vapidPrivateKey = Deno.env.get("VAPID_PRIVATE_KEY");
const vapidSubject = Deno.env.get("VAPID_SUBJECT");

type Delivery = {
  delivery_id: string;
  user_id: string;
  channel: "email" | "push";
  title: string;
  body: string;
  href: string;
  email: string | null;
};

function constantTimeEqual(left: string, right: string) {
  if (left.length !== right.length) return false;
  let mismatch = 0;
  for (let index = 0; index < left.length; index += 1) mismatch |= left.charCodeAt(index) ^ right.charCodeAt(index);
  return mismatch === 0;
}

function validPushEndpoint(value: string) {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || url.port) return false;
    return url.hostname === "fcm.googleapis.com"
      || url.hostname === "updates.push.services.mozilla.com"
      || url.hostname.endsWith(".push.apple.com")
      || url.hostname.endsWith(".notify.windows.com");
  } catch {
    return false;
  }
}

async function sendEmail(delivery: Delivery) {
  if (!resendApiKey || !resendFromEmail || !appUrl || !delivery.email) throw new Error("Email delivery is not configured for this recipient.");
  const result = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${resendApiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: resendFromEmail,
      to: [delivery.email],
      subject: delivery.title,
      text: `${delivery.body}\n\nOpen RoseHeal: ${new URL(delivery.href, appUrl).toString()}`,
    }),
  });
  if (!result.ok) throw new Error(`Email provider returned HTTP ${result.status}.`);
}

async function sendPush(client: ReturnType<typeof createClient>, delivery: Delivery) {
  if (!vapidPublicKey || !vapidPrivateKey || !vapidSubject) throw new Error("Browser push is not configured.");
  const { data: subscriptions, error } = await client.from("user_push_subscriptions")
    .select("id, endpoint, p256dh, auth_secret")
    .eq("user_id", delivery.user_id);
  if (error) throw error;
  if (!subscriptions?.length) throw new Error("No active browser push subscriptions were found.");

  webpush.setVapidDetails(vapidSubject, vapidPublicKey, vapidPrivateKey);
  const payload = JSON.stringify({ title: delivery.title, body: delivery.body, href: delivery.href });
  const failures: string[] = [];
  for (const subscription of subscriptions) {
    if (!validPushEndpoint(subscription.endpoint)) {
      await client.from("user_push_subscriptions").delete().eq("id", subscription.id);
      failures.push("A push service endpoint was invalid and has been removed.");
      continue;
    }
    try {
      await webpush.sendNotification({
        endpoint: subscription.endpoint,
        keys: { p256dh: subscription.p256dh, auth: subscription.auth_secret },
      }, payload, { TTL: 3600 });
    } catch (caught) {
      const status = typeof caught === "object" && caught !== null && "statusCode" in caught
        ? Number(caught.statusCode)
        : 0;
      if (status === 404 || status === 410) {
        const { error: deleteError } = await client.from("user_push_subscriptions").delete().eq("id", subscription.id);
        if (deleteError) failures.push("An expired push subscription could not be removed.");
      } else {
        failures.push(status ? `Push provider returned HTTP ${status}.` : "A push delivery failed.");
      }
    }
  }
  if (failures.length) throw new Error(failures.join(" "));
}

Deno.serve(async (request) => {
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });
  if (!supabaseUrl || !serviceRoleKey || !workerSecret || !appUrl) {
    return Response.json({ error: "The notification worker is not configured." }, { status: 500 });
  }
  const supplied = request.headers.get("Authorization")?.replace(/^Bearer\s+/i, "") || "";
  if (!constantTimeEqual(supplied, workerSecret)) return Response.json({ error: "Unauthorized." }, { status: 401 });

  const client = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: deliveries, error: claimError } = await client.rpc("notification_claim_deliveries", { p_limit: 50 });
  if (claimError) return Response.json({ error: "Could not claim notification deliveries." }, { status: 500 });

  let sent = 0;
  let failed = 0;
  for (const delivery of (deliveries || []) as Delivery[]) {
    let deliveryError: string | null = null;
    try {
      if (delivery.channel === "email") await sendEmail(delivery);
      else if (delivery.channel === "push") await sendPush(client, delivery);
      else throw new Error("Unsupported notification channel.");
      sent += 1;
    } catch (caught) {
      deliveryError = caught instanceof Error ? caught.message : "Notification delivery failed.";
      failed += 1;
    }
    const { error: completionError } = await client.rpc("notification_complete_delivery", {
      p_delivery_id: delivery.delivery_id,
      p_success: deliveryError === null,
      p_error: deliveryError,
    });
    if (completionError) {
      console.error("Could not update notification delivery state:", completionError.message);
    }
  }
  return Response.json({ processed: (deliveries || []).length, sent, failed });
});
