// Canvas effects: the drifting stage backdrop and particle bursts.
const reduced = matchMedia('(prefers-reduced-motion: reduce)');

function fit(canvas) {
  const dpr = Math.min(devicePixelRatio || 1, 2);
  canvas.width = innerWidth * dpr;
  canvas.height = innerHeight * dpr;
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return ctx;
}

export function startStage(canvas) {
  let ctx = fit(canvas);
  addEventListener('resize', () => { ctx = fit(canvas); draw(0); });
  const motes = Array.from({ length: 42 }, () => ({
    x: Math.random(), y: Math.random(), r: 0.6 + Math.random() * 2.2,
    s: 0.004 + Math.random() * 0.012, p: Math.random() * 6.28,
  }));
  function draw(t) {
    const w = innerWidth, h = innerHeight, sec = t / 1000;
    ctx.clearRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'lighter';
    const beams = [[0.08, '--beam1', 0], [0.92, '--beam2', 2.1], [0.5, '--beam3', 4.2]];
    const style = getComputedStyle(document.documentElement);
    for (const [x, color, phase] of beams) {
      const sway = Math.sin(sec * 0.35 + phase) * 0.22;
      const ox = x * w, angle = Math.PI / 2 + sway + (0.5 - x) * 0.7;
      const len = h * 1.25, spread = 0.13;
      const g = ctx.createRadialGradient(ox, -20, 0, ox, -20, len);
      const c = style.getPropertyValue(color).trim() || '120,80,255';
      g.addColorStop(0, `rgba(${c},.34)`);
      g.addColorStop(1, `rgba(${c},0)`);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(ox, -20);
      ctx.lineTo(ox + Math.cos(angle - spread) * len, Math.sin(angle - spread) * len);
      ctx.lineTo(ox + Math.cos(angle + spread) * len, Math.sin(angle + spread) * len);
      ctx.fill();
    }
    for (const m of motes) {
      const y = ((m.y - sec * m.s) % 1 + 1) % 1;
      ctx.fillStyle = `rgba(255,236,190,${0.18 + 0.18 * Math.sin(sec * 1.7 + m.p)})`;
      ctx.beginPath();
      ctx.arc(m.x * w + Math.sin(sec * 0.6 + m.p) * 12, y * h, m.r, 0, 6.28);
      ctx.fill();
    }
    ctx.globalCompositeOperation = 'source-over';
  }
  let last = 0;
  (function frame(t) {
    // ~30fps is plenty for slow light and saves battery.
    if (t - last > 32 && !document.hidden && !document.body.classList.contains('dimmed')) {
      last = t;
      draw(t);
    }
    if (!reduced.matches) requestAnimationFrame(frame);
  })(0);
  draw(0);
}

let canvas = null;
let parts = [];
let running = false;
const COLORS = ['#ffd23f', '#ff5d73', '#2ee6a6', '#38c6ff', '#a97bff', '#fff'];

function ensure() {
  if (!canvas) {
    canvas = document.createElement('canvas');
    canvas.className = 'burst-canvas';
    document.body.appendChild(canvas);
  }
}

function run() {
  if (running) return;
  running = true;
  const ctx = fit(canvas);
  (function frame() {
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    parts = parts.filter((p) => p.life > 0 && p.y < innerHeight + 30);
    for (const p of parts) {
      p.vx *= 0.985; p.vy = p.vy * 0.985 + p.g; p.x += p.vx; p.y += p.vy; p.rot += p.vr; p.life -= 1;
      ctx.save();
      ctx.globalAlpha = Math.min(1, p.life / 30);
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = p.color;
      if (p.star) {
        ctx.beginPath();
        for (let i = 0; i < 10; i++) {
          const r = i % 2 ? p.size * 0.45 : p.size;
          ctx.lineTo(Math.cos(i * Math.PI / 5) * r, Math.sin(i * Math.PI / 5) * r);
        }
        ctx.fill();
      } else ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2 * Math.abs(Math.cos(p.rot * 2)) + 1);
      ctx.restore();
    }
    if (parts.length) requestAnimationFrame(frame);
    else { running = false; ctx.clearRect(0, 0, innerWidth, innerHeight); }
  })();
}

export function burst(x, y, { count = 40, colors = COLORS, star = false, power = 9 } = {}) {
  if (reduced.matches) return;
  ensure();
  for (let i = 0; i < count; i++) {
    const a = Math.random() * 6.28, v = power * (0.35 + Math.random() * 0.75);
    parts.push({
      x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 3, g: 0.25, rot: Math.random() * 6,
      vr: (Math.random() - 0.5) * 0.3, size: 6 + Math.random() * 8, life: 70 + Math.random() * 30,
      color: colors[i % colors.length], star,
    });
  }
  run();
}

export const clear = () => { parts = []; };

export function confetti(count = 180) {
  if (reduced.matches) return;
  ensure();
  for (let i = 0; i < count; i++) {
    parts.push({
      x: Math.random() * innerWidth, y: -20 - Math.random() * innerHeight * 0.6,
      vx: (Math.random() - 0.5) * 3, vy: 2 + Math.random() * 3, g: 0.07, rot: Math.random() * 6,
      vr: (Math.random() - 0.5) * 0.25, size: 9 + Math.random() * 9, life: 260,
      color: COLORS[i % COLORS.length], star: false,
    });
  }
  run();
}

export function popText(text, x, y, cls = '') {
  const el = document.createElement('div');
  el.className = `pop-text ${cls}`;
  el.textContent = text;
  el.style.left = `${x}px`;
  el.style.top = `${y}px`;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 1200);
}
