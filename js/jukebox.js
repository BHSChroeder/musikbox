// =====================================================================
// jukebox.js – Die Oberflaeche fuer die Gaeste
// ---------------------------------------------------------------------
//  - Titelstreifen anzeigen und seitenweise blaettern
//  - Tastenfeld: dreistellige Nummer eingeben -> Lied wird gewaehlt
//  - Playlist (wartende Titel) anzeigen und bearbeiten
//  - Player-Leiste: ⏮ ⏹ ⏯ ⏭, Fortschritt, Lautstaerke
// =====================================================================

const Jukebox = (() => {
    // ------- Elemente aus index.html holen -------
    const $ = (id) => document.getElementById(id);
    const appEl = document.querySelector(".app");
    const stripsEl = $("strips");
    const chipsEl = $("pageChips");
    const displayEl = $("display");
    const displayLabel = $("displayLabel");
    const digitEls = [...$("displayDigits").children];
    const keypadEl = $("keypad");
    const playlistList = $("playlistList");
    const playlistMeta = $("playlistMeta");
    const pbBadge = $("pbBadge");
    const pbTitle = $("pbTitle");
    const pbArtist = $("pbArtist");
    const btnPlay = $("btnPlay");
    const btnMute = $("btnMute");
    const seekEl = $("seek");
    const volumeEl = $("volume");
    const timeCur = $("timeCur");
    const timeDur = $("timeDur");
    const toastEl = $("toast");

    // ------- Zustand -------
    let firstSingle = 0;   // erste Single auf der aktuellen Seite
    let perPage = 18;      // wie viele Singles auf eine Seite passen (wird berechnet)
    let entry = "";        // bisher getippte Ziffern, z. B. "14"
    let entryTimer = 0;    // setzt eine angefangene Eingabe nach einer Weile zurueck
    let messageTimer = 0;  // blendet Meldungen in der Anzeige wieder aus
    let seeking = false;   // Gast zieht gerade am Fortschrittsregler
    let foundNr = null;    // im Titelverzeichnis angetippte Nummer (blinkt kurz)
    let foundTimer = 0;

    // =================================================================
    // Hilfsfunktionen
    // =================================================================
    function toast(text) {
        toastEl.textContent = text;
        toastEl.classList.add("show");
        clearTimeout(toastEl.timer);
        toastEl.timer = setTimeout(() => toastEl.classList.remove("show"), 2500);
    }

    // Text sicher in HTML einsetzen (falls ein Titel z. B. "<" oder "&" enthaelt)
    function escapeHtml(text) {
        return String(text ?? "").replace(/[&<>"']/g, (c) => ({
            "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
        }[c]));
    }

    // Sekunden -> "3:07"
    function formatTime(seconds) {
        if (!Number.isFinite(seconds) || seconds < 0) seconds = 0;
        const m = Math.floor(seconds / 60);
        const s = Math.floor(seconds % 60);
        return `${m}:${String(s).padStart(2, "0")}`;
    }

    // Schieberegler einfaerben: links von der Position farbig
    function setRangeFill(input) {
        const percent = ((input.value - input.min) / (input.max - input.min)) * 100;
        input.style.setProperty("--fill", `${percent}%`);
    }

    // Farbe der Single, zu der eine Nummer gehoert (als CSS-Variable)
    function bandStyle(nr) {
        return `--band: var(--c-${Library.colorOf(Library.singleOf(nr))})`;
    }

    // =================================================================
    // Titelstreifen
    // =================================================================

    // Wie viele Streifen passen auf eine Seite?
    //  - Spalten: so viele, wie nebeneinander passen (jeder Streifen mindestens
    //    --strip-min-width breit), aber hoechstens --strip-cols (quer 3, hochkant 1).
    //    Im kleinen Fenster werden es also 2 oder 1 Spalte(n).
    //  - Zeilen: ergeben sich aus der Hoehe (--strip-min-height).
    function calcPerPage() {
        const style = getComputedStyle(stripsEl);
        const minHeight = parseFloat(style.getPropertyValue("--strip-min-height")) || 92;
        const minWidth = parseFloat(style.getPropertyValue("--strip-min-width")) || 200;
        const gap = parseFloat(style.columnGap) || 10;
        const maxCols = parseInt(style.getPropertyValue("--strip-cols"), 10) || 3;
        // Beispiel: 600px Platz, Streifen mind. 200px + 10px Abstand -> 2 Spalten
        const fitCols = Math.floor((stripsEl.clientWidth + gap) / (minWidth + gap));
        const cols = Math.min(maxCols, Math.max(1, fitCols));
        const rows = Math.max(1, Math.floor((stripsEl.clientHeight + gap) / (minHeight + gap)));
        stripsEl.style.setProperty("--cols", cols);
        stripsEl.style.setProperty("--rows", rows);
        perPage = cols * rows;
        // Seitenanfang auf ein Vielfaches von perPage legen
        firstSingle = Math.floor(firstSingle / perPage) * perPage;
    }

    // Einen Titel-Abschnitt (A- oder B-Seite) erzeugen
    function titleHtml(nr) {
        const song = Library.get(nr);
        const classes = ["strip-title"];
        if (!song) classes.push("empty");
        if (nr === Player.current) classes.push("playing");
        else if (Player.queue.includes(nr)) classes.push("queued");
        if (nr === foundNr) classes.push("found");
        const text = song ? escapeHtml(song.title) : "— frei —";
        // Inneres <span class="txt">: wird gemessen und bei Bedarf verkleinert
        return `<div class="${classes.join(" ")}" data-nr="${nr}"><span class="txt">${text}</span></div>`;
    }

    // Interpret(en) der Single: bei unterschiedlichen Interpreten beide anzeigen
    function artistText(single) {
        const a = Library.get(Library.aSide(single))?.artist || "";
        const b = Library.get(Library.bSide(single))?.artist || "";
        if (a && b && a.toLowerCase() !== b.toLowerCase()) return `${a} / ${b}`;
        return a || b;
    }

    function renderStrips() {
        const last = Math.min(firstSingle + perPage, Library.SINGLES);
        let html = "";
        for (let s = firstSingle; s < last; s++) {
            const a = Library.aSide(s);
            const b = Library.bSide(s);
            const found = foundNr !== null && Library.singleOf(foundNr) === s ? " flash" : "";
            html += `
                <div class="strip color-${Library.colorOf(s)}${found}" data-single="${s}">
                    <div class="strip-nrs"><span>${a}</span><span>${b}</span></div>
                    <div class="strip-body">
                        ${titleHtml(a)}
                        <div class="strip-artist ${artistText(s) ? "" : "none"}"><span class="txt">${escapeHtml(artistText(s))}</span></div>
                        ${titleHtml(b)}
                    </div>
                </div>`;
        }
        stripsEl.innerHTML = html;
        fitTexts();
        renderChips();
    }

    // -----------------------------------------------------------------
    // Zu lange Texte auf den Streifen einpassen
    //  1. Beim Interpreten die Zierlinien weglassen (mehr Platz)
    //  2. Schrift verkleinern, hoechstens bis MIN_SCALE der normalen Groesse
    //  3. Passt es dann immer noch nicht: am Ende mit "…" kuerzen
    // -----------------------------------------------------------------
    const MIN_SCALE = 0.7;   // hoechstens auf 70 % verkleinern
    const MIN_PX = 9;        // und nie unter 9 Pixel

    function fitTexts() {
        stripsEl.querySelectorAll(".strip-title, .strip-artist").forEach((box) => {
            const txt = box.querySelector(".txt");
            if (!txt) return;

            // Zuruecksetzen (falls vorher schon angepasst)
            box.classList.remove("long");
            txt.style.fontSize = "";
            txt.style.maxWidth = "";

            const style = getComputedStyle(box);
            const isArtist = box.classList.contains("strip-artist");
            let available = box.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
            if (!isArtist) {
                // Bei Titeln steht evtl. ein Zeichen davor (▶ oder ●) – das kostet Platz
                const right = box.getBoundingClientRect().right - parseFloat(style.paddingRight);
                available = right - txt.getBoundingClientRect().left;
            }
            const linesSpace = isArtist ? 40 : 0; // Platz fuer die beiden Zierlinien

            if (txt.offsetWidth + linesSpace <= available) return; // passt

            if (isArtist) box.classList.add("long"); // Linien weg

            // Schrift im Verhaeltnis verkleinern – aber nicht kleiner als
            // MIN_SCALE und nicht unter MIN_PX (sonst unleserlich)
            const size = parseFloat(getComputedStyle(txt).fontSize);
            const smallest = Math.min(size, Math.max(size * MIN_SCALE, MIN_PX));
            const newSize = Math.max(smallest, size * available / txt.offsetWidth);
            txt.style.fontSize = `${newSize.toFixed(1)}px`;

            // Immer noch zu lang? -> Breite begrenzen, CSS kuerzt mit "…"
            if (txt.offsetWidth > available) txt.style.maxWidth = `${Math.floor(available)}px`;
        });
    }

    // Seiten-Pillen: zeigen die erste A-Nummer jeder Seite, antippen springt dorthin
    function renderChips() {
        const pages = Math.ceil(Library.SINGLES / perPage);
        const currentPage = Math.floor(firstSingle / perPage);

        let html = "";
        for (let p = 0; p < pages; p++) {
            const first = Library.aSide(p * perPage);
            html += `<button data-page="${p}" class="${p === currentPage ? "active" : ""}">${first}</button>`;
        }
        chipsEl.innerHTML = html;

        // Passen die Pillen nicht in eine Zeile (viele Seiten, schmaler Bildschirm),
        // stattdessen nur "Seite x / y · 100–114" zeigen. Pruefung: Liegt die
        // letzte Pille tiefer als die erste, ist die Zeile umgebrochen.
        const buttons = chipsEl.querySelectorAll("button");
        if (buttons.length && buttons[buttons.length - 1].offsetTop > buttons[0].offsetTop) {
            const last = Math.min(firstSingle + perPage, Library.SINGLES) - 1;
            chipsEl.innerHTML = `<span class="page-text">Seite ${currentPage + 1} / ${pages} · ` +
                `${Library.aSide(firstSingle)}–${Library.aSide(last)}</span>`;
        }
    }

    function goToPage(page) {
        const pages = Math.ceil(Library.SINGLES / perPage);
        page = (page + pages) % pages; // am Ende wieder von vorn
        firstSingle = page * perPage;
        renderStrips();
    }

    // Blaettern: +1 = vor, -1 = zurueck
    function turnPage(direction) {
        goToPage(Math.floor(firstSingle / perPage) + direction);
    }

    // Zur Seite springen, auf der eine bestimmte Single steht, und sie kurz hervorheben
    function showSingle(single) {
        firstSingle = Math.floor(single / perPage) * perPage;
        renderStrips();
        const el = stripsEl.querySelector(`[data-single="${single}"]`);
        if (el) {
            el.classList.add("flash");
            setTimeout(() => el.classList.remove("flash"), 1600);
        }
    }

    // Aus dem Titelverzeichnis: Seite mit dieser Nummer aufschlagen und den
    // Titel einige Sekunden blinken lassen. Gewaehlt wird NICHT automatisch –
    // die Nummer tippt der Gast selbst ein (wie an der alten Musikbox).
    const FOUND_MS = 6000;

    function showNumber(nr) {
        foundNr = nr;
        firstSingle = Math.floor(Library.singleOf(nr) / perPage) * perPage;
        renderStrips();
        toast(`Titel ${nr} – zum Wählen die Nummer eintippen`);

        clearTimeout(foundTimer);
        foundTimer = setTimeout(() => {
            foundNr = null;
            stripsEl.querySelectorAll(".found").forEach((el) => el.classList.remove("found"));
            stripsEl.querySelectorAll(".flash").forEach((el) => el.classList.remove("flash"));
        }, FOUND_MS);
    }

    // =================================================================
    // Anzeige und Tastenfeld
    // =================================================================

    function showEntry() {
        displayLabel.textContent = "Titelnummer wählen";
        displayEl.classList.remove("ok", "error");
        digitEls.forEach((el, i) => {
            el.textContent = entry[i] ?? "";
            el.classList.toggle("next", i === entry.length);
        });
    }

    // Meldung in der Anzeige, verschwindet nach kurzer Zeit wieder
    function showMessage(label, digits, type) {
        clearTimeout(messageTimer);
        displayLabel.textContent = label;
        displayEl.classList.remove("ok", "error");
        void displayEl.offsetWidth; // Animation neu starten
        displayEl.classList.add(type);
        digitEls.forEach((el, i) => {
            el.textContent = digits[i] ?? "";
            el.classList.remove("next");
        });
        messageTimer = setTimeout(showEntry, 2200);
    }

    const MESSAGES = {
        invalid: "Nummer gibt es nicht",   // z. B. 0xx oder 9xx
        empty: "Platz nicht belegt",
        duplicate: "Schon in der Playlist",
        full: "Playlist ist voll",
    };

    // Eine Nummer waehlen (vom Tastenfeld oder durch Antippen eines Streifens)
    function choose(nr) {
        entry = "";
        const result = Player.select(nr);
        if (result === "ok") {
            const song = Library.get(nr);
            showMessage("Gewählt", String(nr), "ok");
            toast(`${nr} · ${song.title}${song.artist ? " – " + song.artist : ""}`);
            showSingle(Library.singleOf(nr));
        } else {
            showMessage(MESSAGES[result], String(nr), "error");
        }
    }

    function pressKey(key) {
        clearTimeout(messageTimer);
        clearTimeout(entryTimer);

        // Taste "Korrektur" hat zwei Aufgaben:
        //  - Steht schon eine angefangene Nummer in der Anzeige (z. B. "12"):
        //    nur diese Eingabe loeschen, damit man sie neu eintippen kann.
        //  - Ist die Anzeige leer: die Playlist-Tasten fuer 6 s freigeben
        //    (nur wenn die Playlist-Bearbeitung in der Verwaltung erlaubt ist).
        if (key === "reset") {
            const hadEntry = entry !== "";
            entry = "";
            showEntry();
            if (!hadEntry && Settings.get("playlistEdit")) openEdit();
            return;
        }

        // Erste Ziffer muss 1 bis 6 sein (1/3/5 = A-Seite, 2/4/6 = B-Seite).
        // Die hoechste erlaubte erste Ziffer kommt aus der Groesse der Box (699 -> 6).
        if (entry === "" && !(key >= "1" && key <= String(Library.MAX_NUMBER)[0])) {
            showMessage(MESSAGES.invalid, key, "error");
            return;
        }

        entry += key;
        showEntry();

        if (entry.length === 3) {
            choose(Number(entry));
        } else {
            // Angefangene Eingabe nach 15 Sekunden verwerfen
            entryTimer = setTimeout(() => { entry = ""; showEntry(); }, 15000);
        }
    }

    // =================================================================
    // Playlist
    // =================================================================
    function renderPlaylist() {
        // Waehrend ein Eintrag gezogen wird, nicht neu zeichnen (sonst "springt" er weg)
        if (drag) { drag.renderLater = true; return; }

        // Das laufende Lied steht unten in der Player-Leiste – hier nur die wartenden Titel
        const queue = Player.queue;
        let html = "";

        queue.forEach((nr, index) => {
            const song = Library.get(nr);
            const last = index === queue.length - 1;
            html += `
                <li class="queued" data-index="${index}" style="${bandStyle(nr)}">
                    <span class="pl-grip" title="Gedrückt halten und ziehen"><svg><use href="#i-grip"/></svg></span>
                    <span class="pl-nr">${nr}</span>
                    <span class="pl-text">
                        <div class="pl-title">${escapeHtml(song?.title ?? "?")}</div>
                        <div class="pl-artist">${escapeHtml(song?.artist)}</div>
                    </span>
                    <span class="pl-time">${song?.duration ? formatTime(song.duration) : ""}</span>
                    <span class="pl-actions">
                        <button data-move="-1" ${index === 0 ? "disabled" : ""} title="Eins nach oben – lang drücken: ganz nach oben"><svg><use href="#i-up"/></svg></button>
                        <button data-move="1" ${last ? "disabled" : ""} title="Eins nach unten – lang drücken: ganz nach unten"><svg><use href="#i-down"/></svg></button>
                        <button data-remove title="Aus der Playlist entfernen"><svg><use href="#i-x"/></svg></button>
                    </span>
                </li>`;
        });

        if (!queue.length) {
            html = Player.current === null
                ? `<li class="pl-empty">Noch nichts gewählt – tippe eine Nummer ein.</li>`
                : `<li class="pl-empty">Keine weiteren Titel gewählt.</li>`;
        }
        playlistList.innerHTML = html;
        updatePlaylistMeta();
    }

    // -----------------------------------------------------------------
    // Ziehen am Griff (⋮⋮) – funktioniert mit Maus und Finger
    // -----------------------------------------------------------------
    // drag = null, solange nichts gezogen wird. Sonst:
    //   { li, from, to, startY, items: [{ li, center }], step, renderLater }
    let drag = null;

    function startDrag(e) {
        const grip = e.target.closest(".pl-grip");
        if (!grip || !Settings.get("playlistEdit")) return;
        const li = grip.closest("li[data-index]");
        e.preventDefault();

        const items = [...playlistList.querySelectorAll("li[data-index]")].map((el) => {
            const r = el.getBoundingClientRect();
            return { li: el, center: r.top + r.height / 2 };
        });
        const rect = li.getBoundingClientRect();
        drag = {
            li,
            nr: Player.queue[Number(li.dataset.index)], // welcher Titel gezogen wird
            from: Number(li.dataset.index),
            to: Number(li.dataset.index),
            startY: e.clientY,
            items,
            step: rect.height + 2, // Hoehe eines Eintrags + Abstand
            renderLater: false,
        };
        li.classList.add("dragging");
        li.setPointerCapture(e.pointerId);
        li.addEventListener("pointermove", moveDrag);
        li.addEventListener("pointerup", endDrag);
        li.addEventListener("pointercancel", endDrag);
    }

    function moveDrag(e) {
        const dy = e.clientY - drag.startY;
        drag.li.style.transform = `translateY(${dy}px)`;

        // Neue Position: Wie viele andere Eintraege liegen ueber der Mitte des gezogenen?
        const center = drag.items[drag.from].center + dy;
        let to = 0;
        drag.items.forEach((item, i) => {
            if (i !== drag.from && item.center < center) to++;
        });
        drag.to = to;

        // Die anderen Eintraege ruecken zur Seite und machen Platz
        drag.items.forEach((item, i) => {
            if (i === drag.from) return;
            let shift = 0;
            if (drag.from < i && i <= to) shift = -drag.step;
            if (to <= i && i < drag.from) shift = drag.step;
            item.li.style.transform = shift ? `translateY(${shift}px)` : "";
        });
    }

    function endDrag() {
        const { nr, from, to } = drag;
        drag.li.removeEventListener("pointermove", moveDrag);
        drag.li.removeEventListener("pointerup", endDrag);
        drag.li.removeEventListener("pointercancel", endDrag);
        drag = null;

        // Ist waehrend des Ziehens ein Lied zu Ende gegangen, hat sich die Liste
        // verschoben. Darum die aktuelle Position des Titels neu suchen.
        const queue = Player.queue;
        const realFrom = queue[from] === nr ? from : queue.indexOf(nr);
        if (realFrom >= 0 && to !== from) Player.move(realFrom, to - (from - realFrom)); // zeichnet neu
        else renderPlaylist();                                                           // zurueck an den alten Platz
    }

    // -----------------------------------------------------------------
    // Bearbeiten-Modus: Griff und Tasten ▲ ▼ ✕ sind normalerweise
    // ausgeblendet (mehr Platz fuer den Titel). Die Taste "Korrektur"
    // blendet sie ein. Nach 10 Sekunden ohne Bedienung verschwinden
    // sie wieder – jede Beruehrung in der Playlist startet die Zeit neu.
    // -----------------------------------------------------------------
    const EDIT_MS = 6000;   // 6 Sekunden Leerlauf
    let editTimer = null;

    function openEdit() {
        appEl.classList.add("pl-edit");    // CSS blendet Griff und Tasten ein
        clearTimeout(editTimer);
        editTimer = setTimeout(closeEdit, EDIT_MS);
    }

    function closeEdit() {
        // Wird gerade gezogen oder eine Taste gehalten? Dann noch nicht schliessen.
        if (drag || holdTimer) { openEdit(); return; }
        clearTimeout(editTimer);
        editTimer = null;
        appEl.classList.remove("pl-edit");
    }

    // Bedienung in der Playlist: Zeit neu starten (nur wenn der Modus offen ist)
    function touchEdit() {
        if (editTimer) openEdit();
    }

    // -----------------------------------------------------------------
    // Pfeiltasten ▲ ▼: kurz tippen = eine Stelle, lang druecken = ganz
    // nach oben bzw. ganz nach unten
    // -----------------------------------------------------------------
    const LONG_PRESS_MS = 1000;  // so lange muss man druecken (muss zur CSS-Animation passen)
    let holdTimer = null;       // laeuft, solange eine Pfeiltaste gedrueckt ist
    let holdButton = null;      // die gedrueckte Taste (fuer die Farbanzeige)
    let longPressDone = false;  // true = der folgende "click" wird ignoriert

    function startHold(e) {
        const btn = e.target.closest("button[data-move]");
        const li = e.target.closest("li[data-index]");
        longPressDone = false;
        if (!btn || !li || btn.disabled) return;

        // Wir merken uns die Nummer des Liedes, nicht seine Position:
        // Endet waehrenddessen ein Lied, rutscht die Liste eins nach oben.
        const nr = Player.queue[Number(li.dataset.index)];
        const up = btn.dataset.move === "-1";

        holdButton = btn;
        btn.classList.add("holding"); // Taste fuellt sich langsam mit Farbe

        holdTimer = setTimeout(() => {
            holdTimer = null;
            longPressDone = true;     // den "click" beim Loslassen nicht mehr auswerten
            stopHold();
            const index = Player.queue.indexOf(nr);
            if (index >= 0) Player.move(index, up ? 0 : Player.queue.length - 1);
            if (navigator.vibrate) navigator.vibrate(30); // kurzes Brummen auf dem Tablet
        }, LONG_PRESS_MS);
    }

    // Losgelassen, Finger weggerutscht oder abgebrochen: Zeitmesser stoppen
    function stopHold() {
        clearTimeout(holdTimer);
        holdTimer = null;
        if (holdButton) holdButton.classList.remove("holding");
        holdButton = null;
    }

    // "3 Titel · noch 11:24"
    function updatePlaylistMeta() {
        const count = Player.queue.length;
        const rest = Player.remainingSeconds();
        playlistMeta.textContent = count || rest
            ? `${count} Titel · noch ${formatTime(rest)}`
            : "";
    }

    // =================================================================
    // Player-Leiste
    // =================================================================
    function renderPlayerBar() {
        const nr = Player.current;
        const song = nr !== null ? Library.get(nr) : null;

        if (!song) {
            pbBadge.textContent = "—";
            pbBadge.classList.add("idle");
            pbTitle.textContent = "Bitte Titel wählen";
            pbArtist.textContent = "Nummer am Tastenfeld eingeben";
        } else {
            pbBadge.textContent = nr;
            pbBadge.classList.remove("idle");
            pbTitle.textContent = song.title;
            if (Player.needsTap) pbArtist.textContent = "Zum Starten bitte einmal antippen";
            else if (Player.isStopped) pbArtist.textContent = `${song.artist} · gestoppt`;
            else if (!Player.isPlaying) pbArtist.textContent = `${song.artist} · Pause`;
            else pbArtist.textContent = song.artist;
        }

        // ▶ oder ⏸ anzeigen
        btnPlay.querySelector("use").setAttribute("href", Player.isPlaying ? "#i-pause" : "#i-play");
        // Wie bei alten Geraeten: Die Play-Taste bleibt eingerastet, solange Musik laeuft,
        // die Ton-aus-Taste, solange der Ton aus ist
        btnPlay.classList.toggle("down", Player.isPlaying);
        btnMute.classList.toggle("down", Player.muted);
        btnMute.querySelector("use").setAttribute("href", Player.muted ? "#i-mute" : "#i-volume");

        volumeEl.value = Player.muted ? 0 : Settings.get("volume");
        setRangeFill(volumeEl);
        // Zahl neben dem Regler, z. B. "64 %" (bei Ton aus: "aus")
        $("volumeVal").textContent = Player.muted ? "aus" : `${Settings.get("volume")} %`;
        // Auch als Hinweis beim Darueberfahren (im kleinen Fenster ist die Zahl ausgeblendet)
        volumeEl.title = `Lautstärke ${$("volumeVal").textContent} – feiner mit dem Mausrad`;
        updateProgress();
    }

    function updateProgress() {
        const { currentTime, duration } = Player.audio;
        const hasSong = Player.current !== null && Number.isFinite(duration) && duration > 0;
        timeCur.textContent = formatTime(hasSong ? currentTime : 0);
        timeDur.textContent = formatTime(hasSong ? duration : 0);
        if (!seeking) {
            seekEl.value = hasSong ? Math.round((currentTime / duration) * 1000) : 0;
            setRangeFill(seekEl);
        }
    }

    // =================================================================
    // Alles neu zeichnen
    // =================================================================
    function renderAll() {
        appEl.classList.toggle("locked", !Settings.get("guestControls"));   // Player-Tasten aus
        appEl.classList.toggle("pl-locked", !Settings.get("playlistEdit")); // Playlist nicht bearbeitbar
        if (!Settings.get("playlistEdit")) closeEdit();
        // Eigener Text oben links (in der Verwaltung unter "Einstellungen" aenderbar).
        // textContent statt innerHTML: Sonderzeichen wie < > werden als Text gezeigt.
        $("headline").textContent = Settings.get("headline");
        // Lupe fuer das Titelverzeichnis nur zeigen, wenn eingeschaltet
        $("btnSearch").hidden = !Settings.get("directory");
        if (!Settings.get("directory") && Directory.isOpen()) Directory.close();
        // Balkenanzeige in der Player-Leiste ein/aus (Einstellung "visualizer")
        appEl.classList.toggle("no-viz", !Settings.get("visualizer"));
        Visualizer.update();   // nach dem Wiedereinschalten gleich weiterzeichnen
        renderStrips();
        renderPlaylist();
        renderPlayerBar();
    }

    // -----------------------------------------------------------------
    // Der Player hat sich geaendert (neues Lied, Play/Pause, Playlist …).
    // Beim Liedstart meldet er sich mehrmals kurz hintereinander. Frueher
    // wurde dabei jedes Mal ALLES neu gezeichnet und jeder Titel neu
    // vermessen – auf alten Tablets stockte dadurch der Liedanfang. Jetzt:
    //  - Player-Leiste und Playlist sofort (wenig Arbeit),
    //  - Titelstreifen nur, wenn sich Lied oder Playlist wirklich geaendert
    //    haben, und erst STRIPS_DELAY_MS spaeter, wenn die Musik schon laeuft.
    //    Mehrere Meldungen hintereinander ergeben so nur EIN Neuzeichnen.
    // -----------------------------------------------------------------
    const STRIPS_DELAY_MS = 700;
    let stripsKey = "";     // was die Streifen zuletzt markiert haben: "laufend|wartend,…"
    let stripsTimer = 0;

    function onPlayerChange() {
        renderPlaylist();
        renderPlayerBar();
        const key = `${Player.current}|${Player.queue.join(",")}`;
        if (key === stripsKey) return;  // z. B. nur Play/Pause: Streifen bleiben, wie sie sind
        stripsKey = key;
        clearTimeout(stripsTimer);
        stripsTimer = setTimeout(renderStrips, STRIPS_DELAY_MS);
    }

    // Uhr oben rechts
    function updateClock() {
        const now = new Date();
        $("clock").textContent = now.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
    }

    // =================================================================
    // Bedienung verdrahten
    // =================================================================
    function init() {
        // ------- Tastenfeld -------
        keypadEl.addEventListener("click", (e) => {
            const btn = e.target.closest("button[data-key]");
            if (btn) pressKey(btn.dataset.key);
        });

        // Taste sinkt SOFORT beim Beruehren ein (Klasse "pressed", siehe CSS).
        // Chrome auf Android zeigt den Zustand :active absichtlich verzoegert
        // (wartet ab, ob gescrollt wird) – auf alten Tablets wirkte das traege.
        // Mindestens PRESS_MIN_MS sichtbar, damit auch ein kurzer Tipp zu sehen ist.
        const PRESS_MIN_MS = 120;
        keypadEl.addEventListener("pointerdown", (e) => {
            const btn = e.target.closest("button[data-key]");
            if (!btn) return;
            btn.classList.add("pressed");
            btn.pressedAt = Date.now();
        });
        const releaseKeys = () => {
            keypadEl.querySelectorAll("button.pressed").forEach((btn) => {
                const wait = Math.max(0, PRESS_MIN_MS - (Date.now() - btn.pressedAt));
                setTimeout(() => btn.classList.remove("pressed"), wait);
            });
        };
        ["pointerup", "pointercancel", "pointerleave"].forEach((name) => keypadEl.addEventListener(name, releaseKeys));

        // ------- Blaettern -------
        $("btnPrev").addEventListener("click", () => turnPage(-1));
        $("btnNext").addEventListener("click", () => turnPage(+1));
        chipsEl.addEventListener("click", (e) => {
            const btn = e.target.closest("button[data-page]");
            if (btn) goToPage(Number(btn.dataset.page));
        });

        // Wischen ueber die Streifen (Tablet)
        let startX = null;
        let swiped = false; // nach dem Wischen keinen Titel "antippen"
        stripsEl.addEventListener("pointerdown", (e) => { startX = e.clientX; swiped = false; });
        stripsEl.addEventListener("pointerup", (e) => {
            if (startX === null) return;
            const dx = e.clientX - startX;
            startX = null;
            if (Math.abs(dx) > 60) { swiped = true; turnPage(dx < 0 ? +1 : -1); }
        });

        // Titel antippen (nur wenn in den Einstellungen erlaubt)
        stripsEl.addEventListener("click", (e) => {
            if (swiped || !Settings.get("tapToSelect")) return;
            const title = e.target.closest(".strip-title[data-nr]");
            if (title && !title.classList.contains("empty")) choose(Number(title.dataset.nr));
        });

        // ------- Playlist bearbeiten: Tasten ▲ ▼ ✕ -------
        // Jede Beruehrung in der Playlist verlaengert den Bearbeiten-Modus
        playlistList.addEventListener("pointerdown", touchEdit);
        playlistList.addEventListener("pointerup", touchEdit);
        playlistList.addEventListener("scroll", touchEdit);

        // Lang druecken auf ▲ ▼ (siehe startHold)
        playlistList.addEventListener("pointerdown", startHold);
        playlistList.addEventListener("pointerup", stopHold);
        playlistList.addEventListener("pointerleave", stopHold);
        playlistList.addEventListener("pointercancel", stopHold);
        // Kein Kontextmenue, wenn man auf dem Tablet lange auf eine Taste drueckt
        playlistList.addEventListener("contextmenu", (e) => {
            if (e.target.closest(".pl-actions")) e.preventDefault();
        });

        // Kurz tippen
        playlistList.addEventListener("click", (e) => {
            if (longPressDone) { longPressDone = false; return; } // war ein langer Druck
            const btn = e.target.closest("button");
            const li = e.target.closest("li[data-index]");
            if (!btn || !li || !Settings.get("playlistEdit")) return;
            const index = Number(li.dataset.index);
            if (btn.dataset.move) Player.move(index, index + Number(btn.dataset.move));
            else if (btn.hasAttribute("data-remove")) Player.removeAt(index);
        });

        // ------- Playlist bearbeiten: am Griff ziehen -------
        playlistList.addEventListener("pointerdown", startDrag);

        // ------- Player-Tasten -------
        btnPlay.addEventListener("click", () => {
            if (Player.current === null && !Player.queue.length) toast("Erst eine Nummer wählen");
            Player.togglePlay();
        });
        $("btnStop").addEventListener("click", () => Player.stop());
        $("btnNextSong").addEventListener("click", () => Player.next());
        $("btnPrevSong").addEventListener("click", () => Player.previous());
        btnMute.addEventListener("click", () => Player.toggleMute());

        volumeEl.addEventListener("input", () => {
            Player.setVolume(Number(volumeEl.value));
        });
        // Tasten "- 5 %" / "+ 5 %" unter der Schiene (data-step = -5 oder 5).
        // War der Ton aus, schaltet ein Tastendruck ihn wieder ein (setVolume).
        $("volumeSteps").addEventListener("click", (e) => {
            const btn = e.target.closest("button[data-step]");
            if (btn) Player.setVolume(Settings.get("volume") + Number(btn.dataset.step));
        });

        // Feineinstellung mit dem Mausrad: pro Raste 2 % (am PC).
        // passive: false, damit preventDefault() das Scrollen der Seite verhindert.
        const WHEEL_STEP = 2;
        volumeEl.addEventListener("wheel", (e) => {
            e.preventDefault();
            const base = Player.muted ? 0 : Settings.get("volume");
            Player.setVolume(base + (e.deltaY < 0 ? WHEEL_STEP : -WHEEL_STEP));
        }, { passive: false });

        // Spulen: waehrend des Ziehens nur die Zeit anzeigen, beim Loslassen springen
        seekEl.addEventListener("input", () => {
            seeking = true;
            setRangeFill(seekEl);
            timeCur.textContent = formatTime((seekEl.value / 1000) * (Player.audio.duration || 0));
        });
        seekEl.addEventListener("change", () => {
            Player.seek(seekEl.value / 1000);
            seeking = false;
        });

        Player.audio.addEventListener("timeupdate", () => {
            updateProgress();
            updatePlaylistMeta();
        });

        // ------- PC-Tastatur -------
        // Ziffern, Ruecktaste/Esc = Korrektur, Pfeile = blaettern, Leertaste = Play/Pause
        document.addEventListener("keydown", (e) => {
            if (!$("admin").hidden) return; // Verwaltung offen
            if (document.querySelector("dialog[open]")) return;
            if (e.target.tagName === "INPUT") return; // z. B. Tippen im Suchfeld
            // Titelverzeichnis offen: nur Ziffern gehen ans Zahlenfeld (Esc schliesst das Verzeichnis)
            if (Directory.isOpen() && !/^[0-9]$/.test(e.key)) return;
            if (/^[0-9]$/.test(e.key)) pressKey(e.key);
            else if (e.key === "Backspace" || e.key === "Escape") pressKey("reset");
            else if (e.key === "ArrowRight" || e.key === "PageDown") turnPage(+1);
            else if (e.key === "ArrowLeft" || e.key === "PageUp") turnPage(-1);
            else if (e.key === " " && Settings.get("guestControls")) { e.preventDefault(); Player.togglePlay(); }
        });

        // Bei Groessenaenderung (z. B. Tablet drehen) Seitengroesse neu berechnen
        new ResizeObserver(() => {
            const before = perPage;
            calcPerPage();
            if (before !== perPage) renderStrips();
            else fitTexts(); // Streifen sind breiter/schmaler geworden
        }).observe(stripsEl);

        Library.onChange(renderAll);
        Player.onChange(onPlayerChange);   // schlanker als renderAll, siehe oben

        updateClock();
        setInterval(updateClock, 10000);

        calcPerPage();
        showEntry();
        renderAll();
    }

    return { init, toast, renderAll, showNumber };
})();
