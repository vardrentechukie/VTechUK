// Field app, offline. Pages: network first, last good copy when there is no signal. Build files: kept, because their names change with their contents.
// Nothing from the office, control room, API or file downloads is ever kept. Signing out clears the pages.
const PAGES = "vardren-pages-v1", BUILD = "vardren-build-v2";
const isField = (url) => url.pathname === "/field" || url.pathname.startsWith("/field/");
self.addEventListener("install", (e) => e.waitUntil(caches.open(BUILD).then((c) => c.addAll(["/offline.html", "/brand/vardren-wordmark.png"])).then(() => self.skipWaiting())));
self.addEventListener("activate", (e) => e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== PAGES && k !== BUILD).map((k) => caches.delete(k)))).then(() => self.clients.claim())));

async function page(request) {
  const cache = await caches.open(PAGES);
  try {
    const response = await fetch(request);
    if (response.ok && !response.redirected) await cache.put(new URL(request.url).pathname, response.clone());
    return response;
  } catch {
    return (await cache.match(new URL(request.url).pathname)) ?? (await cache.match("/field")) ?? (await caches.match("/offline.html"));
  }
}
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  if (e.request.mode === "navigate" && isField(url)) return e.respondWith(page(e.request));
  if (url.pathname.startsWith("/_next/static/") || url.pathname.startsWith("/brand/")) e.respondWith(caches.match(e.request).then((hit) => hit ?? fetch(e.request).then((r) => { if (r.ok) { const copy = r.clone(); caches.open(BUILD).then((c) => c.put(e.request, copy)); } return r; })));
});
self.addEventListener("message", (e) => {
  if (e.data?.keep) e.waitUntil((async () => {
    const pages = await caches.open(PAGES), build = await caches.open(BUILD);
    for (const path of e.data.keep) {
      try {
        const r = await fetch(path);
        if (!r.ok || r.redirected) continue;
        const html = await r.clone().text();
        await pages.put(path, r);
        for (const file of new Set(html.match(/\/_next\/static\/[^"'\\\s)<]+/g) ?? [])) if (!(await build.match(file))) await build.add(file).catch(() => {});
      } catch { return; }
    }
  })());
  if (e.data === "forget") e.waitUntil(caches.delete(PAGES));
});
self.addEventListener("push", (e) => {
  const m = e.data?.json() ?? {};
  e.waitUntil(self.registration.showNotification(m.title ?? "Vardren", { body: "Open Vardren to see more.", icon: "/icons/icon-192.png?v=2", badge: "/icons/badge-96.png?v=2", tag: m.title, data: m.href ?? "/", requireInteraction: true }));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const target = new URL(e.notification.data, location.origin);
  e.waitUntil(clients.openWindow(target.origin === location.origin ? target.href : "/"));
});
