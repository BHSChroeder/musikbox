// =====================================================================
// directory.js – Titelverzeichnis (wie die gedruckte Liste an alten
// Musikboxen: "Interpret – Titel – Nummer", alphabetisch sortiert)
// ---------------------------------------------------------------------
//  - Die Suchleiste oben in der Mitte oeffnet das Verzeichnis.
//  - Man kann blaettern oder einen Suchbegriff eintippen.
//  - Antippen eines Eintrags zeigt den Titel auf der Musikbox
//    (Seite wird aufgeschlagen, Streifen blinkt). Gewaehlt wird aber
//    weiterhin mit der Nummer – das ist der Reiz der Musikbox.
//  - Nach 30 Sekunden ohne Bedienung schliesst es sich von selbst.
//  - In der Verwaltung (Einstellungen) an- und abschaltbar.
// =====================================================================

const Directory = (() => {
    const $ = (id) => document.getElementById(id);
    const overlay = $("directory");
    const input = $("dirInput");
    const list = $("dirList");
    const sortBox = $("dirSort");

    const IDLE_MS = 30000;    // nach 30 Sekunden Leerlauf schliessen
    let idleTimer = null;
    let sortBy = "artist";    // "artist" = nach Interpret, "title" = nach Titel

    // -----------------------------------------------------------------
    // Text fuer Suche und Sortierung vereinfachen:
    // klein schreiben, Umlaute und Akzente zum Grundbuchstaben machen
    // (o mit Puenktchen -> o, e mit Akzent -> e), Eszett -> ss.
    // So findet "motley" auch die Band mit den Puenktchen im Namen.
    // -----------------------------------------------------------------
    function simplify(text) {
        return String(text ?? "")
            .toLowerCase()
            .normalize("NFD")                 // zerlegt: Buchstabe + Puenktchen-Zeichen
            .replace(/[̀-ͯ]/g, "")  // die Puenktchen-/Akzent-Zeichen entfernen
            .replace(/ß/g, "ss")
            .trim();
    }

    function escapeHtml(text) {
        return String(text ?? "").replace(/[&<>"']/g, (c) => ({
            "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
        }[c]));
    }

    // Alle Lieder als Liste: [{ nr, title, artist, key, search }]
    function collectSongs() {
        return Library.numbers()
            .map((nr) => Library.get(nr))
            .filter(Boolean)
            .map((song) => {
                const first = sortBy === "artist" ? song.artist : song.title;
                const second = sortBy === "artist" ? song.title : song.artist;
                return {
                    nr: song.nr,
                    title: song.title,
                    artist: song.artist,
                    key: simplify(first || second) + " " + simplify(second), // Sortierschluessel
                    search: simplify(song.artist + " " + song.title),        // darin wird gesucht
                };
            })
            .sort((a, b) => a.key.localeCompare(b.key, "de"));
    }

    // Buchstabe fuer die Zwischenueberschrift: A–Z, alles andere "#"
    function letterOf(key) {
        const c = key.charAt(0).toUpperCase();
        return c >= "A" && c <= "Z" ? c : "#";
    }

    // -----------------------------------------------------------------
    // Liste zeichnen (gefiltert nach dem Suchbegriff)
    // -----------------------------------------------------------------
    function render() {
        // Mehrere Woerter: alle muessen vorkommen ("ac hell" findet "AC/DC – Highway to Hell")
        const words = simplify(input.value).split(/\s+/).filter(Boolean);
        const songs = collectSongs().filter((s) => words.every((w) => s.search.includes(w)));

        if (!Library.count()) {
            list.innerHTML = `<li class="dir-empty">Noch keine Lieder in der Musikbox.</li>`;
            return;
        }
        if (!songs.length) {
            list.innerHTML = `<li class="dir-empty">Nichts gefunden für „${escapeHtml(input.value.trim())}“.</li>`;
            return;
        }

        let html = "";
        let lastLetter = "";
        songs.forEach((s) => {
            const letter = letterOf(s.key);
            if (letter !== lastLetter) {
                html += `<li class="dir-letter">${letter}</li>`;
                lastLetter = letter;
            }
            const first = sortBy === "artist" ? s.artist : s.title;
            const second = sortBy === "artist" ? s.title : s.artist;
            const band = `--band: var(--c-${Library.colorOf(Library.singleOf(s.nr))})`;
            html += `
                <li class="dir-item" data-nr="${s.nr}">
                    <span class="dir-nr" style="${band}">${s.nr}</span>
                    <span class="dir-text">
                        <span class="dir-first">${escapeHtml(first || "–")}</span>
                        <span class="dir-second">${escapeHtml(second)}</span>
                    </span>
                </li>`;
        });
        list.innerHTML = html;
    }

    // -----------------------------------------------------------------
    // Oeffnen / Schliessen
    // -----------------------------------------------------------------
    function isOpen() {
        return !overlay.hidden;
    }

    // Das Verzeichnis liegt nur ueber den Titelstreifen. Zahlenfeld,
    // Playlist und Player bleiben frei – so kann man den gefundenen
    // Titel gleich mit der Nummer waehlen.
    // Position und Groesse werden vom Kasten der Titelstreifen abgemessen.
    const selectorEl = document.querySelector(".selector");

    function place() {
        const r = selectorEl.getBoundingClientRect();
        // scrollX/scrollY: falls die Seite (kleine Bildschirme) gescrollt ist
        overlay.style.left = `${r.left + scrollX}px`;
        overlay.style.top = `${r.top + scrollY}px`;
        overlay.style.width = `${r.width}px`;
        overlay.style.height = `${r.height}px`;
    }

    function open() {
        if (isOpen()) {           // schon offen: nur ins Suchfeld springen
            input.focus();
            stillActive();
            return;
        }
        input.value = "";
        place();
        overlay.hidden = false;
        render();
        list.scrollTop = 0;
        // Mit Maus (PC) gleich ins Suchfeld. Auf dem Tablet nicht – sonst
        // klappt sofort die Bildschirmtastatur auf und verdeckt die Liste.
        if (matchMedia("(pointer: fine)").matches) input.focus();
        stillActive();
    }

    function close() {
        overlay.hidden = true;
        clearTimeout(idleTimer);
        input.blur();
    }

    // Jede Bedienung startet die 30 Sekunden neu
    function stillActive() {
        clearTimeout(idleTimer);
        idleTimer = setTimeout(close, IDLE_MS);
    }

    // -----------------------------------------------------------------
    // Bedienung verdrahten
    // -----------------------------------------------------------------
    function init() {
        $("btnSearch").addEventListener("click", open);
        $("dirClose").addEventListener("click", close);

        // Fenstergroesse geaendert (z. B. Tablet gedreht): Verzeichnis mitwandern lassen
        new ResizeObserver(() => { if (isOpen()) place(); }).observe(selectorEl);
        addEventListener("resize", () => { if (isOpen()) place(); });

        // Zahlenfeld benutzt: Verzeichnis bleibt offen, die 30 Sekunden starten neu
        $("keypad").addEventListener("pointerdown", () => { if (isOpen()) stillActive(); });

        // Suchen waehrend des Tippens
        input.addEventListener("input", () => {
            render();
            list.scrollTop = 0;
        });

        // Sortierung umschalten: nach Interpret / nach Titel
        sortBox.addEventListener("click", (e) => {
            const btn = e.target.closest("button[data-sort]");
            if (!btn) return;
            sortBy = btn.dataset.sort;
            sortBox.querySelectorAll("button").forEach((b) => b.classList.toggle("active", b === btn));
            render();
            list.scrollTop = 0;
        });

        // Eintrag antippen: Verzeichnis zu, Titel auf der Musikbox zeigen
        list.addEventListener("click", (e) => {
            const item = e.target.closest(".dir-item[data-nr]");
            if (!item) return;
            close();
            Jukebox.showNumber(Number(item.dataset.nr));
        });

        // Bedienung erkennen (fuer die 30 Sekunden)
        overlay.addEventListener("pointerdown", stillActive);
        overlay.addEventListener("input", stillActive);
        list.addEventListener("scroll", stillActive);

        // Esc schliesst (PC)
        document.addEventListener("keydown", (e) => {
            if (isOpen() && e.key === "Escape") close();
        });

        // Kommen neue Lieder dazu, waehrend das Verzeichnis offen ist
        Library.onChange(() => { if (isOpen()) render(); });
    }

    return { init, open, close, isOpen };
})();
