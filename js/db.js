// =====================================================================
// db.js – Dauerhafter Speicher (IndexedDB)
// ---------------------------------------------------------------------
// IndexedDB ist eine Datenbank im Browser. Sie kann auch grosse Dateien
// (unsere MP3s) speichern – bleibt also nach dem Neustart erhalten und
// funktioniert ohne Internet.
//
// Zwei "Tabellen" (Object Stores):
//   songs: jedes Lied mit der Musikbox-Nummer als Schluessel
//          { nr: 144, title, artist, fileName, blob, source, key, size, lastModified, duration }
//   meta:  sonstige Werte, z. B. die Verknuepfung zum Musikordner
//
// Alle Funktionen geben ein Promise zurueck. Darum ruft man sie mit
// "await" auf, z. B.:  const lied = await DB.get(144);
// =====================================================================

const DB = (() => {
    const DB_NAME = "musikbox";
    const DB_VERSION = 2;       // 1 -> 2: Store "meta" dazugekommen
    const SONGS = "songs";
    const META = "meta";

    let db = null;

    // Datenbank oeffnen (und beim ersten Mal anlegen)
    function open() {
        return new Promise((resolve, reject) => {
            const request = indexedDB.open(DB_NAME, DB_VERSION);

            // Wird nur aufgerufen, wenn die Datenbank neu ist oder
            // DB_VERSION erhoeht wurde – hier legt man die "Tabellen" an.
            request.onupgradeneeded = () => {
                const database = request.result;
                if (!database.objectStoreNames.contains(SONGS)) {
                    database.createObjectStore(SONGS, { keyPath: "nr" });
                }
                if (!database.objectStoreNames.contains(META)) {
                    database.createObjectStore(META); // Schluessel wird beim Speichern angegeben
                }
            };

            request.onsuccess = () => {
                db = request.result;
                // Will eine neuere Fassung der Musikbox (anderes Fenster) die Datenbank
                // umbauen, geben wir sie frei und laden diese Seite neu.
                db.onversionchange = () => {
                    db.close();
                    location.reload();
                };
                resolve();
            };
            request.onerror = () => reject(request.error);

            // Ein altes Fenster haelt die Datenbank noch fest
            request.onblocked = () => {
                console.warn("Datenbank blockiert – bitte andere Musikbox-Fenster schließen.");
            };
        });
    }

    // Hilfsfunktion: fuehrt eine Anfrage an einen Store aus und wartet auf das Ergebnis.
    // mode = "readonly" (nur lesen) oder "readwrite" (auch schreiben)
    function run(storeName, mode, action) {
        return new Promise((resolve, reject) => {
            const store = db.transaction(storeName, mode).objectStore(storeName);
            const request = action(store);
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
    }

    return {
        open,
        // Lieder
        getAll: () => run(SONGS, "readonly", (s) => s.getAll()),
        get: (nr) => run(SONGS, "readonly", (s) => s.get(nr)),
        put: (song) => run(SONGS, "readwrite", (s) => s.put(song)),
        remove: (nr) => run(SONGS, "readwrite", (s) => s.delete(nr)),
        clear: () => run(SONGS, "readwrite", (s) => s.clear()),
        // Sonstige Werte
        getMeta: (key) => run(META, "readonly", (s) => s.get(key)),
        setMeta: (key, value) => run(META, "readwrite", (s) => s.put(value, key)),
        removeMeta: (key) => run(META, "readwrite", (s) => s.delete(key)),
    };
})();
