// =====================================================================
// folder.js – Musikordner verbinden und einlesen
// ---------------------------------------------------------------------
// Zwei Wege, je nachdem, was der Browser kann:
//
// 1. File System Access API (Chrome/Edge am PC, neuere Android-Versionen):
//    Ordner wird EINMAL ausgewaehlt. Die Verknuepfung ("Handle") speichern
//    wir in der Datenbank. Bei jedem Start lesen wir den Ordner dann
//    automatisch ein – sofern der Browser die Freigabe behalten hat.
//    Sonst spielt die Box einfach den letzten Stand; neu eingelesen wird
//    dann ueber die Verwaltung ("Jetzt neu einlesen").
//
// 2. Ersatzweg (<input webkitdirectory>):
//    Der Browser darf sich den Ordner nicht merken. Nach dem Austausch
//    von MP3s wird der Ordner in der Verwaltung neu ausgewaehlt.
//
// Das eigentliche Anordnen erledigt Library.syncFolder().
//
// Zusaetzlich schreibt die Musikbox (Weg 1) eine kleine Datei in den
// Musikordner: "musikbox-nummern.json" = welche Nummer welches Lied hat.
// Die braucht das Vorhoer-Programm (vorhoeren.html), damit es dieselben
// Nummern kennt. Dafuer fragt der Browser beim Einlesen nach dem Recht,
// im Ordner auch zu SCHREIBEN ("Dateien bearbeiten" -> Zulassen).
// Die MP3s selbst werden dabei nie veraendert.
// =================================================================

const Folder = (() => {
    const HANDLE_KEY = "folderHandle";
    const AUDIO = /\.(mp3|m4a|aac|ogg|oga|wav|flac)$/i;
    const NUMBERS_FILE = "musikbox-nummern.json";

    // Kann der Browser einen Ordner dauerhaft verbinden?
    const canConnect = "showDirectoryPicker" in window;

    let handle = null;       // Verknuepfung zum Ordner (oder null)
    let state = "none";      // none | needsPermission | syncing | ready
    let progress = "";       // z. B. "12 / 600"
    const listeners = [];

    function onChange(fn) { listeners.push(fn); }
    function setState(newState) {
        state = newState;
        listeners.forEach((fn) => fn());
    }

    // Gespeicherte Verknuepfung laden (beim Start)
    async function init() {
        if (!canConnect) return;
        try {
            handle = (await DB.getMeta(HANDLE_KEY)) || null;
            if (handle) state = "ready";
        } catch (err) {
            console.warn("Ordner-Verknüpfung nicht lesbar:", err);
        }
        Library.onChange(scheduleWrite);
    }

    // Alle Audiodateien im Ordner (auch in Unterordnern) einsammeln
    async function collect(dir, prefix = "") {
        const entries = [];
        for await (const [name, entry] of dir.entries()) {
            if (entry.kind === "file" && AUDIO.test(name)) {
                entries.push({ path: prefix + name, file: await entry.getFile() });
            } else if (entry.kind === "directory") {
                entries.push(...await collect(entry, `${prefix}${name}/`));
            }
        }
        return entries;
    }

    // Zugriff pruefen. ask = true: notfalls nachfragen (geht nur nach einem Tipp/Klick).
    // Wir fragen nach Lesen UND Schreiben (fuer die Nummernliste). Lehnt man das
    // Schreiben ab, reicht zum Einlesen notfalls auch das reine Leserecht.
    async function hasPermission(ask) {
        const readwrite = { mode: "readwrite" };
        if ((await handle.queryPermission(readwrite)) === "granted") return true;
        if (ask && (await handle.requestPermission(readwrite)) === "granted") return true;
        return (await handle.queryPermission({ mode: "read" })) === "granted";
    }

    // -----------------------------------------------------------------
    // Nummernliste fuer das Vorhoer-Programm
    // -----------------------------------------------------------------
    // Kurzer "Fingerabdruck" der Liste (eine Zahl). Ist er gleich dem zuletzt
    // geschriebenen, hat sich nichts geaendert und die Datei ist aktuell.
    function signature(list) {
        const text = JSON.stringify(list);
        let hash = 0;
        for (let i = 0; i < text.length; i++) hash = (hash * 31 + text.charCodeAt(i)) | 0;
        return `${list.length}-${hash}`;
    }

    // Liste schreiben – nur wenn das Schreibrecht schon besteht (fragt nie nach).
    // Rueckgabe: true = geschrieben
    async function writeNumbers() {
        if (!handle) return false;
        if ((await handle.queryPermission({ mode: "readwrite" })) !== "granted") return false;
        const songs = Library.exportNumbers();
        const sig = signature(songs);
        if (sig === Settings.get("numbersSig")) return true; // schon aktuell
        const data = {
            programm: "Musikbox",
            erstellt: new Date().toISOString(),
            hoechsteNummer: Library.MAX_NUMBER,
            lieder: songs,
        };
        const fileHandle = await handle.getFileHandle(NUMBERS_FILE, { create: true });
        const writer = await fileHandle.createWritable();
        await writer.write(JSON.stringify(data, null, 1));
        await writer.close();
        Settings.set("numbersSig", sig);
        listeners.forEach((fn) => fn());
        return true;
    }

    // Ist die Datei im Ordner noch auf dem Stand der Musikbox?
    function numbersStale() {
        return !!handle && signature(Library.exportNumbers()) !== Settings.get("numbersSig");
    }

    // Nach jeder Aenderung (neue Nummern, Titel geaendert, neu gemischt …)
    // die Liste neu schreiben – kurz gewartet, damit viele Aenderungen
    // hintereinander nur EINMAL geschrieben werden.
    let writeTimer = 0;
    function scheduleWrite() {
        clearTimeout(writeTimer);
        writeTimer = setTimeout(() => {
            writeNumbers().catch((err) => console.warn("Nummernliste nicht geschrieben:", err));
        }, 2000);
    }

    // Abgleich durchfuehren und Ergebnis zurueckgeben
    async function run(entries) {
        setState("syncing");
        try {
            const result = await Library.syncFolder(entries, (i, total) => {
                progress = `${i} / ${total}`;
                listeners.forEach((fn) => fn());
            });
            Settings.set("lastSync", Date.now());
            result.total = entries.length;
            return result;
        } finally {
            progress = "";
            setState("ready");
        }
    }

    // ------- Weg 1: dauerhaft verbundener Ordner -------

    // Ordner auswaehlen (muss durch einen Klick ausgeloest werden)
    async function connect() {
        handle = await window.showDirectoryPicker({ id: "musikbox", mode: "readwrite" });
        await DB.setMeta(HANDLE_KEY, handle);
        Settings.set("folderName", handle.name);
        return syncNow(true);
    }

    // Verbundenen Ordner jetzt einlesen
    async function syncNow(ask = true) {
        if (!handle || state === "syncing") return null;
        if (!(await hasPermission(ask))) {
            setState("needsPermission");
            return null;
        }
        const result = await run(await collect(handle));
        // Nummernliste fuer das Vorhoer-Programm gleich mit aktualisieren
        await writeNumbers().catch((err) => console.warn("Nummernliste nicht geschrieben:", err));
        return result;
    }

    // Beim Start: ohne Nachfrage einlesen, falls die Freigabe noch besteht
    async function autoSync() {
        if (!handle) return null;
        try {
            return await syncNow(false);
        } catch (err) {
            console.warn("Musikordner konnte nicht gelesen werden:", err);
            setState("needsPermission");
            return null;
        }
    }

    async function disconnect() {
        handle = null;
        await DB.removeMeta(HANDLE_KEY);
        Settings.set("folderName", "");
        setState("none");
    }

    // ------- Weg 2: Ordner ueber <input webkitdirectory> -------
    // Pfade kommen dort als "Ordnername/Unterordner/Datei.mp3".
    // Den ersten Teil (Ordnername) schneiden wir ab, damit die Pfade
    // genauso aussehen wie bei Weg 1.
    function syncFromFileList(fileList) {
        const files = [...fileList].filter((f) => AUDIO.test(f.name));
        const entries = files.map((file) => {
            const parts = (file.webkitRelativePath || file.name).split("/");
            if (parts.length > 1) Settings.set("folderName", parts[0]);
            return { path: parts.length > 1 ? parts.slice(1).join("/") : parts[0], file };
        });
        return run(entries);
    }

    // Ergebnis in einem Satz, z. B. "3 neu, 2 entfernt"
    function describe(result) {
        if (!result) return "";
        const parts = [];
        if (result.added) parts.push(`${result.added} neu`);
        if (result.updated) parts.push(`${result.updated} geändert`);
        if (result.replaced) parts.push(`${result.replaced} gegen Remaster getauscht`);
        if (result.removed) parts.push(`${result.removed} entfernt`);
        if (result.skipped) parts.push(`${result.skipped} ohne freien Platz`);
        if (result.duplicates) parts.push(`${result.duplicates} doppelt (nicht benutzt)`);
        return parts.length ? parts.join(", ") : "keine Änderungen";
    }

    return {
        canConnect, onChange, init, connect, syncNow, autoSync, disconnect,
        syncFromFileList, describe, writeNumbers, numbersStale, NUMBERS_FILE,
        get connected() { return handle !== null; },
        get state() { return state; },
        get progress() { return progress; },
    };
})();
