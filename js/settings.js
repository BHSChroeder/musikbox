// =====================================================================
// settings.js – Einstellungen der Musikbox
// ---------------------------------------------------------------------
// Kleine Werte (PIN, Lautstaerke, Schalter) liegen im localStorage des
// Browsers. Das ist ein einfacher Text-Speicher: Schluessel -> Text.
// Wir speichern dort ein Objekt als JSON-Text.
// =====================================================================

const Settings = (() => {
    const STORAGE_KEY = "musikbox.settings";

    // Standardwerte – gelten, solange nichts anderes gespeichert ist
    const DEFAULTS = {
        pin: "",                // PIN fuer die Verwaltung (leer = kein Schutz)
        volume: 100,            // Lautstaerke in Prozent
        tapToSelect: false,     // Titel durch Antippen waehlen (statt nur per Nummer)
        guestControls: true,    // Player-Tasten und Lautstaerke fuer alle
        playlistEdit: true,     // Playlist bearbeiten (Korrektur -> ▲ ▼ ✕ und Griff)
        allowDuplicates: false, // gleiches Lied mehrfach in der Warteschlange?
        maxQueue: 30,           // maximale Laenge der Warteschlange
        autoplay: false,        // bei Stille Zufallstitel spielen
        autoplayMinutes: 10,    // ... nach so vielen Minuten
        colors: {},             // Farbe je Single: { "0": "green", "5": "orange", ... }
        headline: "MC Sky Dog's", // Text oben links, z. B. "Lenas Party" (leer = kein Text)
        directory: true,        // Titelverzeichnis mit Suche (Suchleiste oben in der Mitte)
        visualizer: true,       // Balkenanzeige in der Player-Leiste (auf langsamen Geraeten aus)
    };

    let values = { ...DEFAULTS };

    // Gespeicherte Werte laden. try/catch, weil localStorage in manchen
    // Situationen (privates Fenster, gesperrt) einen Fehler wirft.
    function load() {
        try {
            const text = localStorage.getItem(STORAGE_KEY);
            if (text) {
                const stored = JSON.parse(text);
                // Frueher hing die Playlist-Bearbeitung mit am Schalter "guestControls".
                // Gibt es den neuen Schalter noch nicht, den alten Zustand uebernehmen.
                if (!("playlistEdit" in stored)) stored.playlistEdit = stored.guestControls ?? true;
                values = { ...DEFAULTS, ...stored };
            }
            // Frueher war "1234" voreingestellt. Diese alte Vorgabe einmalig entfernen.
            if (!values.pinMigrated) {
                if (values.pin === "1234") values.pin = "";
                values.pinMigrated = true;
                save();
            }
            // Seit Dezember 2026 arbeitet der Lautstaerkeregler "gehoerrichtig"
            // (siehe player.js). Den alten Wert einmalig umrechnen, damit es
            // nach dem Update genauso laut ist wie vorher.
            // Beispiel: frueher 60 % -> jetzt 89 % (beides ergibt dieselbe Lautstaerke).
            if (!values.volumeCurve) {
                const old = values.volume;
                if (old > 0 && old < 100) {
                    values.volume = Math.max(1, Math.round(100 + 50 * Math.log10(old / 100)));
                }
                values.volumeCurve = true;
                save();
            }
        } catch (err) {
            console.warn("Einstellungen konnten nicht geladen werden:", err);
        }
    }

    function save() {
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(values));
        } catch (err) {
            console.warn("Einstellungen konnten nicht gespeichert werden:", err);
        }
    }

    // Einen Wert lesen, z. B. Settings.get("pin")
    function get(name) {
        return values[name];
    }

    // Einen Wert setzen und sofort speichern, z. B. Settings.set("volume", 80)
    function set(name, value) {
        values[name] = value;
        save();
    }

    load();

    // Nur diese Funktionen sind von aussen sichtbar
    return { get, set };
})();
