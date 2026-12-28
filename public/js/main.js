// Next Up: entry point. Home, lobby, sheets, room actions and the screen router.
import { DECKS } from '../decks.js';
import { WORD_CODES } from '../wordcodes.js';
import { APP_VERSION } from '../version.js';
import * as rules from './rules.js';
import * as audio from './audio.js';
import { icon, mascot, mascotIndex, MASCOT_COUNT } from './art.js';
import { startStage, burst } from './fx.js';
import { createStore, profileKey, withTimeout } from './store.js';
import { createSession, playerIdentity, roomIsStale, ROOM_TTL_MS } from './session.js';
import { $, esc, html, on, toast, openSheet, closeSheet, confirmSheet } from './ui.js';
import { createGameScreens } from './game.js';
import { THEMES, applyTheme, loadStats, BADGES } from './profile.js';

const pref = {
  get: (k) => localStorage.getItem(profileKey + k),
  set: (k, v) => localStorage.setItem(profileKey + k, v),
  del: (k) => localStorage.removeItem(profileKey + k),
};
const me = playerIdentity();
let avatar = pref.get('nextup_avatar');
if (!avatar) avatar = `m${Math.floor(Math.random() * MASCOT_COUNT)}`;
avatar = `m${mascotIndex(avatar)}`;
pref.set('nextup_avatar', avatar);
const myName = () => (pref.get('nextup_name') || '').trim();

let store = null;
let session = null;
let game = null;
let screen = 'home';
let knownPlayers = null;
let connecting = createStore();

applyTheme(pref.get('nextup_theme'));
startStage($('#stage'));

// ------------------------------------------------------------ routing
function show(name) {
  if (screen !== name) {
    screen = name;
    scrollTo(0, 0);
  }
  for (const el of document.querySelectorAll('.screen')) el.classList.toggle('active', el.id === `screen-${name}`);
  document.body.dataset.screen = name;
  audio.music(['home', 'lobby', 'over'].includes(name));
}

function onRoom(room) {
  if (!session.spectator && knownPlayers !== null && !room.players?.[me]) {
    // Removed (left in another tab): drop back home.
    goHome();
    return;
  }
  if (room.players?.[me]) knownPlayers = knownPlayers || new Set();
  if (room.state === 'lobby') {
    game.reset();
    renderLobby(room);
  } else {
    closeLobbyOnlySheets();
    game.render(room);
    show(game.screenName());
  }
  syncChrome(room);
}

function closeLobbyOnlySheets() {
  if ($('#sheet .deck-grid, #sheet #custom-words')) closeSheet();
}

function syncChrome(room) {
  $('#room-pill').hidden = !room || room.state === 'lobby';
  if (room) html('#room-pill', `<small>ROOM</small> ${esc(room.code)}`);
}

// ------------------------------------------------------------ home
function renderHome() {
  html('#me-avatar', mascot(avatar));
  const input = $('#name-input');
  if (document.activeElement !== input) input.value = myName();
  syncSoundButton();
}

function codeTiles() {
  const value = $('#code-input').value;
  html('#code-tiles', [0, 1, 2, 3].map((i) => `<span class="tile${value[i] ? ' full' : ''}${i === value.length ? ' next' : ''}">${esc(value[i] || '')}</span>`).join(''));
}

function requireName() {
  const name = $('#name-input').value.trim();
  if (!name) {
    toast('What should we call you?');
    $('#name-input').focus();
    $('#name-input').classList.add('shake');
    setTimeout(() => $('#name-input').classList.remove('shake'), 500);
    return null;
  }
  pref.set('nextup_name', name);
  return name;
}

const usedWords = () => {
  try { return JSON.parse(pref.get('nextup_usedwords') || '[]'); } catch { return []; }
};

async function ensureStore() {
  try {
    store = await withTimeout(connecting, 12000);
  } catch {
    connecting = createStore(); // allow a retry
    toast('Could not connect. Check your signal and try again.');
    return null;
  }
  if (!session) {
    session = createSession(store, me, {
      room: onRoom,
      clock: () => game.clock(),
      closed: () => { toast('That room was closed.'); goHome(); },
      health: (bad) => { $('#conn').hidden = !bad; },
    });
    game = createGameScreens({ session, me, pref, leave: leaveRoom, run });
  }
  return store;
}

let busy = false;
async function guarded(fn) {
  if (busy) return;
  busy = true;
  document.body.classList.add('busy');
  try { await fn(); } finally {
    busy = false;
    document.body.classList.remove('busy');
  }
}

// Run a room change and report failure instead of swallowing it.
async function run(promise) {
  try { return await promise; } catch (e) {
    console.error(e);
    toast('That didn’t go through. Check your connection.');
    return false;
  }
}

async function createRoom() {
  const name = requireName();
  if (!name) return;
  await guarded(async () => {
    if (!await ensureStore()) return;
    let code = null;
    for (let i = 0; i < 12 && !code; i++) {
      const candidate = WORD_CODES[Math.floor(Math.random() * WORD_CODES.length)];
      try {
        const data = await store.get('rooms', candidate);
        if (roomIsStale(data)) code = candidate;
      } catch {
        return toast('Could not reach the server. Try again.');
      }
    }
    if (!code) return toast('Every room code is busy. Try again in a minute!');
    const room = rules.newRoom({
      code, hostId: me, ttlMs: ROOM_TTL_MS, now: Date.now(),
      player: { name, avatar, score: 0, joinedAt: Date.now() },
      usedWords: usedWords(),
      customWords: rules.parseCustomWords(pref.get('nextup_customwords')),
      crew: pref.get('nextup_crew'),
    });
    // Don't wait long for the server ack: the live listener shows the pending write anyway.
    const write = store.set('rooms', code, room).catch((e) => { console.error(e); toast('Could not create the room.'); });
    await Promise.race([write, new Promise((done) => setTimeout(done, 1500))]);
    enter(code);
  });
}

async function joinRoom() {
  const code = $('#code-input').value.trim().toUpperCase();
  if (code.length !== 4) {
    $('#code-input').focus();
    return toast('Type the 4-letter room code');
  }
  const name = requireName();
  if (!name) return;
  await guarded(async () => {
    if (!await ensureStore()) return;
    let data;
    try { data = await store.get('rooms', code); } catch { return toast('Could not reach the server. Try again.'); }
    if (!data) return toast(`No room called ${code}`);
    if (roomIsStale(data)) return toast(`Room ${code} has expired. Ask for a new code.`);
    if (rules.nameTaken(data, me, name)) return toast(`Someone here is already called ${name}`);
    const joined = await run(store.transact('rooms', code, (room) => rules.join(room, store.ops, me, { name, avatar, score: 0, joinedAt: Date.now() })));
    if (!joined) return;
    audio.play('join');
    enter(code);
  });
}

async function watchRoom() {
  const code = $('#code-input').value.trim().toUpperCase();
  if (code.length !== 4) {
    $('#code-input').focus();
    return toast('Type the room code first, then tap TV mode');
  }
  await guarded(async () => {
    if (!await ensureStore()) return;
    try {
      if (!await store.get('rooms', code)) return toast(`No room called ${code}`);
    } catch { /* can't verify; try anyway */ }
    document.body.classList.add('tv');
    enter(code, true);
  });
}

function enter(code, spectator = false) {
  knownPlayers = null;
  closeSheet();
  if (!spectator) pref.set('nextup_room', code);
  session.enter(code, spectator);
}

function goHome() {
  session?.stop();
  game?.reset();
  knownPlayers = null;
  lobbyIds = null;
  pref.del('nextup_room');
  document.body.classList.remove('tv');
  closeSheet();
  syncChrome(null);
  renderHome();
  show('home');
}

async function leaveRoom() {
  const room = session?.room;
  if (room && !session.spectator) {
    const code = session.code;
    session.stop(); // stop listening first so our own removal doesn't bounce us
    if (rules.playerIds(room).length <= 1) {
      store.remove('rooms', code).catch(() => {});
      store.remove('pulses', code).catch(() => {});
    } else {
      store.transact('rooms', code, (r) => rules.leave(r, store.ops, me)).catch(() => {});
    }
  }
  goHome();
}

// ------------------------------------------------------------ lobby
let lobbyIds = null;

const seg = (key, current, options) => `<div class="seg" role="group">${options.map(([v, label]) =>
  `<button class="${v === current ? 'on' : ''}" data-act="setting" data-key="${key}" data-value="${v}">${label}</button>`).join('')}</div>`;

const deckName = (label) => label.replace(/^\P{L}+/u, '').replace(/\s*\(.*\)$/, '');

function deckTitle(room) {
  if (room.settings.deck === 'custom') return 'Your own words';
  return deckName((DECKS[room.settings.deck] || DECKS.mix).label);
}

function renderLobby(room) {
  const host = room.hostId === me && !session.spectator;
  const ids = rules.playerIds(room);
  const s = room.settings;
  const mode = rules.modeOf(room);

  if (lobbyIds && ids.some((id) => !lobbyIds.has(id))) audio.play('join');
  lobbyIds = new Set(ids);
  if (s.crew) pref.set('nextup_crew', s.crew);

  html('#lobby-code', [...room.code].map((c, i) => `<span class="tile full" style="--i:${i}">${esc(c)}</span>`).join(''));

  const joinUrl = `${location.origin}${location.pathname}?join=${room.code}`;
  const qr = $('#qr');
  const src = `https://api.qrserver.com/v1/create-qr-code/?size=220x220&margin=4&data=${encodeURIComponent(joinUrl)}`;
  if (qr.dataset.src !== src) {
    qr.dataset.src = src;
    qr.onerror = () => { qr.parentElement.hidden = true; };
    qr.onload = () => { qr.parentElement.hidden = false; };
    qr.src = src;
  }

  html('#lobby-count', String(ids.length));
  // Keyed update: only new arrivals get the pop-in animation.
  const stage = $('#lobby-players');
  const have = new Map([...stage.children].map((el) => [el.dataset.id, el]));
  ids.forEach((id, i) => {
    const p = room.players[id];
    let el = have.get(id);
    if (!el) {
      el = document.createElement('li');
      el.dataset.id = id;
    }
    have.delete(id);
    html(el, `${id === room.hostId ? icon('crown', 'host-crown') : ''}${mascot(p.avatar)}<b>${esc(p.name)}</b>${id === me ? '<small>you</small>' : ''}`);
    if (stage.children[i] !== el) stage.insertBefore(el, stage.children[i] || null);
  });
  have.forEach((el) => el.remove());

  html('#lobby-settings', host ? `
    <h3>Game mode</h3>
    <div class="mode-row">${Object.entries(rules.MODES).map(([key, m]) => `
      <button class="mode-card mode-${key}${key === mode ? ' on' : ''}" data-act="setting" data-key="mode" data-value="${key}">
        ${icon(key)}<b>${m.name}</b><small>${m.min}+ players</small></button>`).join('')}</div>
    <p class="dim center">${rules.MODES[mode].blurb}</p>
    ${mode === 'taboo' ? '' : `<button class="row-btn" data-act="pickDeck">${icon(s.deck || 'mix')}<span><small>Category</small><b>${esc(deckTitle(room))}</b></span>${icon('play', 'chev')}</button>`}
    ${s.deck === 'custom' && mode !== 'taboo' ? `<button class="row-btn" data-act="editWords">${icon('custom')}<span><small>Custom deck</small><b>${(room.customWords || []).length} words</b></span>${icon('play', 'chev')}</button>` : ''}
    <label class="opt"><span>Round</span>${seg('roundSeconds', s.roundSeconds || 60, [[45, '45s'], [60, '60s'], [90, '90s']])}</label>
    ${mode === 'escalation' ? '' : `<label class="opt"><span>Play to</span>${seg('targetScore', s.targetScore || 0, [[10, '10'], [15, '15'], [25, '25'], [0, '∞']])}</label>`}
    <label class="opt"><span>Skips</span>${seg('skipPenalty', s.skipPenalty || 0, [[0, 'Free'], [1, '−1 point']])}</label>
    <button class="text-btn" data-act="moreSettings">${mode === 'teams' ? 'Team names and crew leaderboard' : 'Crew leaderboard'}</button>
  ` : `
    <div class="guest-summary">${icon(mode)}<div><b>${rules.MODES[mode].name}</b>
      <small>${mode === 'taboo' ? 'Taboo deck' : esc(deckTitle(room))} · ${s.roundSeconds || 60}s rounds${s.targetScore && mode !== 'escalation' ? ` · first to ${s.targetScore}` : ''}</small></div></div>`);

  const problem = rules.startProblem(room);
  html('#lobby-footer', host
    ? `<button class="btn btn-gold btn-xl${problem ? '' : ' glow'}" data-act="startGame" ${problem ? 'disabled' : ''}>${problem ? esc(problem) : `${icon('play')} Start the show`}</button>`
    : session.spectator ? ''
      : `<p class="waiting">Waiting for the host to start<i></i><i></i><i></i></p>
         ${session.hostAway() ? '<button class="text-btn" data-act="claimHost">Host gone? Take over</button>' : ''}`);
  show('lobby');
}

function setting(key, value) {
  const room = session.room;
  if (!room || room.hostId !== me || room.state !== 'lobby') return;
  const v = ['roundSeconds', 'targetScore', 'skipPenalty'].includes(key) ? Number(value) : value;
  audio.play('tap');
  store.update('rooms', session.code, { [`settings.${key}`]: v }).catch(() => toast('Could not save that setting'));
}

function pickDeck() {
  const month = new Date().getMonth() + 1;
  const current = session.room.settings.deck;
  const decks = Object.entries(DECKS).filter(([, d]) => !d.month || d.month === month);
  openSheet('Pick a category', `<div class="deck-grid">${decks.map(([key, d]) => `
    <button class="deck-card${key === current ? ' on' : ''}" data-act="deck" data-value="${key}">${icon(key)}<b>${esc(deckName(d.label))}</b><small>${d.words.length} words</small></button>`).join('')}
    <button class="deck-card${current === 'custom' ? ' on' : ''}" data-act="deck" data-value="custom">${icon('custom')}<b>Your own</b><small>Inside jokes</small></button></div>`);
}

function editWords() {
  const room = session.room;
  openSheet('Your own words', `
    <textarea id="custom-words" rows="8" placeholder="One per line, or separated by commas. Inside jokes encouraged!">${esc((room.customWords || []).join('\n'))}</textarea>
    <p class="dim center" id="custom-count">${(room.customWords || []).length} words (10 minimum)</p>
    <button class="btn btn-gold" data-act="saveWords">Save deck</button>`);
}

function saveWords() {
  const text = $('#custom-words').value;
  const words = rules.parseCustomWords(text);
  pref.set('nextup_customwords', text);
  store.update('rooms', session.code, { customWords: words }).catch(() => toast('Could not save the deck'));
  closeSheet();
  toast(`Saved ${words.length} words`);
}

function moreSettings() {
  const s = session.room.settings;
  openSheet('Room options', `
    ${s.mode === 'teams' ? `<label class="field">Red team name<input id="team-red" maxlength="16" placeholder="Red Team" value="${esc(s.teamNames?.red || '')}"></label>
    <label class="field">Blue team name<input id="team-blue" maxlength="16" placeholder="Blue Team" value="${esc(s.teamNames?.blue || '')}"></label>` : ''}
    <label class="field">Crew name<input id="crew-name" maxlength="24" placeholder="e.g. Game Night Crew" value="${esc(s.crew || '')}"></label>
    <p class="dim">A crew name keeps an all-time leaderboard across game nights.</p>
    <button class="btn btn-gold" data-act="saveOptions">Save</button>`);
}

function saveOptions() {
  const updates = { 'settings.crew': $('#crew-name').value.trim() };
  if ($('#team-red')) {
    updates['settings.teamNames.red'] = $('#team-red').value.trim();
    updates['settings.teamNames.blue'] = $('#team-blue').value.trim();
  }
  store.update('rooms', session.code, updates).catch(() => toast('Could not save'));
  closeSheet();
}

async function share() {
  const base = location.origin + location.pathname;
  const code = session?.code;
  const url = code ? `${base}?join=${code}` : base;
  const text = code ? `Join my Next Up game! Code: ${code}` : 'Play Next Up with me, the shout-it-out party game!';
  try {
    if (navigator.share) await navigator.share({ title: 'Next Up', text, url });
    else {
      await navigator.clipboard.writeText(`${text} ${url}`);
      toast('Invite link copied');
    }
  } catch { /* cancelled */ }
}

// ------------------------------------------------------------ sheets
function pickAvatar() {
  openSheet('Choose your player', `<div class="avatar-grid">${Array.from({ length: MASCOT_COUNT }, (_, i) =>
    `<button class="avatar-cell${`m${i}` === avatar ? ' on' : ''}" data-act="avatar" data-value="m${i}" aria-label="Player ${i + 1}">${mascot(`m${i}`)}</button>`).join('')}</div>`);
}

function chooseAvatar(el) {
  avatar = el.dataset.value;
  pref.set('nextup_avatar', avatar);
  audio.play('join');
  const r = el.getBoundingClientRect();
  burst(r.x + r.width / 2, r.y + r.height / 2, { count: 24, star: true, power: 6 });
  closeSheet();
  renderHome();
}

function howTo() {
  const steps = [
    ['classic', 'Everyone joins', 'Each player opens Next Up on their own phone and types the room code.'],
    ['target', 'One guesses, one keeps score', 'The guesser puts their phone face down. Everyone else sees the secret word.'],
    ['bell', 'Shout clues!', 'No saying or spelling the word. The scorekeeper taps or swipes: right for got it, left to skip.'],
    ['star', 'Gold and streaks', 'Golden words are worth double. Every third correct in a row earns a bonus point.'],
  ];
  openSheet('How to play', `<ol class="steps">${steps.map(([i, t, d]) => `<li>${icon(i)}<div><b>${t}</b><p>${d}</p></div></li>`).join('')}</ol>
    <h3>Modes</h3><ul class="steps">${Object.entries(rules.MODES).map(([k, m]) => `<li>${icon(k)}<div><b>${m.name}</b><p>${m.blurb}</p></div></li>`).join('')}
    <li>${icon('tv')}<div><b>TV mode</b><p>Open the room on a big screen for scores. It never shows the word.</p></div></li></ul>`);
}

const switchRow = (act, label, value) => `<button class="row-btn" data-act="${act}"><span><b>${label}</b></span><i class="switch${value ? ' on' : ''}"></i></button>`;

function settingsSheet() {
  const theme = pref.get('nextup_theme') || 'midnight';
  openSheet('Settings', `
    ${switchRow('toggleSound', 'Sound effects', audio.soundOn())}
    ${switchRow('toggleMusic', 'Music', audio.musicOn())}
    ${switchRow('toggleVoice', 'Game show announcer', audio.announcerOn())}
    <h3>Stage lights</h3>
    <div class="theme-grid">${Object.entries(THEMES).map(([k, t]) => `<button class="theme${k === theme ? ' on' : ''}" data-act="theme" data-value="${k}" style="--a:${t.vars['--bg2']};--b:${t.vars['--beam1']};--c:${t.vars['--beam2']}"><span></span><b>${t.name}</b></button>`).join('')}</div>`);
}

function syncSoundButton() {
  html('#sound-btn', icon(audio.soundOn() ? 'sound' : 'mute'));
}

function statsSheet() {
  const s = loadStats(pref);
  const rows = [['Games', s.games || 0], ['Wins', s.wins || 0], ['Correct', s.correct || 0], ['Best streak', s.bestStreak || 0], ['Golden', s.golden || 0], ['Fastest', s.fastestMs ? `${(s.fastestMs / 1000).toFixed(1)}s` : '–']];
  openSheet('Trophy room', `<div class="stat-grid">${rows.map(([k, v]) => `<div><b>${v}</b><small>${k}</small></div>`).join('')}</div>
    <h3>Badges</h3><div class="badge-grid">${BADGES.map((b) => `<div class="badge${b.test(s) ? ' won' : ''}">${icon(b.icon)}<small>${b.name}</small></div>`).join('')}</div>`);
}

async function crewSheet() {
  const crew = (session?.room?.settings?.crew || pref.get('nextup_crew') || '').trim();
  const slug = crew.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30);
  if (!slug) return toast('Set a crew name in the lobby first');
  if (!await ensureStore()) return;
  let data;
  try { data = await store.get('crews', slug); } catch { return toast('Could not load the crew board'); }
  if (!data) return toast(`No games saved for ${crew} yet`);
  const rows = Object.values(data.players || {}).sort((a, b) => (b.points || 0) - (a.points || 0));
  openSheet(data.name || crew, `<ol class="board">${rows.map((p, i) => `<li><em>${i + 1}</em>${mascot(p.avatar)}<span><b>${esc(p.name)}</b><small>${p.games || 0} games · ${p.wins || 0} wins</small></span><strong>${p.points || 0}</strong></li>`).join('')}</ol>`);
}

function menu() {
  const room = session?.room;
  const inRoom = !!room;
  const host = inRoom && room.hostId === me && !session.spectator;
  const mid = inRoom && ['intro', 'playing', 'unmask', 'summary'].includes(room.state);
  const canPause = inRoom && !session.spectator && room.state === 'playing' && (host || room.round.scorerId === me);
  const item = (act, ic, label, cls = '') => `<button class="row-btn ${cls}" data-act="${act}">${icon(ic)}<span><b>${label}</b></span></button>`;
  openSheet('Menu', `
    ${canPause ? item('togglePause', 'pause', room.round.paused ? 'Resume round' : 'Pause round') : ''}
    ${item('share', 'share', inRoom ? 'Invite friends' : 'Share the game')}
    ${item('settings', 'sound', 'Sound and lights')}
    ${item('stats', 'trophy', 'Trophy room')}
    ${(room?.settings?.crew || pref.get('nextup_crew')) ? item('crew', 'crown', 'Crew leaderboard') : ''}
    ${item('howTo', 'target', 'How to play')}
    ${item('refresh', 'mix', 'Refresh app')}
    ${host && room.state !== 'lobby' ? item('restart', 'back', 'Back to lobby') : ''}
    ${host && mid ? item('endGame', 'cross', 'End game now', 'danger') : ''}
    ${inRoom ? item('confirmLeave', 'back', session.spectator ? 'Exit TV mode' : 'Leave room', 'danger') : ''}
    <p class="dim center">Next Up v${APP_VERSION} · Created by Bill Parsons</p>`);
}

async function fullRefresh() {
  try {
    if ('caches' in window) await Promise.all((await caches.keys()).map((k) => caches.delete(k)));
    const regs = await navigator.serviceWorker?.getRegistrations();
    await Promise.all((regs || []).map((r) => r.unregister()));
  } catch { /* reload anyway */ }
  location.reload();
}

// ------------------------------------------------------------ install
let installEvent = null;
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
const syncInstall = () => { $('#install-btn').hidden = standalone || !(installEvent || isIOS); };
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvent = e; syncInstall(); });
addEventListener('appinstalled', () => { installEvent = null; syncInstall(); toast('Installed! Find Next Up on your home screen'); });

async function install() {
  if (installEvent) {
    installEvent.prompt();
    await installEvent.userChoice.catch(() => null);
    installEvent = null;
    syncInstall();
  } else {
    openSheet('Add to Home Screen', `<ol class="steps">
      <li>${icon('share')}<div><b>Tap Share</b><p>The square with the arrow, in Safari.</p></div></li>
      <li>${icon('check')}<div><b>Add to Home Screen</b><p>Scroll down, tap it, then tap Add.</p></div></li></ol>`);
  }
}

// ------------------------------------------------------------ wiring
on({
  create: createRoom, join: joinRoom, tv: watchRoom, share, menu, howTo, install,
  pickAvatar, avatar: chooseAvatar, pickDeck, editWords, saveWords, moreSettings, saveOptions,
  settings: settingsSheet, stats: statsSheet, crew: crewSheet, refresh: fullRefresh,
  setting: (el) => setting(el.dataset.key, el.dataset.value),
  deck: (el) => {
    setting('deck', el.dataset.value);
    closeSheet();
    if (el.dataset.value === 'custom') editWords();
  },
  startGame: () => guarded(() => run(session.commit(rules.start))),
  claimHost: () => run(session.commit(rules.claimHost, me)),
  confirmLeave: () => confirmSheet('Leave?', session.spectator ? 'Stop showing this room?' : 'You’ll drop out of the game.', 'Leave', leaveRoom),
  leave: leaveRoom,
  restart: () => confirmSheet('Back to lobby?', 'Scores reset for everyone.', 'Reset game', () => run(session.commit(rules.toLobby))),
  endGame: () => confirmSheet('End the game?', 'Jump straight to the final scores.', 'End game', () => run(session.commit(rules.endGame))),
  togglePause: () => { closeSheet(); game.togglePause(); },
  toggleSound: () => { if (audio.toggle('nextup_sound')) audio.play('correct'); syncSoundButton(); if ($('#sheet.open')) settingsSheet(); },
  quickSound: () => { if (audio.toggle('nextup_sound')) audio.play('correct'); syncSoundButton(); toast(audio.soundOn() ? 'Sound on' : 'Sound off'); },
  toggleMusic: () => { audio.toggle('nextup_music'); audio.music(['home', 'lobby', 'over'].includes(screen)); settingsSheet(); },
  toggleVoice: () => { if (audio.toggle('nextup_announcer')) audio.announce('Welcome to Next Up!'); settingsSheet(); },
  theme: (el) => { pref.set('nextup_theme', applyTheme(el.dataset.value)); settingsSheet(); },
});

$('#name-input').addEventListener('input', (e) => pref.set('nextup_name', e.target.value.trim()));
$('#code-input').addEventListener('input', (e) => {
  e.target.value = e.target.value.replace(/[^a-z]/gi, '').toUpperCase().slice(0, 4);
  codeTiles();
  if (e.target.value.length === 4) e.target.blur();
});
$('#code-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') joinRoom(); });
addEventListener('pointerdown', () => { audio.unlock(); audio.music(['home', 'lobby', 'over'].includes(screen)); });
document.addEventListener('visibilitychange', () => audio.music(['home', 'lobby', 'over'].includes(screen)));
setInterval(() => { if (session?.room?.state === 'lobby') renderLobby(session.room); }, 5000);

for (const el of document.querySelectorAll('[data-icon]')) el.innerHTML = icon(el.dataset.icon);
html('#cast', [4, 17, 9, 22, 2].map((i) => `<span>${mascot(`m${i}`)}</span>`).join(''));
codeTiles();
renderHome();
syncInstall();
show('home');

// ------------------------------------------------------------ updates and offline
let lastCheck = 0;
async function checkForUpdate() {
  if (Date.now() - lastCheck < 600000) return;
  lastCheck = Date.now();
  try {
    const res = await fetch(`version.js?nocache=${lastCheck}`, { cache: 'no-store' });
    const m = res.ok && (await res.text()).match(/APP_VERSION\s*=\s*'([^']+)'/);
    if (m && m[1] !== APP_VERSION) $('#update').hidden = false;
  } catch { /* offline */ }
}
checkForUpdate();
document.addEventListener('visibilitychange', () => { if (!document.hidden) checkForUpdate(); });
if ('serviceWorker' in navigator) navigator.serviceWorker.register(`sw.js?v=${APP_VERSION}`).catch(() => {});

// ?join=CODE links, or rejoin after an accidental refresh.
const joinParam = new URLSearchParams(location.search).get('join');
if (joinParam && /^[a-z]{4}$/i.test(joinParam)) {
  const keep = new URLSearchParams(location.search);
  keep.delete('join');
  history.replaceState(null, '', location.pathname + (keep.size ? `?${keep}` : ''));
  $('#code-input').value = joinParam.toUpperCase();
  codeTiles();
  if (myName()) joinRoom();
  else toast(`Add your name, then tap Join for room ${joinParam.toUpperCase()}`);
} else if (pref.get('nextup_room')) {
  const code = pref.get('nextup_room');
  ensureStore().then(async (s) => {
    if (!s || screen !== 'home') return;
    const data = await s.get('rooms', code).catch(() => null);
    if (screen !== 'home' || busy) return;
    if (data && !roomIsStale(data) && data.players?.[me]) enter(code);
    else pref.del('nextup_room');
  });
}
