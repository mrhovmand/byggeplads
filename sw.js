/* Byggeplads – service worker
 * NY VERSION: ret kun VERSION og upload. Registreringer og billeder ligger i IndexedDB og
 * røres aldrig her. Tegningerne hentes fra Stejlepladsen-appen (/sp2/tegninger/) og deler
 * cache med den, så det, der allerede er hentet i den gamle app, også virker her uden dækning.
 */
const VERSION = "0.8.2";
const SHELL_CACHE = "bp-app-" + VERSION;
const DATA_CACHE = "bp-data";              // /sp2/data.js og config.js: netværk først, ellers gemt kopi
const DRAW_CACHE = "sp2-tegninger-v1";     // fælles med Stejlepladsen-appen
const SHELL = ["./", "index.html", "style.css", "base.js", "app.js", "sync.js", "el.js", "manifest.webmanifest",
  "ikoner/icon-192.png", "ikoner/icon-512.png", "ikoner/apple-touch-icon.png"];
const DATA = ["/sp2/data.js", "/sp2/config.js"];

self.addEventListener("install", (e) => {
  e.waitUntil((async () => {
    const c = await caches.open(SHELL_CACHE);
    await Promise.all(SHELL.map(async (u) => { const r = await fetch(new Request(u, { cache: "reload" })); if (!r.ok) throw new Error("Kunne ikke hente " + u); await c.put(u, r); }));
    const d = await caches.open(DATA_CACHE);
    await Promise.all(DATA.map(async (u) => { try { const r = await fetch(new Request(u, { cache: "reload" })); if (r.ok) await d.put(u, r); } catch {} }));
  })());
});
self.addEventListener("activate", (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith("bp-app-") && k !== SHELL_CACHE) await caches.delete(k); // kun vores egne
    await self.clients.claim();
  })());
});
self.addEventListener("message", (e) => {
  if (e.data === "skipWaiting") self.skipWaiting();
  if (e.data === "version" && e.ports[0]) e.ports[0].postMessage(VERSION);
});
self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;
  if (url.pathname.includes("/tegninger/")) {
    e.respondWith((async () => {
      const c = await caches.open(DRAW_CACHE);
      const hit = await c.match(req, { ignoreSearch: true }); if (hit) return hit;
      const r = await fetch(req); if (r.ok) c.put(req, r.clone()); return r;
    })());
    return;
  }
  if (DATA.includes(url.pathname)) {
    e.respondWith((async () => {
      const c = await caches.open(DATA_CACHE);
      try { const r = await fetch(req, { cache: "no-cache" }); if (r.ok) { c.put(url.pathname, r.clone()); return r; } } catch {}
      return (await c.match(url.pathname)) || fetch(req);
    })());
    return;
  }
  if (!url.pathname.startsWith(new URL("./", self.registration.scope).pathname)) return; // /sp2/ (data, config) går direkte
  e.respondWith((async () => {
    const c = await caches.open(SHELL_CACHE);
    if (req.mode === "navigate") return (await c.match("index.html")) || fetch(req);
    const hit = await c.match(req, { ignoreSearch: true });
    return hit || fetch(req);
  })());
});
