self.addEventListener("push", (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = {};
  }
  const title = typeof payload.title === "string" ? payload.title : "RoseHeal notification";
  const body = typeof payload.body === "string" ? payload.body : "You have a new update. Sign in to view it.";
  const href = ["/doctors", "/partners?role=lab", "/partners?role=pharmacy", "/admin"].includes(payload.href)
    ? payload.href
    : "/";
  event.waitUntil(self.registration.showNotification(title, {
    body,
    data: { href },
    icon: "/roseheal-logo-transparent.png",
    badge: "/roseheal-logo-transparent.png",
  }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const href = event.notification.data?.href;
  if (!["/doctors", "/partners?role=lab", "/partners?role=pharmacy", "/admin"].includes(href)) return;
  event.waitUntil(self.clients.openWindow(new URL(href, self.location.origin).toString()));
});
