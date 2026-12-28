// Room storage. Production talks to Firestore. On localhost with ?local, the same
// interface runs on localStorage so several tabs or frames can play each other
// without touching the live database.
import { applyUpdates, ops as localOps, revive, plain } from './localdb.js';

const params = new URLSearchParams(location.search);
export const isLocal = ['localhost', '127.0.0.1'].includes(location.hostname) && params.has('local');
export const profileKey = isLocal ? `${params.get('p') || 'p1'}:` : '';

function withTimeout(promise, ms) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('timeout')), ms); }),
  ]).finally(() => clearTimeout(timer));
}

async function firestoreStore() {
  const base = 'https://www.gstatic.com/firebasejs/10.12.2/';
  const [{ initializeApp }, fs, { firebaseConfig }] = await Promise.all([
    import(`${base}firebase-app.js`),
    import(`${base}firebase-firestore.js`),
    import('../firebase-config.js'),
  ]);
  const db = fs.initializeFirestore(initializeApp(firebaseConfig), { experimentalAutoDetectLongPolling: true });
  const ref = (col, id) => fs.doc(db, col, id);
  const data = (snap) => (snap.exists() ? snap.data() : null);
  return {
    ops: {
      increment: fs.increment, arrayUnion: fs.arrayUnion,
      deleteField: fs.deleteField, serverTimestamp: fs.serverTimestamp,
    },
    get: async (col, id) => data(await withTimeout(fs.getDoc(ref(col, id)), 6000)),
    pull: async (col, id) => data(await withTimeout(fs.getDocFromServer(ref(col, id)), 6000)),
    set: (col, id, value, options) => fs.setDoc(ref(col, id), value, options || {}),
    update: (col, id, updates) => fs.updateDoc(ref(col, id), updates),
    remove: (col, id) => fs.deleteDoc(ref(col, id)),
    listen: (col, id, next, error) => fs.onSnapshot(
      ref(col, id), { includeMetadataChanges: true },
      (snap) => next(data(snap), !snap.metadata.fromCache), error,
    ),
    transact: (col, id, fn) => withTimeout(fs.runTransaction(db, async (tx) => {
      const current = data(await tx.get(ref(col, id)));
      const updates = current && fn(current);
      if (updates) tx.update(ref(col, id), updates);
      return updates;
    }), 9000),
    async reset() {
      await withTimeout(fs.disableNetwork(db), 4000);
      await withTimeout(fs.enableNetwork(db), 4000);
    },
  };
}

function localStore() {
  const key = (col, id) => `nextup-db:${col}/${id}`;
  const listeners = new Map();
  const channel = new BroadcastChannel('nextup-db');
  const read = (col, id) => {
    const raw = localStorage.getItem(key(col, id));
    return raw ? revive(JSON.parse(raw)) : null;
  };
  const emit = (k) => {
    for (const l of listeners.get(k) || []) {
      const raw = localStorage.getItem(k);
      l(raw ? revive(JSON.parse(raw)) : null, true);
    }
  };
  channel.onmessage = (e) => emit(e.data);
  const write = (col, id, value) => {
    const k = key(col, id);
    if (value === null) localStorage.removeItem(k);
    else localStorage.setItem(k, JSON.stringify(plain(value)));
    channel.postMessage(k);
    queueMicrotask(() => emit(k));
  };
  const locked = (fn) => navigator.locks.request('nextup-db', fn);
  const update = (col, id, updates) => locked(() => {
    const current = read(col, id);
    if (!current) throw new Error('missing document');
    write(col, id, applyUpdates(current, updates));
  });
  return {
    ops: localOps,
    get: async (col, id) => read(col, id),
    pull: async (col, id) => read(col, id),
    set: (col, id, value, options) => locked(() => {
      write(col, id, options?.merge ? applyUpdates(read(col, id) || {}, flatten(value)) : applyUpdates({}, value));
    }),
    update,
    remove: (col, id) => locked(() => write(col, id, null)),
    listen(col, id, next) {
      const k = key(col, id);
      if (!listeners.has(k)) listeners.set(k, new Set());
      listeners.get(k).add(next);
      queueMicrotask(() => next(read(col, id), true));
      return () => listeners.get(k).delete(next);
    },
    transact: (col, id, fn) => locked(() => {
      const current = read(col, id);
      const updates = current && fn(current);
      if (updates) write(col, id, applyUpdates(current, updates));
      return updates;
    }),
    reset: async () => {},
  };
}

function flatten(obj, prefix = '', out = {}) {
  for (const [k, v] of Object.entries(obj)) {
    if (v && Object.getPrototypeOf(v) === Object.prototype && !v.__op) flatten(v, `${prefix}${k}.`, out);
    else out[prefix + k] = v;
  }
  return out;
}

export const createStore = () => (isLocal ? Promise.resolve(localStore()) : firestoreStore());
export { withTimeout };
