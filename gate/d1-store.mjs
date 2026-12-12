// The front desk's store, over a Cloudflare D1 database (SQLite).
//
// Two small tables (schema.sql): `kept` holds a text under a key, `counted` holds counters. A counter is
// raised in one statement, so two requests that arrive together are both counted.
//
//   get(key)                 the text kept under a key, or null
//   put(key, value, ttl)     keep a text, for `ttl` seconds or, without one, for good
//   add(key, value, ttl)     keep it only if nothing is kept under that key yet; says whether it did
//   delete(key)
//   bump(key, ttl)           add one to a counter that lasts `ttl` seconds from its first count; gives the new count
//   count(key)               what a counter stands at (0 if it was never counted)
//   sweep()                  take away what has run out; gives how many rows went
//
// tools/memory-store.mjs answers the same way without a database, for the tests and the local bench.
// The test of this file runs the same statements in the SQLite that comes with Node.

export function d1Store(db, now = () => Date.now()) {
  const sec = () => Math.floor(now() / 1000);
  return {
    async get(key) {
      const row = await db.prepare('SELECT v FROM kept WHERE k = ?1 AND (until IS NULL OR until > ?2)').bind(key, sec()).first();
      return row ? row.v : null;
    },
    async put(key, value, ttl) {
      await db.prepare('INSERT INTO kept (k, v, until) VALUES (?1, ?2, ?3) ON CONFLICT(k) DO UPDATE SET v = excluded.v, until = excluded.until')
        .bind(key, String(value), ttl ? sec() + ttl : null).run();
    },
    async add(key, value, ttl) {
      // A row that has run out and was not swept yet does not stand in the way.
      const row = await db.prepare('INSERT INTO kept (k, v, until) VALUES (?1, ?2, ?3) ON CONFLICT(k) DO UPDATE SET v = excluded.v, until = excluded.until WHERE kept.until IS NOT NULL AND kept.until <= ?4 RETURNING k')
        .bind(key, String(value), ttl ? sec() + ttl : null, sec()).first();
      return !!row;
    },
    async delete(key) {
      await db.prepare('DELETE FROM kept WHERE k = ?1').bind(key).run();
    },
    async bump(key, ttl) {
      const t = sec();
      const row = await db.prepare('INSERT INTO counted (k, n, until) VALUES (?1, 1, ?2) ON CONFLICT(k) DO UPDATE SET n = CASE WHEN counted.until > ?3 THEN counted.n + 1 ELSE 1 END, until = CASE WHEN counted.until > ?3 THEN counted.until ELSE excluded.until END RETURNING n')
        .bind(key, t + ttl, t).first();
      return row ? Number(row.n) : 1;
    },
    async count(key) {
      const row = await db.prepare('SELECT n FROM counted WHERE k = ?1 AND until > ?2').bind(key, sec()).first();
      return row ? Number(row.n) : 0;
    },
    async sweep() {
      const t = sec();
      const done = await db.batch([
        db.prepare('DELETE FROM kept WHERE until IS NOT NULL AND until <= ?1').bind(t),
        db.prepare('DELETE FROM counted WHERE until <= ?1').bind(t)
      ]);
      return done.reduce((n, r) => n + (r && r.meta && Number(r.meta.changes) || 0), 0);
    }
  };
}
