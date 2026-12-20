// =====================================================================
// admin.js – Verwaltung (optional hinter einer PIN)
// ---------------------------------------------------------------------
//  Tab "Titel":         MP3s importieren, Titel/Interpret aendern,
//                       Dateien tauschen oder loeschen, Streifenfarbe
//  Tab "Wiedergabe":    Pause, Ueberspringen, Warteschlange leeren, Lautstaerke
//  Tab "Einstellungen": Schalter, PIN, Speicherplatz
// =====================================================================

const Admin = (() => {
    const $ = (id) => document.getElementById(id);
    const adminEl = $("admin");
    const singleList = $("singleList");
    const statsEl = $("adminStats");
    const pinDialog = $("pinDialog");
    const pinInput = $("pinInput");
    const pinError = $("pinError");

    let skipRender = false; // beim Tippen in ein Feld die Liste nicht neu aufbauen

    // =================================================================
    // Oeffnen / Schliessen mit PIN
    // =================================================================
    function askPin() {
        const pin = Settings.get("pin");
        if (!pin) { open(); return; } // keine PIN gesetzt
        pinInput.value = "";
        pinError.textContent = "";
        pinDialog.showModal();
        pinInput.focus();
    }

    $("pinForm").addEventListener("submit", (e) => {
        if (pinInput.value === Settings.get("pin")) {
            pinDialog.close();
            open();
        } else {
            e.preventDefault(); // Dialog offen lassen
            pinError.textContent = "Falsche PIN";
            pinInput.value = "";
        }
    });
    $("pinCancel").addEventListener("click", () => pinDialog.close());

    function open() {
        adminEl.hidden = false;
        renderSingles();
        loadSettingsIntoForm();
        showStorageInfo();
        showFolderInfo();
    }

    function close() {
        adminEl.hidden = true;
        Player.scheduleAutoplay(); // geaenderte Einstellung sofort beruecksichtigen
    }

    // Tabs umschalten
    adminEl.querySelector(".admin-tabs").addEventListener("click", (e) => {
        const btn = e.target.closest("button[data-tab]");
        if (!btn) return;
        adminEl.querySelectorAll(".admin-tabs button").forEach((b) => b.classList.toggle("active", b === btn));
        adminEl.querySelectorAll(".admin-tab").forEach((tab) => { tab.hidden = tab.dataset.tab !== btn.dataset.tab; });
    });

    // =================================================================
    // Tab "Titel"
    // =================================================================
    function escapeAttr(text) {
        return String(text ?? "").replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
    }

    function songRowHtml(nr) {
        const song = Library.get(nr);
        const side = Library.isASide(nr) ? "A" : "B";
        return `
            <div class="song-row ${song ? "" : "is-empty"}">
                <span class="nr" title="${side}-Seite">${nr}</span>
                <input type="text" placeholder="Titel" value="${escapeAttr(song?.title)}"
                       data-nr="${nr}" data-field="title" ${song ? "" : "disabled"} />
                <input type="text" placeholder="Interpret" value="${escapeAttr(song?.artist)}"
                       data-nr="${nr}" data-field="artist" ${song ? "" : "disabled"} />
                <span class="actions">
                    <label class="file-btn" title="MP3-Datei für ${nr} auswählen">
                        ${song ? "Tauschen" : "Datei…"}
                        <input type="file" accept="audio/*,.mp3" data-file-for="${nr}" />
                    </label>
                    ${song ? `<button data-delete="${nr}" title="Lied ${nr} entfernen">✕</button>` : ""}
                </span>
                ${song ? `<span class="file">${escapeAttr(song.fileName)}</span>` : ""}
            </div>`;
    }

    function colorSelectHtml(single) {
        const current = Settings.get("colors")[single] || "";
        const options = [`<option value="">Automatisch</option>`]
            .concat(Library.COLORS.map((c) =>
                `<option value="${c}" ${c === current ? "selected" : ""}>${Library.COLOR_NAMES[c]}</option>`));
        return `<select data-color-for="${single}" title="Farbe des Titelstreifens">${options.join("")}</select>`;
    }

    function renderSingles() {
        if (adminEl.hidden || skipRender) return;
        let html = "";
        for (let s = 0; s < Library.SINGLES; s++) {
            html += `
                <div class="single color-${Library.colorOf(s)}">
                    <div class="single-head">
                        <span>Single ${s + 1}</span>
                        ${colorSelectHtml(s)}
                    </div>
                    ${songRowHtml(Library.aSide(s))}
                    ${songRowHtml(Library.bSide(s))}
                </div>`;
        }
        singleList.innerHTML = html;
        statsEl.textContent = `${Library.count()} von ${Library.SLOTS} Plätzen belegt`;
    }

    // Titel/Interpret geaendert (wird beim Verlassen des Feldes ausgeloest)
    singleList.addEventListener("change", async (e) => {
        const el = e.target;

        if (el.dataset.field) {
            skipRender = true;
            await Library.update(Number(el.dataset.nr), { [el.dataset.field]: el.value.trim() });
            skipRender = false;
            return;
        }

        if (el.dataset.colorFor !== undefined) {
            Library.setColor(Number(el.dataset.colorFor), el.value);
            return;
        }

        if (el.dataset.fileFor && el.files.length) {
            const nr = Number(el.dataset.fileFor);
            await Library.importFiles(el.files, nr);
            Jukebox.toast(`Platz ${nr} belegt`);
        }
    });

    singleList.addEventListener("click", async (e) => {
        const btn = e.target.closest("button[data-delete]");
        if (!btn) return;
        const nr = Number(btn.dataset.delete);
        const song = Library.get(nr);
        const note = song.source === "folder"
            ? "\n\nHinweis: Liegt die Datei noch im Musikordner, kommt sie beim nächsten Einlesen wieder." : "";
        if (confirm(`Lied ${nr} „${song.title}“ aus der Musikbox entfernen?${note}`)) {
            await Library.remove(nr);
        }
    });

    // Viele Dateien auf einmal importieren
    $("importInput").addEventListener("change", async (e) => {
        const input = e.target;
        if (!input.files.length) return;
        skipRender = true;
        const result = await Library.importFiles(input.files, null, (i, total) => {
            statsEl.textContent = `Importiere ${i} von ${total} …`;
        });
        skipRender = false;
        renderSingles();
        input.value = "";
        // Gleiche Zusammenfassung wie beim Musikordner, z. B.
        // "12 neu, 1 gegen Remaster getauscht, 3 doppelt (nicht benutzt)"
        Jukebox.toast(`Hinzugefügt: ${Folder.describe(result)}`);
        showStorageInfo();
    });

    // =================================================================
    // Musikordner
    // =================================================================
    const folderInfo = $("folderInfo");
    const btnConnect = $("btnFolderConnect");
    const btnSync = $("btnFolderSync");

    // Je nach Browser den passenden Weg anbieten
    // Android: Einen ganzen Ordner einlesen (<input webkitdirectory>) klappt dort
    // nicht – der Knopf "Ordner einlesen" wird deshalb ausgeblendet. Lieder kommen
    // ueber "Einzelne Dateien hinzufuegen" in die Box (dort im Ordner ⋮ -> "Alle auswaehlen").
    const isAndroid = /Android/i.test(navigator.userAgent);
    const folderPickHidden = Folder.canConnect || isAndroid;

    btnConnect.hidden = !Folder.canConnect;
    $("lblFolderPick").hidden = folderPickHidden;

    function showFolderInfo() {
        const name = Settings.get("folderName");
        const last = Settings.get("lastSync");
        const lastText = last ? new Date(last).toLocaleString("de-DE", { dateStyle: "short", timeStyle: "short" }) : "noch nie";
        const count = Library.folderCount();

        if (Folder.state === "syncing") {
            folderInfo.textContent = `Wird eingelesen … ${Folder.progress}`;
        } else if (!Folder.canConnect && folderPickHidden) {
            // Android: weder "Ordner verbinden" noch "Ordner einlesen" moeglich
            folderInfo.textContent = "Auf Android lässt sich kein ganzer Ordner einlesen. " +
                "Lieder unten über „Einzelne Dateien hinzufügen …“ wählen – im jeweiligen Ordner " +
                "über ⋮ → „Alle auswählen“.";
        } else if (Folder.canConnect && !Folder.connected) {
            folderInfo.textContent = "Kein Ordner verbunden.";
        } else if (Folder.state === "needsPermission") {
            folderInfo.textContent = `Ordner „${name}“ · ${count} Titel daraus · zuletzt eingelesen: ${lastText}. ` +
                "Neue MP3s im Ordner? Auf „Jetzt neu einlesen“ tippen und den Zugriff zulassen.";
        } else if (!name) {
            folderInfo.textContent = "Noch kein Ordner eingelesen.";
        } else {
            folderInfo.textContent = `Ordner „${name}“ · ${count} Titel daraus · zuletzt eingelesen: ${lastText}` +
                (Folder.canConnect ? "" : " · Nach dem Austausch von MP3s den Ordner hier erneut einlesen.");
        }
        // Nummernliste fuer das Vorhoer-Programm (vorhoeren.html) veraltet?
        if (Folder.connected && Folder.state !== "syncing" && Folder.numbersStale()) {
            folderInfo.textContent += " · Die Nummernliste fürs Vorhören ist nicht aktuell – " +
                "„Jetzt neu einlesen“ speichert sie neu (dabei „Dateien bearbeiten“ zulassen).";
        }
        btnConnect.textContent = Folder.connected ? "Anderen Ordner verbinden …" : "Ordner verbinden …";
        btnSync.hidden = !Folder.connected;
        btnSync.disabled = btnConnect.disabled = Folder.state === "syncing";
    }

    async function afterSync(result) {
        if (!result) return;
        let text = `Musikordner eingelesen: ${Folder.describe(result)}`;
        if (result.skipped) text += ` – mehr als ${Library.SLOTS} Lieder im Ordner`;
        Jukebox.toast(text);
        renderSingles();
        showStorageInfo();
    }

    btnConnect.addEventListener("click", async () => {
        try {
            afterSync(await Folder.connect());
        } catch (err) {
            if (err.name !== "AbortError") Jukebox.toast("Ordner konnte nicht verbunden werden");
        }
    });

    btnSync.addEventListener("click", async () => afterSync(await Folder.syncNow(true)));

    $("folderInput").addEventListener("change", async (e) => {
        if (!e.target.files.length) return;
        afterSync(await Folder.syncFromFileList(e.target.files));
        e.target.value = "";
    });

    $("btnShuffle").addEventListener("click", async () => {
        if (!Library.folderCount()) { Jukebox.toast("Noch keine Lieder aus dem Musikordner"); return; }
        if (!confirm("Alle Lieder aus dem Musikordner neu zufällig verteilen? Die bisherigen Nummern gelten dann nicht mehr.")) return;
        Player.clearQueue();
        await Library.reshuffleFolder();
        Jukebox.toast("Neu gemischt");
    });

    Folder.onChange(() => { if (!adminEl.hidden) showFolderInfo(); });
    Library.onChange(() => { if (!adminEl.hidden) showFolderInfo(); });

    // =================================================================
    // Tab "Wiedergabe"
    // =================================================================
    $("ctlPause").addEventListener("click", () => Player.togglePlay());
    $("ctlSkip").addEventListener("click", () => Player.next());
    $("ctlClear").addEventListener("click", () => {
        if (confirm("Alle gewählten Titel aus der Playlist entfernen?")) Player.clearQueue();
    });

    const volume = $("ctlVolume");
    const volumeLabel = $("ctlVolumeLabel");
    function showVolume() {
        volumeLabel.textContent = `${volume.value} %`;
        volume.style.setProperty("--fill", `${volume.value}%`); // Regler einfaerben
    }
    volume.addEventListener("input", () => {
        Player.setVolume(Number(volume.value));
        showVolume();
    });

    // =================================================================
    // Tab "Einstellungen"
    // =================================================================
    // Verknuepfung: Formularfeld <-> Einstellung
    const fields = [
        { id: "setGuest", key: "guestControls", type: "check" },
        { id: "setPlaylistEdit", key: "playlistEdit", type: "check" },
        { id: "setDirectory", key: "directory", type: "check" },
        { id: "setVisualizer", key: "visualizer", type: "check" },
        { id: "setTap", key: "tapToSelect", type: "check" },
        { id: "setDuplicates", key: "allowDuplicates", type: "check" },
        { id: "setMaxQueue", key: "maxQueue", type: "number", min: 1, max: 200 },
        { id: "setAutoplay", key: "autoplay", type: "check" },
        { id: "setAutoplayMin", key: "autoplayMinutes", type: "number", min: 1, max: 120 },
        { id: "setPin", key: "pin", type: "text" },
        { id: "setHeadline", key: "headline", type: "text" },
    ];

    function loadSettingsIntoForm() {
        fields.forEach((f) => {
            const el = $(f.id);
            if (f.type === "check") el.checked = Settings.get(f.key);
            else el.value = Settings.get(f.key);
        });
        volume.value = Settings.get("volume");
        showVolume();
    }

    fields.forEach((f) => {
        $(f.id).addEventListener("change", (e) => {
            const el = e.target;
            let value;
            if (f.type === "check") value = el.checked;
            else if (f.type === "number") {
                value = Math.min(f.max, Math.max(f.min, Math.round(Number(el.value) || f.min)));
                el.value = value;
            } else value = el.value.trim();
            Settings.set(f.key, value);
            Jukebox.renderAll();
        });
    });

    // Den Text oben schon beim Tippen mitaendern (nicht erst beim Verlassen des Feldes)
    $("setHeadline").addEventListener("input", (e) => {
        $("headline").textContent = e.target.value.trim();
    });

    async function showStorageInfo() {
        const info = $("storageInfo");
        if (!navigator.storage?.estimate) { info.textContent = "Keine Angaben verfügbar."; return; }
        const { usage, quota } = await navigator.storage.estimate();
        const persisted = navigator.storage.persisted ? await navigator.storage.persisted() : false;
        const mb = (bytes) => (bytes / 1024 / 1024).toFixed(0);
        info.textContent = `Belegt: ${mb(usage)} MB von ca. ${mb(quota)} MB. ` +
            (persisted ? "Speicher ist dauerhaft geschützt." : "Achtung: Der Browser darf den Speicher bei Platzmangel leeren.");
    }

    $("btnDeleteAll").addEventListener("click", async () => {
        if (!confirm("Wirklich ALLE Titel aus der Musikbox löschen?")) return;
        if (!confirm("Ganz sicher? Die MP3s müssen danach neu importiert werden.")) return;
        Player.clearQueue();
        Player.next();
        await Library.clear();
        renderSingles();
        showStorageInfo();
        Jukebox.toast("Alle Titel gelöscht");
    });

    // =================================================================
    function init() {
        $("btnAdmin").addEventListener("click", askPin);
        $("adminClose").addEventListener("click", close);
        Library.onChange(renderSingles);
    }

    return { init };
})();
