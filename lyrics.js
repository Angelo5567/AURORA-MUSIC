(() => {
"use strict";

const audio = document.getElementById("audio");
const player = document.getElementById("player");
const titleEl = document.getElementById("nowTitle");
const artistEl = document.getElementById("nowArtist");

if (!audio || !player || !titleEl || !artistEl) return;

const palettes = [
 ["#D7FF45","#151820","#8CA8FF"],
 ["#FF6B6B","#190F20","#FFB86B"],
 ["#8CA8FF","#10172B","#D7FF45"],
 ["#45E0C1","#10201D","#FF6B6B"],
 ["#FFB86B","#25150E","#8CA8FF"],
 ["#F78AD7","#241321","#45E0C1"],
 ["#70B7FF","#101D2C","#F7D774"],
 ["#B7FFCE","#15251C","#FF8E70"],
 ["#C69AFF","#1A1428","#70E8FF"],
 ["#FFD166","#231C10","#FF70A6"]
];

let panel, heading, status, content;
let lastKey = "";
let requestToken = 0;
let lyricsData = null;
let activeLine = -1;

function buildPanel() {
    panel = document.createElement("section");
    panel.id = "aurora-lyrics";
    panel.innerHTML = `
      <div class="aurora-lyrics-head">
        <div>
          <div class="aurora-lyrics-label">AURORA / LYRICS</div>
          <h3 class="aurora-lyrics-heading">Lyrics</h3>
        </div>
        <button type="button" class="aurora-lyrics-toggle" aria-label="Nascondi testi">−</button>
      </div>
      <div class="aurora-lyrics-status">In attesa della musica...</div>
      <div class="aurora-lyrics-content"></div>
    `;

    player.appendChild(panel);
    heading = panel.querySelector(".aurora-lyrics-heading");
    status = panel.querySelector(".aurora-lyrics-status");
    content = panel.querySelector(".aurora-lyrics-content");

    panel.querySelector(".aurora-lyrics-toggle").addEventListener("click", () => {
        panel.classList.toggle("lyrics-collapsed");
        panel.querySelector(".aurora-lyrics-toggle").textContent =
            panel.classList.contains("lyrics-collapsed") ? "+" : "−";
    });
}

function hash(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
        h ^= str.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    return h >>> 0;
}

function applyPalette(key) {
    const p = palettes[hash(key) % palettes.length];
    panel.style.setProperty("--lyric-accent", p[0]);
    panel.style.setProperty("--lyric-bg", p[1]);
    panel.style.setProperty("--lyric-secondary", p[2]);
}

function clean(s) {
    return (s || "").trim();
}

function currentSong() {
    return {
        title: clean(titleEl.textContent),
        artist: clean(artistEl.textContent)
    };
}

function parseLrc(raw) {
    const lines = [];
    const regex = /\[(\d{2}):(\d{2}(?:\.\d{1,3})?)\](.*)/g;

    for (const row of raw.split(/\r?\n/)) {
        let match;
        let found = false;
        while ((match = regex.exec(row)) !== null) {
            found = true;
            const time = Number(match[1]) * 60 + Number(match[2]);
            const text = match[3].trim();
            if (text) lines.push({time, text});
        }
        regex.lastIndex = 0;
        if (!found) continue;
    }

    return lines.sort((a,b) => a.time - b.time);
}

function showPlain(text) {
    content.replaceChildren();
    text.split(/\r?\n/).filter(Boolean).forEach(line => {
        const div = document.createElement("div");
        div.className = "aurora-lyric-plain";
        div.textContent = line;
        content.appendChild(div);
    });
}

function showSynced(lines) {
    content.replaceChildren();
    lines.forEach((line, i) => {
        const el = document.createElement("div");
        el.className = "aurora-lyric-line";
        el.dataset.index = String(i);
        el.textContent = line.text;
        content.appendChild(el);
    });
}

function updateSync() {
    if (!lyricsData || !lyricsData.lines || !lyricsData.lines.length) return;

    const time = audio.currentTime;
    let index = -1;

    for (let i = 0; i < lyricsData.lines.length; i++) {
        if (time >= lyricsData.lines[i].time) index = i;
        else break;
    }

    if (index === activeLine) return;
    activeLine = index;

    const els = content.querySelectorAll(".aurora-lyric-line");
    els.forEach((el, i) => {
        el.classList.toggle("lyric-active", i === index);
        el.classList.toggle("lyric-past", i < index);
    });

    if (index >= 0 && els[index]) {
        els[index].scrollIntoView({
            behavior: "smooth",
            block: "center"
        });
    }
}

async function getLyrics(song, token) {
    const duration = Math.round(audio.duration || 0);

    const headers = {
        "X-User-Agent": "AuroraMusic/1.0 (https://angelo5567.github.io/AURORA-MUSIC/)"
    };

    async function search(params) {
        const response = await fetch(
            "https://lrclib.net/api/search?" + params.toString(),
            {headers}
        );

        if (!response.ok) throw new Error("Ricerca non disponibile (" + response.status + ")");
        return await response.json();
    }

    const params = new URLSearchParams({
        track_name: song.title,
        artist_name: song.artist
    });

    let results = await search(params);

    if (token !== requestToken) return;

    if (!Array.isArray(results)) results = [];

    if (!results.length) {
        const fallback = new URLSearchParams({
            q: song.title + " " + song.artist
        });
        results = await search(fallback);
    }

    if (token !== requestToken) return;

    if (!Array.isArray(results) || !results.length) {
        throw new Error("Testo non trovato");
    }

    const normalized = s => (s || "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

    const exact = results.filter(r =>
        normalized(r.trackName) === normalized(song.title) &&
        normalized(r.artistName) === normalized(song.artist)
    );

    const candidates = exact.length ? exact : results;

    candidates.sort((a,b) => {
        const scoreA = (a.syncedLyrics ? 2 : 0) + (a.plainLyrics ? 1 : 0);
        const scoreB = (b.syncedLyrics ? 2 : 0) + (b.plainLyrics ? 1 : 0);
        return scoreB - scoreA;
    });

    return candidates[0];
}
async function loadSong() {
    const song = currentSong();
    if (!song.title || !song.artist) return;

    const key = song.artist + " — " + song.title;
    if (key === lastKey) return;

    lastKey = key;
    const token = ++requestToken;
    activeLine = -1;
    lyricsData = null;

    applyPalette(key);
    heading.textContent = song.title;
    status.textContent = "Ricerca del testo...";
    content.replaceChildren();

    try {
        const result = await getLyrics(song, token);
        if (token !== requestToken) return;

        if (!result) throw new Error("Testo non trovato");

        if (result.syncedLyrics) {
            const lines = parseLrc(result.syncedLyrics);
            if (lines.length) {
                lyricsData = {lines};
                showSynced(lines);
                status.textContent = "Testo sincronizzato";
                updateSync();
                return;
            }
        }

        if (result.plainLyrics) {
            showPlain(result.plainLyrics);
            status.textContent = "Testo disponibile · non sincronizzato";
            return;
        }

        throw new Error("Nessun testo disponibile");
    } catch (e) {
        if (token !== requestToken) return;
        status.textContent = e.message || "Impossibile caricare il testo";
        content.replaceChildren();
        const msg = document.createElement("div");
        msg.className = "aurora-lyrics-empty";
        msg.textContent = "Il testo di questa canzone non è disponibile al momento.";
        content.appendChild(msg);
    }
}

buildPanel();

audio.addEventListener("timeupdate", updateSync);
audio.addEventListener("loadedmetadata", loadSong);
audio.addEventListener("play", loadSong);

const observer = new MutationObserver(loadSong);
observer.observe(titleEl, {childList:true,subtree:true,characterData:true});
observer.observe(artistEl, {childList:true,subtree:true,characterData:true});

loadSong();
})();


