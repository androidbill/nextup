import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as R from '../public/js/rules.js';
import { applyUpdates, ops } from '../public/js/localdb.js';

const player = (name, joinedAt) => ({ name, avatar: 'm0', score: 0, joinedAt });
function lobby(n, mode = 'classic') {
  const room = R.newRoom({ code: 'GOLD', hostId: 'a', player: player('A', 1), ttlMs: 1000, now: 0 });
  room.settings.mode = mode;
  'bcdef'.slice(0, n - 1).split('').forEach((id, i) => { room.players[id] = player(id.toUpperCase(), i + 2); });
  return room;
}
const run = (room, fn, ...args) => {
  const u = fn(room, ops, ...args);
  return u ? applyUpdates(room, u) : room;
};
const playing = (n, mode) => run(run(lobby(n, mode), R.start), R.ready, { serverNow: 0, synced: true });
const tap = (room, correct = true) => run(room, R.score, { correct, index: room.round.index, ms: 900 });

test('start assigns different guesser and scorer and builds words', () => {
  const room = run(lobby(3), R.start);
  assert.equal(room.state, 'intro');
  assert.notEqual(room.round.guesserId, room.round.scorerId);
  assert.ok(room.round.words.length > 10);
});

test('start refuses when the mode needs more players', () => {
  assert.equal(R.start(lobby(3, 'teams'), ops), null);
  assert.match(R.startProblem(lobby(3, 'imposter')), /4\+/);
});

test('scoring awards points, streak bonus and ignores a stale tap', () => {
  let room = playing(3);
  room.round.goldenWord = null;
  const g = room.round.guesserId;
  room = tap(tap(tap(room)));
  assert.equal(room.players[g].score, 4);
  assert.equal(room.round.bonus, 1);
  assert.equal(R.score(room, ops, { correct: true, index: 0 }), null);
});

test('golden word is worth two', () => {
  let room = playing(2);
  room.round.goldenWord = room.round.words[0];
  room = tap(room);
  assert.equal(room.players[room.round.guesserId].score, 2);
});

test('a guesser who leaves mid-round is not recreated as a ghost', () => {
  let room = playing(4);
  const g = room.round.guesserId;
  const before = room;
  room = run(room, R.leave, g);
  assert.equal(room.players[g], undefined);
  assert.equal(room.state, 'summary');
  assert.equal(room.history.length, 1);
  // a scorer tap computed after they left writes no score for them
  const u = R.score({ ...before, players: room.players }, ops, { correct: true, index: 0 });
  assert.ok(!Object.keys(u).some((k) => k.startsWith(`players.${g}`)));
});

test('round ends only once and only for the current round', () => {
  let room = tap(playing(3));
  assert.equal(R.endRound(room, ops, 99), null);
  room = run(room, R.endRound, 1);
  assert.equal(room.state, 'summary');
  assert.equal(R.endRound(room, ops, 1), null);
});

test('late joiner enters the queue and gets a team', () => {
  let room = playing(4, 'teams');
  room = run(room, R.join, 'z', player('Zed', 99));
  assert.ok(room.upQueue.includes('z'));
  assert.ok(R.teamOf(room, 'z'));
});

test('ties are reported as ties', () => {
  const room = lobby(3);
  room.players.a.score = 5;
  room.players.b.score = 5;
  assert.deepEqual(R.winners(room).ids, ['a', 'b']);
});

test('everyone guesses once per cycle and never twice running', () => {
  let room = playing(4);
  const seen = [];
  for (let i = 0; i < 12; i++) {
    seen.push(room.round.guesserId);
    room = run(room, R.endRound, room.roundNum);
    room.settings.targetScore = 0;
    room = run(room, R.next, room.roundNum);
    room = run(room, R.ready, { serverNow: 0, synced: true });
  }
  assert.equal(new Set(seen.slice(0, 4)).size, 4);
  seen.slice(1).forEach((id, i) => assert.notEqual(id, seen[i]));
});

test('imposter round goes to unmask and pays the right side', () => {
  let room = playing(4, 'imposter');
  const { guesserId, imposterId } = room.round;
  room = run(room, R.endRound, 1);
  assert.equal(room.state, 'unmask');
  const caught = run(room, R.unmask, imposterId);
  assert.equal(caught.players[guesserId].score, 2);
  const missed = run(room, R.unmask, 'nobody');
  assert.equal(missed.players[imposterId].score, 2);
});

test('pause and resume shift the clock by the time held', () => {
  let room = playing(2);
  const ends = room.round.endsAt;
  room = run(room, R.pause, { paused: true, serverNow: 10000 });
  room = run(room, R.pause, { paused: false, serverNow: 25000 });
  assert.equal(room.round.endsAt, ends + 15000);
});

test('reaching the target ends the game on next', () => {
  let room = run(playing(3), R.endRound, 1);
  room.settings.targetScore = 10;
  room.players.a.score = 12;
  assert.equal(run(room, R.next, 1).state, 'gameover');
});

test('escalation advances phase when the pool is cleared', () => {
  let room = playing(2, 'escalation');
  while (room.state === 'playing') room = tap(room);
  assert.equal(room.escalation.phase, 2);
  assert.equal(room.escalation.remaining.length, 30);
});

test('host leaving hands over, and a stranded player can claim host', () => {
  const room = run(lobby(3), R.leave, 'a');
  assert.equal(room.hostId, 'b');
  assert.equal(run(room, R.claimHost, 'c').hostId, 'c');
});
