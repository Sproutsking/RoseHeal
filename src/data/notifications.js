export async function markAllNotificationsRead(client, userId, readAt = new Date().toISOString()) {
  const { data, error } = await client.from("user_notifications")
    .update({ read_at: readAt })
    .eq("user_id", userId)
    .is("read_at", null)
    .select("id");
  if (error) throw error;
  return (data || []).map((notification) => notification.id);
}

export async function saveNotificationPreference(client, userId, channel, enabled, currentPreferences) {
  if (!["email", "push"].includes(channel)) throw new Error("Unsupported notification channel.");
  if (channel === "push" && enabled) {
    if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
      throw new Error("Browser push notifications are not supported on this device.");
    }
    const publicKey = import.meta.env.VITE_VAPID_PUBLIC_KEY;
    if (!publicKey) throw new Error("Browser push has not been configured by RoseHeal yet.");
    if (await Notification.requestPermission() !== "granted") {
      throw new Error("Allow notifications in your browser settings to enable push alerts.");
    }
    const registration = await navigator.serviceWorker.register("/sw.js");
    const key = publicKey.replace(/-/g, "+").replace(/_/g, "/");
    const applicationServerKey = Uint8Array.from(
      atob(key.padEnd(Math.ceil(key.length / 4) * 4, "=")),
      (char) => char.charCodeAt(0),
    );
    const subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey });
    const json = subscription.toJSON();
    if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) {
      throw new Error("The browser did not provide a complete push subscription.");
    }
    const { error } = await client.from("user_push_subscriptions").upsert({
      user_id: userId,
      endpoint: json.endpoint,
      p256dh: json.keys.p256dh,
      auth_secret: json.keys.auth,
    }, { onConflict: "user_id,endpoint" });
    if (error) throw error;
  } else if (channel === "push" && !enabled) {
    const registration = await navigator.serviceWorker.getRegistration("/sw.js");
    const subscription = await registration?.pushManager.getSubscription();
    if (subscription) {
      const { error } = await client.from("user_push_subscriptions")
        .delete().eq("user_id", userId).eq("endpoint", subscription.endpoint);
      if (error) throw error;
      if (!await subscription.unsubscribe()) throw new Error("The browser could not disable this push subscription.");
    }
  }

  const next = { ...currentPreferences, [`${channel}_enabled`]: enabled };
  const { error } = await client.from("notification_preferences")
    .upsert({ user_id: userId, ...next }, { onConflict: "user_id" });
  if (error) throw error;
  return next;
}
