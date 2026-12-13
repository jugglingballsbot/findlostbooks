// The record as the live site keeps it: the same small JSON files as in data/, each a row of a database
// under the path it has there ("rules.json", "meanderings-of-memory/ledger/F-01.json").
//
// recordFrom() gives the record the shape lib/store.mjs gives it from a folder, so the gate and the pages
// do not know which one they have. The two stores below keep the rows: one over a Cloudflare D1 database,
// one in memory for the tests. Each change raises the record's version by one, and is carried out only
// if the version is still the one the change was worked out from.
//
//   version()                      { version, expires }   expires: when the next hold runs out (ms), or 0
//   all()                          { version, expires, rows: [{ path, body }] }
//   apply(expect, writes, removes, expires)   true, or false if the record has moved on from version `expect`
//   page(name)                     { version, expires, page: { type, body } | null }   the page as last made, if made for this version
//   keepPage(name, version, type, body)

const numberOf = (id) => Number(String(id).split('-')[1]);
const byId = (a, b) => String(a.id)[0].localeCompare(String(b.id)[0]) || numberOf(a.id) - numberOf(b.id);

/** The record, from its rows. Throws if a row is not JSON, or the two files every record has are missing. */
export function recordFrom(rows) {
  const files = new Map();
  for (const r of rows) {
    let json;
    try { json = JSON.parse(r.body); } catch (e) { throw new Error(r.path + ' is not valid JSON: ' + e.message); }
    files.set(r.path, json);
  }
  if (!files.has('rules.json') || !files.has('maintainers.json')) throw new Error('the record has no rules.json or no maintainers.json');
  const data = { dir: '', rules: files.get('rules.json'), maintainers: files.get('maintainers.json').maintainers, blocked: files.has('blocked.json') ? files.get('blocked.json').blocked : [], books: {} };
  const paths = [...files.keys()].sort();
  for (const p of paths) {
    const m = /^([^/]+)\/book\.json$/.exec(p);
    if (m) data.books[m[1]] = { slug: m[1], dir: m[1], book: files.get(p), entries: [], leads: [], letters: [], asked: [], holds: [] };
  }
  const into = { ledger: 'entries', leads: 'leads', letters: 'letters', asked: 'asked', holds: 'holds' };
  for (const p of paths) {
    const m = /^([^/]+)\/(ledger|leads|letters|asked|holds)\/([^/]+\.json)$/.exec(p);
    if (!m || !data.books[m[1]]) continue;
    const json = files.get(p);
    Object.defineProperty(json, '$file', { value: m[3], enumerable: false });
    data.books[m[1]][into[m[2]]].push(json);
  }
  for (const b of Object.values(data.books)) { b.entries.sort(byId); b.leads.sort(byId); b.letters.sort(byId); }
  return data;
}

/** When the next hold runs out, in ms, or 0 if nothing is held. */
export function nextExpiry(data) {
  let first = 0;
  for (const b of Object.values(data.books)) for (const h of b.holds) {
    const t = Date.parse(h.until);
    if (Number.isFinite(t) && (!first || t < first)) first = t;
  }
  return first;
}

/** A data file as it is written: two spaces, a final line break, as lib/store.mjs writes it. */
export const fileText = (json) => JSON.stringify(json, null, 2) + '\n';

export function memoryRecord(rows = []) {
  const files = new Map(rows.map(r => [r.path, r.body])), pages = new Map();
  let version = 0, expires = 0;
  return {
    async version() { return { version, expires }; },
    async all() { return { version, expires, rows: [...files].map(([path, body]) => ({ path, body })) }; },
    async apply(expect, writes, removes, next) {
      if (expect !== version) return false;
      for (const w of writes) files.set(w.path, w.body);
      for (const p of removes) files.delete(p);
      version += 1; expires = next || 0;
      return true;
    },
    async page(name) { const p = pages.get(name); return { version, expires, page: p && p.version === version ? { type: p.type, body: p.body } : null }; },
    async keepPage(name, v, type, body) { pages.set(name, { version: v, type, body }); },
    made: () => pages.size
  };
}

/**
 * Over D1 (schema.sql). A change is one batch, which D1 carries out whole or not at all. Its first statement
 * breaks a rule of the table `guard` when the version is no longer the expected one, and so stops the rest.
 */
export function d1Record(db) {
  const state = (row) => ({ version: row ? Number(row.version) : 0, expires: row ? Number(row.expires) : 0 });
  return {
    async version() { return state(await db.prepare('SELECT version, expires FROM record WHERE id = 1').first()); },
    async all() {
      const [s, f] = await db.batch([db.prepare('SELECT version, expires FROM record WHERE id = 1'), db.prepare('SELECT path, body FROM files')]);
      return { ...state(s.results[0]), rows: f.results };
    },
    async apply(expect, writes, removes, next) {
      const batch = [
        db.prepare('INSERT INTO guard (ok) SELECT CASE WHEN COALESCE((SELECT version FROM record WHERE id = 1), 0) = ?1 THEN 1 ELSE 0 END').bind(expect),
        db.prepare('DELETE FROM guard'),
        db.prepare('INSERT INTO record (id, version, expires) VALUES (1, ?1, ?2) ON CONFLICT(id) DO UPDATE SET version = excluded.version, expires = excluded.expires').bind(expect + 1, next || 0),
        ...writes.map(w => db.prepare('INSERT INTO files (path, body) VALUES (?1, ?2) ON CONFLICT(path) DO UPDATE SET body = excluded.body').bind(w.path, w.body)),
        ...removes.map(p => db.prepare('DELETE FROM files WHERE path = ?1').bind(p))
      ];
      try { await db.batch(batch); return true; } catch (e) {
        if (/CHECK constraint|constraint failed/i.test(String(e && e.message))) return false;
        throw e;
      }
    },
    async page(name) {
      const [s, p] = await db.batch([db.prepare('SELECT version, expires FROM record WHERE id = 1'), db.prepare('SELECT version, type, body FROM pages WHERE name = ?1').bind(name)]);
      const st = state(s.results[0]), row = p.results[0];
      return { ...st, page: row && Number(row.version) === st.version ? { type: row.type, body: row.body } : null };
    },
    async keepPage(name, version, type, body) {
      await db.prepare('INSERT INTO pages (name, version, type, body) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(name) DO UPDATE SET version = excluded.version, type = excluded.type, body = excluded.body WHERE excluded.version >= pages.version')
        .bind(name, version, type, body).run();
    }
  };
}
