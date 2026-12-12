// The front desk's store. The one kept in memory (tools/memory-store.mjs) is what the tests and the bench
// use; the one over a database (gate/d1-store.mjs) is what runs on Cloudflare. Both are put through the
// same steps here, the second over the SQLite that comes with Node, behind a thin stand-in that answers
// the way Cloudflare's D1 does. So the statements themselves are run, though never on Cloudflare.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { d1Store } from '../gate/d1-store.mjs';
import { memoryStore } from '../tools/memory-store.mjs';
import { ROOT } from './helpers.mjs';

let DatabaseSync = null;
try { ({ DatabaseSync } = await import('node:sqlite')); } catch { DatabaseSync = null; }

/** What gate/d1-store.mjs uses of a D1 database, over a database of Node's own. */
function d1(db) {
  const statement = (sql, args) => ({
    bind: (...more) => statement(sql, more),
    async first() { return db.prepare(sql).get(...args) ?? null; },
    async run() { const r = db.prepare(sql).run(...args); return { success: true, meta: { changes: Number(r.changes) } }; }
  });
  return { prepare: (sql) => statement(sql, []), async batch(list) { const out = []; for (const s of list) out.push(await s.run()); return out; } };
}

/** The same steps for either store. `clock.t` is the time, in milliseconds. */
async function behaves(store, clock) {
  // A text is kept under a key, for good or for a while.
  assert.equal(await store.get('a'), null);
  await store.put('a', 'one');
  await store.put('b', 'two', 10);
  assert.equal(await store.get('a'), 'one'); assert.equal(await store.get('b'), 'two');
  await store.put('a', 'one again');
  assert.equal(await store.get('a'), 'one again');
  clock.t += 10000;
  assert.equal(await store.get('b'), null, 'what was kept for ten seconds is gone after ten');
  assert.equal(await store.get('a'), 'one again', 'what was kept for good is still there');
  await store.delete('a');
  assert.equal(await store.get('a'), null);

  // add() keeps a text only if nothing is kept there yet, and what has run out does not stand in the way.
  assert.equal(await store.add('c', 'first', 5), true);
  assert.equal(await store.add('c', 'second', 5), false);
  assert.equal(await store.get('c'), 'first');
  clock.t += 5000;
  assert.equal(await store.add('c', 'third', 5), true, 'a row that has run out and was not swept yet is replaced');
  assert.equal(await store.get('c'), 'third');
  assert.equal(await store.add('d', 'for good'), true);
  clock.t += 86400000;
  assert.equal(await store.add('d', 'again'), false, 'what is kept for good is never replaced by add()');
  assert.equal(await store.get('d'), 'for good');

  // A counter lasts from its first count, and starts again at one once it has run out.
  assert.equal(await store.count('n'), 0);
  assert.equal(await store.bump('n', 60), 1);
  assert.equal(await store.bump('n', 60), 2);
  clock.t += 59000;
  assert.equal(await store.bump('n', 60), 3, 'counting does not make a counter last longer');
  assert.equal(await store.count('n'), 3);
  clock.t += 1000;
  assert.equal(await store.count('n'), 0);
  assert.equal(await store.bump('n', 60), 1);
  // Counts that arrive together are all counted.
  const together = await Promise.all(Array.from({ length: 25 }, () => store.bump('m', 60)));
  assert.deepEqual(together.slice().sort((x, y) => x - y), Array.from({ length: 25 }, (_, i) => i + 1));
  assert.equal(await store.count('m'), 25);

  // A key may hold anything a key of the desk holds, and a value any text.
  const odd = 'p:' + 'f'.repeat(48), text = JSON.stringify({ name: 'Zoë “Lark” O’Hara', note: "it's; DROP TABLE kept; --" });
  await store.put(odd, text, 60);
  assert.equal(await store.get(odd), text);

  // What has run out is taken away, and nothing else.
  clock.t += 61000;
  assert.ok(await store.sweep() >= 3, 'the texts and counters that ran out are counted as they go');
  assert.equal(await store.get('d'), 'for good');
  assert.equal(await store.count('n'), 0);
}

test('the store kept in memory does what the front desk asks of a store', async () => {
  const clock = { t: Date.parse('2026-12-11T10:00:00Z') };
  await behaves(memoryStore(() => clock.t), clock);
});

test('the store over a database does the same, statement for statement', { skip: DatabaseSync ? false : 'this Node has no SQLite of its own' }, async () => {
  const db = new DatabaseSync(':memory:');
  db.exec(fs.readFileSync(path.join(ROOT, 'gate', 'schema.sql'), 'utf8'));
  const clock = { t: Date.parse('2026-12-11T10:00:00Z') };
  await behaves(d1Store(d1(db), () => clock.t), clock);
  // After the sweep the tables hold only what still counts.
  const left = db.prepare('SELECT k FROM kept ORDER BY k').all().map(r => r.k);
  assert.deepEqual(left, ['d']);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM counted').get().n, 0);
  db.close();
});
