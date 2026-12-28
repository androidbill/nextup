// The slice of Firestore update semantics the game relies on, for local play and tests.
export const ops = {
  increment: (n) => ({ __op: 'inc', n }),
  arrayUnion: (...items) => ({ __op: 'union', items }),
  deleteField: () => ({ __op: 'del' }),
  serverTimestamp: () => ({ __op: 'now' }),
};

const stamp = (ms) => ({ __ts: ms, toMillis: () => ms });

export function applyUpdates(doc, updates) {
  const out = { ...doc };
  for (const [path, value] of Object.entries(updates)) {
    const keys = path.split('.');
    let node = out;
    for (const k of keys.slice(0, -1)) node = node[k] = { ...(node[k] || {}) };
    const last = keys[keys.length - 1];
    if (value?.__op === 'inc') node[last] = (node[last] || 0) + value.n;
    else if (value?.__op === 'union') {
      const have = node[last] || [];
      const seen = new Set(have.map((x) => JSON.stringify(x)));
      node[last] = [...have, ...value.items.filter((x) => !seen.has(JSON.stringify(x)))];
    } else if (value?.__op === 'del') delete node[last];
    else if (value?.__op === 'now') node[last] = stamp(Date.now());
    else node[last] = value;
  }
  return out;
}

export function plain(value) {
  return JSON.parse(JSON.stringify(value, function replace(k) {
    const v = this[k];
    return v instanceof Date ? { __ts: v.getTime() } : v;
  }));
}

export function revive(value) {
  if (Array.isArray(value)) return value.map(revive);
  if (!value || typeof value !== 'object') return value;
  if (typeof value.__ts === 'number') return stamp(value.__ts);
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, revive(v)]));
}
