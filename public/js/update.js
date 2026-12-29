// Keeps every phone on the latest version. A newer build is applied by itself, but only
// between rounds, so nobody's screen reloads while they are playing.
import { APP_VERSION } from '../version.js';

const CHECK_EVERY_MS = 5 * 60 * 1000;
const MIN_GAP_MS = 60 * 1000;
const RETRY_MS = 10 * 60 * 1000;
const SAFE_SCREENS = ['home', 'lobby', 'summary', 'over'];

// Refresh the browser's copy of every file the app loaded, then reload. Without this a
// reload can reuse files GitHub Pages told the browser to keep for ten minutes.
export async function reloadFresh() {
  try {
    const files = performance.getEntriesByType('resource')
      .map((e) => e.name.split('?')[0])
      .filter((url) => url.startsWith(location.origin) && /\.(js|css|webmanifest)$/.test(url));
    await Promise.race([
      Promise.all([location.pathname, ...new Set(files)].map((url) => fetch(url, { cache: 'reload' }))),
      new Promise((done) => setTimeout(done, 6000)),
    ]);
  } catch { /* reload anyway */ }
  location.reload();
}

function safeToReload() {
  const typing = /^(INPUT|TEXTAREA)$/.test(document.activeElement?.tagName);
  return SAFE_SCREENS.includes(document.body.dataset.screen) && !typing
    && !document.body.classList.contains('busy') && !document.querySelector('#sheet.open');
}

export function startAutoUpdate({ beforeReload, onStuck }) {
  let waiting = null; // newer version we have seen but not applied yet
  let lastCheck = 0;
  let reloading = false;

  async function apply() {
    if (!waiting || reloading || !safeToReload()) return;
    // If we already reloaded for this version and are still old, don't loop.
    const [tried, at] = (sessionStorage.getItem('nextup_updated') || '').split('@');
    if (tried === waiting && Date.now() - Number(at) < RETRY_MS) return onStuck();
    reloading = true;
    sessionStorage.setItem('nextup_updated', `${waiting}@${Date.now()}`);
    beforeReload();
    await reloadFresh();
  }

  async function check() {
    if (document.hidden || Date.now() - lastCheck < MIN_GAP_MS) return;
    lastCheck = Date.now();
    try {
      const res = await fetch(`version.js?nocache=${lastCheck}`, { cache: 'no-store' });
      const found = res.ok && (await res.text()).match(/APP_VERSION\s*=\s*'([^']+)'/)?.[1];
      // Versions are YYYY.MM.DD.NN, so text order is age order. Never "update" backwards.
      if (found && found > APP_VERSION) waiting = found;
    } catch { /* offline: try again later */ }
    apply();
  }

  check();
  setInterval(check, CHECK_EVERY_MS);
  setInterval(apply, 2000);
  document.addEventListener('visibilitychange', check);
  addEventListener('online', check);
}
