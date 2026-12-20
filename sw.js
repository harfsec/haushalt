// Service Worker: speichert die App-Dateien, damit sie schnell und auch offline startet.
// Strategie: erst aus dem Netz holen (immer aktuell), nur ohne Netz aus dem Speicher.
const CACHE = "haushalt-v25";

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  // Nur eigene Dateien zwischenspeichern, keine Datenbank-Anfragen
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  e.respondWith(
    // no-cache: beim Server nachfragen, ob es eine neue Version gibt (sonst hält der Browser bis zu 10 Minuten die alte)
    fetch(e.request, { cache: "no-cache" })
      .then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(e.request, copy));
        return res;
      })
      .catch(() => caches.match(e.request))
  );
});
