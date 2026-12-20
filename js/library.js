// =====================================================================
// library.js – Die Bibliothek: 300 Singles mit je A- und B-Seite (600 Lieder)
// ---------------------------------------------------------------------
// Nummerierung wie bei einer klassischen Musikbox, B-Seite = A-Seite + 100:
//   Single 0   -> A-Seite 100, B-Seite 200
//   ...
//   Single 99  -> A-Seite 199, B-Seite 299
//   Single 100 -> A-Seite 300, B-Seite 400
//   ...
//   Single 199 -> A-Seite 399, B-Seite 499
//   Single 200 -> A-Seite 500, B-Seite 600
//   ...
//   Single 299 -> A-Seite 599, B-Seite 699
// Erste Ziffer ungerade (1, 3, 5) = A-Seite, gerade (2, 4, 6) = B-Seite.
// Immer 100 Singles bilden einen "Block" (100–299, 300–499, 500–699).
// Moeglich waeren bis zu 400 Singles (800 Lieder, Nummern bis 899).
//
// Die Bibliothek haelt alle Lieder im Arbeitsspeicher (Map: Nummer -> Lied)
// und schreibt jede Aenderung zusaetzlich in die Datenbank (db.js).
// =====================================================================

const Library = (() => {
    // Groesse der Box: Anzahl der Singles (jede Single = 2 Lieder).
    // Jede 100 Singles bekommen einen eigenen Nummernblock; ein angefangener
    // Block (z. B. 350 = 3 volle + ein halber) geht auch.
    // Achtung: mehr als 400 Singles geht nicht – dann waeren die Nummern vierstellig.
    const SINGLES = 300;            // 300 Singles = 600 Lieder (hoechstens 400)
    const SLOTS = SINGLES * 2;

    // Farben der Titelstreifen. Ohne eigene Wahl wechseln sie sich ab.
    const COLORS = ["green", "orange", "blue", "red", "yellow", "white"];
    const COLOR_NAMES = {
        green: "Grün", orange: "Orange", blue: "Blau",
        red: "Rot", yellow: "Gelb", white: "Weiß",
    };

    const songs = new Map();        // nr -> { nr, title, artist, fileName, blob }
    const listeners = [];           // Funktionen, die bei Aenderungen aufgerufen werden

    // ------- Nummern-Helfer -------
    // Block = welche 100 Singles (0, 1, 2). Jeder Block belegt 200 Nummern.
    //   aSide(145): Block 1, Rest 45 -> 100 + 1*200 + 45 = 345
    //   singleOf(645): (645-100)/200 = 2,7 -> Block 2 -> 2*100 + 45 = 245
    const aSide = (single) => 100 + Math.floor(single / 100) * 200 + (single % 100);
    const bSide = (single) => aSide(single) + 100;
    const isASide = (nr) => Math.floor(nr / 100) % 2 === 1;          // 1xx, 3xx oder 5xx
    const singleOf = (nr) => Math.floor((nr - 100) / 200) * 100 + (nr % 100);
    // Gueltig = dreistellig UND gehoert zu einer Single, die es gibt.
    // Bei einem halben letzten Block fallen so auch dessen Luecken heraus
    // (z. B. bei 350 Singles: 760 -> Single 360 -> ungueltig).
    const isValidNumber = (nr) => Number.isInteger(nr) && nr >= 100 && nr <= 999 && singleOf(nr) < SINGLES;
    const MAX_NUMBER = bSide(SINGLES - 1);   // hoechste Nummer, hier 699

    // Reihenfolge, in der freie Plaetze beim Import belegt werden:
    // 100, 200, 101, 201, … 399, 499, 500, 600, … 599, 699
    function slotOrder() {
        const order = [];
        for (let s = 0; s < SINGLES; s++) order.push(aSide(s), bSide(s));
        return order;
    }

    // ------- Aenderungen melden -------
    function onChange(fn) {
        listeners.push(fn);
    }
    function notify() {
        listeners.forEach((fn) => fn());
    }

    // ------- Laden / Lesen -------
    async function load() {
        const all = await DB.getAll();
        songs.clear();
        for (const song of all) {
            // Wurde die Box verkleinert (z. B. von 800 auf 600 Plaetze), liegen
            // evtl. noch Lieder auf Nummern, die es nicht mehr gibt (700–899).
            // Die entfernen wir. Lieder aus dem Musikordner kommen beim naechsten
            // Einlesen wieder in freie Luecken, sofern noch Platz ist.
            if (!isValidNumber(song.nr)) {
                await DB.remove(song.nr);
                continue;
            }
            songs.set(song.nr, song);
        }
        notify();
    }

    const get = (nr) => songs.get(nr);
    const count = () => songs.size;
    const numbers = () => [...songs.keys()].sort((a, b) => a - b);

    // ------- Aendern -------
    async function save(song) {
        await DB.put(song);
        songs.set(song.nr, song);
        notify();
    }

    async function update(nr, changes) {
        const song = songs.get(nr);
        if (!song) return;
        Object.assign(song, changes);
        await save(song);
    }

    async function remove(nr) {
        await DB.remove(nr);
        songs.delete(nr);
        notify();
    }

    async function clear() {
        await DB.clear();
        songs.clear();
        notify();
    }

    // Dateien hinzufuegen ("Einzelne Dateien hinzufuegen" in der Verwaltung –
    // auf Android/Handy der einzige Weg, weil es dort keinen Musikordner gibt).
    //
    //  targetNr = null: beliebig viele Dateien. Es gelten dieselben Regeln wie
    //    beim Musikordner (siehe placeFresh): Doppelte nur einmal, Remaster
    //    gewinnt, zufaellig gemischt, Nummer im Dateinamen nur wenn frei.
    //  targetNr = Nummer: genau EINE Datei bewusst auf genau diesen Platz legen
    //    ("Datei…" / "Tauschen" bei einer Nummer). Ersetzt, was dort liegt.
    //    Solche Lieder (source "manual") werden nie als Dublette aussortiert.
    //
    // Rueckgabe: { added, skipped, duplicates, cleaned, replaced }
    async function importFiles(fileList, targetNr = null, onProgress = () => { }) {
        const files = [...fileList].filter((f) => f.type.startsWith("audio/") || /\.mp3$/i.test(f.name));
        const result = { added: 0, skipped: 0, duplicates: 0, cleaned: 0, replaced: 0 };

        if (targetNr !== null) {
            const file = files[0];
            if (!file || !isValidNumber(targetNr)) return result;
            onProgress(1, 1, file.name);
            const info = await Tags.read(file);
            const song = { nr: targetNr, source: "manual", ...(await songFields(file, info)) };
            await DB.put(song);
            songs.set(targetNr, song);
            result.added = 1;
            notify();
            return result;
        }

        await placeFresh(
            files.map((file) => ({ file })),
            result,
            async (entry, nr) => ({ nr, source: "import", ...(await songFields(entry.file, entry.info)) }),
            onProgress, 0, files.length
        );
        notify();
        return result;
    }

    // =================================================================
    // Abgleich mit dem Musikordner
    // -----------------------------------------------------------------
    // entries: Liste von { path, file } – alle MP3s, die gerade im Ordner liegen.
    //
    //  - Lieder, deren Datei verschwunden ist, werden entfernt (es entsteht eine Luecke).
    //  - Bekannte Dateien behalten ihre Nummer (erkannt am Pfad im Ordner).
    //  - Geaenderte Dateien (andere Groesse/Datum) werden neu gelesen, Nummer bleibt.
    //  - Neue Dateien werden zufaellig gemischt und fuellen dann die freien Plaetze
    //    von vorn (100, 200, 101, 201, …). So landen sie zuerst in den Luecken,
    //    und die Box bleibt lueckenlos – aber nicht alphabetisch.
    //    Ausnahme: Beginnt der Dateiname mit einer freien Nummer (z. B. "144 - ..."),
    //    landet das Lied genau dort.
    //
    //  - Doppelte Lieder (gleicher Interpret + gleicher Titel, Zusaetze wie
    //    "Remastered" oder "Radio Edit" egal) kommen nur einmal in die Box,
    //    siehe songKey() und stripExtras(). Die Remaster-Fassung gewinnt immer:
    //    Kommt sie neu dazu, ersetzt sie das Lied in der Box auf derselben
    //    Nummer. Sonst bleibt ein Lied, das schon in der Box ist; von mehreren
    //    neuen nehmen wir die groesste Datei (meist die bessere Qualitaet).
    //    Die uebrigen Dateien bleiben im Ordner liegen, werden aber nicht benutzt.
    //
    // Dieselben Regeln gelten fuer "Einzelne Dateien hinzufuegen" (siehe placeFresh).
    // Weil jedes Lied mit seiner Nummer in der Datenbank steht, ist die
    // Anordnung damit automatisch gespeichert.
    // =================================================================
    async function syncFolder(entries, onProgress = () => { }) {
        const inFolder = new Map(entries.map((e) => [e.path, e.file]));
        const result = { added: 0, removed: 0, updated: 0, kept: 0, skipped: 0, duplicates: 0, cleaned: 0, replaced: 0 };

        // 1. Verschwundene Dateien entfernen
        for (const song of [...songs.values()]) {
            if (song.source === "folder" && !inFolder.has(song.key)) {
                await DB.remove(song.nr);
                songs.delete(song.nr);
                result.removed++;
            }
        }

        // 2. Bekannte Dateien pruefen, neue sammeln
        const known = new Map();
        songs.forEach((song) => { if (song.source === "folder") known.set(song.key, song); });

        const changed = [];
        const fresh = [];
        for (const [path, file] of inFolder) {
            const song = known.get(path);
            if (!song) fresh.push({ path, file });
            else if (song.size !== file.size || song.lastModified !== file.lastModified) changed.push({ song, file });
            else result.kept++;
        }

        // Fortschritt: erst werden alle neuen Dateien geprueft (Tags lesen),
        // danach die uebrig gebliebenen einsortiert (Zaehler beginnt neu)
        let total = changed.length + fresh.length;
        let done = 0;

        for (const { song, file } of changed) {
            onProgress(++done, total, file.name);
            const info = await Tags.read(file);
            Object.assign(song, await songFields(file, info));
            await DB.put(song);
            result.updated++;
        }

        // 3.–5. Dubletten aufraeumen, neue Dateien pruefen und einsortieren
        await placeFresh(
            fresh,
            result,
            async (entry, nr) => ({ nr, source: "folder", key: entry.path, ...(await songFields(entry.file, entry.info)) }),
            onProgress, done, total
        );

        notify();
        return result;
    }

    // =================================================================
    // Neue Dateien in die Box bringen – gemeinsame Regeln fuer den
    // Musikordner (syncFolder) und "Einzelne Dateien hinzufuegen" (importFiles)
    // -----------------------------------------------------------------
    //   fresh:     Liste von { file } (beim Ordner zusaetzlich { path })
    //   result:    Zaehler, die hier hochgezaehlt werden
    //   makeSong:  baut aus einem Eintrag + Nummer das Lied-Objekt
    //   onProgress, done, total: Fortschrittsanzeige
    //
    // Wer darf als Dublette weichen? Alle Lieder ausser denen, die bewusst
    // auf einen Platz gelegt wurden (source "manual"). Aeltere Lieder ohne
    // Angabe (vor Dezember 2026 hinzugefuegt) zaehlen wie hinzugefuegte.
    // =================================================================
    const removable = (song) => song.source !== "manual";
    const sizeOf = (song) => song.size || song.blob?.size || 0;   // aeltere Eintraege: Groesse aus der Datei

    async function placeFresh(fresh, result, makeSong, onProgress, done, total) {
        // 3. Doppelte, die schon in der Box sind, aufraeumen
        //    (z. B. aus einem frueheren Einlesen ohne diese Pruefung).
        //    Von gleichen Liedern bleibt eines: bewusst gesetzte (manual) zuerst,
        //    dann die Remaster-Fassung, sonst die groessere Datei.
        //    Kleiner Trick beim Sortieren: true - false = 1, false - true = -1.
        const inBox = new Map();   // songKey -> Lied, das in der Box bleibt
        const byPreference = [...songs.values()].sort((a, b) =>
            removable(a) - removable(b)
            || isRemaster(b.title) - isRemaster(a.title)
            || sizeOf(b) - sizeOf(a));
        for (const song of byPreference) {
            const key = songKey(song.artist, song.title);
            if (!key) continue;
            if (!inBox.has(key)) inBox.set(key, song);
            else if (removable(song)) {
                await DB.remove(song.nr);
                songs.delete(song.nr);
                result.cleaned++;
                result.duplicates++;
            }
        }

        // 4. Neue Dateien pruefen: Tags lesen, doppelte aussortieren.
        //    Erst alle Tags lesen, dann sortieren: Remaster-Fassungen zuerst,
        //    danach die groesste Datei. So gewinnt bei gleichen Liedern die
        //    Remaster-Fassung, sonst die groessere Datei.
        for (const entry of fresh) {
            onProgress(++done, total, entry.file.name);
            entry.info = await Tags.read(entry.file);
            entry.title = entry.info.title || entry.file.name;
        }
        fresh.sort((a, b) => isRemaster(b.title) - isRemaster(a.title) || b.file.size - a.file.size);

        const candidates = [];
        for (const entry of fresh) {
            const key = songKey(entry.info.artist, entry.title);
            const old = key ? inBox.get(key) : null;
            if (!old) {                              // noch nicht in der Box
                if (key) inBox.set(key, entry);
                candidates.push(entry);
                continue;
            }
            result.duplicates++;                     // eine der beiden Dateien bleibt unbenutzt

            // Steht schon ein Lied ohne "Remaster" in der Box und diese Datei ist
            // die Remaster-Fassung: austauschen. Die neue Fassung uebernimmt die
            // Nummer der alten – Streifen und Playlist bleiben gleich.
            // (old.nr fehlt, wenn old selbst eine neue Datei aus dieser Runde ist.)
            if (old.nr && removable(old) && !isRemaster(old.title) && isRemaster(entry.title)) {
                const song = await makeSong(entry, old.nr);
                await DB.put(song);                  // ueberschreibt den alten Eintrag mit gleicher Nummer
                songs.set(song.nr, song);
                inBox.set(key, song);
                result.replaced++;
            }
        }

        // 5. Uebrige neue Dateien mischen und der Reihe nach in die freien Plaetze legen.
        //    Eine Nummer im Dateinamen ("144 - ...") gilt nur, wenn der Platz frei ist –
        //    ein belegter Platz wird NIE ueberschrieben.
        const free = slotOrder().filter((nr) => !songs.has(nr));
        total = Math.min(candidates.length, free.length);
        done = 0;
        for (const entry of shuffle(candidates)) {
            if (free.length) onProgress(++done, total, entry.file.name);

            let nr;
            const wished = free.indexOf(entry.info.nr); // Nummer im Dateinamen und noch frei?
            if (wished >= 0) nr = free.splice(wished, 1)[0];
            else nr = free.shift();
            if (nr === undefined) { result.skipped++; continue; } // alle Plaetze belegt

            const song = await makeSong(entry, nr);
            await DB.put(song);
            songs.set(nr, song);
            result.added++;
        }
    }

    // Alle Lieder aus dem Ordner neu zufaellig verteilen ("neu mischen")
    async function reshuffleFolder() {
        const folderSongs = [...songs.values()].filter((s) => s.source === "folder");
        for (const song of folderSongs) {
            await DB.remove(song.nr);
            songs.delete(song.nr);
        }
        const free = slotOrder().filter((nr) => !songs.has(nr));
        const rest = [];
        // Lieder mit Wunschnummer im Dateinamen ("144 - ...") zuerst dorthin
        for (const song of folderSongs) {
            const wished = free.indexOf(Tags.fromFileName(song.fileName).nr);
            if (wished >= 0) song.nr = free.splice(wished, 1)[0];
            else rest.push(song);
        }
        // Alle anderen gemischt von vorn einsortieren
        for (const song of shuffle(rest)) song.nr = free.shift();

        for (const song of folderSongs) {
            await DB.put(song);
            songs.set(song.nr, song);
        }
        notify();
    }

    // -----------------------------------------------------------------
    // Erkennungsmerkmal fuer doppelte Lieder: Interpret + Titel, vereinfacht.
    // Gross/klein, Umlaute/Akzente, Leer- und Satzzeichen spielen keine Rolle:
    // "AC/DC – Highway to Hell" = "ACDC - highway to hell".
    // Reine Technik-Zusaetze zaehlen nicht (siehe stripExtras):
    // "Highway to Hell - Remastered 2003" = "Highway to Hell".
    // Andere Fassungen wie "Highway to Hell (Live)" gelten als eigenes Lied.
    // Ohne Titel gibt es kein Merkmal (null) – dann nie als doppelt werten.
    // -----------------------------------------------------------------
    function songKey(artist, title) {
        const simple = (text) => stripExtras(text)
            .toLowerCase()
            .normalize("NFD")
            .replace(/[̀-ͯ]/g, "")    // Puenktchen und Akzente weg
            .replace(/ß/g, "ss")
            .replace(/&/g, "and")
            .replace(/[^\p{L}\p{N}]/gu, "");    // nur Buchstaben und Ziffern behalten
        const t = simple(title);
        return t ? `${simple(artist)}|${t}` : null;
    }

    // -----------------------------------------------------------------
    // Zusaetze entfernen, die nichts am Klang aendern. Sie stehen fast immer
    // in Klammern oder hinter " - " (so schreibt es z. B. Spotify):
    //   "Bohemian Rhapsody - Remastered 2011"   -> "bohemian rhapsody"
    //   "Paint It Black (2003 Remaster)"         -> "paint it black"
    //   "Song (feat. Irgendwer) - Radio Edit"   -> "song"
    //   "Queen feat. Irgendwer"  (Interpret)     -> "queen"
    // Was nach dem Entfernen uebrig bleibt, gilt weiter:
    //   "Song (Live / Remastered 2011)"          -> "song live" = "Song (Live)"
    // Nur Klammern und Teile hinter " - " werden so behandelt. Ein Lied, das
    // selbst "Mono" heisst, bleibt also unangetastet.
    // -----------------------------------------------------------------
    // Technik-Woerter: Remaster(ed), Radio Edit, Single/Album Version, Mono,
    // Stereo, dazu Fuellwoerter (Version, Edition, Edit) und Jahreszahlen
    const EXTRA_WORDS = new RegExp([
        String.raw`\b(?:digital(?:ly)?\s+)?re-?master(?:ed)?\b`,
        String.raw`\bradio\s+(?:edit|version|mix)\b`,
        String.raw`\b(?:single|album|lp)\s+(?:version|edit)\b`,
        String.raw`\b(?:mono|stereo)\b`,
        String.raw`\b(?:version|edition|edit)\b`,
        String.raw`\b\d{4}\b`,
    ].join("|"), "g");
    const FEAT = String.raw`(?:feat\.?|ft\.|featuring)`;   // "feat. X", "ft. X", "featuring X"

    // Ist das eine Remaster-Fassung? ("Remastered", "2011 Remaster", "Digital Remaster" ...)
    // Gibt true/false zurueck. Beim Sortieren rechnet JavaScript true als 1, false als 0.
    function isRemaster(title) {
        return /\bre-?master/i.test(String(title ?? ""));
    }

    function stripExtras(text) {
        // Einen Zusatz pruefen: "feat. ..." faellt ganz weg, sonst bleibt nur,
        // was nach dem Entfernen der Technik-Woerter noch an Text uebrig ist.
        const cleanPart = (part) => {
            part = part.trim();
            if (new RegExp(`^${FEAT}\\s`).test(part)) return "";
            return part.replace(EXTRA_WORDS, " ").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
        };

        let s = String(text ?? "").toLowerCase();
        // 1. Zusaetze in Klammern: "(2011 Remaster)", "[feat. X]"
        s = s.replace(/[(\[]([^)\]]*)[)\]]/g, (all, inner) => ` ${cleanPart(inner)} `);
        // 2. Zusaetze hinter " - ": der erste Teil ist der eigentliche Titel
        const parts = s.split(/\s+[-–—]\s+/);
        s = [parts[0], ...parts.slice(1).map(cleanPart)].join(" ");
        // 3. "feat. X" ohne Klammern: ab dort alles weg
        s = s.replace(new RegExp(`\\s${FEAT}\\s.*$`), "");
        return s;
    }

    // Gemeinsame Felder eines Liedes aus Datei + Tags
    async function songFields(file, info) {
        return {
            title: info.title || file.name,
            artist: info.artist || "",
            fileName: file.name,
            size: file.size,
            lastModified: file.lastModified,
            duration: await getDuration(file),
            blob: file,
        };
    }

    // Liste zufaellig mischen (Fisher-Yates-Verfahren)
    function shuffle(list) {
        for (let i = list.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [list[i], list[j]] = [list[j], list[i]];
        }
        return list;
    }

    // ------- Spieldauer -------
    // Die Laenge eines Liedes ermitteln: Datei in ein unsichtbares
    // <audio>-Element laden und warten, bis die Dauer bekannt ist.
    function getDuration(blob) {
        return new Promise((resolve) => {
            const probe = document.createElement("audio");
            const url = URL.createObjectURL(blob);
            const done = (seconds) => {
                clearTimeout(timer);
                URL.revokeObjectURL(url);
                resolve(Number.isFinite(seconds) ? Math.round(seconds) : 0);
            };
            const timer = setTimeout(() => done(0), 5000); // nicht ewig warten
            probe.preload = "metadata";
            probe.onloadedmetadata = () => done(probe.duration);
            probe.onerror = () => done(0);
            probe.src = url;
        });
    }

    // Fuer aeltere Eintraege ohne Dauer nachtraeglich ermitteln (laeuft im Hintergrund)
    async function fillMissingDurations() {
        for (const song of songs.values()) {
            if (song.duration) continue;
            song.duration = await getDuration(song.blob);
            if (song.duration) await DB.put(song);
        }
        notify();
    }

    // ------- Farben -------
    function colorOf(single) {
        const custom = Settings.get("colors")[single];
        return custom || COLORS[single % COLORS.length];
    }

    function setColor(single, color) {
        const colors = { ...Settings.get("colors") };
        if (color) colors[single] = color;
        else delete colors[single];
        Settings.set("colors", colors);
        notify();
    }

    // ------- Nummernliste fuer das Vorhoer-Programm (vorhoeren.html) -------
    // Welche Nummer hat welches Lied? folder.js schreibt das als Datei
    // "musikbox-nummern.json" in den Musikordner. Das Vorhoer-Programm
    // laeuft in einem anderen Browser und kommt an unsere Datenbank nicht
    // heran – den Musikordner liest es aber auch. So arbeiten beide mit
    // denselben Nummern.
    //   path: Pfad im Musikordner, z. B. "Andre und Kevin/Kryptonite.mp3"
    //         (null = Lied wurde einzeln hinzugefuegt, liegt nicht im Ordner)
    function exportNumbers() {
        return [...songs.values()]
            .sort((a, b) => a.nr - b.nr)
            .map((s) => ({
                nr: s.nr,
                path: s.source === "folder" ? s.key : null,
                title: s.title,
                artist: s.artist,
            }));
    }

    return {
        SINGLES, SLOTS, MAX_NUMBER, COLORS, COLOR_NAMES,
        aSide, bSide, isASide, singleOf, isValidNumber,
        onChange, load, get, count, numbers,
        update, remove, clear, importFiles, fillMissingDurations,
        syncFolder, reshuffleFolder, exportNumbers,
        folderCount: () => [...songs.values()].filter((s) => s.source === "folder").length,
        colorOf, setColor,
    };
})();
