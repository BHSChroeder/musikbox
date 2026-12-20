// =====================================================================
// visualizer.js – Kleine Balkenanzeige zur Musik (wie bei MP3-Playern)
// ---------------------------------------------------------------------
// Die Web Audio API kann den Ton "mithoeren" und in Frequenzen zerlegen
// (AnalyserNode). Daraus zeichnen wir ein paar Balken auf ein <canvas>.
//
// Wichtig: Sobald das <audio>-Element an die Web Audio API angeschlossen
// ist, laeuft der GANZE Ton darueber. Ist der AudioContext angehalten,
// bliebe es still. Darum legen wir ihn erst bei einer Beruehrung an
// (dann erlaubt der Browser den Start) und wecken ihn bei jeder
// Beruehrung wieder auf.
//
// Abschaltbar in der Verwaltung (Einstellung "visualizer"), fuer langsame
// Geraete: Dann wird der AudioContext gar nicht erst angelegt und der Ton
// geht direkt vom <audio>-Element hinaus – das spart Rechenzeit. War er in
// dieser Sitzung schon angelegt, laeuft der Ton bis zum Neuladen weiter
// darueber (das laesst sich nicht rueckgaengig machen), nur die Balken ruhen.
// =====================================================================

const Visualizer = (() => {
    const canvas = document.getElementById("viz");
    const ctx = canvas.getContext("2d");
    const BARS = 14;

    let audioCtx = null;
    let analyser = null;
    let data = null;
    let frame = 0;

    function setup() {
        if (audioCtx) {
            if (audioCtx.state === "suspended") audioCtx.resume();
            return;
        }
        if (!Settings.get("visualizer")) return; // abgeschaltet: kein Web Audio
        const Ctx = window.AudioContext || window.webkitAudioContext;
        if (!Ctx) return; // aeltere Browser: dann eben ohne Balken
        try {
            audioCtx = new Ctx();
            const source = audioCtx.createMediaElementSource(Player.audio);
            analyser = audioCtx.createAnalyser();
            analyser.fftSize = 64;
            analyser.smoothingTimeConstant = 0.8;
            source.connect(analyser);
            analyser.connect(audioCtx.destination);
            data = new Uint8Array(analyser.frequencyBinCount);
        } catch (err) {
            console.warn("Visualizer nicht verfügbar:", err);
            audioCtx = null;
        }
    }

    function draw() {
        // Nicht zu sehen (schmale Player-Leiste, z. B. Tablet, blendet sie aus)?
        // Dann gar nicht erst zeichnen – spart auf langsamen Geraeten Rechenzeit.
        // Die naechste Aenderung am Player (update) prueft das wieder.
        if (canvas.offsetParent === null || canvas.clientWidth === 0) { frame = 0; return; }
        const dpr = window.devicePixelRatio || 1;
        const w = canvas.clientWidth * dpr;
        const h = canvas.clientHeight * dpr;
        if (canvas.width !== w || canvas.height !== h) {
            canvas.width = w;
            canvas.height = h;
        }
        ctx.clearRect(0, 0, w, h);
        if (!Settings.get("visualizer")) { frame = 0; return; } // abgeschaltet: nichts zeichnen

        const playing = Player.isPlaying && analyser;
        if (playing) analyser.getByteFrequencyData(data);

        const gap = 3 * dpr;
        const barW = (w - gap * (BARS - 1)) / BARS;
        const gradient = ctx.createLinearGradient(0, h, 0, 0);
        gradient.addColorStop(0, "#ff8a3d");
        gradient.addColorStop(1, "#ff3d81");
        ctx.fillStyle = gradient;

        for (let i = 0; i < BARS; i++) {
            // Tiefe Toene liegen vorn im Array -> etwas gestreckt verteilen
            const value = playing ? data[Math.floor((i / BARS) ** 1.3 * data.length * 0.8)] / 255 : 0;
            const barH = Math.max(3 * dpr, value * h);
            ctx.globalAlpha = playing ? 1 : 0.25;
            ctx.beginPath();
            ctx.roundRect(i * (barW + gap), h - barH, barW, barH, 2 * dpr);
            ctx.fill();
        }

        frame = playing ? requestAnimationFrame(draw) : 0;
    }

    // Neu zeichnen, wenn sich am Player etwas aendert (Start/Pause)
    function update() {
        if (!frame) draw();
    }

    document.addEventListener("pointerdown", setup);
    Player.onChange(update);

    return { update };
})();
