// =====================================================================
// player.js – Wiedergabe und Playlist (Warteschlange)
// ---------------------------------------------------------------------
// Ablauf wie bei einer echten Musikbox:
//   1. Gast waehlt eine Nummer  -> Player.select(nr)
//   2. Laeuft gerade nichts, startet das Lied sofort,
//      sonst wird es hinten an die Playlist angehaengt.
//   3. Ist ein Lied zu Ende, kommt automatisch das naechste.
//
// Dazu die Tasten eines MP3-Players:
//   ⏮ zurueck  ⏯ Play/Pause  ⏹ Stopp  ⏭ weiter  · Spulen · Lautstaerke
//
// Die Playlist wird im localStorage gesichert, damit nach einem
// Neuladen der Seite nichts verloren geht.
// =====================================================================

const Player = (() => {
    const QUEUE_KEY = "musikbox.queue";
    const audio = document.getElementById("audio");

    let queue = [];          // Nummern, die noch warten, z. B. [144, 207]
    let current = null;      // Nummer, die gerade laeuft (oder null)
    let history = [];        // zuletzt gespielte Nummern (fuer ⏮)
    let stopped = false;     // ⏹ gedrueckt: Lied steht am Anfang und wartet auf ▶
    let objectUrl = null;    // temporaere Adresse der aktuellen Datei
    let idleTimer = 0;       // Zeitgeber fuer "Zufallstitel bei Stille"
    let needsTap = false;    // Browser hat das Abspielen blockiert -> auf Antippen warten
    let muted = false;
    const listeners = [];

    // ------- Aenderungen melden (fuer die Anzeige) -------
    function onChange(fn) { listeners.push(fn); }
    function notify() {
        saveQueue();
        listeners.forEach((fn) => fn());
    }

    function saveQueue() {
        try {
            const list = current ? [current, ...queue] : queue;
            localStorage.setItem(QUEUE_KEY, JSON.stringify(list));
        } catch (_) { /* egal – dann eben ohne Sicherung */ }
    }

    // =================================================================
    // Titel waehlen (Musikbox)
    // =================================================================
    // Rueckgabe: "ok" oder ein Fehlercode fuer die Anzeige
    function select(nr) {
        if (!Library.isValidNumber(nr)) return "invalid";
        if (!Library.get(nr)) return "empty";
        const alreadyQueued = nr === current || queue.includes(nr);
        if (alreadyQueued && !Settings.get("allowDuplicates")) return "duplicate";
        if (queue.length >= Settings.get("maxQueue")) return "full";

        queue.push(nr);
        if (current === null) playNext();
        else notify();
        return "ok";
    }

    // =================================================================
    // Abspielen
    // =================================================================

    // Ein bestimmtes Lied laden und starten.
    // remember = true: das bisherige Lied kommt in den Verlauf (fuer ⏮)
    async function start(nr, remember = true) {
        clearTimeout(idleTimer);
        if (remember && current !== null) {
            history.push(current);
            if (history.length > 50) history.shift();
        }
        unload();
        current = nr;
        stopped = false;

        if (current === null) {
            scheduleAutoplay();
            notify();
            return;
        }

        const song = Library.get(current);
        objectUrl = URL.createObjectURL(song.blob);
        audio.src = objectUrl;
        applyVolume();
        notify();
        await tryPlay();
    }

    // Naechstes Lied aus der Playlist (nicht mehr vorhandene ueberspringen)
    function playNext() {
        let next = null;
        while (queue.length && next === null) {
            const nr = queue.shift();
            if (Library.get(nr)) next = nr;
        }
        return start(next);
    }

    // Browser erlauben Ton erst nach einer Beruehrung/einem Klick.
    // Klappt play() nicht, warten wir auf das naechste Antippen.
    async function tryPlay() {
        try {
            await audio.play();
            needsTap = false;
        } catch (err) {
            if (err.name === "NotAllowedError") needsTap = true;
            else if (err.name !== "AbortError") { console.warn("Abspielen fehlgeschlagen:", err); playNext(); }
        }
        notify();
    }

    function unload() {
        audio.pause();
        audio.removeAttribute("src");
        audio.load();
        if (objectUrl) URL.revokeObjectURL(objectUrl);
        objectUrl = null;
    }

    // =================================================================
    // Tasten des MP3-Players
    // =================================================================

    // ▶ / ⏸
    function togglePlay() {
        if (current === null) { playNext(); return; }   // nichts geladen -> Playlist starten
        if (audio.paused) { stopped = false; tryPlay(); }
        else audio.pause();
    }

    // ⏹ Lied anhalten und an den Anfang setzen
    function stop() {
        if (current === null) return;
        audio.pause();
        audio.currentTime = 0;
        stopped = true;
        notify();
    }

    // ⏭ naechstes Lied
    function next() { playNext(); }

    // ⏮ Laeuft das Lied schon laenger als 3 s: von vorn.
    //   Sonst das vorige Lied noch einmal (das aktuelle rueckt in der Playlist nach vorn).
    function previous() {
        if (current !== null && audio.currentTime > 3) {
            audio.currentTime = 0;
            return;
        }
        const prev = history.pop();
        if (prev === undefined || !Library.get(prev)) {
            if (current !== null) audio.currentTime = 0;
            return;
        }
        if (current !== null) queue.unshift(current);
        start(prev, false);
    }

    // Spulen: fraction 0 … 1
    function seek(fraction) {
        if (current === null || !audio.duration) return;
        audio.currentTime = fraction * audio.duration;
    }

    // ------- Lautstaerke -------
    // "Gehoerrichtig": Unser Ohr empfindet Lautstaerke logarithmisch.
    // Wuerde der Regler den Ton einfach linear verkleinern (50 % = halbe
    // Signalstaerke), passierte zwischen 0 und 30 % fast alles und darueber
    // kaum noch etwas. Darum verteilen wir 40 Dezibel gleichmaessig auf den Regler:
    //   100 % -> 1,00 (volle Lautstaerke)      75 % -> 0,32 (-10 dB)
    //    50 % -> 0,10 (-20 dB)                 25 % -> 0,03 (-30 dB)
    //     0 % -> aus
    // Jeder Prozentpunkt ist damit gleich viel lauter oder leiser (0,4 dB).
    const RANGE_DB = 40;

    function gainOf(percent) {
        if (percent <= 0) return 0;
        return Math.min(1, Math.pow(10, ((percent - 100) / 100) * RANGE_DB / 20));
    }

    function applyVolume() {
        audio.volume = muted ? 0 : gainOf(Settings.get("volume"));
    }

    function setVolume(percent) {
        percent = Math.max(0, Math.min(100, Math.round(percent)));
        Settings.set("volume", percent);
        muted = false;
        applyVolume();
        notify();
    }

    function toggleMute() {
        muted = !muted;
        applyVolume();
        notify();
    }

    // =================================================================
    // Playlist bearbeiten
    // =================================================================
    function removeAt(index) {
        queue.splice(index, 1);
        notify();
    }

    // Eintrag von Position "from" nach Position "to" verschieben
    // (z. B. move(3, 2) = eins nach oben, move(3, 0) = ganz nach vorn)
    function move(from, to) {
        if (from === to || from < 0 || from >= queue.length) return;
        to = Math.max(0, Math.min(queue.length - 1, to));
        const [nr] = queue.splice(from, 1);
        queue.splice(to, 0, nr);
        notify();
    }

    // Eintrag an die Spitze der Playlist holen ("als Naechstes spielen")
    function moveToFront(index) {
        move(index, 0);
    }

    function clearQueue() {
        queue = [];
        notify();
    }

    // Restliche Spielzeit: laufendes Lied + Playlist (in Sekunden)
    function remainingSeconds() {
        let total = 0;
        if (current !== null && audio.duration) total += audio.duration - audio.currentTime;
        queue.forEach((nr) => { total += Library.get(nr)?.duration || 0; });
        return total;
    }

    // =================================================================
    // Zufallstitel bei Stille
    // =================================================================
    function scheduleAutoplay() {
        clearTimeout(idleTimer);
        if (!Settings.get("autoplay") || current !== null) return;
        const ms = Settings.get("autoplayMinutes") * 60 * 1000;
        idleTimer = setTimeout(playRandom, ms);
    }

    function playRandom() {
        const all = Library.numbers();
        if (!all.length || current !== null) return;
        start(all[Math.floor(Math.random() * all.length)]);
    }

    // =================================================================
    // Ereignisse des Audio-Elements
    // =================================================================
    audio.addEventListener("ended", playNext);
    audio.addEventListener("error", () => {
        // Nur reagieren, wenn wirklich die aktuelle Datei defekt ist
        // (nicht beim absichtlichen Leeren in unload)
        if (current !== null && objectUrl && audio.currentSrc === objectUrl) {
            console.warn("Datei nicht abspielbar, überspringe", current);
            playNext();
        }
    });
    audio.addEventListener("play", notify);
    audio.addEventListener("pause", notify);
    audio.addEventListener("loadedmetadata", notify);

    // Naechstes Lied vorab einmal lesen: PRELOAD_S Sekunden vor Liedende
    // wird die Datei des naechsten Liedes aus dem Speicher gelesen (und gleich
    // wieder verworfen). Danach liegt sie im schnellen Zwischenspeicher des
    // Geraets – beim Start ist sie sofort da, statt erst langsam vom (alten)
    // Speicher zu kommen. Je Lied nur einmal (preloadedNr).
    const PRELOAD_S = 20;
    let preloadedNr = null;
    audio.addEventListener("timeupdate", () => {
        if (!audio.duration || audio.duration - audio.currentTime > PRELOAD_S) return;
        const nextNr = queue.find((nr) => Library.get(nr));
        if (nextNr === undefined || nextNr === preloadedNr) return;
        preloadedNr = nextNr;
        Library.get(nextNr).blob.arrayBuffer().catch(() => { });
    });

    // Wartet die Box auf ein Antippen, startet jede Beruehrung die Wiedergabe.
    document.addEventListener("pointerdown", () => {
        if (needsTap && current !== null && !stopped) tryPlay();
    });

    // ------- Start: gesicherte Playlist wiederherstellen -------
    function restore() {
        try {
            const saved = JSON.parse(localStorage.getItem(QUEUE_KEY) || "[]");
            queue = saved.filter((nr) => Library.get(nr));
        } catch (_) { queue = []; }
        applyVolume();
        if (queue.length) playNext();
        else scheduleAutoplay();
    }

    return {
        audio, onChange, select, restore, scheduleAutoplay,
        togglePlay, stop, next, previous, seek,
        setVolume, toggleMute,
        removeAt, move, moveToFront, clearQueue, remainingSeconds,
        get current() { return current; },
        get queue() { return [...queue]; },
        get isPlaying() { return current !== null && !audio.paused; },
        get isStopped() { return stopped; },
        get needsTap() { return needsTap; },
        get muted() { return muted; },
        get hasHistory() { return history.length > 0; },
    };
})();
