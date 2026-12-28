// In-game screens: reveal, play, unmask, round summary and the finale.
import * as rules from './rules.js';
import * as audio from './audio.js';
import { icon, mascot } from './art.js';
import { burst, confetti, popText, clear } from './fx.js';
import { $, esc, html, on, toast, chip } from './ui.js';
import { shareRecap } from './recap.js';
import { loadStats } from './profile.js';
import { DECKS } from '../decks.js';

const RING = 2 * Math.PI * 54;

export function createGameScreens({ session, me, pref, run }) {
  let room = null;
  let name = 'intro';
  let key = null;           // state:round of the screen currently on display
  let anchor = null;        // local time the countdown began
  let synced = false;
  let pausedLocal = null;
  let timer = null;
  let lastSecond = null;
  let seenIndex = null;
  let wordShownAt = null;
  let tapLock = false;
  let since = 0;            // when this screen appeared (for "player missing?" rescues)
  let nudges = 0;
  let lastReaction = null;
  let lastReactionSent = 0;
  let timeUp = false;

  const round = () => room.round || {};
  const isTV = () => session.spectator;
  const isHost = () => room.hostId === me && !isTV();
  const isScorer = () => round().scorerId === me && !isTV();
  const isGuesser = () => round().guesserId === me && !isTV();
  const player = (id) => room.players?.[id];
  const nameOf = (id) => player(id)?.name || 'Someone';
  const teamName = (t) => (room.settings.teamNames?.[t] || '').trim() || (t === 'red' ? 'Red Team' : 'Blue Team');
  const phase = () => rules.PHASES[room.escalation?.phase] || rules.PHASES[1];

  // -------------------------------------------------------- clock
  function refreshAnchor() {
    if (room?.state !== 'playing') { anchor = null; synced = false; return; }
    const r = round();
    if (r.startsAt && r.synced) {
      // Hold rather than guess until this phone has read the shared server clock.
      anchor = session.clockReady() ? session.toLocal(r.startsAt) - rules.COUNTDOWN_MS : null;
      synced = true;
    } else {
      if (anchor == null || synced) anchor = Date.now();
      synced = false;
    }
    if (anchor != null && !timer) {
      timer = setInterval(tick, 100);
      tick();
    }
  }

  function stopTimer() {
    clearInterval(timer);
    timer = null;
    lastSecond = null;
    $('#overlay').className = 'overlay';
    document.body.classList.remove('urgent', 'dimmed');
  }

  function overlay(kind, markup) {
    const el = $('#overlay');
    el.className = kind ? `overlay open ${kind}` : 'overlay';
    if (kind) html(el, markup);
  }

  function tick() {
    if (room?.state !== 'playing' || anchor == null) return stopTimer();
    if (round().paused) {
      pausedLocal = pausedLocal || Date.now();
      document.body.classList.remove('urgent');
      overlay('paused', `<div>${icon('pause', 'huge')}<h1>Paused</h1>
        ${isScorer() || isHost() ? '<button class="btn btn-gold" data-act="resume">Resume</button>' : '<p class="dim">Hang tight…</p>'}</div>`);
      return;
    }
    if (pausedLocal) {
      if (!synced) anchor += Date.now() - pausedLocal;
      pausedLocal = null;
      overlay(null);
    }
    const elapsed = Date.now() - anchor;
    if (elapsed < rules.COUNTDOWN_MS) {
      const n = Math.min(3, Math.ceil((rules.COUNTDOWN_MS - elapsed) / 1000));
      if (n !== lastSecond) {
        lastSecond = n;
        audio.play('count');
        $('#overlay')._html = null;
      }
      overlay('count', `<div><p>${isGuesser() ? 'Phone face down!' : `${esc(nameOf(round().guesserId))} is up`}</p><span class="count-num">${n}</span></div>`);
      return;
    }
    if ($('#overlay').classList.contains('count')) {
      overlay(null);
      audio.play('go');
      if (isScorer()) wordShownAt = Date.now();
    }
    const total = (room.settings.roundSeconds || 60) * 1000;
    const left = Math.max(0, Math.min(total, rules.COUNTDOWN_MS + total - elapsed));
    const seconds = Math.ceil(left / 1000);
    const ring = $('#ring');
    if (ring) {
      ring.style.strokeDashoffset = String(RING * (1 - left / total));
      $('#seconds').textContent = seconds;
    }
    document.body.classList.toggle('urgent', seconds <= 10 && !isGuesser());
    if (!isGuesser() && seconds > 0 && seconds !== lastSecond) {
      lastSecond = seconds;
      if (seconds <= 5) audio.play('tick');
      else if (seconds <= 10) audio.play('heart');
    }
    if (left <= 0 && !timeUp) {
      timeUp = true;
      const n = room.roundNum;
      audio.buzz(isGuesser() ? [200, 80, 200] : [120, 60, 120]);
      if (!isGuesser()) audio.play('end');
      // The scorekeeper's phone ends the round; others follow only if it has dropped.
      const finish = () => {
        if (room?.state === 'playing' && room.roundNum === n) session.commit(rules.endRound, n).catch(() => { timeUp = false; });
      };
      if (isScorer()) finish();
      else if (!isTV()) setTimeout(finish, 4000);
    }
  }

  // -------------------------------------------------------- render
  function render(next) {
    room = next;
    const nextKey = `${room.state}:${room.roundNum || 0}:${round().guesserId || ''}:${round().scorerId || ''}`;
    const changed = nextKey !== key;
    const stateChanged = !key || key.split(':').slice(0, 2).join(':') !== nextKey.split(':').slice(0, 2).join(':');
    if (stateChanged) {
      stopTimer();
      anchor = null;
      pausedLocal = null;
      seenIndex = null;
      timeUp = false;
      clear(); // no leftover confetti on the next screen
    }
    if (changed) since = Date.now();
    key = nextKey;
    refreshAnchor();
    wake(room.state === 'playing' || room.state === 'intro');

    ({ intro, playing, unmask, summary, gameover })[room.state]?.(stateChanged, changed);

    const rx = room.lastReaction;
    if (rx && lastReaction !== null && rx.ts !== lastReaction) floatReaction(rx.emoji, rx.name);
    lastReaction = rx?.ts || 0;

    if (stateChanged && (room.state === 'summary' || room.state === 'gameover')) rememberWords(room.usedWords);
  }

  function intro(stateChanged, changed) {
    name = 'intro';
    const r = round();
    const mode = rules.modeOf(room);
    const team = mode === 'teams' && rules.teamOf(room, r.guesserId);
    const note = mode === 'escalation' ? `<div class="banner"><b>Phase ${room.escalation?.phase}: ${phase().name}</b><span>${phase().rule}</span></div>`
      : mode === 'imposter' && r.imposterId ? '<div class="banner pink"><b>Imposter alert</b><span>One clue-giver secretly sees a decoy word.</span></div>'
        : mode === 'taboo' ? '<div class="banner pink"><b>Taboo</b><span>Forbidden clues get buzzed.</span></div>'
          : team ? `<div class="banner team-${team}"><b>${esc(teamName(team))} is up</b><span>Only teammates shout. The other team stays quiet!</span></div>` : '';

    if (changed) {
      html('#screen-intro', `
        <p class="eyebrow">Round ${room.roundNum || 1}</p>
        <h1 class="next-title">${isGuesser() ? "You're up!" : 'Next up'}</h1>
        <div class="spotlight">
          <div class="reel" id="reel">${mascot(player(r.guesserId)?.avatar)}</div>
          <h2 class="star-name">${esc(nameOf(r.guesserId))}</h2>
        </div>
        <div class="scorer-line">${chip(player(r.scorerId))}<span>${isScorer() ? 'That’s you! You keep score' : 'keeps score'}</span></div>
        <div id="intro-note"></div>
        <div id="intro-actions" class="footer"></div>`);
      spinReel(r.guesserId);
      nudges = 0;
      audio.announce(`Round ${room.roundNum || 1}! ${nameOf(r.guesserId)}, you're up! ${nameOf(r.scorerId)} keeps score.`);
    }
    html('#intro-note', note);
    const stale = Date.now() - since > 15000;
    html('#intro-actions', isGuesser()
      ? `<p class="big-hint">Tap, then lay your phone <b>face down</b></p>
         <button class="btn btn-gold btn-xl glow" data-act="ready">I’m ready</button>`
      : `<p class="waiting">Waiting for ${esc(nameOf(r.guesserId))}<i></i><i></i><i></i></p>
         ${stale && (isScorer() || isHost()) ? '<button class="text-btn" data-act="skipGuesser">Missing? Pick someone else</button>' : ''}`);
  }

  // Slot-machine reveal of who's up.
  function spinReel(finalId) {
    const reel = $('#reel');
    const faces = rules.playerIds(room).map((id) => player(id).avatar);
    let step = 0;
    const steps = faces.length > 1 && !matchMedia('(prefers-reduced-motion: reduce)').matches ? 12 : 0;
    const spot = reel.parentElement;
    const spin = () => {
      if (!reel.isConnected) return;
      if (step >= steps) {
        reel.innerHTML = mascot(player(finalId)?.avatar);
        spot.classList.add('landed');
        const b = reel.getBoundingClientRect();
        burst(b.x + b.width / 2, b.y + b.height / 2, { count: 34, star: true });
        if (isGuesser()) { audio.play('turn'); audio.buzz([90, 70, 90, 70, 160]); } else audio.play('join');
        return;
      }
      reel.innerHTML = mascot(faces[step % faces.length]);
      audio.play('tap');
      step += 1;
      setTimeout(spin, 60 + step * step);
    };
    spot.classList.remove('landed');
    spin();
  }

  const ringMarkup = () => `<div class="ring"><svg viewBox="0 0 120 120">
      <circle class="track" cx="60" cy="60" r="54"/><circle class="value" id="ring" cx="60" cy="60" r="54" stroke-dasharray="${RING}" stroke-dashoffset="0"/></svg>
      <span id="seconds">${room.settings.roundSeconds || 60}</span></div>`;

  function playing(stateChanged, changed) {
    name = 'play';
    const r = round();
    const mode = rules.modeOf(room);
    const got = (r.results || []).filter((x) => x.correct).length;
    const last = (r.results || [])[(r.results || []).length - 1];
    const moved = seenIndex !== null && r.index !== seenIndex && last;
    seenIndex = r.index;
    document.body.classList.toggle('dimmed', isGuesser());

    if (isGuesser()) {
      if (changed) {
        html('#screen-play', `<div class="ears">
          <div class="waves"><i></i><i></i><i></i>${mascot(player(me)?.avatar)}</div>
          <h1>Ears up!</h1><p>Phone face down. Shout your guesses!</p>
          <div class="got-count"><b id="got">0</b><small>correct</small></div></div>`);
      }
      $('#got').textContent = got;
      if (moved) audio.buzz(last.correct ? [40, 40, 60] : 20);
      return;
    }

    if (changed) {
      html('#screen-play', `
        <div class="hud">
          <div class="hud-side"><small>Guessing</small>${chip(player(r.guesserId))}</div>
          ${ringMarkup()}
          <div class="hud-side right"><small>Got it</small><b id="tally" class="tally">0</b></div>
        </div>
        <div id="combo" class="combo"></div>
        <div id="role-note"></div>
        <div class="card-stack"><div id="card" class="word-card"></div></div>
        <p id="hint" class="dim center"></p>
        <div id="controls" class="footer"></div>`);
    }

    $('#tally').textContent = got;
    const streak = r.streak || 0;
    html('#combo', streak >= 2 ? `<span class="${streak >= 3 ? 'hot' : ''}">${icon('flame')} ${streak} in a row${streak % 3 === 2 ? ' · next one is bonus!' : ''}</span>` : '');

    const imposter = r.imposterId === me && !isTV();
    html('#role-note', imposter ? '<div class="banner pink"><b>You’re the imposter</b><span>Your word is a decoy. Blend in!</span></div>'
      : mode === 'escalation' ? `<div class="banner"><b>Phase ${room.escalation?.phase}: ${phase().name}</b></div>` : '');

    const real = r.words[r.index];
    const word = isTV() ? `${nameOf(r.guesserId)} is guessing`
      : (imposter ? r.decoyWords?.[r.index] : real) || 'Deck cleared!';
    const golden = !isTV() && !imposter && real === r.goldenWord;
    const no = mode === 'taboo' && !isTV() && rules.TABOO_MAP[real];
    const card = $('#card');
    const markup = `
      <p class="card-deck">${golden ? 'Golden word · double points' : esc(deckLabel())}</p>
      <p class="word ${word.length > 14 ? 'long' : ''}">${esc(word)}</p>
      ${no ? `<div class="forbidden"><small>Don’t say</small>${no.map((w) => `<span>${esc(w)}</span>`).join('')}</div>` : ''}`;

    if (moved) {
      // Fling the old card away in the direction of the call.
      const ghost = card.cloneNode(true);
      ghost.removeAttribute('id');
      ghost.style.transform = '';
      ghost.className = `${card.className.replace('deal', '')} fly ${last.correct ? 'yes' : 'no'}`;
      card.parentElement.appendChild(ghost);
      setTimeout(() => ghost.remove(), 500);
      feedback(last, card);
    }
    const fresh = moved || card._html == null;
    html(card, markup);
    card.classList.toggle('golden', golden);
    if (fresh) {
      card.style.transform = '';
      card.classList.remove('deal');
      void card.offsetWidth;
      card.classList.add('deal');
    }

    const team = mode === 'teams' && rules.teamOf(room, me) !== rules.teamOf(room, r.guesserId);
    $('#hint').textContent = isScorer() ? (mode === 'taboo' ? 'Buzz any forbidden word' : 'Swipe right: got it · left: skip')
      : isTV() ? 'Shout clues. Don’t say the word!'
        : team ? 'Other team’s turn. Stay quiet!'
          : mode === 'escalation' ? phase().rule : `Shout clues to ${nameOf(r.guesserId)}!`;

    html('#controls', isScorer() ? `<div class="score-row">
        <button class="score-btn no" data-act="skip">${icon('cross')}<span>Skip</span></button>
        ${mode === 'taboo' ? `<button class="score-btn warn" data-act="buzz">${icon('bell')}<span>Buzz</span></button>` : ''}
        <button class="score-btn yes" data-act="correct">${icon('check')}<span>Got it</span></button></div>`
      : isTV() ? '' : `<div class="reactions">${['😂', '🔥', '😱', '👏'].map((e) => `<button data-act="react" data-value="${e}">${e}</button>`).join('')}</div>`);
  }

  function feedback(entry, card) {
    const b = card.getBoundingClientRect();
    const x = b.x + b.width / 2, y = b.y + b.height / 2;
    const textY = b.y + b.height * 0.22; // keep the score clear of the next word
    const flash = $('#flash');
    flash.className = '';
    void flash.offsetWidth;
    flash.className = entry.correct ? 'yes' : 'no';
    if (entry.correct) {
      const streak = round().streak || 0;
      const bonus = streak > 0 && streak % 3 === 0;
      burst(x, y, entry.golden ? { count: 70, star: true, power: 13, colors: ['#ffd23f', '#fff1a8', '#ffb627'] } : { count: 30 + Math.min(streak, 8) * 6, power: 10 });
      popText(`+${(entry.golden ? 2 : 1) + (bonus ? 1 : 0)}`, x, textY, entry.golden ? 'gold' : '');
      audio.play(entry.golden ? 'golden' : bonus ? 'streak' : 'correct', streak);
      audio.buzz(entry.golden ? [40, 40, 80] : 30);
    } else {
      popText(entry.buzzed ? 'Buzzed!' : 'Skip', x, textY, 'no');
      audio.play(entry.buzzed ? 'buzz' : 'skip');
      audio.buzz(15);
    }
  }

  const deckLabel = () => (rules.modeOf(room) === 'taboo' ? 'Taboo'
    : room.settings.deck === 'custom' ? 'Your own words'
      : (DECKS[room.settings.deck] || DECKS.mix).label.replace(/^\P{L}+/u, '').replace(/\s*\(.*\)$/, ''));

  async function score(correct, buzzed = false) {
    if (!room || room.state !== 'playing' || !isScorer() || tapLock || round().paused) return;
    if (anchor == null || Date.now() - anchor < rules.COUNTDOWN_MS) return;
    tapLock = true;
    setTimeout(() => { tapLock = false; }, 350);
    const ms = wordShownAt ? Date.now() - wordShownAt : null;
    wordShownAt = Date.now();
    await run(session.apply(rules.score, { correct, buzzed, ms, index: round().index }));
  }

  function unmask(stateChanged, changed) {
    name = 'unmask';
    const r = round();
    const suspects = rules.playerIds(room).filter((id) => id !== r.guesserId && id !== r.scorerId);
    if (changed) audio.play('turn');
    html('#screen-unmask', `
      <p class="eyebrow">Unmask</p><h1 class="next-title">Who was the imposter?</h1>
      <p class="dim center">${isGuesser() ? 'One of them was seeing a decoy. Catch them for +2. Miss and they get +2.' : `${esc(nameOf(r.guesserId))} is deciding…`}</p>
      <div class="suspects">${suspects.map((id) => `<button data-act="accuse" data-value="${esc(id)}" ${isGuesser() ? '' : 'disabled'}>${mascot(player(id).avatar)}<b>${esc(nameOf(id))}</b></button>`).join('')}</div>
      <div class="footer">${!isGuesser() && (isScorer() || isHost()) && Date.now() - since > 20000 ? '<button class="text-btn" data-act="skipUnmask">Guesser missing? Skip</button>' : ''}</div>`);
  }

  function standings() {
    const ids = rules.playerIds(room).sort((a, b) => (player(b).score || 0) - (player(a).score || 0));
    const target = rules.modeOf(room) === 'escalation' ? 0 : room.settings.targetScore || 0;
    const max = Math.max(1, target, ...ids.map((id) => player(id).score || 0));
    return `<ol class="board">${ids.map((id, i) => {
      const team = rules.modeOf(room) === 'teams' ? rules.teamOf(room, id) : null;
      const score = player(id).score || 0;
      return `<li class="${id === me ? 'me' : ''} ${team ? `team-${team}` : ''}" style="--i:${i}"><em>${i + 1}</em>${mascot(player(id).avatar)}
        <span><b>${esc(nameOf(id))}</b><u><i style="width:${Math.max(0, score) / max * 100}%"></i></u></span><strong>${score}</strong></li>`;
    }).join('')}</ol>`;
  }

  const teamScores = () => (rules.modeOf(room) === 'teams' && room.teamScores
    ? `<div class="versus">${['red', 'blue'].map((t) => `<div class="team-${t}"><small>${esc(teamName(t))}</small><b>${room.teamScores[t] || 0}</b></div>`).join('<em>vs</em>')}</div>` : '');

  function summary(stateChanged) {
    name = 'summary';
    const r = room.round || {};
    const results = r.results || [];
    const got = results.filter((x) => x.correct).length;
    const done = rules.gameIsDecided(room);
    const caught = r.imposterGuessId === r.imposterId;
    const escal = room.escalation;
    const canRun = isScorer() || (isHost() && (!player(r.scorerId) || Date.now() - since > 12000));
    if (stateChanged && got >= 3) confetti(60);
    html('#screen-summary', `
      <p class="eyebrow">Round ${room.roundNum || 1} complete</p>
      <div class="hero">${mascot(player(r.guesserId)?.avatar)}<div><b class="hero-num">${got}</b><span>${got === 1 ? 'word' : 'words'} for ${esc(nameOf(r.guesserId))}${r.bonus ? ` <em>+${r.bonus} streak bonus</em>` : ''}</span></div></div>
      ${r.imposterId ? `<div class="banner pink"><b>${esc(nameOf(r.imposterId))} was the imposter</b><span>${caught ? `Caught! +2 for ${esc(nameOf(r.guesserId))}` : 'Escaped! +2 for them'}</span></div>` : ''}
      ${rules.modeOf(room) === 'escalation' && escal ? `<div class="banner"><b>${escal.phase > 3 ? 'All three phases complete!' : `${escal.remaining.length} words left in phase ${escal.phase}`}</b></div>` : ''}
      ${teamScores()}
      ${results.length ? `<ul class="words">${results.map((x, i) => `<li class="${x.correct ? 'ok' : 'no'}${x.golden ? ' golden' : ''}" style="--i:${i}">${icon(x.correct ? (x.golden ? 'star' : 'check') : x.buzzed ? 'bell' : 'cross')}${esc(x.word)}</li>`).join('')}</ul>` : '<p class="dim center">No words this time. Next round!</p>'}
      <div class="panel">${standings()}</div>
      <div class="footer sticky">${canRun
        ? `<button class="btn btn-gold btn-xl glow" data-act="nextRound">${done ? `${icon('trophy')} Reveal the winner` : `${icon('play')} Next round`}</button>`
        : isTV() ? '' : `<p class="waiting">${esc(nameOf(r.scorerId))} has the controls<i></i><i></i><i></i></p>`}</div>`);
  }

  function gameover(stateChanged) {
    name = 'over';
    const win = rules.winners(room);
    const ids = rules.playerIds(room).sort((a, b) => (player(b).score || 0) - (player(a).score || 0));
    const headline = !win.ids.length ? 'Good game!'
      : win.team ? (win.ids.length > 1 ? 'It’s a tie!' : `${teamName(win.ids[0])} wins!`)
        : win.ids.length > 1 ? `${win.ids.map(nameOf).join(' & ')} tie!` : `${nameOf(win.ids[0])} wins!`;
    const places = [ids[1], ids[0], ids[2]];
    const medals = rules.awards(room).filter((a) => player(a.who));
    html('#screen-over', `
      <p class="eyebrow">The final</p><h1 class="winner-title">${esc(headline)}</h1>
      ${teamScores()}
      <div class="podium">${places.map((id, i) => {
        if (!id) return '<div></div>';
        const rank = 1 + ids.filter((o) => (player(o).score || 0) > (player(id).score || 0)).length;
        return `<div class="place p${[2, 1, 3][i]}">${rank === 1 ? icon('crown', 'crown') : ''}${mascot(player(id).avatar)}<b>${esc(nameOf(id))}</b><div class="block"><strong>${player(id).score || 0}</strong><small>${rank}</small></div></div>`;
      }).join('')}</div>
      ${medals.length ? `<div class="awards">${medals.map((a, i) => `<div style="--i:${i}">${icon(a.icon)}<b>${a.title}</b><span>${esc(nameOf(a.who))}</span><small>${esc(a.detail)}</small></div>`).join('')}</div>` : ''}
      ${ids.length > 3 ? `<div class="panel">${standings()}</div>` : ''}
      <div class="footer">
        ${isHost() ? `<button class="btn btn-gold btn-xl glow" data-act="playAgain">${icon('play')} Play again</button>`
          : isTV() ? '' : `<p class="waiting">The host can start another<i></i><i></i><i></i></p>${session.hostAway() ? '<button class="text-btn" data-act="claimHost">Host gone? Take over</button>' : ''}`}
        ${isTV() ? '' : `<button class="btn btn-ghost" data-act="recap">${icon('share')} Share the result</button>
        <button class="text-btn" data-act="leave">Leave room</button>`}
      </div>`);
    if (stateChanged) {
      confetti(220);
      setTimeout(() => confetti(120), 1400);
      audio.play('fanfare');
      audio.buzz([80, 40, 80, 40, 160]);
      audio.announce(`Game over! ${headline}`);
      recordStats(win);
      recordCrew(win);
    }
  }

  // -------------------------------------------------------- records
  const gameKey = () => `${room.code}:${room.createdAt || 0}:${(room.history || []).map((h) => h.round + h.guesserId).join('')}`;

  function rememberWords(words) {
    try {
      const prev = JSON.parse(pref.get('nextup_usedwords') || '[]');
      pref.set('nextup_usedwords', JSON.stringify([...new Set([...prev, ...(words || [])])].slice(-1500)));
    } catch { /* fine */ }
  }

  function recordStats(win) {
    if (isTV() || !player(me) || pref.get('nextup_last_game_key') === gameKey()) return;
    pref.set('nextup_last_game_key', gameKey());
    const s = loadStats(pref);
    s.games = (s.games || 0) + 1;
    if (win.ids.includes(win.team ? rules.teamOf(room, me) : me)) s.wins = (s.wins || 0) + 1;
    for (const e of room.history || []) {
      if (e.guesserId !== me) continue;
      s.correct = (s.correct || 0) + (e.correct || 0);
      s.skips = (s.skips || 0) + (e.skips || 0);
      s.bestStreak = Math.max(s.bestStreak || 0, e.maxStreak || 0);
      if (e.golden) s.golden = (s.golden || 0) + 1;
      if (e.fastest && (!s.fastestMs || e.fastest.ms < s.fastestMs)) s.fastestMs = e.fastest.ms;
    }
    pref.set('nextup_stats', JSON.stringify(s));
  }

  function recordCrew(win) {
    const crew = (room.settings.crew || '').trim();
    const slug = crew.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30);
    if (!isHost() || !slug || pref.get('nextup_last_crew_key') === gameKey()) return;
    pref.set('nextup_last_crew_key', gameKey());
    const inc = session.store.ops.increment;
    const data = { name: crew, updatedAt: Date.now(), players: {} };
    for (const id of rules.playerIds(room)) {
      const p = player(id);
      data.players[p.name.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'player'] = {
        name: p.name, avatar: p.avatar, points: inc(p.score || 0), games: inc(1),
        wins: inc(win.ids.includes(win.team ? rules.teamOf(room, id) : id) ? 1 : 0),
      };
    }
    session.store.set('crews', slug, data, { merge: true }).catch(console.error);
  }

  // -------------------------------------------------------- extras
  function floatReaction(emoji, from) {
    const el = document.createElement('div');
    el.className = 'floating';
    el.innerHTML = `<span>${esc(emoji)}</span><small>${esc(from)}</small>`;
    el.style.left = `${8 + Math.random() * 74}vw`;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 2400);
  }

  let lock = null;
  async function wake(want) {
    try {
      if (want && !lock && navigator.wakeLock && !document.hidden) {
        lock = await navigator.wakeLock.request('screen');
        lock.addEventListener('release', () => { lock = null; });
      } else if (!want && lock) await lock.release();
    } catch { /* not supported */ }
  }

  // Swipe the card (scorekeeper only).
  let drag = null;
  const playEl = $('#screen-play');
  playEl.addEventListener('pointerdown', (e) => {
    const card = e.target.closest('#card');
    if (!card || !room || !isScorer()) return;
    drag = { x: e.clientX, card };
    card.setPointerCapture(e.pointerId);
  });
  playEl.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.x;
    drag.card.style.transform = `translateX(${dx}px) rotate(${dx / 22}deg)`;
    drag.card.dataset.lean = dx > 50 ? 'yes' : dx < -50 ? 'no' : '';
  });
  const release = (e) => {
    if (!drag) return;
    const dx = e.type === 'pointercancel' ? 0 : e.clientX - drag.x;
    const { card } = drag;
    drag = null;
    card.dataset.lean = '';
    card.style.transform = '';
    if (Math.abs(dx) > 90) score(dx > 0);
  };
  playEl.addEventListener('pointerup', release);
  playEl.addEventListener('pointercancel', release);
  addEventListener('keydown', (e) => {
    if (name !== 'play' || !room || e.repeat) return;
    if (e.key === 'ArrowRight') score(true);
    if (e.key === 'ArrowLeft') score(false);
  });

  const pauseTo = (paused) => run(session.commit(rules.pause, { paused, serverNow: session.serverNow() }));

  on({
    ready: () => run(session.commit(rules.ready, { serverNow: session.serverNow(), synced: session.clockReady() })),
    correct: () => score(true),
    skip: () => score(false),
    buzz: () => score(false, true),
    resume: () => pauseTo(false),
    skipGuesser: () => run(session.commit(rules.skipGuesser)).then((ok) => ok && toast('New guesser picked')),
    accuse: (el) => isGuesser() && run(session.commit(rules.unmask, el.dataset.value)),
    skipUnmask: () => run(session.commit(rules.unmask, '')),
    nextRound: () => run(session.commit(rules.next, room.roundNum)),
    playAgain: () => run(session.commit(rules.toLobby)),
    recap: () => shareRecap(room).catch(() => toast('Could not make the recap card')),
    react: (el) => {
      if (Date.now() - lastReactionSent < 1000) return;
      lastReactionSent = Date.now();
      session.store.update('rooms', session.code, { lastReaction: { emoji: el.dataset.value, name: nameOf(me), ts: Date.now() } }).catch(() => {});
    },
  });

  // Rescue buttons appear after a delay, and a waiting guesser gets nudged.
  setInterval(() => {
    if (!room || !session.room) return;
    if (['intro', 'unmask', 'summary', 'gameover'].includes(room.state)) {
      ({ intro, unmask, summary, gameover })[room.state](false, false);
    }
    if (room.state === 'intro' && isGuesser() && nudges < 6) {
      nudges += 1;
      audio.buzz([70, 60, 70]);
    }
  }, 5000);

  return {
    render,
    screenName: () => name,
    clock: () => { if (room) refreshAnchor(); },
    togglePause: () => pauseTo(!round().paused),
    reset() {
      if (key === null) return;
      stopTimer();
      wake(false);
      room = null;
      key = null;
      lastReaction = null;
    },
  };
}
