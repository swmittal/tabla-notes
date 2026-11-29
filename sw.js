// Offline shell: the app's own files are cached so it opens without signal.
// Notes themselves live in the device database (IndexedDB), not here. GitHub calls are never cached.
const CACHE = "tabla-notes-v2";
const SHELL = ["./", "index.html", "app.js", "store.js", "github.js", "notes-format.js", "suggest.js", "manifest.webmanifest", "icon.svg", "icon-180.png"];
self.addEventListener("install", e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL))); self.skipWaiting(); });
self.addEventListener("activate", e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k))))); self.clients.claim(); });
self.addEventListener("fetch", e => {
  const u = new URL(e.request.url);
  if (u.origin !== location.origin || e.request.method !== "GET") return;      // GitHub API: straight to network
  // network first (get updates), fall back to cache when offline
  e.respondWith(fetch(e.request).then(r => { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); return r; })
    .catch(() => caches.match(e.request).then(r => r || caches.match("index.html"))));
});
