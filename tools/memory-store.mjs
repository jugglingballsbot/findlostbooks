// The front desk's store, kept in memory. For the tests and the local bench.
//
// It answers exactly as gate/d1-store.mjs does over a real database, so that the desk does not know which one it has.
//   get(key)                 the text kept under a key, or null
//   put(key, value, ttl)     keep a text, for `ttl` seconds or, without one, for good
//   add(key, value, ttl)     keep it only if nothing is kept under that key yet; says whether it did
//   delete(key)
//   bump(key, ttl)           add one to a counter that lasts `ttl` seconds from its first count; gives the new count
//   count(key)               what a counter stands at (0 if it was never counted)
//   sweep()                  take away what has run out; gives how many things went

export function memoryStore(now = () => Date.now()) {
  const kept = new Map(), counted = new Map();
  const sec = () => Math.floor(now() / 1000);
  const live = (map, k) => { const v = map.get(k); if (!v) return null; if (v.until !== null && v.until <= sec()) { map.delete(k); return null; } return v; };
  return {
    async get(key) { const v = live(kept, key); return v ? v.value : null; },
    async put(key, value, ttl) { kept.set(key, { value: String(value), until: ttl ? sec() + ttl : null }); },
    async add(key, value, ttl) { if (live(kept, key)) return false; kept.set(key, { value: String(value), until: ttl ? sec() + ttl : null }); return true; },
    async delete(key) { kept.delete(key); },
    async bump(key, ttl) { const v = live(counted, key); if (v) { v.n += 1; return v.n; } counted.set(key, { n: 1, until: sec() + ttl }); return 1; },
    async count(key) { const v = live(counted, key); return v ? v.n : 0; },
    async sweep() { let gone = 0; for (const map of [kept, counted]) for (const k of [...map.keys()]) if (!live(map, k)) gone++; return gone; },
    /** For the tests: everything kept, and every counter. */
    dump() { return [...kept.keys()].filter(k => live(kept, k)).map(k => [k, kept.get(k).value]); },
    counters() { return Object.fromEntries([...counted.keys()].filter(k => live(counted, k)).map(k => [k, counted.get(k).n])); },
    clear() { kept.clear(); counted.clear(); }
  };
}
