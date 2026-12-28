// Renders the shareable result card.
import * as rules from './rules.js';
import { mascot } from './art.js';
import { toast } from './ui.js';

function mascotImage(avatar) {
  const svg = mascot(avatar).replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400" ');
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  });
}

export async function shareRecap(room) {
  const W = 1080, H = 1350;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const c = canvas.getContext('2d');
  await document.fonts.ready;
  const display = (size) => `${size}px "Lilita One", "Arial Rounded MT Bold", sans-serif`;
  const body = (size) => `800 ${size}px Nunito, system-ui, sans-serif`;

  const bg = c.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#0d0824');
  bg.addColorStop(1, '#3b1d7a');
  c.fillStyle = bg;
  c.fillRect(0, 0, W, H);
  c.fillStyle = 'rgba(255,255,255,.05)';
  for (let i = 0; i < 18; i += 2) {
    c.beginPath();
    c.moveTo(W / 2, 400);
    c.arc(W / 2, 400, 1300, i * Math.PI / 9, (i + 1) * Math.PI / 9);
    c.fill();
  }

  c.textAlign = 'center';
  c.fillStyle = '#ffd23f';
  c.font = display(90);
  c.fillText('NEXT UP', W / 2, 125);
  c.fillStyle = 'rgba(255,255,255,.65)';
  c.font = body(34);
  c.fillText(new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' }), W / 2, 180);

  const ids = rules.playerIds(room).sort((a, b) => (room.players[b].score || 0) - (room.players[a].score || 0));
  const champ = room.players[ids[0]];
  if (champ) {
    c.drawImage(await mascotImage(champ.avatar), W / 2 - 170, 215, 340, 340);
    const win = rules.winners(room);
    const title = win.team ? (win.ids.length > 1 ? 'Team tie!' : `${room.settings.teamNames?.[win.ids[0]] || (win.ids[0] === 'red' ? 'Red Team' : 'Blue Team')} wins!`)
      : win.ids.length > 1 ? 'It’s a tie!' : `${champ.name} wins!`;
    c.fillStyle = '#fff';
    c.font = display(86);
    c.fillText(title, W / 2, 660, W - 100);
  }

  let y = 730;
  for (const [i, id] of ids.slice(0, 6).entries()) {
    const p = room.players[id];
    c.fillStyle = i === 0 ? 'rgba(255,210,63,.22)' : 'rgba(255,255,255,.09)';
    c.beginPath();
    c.roundRect(110, y, W - 220, 80, 24);
    c.fill();
    c.drawImage(await mascotImage(p.avatar), 130, y + 5, 70, 70);
    c.fillStyle = '#fff';
    c.textAlign = 'left';
    c.font = body(40);
    c.fillText(p.name, 225, y + 54, 600);
    c.fillStyle = '#ffd23f';
    c.textAlign = 'right';
    c.font = display(48);
    c.fillText(String(p.score || 0), W - 145, y + 56);
    y += 92;
  }
  c.textAlign = 'center';
  c.fillStyle = 'rgba(255,255,255,.45)';
  c.font = body(30);
  c.fillText(location.host + location.pathname.replace(/\/$/, ''), W / 2, H - 45);

  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  const file = new File([blob], 'nextup-recap.png', { type: 'image/png' });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: 'Next Up' }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  toast('Result card saved');
}
