// Keeps one phone in step with its room: live stream, shared clock, and a recovery
// ladder for the many ways a phone's connection silently dies mid-party.
import * as rules from './rules.js';
import { profileKey, withTimeout } from './store.js';

export const ROOM_TTL_MS = 12 * 60 * 60 * 1000;
const PULSE_MS = 4000;
const HEALTH_MS = 2000;
const STALE_RESUB_MS = 11000;
const STALE_PULL_MS = 17000;
const STALE_RESET_MS = 26000;
const TAKEOVER_MS = 12000;
const HOST_AWAY_MS = 30000;

export function roomIsStale(data) {
  if (!data) return true;
  const expires = data.expiresAt?.toMillis?.() ?? (data.createdAt || 0) + ROOM_TTL_MS;
  return Date.now() > expires;
}

export function playerIdentity() {
  const key = `${profileKey}nextup_pid`;
  let id = localStorage.getItem(key);
  if (!id) {
    id = Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
    localStorage.setItem(key, id);
  }
  return id;
}

export function createSession(store, me, handlers) {
  const s = { code: null, room: null, spectator: false, store };
  let unsubRoom = null, unsubPulse = null, timer = null;
  let pulseMode = 'doc';
  let samples = [], offset = null;
  let lastFresh = 0, lastResub = 0, lastPull = 0, lastPulseWrite = 0;
  let pulseMs = 0, pulseSeen = 0, pulseBy = null, hostSeen = 0;
  let pulling = false, resetting = false;

  s.clockReady = () => offset !== null;
  s.serverNow = () => Date.now() + (offset || 0);
  s.toLocal = (ms) => ms - (offset || 0);
  s.hostAway = () => !!s.room && s.room.hostId !== me && Date.now() - hostSeen > HOST_AWAY_MS;

  const fresh = () => { lastFresh = Date.now(); };

  function applyRoom(data, isFresh) {
    if (isFresh) fresh();
    s.room = data;
    if (data.pulseAt) applyPulse({ at: data.pulseAt, by: data.pulseBy }, isFresh);
    handlers.room(data);
  }

  function applyPulse(data, isFresh) {
    if (isFresh) fresh();
    const ms = data?.at?.toMillis?.() || 0;
    if (ms <= pulseMs) return;
    pulseMs = ms;
    pulseSeen = Date.now();
    pulseBy = data.by || null;
    if (pulseBy === s.room?.hostId) hostSeen = Date.now();
    if (isFresh) {
      // Each beat under-estimates the offset by its travel time; the largest is closest.
      samples.push(ms - Date.now());
      if (samples.length > 8) samples.shift();
      offset = Math.max(...samples);
      handlers.clock();
    }
  }

  function subscribePulse() {
    unsubPulse?.();
    unsubPulse = null;
    if (!s.code || pulseMode !== 'doc') return;
    unsubPulse = store.listen('pulses', s.code, (data, isFresh) => { if (data) applyPulse(data, isFresh); },
      (err) => { if (err?.code === 'permission-denied') pulseMode = 'room'; });
  }

  function subscribeRoom() {
    unsubRoom?.();
    unsubRoom = null;
    if (!s.code) return;
    const code = s.code;
    unsubRoom = store.listen('rooms', code, (data, isFresh) => {
      if (code !== s.code) return;
      if (!data) {
        if (isFresh) { s.stop(); handlers.closed(); }
        return;
      }
      applyRoom(data, isFresh);
    }, () => setTimeout(() => resubscribe(true), 1500));
  }

  function resubscribe(force) {
    if (!s.code || (!force && Date.now() - lastResub < 4000)) return;
    lastResub = Date.now();
    subscribeRoom();
    subscribePulse();
  }

  async function pull(force) {
    const code = s.code;
    if (!code || pulling || (!force && Date.now() - lastPull < 5000)) return;
    lastPull = Date.now();
    pulling = true;
    try {
      const data = await store.pull('rooms', code);
      if (data && code === s.code) applyRoom(data, true);
      if (offset === null && pulseMode === 'doc') {
        const pulse = await store.pull('pulses', code);
        if (pulse && code === s.code) applyPulse(pulse, true);
      }
    } catch { /* the next rung handles it */ } finally { pulling = false; }
  }

  async function hardReset() {
    if (!s.code || resetting) return;
    resetting = true;
    try {
      unsubRoom?.(); unsubPulse?.();
      unsubRoom = unsubPulse = null;
      await store.reset();
      subscribeRoom();
      subscribePulse();
      await pull(true);
    } catch { /* try again next cycle */ } finally { setTimeout(() => { resetting = false; }, 8000); }
  }

  // Exactly one phone beats at a time: host first, the face-down guesser last.
  function shouldPulse() {
    const room = s.room;
    if (s.spectator || !room?.players) return false;
    const ids = rules.playerIds(room).sort();
    const guesser = room.round?.guesserId;
    const head = ids.includes(room.hostId) && room.hostId !== guesser ? [room.hostId] : [];
    const tail = ids.includes(guesser) ? [guesser] : [];
    const list = [...head, ...ids.filter((id) => !head.includes(id) && !tail.includes(id)), ...tail];
    const rank = list.indexOf(me);
    if (rank < 0) return false;
    if (rank === 0 || me === room.hostId || pulseBy === me) return true;
    const silence = Date.now() - pulseSeen;
    const leader = list.indexOf(pulseBy);
    const leaderAlive = leader >= 0 && leader < rank && silence < TAKEOVER_MS;
    return !leaderAlive && silence >= rank * TAKEOVER_MS;
  }

  async function writePulse(force) {
    if (!s.code || s.spectator) return;
    if (!force && Date.now() - lastPulseWrite < PULSE_MS - 400) return;
    lastPulseWrite = Date.now();
    try {
      if (pulseMode === 'doc') {
        await store.set('pulses', s.code, {
          at: store.ops.serverTimestamp(), by: me, code: s.code,
          expiresAt: new Date(Date.now() + ROOM_TTL_MS),
        });
      } else {
        await store.update('rooms', s.code, { pulseAt: store.ops.serverTimestamp(), pulseBy: me });
      }
    } catch (e) {
      if (e?.code === 'permission-denied') pulseMode = 'room';
    }
  }

  function health() {
    if (!s.code) return;
    if (shouldPulse()) writePulse();
    const stale = Date.now() - lastFresh;
    if (stale > STALE_RESET_MS) hardReset();
    else if (stale > STALE_PULL_MS) pull();
    else if (stale > STALE_RESUB_MS) resubscribe(true);
    handlers.health(stale > STALE_RESUB_MS);
  }

  s.enter = (code, spectator = false) => {
    s.stop();
    s.code = code;
    s.spectator = spectator;
    const now = Date.now();
    lastFresh = pulseSeen = hostSeen = now;
    lastPulseWrite = pulseMs = 0;
    pulseBy = null; samples = []; offset = null;
    subscribeRoom();
    subscribePulse();
    writePulse(true);
    timer = setInterval(health, HEALTH_MS);
  };

  s.stop = () => {
    unsubRoom?.(); unsubPulse?.();
    unsubRoom = unsubPulse = null;
    clearInterval(timer);
    s.code = null; s.room = null; s.spectator = false;
    handlers.health(false);
  };

  // Optimistic write (shows instantly on this phone). `fn` is a rules action.
  s.apply = async (fn, ...args) => {
    if (!s.code || !s.room || s.spectator) return false;
    const updates = fn(s.room, store.ops, ...args);
    if (!updates) return false;
    await store.update('rooms', s.code, updates);
    return true;
  };

  // Transaction: for state changes that must happen exactly once across phones.
  s.commit = async (fn, ...args) => {
    if (!s.code || s.spectator) return false;
    return !!(await store.transact('rooms', s.code, (room) => fn(room, store.ops, ...args)));
  };

  const wake = () => { if (s.code) { resubscribe(true); pull(true); } };
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') wake(); });
  addEventListener('online', wake);
  addEventListener('pageshow', wake);
  addEventListener('focus', wake);

  s.withTimeout = withTimeout;
  return s;
}
