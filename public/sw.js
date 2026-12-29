// Next Up service worker — bump VERSION (via ?v= in the registration URL) to bust caches
const VERSION = new URL(self.location).searchParams.get('v') || 'dev';
const CACHE = `nextup-${VERSION}`;

const CORE = [
  './',
  'index.html',
  'styles.css',
  'js/main.js',
  'js/update.js',
  'js/game.js',
  'js/rules.js',
  'js/session.js',
  'js/store.js',
  'js/localdb.js',
  'js/ui.js',
  'js/art.js',
  'js/audio.js',
  'js/fx.js',
  'js/profile.js',
  'js/recap.js',
  'decks.js',
  'wordcodes.js',
  'version.js',
  'firebase-config.js',
  'manifest.webmanifest',
  'icons/icon-192.png',
  'icons/icon-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(CORE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Network-first for same-origin (always fresh when online), cache fallback for offline.
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
    e.respondWith(caches.match(e.request).then((hit) => hit || fetch(e.request).then((res) => {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put(e.request, copy));
      return res;
    })));
    return;
  }
  if (url.origin !== self.location.origin || url.searchParams.has('nocache')) return;
  e.respondWith(
    // cache: 'no-cache' forces revalidation with the server so the browser's
    // HTTP cache can never serve a stale app after a deploy
    fetch(e.request, { cache: 'no-cache' })
      .then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(e.request, copy));
        return res;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true })
        .then((hit) => hit || caches.match('index.html')))
  );
});
