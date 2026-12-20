// =====================================================================
// tags.js – Titel und Interpret aus einer MP3-Datei lesen
// ---------------------------------------------------------------------
// MP3-Dateien enthalten meist "ID3-Tags": kleine Datenbloecke mit Titel,
// Interpret, Album usw. Wir lesen nur Titel und Interpret – dafuer
// brauchen wir keine fremde Bibliothek (und damit auch kein Internet).
//
// Aufbau ID3v2 (am Anfang der Datei):
//   10 Byte Kopf:  "ID3" | Version | Revision | Flags | Groesse (4 Byte)
//   danach Frames: Kennung (z. B. "TIT2" = Titel, "TPE1" = Interpret)
//                  | Groesse | Flags | Inhalt
// Aufbau ID3v1 (die letzten 128 Byte): "TAG" | Titel(30) | Interpret(30) | ...
// =====================================================================

const Tags = (() => {

    // Liest einen Teil einer Datei als Byte-Array
    async function readBytes(file, start, end) {
        const buffer = await file.slice(start, end).arrayBuffer();
        return new Uint8Array(buffer);
    }

    // "Syncsafe"-Zahl: 4 Byte mit je nur 7 benutzten Bits (ID3-Besonderheit)
    function syncsafe(b, i) {
        return (b[i] << 21) | (b[i + 1] << 14) | (b[i + 2] << 7) | b[i + 3];
    }

    function int32(b, i) {
        return ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
    }

    // Text-Frame dekodieren. Das erste Byte sagt, wie der Text kodiert ist.
    function decodeText(bytes) {
        if (bytes.length < 2) return "";
        const encoding = bytes[0];
        const data = bytes.subarray(1);
        let label = "iso-8859-1";
        if (encoding === 1) {
            // UTF-16 mit BOM: FF FE = little endian, FE FF = big endian
            label = (data[0] === 0xFE && data[1] === 0xFF) ? "utf-16be" : "utf-16le";
        } else if (encoding === 2) {
            label = "utf-16be";
        } else if (encoding === 3) {
            label = "utf-8";
        }
        const text = new TextDecoder(label).decode(data);
        // BOM und Null-Zeichen entfernen
        return text.replace(/^﻿/, "").replace(/\u0000.*$/s, "").trim();
    }

    // ID3v2 am Dateianfang lesen -> { title, artist } (leer, wenn nicht vorhanden)
    async function readId3v2(file) {
        const head = await readBytes(file, 0, 10);
        const isId3 = head[0] === 0x49 && head[1] === 0x44 && head[2] === 0x33; // "ID3"
        if (!isId3) return {};

        const version = head[3];               // 2, 3 oder 4
        const flags = head[5];
        const tagSize = syncsafe(head, 6);
        const tag = await readBytes(file, 10, 10 + tagSize);

        // Kennungen der gesuchten Frames (ID3v2.2 benutzt 3-stellige Kuerzel)
        const idLength = version === 2 ? 3 : 4;
        const headerLength = version === 2 ? 6 : 10;
        const wanted = version === 2
            ? { TT2: "title", TP1: "artist" }
            : { TIT2: "title", TPE1: "artist" };

        let pos = 0;
        // Erweiterter Kopf vorhanden? Dann ueberspringen.
        if (flags & 0x40) {
            pos = version === 4 ? syncsafe(tag, 0) : int32(tag, 0) + 4;
        }

        const result = {};
        while (pos + headerLength <= tag.length) {
            const id = String.fromCharCode(...tag.subarray(pos, pos + idLength));
            if (!/^[A-Z0-9]+$/.test(id)) break; // Fuellbytes erreicht -> fertig

            let size;
            if (version === 2) size = (tag[pos + 3] << 16) | (tag[pos + 4] << 8) | tag[pos + 5];
            else if (version === 4) size = syncsafe(tag, pos + 4);
            else size = int32(tag, pos + 4);

            const start = pos + headerLength;
            if (wanted[id]) {
                result[wanted[id]] = decodeText(tag.subarray(start, start + size));
            }
            pos = start + size;
        }
        return result;
    }

    // ID3v1 am Dateiende lesen (aeltere MP3s)
    async function readId3v1(file) {
        if (file.size < 128) return {};
        const b = await readBytes(file, file.size - 128, file.size);
        if (b[0] !== 0x54 || b[1] !== 0x41 || b[2] !== 0x47) return {}; // "TAG"
        const latin = new TextDecoder("iso-8859-1");
        const clean = (bytes) => latin.decode(bytes).replace(/\u0000.*$/s, "").trim();
        return { title: clean(b.subarray(3, 33)), artist: clean(b.subarray(33, 63)) };
    }

    // Aus dem Dateinamen lesen. Erkannte Muster:
    //   "144 - Interpret - Titel.mp3"  -> Nummer 144
    //   "Interpret - Titel.mp3"
    //   "Titel.mp3"
    function fromFileName(name) {
        let base = name.replace(/\.[^.]+$/, "");          // Endung entfernen
        let nr = null;
        const match = base.match(/^\s*([1-8]\d\d)(?!\d)\s*[-_.)\s]*\s*/); // 100 … 899 (ob es die Nummer gibt, prueft library.js)
        if (match) {
            nr = Number(match[1]);
            base = base.slice(match[0].length);
        }
        const parts = base.split(/\s+-\s+/);
        if (parts.length >= 2) {
            return { nr, artist: parts[0].trim(), title: parts.slice(1).join(" - ").trim() };
        }
        return { nr, artist: "", title: base.trim() };
    }

    // Hauptfunktion: alles zusammen. Tags haben Vorrang vor dem Dateinamen.
    async function read(file) {
        const byName = fromFileName(file.name);
        let tags = {};
        try {
            tags = await readId3v2(file);
            if (!tags.title && !tags.artist) tags = await readId3v1(file);
        } catch (err) {
            console.warn("Tags nicht lesbar:", file.name, err);
        }
        return {
            nr: byName.nr,
            title: tags.title || byName.title,
            artist: tags.artist || byName.artist,
        };
    }

    return { read, fromFileName };
})();
