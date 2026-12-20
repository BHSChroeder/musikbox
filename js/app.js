// =====================================================================
// app.js – Start der Musikbox
// ---------------------------------------------------------------------
// Wird als letzte Datei geladen und setzt alles zusammen.
// =====================================================================

(async function start() {
    try {
        await DB.open();
        await Library.load();
    } catch (err) {
        console.error(err);
        alert("Der Speicher (IndexedDB) ist nicht verfügbar. Ohne ihn kann die Musikbox keine Lieder speichern.");
    }

    await Folder.init();
    Jukebox.init();
    Directory.init();
    Admin.init();
    setupFolderPrompt();
    Player.restore();

    // Den Browser bitten, unsere Lieder nicht bei Platzmangel zu loeschen
    if (navigator.storage?.persist) {
        navigator.storage.persist().catch(() => { });
    }

    setupFullscreen();
    setupWakeLock();
    registerServiceWorker();

    // Musikordner im Hintergrund abgleichen (die Box ist waehrenddessen schon bedienbar)
    const result = await Folder.autoSync();
    if (result && (result.added || result.removed || result.updated || result.cleaned || result.replaced)) {
        Jukebox.toast(`Musikordner eingelesen: ${Folder.describe(result)}`);
    }
    Library.fillMissingDurations(); // Spieldauer fuer aeltere Eintraege nachtragen

    if (Library.count() === 0) {
        Jukebox.toast(Folder.state === "needsPermission"
            ? "Noch keine Lieder – unter ⚙ Verwaltung auf „Jetzt neu einlesen“ tippen"
            : "Noch keine Lieder – unter ⚙ Verwaltung den Musikordner verbinden");
    }
})();

// ---------------------------------------------------------------------
// Hinweis oben in der Mitte: "Musikordner wird eingelesen … 12 / 600"
// waehrend des Abgleichs.
//
// Frueher gab es hier zusaetzlich einen Knopf "Musikordner freigeben",
// wenn der Browser die Freigabe vergessen hatte. Der ist auf Wunsch weg:
// Die Lieder liegen ja als Kopie im Browser und spielen auch ohne Freigabe.
// Neue MP3s holt man ueber ⚙ Verwaltung -> Titel -> "Jetzt neu einlesen"
// (dabei fragt der Browser nach der Freigabe).
// ---------------------------------------------------------------------
function setupFolderPrompt() {
    const status = document.getElementById("folderStatus");

    Folder.onChange(() => {
        status.hidden = Folder.state !== "syncing";
        status.textContent = `Musikordner wird eingelesen … ${Folder.progress}`;
    });
}

// ---------------------------------------------------------------------
// Vollbild an/aus
// ---------------------------------------------------------------------
function setupFullscreen() {
    const btn = document.getElementById("btnFullscreen");
    if (!document.documentElement.requestFullscreen) { btn.hidden = true; return; }
    btn.addEventListener("click", () => {
        if (document.fullscreenElement) document.exitFullscreen();
        else document.documentElement.requestFullscreen().catch(() => { });
    });
}

// ---------------------------------------------------------------------
// Bildschirm nicht ausgehen lassen (Tablet)
// ---------------------------------------------------------------------
function setupWakeLock() {
    if (!("wakeLock" in navigator)) return;
    let lock = null;
    const request = async () => {
        if (lock || document.visibilityState !== "visible") return;
        try {
            lock = await navigator.wakeLock.request("screen");
            lock.addEventListener("release", () => { lock = null; });
        } catch (_) { /* z. B. Akku-Sparmodus – dann eben nicht */ }
    };
    // Erst nach einer Beruehrung erlaubt; nach dem Zurueckkehren zur App erneut anfordern
    document.addEventListener("pointerdown", request);
    document.addEventListener("visibilitychange", request);
}

// ---------------------------------------------------------------------
// Offline-Faehigkeit (nur wenn die Seite ueber http/https geladen wurde)
// ---------------------------------------------------------------------
function registerServiceWorker() {
    if (!("serviceWorker" in navigator) || !location.protocol.startsWith("http")) return;

    // Uebernimmt eine NEUE Fassung des Service Workers, einmal neu laden,
    // damit sofort die neuen Programmdateien laufen.
    // (Beim allerersten Start gibt es noch keinen alten -> kein Neuladen.)
    const hadController = !!navigator.serviceWorker.controller;
    let reloaded = false;
    navigator.serviceWorker.addEventListener("controllerchange", () => {
        if (hadController && !reloaded) {
            reloaded = true;
            location.reload();
        }
    });

    // updateViaCache "none": sw.js selbst nie aus dem Browser-Cache holen
    navigator.serviceWorker.register("sw.js", { updateViaCache: "none" })
        .catch((err) => console.warn("Service Worker:", err));
}
