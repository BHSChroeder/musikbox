// =====================================================================
// sw.js – Service Worker: haelt die Programmdateien offline bereit
// ---------------------------------------------------------------------
// Strategie "Netz zuerst":
//   - Mit Verbindung wird immer die aktuelle Datei vom Server geholt
//     (und nebenbei im Zwischenspeicher aktualisiert).
//     So kommen Aenderungen sofort an.
//   - Ohne Verbindung (z. B. im Vereinsheim ohne Internet) kommt die
//     zuletzt gespeicherte Fassung aus dem Zwischenspeicher.
// Die MP3s selbst liegen NICHT hier, sondern in der IndexedDB (db.js).
//
// VERSION nach Aenderungen an der Dateiliste hochzaehlen.
// =====================================================================

const VERSION = "musikbox-v55";

const FILES = [
    "./",
    "index.html",
    "manifest.webmanifest",
    "css/style.css",
    "js/settings.js",
    "js/db.js",
    "js/tags.js",
    "js/library.js",
    "js/folder.js",
    "js/player.js",
    "js/visualizer.js",
    "js/jukebox.js",
    "js/directory.js",
    "js/admin.js",
    "js/app.js",
    "icons/icon-192.png",
    "icons/icon-512.png",
    "images/emblem.png",
];

// Installation: alle Dateien frisch vom Server holen (cache: "reload" umgeht
// den Browser-Cache) und im Zwischenspeicher ablegen
self.addEventListener("install", (event) => {
    event.waitUntil(
        caches.open(VERSION).then((cache) =>
            cache.addAll(FILES.map((url) => new Request(url, { cache: "reload" }))))
    );
    self.skipWaiting();
});

// Aktivierung: alte Zwischenspeicher loeschen und sofort uebernehmen
self.addEventListener("activate", (event) => {
    event.waitUntil(
        caches.keys()
            .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
            .then(() => self.clients.claim())
    );
});

// Anfragen: zuerst aus dem Netz, bei Fehler aus dem Zwischenspeicher
self.addEventListener("fetch", (event) => {
    const request = event.request;
    if (request.method !== "GET" || new URL(request.url).origin !== location.origin) return;

    event.respondWith((async () => {
        try {
            // "no-cache": beim Server nachfragen, ob es eine neuere Fassung gibt
            const network = await fetch(new Request(request.url, { cache: "no-cache" }));
            if (!network.ok) return network;

            // Antwort mit "Cache-Control: no-cache" versehen. Sonst haelt Chrome
            // die Datei im Arbeitsspeicher und fragt bei F5 gar nicht erst nach.
            const headers = new Headers(network.headers);
            headers.set("Cache-Control", "no-cache");
            const response = new Response(await network.blob(), {
                status: network.status, statusText: network.statusText, headers,
            });

            const cache = await caches.open(VERSION);
            cache.put(request, response.clone()).catch(() => { });
            return response;
        } catch (err) {
            const cached = await caches.match(request, { ignoreSearch: true });
            if (cached) return cached;
            throw err;
        }
    })());
});
