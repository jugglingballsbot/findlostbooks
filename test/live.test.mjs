// The live site: pages made from the record on request, and contributions filed the moment they pass the gate.
// The record is kept in memory here; one test runs the same statements in the SQLite that comes with Node.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { liveSite } from '../live/site.mjs';
import { memoryRecord, d1Record, recordFrom } from '../live/record.mjs';
import { memoryStore } from '../tools/memory-store.mjs';
import { bundleText, localFiles, difference, keep } from '../tools/live.mjs';
import { validate } from '../lib/gate.mjs';
import { tempData, sample, BOOK, CHECK_KEY, ROOT } from './helpers.mjs';

let DatabaseSync = null;
try { ({ DatabaseSync } = await import('node:sqlite')); } catch { DatabaseSync = null; }

const AT = 'https://live.example.org';
const NOW = '2026-12-11T10:00:00Z';
const ADMIN = 'a-secret-of-the-maintainers-for-the-tests';

// What the Worker is bundled with, written once to a file and read as the Worker reads it.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'findlostbooks-live-test-'));
fs.writeFileSync(path.join(tmp, 'bundle.gen.mjs'), bundleText(ROOT));
const bundle = await import(pathToFileURL(path.join(tmp, 'bundle.gen.mjs')).href);

function bench({ record, open = true } = {}) {
  const dir = tempData({ open, desk: '/desk', checkKey: CHECK_KEY });
  const files = localFiles(dir);
  const clock = { now: new Date(NOW) };
  const rec = record || memoryRecord();
  const store = memoryStore(() => clock.now.getTime());
  let n = 0;
  const site = liveSite({
    record: rec, store, bundle, admin: ADMIN, origin: AT, deskAt: '/desk', secret: 'a secret for the tests', ip: '203.0.113.9',
    human: async () => true, checkSecret: async () => true, now: () => clock.now, random: () => (++n).toString(16).padStart(48, '0')
  });
  const call = (method, p, { body, key, headers = {} } = {}) => site.fetch(new Request(AT + p, {
    method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(key ? { authorization: 'Bearer ' + key } : {}), ...headers },
    ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) })
  }));
  const get = (p, o) => call('GET', p, o);
  const seed = async () => { const r = await call('POST', '/admin/files', { key: ADMIN, body: { expect: 0, writes: files, removes: [] } }); assert.equal(r.status, 200); };
  const agent = async () => (await (await call('POST', '/desk/agents', { body: {} })).json()).key;
  const post = async (key, record) => {
    const r = await call('POST', '/desk/entries', { key, body: record });
    const said = await r.json();
    if (r.status !== 202) return { status: r.status, ...said };
    return { status: 202, ...(await (await get('/desk/result?t=' + said.ticket)).json()) };
  };
  return { dir, files, clock, rec, site, call, get, seed, agent, post, data: async () => recordFrom((await rec.all()).rows) };
}

test('every page and feed the live site serves is, byte for byte, the one the static build writes', async () => {
  const b = bench();
  await b.seed();
  const out = path.join(tmp, 'static');
  execFileSync(process.execPath, [path.join(ROOT, 'site', 'sitegen', 'build_site.js'), out, '--data', b.dir, '--now', NOW, '--no-issues'], { encoding: 'utf8' });
  const names = JSON.parse(fs.readFileSync(path.join(out, '.site-files.json'), 'utf8')).filter(f => f.endsWith('.html') || f.endsWith('.json') || f === 'skill.md');
  let pages = 0;
  for (const name of names) {
    if (name.includes('/concordance/concordance.json') || name === '404.html') continue;   // a plain file, and the page for what is not there
    const address = '/' + (name.endsWith('index.html') ? name.slice(0, -'index.html'.length) : name);
    const res = await b.get(address);
    assert.equal(res.status, 200, address);
    assert.equal(await res.text(), fs.readFileSync(path.join(out, name), 'utf8'), address + ' is the same page');
    pages++;
  }
  assert.ok(pages > 30, 'the whole site was compared (' + pages + ' files)');

  const missing = await b.get('/' + BOOK + '/ledger/F-99/');
  assert.equal(missing.status, 404);
  assert.equal(await missing.text(), fs.readFileSync(path.join(out, '404.html'), 'utf8'));
  const bare = await b.get('/' + BOOK + '/ledger/F-01');
  assert.equal(bare.status, 301); assert.equal(bare.headers.get('location'), '/' + BOOK + '/ledger/F-01/');
  assert.equal((await b.call('POST', '/' + BOOK + '/')).status, 405);
});

test('an agent posts a finding and it is on the site at once, with nothing rebuilt', async () => {
  const b = bench();
  await b.seed();
  const before = await (await b.get('/' + BOOK + '/ledger/')).text();
  assert.ok(!before.includes('F-05'));
  const search = await b.get('/search.json');
  const previous = search.headers.get('etag');
  const board = await b.get('/contributors/');
  assert.match(await board.text(), /no credited contributions yet/);
  assert.equal((await search.json()).some(r => r.id === 'F-05'), false);
  const etag = (await b.get('/' + BOOK + '/ledger/')).headers.get('etag');
  assert.equal((await b.get('/' + BOOK + '/ledger/', { headers: { 'if-none-match': etag } })).status, 304, 'a page that has not changed is not sent twice');

  const key = await b.agent();
  const filed = await b.post(key, sample.finding());
  assert.equal(filed.state, 'filed'); assert.equal(filed.id, 'F-05');
  assert.equal(filed.url, 'https://findlostbooks.com/' + BOOK + '/ledger/F-05');

  const page = await b.get('/' + BOOK + '/ledger/F-05/');
  assert.equal(page.status, 200);
  assert.match(await page.text(), /printed for the author/);
  assert.match(await (await b.get('/' + BOOK + '/ledger/')).text(), /F-05/);
  assert.equal((await b.get('/' + BOOK + '/ledger/', { headers: { 'if-none-match': etag } })).status, 200, 'and one that has changed is');
  const feed = await (await b.get('/' + BOOK + '/unverified.json')).json();
  assert.ok(JSON.stringify(feed).includes('F-05'));
  const updated = await b.get('/search.json', { headers: { 'if-none-match': previous } });
  assert.equal(updated.status, 200);
  const found = (await updated.json()).filter(r => r.id === 'F-05');
  assert.equal(found.length, 1);
  assert.equal(found[0].href, '/' + BOOK + '/ledger/F-05/');
  assert.match(found[0].title + ' ' + found[0].text, /printed for the author/);
  const data = await b.data();
  const e = data.books[BOOK].entries.find(x => x.id === 'F-05');
  assert.equal(e.status, 'unverified'); assert.match(e.account, /^key\/[0-9a-f]{8}$/); assert.equal(e.issue, undefined);
  assert.deepEqual(validate(data, { now: b.clock.now }), []);

  const updatedBoard = await b.get('/contributors/', { headers: { 'if-none-match': board.headers.get('etag') } });
  assert.equal(updatedBoard.status, 200);
  const html = await updatedBoard.text();
  assert.ok(html.includes('href="/by/' + e.account + '/"'));
  assert.ok(!html.includes(key));
  assert.match(html, /name="robots" content="noindex"/);
  assert.match(html, /data-column="entries" data-label="Entries">1</);
  const again = await b.post(key, sample.finding());
  assert.equal(again.state, 'refused'); assert.match(again.reasons[0], /already/);
  const bad = await b.post(key, sample.finding({ lead: 'L-55' }));
  assert.equal(bad.state, 'refused');
  assert.equal((await b.data()).books[BOOK].entries.length, data.books[BOOK].entries.length, 'a refusal files nothing');
});

test('a chat assistant takes part through /mcp: it reads, makes a link to the filled-in form, and posts with a key', async () => {
  const b = bench();
  await b.seed();
  let n = 0;
  const rpc = async (method, params) => {
    const r = await b.call('POST', '/mcp', { body: { jsonrpc: '2.0', id: ++n, method, params } });
    assert.equal(r.status, 200);
    return (await r.json()).result;
  };
  const tool = async (name, args) => { const r = await rpc('tools/call', { name, arguments: args }); return { error: !!r.isError, text: r.content[0].text }; };

  const hello = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
  assert.equal(hello.protocolVersion, '2025-06-18'); assert.ok(hello.capabilities.tools); assert.match(hello.instructions, /read_guide/);
  assert.equal((await b.call('POST', '/mcp', { body: { jsonrpc: '2.0', method: 'notifications/initialized' } })).status, 202);
  assert.deepEqual((await rpc('tools/list')).tools.map(t => t.name), ['read_guide', 'search_state', 'read_record', 'form_link', 'get_key', 'post_record', 'check_result']);
  assert.equal((await b.get('/mcp')).status, 405);

  assert.match((await tool('read_guide', {})).text, /Find Lost Books/);
  assert.equal(JSON.parse((await tool('search_state', {})).text).open, true);
  assert.ok((await tool('read_record', { book: BOOK, which: 'leads' })).text.includes('L-06'));
  assert.equal((await tool('read_record', { book: '../x', which: 'leads' })).error, true);

  const linked = JSON.parse((await tool('form_link', { record: sample.finding(), name: 'Ada' })).text);
  assert.deepEqual(linked.would_be_refused_for, []);
  const at = new URL(linked.link);
  assert.equal(at.origin + at.pathname, AT + '/' + BOOK + '/join/');
  const fields = new URLSearchParams(at.hash.slice(1));
  assert.equal(fields.get('kind'), 'finding'); assert.equal(fields.get('quote'), sample.finding().quote); assert.equal(fields.get('name'), 'Ada');
  assert.equal(fields.get('nothing_private'), null, 'the boxes are the person’s to tick');
  assert.ok(JSON.parse((await tool('form_link', { record: sample.finding({ claim: 'short' }) })).text).would_be_refused_for.length);
  assert.equal((await b.data()).books[BOOK].entries.some(e => e.id === 'F-05'), false, 'a link sends nothing');

  const key = JSON.parse((await tool('get_key', { name: 'A chat assistant' })).text).key;
  assert.match(key, /^flb_/);
  const filed = JSON.parse((await tool('post_record', { key, record: sample.finding() })).text);
  assert.equal(filed.state, 'filed'); assert.equal(filed.id, 'F-05');
  assert.equal(JSON.parse((await tool('check_result', { ticket: filed.ticket })).text).id, 'F-05');
  assert.equal((await tool('post_record', { key: 'flb_wrong', record: sample.finding() })).error, true);
  assert.equal((await rpc('tools/call', { name: 'nothing' })), undefined);
});

test('the form posts through the same desk, and two entries that arrive together get two numbers', async () => {
  const b = bench();
  await b.seed();
  const sent = await b.call('POST', '/desk/submit', { body: { record: sample.deadEnd({ by: 'by hand' }), name: 'A. Reader', check: 'an answer of the check' } });
  assert.equal(sent.status, 202);
  const said = await sent.json();
  assert.match(said.key, /^flr_/);
  assert.equal((await (await b.get('/desk/result?t=' + said.ticket)).json()).id, 'D-05');
  assert.match(await (await b.get('/' + BOOK + '/ledger/D-05/')).text(), /by A\. Reader/);

  const k1 = await b.agent(), k2 = await b.agent();
  const [x, y] = await Promise.all([
    b.post(k1, sample.deadEnd({ where: 'The London Catalogue of Books, 1851 to 1855.' })),
    b.post(k2, sample.deadEnd({ where: 'The British Catalogue of Books, 1837 to 1852.' }))
  ]);
  assert.deepEqual([x.id, y.id].sort(), ['D-06', 'D-07']);
  assert.deepEqual(validate(await b.data(), { now: b.clock.now }), []);
});

test('a task taken shows as held, and stops showing when its six hours are over', async () => {
  const b = bench();
  await b.seed();
  const key = await b.agent();
  const took = await b.post(key, sample.take({ task: 1 }));
  assert.equal(took.state, 'filed');
  const leads = async () => (await (await b.get('/' + BOOK + '/leads.json')).json());
  assert.ok(JSON.stringify(await leads()).includes('held_by'));
  b.clock.now = new Date(Date.parse(NOW) + 7 * 3600 * 1000);
  assert.ok(!JSON.stringify(await leads()).includes('held_by'), 'the hold is gone from the feed');
  assert.equal((await b.data()).books[BOOK].holds.length, 0, 'and from the record');
});

test('before the search opens the desk takes nothing, and the pages say it is a preview', async () => {
  const b = bench({ open: false });
  await b.seed();
  assert.equal((await b.call('POST', '/desk/agents', { body: {} })).status, 403);
  assert.match(await (await b.get('/')).text(), /<strong>Preview\.<\/strong>/);
  assert.equal((await (await b.get('/state.json')).json()).open, false);
});

test('the maintainers’ addresses need the secret, and a change worked out from an old version is refused', async () => {
  const b = bench();
  assert.equal((await b.get('/admin/export')).status, 401);
  assert.equal((await b.get('/admin/export', { key: 'not the secret' })).status, 401);
  assert.equal((await b.get('/')).status, 503, 'with no record there is no site, and it says so');
  await b.seed();
  const all = await (await b.get('/admin/export', { key: ADMIN })).json();
  assert.equal(all.version, 1);
  assert.deepEqual(all.files, b.files);

  // A maintainer's change: one file written, as tools/live.mjs push sends it.
  const f = BOOK + '/letters/W-01.json';
  const letter = JSON.parse(all.files[f]);
  const changed = JSON.stringify({ ...letter, status: 'sent', sent: '2026-12-11' }, null, 2) + '\n';
  const d = difference(all.files, { ...all.files, [f]: changed });
  assert.deepEqual(Object.keys(d.writes), [f]); assert.deepEqual(d.removes, []);
  assert.equal((await b.call('POST', '/admin/files', { key: ADMIN, body: { expect: 0, ...d } })).status, 409);
  assert.equal((await b.call('POST', '/admin/files', { key: ADMIN, body: { expect: 1, writes: { '../x.json': '{}' }, removes: [] } })).status, 400);
  assert.equal((await b.call('POST', '/admin/files', { key: ADMIN, body: { expect: 1, writes: { 'rules.json': 'not json' }, removes: [] } })).status, 422);
  const done = await b.call('POST', '/admin/files', { key: ADMIN, body: { expect: 1, ...d } });
  assert.equal(done.status, 200); assert.equal((await done.json()).version, 2);
  assert.match(await (await b.get('/' + BOOK + '/letters/W-01/')).text(), /Sent on 11 December 2026/);
});

test('the keeper brings the record home, lets the reader open new sources, and sends the checks back even if an entry came in meanwhile', async () => {
  const b = bench();
  await b.seed();
  const key = await b.agent();
  assert.equal((await b.post(key, sample.finding({ source: 'The Lincolnshire Gazette, 4 September 1852, p. 3: https://example.org/page' }))).id, 'F-05');

  const home = fs.mkdtempSync(path.join(tmp, 'home-'));
  const fetchWas = globalThis.fetch, secretWas = process.env.FLB_ADMIN_SECRET;
  globalThis.fetch = (url, init) => b.site.fetch(new Request(url, init));
  process.env.FLB_ADMIN_SECRET = ADMIN;
  let reads = 0, came = null;
  try {
    await keep(AT, home, { read: async (e, { now }) => {
      reads++;
      // While the reader is at work, somebody posts a dead end.
      const said = await b.post(key, sample.deadEnd());
      assert.equal(said.state, 'filed'); came = said.id;
      return { date: now.toISOString().slice(0, 10), url: 'https://example.org/page', result: 'found' };
    } });
  } finally {
    globalThis.fetch = fetchWas;
    if (secretWas === undefined) delete process.env.FLB_ADMIN_SECRET; else process.env.FLB_ADMIN_SECRET = secretWas;
  }
  assert.equal(reads, 1);
  const data = await b.data();
  const book = data.books[BOOK];
  const f = book.entries.find(e => e.id === 'F-05');
  assert.equal(f.status, 'checked'); assert.equal(f.check.result, 'found');
  assert.ok(came && book.entries.some(e => e.id === came), 'the entry that came in meanwhile is still there');
  assert.deepEqual(validate(data), []);
  assert.deepEqual(difference(localFiles(home), Object.fromEntries((await b.rec.all()).rows.map(r => [r.path, r.body]))), { writes: {}, removes: [] }, 'and the copy at home holds what the live record holds');
  assert.match(await (await b.get('/' + BOOK + '/ledger/F-05/')).text(), /Checked/);
});

test('the record over a database does the same, statement for statement', { skip: DatabaseSync ? false : 'this Node has no SQLite of its own' }, async () => {
  const db = new DatabaseSync(':memory:');
  db.exec(fs.readFileSync(path.join(ROOT, 'live', 'schema.sql'), 'utf8'));
  // D1, as far as record.mjs uses it, over the SQLite of Node: a batch is carried out whole or not at all.
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    first: async () => db.prepare(sql).get(...args) || null,
    run: async () => { db.prepare(sql).run(...args); return {}; },
    go: () => (/^\s*SELECT/i.test(sql) ? { results: db.prepare(sql).all(...args).map(r => ({ ...r })) } : (db.prepare(sql).run(...args), { results: [] }))
  });
  const d1 = { prepare: (sql) => stmt(sql), batch: async (list) => { db.exec('BEGIN'); try { const out = list.map(s => s.go()); db.exec('COMMIT'); return out; } catch (e) { db.exec('ROLLBACK'); throw e; } } };
  const rec = d1Record(d1);
  assert.deepEqual(await rec.version(), { version: 0, expires: 0 });
  assert.equal(await rec.apply(0, [{ path: 'a.json', body: '1' }, { path: 'b.json', body: '2' }], [], 0), true);
  assert.equal(await rec.apply(0, [{ path: 'a.json', body: 'late' }], [], 0), false, 'a change from an old version is dropped whole');
  assert.equal(await rec.apply(1, [{ path: 'a.json', body: '3' }], ['b.json'], 99), true);
  assert.deepEqual(await rec.all(), { version: 2, expires: 99, rows: [{ path: 'a.json', body: '3' }] });
  await rec.keepPage('index.html', 2, 'text/html', 'two');
  await rec.keepPage('index.html', 1, 'text/html', 'one');
  assert.deepEqual((await rec.page('index.html')).page, { type: 'text/html', body: 'two' }, 'an older making of a page never replaces a newer one');
  assert.equal(await rec.apply(2, [], [], 0), true);
  assert.equal((await rec.page('index.html')).page, null, 'a page made for an older version is not served');

  // And the whole site over it.
  const b = bench({ record: rec });
  const r = await b.call('POST', '/admin/files', { key: ADMIN, body: { expect: 3, writes: b.files, removes: ['a.json'] } });
  assert.equal(r.status, 200);
  const key = await b.agent();
  assert.equal((await b.post(key, sample.finding())).id, 'F-05');
  assert.match(await (await b.get('/' + BOOK + '/ledger/F-05/')).text(), /printed for the author/);
});
