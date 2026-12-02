// SparagnApp service worker: app disponibile offline.
const V = "sparagnapp-v2";
const CORE = ["./", "index.html", "config.js", "manifest.webmanifest", "comuni.json",
  "icons/apple-touch-icon.png", "icons/icon-192.png", "icons/favicon-32.png",
  "vendor/supabase.js", "vendor/qrcode.min.js", "vendor/jsQR.js", "banche/banche.json"];
self.addEventListener("install", e => {
  e.waitUntil(caches.open(V).then(c => c.addAll(CORE)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", e => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin) return;
  const fresh = u.pathname.endsWith("/") || /\/(index\.html|config\.js)$/.test(u.pathname);
  if (fresh) {
    // pagina e configurazione: prima la rete, poi la copia salvata
    e.respondWith(fetch(e.request).then(r => { const c = r.clone(); caches.open(V).then(x => x.put(e.request, c)); return r; })
      .catch(() => caches.match(e.request).then(r => r || caches.match("index.html"))));
    return;
  }
  // librerie, icone, modello OCR: dalla copia salvata, scaricati una volta sola
  e.respondWith(caches.match(e.request).then(r => r || fetch(e.request).then(res => {
    if (res.ok) { const c = res.clone(); caches.open(V).then(x => x.put(e.request, c)); }
    return res;
  })));
});
