// Synthesised sound: no audio files. Everything is off until the player turns it on.
import { profileKey } from './store.js';

const get = (k) => localStorage.getItem(profileKey + k);
const set = (k, v) => localStorage.setItem(profileKey + k, v);
export const soundOn = () => get('nextup_sound') === 'on';
export const musicOn = () => get('nextup_music') === 'on';
export const announcerOn = () => get('nextup_announcer') === 'on';

let ctx = null;
let master = null;
export function unlock() {
  if (!soundOn() && !musicOn()) return;
  try {
    if (!ctx) {
      ctx = new (window.AudioContext || window.webkitAudioContext)();
      const comp = ctx.createDynamicsCompressor();
      master = ctx.createGain();
      master.gain.value = 0.8;
      master.connect(comp).connect(ctx.destination);
    }
    if (ctx.state === 'suspended') ctx.resume();
  } catch { /* no audio */ }
}

function tone(freq, at = 0, dur = 0.15, vol = 0.2, type = 'triangle', slideTo = null) {
  const t = ctx.currentTime + at;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(master);
  o.start(t);
  o.stop(t + dur + 0.02);
}

const notes = (list, gap, dur, vol, type) => list.forEach((f, i) => tone(f, i * gap, dur, vol, type));

const SOUNDS = {
  tap: () => tone(520, 0, 0.06, 0.12, 'sine', 700),
  join: () => notes([523, 784], 0.07, 0.14, 0.14),
  correct: () => { notes([659, 988, 1319], 0.055, 0.16, 0.2); },
  golden: () => { notes([784, 988, 1175, 1568, 2093], 0.065, 0.28, 0.18); },
  streak: (n = 3) => { const b = 440 * 2 ** (Math.min(n, 12) / 12); notes([b, b * 1.25, b * 1.5, b * 2], 0.06, 0.18, 0.18, 'square'); },
  skip: () => tone(320, 0, 0.18, 0.16, 'sawtooth', 140),
  buzz: () => { tone(150, 0, 0.16, 0.25, 'square'); tone(118, 0.17, 0.28, 0.25, 'square'); },
  count: () => tone(440, 0, 0.14, 0.22, 'square'),
  go: () => { tone(880, 0, 0.35, 0.22, 'square'); tone(1320, 0, 0.35, 0.12); },
  tick: () => tone(1500, 0, 0.04, 0.14, 'square'),
  heart: () => { tone(90, 0, 0.12, 0.4, 'sine'); tone(72, 0.14, 0.14, 0.35, 'sine'); },
  end: () => { tone(220, 0, 0.7, 0.28, 'sawtooth', 110); tone(165, 0, 0.7, 0.2, 'square', 82); },
  turn: () => notes([587, 740, 880, 1175], 0.09, 0.22, 0.2),
  fanfare: () => {
    [[523, 0], [523, 0.14], [523, 0.28], [659, 0.45], [587, 0.68], [659, 0.86], [784, 1.04]]
      .forEach(([f, t], i) => { tone(f, t, i === 6 ? 0.9 : 0.2, 0.18, 'square'); tone(f / 2, t, i === 6 ? 0.9 : 0.2, 0.14); });
  },
};

export function play(name, arg) {
  if (!soundOn()) return;
  unlock();
  try { SOUNDS[name]?.(arg); } catch { /* no audio */ }
}

// A small looping groove for the lobby and results screens.
const BASS = [131, 131, 196, 165, 175, 175, 220, 196];
const LEAD = [523, 0, 659, 784, 0, 659, 587, 0, 698, 0, 880, 1047, 0, 784, 659, 587];
let loop = null;
let step = 0;
export function music(wanted) {
  const on = wanted && musicOn() && !document.hidden;
  if (!on) { clearInterval(loop); loop = null; return; }
  if (loop) return;
  unlock();
  if (!ctx) return;
  loop = setInterval(() => {
    const i = step++ % 16;
    if (i % 2 === 0) tone(BASS[i / 2], 0, 0.3, 0.09, 'triangle');
    if (LEAD[i]) tone(LEAD[i], 0, 0.14, 0.035, 'square');
    if (i % 4 === 2) tone(5200, 0, 0.025, 0.02, 'square');
  }, 250);
}

export function announce(text) {
  if (!announcerOn()) return;
  try {
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.rate = 1.05;
    speechSynthesis.speak(u);
  } catch { /* not supported */ }
}

export function toggle(key) {
  set(key, get(key) === 'on' ? 'off' : 'on');
  unlock();
  return get(key) === 'on';
}

export function buzz(pattern) {
  try { navigator.vibrate?.(pattern); } catch { /* fine */ }
}
