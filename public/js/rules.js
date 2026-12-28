// Pure game rules. No DOM, no network: every action takes the current room and returns
// the update to write (or null when the action no longer applies), so it can run inside
// a transaction and be tested in Node.
import { DECKS, TABOO } from '../decks.js';

export const COUNTDOWN_MS = 3500;
export const SHARED_USED_WORDS = 600;

export const PHASES = {
  1: { name: 'Describe it', rule: 'Say anything except the word!' },
  2: { name: 'One word only', rule: 'You get ONE word as a clue. Choose wisely!' },
  3: { name: 'Act it out', rule: 'No talking. Charades time!' },
};

export const MODES = {
  classic: { name: 'Classic', min: 2, blurb: 'Every player for themselves' },
  teams: { name: 'Teams', min: 4, blurb: 'Red against Blue' },
  escalation: { name: 'Escalation', min: 2, blurb: 'Same words, three rounds of rules' },
  imposter: { name: 'Imposter', min: 4, blurb: 'One clue-giver sees a decoy' },
  taboo: { name: 'Taboo', min: 2, blurb: 'Forbidden clues get buzzed' },
};

export const TABOO_MAP = Object.fromEntries(TABOO.map((e) => [e.w, e.no]));

export function shuffle(arr, rng = Math.random) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
const pick = (arr, rng = Math.random) => arr[Math.floor(rng() * arr.length)];

export const modeOf = (room) => (MODES[room?.settings?.mode] ? room.settings.mode : 'classic');
export const playerIds = (room) => Object.keys(room?.players || {})
  .filter((id) => typeof room.players[id]?.name === 'string')
  .sort((a, b) => (room.players[a].joinedAt || 0) - (room.players[b].joinedAt || 0));
export const teamOf = (room, id) => (room?.teams?.red?.includes(id) ? 'red'
  : room?.teams?.blue?.includes(id) ? 'blue' : null);

export function deckWords(room) {
  if (modeOf(room) === 'taboo') return TABOO.map((e) => e.w);
  if (room?.settings?.deck === 'custom') return room.customWords || [];
  return (DECKS[room?.settings?.deck] || DECKS.mix).words;
}

export function parseCustomWords(text) {
  const seen = new Set();
  return (text || '').split(/[\n,;]+/)
    .map((w) => w.trim())
    .filter((w) => w.length > 0 && w.length <= 40)
    .filter((w) => { const k = w.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; })
    .slice(0, 400);
}

// Fresh words come first; used ones only return once the deck is exhausted.
export function buildRoundWords(room, rng) {
  const all = deckWords(room);
  const used = new Set(room?.usedWords || []);
  const fresh = shuffle(all.filter((w) => !used.has(w)), rng);
  if (fresh.length >= 50) return fresh.slice(0, 50);
  const recycled = shuffle(all.filter((w) => used.has(w)), rng);
  return [...fresh, ...recycled].slice(0, 50);
}

export function makeRound(room, guesserId, scorerId, words, imposterId, rng = Math.random) {
  const mode = modeOf(room);
  const canGold = ['classic', 'teams', 'imposter'].includes(mode) && words.length > 3;
  const round = {
    guesserId, scorerId, words, index: 0, results: [],
    startsAt: null, endsAt: null, paused: false, pausedAt: null, synced: false,
    goldenWord: canGold ? words[Math.floor(rng() * Math.min(words.length, 12))] : null,
    streak: 0, maxStreak: 0, bonus: 0,
    imposterId: null, decoyWords: null, imposterGuessId: null,
  };
  if (mode === 'imposter' && imposterId) {
    round.imposterId = imposterId;
    const inRound = new Set(words);
    const others = shuffle(deckWords(room).filter((w) => !inRound.has(w)), rng);
    round.decoyWords = words.map((w, i) => others[i % Math.max(others.length, 1)] || words[(i + 7) % words.length]);
  }
  return round;
}

export function balancedTeams(room, rng) {
  const ids = playerIds(room);
  const red = (room.teams?.red || []).filter((id) => ids.includes(id));
  const blue = (room.teams?.blue || []).filter((id) => ids.includes(id));
  const loose = ids.filter((id) => !red.includes(id) && !blue.includes(id));
  for (const id of shuffle(loose, rng)) (red.length <= blue.length ? red : blue).push(id);
  return { red, blue };
}

export function assignments(room, rng = Math.random) {
  const ids = playerIds(room);
  const mode = modeOf(room);
  const teams = mode === 'teams' ? balancedTeams(room, rng) : null;
  let queue = (room.upQueue || []).filter((id) => ids.includes(id));
  if (!queue.length) {
    if (teams) {
      const r = shuffle(teams.red, rng), b = shuffle(teams.blue, rng);
      for (let i = 0; i < Math.max(r.length, b.length); i++) {
        if (r[i]) queue.push(r[i]);
        if (b[i]) queue.push(b[i]);
      }
    } else queue = shuffle(ids, rng);
    // Don't let the same person guess twice in a row across cycles.
    if (queue.length > 1 && queue[0] === room.round?.guesserId) queue.push(queue.shift());
  }
  const guesserId = queue[0];
  queue = queue.slice(1);
  let pool = ids.filter((id) => id !== guesserId);
  if (teams) {
    const opposite = teams.red.includes(guesserId) ? teams.blue : teams.red;
    if (opposite.length) pool = opposite;
  }
  const scorerId = pick(pool, rng);
  let imposterId = null;
  if (mode === 'imposter') {
    const hiders = ids.filter((id) => id !== guesserId && id !== scorerId);
    if (hiders.length >= 2) imposterId = pick(hiders, rng);
  }
  return { guesserId, scorerId, queue, teams, imposterId };
}

export function winners(room) {
  if (modeOf(room) === 'teams' && room.teamScores) {
    const r = room.teamScores.red || 0, b = room.teamScores.blue || 0;
    return { team: true, ids: r === b ? ['red', 'blue'] : [r > b ? 'red' : 'blue'], score: Math.max(r, b) };
  }
  const ids = playerIds(room);
  const best = Math.max(0, ...ids.map((id) => room.players[id].score || 0));
  return { team: false, ids: best > 0 ? ids.filter((id) => (room.players[id].score || 0) === best) : [], score: best };
}

export function targetReached(room) {
  const target = room.settings?.targetScore || 0;
  if (!target || modeOf(room) === 'escalation') return false;
  return winners(room).score >= target;
}
export const escalationDone = (room) => modeOf(room) === 'escalation' && (room.escalation?.phase || 1) > 3;
export const gameIsDecided = (room) => targetReached(room) || escalationDone(room);

export function startProblem(room) {
  const mode = modeOf(room);
  const n = playerIds(room).length;
  if (n < MODES[mode].min) return `${MODES[mode].name} needs ${MODES[mode].min}+ players`;
  if (mode !== 'taboo' && room.settings?.deck === 'custom' && (room.customWords || []).length < 10) {
    return 'Add at least 10 custom words';
  }
  return null;
}

export function newRoom({ code, hostId, player, ttlMs, now, usedWords, customWords, crew }) {
  return {
    code, createdAt: now, expiresAt: new Date(now + ttlMs), hostId, state: 'lobby',
    settings: {
      deck: 'mix', roundSeconds: 60, mode: 'classic', targetScore: 15,
      skipPenalty: 0, teamNames: { red: '', blue: '' }, crew: crew || '',
    },
    players: { [hostId]: player }, upQueue: [],
    usedWords: (usedWords || []).slice(-SHARED_USED_WORDS),
    customWords: customWords || [], history: [], round: null, roundNum: 0,
  };
}

// Joining mid-game puts you in this cycle's queue (and on a team) straight away.
export function join(room, ops, id, player) {
  if (room.players?.[id]) {
    return { [`players.${id}.name`]: player.name, [`players.${id}.avatar`]: player.avatar };
  }
  const updates = { [`players.${id}`]: { ...player, score: 0 } };
  if (room.state !== 'lobby' && room.state !== 'gameover') {
    updates.upQueue = [...(room.upQueue || []), id];
    if (modeOf(room) === 'teams') {
      const t = balancedTeams({ ...room, players: { ...room.players, [id]: player } });
      updates.teams = t;
    }
  }
  return updates;
}

export function nameTaken(room, id, name) {
  return playerIds(room).some((p) => p !== id && room.players[p].name.toLowerCase() === name.toLowerCase());
}

export function start(room, ops, rng = Math.random) {
  if (room.state !== 'lobby' || startProblem(room)) return null;
  const mode = modeOf(room);
  const staged = { ...room, upQueue: [], teams: null, round: null };
  const updates = { state: 'intro', roundNum: 1, history: [] };
  if (mode === 'escalation') {
    const pool = shuffle(deckWords(room), rng).slice(0, 30);
    staged.escalation = { pool, phase: 1, remaining: pool };
    updates.escalation = staged.escalation;
  } else updates.escalation = ops.deleteField();
  const a = assignments(staged, rng);
  if (mode === 'teams') {
    updates.teams = a.teams;
    updates.teamScores = { red: 0, blue: 0 };
  } else {
    updates.teams = ops.deleteField();
    updates.teamScores = ops.deleteField();
  }
  const words = mode === 'escalation' ? shuffle(staged.escalation.remaining, rng) : buildRoundWords(room, rng);
  updates.upQueue = a.queue;
  updates.round = makeRound(room, a.guesserId, a.scorerId, words, a.imposterId, rng);
  for (const id of playerIds(room)) updates[`players.${id}.score`] = 0;
  return updates;
}

export function ready(room, ops, { serverNow, synced }) {
  if (room.state !== 'intro') return null;
  const startsAt = serverNow + COUNTDOWN_MS;
  return {
    state: 'playing',
    'round.startsAt': startsAt,
    'round.endsAt': startsAt + (room.settings.roundSeconds || 60) * 1000,
    'round.synced': synced,
    'round.paused': false,
    'round.pausedAt': null,
  };
}

function roundEnd(room, ops, results, bonus, maxStreak) {
  const r = room.round;
  const correct = results.filter((x) => x.correct).length;
  const fastest = results.filter((x) => x.correct && x.ms > 400).sort((a, b) => a.ms - b.ms)[0];
  const entry = {
    round: room.roundNum || 1, guesserId: r.guesserId,
    guesserName: room.players?.[r.guesserId]?.name || '',
    correct, skips: results.length - correct, bonus, maxStreak,
    fastest: fastest ? { word: fastest.word, ms: fastest.ms } : null,
    golden: results.some((x) => x.golden && x.correct),
  };
  const unmask = modeOf(room) === 'imposter' && r.imposterId && room.players?.[r.imposterId];
  const updates = { state: unmask ? 'unmask' : 'summary', history: ops.arrayUnion(entry) };
  if (modeOf(room) === 'escalation' && room.escalation) {
    const got = new Set(results.filter((x) => x.correct).map((x) => x.word));
    let remaining = (room.escalation.remaining || []).filter((w) => !got.has(w));
    let phase = room.escalation.phase || 1;
    if (!remaining.length) {
      phase += 1;
      if (phase <= 3) remaining = shuffle(room.escalation.pool);
    }
    updates.escalation = { pool: room.escalation.pool, phase, remaining };
  }
  return updates;
}

export function endRound(room, ops, roundNum) {
  if (room.state !== 'playing' || room.roundNum !== roundNum) return null;
  const r = room.round;
  return roundEnd(room, ops, r.results || [], r.bonus || 0, r.maxStreak || 0);
}

// `index` is the word the scorekeeper was looking at, so a stale or doubled tap is ignored.
export function score(room, ops, { correct, buzzed = false, ms = null, index }) {
  if (room.state !== 'playing' || room.round.paused) return null;
  const r = room.round;
  if (r.index !== index) return null;
  const word = r.words[r.index];
  if (!word) return null;
  const golden = word === r.goldenWord;
  const streak = correct ? (r.streak || 0) + 1 : 0;
  const milestone = correct && streak % 3 === 0;
  const points = correct ? (golden ? 2 : 1) + (milestone ? 1 : 0) : 0;
  const delta = points - (!correct && room.settings?.skipPenalty ? 1 : 0);
  const entry = { i: r.index, word, correct, golden, ms, buzzed };
  const maxStreak = Math.max(r.maxStreak || 0, streak);
  const updates = {
    'round.index': r.index + 1,
    'round.results': ops.arrayUnion(entry),
    'round.streak': streak,
    'round.maxStreak': maxStreak,
  };
  if (milestone) updates['round.bonus'] = ops.increment(1);
  if (modeOf(room) !== 'escalation') updates.usedWords = ops.arrayUnion(word);
  // Never increment a player who has left: that would recreate a nameless ghost.
  if (delta && room.players?.[r.guesserId]) {
    updates[`players.${r.guesserId}.score`] = ops.increment(delta);
    const t = modeOf(room) === 'teams' && teamOf(room, r.guesserId);
    if (t) updates[`teamScores.${t}`] = ops.increment(delta);
  }
  if (r.index + 1 >= r.words.length) {
    Object.assign(updates, roundEnd(room, ops, [...(r.results || []), entry], (r.bonus || 0) + (milestone ? 1 : 0), maxStreak));
  }
  return updates;
}

export function unmask(room, ops, suspectId) {
  if (room.state !== 'unmask') return null;
  const { guesserId, imposterId } = room.round;
  const winner = suspectId === imposterId ? guesserId : imposterId;
  const updates = { state: 'summary', 'round.imposterGuessId': suspectId || '' };
  if (room.players?.[winner]) updates[`players.${winner}.score`] = ops.increment(2);
  return updates;
}

export function pause(room, ops, { paused, serverNow }) {
  if (room.state !== 'playing' || !!room.round.paused === paused) return null;
  const r = room.round;
  if (paused) return { 'round.paused': true, 'round.pausedAt': serverNow };
  const held = r.pausedAt ? Math.max(0, serverNow - r.pausedAt) : 0;
  return {
    'round.paused': false, 'round.pausedAt': null,
    'round.startsAt': r.startsAt + held, 'round.endsAt': r.endsAt + held,
  };
}

export function next(room, ops, roundNum, rng = Math.random) {
  if (room.state !== 'summary' || room.roundNum !== roundNum) return null;
  if (gameIsDecided(room) || playerIds(room).length < 2) return { state: 'gameover', round: null };
  const a = assignments(room, rng);
  const words = modeOf(room) === 'escalation'
    ? shuffle(room.escalation?.remaining || [], rng)
    : buildRoundWords(room, rng);
  const updates = {
    state: 'intro', roundNum: (room.roundNum || 1) + 1, upQueue: a.queue,
    round: makeRound(room, a.guesserId, a.scorerId, words, a.imposterId, rng),
  };
  if (a.teams) updates.teams = a.teams;
  return updates;
}

export const endGame = (room) => (['intro', 'playing', 'unmask', 'summary'].includes(room.state)
  ? { state: 'gameover', round: null } : null);

export function skipGuesser(room, ops, rng = Math.random) {
  if (room.state !== 'intro') return null;
  const r = room.round;
  const pool = playerIds(room).filter((id) => id !== r.guesserId && id !== r.scorerId);
  if (!pool.length) {
    // Two players: swap roles.
    return playerIds(room).includes(r.scorerId)
      ? { 'round.guesserId': r.scorerId, 'round.scorerId': r.guesserId } : null;
  }
  const guesserId = pick(pool, rng);
  return { 'round.guesserId': guesserId, upQueue: (room.upQueue || []).filter((id) => id !== guesserId) };
}

export function toLobby(room, ops) {
  if (room.state === 'lobby') return null;
  const updates = {
    state: 'lobby', round: null, roundNum: 0, upQueue: [], history: [],
    teams: ops.deleteField(), teamScores: ops.deleteField(), escalation: ops.deleteField(),
  };
  for (const id of playerIds(room)) updates[`players.${id}.score`] = 0;
  return updates;
}

export function leave(room, ops, id, rng = Math.random) {
  if (!room.players?.[id]) return null;
  const remaining = playerIds(room).filter((p) => p !== id);
  const updates = { [`players.${id}`]: ops.deleteField() };
  if (room.hostId === id && remaining.length) updates.hostId = remaining[0];
  updates.upQueue = (room.upQueue || []).filter((p) => p !== id);
  if (room.teams) {
    updates.teams = {
      red: room.teams.red.filter((p) => p !== id),
      blue: room.teams.blue.filter((p) => p !== id),
    };
  }
  if (room.state === 'lobby' || room.state === 'gameover') return updates;
  if (remaining.length < 2) return { ...updates, state: 'gameover', round: null };
  const r = room.round;
  if (!r) return updates;
  let { guesserId, scorerId } = r;
  if (guesserId === id) {
    if (room.state === 'playing') {
      Object.assign(updates, roundEnd(room, ops, r.results || [], r.bonus || 0, r.maxStreak || 0));
      if (updates.state === 'unmask') updates.state = 'summary';
    } else if (room.state === 'unmask') {
      Object.assign(updates, unmask(room, ops, ''));
    } else if (room.state === 'intro') {
      const pool = remaining.filter((p) => p !== scorerId);
      guesserId = pick(pool.length ? pool : remaining, rng);
      updates['round.guesserId'] = guesserId;
    }
  }
  if (scorerId === id || scorerId === guesserId) {
    const pool = remaining.filter((p) => p !== guesserId);
    updates['round.scorerId'] = pick(pool.length ? pool : remaining, rng);
  }
  return updates;
}

export function claimHost(room, ops, id) {
  return room.players?.[id] && room.hostId !== id ? { hostId: id } : null;
}

export function awards(room) {
  const byRound = {};
  for (const e of room.history || []) byRound[e.round] = e;
  const H = Object.values(byRound);
  const out = [];
  const best = (list, val) => [...list].sort((a, b) => val(b) - val(a))[0];
  const sum = (key) => {
    const acc = {};
    for (const e of H) acc[e.guesserId] = (acc[e.guesserId] || 0) + Number(e[key] || 0);
    return Object.entries(acc).sort((a, b) => b[1] - a[1])[0];
  };
  const fast = best(H.filter((e) => e.fastest), (e) => -e.fastest.ms);
  if (fast) out.push({ icon: 'bolt', title: 'Speed Demon', who: fast.guesserId, detail: `"${fast.fastest.word}" in ${(fast.fastest.ms / 1000).toFixed(1)}s` });
  const hot = best(H.filter((e) => e.maxStreak >= 3), (e) => e.maxStreak);
  if (hot) out.push({ icon: 'flame', title: 'On Fire', who: hot.guesserId, detail: `${hot.maxStreak} in a row` });
  const sharp = best(H.filter((e) => e.correct > 0), (e) => e.correct);
  if (sharp) out.push({ icon: 'target', title: 'Sharpshooter', who: sharp.guesserId, detail: `${sharp.correct} in one round` });
  const gold = sum('golden');
  if (gold?.[1]) out.push({ icon: 'star', title: 'Golden Touch', who: gold[0], detail: `${gold[1]} golden word${gold[1] > 1 ? 's' : ''}` });
  const skip = sum('skips');
  if (skip?.[1] >= 3) out.push({ icon: 'skip', title: 'Skip Captain', who: skip[0], detail: `${skip[1]} skips` });
  return out;
}
