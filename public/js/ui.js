// Small DOM toolkit shared by every screen.
import { icon, mascot } from './art.js';

export const $ = (sel, root = document) => root.querySelector(sel);
export const esc = (s) => String(s ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

// Only touch the DOM when the markup really changed, so animations don't restart.
export function html(el, markup) {
  if (typeof el === 'string') el = $(el);
  if (el && el._html !== markup) {
    el._html = markup;
    el.innerHTML = markup;
  }
  return el;
}

const actions = {};
export const on = (map) => Object.assign(actions, map);
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (!el || el.disabled) return;
  actions[el.dataset.act]?.(el, e);
});

let toastTimer = null;
export function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.remove('show');
  void t.offsetWidth;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 3000);
}

let onSheetClose = null;
export function openSheet(title, body, { onClose } = {}) {
  onSheetClose = onClose || null;
  const sheet = $('#sheet');
  sheet.innerHTML = `<div class="sheet-card" role="dialog" aria-modal="true" aria-label="${esc(title)}">
    <header class="sheet-head"><h2>${esc(title)}</h2>
      <button class="icon-btn" data-act="closeSheet" aria-label="Close">${icon('cross')}</button></header>
    <div class="sheet-body">${body}</div></div>`;
  sheet.classList.add('open');
}
export function closeSheet() {
  $('#sheet').classList.remove('open');
  onSheetClose?.();
  onSheetClose = null;
}
on({ closeSheet });
$('#sheet').addEventListener('click', (e) => { if (e.target.id === 'sheet') closeSheet(); });
addEventListener('keydown', (e) => { if (e.key === 'Escape') closeSheet(); });

export function confirmSheet(title, message, label, fn) {
  openSheet(title, `<p class="dim center">${esc(message)}</p>
    <button class="btn btn-pink" data-act="confirmYes">${esc(label)}</button>
    <button class="btn btn-ghost" data-act="closeSheet">Cancel</button>`);
  actions.confirmYes = () => { closeSheet(); fn(); };
}

export const chip = (player, extra = '') => `<span class="chip">${mascot(player?.avatar)}<b>${esc(player?.name || 'Someone')}</b>${extra}</span>`;
