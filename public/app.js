import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import {
  initializeFirestore, doc, getDoc, getDocFromServer, setDoc, updateDoc, onSnapshot,
  increment, arrayUnion, deleteField, deleteDoc, serverTimestamp,
  disableNetwork, enableNetwork,
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import { firebaseConfig } from './firebase-config.js';
import { DECKS, TABOO } from './decks.js';
import { WORD_CODES } from './wordcodes.js';
import { APP_VERSION } from './version.js';

const app = initializeApp(firebaseConfig);
// Auto-detect when the streaming transport is broken (iOS Safari + content
// blockers / some wifi) and fall back to long-polling — cures silent hangs.
const db = initializeFirestore(app, { experimentalAutoDetectLongPolling: true });

// Firestore promises can hang forever on a bad mobile connection — never let a
// UI flow await one without a deadline.
function withTimeout(promise, ms) {
  return Promise.race([
    promise,
    new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms)),
  ]);
}

// ---------------------------------------------------------------- identity
function uid() { return Math.random().toString(36).slice(2, 10) + Date.now().toString(36); }
let playerId = localStorage.getItem('nextup_pid');
if (!playerId) { playerId = uid(); localStorage.setItem('nextup_pid', playerId); }

const AVATARS = [
  '🐱', '🐶', '🐭', '🐬', '🦊', '🐸', '🦄', '🐼', '🐙', '🦁',
  '🐯', '🐨', '🐷', '🦉', '🐢', '🦖', '🐻', '🐰', '🐵', '🐮',
  '🐴', '🐔', '🦆', '🐝', '🦋', '🐳', '🦈', '🦅', '🦜', '🦩',
  '🐺', '🦝', '🐹', '🦔', '🐊', '🤖', '👽', '🥸', '😎', '🤠',
  '🍕', '🌮', '🍩', '🍔', '🍦', '🎸', '🚀', '⚡', '🌈', '👑',
];
let myAvatar = localStorage.getItem('nextup_avatar') || AVATARS[Math.floor(Math.random() * AVATARS.length)];

// ---------------------------------------------------------------- dom helpers
const $ = (id) => document.getElementById(id);
const show = (el) => el.classList.remove('hidden');
const hide = (el) => el.classList.add('hidden');
// Escapes for BOTH text and attribute contexts. textContent→innerHTML alone leaves
// quotes intact, which is fine inside an element but breaks out of an attribute —
// and names, avatars and player ids all arrive from other people's devices.
const esc = (s) => String(s ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const SCREENS = ['screen-home', 'screen-lobby', 'screen-intro', 'screen-play', 'screen-unmask', 'screen-summary', 'screen-gameover'];
function showScreen(id) {
  for (const s of SCREENS) (s === id ? show : hide)($(s));
  if (id === 'screen-home') updateInstallBanner();
  else hide($('install-banner'));
}

let toastTimer = null;
function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  show(t);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => hide(t), 3000);
}

function buzz(pattern) {
  try { if (navigator.vibrate) navigator.vibrate(pattern); } catch { /* fine */ }
}

// ---------------------------------------------------------------- sounds
// Off unless the player turns them on. A party game gets opened on a table full of
// phones — every one of them chirping through a round is noise, not atmosphere.
// Haptics stay on: buzzing is silent and it is how you know it's your turn.
function soundPref() { return localStorage.getItem('nextup_sound'); } // 'on' | 'off' | null
function soundOn() { return soundPref() === 'on'; }

let audioCtx = null;
function unlockAudio() {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
  } catch { /* fine */ }
}

function beep(freq, dur = 0.12, vol = 0.25, type = 'square') {
  if (!soundOn()) return;
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const o = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    o.type = type; o.frequency.value = freq;
    g.gain.setValueAtTime(vol, audioCtx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + dur);
    o.connect(g); g.connect(audioCtx.destination);
    o.start(); o.stop(audioCtx.currentTime + dur);
  } catch { /* audio not available — fine */ }
}
const sndTick = () => beep(880, 0.08, 0.15);
const sndHeart = () => { beep(90, 0.09, 0.4, 'sine'); setTimeout(() => beep(75, 0.09, 0.35, 'sine'), 130); };
const sndPulse = () => beep(65, 0.06, 0.15, 'sine');
const sndBuzzer = () => { beep(180, 0.7, 0.35, 'sawtooth'); };
const sndTabooBuzz = () => { beep(150, 0.15, 0.3, 'square'); setTimeout(() => beep(120, 0.25, 0.3, 'square'), 140); };
const sndCorrect = () => { beep(660, 0.1); setTimeout(() => beep(990, 0.15), 90); };
const sndWrong = () => beep(220, 0.2, 0.2, 'sawtooth');
const sndStart = () => { beep(523, 0.1); setTimeout(() => beep(784, 0.2), 110); };
const sndGolden = () => { beep(784, 0.1); setTimeout(() => beep(988, 0.1), 100); setTimeout(() => beep(1319, 0.25), 200); };
const sndStreak = (n) => {
  const base = 600 + Math.min(n, 12) * 60;
  beep(base, 0.1); setTimeout(() => beep(base * 1.25, 0.1), 90); setTimeout(() => beep(base * 1.5, 0.18), 180);
};
const sndFanfare = () => {
  [523, 659, 784, 1047].forEach((f, i) => setTimeout(() => beep(f, i === 3 ? 0.5 : 0.16, 0.3), i * 160));
};

// ---------------------------------------------------------------- theme packs
// Background + accent recolors only — green ✓ / red ✗ stay fixed so scoring
// always reads the same in every theme.
const THEMES = {
  midnight: { name: '🌌 Midnight Party', vars: { '--bg1': '#1a1033', '--bg2': '#2d1457', '--bg3': '#431a6e', '--accent': '#ffd166', '--accent2': '#ffb733', '--blue': '#4cc9f0' } },
  crimson:  { name: '❤️‍🔥 Crimson Pulse',  vars: { '--bg1': '#2a070d', '--bg2': '#531020', '--bg3': '#7c1a30', '--accent': '#ff8fa3', '--accent2': '#ef476f', '--blue': '#ff9e6b' } },
  gold:     { name: '🤠 Gold Rush',       vars: { '--bg1': '#2b2005', '--bg2': '#4a3808', '--bg3': '#6e5410', '--accent': '#ffe066', '--accent2': '#ffb733', '--blue': '#ffd166' } },
  ocean:    { name: '🌊 Ocean Deep',      vars: { '--bg1': '#041e30', '--bg2': '#07395c', '--bg3': '#0a5580', '--accent': '#66d9ff', '--accent2': '#38bdf8', '--blue': '#8be9fd' } },
  emerald:  { name: '🌲 Emerald Night',   vars: { '--bg1': '#07231a', '--bg2': '#0b4433', '--bg3': '#0f6349', '--accent': '#7bf1c0', '--accent2': '#34d399', '--blue': '#6ee7b7' } },
  sunset:   { name: '🌅 Sunset Vibes',    vars: { '--bg1': '#331005', '--bg2': '#5c2110', '--bg3': '#85331a', '--accent': '#ffb266', '--accent2': '#ff8c42', '--blue': '#ffd166' } },
  grape:    { name: '🍇 Neon Grape',      vars: { '--bg1': '#1c0630', '--bg2': '#38105c', '--bg3': '#551a85', '--accent': '#d8b4fe', '--accent2': '#c084fc', '--blue': '#e879f9' } },
  blackout: { name: '🖤 Blackout',        vars: { '--bg1': '#0a0a0f', '--bg2': '#16161f', '--bg3': '#22222e', '--accent': '#ffd166', '--accent2': '#ffb733', '--blue': '#9ca3af' } },
};

function applyTheme(key) {
  const t = THEMES[key] || THEMES.midnight;
  for (const [k, v] of Object.entries(t.vars)) document.documentElement.style.setProperty(k, v);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', t.vars['--bg1']);
  localStorage.setItem('nextup_theme', key in THEMES ? key : 'midnight');
}

function openThemes() {
  const current = localStorage.getItem('nextup_theme') || 'midnight';
  $('theme-grid').innerHTML = Object.entries(THEMES).map(([key, t]) =>
    `<button class="theme-swatch${key === current ? ' selected' : ''}" data-theme="${key}">
      <span class="sw-colors" style="background:linear-gradient(120deg, ${t.vars['--bg2']} 0%, ${t.vars['--bg3']} 55%, ${t.vars['--accent']} 130%)"></span>
      <span class="sw-name">${t.name}</span>
    </button>`
  ).join('');
  for (const b of document.querySelectorAll('.theme-swatch')) {
    b.addEventListener('click', () => {
      applyTheme(b.dataset.theme);
      openThemes(); // re-render to move the selected outline
    });
  }
  show($('theme-modal'));
}
applyTheme(localStorage.getItem('nextup_theme') || 'midnight');

// ---------------------------------------------------------------- announcer
function announcerPref() { return localStorage.getItem('nextup_announcer'); } // 'on' | 'off' | null
// Off by default, like the sound effects — a phone that starts talking unprompted is
// the last thing you want. Turn it on for one phone (or the TV) to get a game show host.
function announcerOn() { return announcerPref() === 'on'; }
function announce(text) {
  if (!announcerOn()) return;
  try {
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.rate = 1.05;
    speechSynthesis.speak(u);
  } catch { /* not supported — fine */ }
}

// ---------------------------------------------------------------- confetti
function confettiBurst(count = 120, durationMs = 2800) {
  const canvas = document.createElement('canvas');
  canvas.className = 'confetti-canvas';
  canvas.width = innerWidth; canvas.height = innerHeight;
  document.body.appendChild(canvas);
  const ctx = canvas.getContext('2d');
  const colors = ['#ffd166', '#ef476f', '#06d6a0', '#4cc9f0', '#f78c6b', '#c77dff'];
  const parts = Array.from({ length: count }, () => ({
    x: Math.random() * canvas.width,
    y: -20 - Math.random() * canvas.height * 0.5,
    w: 6 + Math.random() * 8,
    h: 4 + Math.random() * 6,
    vx: (Math.random() - 0.5) * 3,
    vy: 2 + Math.random() * 4,
    rot: Math.random() * Math.PI,
    vr: (Math.random() - 0.5) * 0.3,
    color: colors[Math.floor(Math.random() * colors.length)],
  }));
  const t0 = performance.now();
  (function frame(t) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    for (const p of parts) {
      p.x += p.vx; p.y += p.vy; p.rot += p.vr; p.vy += 0.05;
      ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot);
      ctx.fillStyle = p.color; ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      ctx.restore();
    }
    if (t - t0 < durationMs) requestAnimationFrame(frame);
    else canvas.remove();
  })(t0);
}

// ---------------------------------------------------------------- wake lock
let wakeLock = null;
async function keepAwake(on) {
  try {
    if (on && !wakeLock && 'wakeLock' in navigator) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    } else if (!on && wakeLock) {
      await wakeLock.release();
      wakeLock = null;
    }
  } catch { /* not supported — fine */ }
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && room && (room.state === 'playing')) keepAwake(true);
});

// Whenever the app comes back to life (unlocked, foregrounded, restored, back online),
// re-establish the live stream AND force a read straight from the server. Re-attaching
// a listener on its own is not enough: Firestore replays the *cached* document
// instantly, so a phone that slept through two rounds would look healthy while
// showing stale data. Only a server read proves what the room actually says now.
function wakeUp() {
  if (!roomRef) return;
  resubscribe(true);
  pullFromServer(true);
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') wakeUp();
});
window.addEventListener('online', () => wakeUp());
window.addEventListener('pageshow', () => wakeUp());
window.addEventListener('focus', () => wakeUp());

// ---------------------------------------------------------------- room state
let roomCode = null;
let roomRef = null;
let unsub = null;
let room = null;           // latest snapshot data
let isTV = false;          // spectator big-screen mode: watches, never writes
let timerInterval = null;
let lastTickSecond = null;
let prevKey = null;
let prevStreak = 0;
// Local time (this phone's clock) at which the current round began. Derived from the
// round's SERVER start time via the measured clock offset, so every phone lands on the
// same instant even though their own clocks disagree — and a phone that wakes up
// mid-round joins at the correct remaining time instead of restarting the round.
let roundAnchor = null;
let syncedAnchor = false;   // true when roundAnchor came from the shared server clock
let pauseStartLocal = null; // unsynced fallback only: when THIS device saw the pause begin
const COUNTDOWN_MS = 3500;
let wordShownAt = null;    // scorer-local: when the current word appeared
let seenReactionTs = -1;
let lastReactionSent = 0;
let overrideTimer = null;  // delayed "player missing?" rescue buttons

const PHASES = {
  1: { name: 'DESCRIBE IT', rule: 'Say anything — just not the word!' },
  2: { name: 'ONE WORD ONLY', rule: 'You get ONE word as a clue. Choose wisely!' },
  3: { name: 'ACT IT OUT', rule: 'No words allowed — charades time!' },
};
const TABOO_MAP = Object.fromEntries(TABOO.map((e) => [e.w, e.no]));

// Room codes are real 4-letter words (e.g. "GOLD", "WAVE") instead of random
// letters — much easier to shout across a party and remember than "XQZP".
function makeCode() { return pickRandom(WORD_CODES); }
function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
function pickRandom(arr) { return arr[Math.floor(Math.random() * arr.length)]; }

function myName() { return ($('name-input').value || '').trim(); }
function isHost() { return room && room.hostId === playerId; }
function isGuesser() { return room?.round?.guesserId === playerId; }
function isScorer() { return room?.round?.scorerId === playerId; }
function isImposter() { return room?.round?.imposterId === playerId; }
function nameOf(id) {
  const p = room?.players?.[id];
  return p ? `${p.avatar || '🙂'} ${p.name}` : '???';
}
function plainName(id) { return room?.players?.[id]?.name || 'someone'; }
function gameMode() { return room?.settings?.mode || 'classic'; }
function teamOf(id) {
  if (room?.teams?.red?.includes(id)) return 'red';
  if (room?.teams?.blue?.includes(id)) return 'blue';
  return null;
}
const TEAM_META = { red: { emoji: '🔴', label: 'Red Team' }, blue: { emoji: '🔵', label: 'Blue Team' } };
function teamLabel(t) {
  const custom = (room?.settings?.teamNames?.[t] || '').trim();
  return custom || TEAM_META[t].label;
}

const THIS_MONTH = new Date().getMonth() + 1;
function deckInSeason(d) { return !d.month || d.month === THIS_MONTH; }

function deckWords() {
  if (gameMode() === 'taboo') return TABOO.map((e) => e.w);
  if (room?.settings?.deck === 'custom') return room.customWords || [];
  return (DECKS[room?.settings?.deck] || DECKS.mix).words;
}
function deckLabel() {
  if (gameMode() === 'taboo') return '🚫 Taboo';
  if (room?.settings?.deck === 'custom') return `✏️ Custom Deck`;
  return (DECKS[room?.settings?.deck] || DECKS.mix).label;
}

function parseCustomWords(text) {
  const seen = new Set();
  return (text || '').split(/[\n,;]+/)
    .map((w) => w.trim())
    .filter((w) => w.length > 0 && w.length <= 40)
    .filter((w) => { const k = w.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; })
    .slice(0, 400);
}

// Build the words for a round: fresh (never-used) words always come first, and
// already-used words only appear after every fresh word is truly exhausted.
function buildRoundWords(usedWords) {
  const all = deckWords();
  const used = new Set(usedWords || []);
  const fresh = shuffle(all.filter((w) => !used.has(w)));
  if (fresh.length >= 50) return fresh.slice(0, 50);
  const recycled = shuffle(all.filter((w) => used.has(w)));
  return [...fresh, ...recycled].slice(0, 50);
}

// How many past words a new room inherits. The device remembers far more (below);
// this is only what gets uploaded into the shared document.
const SHARED_USED_WORDS = 600;

// Words this device has seen used, remembered across games AND rooms, so a new
// room on the same night doesn't repeat questions. Capped to the most recent 1500.
function rememberUsedWords(words) {
  try {
    const prev = JSON.parse(localStorage.getItem('nextup_usedwords') || '[]');
    const merged = [...new Set([...prev, ...(words || [])])];
    localStorage.setItem('nextup_usedwords', JSON.stringify(merged.slice(-1500)));
  } catch { /* fine */ }
}
function recallUsedWords() {
  try { return JSON.parse(localStorage.getItem('nextup_usedwords') || '[]'); }
  catch { return []; }
}

function makeRound(guesserId, scorerId, words, imposterId = null) {
  const mode = gameMode();
  const golden = ((mode === 'classic' || mode === 'teams' || mode === 'imposter') && words.length > 3)
    ? words[Math.floor(Math.random() * Math.min(words.length, 20))]
    : null;
  const round = {
    guesserId, scorerId, words, index: 0, results: [],
    startsAt: null, endsAt: null, paused: false, pausedAt: null, synced: false,
    goldenWord: golden, streak: 0, maxStreak: 0, bonus: 0,
    imposterId: null, decoyWords: null, imposterGuessId: null,
  };
  if (mode === 'imposter' && imposterId) {
    round.imposterId = imposterId;
    // the imposter sees a parallel deck of decoys — never the real word
    const wordSet = new Set(words);
    const others = shuffle(deckWords().filter((w) => !wordSet.has(w)));
    round.decoyWords = words.map((w, i) => others[i % Math.max(others.length, 1)] || words[(i + 7) % words.length]);
  }
  return round;
}

// ---------------------------------------------------------------- create / join
// There are only 928 four-letter room codes, and a room is only deleted when the host
// happens to be the last person to tap "leave" — most parties just close the tab. So
// abandoned rooms pile up and codes really do run out. Two defences: every room
// carries an expiry (a Firestore TTL policy on `rooms.expiresAt` reaps them server
// side), and a code whose room is past that expiry is treated as free to reuse. A
// room that is still live is never clobbered.
const ROOM_TTL_MS = 12 * 60 * 60 * 1000; // 12h — far longer than any game night

function roomIsStale(data) {
  if (!data) return true;
  const expires = typeof data.expiresAt?.toMillis === 'function'
    ? data.expiresAt.toMillis()
    : (data.createdAt || 0) + ROOM_TTL_MS; // rooms created before expiry existed
  return Date.now() > expires;
}

async function createRoom() {
  const name = myName();
  if (!name) return toast('Enter your name first!');
  localStorage.setItem('nextup_name', name);
  $('btn-create').disabled = true;
  try {
    let code = null;
    let lookupFailed = false;
    for (let i = 0; i < 12; i++) {
      const candidate = makeCode();
      try {
        const snap = await withTimeout(getDoc(doc(db, 'rooms', candidate)), 4000);
        if (!snap.exists() || roomIsStale(snap.data())) { code = candidate; break; }
      } catch {
        // Lookup hung on a flaky connection. Take the code rather than stall the
        // party; the odds of landing on a live room are low and the alternative
        // is not being able to start at all.
        code = candidate;
        lookupFailed = true;
        break;
      }
    }
    if (!code) {
      return toast('Every room code is busy right now — try again in a minute!');
    }
    if (lookupFailed) console.warn('room code taken without verification');

    // Fire the write and enter immediately — never wait on a server ack that a
    // flaky phone connection might swallow. The live listener confirms it.
    setDoc(doc(db, 'rooms', code), {
      code,
      createdAt: Date.now(),
      expiresAt: new Date(Date.now() + ROOM_TTL_MS),
      hostId: playerId,
      state: 'lobby',
      settings: {
        deck: 'mix', roundSeconds: 60, mode: 'classic', targetScore: 0,
        skipPenalty: 0, teamNames: { red: '', blue: '' }, crew: localStorage.getItem('nextup_crew') || '',
      },
      players: { [playerId]: { name, avatar: myAvatar, score: 0, joinedAt: Date.now() } },
      upQueue: [],
      // No repeats even in a brand-new room. Capped well below the local history:
      // Firestore re-sends the whole document to every phone on every change, so a
      // long word list is paid for over and over.
      usedWords: recallUsedWords().slice(-SHARED_USED_WORDS),
      customWords: parseCustomWords(localStorage.getItem('nextup_customwords') || ''),
      history: [],
      round: null,
      roundNum: 0,
    }).catch((e) => { console.error(e); toast('Could not create room — check your connection.'); });
    enterRoom(code);
  } finally {
    $('btn-create').disabled = false;
  }
}

async function joinRoom() {
  const name = myName();
  const code = ($('code-input').value || '').trim().toUpperCase();
  if (!name) return toast('Enter your name first!');
  if (code.length !== 4) return toast('Room codes are 4 letters.');
  localStorage.setItem('nextup_name', name);
  $('btn-join').disabled = true;
  try {
    const ref = doc(db, 'rooms', code);
    let data = null;
    try {
      const snap = await withTimeout(getDoc(ref), 6000);
      if (!snap.exists()) return toast(`Room ${code} not found.`);
      data = snap.data();
      // An abandoned room past its expiry is treated as gone rather than dropping
      // someone into last week's finished game.
      if (roomIsStale(data)) return toast(`Room ${code} has expired — ask for a new code.`);
    } catch {
      // lookup hung (flaky phone connection) — join optimistically; if the room
      // doesn't exist the live listener will bounce us back with a message
    }
    if (data && !data.players?.[playerId]) {
      const nameTaken = Object.values(data.players || {}).some(
        (p) => p.name.toLowerCase() === name.toLowerCase()
      );
      if (nameTaken) return toast('That name is taken in this room — pick another.');
    }
    if (!data || !data.players?.[playerId]) {
      // fire-and-forget: never block the UI on a server ack
      updateDoc(ref, {
        [`players.${playerId}`]: { name, avatar: myAvatar, score: 0, joinedAt: Date.now() },
      }).catch(() => {});
    }
    enterRoom(code);
  } finally {
    $('btn-join').disabled = false;
  }
}

// 📺 TV mode: watch a room on a big screen without becoming a player
async function enterTVMode() {
  const code = ($('code-input').value || '').trim().toUpperCase();
  if (code.length !== 4) return toast('Type the 4-letter room code first, then tap TV Mode.');
  try {
    const snap = await withTimeout(getDoc(doc(db, 'rooms', code)), 6000);
    if (!snap.exists()) return toast(`Room ${code} not found.`);
  } catch { /* can't verify — try anyway */ }
  isTV = true;
  document.body.classList.add('tv');
  enterRoom(code);
}

// ---------------------------------------------------------------- clock sync
// Phone clocks disagree — sometimes by minutes. Instead of every phone timing the
// round from "whenever I happened to see it start" (which desynced any phone that
// was asleep or slow to receive the update), each phone measures its own offset
// from Firestore's server clock and all round timing is done in SERVER time.
// The measurement is free: it rides along on the heartbeat the room already writes.
let clockSamples = [];
let clockOffset = null; // serverMs - localMs

function noteServerTime(serverMs) {
  // A heartbeat reaches us some unknown latency after the server stamped it, so
  // every sample UNDER-estimates the offset. The largest recent sample is the one
  // that travelled fastest, so it is the closest to the truth.
  clockSamples.push(serverMs - Date.now());
  if (clockSamples.length > 8) clockSamples.shift();
  clockOffset = Math.max(...clockSamples);
}
function clockReady() { return clockOffset !== null; }
function serverNow() { return Date.now() + (clockOffset || 0); }
function toLocal(serverMs) { return serverMs - (clockOffset || 0); }

// ---------------------------------------------------------------- liveness
// Phones dim, lock, background the browser, or drop wifi mid-game — any of which can
// silently wedge the live Firestore stream and freeze that phone on a stale round.
// One device heartbeats every few seconds, which means every healthy phone MUST
// receive a server-sent snapshot on that cadence. Going quiet is therefore proof that
// this phone's stream is broken, and it repairs itself.
//
// The heartbeat lives in its OWN tiny document, never in the room. Firestore has no
// field-level deltas: every listener is sent the whole document on any change, so
// heartbeating the room would re-broadcast the entire game state (word list, used
// words, results — tens of KB) to every phone every few seconds. In its own doc a
// heartbeat costs about a hundred bytes.
const PULSE_MS = 4000;
const HEALTH_MS = 2000;
const STALE_RESUB_MS = 11000;
const STALE_PULL_MS = 17000;
const STALE_RESET_MS = 26000;
const TAKEOVER_MS = 12000;
let pulseRef = null;
let unsubPulse = null;
// 'doc' = dedicated pulses/{code} document (cheap, preferred). Falls back to 'room'
// if that collection isn't writable — i.e. firestore.rules hasn't been deployed yet.
// The game must never depend on a rules change having landed first.
let pulseMode = 'doc';
let lastFreshAt = 0;      // last snapshot that came from the SERVER (not the cache)
let lastResubAt = 0;
let lastPullAt = 0;
let lastPulseWrite = 0;
let lastPulseServerMs = 0;
let lastPulseSeenAt = 0;
let lastPulseBy = null;
let healthInterval = null;
let pulling = false;
let resetting = false;
let nudgedAt = 0;
let nudgeCount = 0;

function setConnBadge(bad) {
  const el = $('conn-badge');
  if (el) (bad ? show : hide)(el);
}

// Every listener rides the same Firestore connection, so a delivery on either stream
// proves the whole transport is alive.
function markFresh() { lastFreshAt = Date.now(); }

// Take whatever a snapshot or a direct server read gave us and drive the app from it.
function applyRoom(data, fresh) {
  if (fresh) markFresh();
  room = data;
  // Only present in the fallback mode below, but always honoured if it shows up.
  if (data.pulseAt) applyPulse({ at: data.pulseAt, by: data.pulseBy }, fresh);
  render();
}

function applyPulse(data, fresh) {
  if (fresh) markFresh();
  const ms = typeof data?.at?.toMillis === 'function' ? data.at.toMillis() : 0;
  // Only a *newly arrived* heartbeat is a usable clock sample. Re-reading an older
  // one would look like a hugely delayed beat and drag the measurement off.
  if (ms > lastPulseServerMs) {
    lastPulseServerMs = ms;
    lastPulseSeenAt = Date.now();
    lastPulseBy = data.by || null;
    if (fresh) { noteServerTime(ms); refreshAnchor(); }
  }
}

// The dedicated heartbeat collection is unreachable (rules not deployed yet) — beat
// inside the room document instead. Costlier, but the game keeps working.
function pulseUnavailable() {
  if (pulseMode === 'room') return;
  pulseMode = 'room';
  if (unsubPulse) { unsubPulse(); unsubPulse = null; }
  console.warn('Next Up: pulses/ is not accessible — falling back to in-room heartbeat. '
    + 'Deploy firestore.rules to restore the cheap path.');
}

function subscribePulse() {
  if (!pulseRef || pulseMode !== 'doc') return;
  if (unsubPulse) { unsubPulse(); unsubPulse = null; }
  unsubPulse = onSnapshot(pulseRef, { includeMetadataChanges: true }, (snap) => {
    if (snap.exists()) applyPulse(snap.data(), !snap.metadata.fromCache);
  }, (err) => {
    if (err?.code === 'permission-denied') pulseUnavailable();
  });
}

function subscribeRoom() {
  if (!roomRef) return;
  if (unsub) { unsub(); unsub = null; }
  // includeMetadataChanges lets us tell a real server delivery from a cache replay —
  // without it, re-attaching a listener always looks "healthy" even when the
  // underlying connection is dead, which is what let phones sit on stale rounds.
  unsub = onSnapshot(roomRef, { includeMetadataChanges: true }, (snap) => {
    if (!snap.exists()) {
      if (snap.metadata.fromCache) return; // offline cache miss, not a closed room
      toast('The room was closed.');
      leaveRoom(false);
      return;
    }
    applyRoom(snap.data(), !snap.metadata.fromCache);
  }, (err) => {
    console.error(err);
    setTimeout(() => resubscribe(true), 1500); // stream errored — quietly reconnect
  });
}

function resubscribe(force = false) {
  if (!roomRef) return;
  if (!force && Date.now() - lastResubAt < 4000) return; // don't thrash
  lastResubAt = Date.now();
  subscribeRoom();
  subscribePulse();
}

// Rung 2 of the recovery ladder: bypass the stream entirely and read the room
// straight off the server.
async function pullFromServer(force = false) {
  if (!roomRef || pulling) return;
  if (!force && Date.now() - lastPullAt < 5000) return;
  lastPullAt = Date.now();
  pulling = true;
  try {
    const snap = await withTimeout(getDocFromServer(roomRef), 6000);
    if (snap.exists()) applyRoom(snap.data(), true);
    // A phone with no clock reading yet cannot time the round at all, so chase the
    // heartbeat too rather than wait for the next one to be broadcast.
    if (!clockReady() && pulseRef && pulseMode === 'doc') {
      const ps = await withTimeout(getDocFromServer(pulseRef), 6000);
      if (ps.exists()) applyPulse(ps.data(), true);
    }
  } catch { /* still wedged — the next rung handles it */ }
  finally { pulling = false; }
}

// Rung 3: tear the whole transport down and build it again. This is the one that
// actually cures a jammed iOS Safari long-poll; re-attaching listeners does not.
async function hardReset() {
  if (!roomRef || resetting) return;
  resetting = true;
  try {
    if (unsub) { unsub(); unsub = null; }
    if (unsubPulse) { unsubPulse(); unsubPulse = null; }
    await withTimeout(disableNetwork(db), 4000);
    await withTimeout(enableNetwork(db), 4000);
    subscribeRoom();
    subscribePulse();
    await pullFromServer(true);
  } catch { /* try again on the next cycle */ }
  finally { setTimeout(() => { resetting = false; }, 8000); }
}

// Heartbeat duty, in preference order: the host first, everyone else next, and the
// guesser dead last — their phone is face down and locked mid-round, where browsers
// freeze timers. Stable ordering matters; see shouldPulse.
function pulseCandidates() {
  if (!room?.players) return [];
  const ids = Object.keys(room.players).sort();
  const guesser = room.round?.guesserId;
  const host = room.hostId;
  const head = (host && host !== guesser && ids.includes(host)) ? [host] : [];
  const tail = (guesser && ids.includes(guesser)) ? [guesser] : [];
  const middle = ids.filter((id) => !head.includes(id) && !tail.includes(id));
  return [...head, ...middle, ...tail];
}

// Exactly one phone should be beating at a time. The preferred candidate always does;
// a backup steps in only after the beat has been missing for a while, and then KEEPS
// it (it can see its own id in `by`). Without that stickiness the backups would each
// beat once, fall silent, and the room would flap between bursts and dead air —
// which every other phone would read as its own connection breaking.
function shouldPulse() {
  if (isTV || !room) return false;
  const list = pulseCandidates();
  const rank = list.indexOf(playerId);
  if (rank < 0) return false;
  if (rank === 0) return true;
  if (lastPulseBy === playerId) return true;
  const silence = Date.now() - lastPulseSeenAt;
  const leaderRank = list.indexOf(lastPulseBy);
  const leaderAlive = leaderRank >= 0 && leaderRank < rank && silence < TAKEOVER_MS;
  return !leaderAlive && silence >= rank * TAKEOVER_MS;
}

async function writePulse(force = false) {
  if (!roomRef || isTV) return;
  if (!force && Date.now() - lastPulseWrite < PULSE_MS - 400) return;
  lastPulseWrite = Date.now();
  if (pulseMode === 'doc' && pulseRef) {
    try {
      await setDoc(pulseRef, {
        at: serverTimestamp(), by: playerId, code: roomCode,
        expiresAt: new Date(Date.now() + ROOM_TTL_MS), // reaped by the same TTL policy
      });
      return;
    } catch (e) {
      if (e?.code !== 'permission-denied') return; // transient — just beat again later
      pulseUnavailable();
    }
  }
  try {
    await updateDoc(roomRef, { pulseAt: serverTimestamp(), pulseBy: playerId });
  } catch { /* fine */ }
}

function healthCheck() {
  if (!roomRef) return;

  if (shouldPulse()) writePulse();

  const stale = Date.now() - lastFreshAt;
  if (stale > STALE_RESET_MS) hardReset();
  else if (stale > STALE_PULL_MS) pullFromServer();
  else if (stale > STALE_RESUB_MS) resubscribe(true);
  setConnBadge(stale > STALE_RESUB_MS);

  // It's your turn and your phone has been sitting there — keep nudging until you tap
  // Ready, but give up after ~40s so a phone left on the table doesn't buzz all night
  // (by then the scorer already has the "skip the guesser" button).
  if (room?.state === 'intro' && isGuesser() && !isTV
      && nudgeCount < 8 && Date.now() - nudgedAt > 5000) {
    nudgedAt = Date.now();
    nudgeCount += 1;
    buzz([70, 60, 70]);
  }
}

function enterRoom(code) {
  roomCode = code;
  roomRef = doc(db, 'rooms', code);
  pulseRef = doc(db, 'pulses', code);
  if (!isTV) localStorage.setItem('nextup_room', code);
  seenReactionTs = -1;
  const now = Date.now();
  lastFreshAt = now;
  lastPulseSeenAt = now;
  lastPulseWrite = 0;
  lastPulseServerMs = 0;
  lastPulseBy = null;
  clockSamples = [];
  clockOffset = null;
  subscribeRoom();
  subscribePulse();
  // One immediate heartbeat so this phone gets a clock reading right away instead of
  // waiting on someone else's — the round cannot be timed accurately until it has one.
  if (!isTV) writePulse(true);
  if (healthInterval) clearInterval(healthInterval);
  healthInterval = setInterval(healthCheck, HEALTH_MS);
}

async function leaveRoom(removeSelf = true) {
  if (unsub) { unsub(); unsub = null; }
  if (removeSelf && roomRef && room && !isTV) {
    try {
      if (isHost() && Object.keys(room.players || {}).length === 1) {
        // last one out closes the room — and its heartbeat, so codes are freed
        await deleteDoc(roomRef);
        if (pulseRef) deleteDoc(pulseRef).catch(() => {});
      } else {
        const updates = { [`players.${playerId}`]: deleteField() };
        const remaining = Object.keys(room.players).filter((id) => id !== playerId);
        // Hand off host role if the host leaves
        if (isHost() && remaining.length) updates.hostId = remaining[0];
        updates.upQueue = (room.upQueue || []).filter((id) => id !== playerId);

        // Leaving mid-game must never strand the room:
        if (room.state !== 'lobby' && remaining.length === 1) {
          // only one player left — game can't continue
          updates.state = 'gameover';
          updates.round = null;
        } else if (room.round && ['intro', 'playing', 'unmask', 'summary'].includes(room.state)) {
          const r = room.round;
          let guesserId = r.guesserId;
          if (r.guesserId === playerId) {
            if (room.state === 'playing') {
              // the person guessing walked out mid-round — wrap the round up
              updates.state = 'summary';
            } else if (room.state === 'unmask') {
              updates.state = 'summary'; // imposter escapes by default
              if (r.imposterId) updates[`players.${r.imposterId}.score`] = increment(2);
            } else if (room.state === 'intro') {
              const pool = remaining.filter((id) => id !== r.scorerId);
              guesserId = pickRandom(pool.length ? pool : remaining);
              updates['round.guesserId'] = guesserId;
            }
          }
          if (r.scorerId === playerId) {
            // hand the scoring buttons to someone else
            const pool = remaining.filter((id) => id !== guesserId);
            updates['round.scorerId'] = pickRandom(pool.length ? pool : remaining);
          }
        }
        await updateDoc(roomRef, updates);
      }
    } catch { /* best effort */ }
  }
  if (unsubPulse) { unsubPulse(); unsubPulse = null; }
  if (healthInterval) { clearInterval(healthInterval); healthInterval = null; }
  setConnBadge(false);
  roomCode = null; roomRef = null; pulseRef = null; room = null;
  roundAnchor = null; pauseStartLocal = null;
  syncedAnchor = false; prevKey = null; lastRenderSig = null;
  clockSamples = []; clockOffset = null;
  lastPulseServerMs = 0; lastPulseBy = null;
  if (isTV) { isTV = false; document.body.classList.remove('tv'); }
  localStorage.removeItem('nextup_room');
  stopTimer();
  keepAwake(false);
  showScreen('screen-home');
}

// ---------------------------------------------------------------- assignments
function balancedTeams(ids) {
  const red = (room.teams?.red || []).filter((id) => ids.includes(id));
  const blue = (room.teams?.blue || []).filter((id) => ids.includes(id));
  const unassigned = ids.filter((id) => !red.includes(id) && !blue.includes(id));
  for (const id of shuffle(unassigned)) {
    (red.length <= blue.length ? red : blue).push(id);
  }
  return { red, blue };
}

function nextRoundAssignments() {
  const ids = Object.keys(room.players);
  let teams = null;
  let queue = (room.upQueue || []).filter((id) => ids.includes(id));

  if (gameMode() === 'teams') {
    teams = balancedTeams(ids);
    if (queue.length === 0) {
      // new cycle: alternate red / blue so turns swap between teams
      const r = shuffle(teams.red), b = shuffle(teams.blue);
      queue = [];
      for (let i = 0; i < Math.max(r.length, b.length); i++) {
        if (r[i]) queue.push(r[i]);
        if (b[i]) queue.push(b[i]);
      }
    }
  } else if (queue.length === 0) {
    queue = shuffle(ids); // new cycle: everyone goes once
  }

  const guesserId = queue[0];
  queue = queue.slice(1);

  let scorerPool;
  if (teams) {
    const gTeam = teams.red.includes(guesserId) ? 'red' : 'blue';
    const opposite = gTeam === 'red' ? teams.blue : teams.red;
    scorerPool = opposite.length ? opposite : ids.filter((id) => id !== guesserId);
  } else {
    scorerPool = ids.filter((id) => id !== guesserId);
  }
  const scorerId = pickRandom(scorerPool);

  // imposter mode: pick a saboteur among the clue-givers (needs 2+ so they can hide)
  let imposterId = null;
  if (gameMode() === 'imposter') {
    const pool = ids.filter((id) => id !== guesserId && id !== scorerId);
    if (pool.length >= 2) imposterId = pickRandom(pool);
  }
  return { guesserId, scorerId, queue, teams, imposterId };
}

function targetReached() {
  const target = room.settings?.targetScore || 0;
  if (!target || gameMode() === 'escalation') return null;
  if (gameMode() === 'teams') {
    for (const t of ['red', 'blue']) {
      if ((room.teamScores?.[t] || 0) >= target) return TEAM_META[t].emoji + ' ' + teamLabel(t);
    }
    return null;
  }
  const winner = Object.entries(room.players || {}).find(([, p]) => (p.score || 0) >= target);
  return winner ? nameOf(winner[0]) : null;
}

function escalationDone() {
  return gameMode() === 'escalation' && (room.escalation?.phase || 1) > 3;
}

// ---------------------------------------------------------------- game flow
async function startGame() {
  if (!isHost()) return;
  const ids = Object.keys(room.players || {});
  const mode = gameMode();
  if (ids.length < 2) return toast('You need at least 2 players!');
  if (mode === 'teams' && ids.length < 4) return toast('Teams mode needs at least 4 players!');
  if (mode === 'imposter' && ids.length < 4) return toast('Imposter mode needs at least 4 players!');
  if (mode !== 'taboo' && room.settings.deck === 'custom' && (room.customWords || []).length < 10) {
    return toast('Add at least 10 custom words first!');
  }

  const updates = {
    state: 'intro',
    roundNum: 1,
    history: [],
    // usedWords deliberately NOT reset — no repeat questions across games
  };

  if (mode === 'escalation') {
    const pool = shuffle(deckWords()).slice(0, 30);
    updates.escalation = { pool, phase: 1, remaining: pool };
  } else {
    updates.escalation = deleteField();
  }
  if (mode === 'teams') updates.teamScores = { red: 0, blue: 0 };
  else { updates.teams = deleteField(); updates.teamScores = deleteField(); }

  // teams must exist before assignments compute — stage them locally
  if (mode === 'teams') {
    const t = balancedTeams(shuffle(ids));
    room.teams = t; // local staging so nextRoundAssignments sees it
    updates.teams = t;
  }
  room.upQueue = [];
  const { guesserId, scorerId, queue, imposterId } = nextRoundAssignments();
  updates.upQueue = queue;
  const words = mode === 'escalation'
    ? shuffle(updates.escalation.remaining)
    : buildRoundWords(room.usedWords);
  updates.round = makeRound(guesserId, scorerId, words, imposterId);

  try { await updateDoc(roomRef, updates); }
  catch (e) { console.error(e); toast('Could not start the game.'); }
}

async function guesserReady() {
  const secs = room.settings.roundSeconds || 60;
  // startsAt/endsAt are in SERVER time, so every phone converts them to its own clock
  // and lands on the same instant. `synced` records whether this phone actually had a
  // server clock reading — if it didn't, the numbers are just its own local clock and
  // the other phones must not trust them.
  const startsAt = serverNow() + COUNTDOWN_MS;
  try {
    await updateDoc(roomRef, {
      state: 'playing',
      'round.startsAt': startsAt,
      'round.endsAt': startsAt + secs * 1000,
      'round.synced': clockReady(),
      'round.pausedAt': null,
    });
  } catch (e) { console.error(e); toast('Something went wrong — try again.'); }
}

// Everything that must be written when a round finishes (history entry, escalation advance)
function roundEndUpdates(extraEntry, finalBonus, finalMaxStreak) {
  const r = room.round;
  const results = extraEntry ? [...(r.results || []), extraEntry] : (r.results || []);
  const correct = results.filter((x) => x.correct).length;
  const fastest = results
    .filter((x) => x.correct && x.ms != null && x.ms > 400)
    .sort((a, b) => a.ms - b.ms)[0] || null;
  const entry = {
    round: room.roundNum || 1,
    guesserId: r.guesserId,
    correct,
    skips: results.length - correct,
    bonus: finalBonus != null ? finalBonus : (r.bonus || 0),
    maxStreak: finalMaxStreak != null ? finalMaxStreak : (r.maxStreak || 0),
    fastest: fastest ? { word: fastest.word, ms: fastest.ms } : null,
    golden: results.some((x) => x.golden && x.correct),
  };
  // imposter rounds go to the unmask screen before the summary
  const nextState = (gameMode() === 'imposter' && r.imposterId) ? 'unmask' : 'summary';
  const updates = { state: nextState, history: arrayUnion(entry) };

  if (gameMode() === 'escalation' && room.escalation) {
    const guessed = new Set(results.filter((x) => x.correct).map((x) => x.word));
    let remaining = (room.escalation.remaining || []).filter((w) => !guessed.has(w));
    let phase = room.escalation.phase || 1;
    if (remaining.length === 0) {
      phase += 1;
      if (phase <= 3) remaining = shuffle(room.escalation.pool);
    }
    updates.escalation = { pool: room.escalation.pool, phase, remaining };
  }
  return updates;
}

let scoreTapLock = false;
async function scoreWord(correct, buzzed = false) {
  if (!room || room.state !== 'playing' || !isScorer()) return;
  if (room.round.paused) return;
  if (!roundAnchor || Date.now() - roundAnchor < COUNTDOWN_MS) return; // still counting down
  if (scoreTapLock) return;
  scoreTapLock = true;
  setTimeout(() => { scoreTapLock = false; }, 350); // debounce double taps

  const r = room.round;
  const word = r.words[r.index];
  if (!word) return;
  const golden = word === r.goldenWord;
  const newStreak = correct ? (r.streak || 0) + 1 : 0;
  const milestone = correct && newStreak >= 3 && newStreak % 3 === 0; // +1 at 3, 6, 9…
  const pts = correct ? (golden ? 2 : 1) + (milestone ? 1 : 0) : 0;
  const penalty = !correct && (room.settings?.skipPenalty || 0) ? 1 : 0;
  const ms = wordShownAt ? Date.now() - wordShownAt : null;
  wordShownAt = Date.now();

  if (correct) { golden ? sndGolden() : sndCorrect(); }
  else if (buzzed) { sndTabooBuzz(); }
  else { sndWrong(); }
  buzz(correct ? (golden ? [40, 40, 80] : 30) : 15);

  const entry = { word, correct, golden, ms, buzzed };
  const newMaxStreak = Math.max(r.maxStreak || 0, newStreak);
  const updates = {
    'round.index': increment(1),
    'round.results': arrayUnion(entry),
    'round.streak': newStreak,
    'round.maxStreak': newMaxStreak,
  };
  if (milestone) updates['round.bonus'] = increment(1);
  if (gameMode() !== 'escalation') updates.usedWords = arrayUnion(word);
  if (pts || penalty) {
    const delta = pts - penalty;
    updates[`players.${r.guesserId}.score`] = increment(delta);
    if (gameMode() === 'teams') {
      const t = teamOf(r.guesserId);
      if (t) updates[`teamScores.${t}`] = increment(delta);
    }
  }
  // Ran out of words? End the round early.
  if (r.index + 1 >= r.words.length) {
    Object.assign(updates, roundEndUpdates(entry, (r.bonus || 0) + (milestone ? 1 : 0), newMaxStreak));
  }
  try { await updateDoc(roomRef, updates); } catch (e) { console.error(e); }
}

async function endRoundByTimer() {
  if (isTV) return; // the TV watches; players' phones control the game
  if (!room || room.state !== 'playing') return;
  try { await updateDoc(roomRef, roundEndUpdates(null)); }
  catch { /* someone else got it */ }
}

// ---------------------------------------------------------------- imposter unmask
async function pickImposter(suspectId) {
  if (!isGuesser() || room.state !== 'unmask') return;
  const right = suspectId === room.round.imposterId;
  const updates = { state: 'summary', 'round.imposterGuessId': suspectId };
  updates[`players.${right ? playerId : room.round.imposterId}.score`] = increment(2);
  try { await updateDoc(roomRef, updates); } catch (e) { console.error(e); }
}

async function skipUnmask() {
  if (!isScorer() && !isHost()) return;
  if (room.state !== 'unmask') return;
  const updates = { state: 'summary' };
  if (room.round?.imposterId) updates[`players.${room.round.imposterId}.score`] = increment(2);
  try { await updateDoc(roomRef, updates); } catch (e) { console.error(e); }
}

// ---------------------------------------------------------------- pause
async function setPaused(paused) {
  if (!isScorer() && !isHost()) return;
  if (!room || room.state !== 'playing') return;
  const r = room.round || {};
  const updates = { 'round.paused': paused };
  if (paused) {
    updates['round.pausedAt'] = serverNow();
  } else if (r.pausedAt) {
    // Resuming pushes the shared start time forward by however long we were paused,
    // so every phone recovers the same remaining time — no per-device bookkeeping.
    const held = Math.max(0, serverNow() - r.pausedAt);
    updates['round.startsAt'] = (r.startsAt || serverNow()) + held;
    updates['round.endsAt'] = (r.endsAt || serverNow()) + held;
    updates['round.pausedAt'] = null;
  }
  try { await updateDoc(roomRef, updates); } catch { /* fine */ }
}

async function nextRound() {
  if (!isScorer() && !isHost()) return;
  if (targetReached() || escalationDone()) {
    return updateDoc(roomRef, { state: 'gameover', round: null }).catch(console.error);
  }
  const { guesserId, scorerId, queue, teams, imposterId } = nextRoundAssignments();
  const words = gameMode() === 'escalation'
    ? shuffle(room.escalation?.remaining || [])
    : buildRoundWords(room.usedWords);
  const updates = {
    state: 'intro',
    roundNum: (room.roundNum || 1) + 1,
    upQueue: queue,
    round: makeRound(guesserId, scorerId, words, imposterId),
  };
  if (teams) updates.teams = teams;
  try { await updateDoc(roomRef, updates); }
  catch (e) { console.error(e); toast('Could not start the next round.'); }
}

async function endGame() {
  if (!isScorer() && !isHost()) return;
  try { await updateDoc(roomRef, { state: 'gameover', round: null }); }
  catch (e) { console.error(e); }
}

async function skipMissingGuesser() {
  if (!isScorer() && !isHost()) return;
  if (!room || room.state !== 'intro') return;
  const ids = Object.keys(room.players);
  const badGuesser = room.round.guesserId;
  const pool = ids.filter((id) => id !== badGuesser && id !== room.round.scorerId);
  if (!pool.length) return toast('No one else to pass to!');
  const newGuesser = pickRandom(pool);
  const updates = {
    'round.guesserId': newGuesser,
    upQueue: (room.upQueue || []).filter((id) => id !== newGuesser),
  };
  try { await updateDoc(roomRef, updates); toast('Skipped to a new guesser!'); }
  catch (e) { console.error(e); }
}

async function playAgain() {
  if (!isHost()) return;
  const updates = {
    state: 'lobby', round: null, roundNum: 0, upQueue: [], history: [],
    teams: deleteField(), teamScores: deleteField(), escalation: deleteField(),
    // usedWords deliberately kept — no repeat questions across games
  };
  for (const id of Object.keys(room.players)) updates[`players.${id}.score`] = 0;
  try { await updateDoc(roomRef, updates); }
  catch (e) { console.error(e); }
}

// ---------------------------------------------------------------- reactions
async function sendReaction(emoji) {
  if (Date.now() - lastReactionSent < 1000) return; // throttle
  lastReactionSent = Date.now();
  try {
    await updateDoc(roomRef, {
      lastReaction: { emoji, name: room.players?.[playerId]?.name || '', ts: Date.now() },
    });
  } catch { /* fine */ }
}

function spawnReaction(emoji, name) {
  const el = document.createElement('div');
  el.className = 'floating-reaction';
  el.innerHTML = `<span class="fr-emoji">${esc(emoji)}</span><span class="fr-name">${esc(name)}</span>`;
  el.style.left = (8 + Math.random() * 70) + 'vw';
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 2400);
}

// ---------------------------------------------------------------- timer loop
function stopTimer() {
  if (timerInterval) { clearInterval(timerInterval); timerInterval = null; }
  lastTickSecond = null;
}

function startTimerLoop() {
  stopTimer();
  timerInterval = setInterval(tick, 200);
  tick();
}

function tick() {
  if (!room || room.state !== 'playing' || !roundAnchor) { stopTimer(); return; }

  // paused: freeze the clock
  const pauseOverlay = $('pause-overlay');
  if (room.round?.paused) {
    if (!pauseStartLocal) pauseStartLocal = Date.now();
    ((isScorer() || isHost()) ? show : hide)($('btn-resume'));
    show(pauseOverlay);
    return;
  }
  if (pauseStartLocal) {
    // When the clocks are synced, resuming already moved the shared start time for
    // everyone; only the unsynced fallback has to patch up its own anchor.
    if (!syncedAnchor) roundAnchor += Date.now() - pauseStartLocal;
    pauseStartLocal = null;
  }
  hide(pauseOverlay);

  // Connection health is watched continuously by healthCheck(), in every state —
  // not just here, because the stream dies most often on the intro/summary screens.
  const elapsed = Date.now() - roundAnchor;
  const overlay = $('countdown-overlay');

  if (elapsed < COUNTDOWN_MS) {
    // 3-2-1 countdown
    const n = Math.ceil((COUNTDOWN_MS - elapsed) / 1000);
    $('countdown-num').textContent = n > 3 ? '3' : String(n);
    show(overlay);
    return;
  }
  if (!overlay.classList.contains('hidden')) {
    hide(overlay);
    if (!isGuesser()) sndStart();
    if (isScorer()) wordShownAt = Date.now();
  }

  const total = (room.settings.roundSeconds || 60) * 1000;
  const msLeft = Math.max(0, COUNTDOWN_MS + total - elapsed);
  const secLeft = Math.ceil(msLeft / 1000);

  const timerEl = $('play-timer');
  timerEl.textContent = String(Math.min(secLeft, Math.ceil(total / 1000)));
  timerEl.classList.toggle('low', secLeft <= 10);
  const bar = $('timebar');
  bar.style.width = `${(msLeft / total) * 100}%`;
  bar.classList.toggle('low', secLeft <= 10);

  // rising tension: soft pulse under 20s, heartbeat under 10s, sharp ticks last 5
  if (!isGuesser() && secLeft > 0 && secLeft !== lastTickSecond) {
    lastTickSecond = secLeft;
    if (secLeft <= 5) sndTick();
    else if (secLeft <= 10) sndHeart();
    else if (secLeft <= 20) sndPulse();
  }

  if (msLeft <= 0) {
    stopTimer();
    if (isGuesser()) buzz([200, 80, 200]); // face-down phone buzzes: round over, pick it up!
    else { sndBuzzer(); buzz([120, 60, 120]); }
    // ONLY the scorekeeper's device ends the round; everyone else is a late fallback
    // in case the scorekeeper dropped (their anchor starts no earlier than the
    // scorer's, so a fallback can never end a round prematurely).
    if (isScorer()) endRoundByTimer();
    else setTimeout(() => { if (room?.state === 'playing') endRoundByTimer(); }, 5000);
  }
}

// ---------------------------------------------------------------- rendering
// Recomputed on every render, so a phone that was asleep, offline or slow snaps to
// the round the rest of the party is actually in instead of starting its own.
function refreshAnchor() {
  if (room?.state !== 'playing') { roundAnchor = null; syncedAnchor = false; return; }
  const r = room.round || {};
  if (r.startsAt && r.synced) {
    // Hold the clock rather than guess. A phone that just woke up or reloaded has no
    // server-clock reading yet, and its own clock can be minutes off — guessing would
    // flash a wrong countdown, or instantly "time out" a round that just began. The
    // heartbeat lands within a couple of seconds and the timer starts at the right spot.
    roundAnchor = clockReady() ? toLocal(r.startsAt) - COUNTDOWN_MS : null;
    syncedAnchor = true;
  } else {
    // No shared clock available at all: time it from when we saw it, as before.
    if (roundAnchor == null || syncedAnchor) roundAnchor = Date.now();
    syncedAnchor = false;
  }
  // tick() stops itself while the anchor is unknown, so it has to be restarted here
  // once the clock arrives — nothing else is watching.
  if (roundAnchor != null && !timerInterval) startTimerLoop();
}

let lastRenderSig = null;

function render() {
  if (!room) return;

  // In fallback mode the heartbeat rewrites the room every few seconds. Redrawing the
  // whole screen on each one would flicker and fight the user's typing, so any update
  // that changes nothing the player can see is skipped.
  const { pulseAt, pulseBy, ...meaningful } = room;
  let sig = null;
  try { sig = JSON.stringify(meaningful); } catch { /* unstringifiable — always render */ }
  if (sig !== null && sig === lastRenderSig) { refreshAnchor(); return; }
  lastRenderSig = sig;

  // Keyed on the round as well as the state: a phone that missed a transition still
  // sees "new round" when summary→intro→summary lands as a single update.
  const key = `${room.state}:${room.roundNum || 0}`;
  const stateChanged = key !== prevKey;

  if (stateChanged) {
    clearTimeout(overrideTimer);
    hide($('btn-skip-guesser'));
    hide($('btn-skip-unmask'));
    prevStreak = 0;
    pauseStartLocal = null;
    roundAnchor = null;
  }
  refreshAnchor();

  switch (room.state) {
    case 'lobby': renderLobby(); break;
    case 'intro': renderIntro(stateChanged); break;
    case 'playing': renderPlaying(stateChanged); break;
    case 'unmask': renderUnmask(stateChanged); break;
    case 'summary': renderSummary(stateChanged); break;
    case 'gameover': renderGameOver(stateChanged); break;
    default: renderLobby();
  }

  // floating emoji reactions
  const rx = room.lastReaction;
  if (rx && rx.ts !== seenReactionTs) {
    if (seenReactionTs !== -1) spawnReaction(rx.emoji, rx.name);
    seenReactionTs = rx.ts;
  }

  if (stateChanged) {
    keepAwake(room.state === 'playing' || room.state === 'intro');
    if (room.state !== 'playing') stopTimer();
    // every device banks the used words so whoever hosts next won't repeat them
    if (room.state === 'summary' || room.state === 'gameover') rememberUsedWords(room.usedWords);
  }
  prevKey = `${room.state}:${room.roundNum || 0}`;
}

function renderLobby() {
  showScreen('screen-lobby');
  $('lobby-code').textContent = room.code;
  $('lobby-url').textContent = location.host;
  const joinUrl = `${location.origin}${location.pathname}?join=${room.code}`;
  const qr = $('qr-img');
  const qrSrc = `https://api.qrserver.com/v1/create-qr-code/?size=170x170&margin=8&data=${encodeURIComponent(joinUrl)}`;
  if (qr.dataset.src !== qrSrc) {
    qr.src = qrSrc;
    qr.dataset.src = qrSrc;
    // The QR comes from a third-party service — offline or if it ever goes away, hide
    // the block rather than leave a broken image next to the room code.
    qr.onerror = () => hide($('qr-wrap'));
    qr.onload = () => show($('qr-wrap'));
  }

  const ids = Object.keys(room.players || {}).sort(
    (a, b) => (room.players[a].joinedAt || 0) - (room.players[b].joinedAt || 0)
  );
  $('lobby-count').textContent = `(${ids.length})`;
  $('lobby-players').innerHTML = ids.map((id) => {
    const p = room.players[id];
    return `<li><span>${esc(p.avatar || '🙂')} ${esc(p.name)}</span>
      ${id === room.hostId ? '<span class="host-tag">HOST</span>' : ''}
      ${id === playerId ? '<span class="you-tag">YOU</span>' : ''}</li>`;
  }).join('');

  const s = room.settings || {};
  if (s.crew) localStorage.setItem('nextup_crew', s.crew);

  if (isHost() && !isTV) {
    show($('lobby-settings')); hide($('lobby-settings-view'));
    show($('btn-start')); hide($('lobby-wait-msg'));
    $('mode-select').value = s.mode || 'classic';
    $('deck-select').value = s.deck || 'mix';
    $('time-select').value = String(s.roundSeconds || 60);
    $('target-select').value = String(s.targetScore || 0);
    $('penalty-select').value = String(s.skipPenalty || 0);
    if (document.activeElement !== $('crew-input')) $('crew-input').value = s.crew || '';
    if (document.activeElement !== $('teamname-red')) $('teamname-red').value = s.teamNames?.red || '';
    if (document.activeElement !== $('teamname-blue')) $('teamname-blue').value = s.teamNames?.blue || '';

    (s.mode === 'escalation' ? hide : show)($('target-block'));
    (s.mode === 'teams' ? show : hide)($('teamnames-block'));
    (s.mode === 'taboo' ? hide : show)($('deck-block'));
    const customOn = s.deck === 'custom' && s.mode !== 'taboo';
    (customOn ? show : hide)($('custom-deck-block'));
    if (customOn) {
      const ta = $('custom-words');
      if (document.activeElement !== ta && !ta.value) {
        ta.value = (room.customWords || []).join('\n') || localStorage.getItem('nextup_customwords') || '';
      }
      $('custom-count').textContent = `${(room.customWords || []).length} words (10 minimum)`;
    }
    const minPlayers = (s.mode === 'teams' || s.mode === 'imposter') ? 4 : 2;
    $('btn-start').disabled = ids.length < minPlayers;
    $('btn-start').textContent = ids.length < minPlayers
      ? `🚀 Start Game (need ${minPlayers}+ players)` : '🚀 Start Game';
  } else {
    hide($('lobby-settings')); show($('lobby-settings-view'));
    hide($('btn-start'));
    (isTV ? hide : show)($('lobby-wait-msg'));
    const modeLabel = {
      classic: '🎯 Classic', teams: '🔴🔵 Teams', escalation: '🎭 Escalation',
      imposter: '🕵️ Imposter', taboo: '🚫 Taboo',
    }[s.mode || 'classic'];
    const deckPart = s.mode === 'taboo' ? 'built-in Taboo deck'
      : s.deck === 'custom' ? `✏️ Custom Deck (${(room.customWords || []).length} words)` : deckLabel();
    const targetPart = (s.targetScore && s.mode !== 'escalation') ? ` · first to ${s.targetScore}` : '';
    $('settings-summary').textContent = `${modeLabel} · ${deckPart} · ${s.roundSeconds || 60}s rounds${targetPart}`;
  }
  (isTV ? hide : show)($('btn-leave-lobby'));
}

function renderIntro(stateChanged) {
  showScreen('screen-intro');
  $('intro-round').textContent = `ROUND ${room.roundNum || 1}`;
  $('intro-guesser').textContent = nameOf(room.round.guesserId);
  $('intro-scorer').textContent = nameOf(room.round.scorerId);

  if (gameMode() === 'escalation' && room.escalation) {
    const ph = PHASES[room.escalation.phase] || PHASES[1];
    show($('intro-phase'));
    $('intro-phase').innerHTML = `PHASE ${room.escalation.phase} · ${ph.name}<small>${esc(ph.rule)}</small>`;
  } else hide($('intro-phase'));

  if (gameMode() === 'teams') {
    const t = teamOf(room.round.guesserId);
    const other = t === 'red' ? 'blue' : 'red';
    $('intro-guesser-sub').textContent = `is guessing for ${teamLabel(t)}!`;
    show($('intro-team-hint'));
    $('intro-team-hint').textContent =
      `${TEAM_META[t]?.emoji} ${teamLabel(t)} shouts clues — ${TEAM_META[other]?.emoji} ${teamLabel(other)} stays quiet! 🤫`;
  } else {
    $('intro-guesser-sub').textContent = 'is guessing!';
    hide($('intro-team-hint'));
  }

  const modeHint = $('intro-mode-hint');
  if (gameMode() === 'imposter' && room.round.imposterId) {
    show(modeHint);
    modeHint.textContent = '🕵️ One clue-giver secretly sees a DECOY word this round…';
  } else if (gameMode() === 'taboo') {
    show(modeHint);
    modeHint.textContent = '🚫 Each word has 3 forbidden clues — the scorekeeper buzzes violations!';
  } else hide(modeHint);

  if (isGuesser()) {
    show($('intro-guesser-panel')); hide($('intro-wait-msg'));
  } else {
    hide($('intro-guesser-panel')); show($('intro-wait-msg'));
    $('intro-wait-msg').textContent =
      `Waiting for ${nameOf(room.round.guesserId)} to put their phone down…`;
  }

  if (stateChanged) {
    announce(`Round ${room.roundNum || 1}! ${plainName(room.round.guesserId)}, you're up! ${plainName(room.round.scorerId)} keeps score.`);
    // It's your turn — make sure the phone in your pocket says so.
    nudgedAt = Date.now();
    nudgeCount = 0;
    if (isGuesser() && !isTV) { buzz([90, 70, 90, 70, 160]); sndStart(); }
    // If the guesser vanished (phone died, walked off), let the scorer/host skip them
    clearTimeout(overrideTimer);
    overrideTimer = setTimeout(() => {
      if (room?.state === 'intro' && !isGuesser() && (isScorer() || isHost()) && !isTV) {
        show($('btn-skip-guesser'));
      }
    }, 15000);
  }
}

function renderPlaying(stateChanged) {
  showScreen('screen-play');
  const r = room.round;

  if (isGuesser()) {
    show($('play-guesser')); hide($('play-clue'));
  } else {
    hide($('play-guesser')); show($('play-clue'));
    $('word-deck').textContent = deckLabel().replace(/^\S+\s/, ''); // drop emoji

    const realWord = r.words[r.index];
    let displayWord = realWord || '🎉 Deck cleared!';
    if (isTV) {
      // the guesser can SEE the TV — never show the word there
      displayWord = `🎤 ${plainName(r.guesserId)} is guessing!`;
    } else if (isImposter() && r.decoyWords) {
      displayWord = r.decoyWords[r.index] || displayWord;
    }
    $('word-text').textContent = displayWord;

    const golden = !isTV && !isImposter() && realWord === r.goldenWord;
    $('word-card').classList.toggle('golden', golden);
    (golden ? show : hide)($('golden-tag'));

    (isImposter() ? show : hide)($('imposter-banner'));

    // taboo: forbidden clue words under the word (real word's list — imposter sees decoy's)
    const tabooEl = $('taboo-list');
    if (gameMode() === 'taboo' && !isTV && realWord && TABOO_MAP[realWord]) {
      show(tabooEl);
      tabooEl.innerHTML = `DON'T SAY: ${TABOO_MAP[realWord].map(esc).join(' · ')}`;
    } else hide(tabooEl);

    const got = (r.results || []).filter((x) => x.correct).length;
    const streakBit = (r.streak || 0) >= 2 ? `  🔥${r.streak}` : '';
    $('play-tally').textContent = (got ? `✓ ${got}` : '') + streakBit;

    // streak milestone celebration on all clue screens
    if ((r.streak || 0) !== prevStreak) {
      if ((r.streak || 0) >= 3 && r.streak % 3 === 0) {
        sndStreak(r.streak);
        confettiBurst(35, 1600);
      }
      prevStreak = r.streak || 0;
    }

    if (gameMode() === 'escalation' && room.escalation) {
      const ph = PHASES[room.escalation.phase] || PHASES[1];
      show($('play-phase'));
      $('play-phase').textContent = `PHASE ${room.escalation.phase}: ${ph.name}`;
    } else hide($('play-phase'));

    ((isScorer() || isHost()) && !isTV ? show : hide)($('btn-pause'));

    if (isScorer() && !isTV) {
      show($('scorer-buttons')); hide($('reaction-bar'));
      (gameMode() === 'taboo' ? show : hide)($('btn-buzz'));
      $('clue-hint').textContent = gameMode() === 'taboo'
        ? 'Tap ✓ when they get it, 🔔 for forbidden words, ✗ to skip!'
        : 'Tap when they get it or give up!';
    } else {
      hide($('scorer-buttons'));
      (isTV ? hide : show)($('reaction-bar'));
      if (isTV) {
        $('clue-hint').textContent = 'Shout clues — don\'t say the word!';
      } else if (gameMode() === 'teams') {
        const myT = teamOf(playerId);
        const gT = teamOf(r.guesserId);
        $('clue-hint').textContent = myT === gT
          ? `Shout clues to ${nameOf(r.guesserId)} — don't say the word!`
          : `🤫 Other team's turn — stay quiet and enjoy!`;
      } else if (gameMode() === 'escalation' && room.escalation) {
        $('clue-hint').textContent = (PHASES[room.escalation.phase] || PHASES[1]).rule;
      } else {
        $('clue-hint').textContent = `Shout clues to ${nameOf(r.guesserId)} — don't say the word!`;
      }
    }
  }
  if (stateChanged || !timerInterval) startTimerLoop();
}

function renderUnmask(stateChanged) {
  showScreen('screen-unmask');
  const r = room.round || {};
  $('unmask-sub').textContent =
    `${nameOf(r.guesserId)} — one of your clue-givers was seeing a decoy word! Catch them for +2 (guess wrong and THEY get +2).`;

  if (isGuesser()) {
    show($('unmask-choices')); hide($('unmask-wait-msg'));
    const candidates = Object.keys(room.players)
      .filter((id) => id !== r.guesserId && id !== r.scorerId);
    // esc() the id too: player ids are map keys written by other devices, so they are
    // not automatically safe to drop into an attribute.
    $('unmask-choices').innerHTML = candidates.map((id) =>
      `<button class="btn btn-secondary unmask-btn" data-id="${esc(id)}">${esc(nameOf(id))}</button>`
    ).join('');
    for (const b of document.querySelectorAll('.unmask-btn')) {
      b.addEventListener('click', () => pickImposter(b.dataset.id));
    }
  } else {
    hide($('unmask-choices')); show($('unmask-wait-msg'));
    $('unmask-wait-msg').textContent = `${nameOf(r.guesserId)} is deciding…`;
  }

  if (stateChanged) {
    clearTimeout(overrideTimer);
    overrideTimer = setTimeout(() => {
      if (room?.state === 'unmask' && !isGuesser() && (isScorer() || isHost()) && !isTV) {
        show($('btn-skip-unmask'));
      }
    }, 20000);
  }
}

function renderSummary(stateChanged) {
  showScreen('screen-summary');
  const r = room.round || { results: [] };
  const results = r.results || [];
  const got = results.filter((x) => x.correct).length;
  const bonus = r.bonus || 0;
  $('summary-round').textContent = `ROUND ${room.roundNum || 1} OVER`;
  $('summary-headline').innerHTML =
    `🎤 ${esc(nameOf(r.guesserId))} got <span style="color:var(--green)">${got}</span> right!` +
    (bonus ? ` <span style="color:var(--accent)">+${bonus} 🔥 bonus</span>` : '');

  // imposter reveal
  const impLine = $('summary-imposter-line');
  if (r.imposterId) {
    show(impLine);
    const caught = r.imposterGuessId === r.imposterId;
    impLine.textContent = caught
      ? `🕵️ ${nameOf(r.imposterId)} was the imposter — CAUGHT! +2 for ${nameOf(r.guesserId)}`
      : `🕵️ ${nameOf(r.imposterId)} was the imposter — ESCAPED! +2 for them`;
  } else hide(impLine);

  // escalation progress line
  if (gameMode() === 'escalation' && room.escalation) {
    show($('summary-esc-line'));
    const e = room.escalation;
    $('summary-esc-line').textContent = e.phase > 3
      ? '🎭 All 3 phases complete!'
      : `🎭 ${e.remaining.length} word${e.remaining.length === 1 ? '' : 's'} left in Phase ${e.phase} (${(PHASES[e.phase] || {}).name})`;
  } else hide($('summary-esc-line'));

  renderTeamLine($('summary-team-line'));

  $('summary-words').innerHTML = results.length
    ? results.map((x) => {
        const mark = x.correct ? '✓' : (x.buzzed ? '🔔' : '✗');
        const goldBit = x.golden ? ' ✨' : '';
        const msBit = (x.correct && x.ms != null && x.ms > 400) ? ` <small class="ms-bit">${(x.ms / 1000).toFixed(1)}s</small>` : '';
        return `<li><span>${esc(x.word)}${goldBit}${msBit}</span><span class="${x.correct ? 'res-ok' : 'res-no'}">${mark}</span></li>`;
      }).join('')
    : '<li><span>No words were scored this round.</span><span></span></li>';

  renderScoreList($('summary-scores'));

  const done = targetReached() || escalationDone();
  $('btn-next-round').textContent = done ? '🏆 Final Results' : '⏭ Next Round';
  if (done && stateChanged) {
    const who = targetReached();
    if (who) toast(`🏆 ${who} hit ${room.settings.targetScore}!`);
  }

  if (isScorer() && !isTV) {
    show($('summary-scorer-panel')); hide($('summary-wait-msg'));
  } else {
    hide($('summary-scorer-panel')); show($('summary-wait-msg'));
    $('summary-wait-msg').textContent = `${nameOf(r.scorerId)} chooses what happens next…`;
    // scorer vanished? host can take over after a wait
    if (stateChanged && !isTV) {
      clearTimeout(overrideTimer);
      overrideTimer = setTimeout(() => {
        if (room?.state === 'summary' && isHost() && !isScorer()) {
          show($('summary-scorer-panel'));
          $('summary-wait-msg').textContent = 'Scorekeeper missing? You can continue as host:';
        }
      }, 15000);
    }
  }
}

function renderGameOver(stateChanged) {
  showScreen('screen-gameover');

  // headline
  let headline = '';
  if (gameMode() === 'teams') {
    const rs = room.teamScores?.red || 0, bs = room.teamScores?.blue || 0;
    headline = rs === bs ? "🤝 It's a tie!"
      : rs > bs ? `🔴 ${teamLabel('red')} wins!` : `🔵 ${teamLabel('blue')} wins!`;
  } else {
    const top = Object.entries(room.players || {}).sort((a, b) => (b[1].score || 0) - (a[1].score || 0))[0];
    if (top && (top[1].score || 0) > 0) headline = `${nameOf(top[0])} wins!`;
  }
  $('gameover-headline').textContent = headline;
  renderTeamLine($('gameover-team-line'));

  renderScoreList($('final-scores'));
  renderAwards();

  if (isHost() && !isTV) { show($('btn-play-again')); hide($('gameover-wait-msg')); }
  else { hide($('btn-play-again')); (isTV ? hide : show)($('gameover-wait-msg')); }
  (isTV ? hide : show)($('btn-leave-game'));

  if (stateChanged) {
    confettiBurst(160, 3200);
    sndFanfare();
    buzz([80, 40, 80, 40, 160]);
    if (headline) announce(`Game over! ${headline.replace(/[^\w\s!']/g, '').trim()}`);
    updateStatsAfterGame();
    writeCrewResults();
  }
}

function renderTeamLine(el) {
  if (gameMode() !== 'teams' || !room.teamScores) { hide(el); return; }
  show(el);
  el.innerHTML =
    `<span class="team-chip red">🔴 ${esc(teamLabel('red'))} <b>${room.teamScores.red || 0}</b></span>` +
    `<span class="team-chip blue">🔵 ${esc(teamLabel('blue'))} <b>${room.teamScores.blue || 0}</b></span>`;
}

function renderScoreList(el) {
  const entries = Object.entries(room.players || {})
    .sort((a, b) => (b[1].score || 0) - (a[1].score || 0));
  el.innerHTML = entries.map(([id, p], i) => {
    const medal = i === 0 ? '🥇 ' : i === 1 ? '🥈 ' : i === 2 ? '🥉 ' : '';
    const teamDot = gameMode() === 'teams' ? (teamOf(id) === 'red' ? '🔴' : teamOf(id) === 'blue' ? '🔵' : '') : '';
    return `<li><span>${medal}${esc(p.avatar || '🙂')} ${esc(p.name)}${id === playerId ? ' (you)' : ''} ${teamDot}</span>
      <span class="pts">${p.score || 0}</span></li>`;
  }).join('');
}

function dedupedHistory() {
  const byRound = {};
  for (const e of room.history || []) byRound[e.round] = e;
  return Object.values(byRound);
}

function renderAwards() {
  const H = dedupedHistory();
  const awards = [];

  const fastest = H.filter((e) => e.fastest).sort((a, b) => a.fastest.ms - b.fastest.ms)[0];
  if (fastest) awards.push({ emoji: '⚡', title: 'Speed Demon', who: fastest.guesserId, detail: `"${fastest.fastest.word}" in ${(fastest.fastest.ms / 1000).toFixed(1)}s` });

  const hot = H.filter((e) => (e.maxStreak || 0) >= 3).sort((a, b) => b.maxStreak - a.maxStreak)[0];
  if (hot) awards.push({ emoji: '🔥', title: 'On Fire', who: hot.guesserId, detail: `${hot.maxStreak} in a row` });

  const best = H.slice().sort((a, b) => (b.correct || 0) - (a.correct || 0))[0];
  if (best && best.correct > 0) awards.push({ emoji: '🎯', title: 'Sharpshooter', who: best.guesserId, detail: `${best.correct} in one round` });

  const goldCounts = {};
  for (const e of H) if (e.golden) goldCounts[e.guesserId] = (goldCounts[e.guesserId] || 0) + 1;
  const goldTop = Object.entries(goldCounts).sort((a, b) => b[1] - a[1])[0];
  if (goldTop) awards.push({ emoji: '💰', title: 'Golden Touch', who: goldTop[0], detail: `${goldTop[1]} golden word${goldTop[1] > 1 ? 's' : ''}` });

  const skipCounts = {};
  for (const e of H) if (e.skips) skipCounts[e.guesserId] = (skipCounts[e.guesserId] || 0) + e.skips;
  const skipTop = Object.entries(skipCounts).sort((a, b) => b[1] - a[1])[0];
  if (skipTop && skipTop[1] >= 3) awards.push({ emoji: '💨', title: 'Skip Captain', who: skipTop[0], detail: `${skipTop[1]} skips` });

  const el = $('awards');
  if (!awards.length) { hide($('awards-card')); return; }
  show($('awards-card'));
  el.innerHTML = awards.slice(0, 5).map((a) =>
    `<li><span class="award-emoji">${a.emoji}</span>
      <span class="award-body"><b>${a.title}</b><small>${esc(nameOf(a.who))} — ${esc(a.detail)}</small></span></li>`
  ).join('');
}

// ---------------------------------------------------------------- lifetime stats & badges
function loadStats() {
  try { return JSON.parse(localStorage.getItem('nextup_stats')) || {}; }
  catch { return {}; }
}

function updateStatsAfterGame() {
  if (isTV || !room?.players?.[playerId]) return;
  const key = `${room.code}:${room.createdAt || 0}:${(room.history || []).length}`;
  if (localStorage.getItem('nextup_last_game_key') === key) return; // already counted
  localStorage.setItem('nextup_last_game_key', key);

  const s = loadStats();
  const myScore = room.players[playerId].score || 0;
  const topScore = Math.max(...Object.values(room.players).map((p) => p.score || 0));
  s.games = (s.games || 0) + 1;
  if (myScore > 0 && myScore === topScore) s.wins = (s.wins || 0) + 1;
  for (const e of dedupedHistory()) {
    if (e.guesserId !== playerId) continue;
    s.correct = (s.correct || 0) + (e.correct || 0);
    s.skips = (s.skips || 0) + (e.skips || 0);
    s.bestStreak = Math.max(s.bestStreak || 0, e.maxStreak || 0);
    if (e.golden) s.golden = (s.golden || 0) + 1;
    if (e.fastest && (!s.fastestMs || e.fastest.ms < s.fastestMs)) s.fastestMs = e.fastest.ms;
  }
  try { localStorage.setItem('nextup_stats', JSON.stringify(s)); } catch { /* fine */ }
}

const BADGES = [
  { emoji: '🏆', name: 'First Win', test: (s) => (s.wins || 0) >= 1 },
  { emoji: '👑', name: 'Champ x5', test: (s) => (s.wins || 0) >= 5 },
  { emoji: '🎉', name: 'Party Animal', test: (s) => (s.games || 0) >= 10 },
  { emoji: '🎪', name: 'Marathoner', test: (s) => (s.games || 0) >= 25 },
  { emoji: '🎯', name: '50 Correct', test: (s) => (s.correct || 0) >= 50 },
  { emoji: '💯', name: 'Century Club', test: (s) => (s.correct || 0) >= 100 },
  { emoji: '🔥', name: '5-Streak', test: (s) => (s.bestStreak || 0) >= 5 },
  { emoji: '🌋', name: '10-Streak', test: (s) => (s.bestStreak || 0) >= 10 },
  { emoji: '✨', name: 'Golden Touch', test: (s) => (s.golden || 0) >= 1 },
  { emoji: '💰', name: 'Gold x5', test: (s) => (s.golden || 0) >= 5 },
  { emoji: '⚡', name: 'Under 1.5s', test: (s) => s.fastestMs != null && s.fastestMs <= 1500 },
];

function openStats() {
  const s = loadStats();
  $('stats-list').innerHTML = [
    ['🎮 Games played', s.games || 0],
    ['🏆 Wins', s.wins || 0],
    ['✓ Total correct guesses', s.correct || 0],
    ['🔥 Best streak', s.bestStreak || 0],
    ['✨ Golden words', s.golden || 0],
    ['⚡ Fastest guess', s.fastestMs ? `${(s.fastestMs / 1000).toFixed(1)}s` : '—'],
  ].map(([k, v]) => `<li><span>${k}</span><span class="pts">${v}</span></li>`).join('');
  $('badges-grid').innerHTML = BADGES.map((b) =>
    `<div class="badge${b.test(s) ? '' : ' locked'}" title="${b.name}">
      <span>${b.emoji}</span><small>${b.name}</small></div>`
  ).join('');
  show($('stats-modal'));
}

// ---------------------------------------------------------------- crew leaderboard
function crewSlug(name) {
  return (name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30);
}

async function writeCrewResults() {
  if (isTV || !isHost()) return;
  const crew = (room?.settings?.crew || '').trim();
  const slug = crewSlug(crew);
  if (!slug) return;
  const key = `crew:${room.code}:${room.createdAt || 0}:${(room.history || []).length}`;
  if (localStorage.getItem('nextup_last_crew_key') === key) return;
  localStorage.setItem('nextup_last_crew_key', key);
  localStorage.setItem('nextup_crew', crew);

  const topScore = Math.max(...Object.values(room.players).map((p) => p.score || 0));
  const data = { name: crew, updatedAt: Date.now(), players: {} };
  for (const p of Object.values(room.players)) {
    const pk = crewSlug(p.name) || 'player';
    data.players[pk] = {
      name: p.name,
      avatar: p.avatar || '🙂',
      points: increment(p.score || 0),
      games: increment(1),
      wins: increment((p.score || 0) > 0 && p.score === topScore ? 1 : 0),
    };
  }
  try { await setDoc(doc(db, 'crews', slug), data, { merge: true }); }
  catch (e) { console.error(e); }
}

async function openCrewBoard() {
  const crew = (room?.settings?.crew || localStorage.getItem('nextup_crew') || '').trim();
  const slug = crewSlug(crew);
  if (!slug) return toast('Set a crew name in the lobby first!');
  try {
    const snap = await withTimeout(getDoc(doc(db, 'crews', slug)), 6000);
    if (!snap.exists()) return toast(`No games saved for "${crew}" yet — finish a game first!`);
    const data = snap.data();
    $('crew-title').textContent = `📈 ${data.name || crew}`;
    const rows = Object.values(data.players || {}).sort((a, b) => (b.points || 0) - (a.points || 0));
    $('crew-list').innerHTML = rows.map((p, i) => {
      const medal = i === 0 ? '🥇 ' : i === 1 ? '🥈 ' : i === 2 ? '🥉 ' : '';
      return `<li><span>${medal}${esc(p.avatar || '🙂')} ${esc(p.name)} <small class="ms-bit">${p.games || 0} games · ${p.wins || 0} wins</small></span>
        <span class="pts">${p.points || 0}</span></li>`;
    }).join('');
    show($('crew-modal'));
  } catch { toast('Could not load the crew board — check your connection.'); }
}

// ---------------------------------------------------------------- recap card
async function shareRecap() {
  if (!room) return;
  const W = 1080, H = 1350;
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d');

  const grad = ctx.createLinearGradient(0, 0, W, H);
  grad.addColorStop(0, '#1a1033'); grad.addColorStop(0.6, '#2d1457'); grad.addColorStop(1, '#431a6e');
  ctx.fillStyle = grad; ctx.fillRect(0, 0, W, H);

  // confetti dots
  const colors = ['#ffd166', '#ef476f', '#06d6a0', '#4cc9f0'];
  for (let i = 0; i < 60; i++) {
    ctx.fillStyle = colors[i % 4];
    ctx.globalAlpha = 0.5;
    ctx.fillRect(Math.random() * W, Math.random() * H, 10, 14);
  }
  ctx.globalAlpha = 1;
  ctx.textAlign = 'center';

  ctx.fillStyle = '#ffd166';
  ctx.font = '900 92px "Segoe UI", sans-serif';
  ctx.fillText('⏭ NEXT UP', W / 2, 150);
  ctx.fillStyle = 'rgba(247,245,255,.6)';
  ctx.font = '400 38px "Segoe UI", sans-serif';
  ctx.fillText(new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' }), W / 2, 215);

  const entries = Object.entries(room.players || {}).sort((a, b) => (b[1].score || 0) - (a[1].score || 0));
  if (entries.length) {
    const [, champ] = entries[0];
    ctx.font = '160px "Segoe UI", sans-serif';
    ctx.fillText(champ.avatar || '🏆', W / 2, 430);
    ctx.fillStyle = '#f7f5ff';
    ctx.font = '900 80px "Segoe UI", sans-serif';
    ctx.fillText(`${champ.name} WINS!`, W / 2, 545);
  }

  ctx.font = '600 46px "Segoe UI", sans-serif';
  let y = 680;
  for (const [, p] of entries.slice(0, 5)) {
    ctx.fillStyle = '#f7f5ff';
    ctx.textAlign = 'left';
    ctx.fillText(`${p.avatar || '🙂'} ${p.name}`, 180, y);
    ctx.fillStyle = '#ffd166';
    ctx.textAlign = 'right';
    ctx.fillText(String(p.score || 0), W - 180, y);
    y += 84;
  }

  const H2 = dedupedHistory();
  const hot = H2.slice().sort((a, b) => (b.maxStreak || 0) - (a.maxStreak || 0))[0];
  const fast = H2.filter((e) => e.fastest).sort((a, b) => a.fastest.ms - b.fastest.ms)[0];
  ctx.textAlign = 'center';
  ctx.fillStyle = 'rgba(247,245,255,.75)';
  ctx.font = '400 40px "Segoe UI", sans-serif';
  let fy = y + 60;
  if (hot && (hot.maxStreak || 0) >= 3) { ctx.fillText(`🔥 Best streak: ${hot.maxStreak} in a row (${plainName(hot.guesserId)})`, W / 2, fy); fy += 64; }
  if (fast) { ctx.fillText(`⚡ Fastest: "${fast.fastest.word}" in ${(fast.fastest.ms / 1000).toFixed(1)}s`, W / 2, fy); fy += 64; }

  ctx.fillStyle = 'rgba(247,245,255,.4)';
  ctx.font = '400 34px "Segoe UI", sans-serif';
  ctx.fillText(location.host, W / 2, H - 60);

  canvas.toBlob(async (blob) => {
    if (!blob) return;
    const file = new File([blob], 'nextup-recap.png', { type: 'image/png' });
    try {
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: 'Next Up' });
        return;
      }
    } catch { /* fall through to download */ }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'nextup-recap.png';
    a.click();
    toast('Recap saved!');
  }, 'image/png');
}

// ---------------------------------------------------------------- wire up UI
$('btn-create').addEventListener('click', createRoom);
$('btn-join').addEventListener('click', joinRoom);
$('btn-tv').addEventListener('click', enterTVMode);
$('code-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') joinRoom(); });
$('btn-howto').addEventListener('click', () => show($('howto-modal')));
$('btn-howto-close').addEventListener('click', () => hide($('howto-modal')));
$('btn-start').addEventListener('click', startGame);
$('btn-leave-lobby').addEventListener('click', () => leaveRoom(true));
$('btn-leave-game').addEventListener('click', () => leaveRoom(true));
$('btn-ready').addEventListener('click', guesserReady);
$('btn-correct').addEventListener('click', () => scoreWord(true));
$('btn-wrong').addEventListener('click', () => scoreWord(false));
$('btn-buzz').addEventListener('click', () => scoreWord(false, true));
$('btn-next-round').addEventListener('click', nextRound);
$('btn-end-game').addEventListener('click', endGame);
$('btn-play-again').addEventListener('click', playAgain);
$('btn-skip-guesser').addEventListener('click', skipMissingGuesser);
$('btn-skip-unmask').addEventListener('click', skipUnmask);
$('btn-pause').addEventListener('click', () => setPaused(true));
$('btn-resume').addEventListener('click', () => setPaused(false));
$('btn-recap').addEventListener('click', shareRecap);
$('btn-stats-close').addEventListener('click', () => hide($('stats-modal')));
$('btn-crew-close').addEventListener('click', () => hide($('crew-modal')));
for (const b of document.querySelectorAll('.reaction-btn')) {
  b.addEventListener('click', () => sendReaction(b.dataset.emoji));
}

// Deck dropdown (seasonal decks only appear during their month; custom deck last)
$('deck-select').innerHTML = Object.entries(DECKS)
  .filter(([, d]) => deckInSeason(d))
  .map(([key, d]) => `<option value="${key}">${d.label}</option>`).join('')
  + '<option value="custom">✏️ Custom Deck — your own words!</option>';

// Host settings changes sync live to everyone in the lobby
function syncSetting(field, value) {
  if (isHost() && room?.state === 'lobby') {
    updateDoc(roomRef, { [field]: value }).catch(() => {});
  }
}
$('deck-select').addEventListener('change', () => syncSetting('settings.deck', $('deck-select').value));
$('time-select').addEventListener('change', () => syncSetting('settings.roundSeconds', parseInt($('time-select').value, 10)));
$('mode-select').addEventListener('change', () => syncSetting('settings.mode', $('mode-select').value));
$('target-select').addEventListener('change', () => syncSetting('settings.targetScore', parseInt($('target-select').value, 10)));
$('penalty-select').addEventListener('change', () => syncSetting('settings.skipPenalty', parseInt($('penalty-select').value, 10)));

let textSyncTimer = null;
function syncTextSetting(field, value) {
  clearTimeout(textSyncTimer);
  textSyncTimer = setTimeout(() => syncSetting(field, value), 500);
}
$('crew-input').addEventListener('input', () => syncTextSetting('settings.crew', $('crew-input').value.trim()));
$('teamname-red').addEventListener('input', () => syncTextSetting('settings.teamNames.red', $('teamname-red').value.trim()));
$('teamname-blue').addEventListener('input', () => syncTextSetting('settings.teamNames.blue', $('teamname-blue').value.trim()));

let customSyncTimer = null;
$('custom-words').addEventListener('input', () => {
  if (!isHost() || room?.state !== 'lobby') return;
  clearTimeout(customSyncTimer);
  customSyncTimer = setTimeout(() => {
    const words = parseCustomWords($('custom-words').value);
    localStorage.setItem('nextup_customwords', $('custom-words').value);
    $('custom-count').textContent = `${words.length} words (10 minimum)`;
    updateDoc(roomRef, { customWords: words }).catch(() => {});
  }, 600);
});

// Avatar picker — compact button on the landing page, full grid in a popup
function renderAvatarPicker() {
  $('avatar-btn').textContent = myAvatar;
  $('avatar-picker').innerHTML = AVATARS.map((a) =>
    `<button class="avatar-btn${a === myAvatar ? ' selected' : ''}" data-avatar="${a}">${a}</button>`
  ).join('');
  for (const b of document.querySelectorAll('.avatar-btn')) {
    b.addEventListener('click', () => {
      myAvatar = b.dataset.avatar;
      localStorage.setItem('nextup_avatar', myAvatar);
      renderAvatarPicker();
      hide($('avatar-modal')); // picking one closes the popup — one tap and done
    });
  }
}
renderAvatarPicker();
$('avatar-btn').addEventListener('click', () => show($('avatar-modal')));
$('btn-avatar-close').addEventListener('click', () => hide($('avatar-modal')));

// Restore name
$('name-input').value = localStorage.getItem('nextup_name') || '';
$('version-label').textContent = `v${APP_VERSION}`;

// iOS/Android only allow sound after a user gesture — unlock audio on first tap.
// Skipped entirely while sounds are off, so a silent phone never spins up an
// audio context it will not use.
document.addEventListener('pointerdown', () => { if (soundOn()) unlockAudio(); });

// ---------------------------------------------------------------- menu / about / share / refresh
async function fullRefresh() {
  try {
    if ('caches' in window) {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    }
    if ('serviceWorker' in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((r) => r.unregister()));
    }
  } catch { /* best effort — reload anyway */ }
  location.reload();
}

async function shareApp() {
  const base = location.origin + location.pathname;
  const inRoom = room && roomCode;
  const url = inRoom ? `${base}?join=${roomCode}` : base;
  const data = {
    title: 'Next Up',
    text: inRoom
      ? `Join my Next Up room! Code: ${roomCode}`
      : 'Play Next Up with me — the shout-it-out party guessing game!',
    url,
  };
  try {
    if (navigator.share) await navigator.share(data);
    else { await navigator.clipboard.writeText(`${data.text} ${url}`); toast('Link copied!'); }
  } catch { /* user cancelled the share sheet — fine */ }
}

$('btn-menu').addEventListener('click', (e) => {
  e.stopPropagation();
  // contextual items: leave for anyone in a room, restart/end/pause for the host mid-game
  const inRoom = !!room;
  (inRoom ? show : hide)($('menu-leave'));
  ((inRoom && isHost() && !isTV && room.state !== 'lobby') ? show : hide)($('menu-restart'));
  ((inRoom && isHost() && !isTV && ['intro', 'playing', 'unmask', 'summary'].includes(room.state)) ? show : hide)($('menu-endgame'));
  const canPause = inRoom && !isTV && room.state === 'playing' && (isScorer() || isHost());
  (canPause ? show : hide)($('menu-pause'));
  if (canPause) $('menu-pause').textContent = room.round?.paused ? '▶ Resume Round' : '⏸ Pause Round';
  ((inRoom && room.settings?.crew) || localStorage.getItem('nextup_crew') ? show : hide)($('menu-crew'));
  $('menu-sound').textContent = `🔊 Sounds: ${soundOn() ? 'On' : 'Off'}`;
  $('menu-announcer').textContent = `📣 Announcer: ${announcerOn() ? 'On' : 'Off'}`;
  $('menu-dropdown').classList.toggle('hidden');
});
document.addEventListener('click', (e) => {
  if (!$('menu-wrap').contains(e.target)) hide($('menu-dropdown'));
});
$('menu-refresh').addEventListener('click', fullRefresh);
$('menu-share').addEventListener('click', () => { hide($('menu-dropdown')); shareApp(); });
$('menu-stats').addEventListener('click', () => { hide($('menu-dropdown')); openStats(); });
$('menu-themes').addEventListener('click', () => { hide($('menu-dropdown')); openThemes(); });
$('btn-theme-close').addEventListener('click', () => hide($('theme-modal')));
$('menu-crew').addEventListener('click', () => { hide($('menu-dropdown')); openCrewBoard(); });
$('menu-pause').addEventListener('click', () => {
  hide($('menu-dropdown'));
  setPaused(!room?.round?.paused);
});
$('menu-sound').addEventListener('click', () => {
  localStorage.setItem('nextup_sound', soundOn() ? 'off' : 'on');
  $('menu-sound').textContent = `🔊 Sounds: ${soundOn() ? 'On' : 'Off'}`;
  if (soundOn()) {
    unlockAudio(); // this tap is the user gesture iOS requires
    sndCorrect();  // confirm it actually works, right now
    toast('Sounds on 🔊');
  } else {
    toast('Sounds off 🔇');
  }
});
$('menu-announcer').addEventListener('click', () => {
  localStorage.setItem('nextup_announcer', announcerOn() ? 'off' : 'on');
  $('menu-announcer').textContent = `📣 Announcer: ${announcerOn() ? 'On' : 'Off'}`;
  toast(`Announcer ${announcerOn() ? 'on — this phone will call out rounds!' : 'off'}`);
});
$('menu-leave').addEventListener('click', () => {
  hide($('menu-dropdown'));
  if (confirm('Leave the room?')) leaveRoom(true);
});
$('menu-restart').addEventListener('click', () => {
  hide($('menu-dropdown'));
  if (!isHost()) return;
  if (confirm('Restart the game? Scores reset and everyone goes back to the lobby.')) playAgain();
});
$('menu-endgame').addEventListener('click', () => {
  hide($('menu-dropdown'));
  if (!isHost()) return;
  if (confirm('End the game now and show final scores?')) {
    updateDoc(roomRef, { state: 'gameover', round: null }).catch(console.error);
  }
});
$('menu-about').addEventListener('click', () => {
  hide($('menu-dropdown'));
  $('about-version').textContent = `Version ${APP_VERSION}`;
  show($('about-modal'));
});
$('btn-about-close').addEventListener('click', () => hide($('about-modal')));
$('btn-update').addEventListener('click', fullRefresh);

// ---------------------------------------------------------------- install prompt
let deferredInstall = null; // Android/Chrome native install prompt, captured for our button
const isStandalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);

function updateInstallBanner() {
  const dismissed = localStorage.getItem('nextup_install_dismissed') === '1';
  const available = !isStandalone && !dismissed && (deferredInstall || isIOS);
  const onHome = !room;
  ((available && onHome) ? show : hide)($('install-banner'));
}

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault(); // we show our own banner instead of Chrome's mini-bar
  deferredInstall = e;
  updateInstallBanner();
});
window.addEventListener('appinstalled', () => {
  deferredInstall = null;
  hide($('install-banner'));
  toast('Installed! Look for Next Up on your home screen 🎉');
});
$('btn-install').addEventListener('click', async () => {
  if (deferredInstall) {
    // Android / desktop Chrome: real one-tap install
    deferredInstall.prompt();
    await deferredInstall.userChoice.catch(() => null);
    deferredInstall = null;
    hide($('install-banner'));
  } else if (isIOS) {
    // Apple doesn't allow a programmatic prompt — show the how-to instead
    show($('ios-install-modal'));
  }
});
$('btn-install-dismiss').addEventListener('click', () => {
  localStorage.setItem('nextup_install_dismissed', '1');
  hide($('install-banner'));
});
$('btn-ios-close').addEventListener('click', () => hide($('ios-install-modal')));
updateInstallBanner();

// On open: fetch version.js fresh and prompt to refresh if a newer version is deployed
async function checkForUpdate() {
  try {
    const res = await fetch(`version.js?nocache=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) return;
    const m = (await res.text()).match(/APP_VERSION\s*=\s*'([^']+)'/);
    if (m && m[1] !== APP_VERSION) show($('update-banner'));
  } catch { /* offline — skip */ }
}
checkForUpdate();

// Installed PWAs are resumed, not reloaded — re-check for updates when the app
// comes back to the foreground (at most every 10 minutes) so no phone stays on
// an old version for days. Keeping everyone on one version prevents sync quirks.
let lastUpdateCheck = Date.now();
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && Date.now() - lastUpdateCheck > 600000) {
    lastUpdateCheck = Date.now();
    checkForUpdate();
  }
});

// ?join=CODE links (QR / shares) → prefill, and auto-join if we already have a name
const joinParam = new URLSearchParams(location.search).get('join');
const savedRoom = localStorage.getItem('nextup_room');
if (joinParam && /^[A-Za-z]{4}$/.test(joinParam)) {
  history.replaceState(null, '', location.pathname);
  $('code-input').value = joinParam.toUpperCase();
  if (myName()) joinRoom();
  else toast(`Enter your name, then tap Join for room ${joinParam.toUpperCase()}!`);
} else if (savedRoom) {
  // auto-rejoin a room if we were in one (e.g. accidental refresh)
  withTimeout(getDoc(doc(db, 'rooms', savedRoom)), 8000).then((snap) => {
    if (snap.exists() && !roomIsStale(snap.data()) && snap.data().players?.[playerId]) {
      enterRoom(savedRoom);
    } else {
      localStorage.removeItem('nextup_room');
    }
  }).catch(() => {});
}

// ---------------------------------------------------------------- PWA
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register(`sw.js?v=${APP_VERSION}`).catch(() => {});
}
