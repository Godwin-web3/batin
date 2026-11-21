/* Batin service worker: makes the app installable and keeps the shell and static assets available.
   Never caches API responses or anything with a link secret (fragments never reach the network anyway). */
const SHELL = "batin-shell-v3";
const PRECACHE = ["/app", "/manifest.webmanifest", "/icons/icon-192.png", "/fonts/plex-sans-400.woff2", "/fonts/newsreader-400.woff2"];
self.addEventListener("install", (e) => { e.waitUntil(caches.open(SHELL).then((c) => c.addAll(PRECACHE)).then(() => self.skipWaiting())); });
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith("batin-shell-") && k !== SHELL).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin || u.pathname.startsWith("/api/") || u.pathname.startsWith("/circuit/")) return;
  if (e.request.mode === "navigate") {
    e.respondWith(fetch(e.request).then((r) => { if (u.pathname === "/app") caches.open(SHELL).then((c) => c.put("/app", r.clone())); return r; }).catch(() => caches.match(u.pathname === "/c" || u.pathname === "/r" ? "/app" : u.pathname).then((r) => r || caches.match("/app"))));
    return;
  }
  if (u.pathname.startsWith("/_next/static/") || u.pathname.startsWith("/fonts/") || u.pathname.startsWith("/icons/") || u.pathname.startsWith("/art/") || u.pathname.startsWith("/tokens/")) {
    e.respondWith(caches.match(e.request).then((hit) => hit || fetch(e.request).then((r) => { if (r.ok) { const c = r.clone(); caches.open(SHELL).then((s) => s.put(e.request, c)); } return r; })));
  }
});
