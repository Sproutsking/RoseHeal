self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open("roseheal-app-v12").then(async (cache) => {
      await cache.addAll([
        "/",
        "/doctor.webmanifest",
        "/lab.webmanifest",
        "/pharmacy.webmanifest",
        "/admin.webmanifest",
        "/roseheal-icon-192.png",
        "/roseheal-icon-512.png",
      ]);
      const htmlResponse = await fetch("/", { cache: "reload" });
      const html = await htmlResponse.text();
      const assetPaths = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)]
        .map((match) => match[1]);
      const mainScript = assetPaths.find((path) => path.includes("/index-"));
      if (mainScript) {
        const mainResponse = await fetch(mainScript, { cache: "reload" });
        const mainSource = await mainResponse.text();
        assetPaths.push(...[...mainSource.matchAll(/\/assets\/[A-Za-z0-9_-]+\.js/g)]
          .map((match) => match[0]));
      }
      await cache.addAll([...new Set(assetPaths)]);
    }),
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(
      keys.filter((key) => key.startsWith("roseheal-app-") && key !== "roseheal-app-v12")
        .map((key) => caches.delete(key)),
    )),
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  if (event.request.mode === "navigate") {
    event.respondWith(
      caches.match("/").then(async (cached) => {
        const update = fetch(event.request).then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open("roseheal-app-v12").then((cache) => cache.put("/", copy));
          }
          return response;
        }).catch(() => cached);
        return cached || update;
      }),
    );
    return;
  }
  if (url.pathname.startsWith("/assets/")) {
    event.respondWith(
      caches.match(event.request).then((cached) => cached || fetch(event.request).then((response) => {
        if (response.ok) {
          const copy = response.clone();
          caches.open("roseheal-app-v12").then((cache) => cache.put(event.request, copy));
        }
        return response;
      })),
    );
  }
});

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
