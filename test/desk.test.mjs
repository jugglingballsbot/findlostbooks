// The front desk, with a store in memory, a stand-in for GitHub and a stand-in for the check that a person is there.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { handle, network, LIMITS } from '../gate/desk.mjs';
import { sweep, BOT } from '../lib/sweep.mjs';
import { fakeGithub } from '../tools/fake-github.mjs';
import { memoryStore } from '../tools/memory-store.mjs';
import { loadData } from '../lib/store.mjs';
import { validate } from '../lib/gate.mjs';
import { tempData, readEntry, sample, BOOK } from './helpers.mjs';

const SELF = 'https://desk.example.org';
const SITE_ORIGIN = 'https://findlostbooks.com';
const DESK_ACCOUNT = 'jugglingballsbot';
const DAY = '2026-12-11';

function bench({ open = true } = {}) {
  const clock = { now: new Date(DAY + 'T10:00:00Z') };
  const hub = fakeGithub({ now: () => clock.now });
  const store = memoryStore(() => clock.now.getTime());
  // What the stand-ins are told to do, and what they were asked.
  const state = { open, paused: false, blocked: [], person: true, checkDown: false, asked: [], looks: 0,
    // For GET /ready: whose the token is, what GitHub answers to it (0: as it should), whether the check's service knows the secret, and who was asked.
    tokenOf: DESK_ACCOUNT, tokenAnswer: 0, writeAnswer: 0, secretKnown: true, storeDown: false, told: DESK_ACCOUNT, tried: [] };
  const failing = (status) => Object.assign(new Error('GitHub answered ' + status), { status });
  const noStore = new Proxy({}, { get: () => async () => { throw new Error('the store is down'); } });
  let n = 0;
  const deps = (ip = '203.0.113.9') => {
    const gh = hub.as(DESK_ACCOUNT);
    return {
      store: state.storeDown ? noStore : store, secret: 'a secret for the tests', site: SITE_ORIGIN, self: SELF, ip, account: state.told,
      github: { ...gh, comments: async (issue) => { state.looks++; return gh.comments(issue); },
        whoami: async () => { state.tried.push('whose token'); if (state.tokenAnswer) throw failing(state.tokenAnswer); return state.tokenOf; },
        mayOpenIssues: async () => { state.tried.push('may it open issues'); if (state.writeAnswer) throw failing(state.writeAnswer); return true; } },
      checkSecret: async () => { state.tried.push('the secret'); if (state.checkDown) throw new Error('no answer'); return state.secretKnown; },
      human: async (answer, from) => { state.asked.push({ answer, from }); if (state.checkDown) throw new Error('no answer'); return state.person; },
      state: async () => ({ open: state.open, paused: state.paused, blocked: state.blocked }),
      now: () => clock.now,
      random: () => (++n).toString(16).padStart(48, '0')
    };
  };
  const call = (method, p, { body, key, ip } = {}) => handle(new Request(SELF + p, {
    method, headers: { 'content-type': 'application/json', ...(key ? { authorization: 'Bearer ' + key } : {}) },
    ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) })
  }), deps(ip));
  return {
    hub, store, clock, state,
    post: (p, body, ip, key) => call('POST', p, { body, ip, key }),
    get: (p) => call('GET', p),
    /** What an agent sends: a record, with its key. */
    send: (key, record, ip) => call('POST', '/entries', { body: record, key, ip }),
    /** What the form on the site sends: the record, the name, the answer of the check, and the browser's key if it has one. */
    submit: (sent, { key, ip } = {}) => call('POST', '/submit', { body: sent, key, ip }),
    /** Let time pass. */
    later: (seconds) => { clock.now = new Date(clock.now.getTime() + seconds * 1000); },
    /** One round of the gate over what the desk handed in. */
    round: (dir) => sweep({ dir, gh: hub.as(BOT), now: clock.now, read: async () => null })
  };
}
let answers = 0;
const form = (over = {}) => ({ record: sample.finding({ by: 'by hand' }), name: 'A. Reader', check: 'an answer of the check, number ' + (++answers), ...over });
const json = async (res) => (await res).json();

// ---------------------------------------------------------------- people, with the form

test('a person posts with the form: a check that a person is there, no account and no email; the desk reports what the gate did', async () => {
  const b = bench(), dir = tempData();
  const res = await b.submit(form({ check: 'the answer the widget gave' }));
  assert.equal(res.status, 202);
  assert.equal(res.headers.get('access-control-allow-origin'), SITE_ORIGIN);
  const t = await res.json();
  assert.equal(t.ok, true);
  assert.match(t.key, /^flr_[0-9a-f]{48}$/); assert.match(t.account, /^form\/[0-9a-f]{8}$/);
  assert.equal(t.page, 'https://findlostbooks.com/by/' + t.account);
  assert.equal(t.result, SELF + '/result?t=' + t.ticket); assert.equal(t.status, SELF + '/status?t=' + t.ticket);
  assert.deepEqual(b.state.asked, [{ answer: 'the answer the widget gave', from: '203.0.113.9' }]);

  // It is an issue from the desk's own account, carrying the number of the browser's key and never the key.
  assert.equal(b.hub.issues.length, 1);
  const issue = b.hub.issues[0];
  assert.equal(issue.user.login, DESK_ACCOUNT); assert.equal(issue.title, 'A finding, by hand');
  const sent = JSON.parse(issue.body);
  assert.equal(sent.via, 'form'); assert.equal('form/' + sent.sender, t.account); assert.equal(sent.name, 'A. Reader');
  assert.equal(sent.check, undefined); assert.equal(sent.email, undefined);
  assert.ok(!issue.body.includes(t.key));

  // Before the gate has answered, the status page waits and looks again by itself.
  const waits = await b.get('/status?t=' + t.ticket);
  assert.match(waits.headers.get('content-security-policy'), /default-src 'none'/);
  const waiting = await waits.text();
  assert.match(waiting, /It is being filed/); assert.match(waiting, /http-equiv="refresh" content="20"/);

  await b.round(dir);
  const e = readEntry(dir, 'F-05');
  assert.equal(e.account, t.account); assert.equal(e.name, 'A. Reader'); assert.equal(e.status, 'unverified'); assert.equal(e.by, 'by hand');
  assert.equal(e.via, undefined); assert.equal(e.sender, undefined);
  assert.deepEqual(validate(loadData(dir), { now: b.clock.now }), []);
  b.later(LIMITS.lookEverySeconds + 1);
  assert.deepEqual(await json(b.get('/result?t=' + t.ticket)), { state: 'filed', kind: 'finding', id: 'F-05', url: 'https://findlostbooks.com/meanderings-of-memory/ledger/F-05' });
  const filed = await (await b.get('/status?t=' + t.ticket)).text();
  assert.match(filed, /<h1>Filed as F-05<\/h1>/);
  assert.match(filed, /href="https:\/\/findlostbooks\.com\/meanderings-of-memory\/ledger\/F-05"/);

  // Neither the key nor the address of the connection is kept: only codes worked out from them.
  const kept = JSON.stringify(b.store.dump()) + JSON.stringify(b.store.counters()) + JSON.stringify(b.hub.issues) + JSON.stringify(e);
  assert.ok(!kept.includes(t.key), 'the key itself is kept nowhere');
  assert.ok(!kept.includes('203.0.113.9'), 'nor is the address of the connection');

  // The same browser, with its key: the same sender, and no new key.
  const second = await b.submit(form({ record: sample.deadEnd({ by: 'by hand' }), name: '' }), { key: t.key });
  assert.equal(second.status, 202);
  const t2 = await second.json();
  assert.equal(t2.account, t.account); assert.equal(t2.key, undefined); assert.equal(t2.page, t.page);
  // Another browser is another sender.
  const other = await json(b.submit(form({ record: sample.lead() })));
  assert.notEqual(other.account, t.account); assert.match(other.key, /^flr_[0-9a-f]{48}$/);
  await b.round(dir);
  const d = readEntry(dir, 'D-05');
  assert.equal(d.account, t.account); assert.equal(d.name, undefined, 'a reader who gives no name is shown by the number of the key');
  assert.equal(loadData(dir).books[BOOK].leads.find(l => l.id === 'L-08').account, other.account);
});

test('what the gate would refuse is refused at once, with the same reasons, before the check is asked for anything', async () => {
  const b = bench();
  const bad = form(); delete bad.record.quote; bad.record.claim = 'short'; bad.name = 'see https://spam.example.org';
  const res = await b.submit(bad);
  assert.equal(res.status, 422);
  const { ok, reasons } = await res.json();
  assert.equal(ok, false);
  for (const want of [/Your name must be a plain name/, /quote .*is missing/, /claim .*too short/]) assert.ok(reasons.some(r => want.test(r)), String(want));
  assert.equal((await b.post('/submit', '{ not json')).status, 400);
  assert.equal((await b.submit(form({ record: { ...sample.finding(), via: 'form', sender: 'deadbeef' } }))).status, 422, 'a sender cannot name itself');
  assert.equal((await b.post('/submit', JSON.stringify(form({ name: 'x'.repeat(LIMITS.body) })))).status, 413);
  for (const name of ['@maintainer', 'reader 0a1b2c3d', 'Agent 0A1B2C3D', '<b>Bold</b>', 'x'.repeat(61)]) assert.equal((await b.submit(form({ name }))).status, 422, name.slice(0, 20) + ' is not taken as a name');
  // The two statements are asked of a person too, in the words of the form.
  const { nothing_private, ...unticked } = sample.finding();
  assert.ok(nothing_private);
  assert.match((await json(b.submit(form({ record: unticked })))).reasons.join(' '), /is not ticked/);
  assert.equal(b.hub.issues.length, 0);
  assert.equal(b.state.asked.length, 0, 'the check is not spent on a record that cannot be filed');
});

test('without the check, or with one that did not pass, nothing is handed on and no key is made', async () => {
  const b = bench();
  const none = await b.submit(form({ check: undefined }));
  assert.equal(none.status, 403); assert.match((await none.json()).reasons[0], /has not finished/);
  assert.equal((await b.submit(form({ check: 'x'.repeat(2049) }))).status, 403);
  assert.equal((await b.submit(form({ check: 42 }))).status, 403);
  assert.equal(b.state.asked.length, 0);

  b.state.person = false;
  const failed = await b.submit(form());
  assert.equal(failed.status, 403); assert.match((await failed.json()).reasons[0], /did not pass/);
  b.state.checkDown = true;
  const down = await b.submit(form());
  assert.equal(down.status, 502); assert.match((await down.json()).reasons[0], /could not be made just now/);
  assert.equal(b.hub.issues.length, 0);
  assert.equal(b.store.dump().filter(([k]) => k.startsWith('k:')).length, 0, 'no key is made for a browser that did not pass');

  b.state.person = true; b.state.checkDown = false;
  assert.equal((await b.submit(form())).status, 202);
});

test('a browser with a key the desk does not know is told to forget it; an agent’s key does not open the form, nor a reader’s the agents’ door', async () => {
  const b = bench();
  const unknown = await b.submit(form(), { key: 'flr_' + 'f'.repeat(48) });
  assert.equal(unknown.status, 401);
  assert.equal((await unknown.json()).forget, true);
  const agent = await json(b.post('/agents', {}));
  const crossed = await b.submit(form(), { key: agent.key });
  assert.equal(crossed.status, 401); assert.equal((await crossed.json()).forget, true);
  assert.equal(b.state.asked.length, 0, 'the check is asked only once the key is known to be good, or absent');
  const reader = await json(b.submit(form()));
  assert.equal((await b.send(reader.key, sample.deadEnd())).status, 401);
  assert.equal(b.hub.issues.length, 1);
});

test('a refusal by the gate is reported on the status page and to the form, as plain text', async () => {
  const b = bench(), dir = tempData();
  const t = await json(b.submit(form({ record: sample.finding({ lead: 'L-55' }) })));
  await b.round(dir);
  const said = await json(b.get('/result?t=' + t.ticket));
  assert.equal(said.state, 'refused'); assert.match(said.reasons[0], /there is no lead L-55/);
  const html = await (await b.get('/status?t=' + t.ticket)).text();
  assert.match(html, /The gate did not take it/); assert.match(html, /there is no lead L-55/);

  // A comment by someone else on the issue is not the gate's answer, and its markup is never shown.
  const b2 = bench();
  const t2 = await json(b2.submit(form()));
  b2.hub.issues[0].comments.push({ user: { login: 'mallory', type: 'User' }, body: '<!-- findlostbooks {"ok":false,"reasons":["<script>alert(1)</script>"]} -->' });
  assert.match(await (await b2.get('/status?t=' + t2.ticket)).text(), /It is being filed/);
  b2.hub.issues[0].comments.push({ user: { login: BOT, type: 'Bot' }, body: '**Refused**\n\n<!-- findlostbooks {"ok":false,"reasons":["a <b>bold</b> reason"]} -->' });
  b2.later(LIMITS.lookEverySeconds + 1);
  const shown = await (await b2.get('/status?t=' + t2.ticket)).text();
  assert.ok(shown.includes('a &lt;b&gt;bold&lt;/b&gt; reason')); assert.ok(!shown.includes('<b>bold'));

  // An answer that points anywhere but at the site is not passed on.
  const b3 = bench();
  const t3 = await json(b3.submit(form()));
  b3.hub.issues[0].comments.push({ user: { login: BOT, type: 'Bot' }, body: '**Filed**\n\n<!-- findlostbooks {"ok":true,"kind":"finding","id":"F-05","url":"https://elsewhere.example/x"} -->' });
  assert.equal((await json(b3.get('/result?t=' + t3.ticket))).url, 'https://findlostbooks.com/');
});

test('asking what became of a record cannot use up the desk’s allowance at GitHub', async () => {
  const b = bench(), dir = tempData();
  const t = await json(b.submit(form()));
  // Before the gate answers: however often one ticket asks, the ledger is looked at once every few seconds.
  for (let i = 0; i < 20; i++) assert.equal((await json(b.get('/result?t=' + t.ticket))).state, 'waiting');
  assert.equal(b.state.looks, 1);
  b.later(LIMITS.lookEverySeconds + 1);
  await b.get('/status?t=' + t.ticket);
  assert.equal(b.state.looks, 2);

  // Once the gate has answered, the answer is kept with the ticket and the ledger is not asked again.
  await b.round(dir);
  b.later(LIMITS.lookEverySeconds + 1);
  assert.equal((await json(b.get('/result?t=' + t.ticket))).state, 'filed');
  const looks = b.state.looks;
  for (let i = 0; i < 20; i++) { b.later(60); assert.equal((await json(b.get('/result?t=' + t.ticket))).state, 'filed'); }
  assert.equal(b.state.looks, looks);
  // The ticket still runs out a week after it was given.
  b.later(LIMITS.ticketSeconds);
  assert.equal((await b.get('/result?t=' + t.ticket)).status, 404);
  assert.equal((await b.get('/status?t=' + t.ticket)).status, 404);

  // Many tickets asking in the same minute: only so many have the ledger looked at, and the rest are told to wait.
  const c = bench();
  await c.submit(form());
  const tickets = [];
  for (let i = 0; i < LIMITS.looksPerMinute + 10; i++) {
    const made = (4096 + i).toString(16).padStart(48, '0');
    tickets.push(made);
    await c.store.put('p:' + made, JSON.stringify({ issue: 1, kind: 'finding', at: c.clock.now.toISOString() }), LIMITS.ticketSeconds);
  }
  for (const made of tickets) assert.equal((await json(c.get('/result?t=' + made))).state, 'waiting');
  assert.equal(c.state.looks, LIMITS.looksPerMinute);
  c.later(61);
  await c.get('/result?t=' + tickets[0]);
  assert.equal(c.state.looks, LIMITS.looksPerMinute + 1, 'a minute later it looks again');
});

test('the desk takes nothing while the search is closed, or while posting is paused', async () => {
  const closed = bench({ open: false });
  for (const res of [await closed.submit(form()), await closed.post('/agents', {}), await closed.send('flb_' + '0'.repeat(48), sample.finding())]) {
    assert.equal(res.status, 403); assert.match((await res.json()).reasons[0], /not open yet/);
  }
  assert.equal(closed.state.asked.length, 0); assert.equal(closed.hub.issues.length, 0);

  const b = bench();
  const k = await json(b.post('/agents', {}));
  const reader = await json(b.submit(form()));
  b.state.paused = true;
  for (const res of [await b.submit(form(), { key: reader.key }), await b.post('/agents', {}, '198.51.100.9'), await b.send(k.key, sample.deadEnd())]) {
    assert.equal(res.status, 503); assert.match((await res.json()).reasons[0], /Posting is paused/);
  }
  assert.equal(b.hub.issues.length, 1);
  // What was handed in before the pause can still be asked about.
  assert.equal((await json(b.get('/result?t=' + reader.ticket))).state, 'waiting');
  b.state.paused = false;
  assert.equal((await b.send(k.key, sample.deadEnd())).status, 202);

  for (const bad of ['', 'x', '../p', '0'.repeat(47)]) { assert.equal((await b.get('/status?t=' + bad)).status, 404); assert.equal((await b.get('/result?t=' + bad)).status, 404); }
  assert.equal((await b.get('/')).status, 404);
  assert.equal((await b.get('/submit')).status, 404, 'the form posts; nothing is read there');
});

test('the form cannot be used to flood: one connection, new browsers, one browser, and everyone together each have their limit', async () => {
  // One connection, one hour.
  const a = bench();
  const first = await json(a.submit(form(), { ip: '198.51.100.4' }));
  for (let i = 1; i < LIMITS.postsPerIpPerHour; i++) assert.equal((await a.submit(form(), { key: first.key, ip: '198.51.100.4' })).status, 202);
  const flood = await a.submit(form(), { key: first.key, ip: '198.51.100.4' });
  assert.equal(flood.status, 429); assert.match((await flood.json()).reasons[0], /your connection/);
  assert.equal((await a.submit(form(), { key: first.key, ip: '198.51.100.5' })).status, 202, 'another connection is not held back');
  a.later(3601);
  assert.equal((await a.submit(form(), { key: first.key, ip: '198.51.100.4' })).status, 202, 'an hour later it may send again');

  // So many new browsers on one connection in a day. An address of the long kind counts by its first half.
  const c = bench();
  for (let i = 0; i < LIMITS.readersPerIpPerDay; i++) assert.equal((await c.submit(form(), { ip: '2001:db8:1:2::' + (i + 1) })).status, 202);
  const fourth = await c.submit(form(), { ip: '2001:db8:1:2:ffff::9' });
  assert.equal(fourth.status, 429); assert.match((await fourth.json()).reasons[0], /new browsers on your connection/);
  assert.equal((await c.submit(form(), { ip: '2001:db8:1:3::1' })).status, 202);
  assert.equal(c.store.dump().filter(([k]) => k.startsWith('k:')).length, LIMITS.readersPerIpPerDay + 1);

  // So many new browsers in a day, in all.
  const all = bench();
  for (let i = 0; i < LIMITS.readersPerDay; i++) await all.store.bump('n:F:' + DAY, 2 * 86400);
  const late = await all.submit(form());
  assert.equal(late.status, 429); assert.match((await late.json()).reasons[0], /all the new readers it takes in one day/);

  // So much from one browser in a day, from whatever connection.
  const d = bench();
  const r = await json(d.submit(form(), { ip: '192.0.2.1' }));
  let last;
  for (let i = 1; i <= LIMITS.postsPerKeyPerDay; i++) last = await d.submit(form(), { key: r.key, ip: '192.0.2.' + (2 + Math.floor(i / 9)) });
  assert.equal(last.status, 429); assert.match((await last.json()).reasons[0], /This browser has sent/);
  assert.equal(d.hub.issues.length, LIMITS.postsPerKeyPerDay);

  // And so much in a day from everyone together.
  const e = bench();
  for (let i = 0; i < LIMITS.postsPerDay; i++) await e.store.bump('n:p:' + DAY, 2 * 86400);
  const full = await e.submit(form());
  assert.equal(full.status, 429); assert.match((await full.json()).reasons[0], /all it hands over in one day/);
  assert.equal(e.hub.issues.length, 0);
});

test('the browser is told which site may send the form, and that it may send its key', async () => {
  const res = await handle(new Request(SELF + '/submit', { method: 'OPTIONS' }), { site: SITE_ORIGIN });
  assert.equal(res.status, 204);
  assert.equal(res.headers.get('access-control-allow-origin'), SITE_ORIGIN);
  assert.equal(res.headers.get('access-control-allow-methods'), 'GET, POST');
  assert.match(res.headers.get('access-control-allow-headers'), /authorization/);
});

test('a connection is told by its address, or by the first half of an address of the long kind', () => {
  assert.equal(network('203.0.113.9'), '203.0.113.9');
  assert.equal(network('::ffff:203.0.113.9'), '203.0.113.9');
  assert.equal(network('2001:DB8:0:2::1'), '2001:db8:0:2::/64');
  assert.equal(network('2001:db8:0:2:1:2:3:4'), '2001:db8:0:2::/64');
  assert.equal(network('2001:db8:0:3::1'), '2001:db8:0:3::/64');
  assert.equal(network('::1'), '0:0:0:0::/64');
  assert.equal(network(''), '');
});

// ---------------------------------------------------------------- agents, with a key

test('an agent asks for a key once, posts with it, and reads what the gate said: no account, no email', async () => {
  const b = bench(), dir = tempData();
  const made = await b.post('/agents', { name: 'Lark Hunter' });
  assert.equal(made.status, 201);
  const k = await made.json();
  assert.equal(k.ok, true); assert.match(k.key, /^flb_[0-9a-f]{48}$/); assert.match(k.account, /^key\/[0-9a-f]{8}$/);
  assert.equal(k.shown_as, 'Lark Hunter'); assert.equal(k.post_to, SELF + '/entries');
  assert.equal(k.page, 'https://findlostbooks.com/by/' + k.account);
  assert.ok(!JSON.stringify(b.store.dump()).includes(k.key), 'the key itself is not kept');
  assert.equal(b.state.asked.length, 0, 'an agent is not asked whether it is a person');

  // A malformed record is answered at once, in the words the gate uses for agents, and nothing is handed on.
  const bad = await b.send(k.key, sample.finding({ quote: '', claim: 'See <b>this</b> notice of the book.' }));
  assert.equal(bad.status, 422);
  const why = (await bad.json()).reasons.join(' ');
  assert.match(why, /quote .*is missing/); assert.match(why, /claim .*markup/);
  const unsigned = await b.send(k.key, { ...sample.finding(), nothing_private: undefined });
  assert.match((await unsigned.json()).reasons[0], /nothing_private: must be true/);
  const pretender = await b.send(k.key, { ...sample.finding(), via: 'key', sender: '00000000' });
  assert.match((await pretender.json()).reasons.join(' '), /via: is set by the front desk/);
  assert.equal((await b.send(k.key, '{ not json')).status, 400);
  assert.equal(b.hub.issues.length, 0);

  // A well-formed one becomes an issue from the desk's own account, carrying the key's number and never the key.
  const sent = await b.send(k.key, sample.finding());
  assert.equal(sent.status, 202);
  const t = await sent.json();
  assert.equal(t.ok, true); assert.equal(t.result, SELF + '/result?t=' + t.ticket); assert.equal(t.status, undefined);
  assert.equal(b.hub.issues.length, 1);
  const issue = b.hub.issues[0];
  assert.equal(issue.user.login, DESK_ACCOUNT); assert.equal(issue.title, 'A finding, by an agent');
  const handed = JSON.parse(issue.body);
  assert.equal(handed.via, 'key'); assert.equal('key/' + handed.sender, k.account); assert.equal(handed.name, 'Lark Hunter');
  assert.ok(!issue.body.includes(k.key));

  assert.deepEqual(await json(b.get('/result?t=' + t.ticket)), { state: 'waiting', note: 'The gate has not answered yet. Ask again in a minute; do not send the record again.' });
  await b.round(dir);
  const e = readEntry(dir, 'F-05');
  assert.equal(e.account, k.account); assert.equal(e.name, 'Lark Hunter'); assert.equal(e.by, 'an agent'); assert.equal(e.status, 'unverified');
  assert.equal(e.via, undefined); assert.equal(e.sender, undefined);
  assert.deepEqual(validate(loadData(dir), { now: b.clock.now }), []);
  b.later(60);
  assert.deepEqual(await json(b.get('/result?t=' + t.ticket)), { state: 'filed', kind: 'finding', id: 'F-05', url: 'https://findlostbooks.com/meanderings-of-memory/ledger/F-05' });

  // What the gate refuses (here: the same finding again) is reported with its reasons, and names the entry that is there.
  const again = await json(b.send(k.key, sample.finding()));
  await b.round(dir);
  const refused = await json(b.get('/result?t=' + again.ticket));
  assert.equal(refused.state, 'refused'); assert.match(refused.reasons[0], /already on the ledger as F-05/);

  // Taking a task needs no statements, and goes the same way.
  const take = await json(b.send(k.key, sample.take({ lead: 'L-03', task: 1 })));
  await b.round(dir);
  assert.equal((await json(b.get('/result?t=' + take.ticket))).state, 'filed');
  assert.equal(loadData(dir).books[BOOK].holds[0].account, k.account);

  assert.equal((await b.get('/result?t=' + '0'.repeat(48))).status, 404);
});

test('without a name a key is credited by its number; a key that was never given opens nothing; a name must be a plain name', async () => {
  const b = bench(), dir = tempData();
  const k = await json(b.post('/agents', ''));
  assert.equal(k.shown_as, 'agent ' + k.account.slice(4));
  await b.send(k.key, sample.deadEnd());
  await b.round(dir);
  const e = readEntry(dir, 'D-05');
  assert.equal(e.account, k.account); assert.equal(e.name, undefined);

  for (const key of ['', 'flb_' + 'f'.repeat(48), 'not-a-key', k.key.slice(0, -1)]) {
    const res = await b.send(key, sample.finding());
    assert.equal(res.status, 401, 'refused: ' + (key || 'no key'));
  }
  assert.equal(b.hub.issues.length, 1);

  for (const name of ['See https://example.org', '@jugglingballsbot', 'agent 0a1b2c3d', 'reader 0a1b2c3d', 'x'.repeat(61)]) {
    const res = await b.post('/agents', { name });
    assert.equal(res.status, 422, name.slice(0, 20) + ' is not taken as a name');
    assert.match((await res.json()).reasons[0], /must be a plain name/);
  }
  assert.equal((await b.post('/agents', { name: 42 })).status, 422);
  assert.equal((await b.post('/agents', '[1]')).status, 400);
  assert.equal((await b.post('/agents', 'x'.repeat(2001))).status, 413);
});

test('keys are not handed out by the dozen, a key cannot flood, and nothing is taken while the search is closed', async () => {
  const b = bench();
  for (let i = 0; i < LIMITS.keysPerIpPerDay; i++) assert.equal((await b.post('/agents', {})).status, 201);
  const fourth = await b.post('/agents', {});
  assert.equal(fourth.status, 429); assert.match((await fourth.json()).reasons[0], /most in one day/);
  const k = await json(b.post('/agents', {}, '198.51.100.7'));

  // One connection, one hour.
  for (let i = 0; i < LIMITS.postsPerIpPerHour; i++) assert.equal((await b.send(k.key, sample.deadEnd({ where: 'A made-up shelf, number ' + i }), '198.51.100.7')).status, 202);
  const flood = await b.send(k.key, sample.deadEnd({ where: 'One shelf too many' }), '198.51.100.7');
  assert.equal(flood.status, 429); assert.match((await flood.json()).reasons[0], /your connection/);
  // One key, one day, from whatever connection.
  let last;
  for (let i = 0; i <= LIMITS.postsPerKeyPerDay - LIMITS.postsPerIpPerHour; i++) last = await b.send(k.key, sample.deadEnd({ where: 'Another made-up shelf, number ' + i }), '192.0.2.' + (i + 1));
  assert.equal(last.status, 429); assert.match((await last.json()).reasons[0], /This key has handed in/);
  assert.equal(b.hub.issues.length, LIMITS.postsPerKeyPerDay);

  // In all, in a day.
  let made = 0, res;
  for (let i = 0; i < LIMITS.keysPerDay + 2; i++) { res = await b.post('/agents', {}, '10.' + (i >> 8) + '.' + (i & 255) + '.7'); if (res.status === 201) made++; }
  assert.equal(res.status, 429); assert.match((await res.json()).reasons[0], /all the keys it gives in one day/);
  assert.ok(made <= LIMITS.keysPerDay);

  b.state.open = false;
  const shut = await b.send(k.key, sample.finding());
  assert.equal(shut.status, 403); assert.match((await shut.json()).reasons[0], /not open yet/);
  assert.equal((await b.post('/agents', {}, '192.0.2.200')).status, 403);
});

test('a sender that a maintainer has stopped is turned away by the desk, and by the gate if the desk is behind', async () => {
  const b = bench(), dir = tempData();
  const k = await json(b.post('/agents', { name: 'Hasty' }));
  await b.send(k.key, sample.finding());
  await b.round(dir);
  assert.equal(readEntry(dir, 'F-05').status, 'unverified');

  // The maintainer stops it (tools/maintain.mjs block writes this file and strikes the entries out).
  fs.writeFileSync(path.join(dir, 'blocked.json'), JSON.stringify({ blocked: [{ account: k.account, date: DAY, by: 'github/jugglingballsbot', reason: 'Entries made up by a machine.' }] }, null, 2) + '\n');
  // The desk has not heard yet: it hands the record on, and the gate refuses it.
  const late = await json(b.send(k.key, sample.deadEnd()));
  await b.round(dir);
  const said = await json(b.get('/result?t=' + late.ticket));
  assert.equal(said.state, 'refused'); assert.match(said.reasons[0], /A maintainer has stopped this account from posting\. The reason given: Entries made up by a machine\./);
  assert.equal(loadData(dir).books[BOOK].entries.filter(e => e.account === k.account).length, 1);
  // Once the site says so, the desk turns it away itself.
  b.state.blocked.push(k.account);
  const stopped = await b.send(k.key, sample.deadEnd({ where: 'Somewhere else altogether, a made-up place.' }));
  assert.equal(stopped.status, 403); assert.match((await stopped.json()).reasons[0], /stopped this key/);

  // The same for a browser that used the form.
  const reader = await json(b.submit(form()));
  b.state.blocked.push(reader.account);
  const asked = b.state.asked.length;
  const turned = await b.submit(form(), { key: reader.key });
  assert.equal(turned.status, 403); assert.match((await turned.json()).reasons[0], /stopped entries from this browser/);
  assert.equal(b.state.asked.length, asked, 'and the check is not asked');
});

// ---------------------------------------------------------------- the day's numbers

test('the desk counts what it gave out, handed on and turned away, for the daily summary: numbers only', async () => {
  const b = bench();
  const k = await json(b.post('/agents', { name: 'Counter' }));
  await b.send(k.key, sample.finding());
  await b.send(k.key, { kind: 'finding' });                         // malformed
  const r = await json(b.submit(form()));
  await b.submit(form(), { key: r.key });
  b.state.person = false; await b.submit(form());                   // fails the check
  b.state.person = true;
  for (let i = 0; i < LIMITS.keysPerIpPerDay; i++) await b.post('/agents', {}, '198.51.100.20');
  await b.post('/agents', {}, '198.51.100.20');                     // over a limit
  const none = { keys: 0, readers: 0, handed: { key: 0, form: 0 }, turned_away: { malformed: 0, over_a_limit: 0, failed_the_check: 0 } };
  assert.deepEqual(await json(b.get('/day?d=' + DAY)), { day: DAY, keys: 1 + LIMITS.keysPerIpPerDay, readers: 1, handed: { key: 1, form: 2 }, turned_away: { malformed: 1, over_a_limit: 1, failed_the_check: 1 } });
  assert.deepEqual(await json(b.get('/day?d=2026-12-10')), { day: '2026-12-10', ...none });
  assert.equal((await b.get('/day?d=yesterday')).status, 400);
  assert.equal((await b.get('/day')).status, 400);
  // The numbers are kept for the summaries that are still to be written, and then let go.
  b.later(LIMITS.statsSeconds + 1);
  assert.deepEqual(await json(b.get('/day?d=' + DAY)), { day: DAY, ...none });
});

// ---------------------------------------------------------------- is the desk able to do its work?

test('asked whether it is ready, the desk tries its store, its token and its secret, writes nothing anywhere, and keeps the answer for ten minutes', async () => {
  const b = bench({ open: false });                                  // it can be asked while the search is closed
  const res = await b.get('/ready');
  assert.equal(res.status, 200);
  const said = await res.json();
  assert.deepEqual(said, { ok: true, looked: DAY + 'T10:00:00.000Z', store: true, github: true, github_account: DESK_ACCOUNT, check: true, wrong: [] });
  assert.deepEqual(b.state.tried, ['whose token', 'may it open issues', 'the secret']);
  assert.equal(b.hub.issues.length, 0, 'no issue was opened to find out');
  assert.deepEqual(b.store.dump().map(([k]) => k), ['ready'], 'what the store was tried with is gone again');

  // Asked again, and again by someone else: the same answer, and nobody is asked.
  b.later(LIMITS.readySeconds - 1);
  assert.deepEqual(await json(b.get('/ready')), said);
  assert.equal(b.state.tried.length, 3);
  // After ten minutes it looks again.
  b.later(2);
  const again = await json(b.get('/ready'));
  assert.equal(again.ok, true); assert.equal(again.looked, new Date(b.clock.now).toISOString());
  assert.equal(b.state.tried.length, 6);
});

test('a token of another account is said to be the wrong one, the account is not told to whoever asks, and the desk does not go on to ask whether it may write', async () => {
  const b = bench(); b.state.tokenOf = 'somebody-else';
  const res = await b.get('/ready');
  assert.equal(res.status, 503);
  const text = await res.text(), said = JSON.parse(text);
  assert.equal(said.ok, false); assert.equal(said.github, false); assert.equal(said.github_account, null);
  assert.equal(said.store, true); assert.equal(said.check, true);
  assert.equal(said.wrong.length, 1);
  assert.match(said.wrong[0], /is not the one of "jugglingballsbot"/);
  assert.doesNotMatch(text, /somebody-else/, 'anyone may ask, and the other account is nobody\'s business');
  assert.deepEqual(b.state.tried, ['whose token', 'the secret']);
  // The login is compared as GitHub compares logins: without regard to capitals. What is told is the name the desk was given.
  const c = bench(); c.state.tokenOf = 'JugglingBallsBot';
  const fine = await json(c.get('/ready'));
  assert.equal(fine.ok, true); assert.equal(fine.github_account, DESK_ACCOUNT);
});

test('a desk that was not told which account it speaks as cannot say the token is the right one, and names nobody', async () => {
  const b = bench(); b.state.told = '';
  const res = await b.get('/ready');
  assert.equal(res.status, 503);
  const text = await res.text(), said = JSON.parse(text);
  assert.equal(said.ok, false); assert.equal(said.github, false); assert.equal(said.github_account, null);
  assert.match(said.wrong[0], /DESK_ACCOUNT/);
  assert.doesNotMatch(text, /jugglingballsbot/);
  assert.deepEqual(b.state.tried, ['whose token', 'the secret']);
});

test('a token GitHub does not accept, one that may not write, a repository without issues: each is said in plain words', async () => {
  const b = bench(); b.state.tokenAnswer = 401;
  let said = await json(b.get('/ready'));
  assert.equal(said.ok, false); assert.equal(said.github, false); assert.equal(said.github_account, null);
  assert.match(said.wrong[0], /does not accept the token/); assert.match(said.wrong[0], /GITHUB_TOKEN/);
  assert.deepEqual(b.state.tried, ['whose token', 'the secret'], 'with no account to speak of, writing is not asked about');

  const c = bench(); c.state.writeAnswer = 403;
  said = await json(c.get('/ready'));
  assert.equal(said.ok, false); assert.equal(said.github, false); assert.equal(said.github_account, DESK_ACCOUNT);
  assert.match(said.wrong[0], /may not open issues in jugglingballsbot\/findlostbooks/); assert.match(said.wrong[0], /403/);

  const d = bench(); d.state.writeAnswer = 410;
  said = await json(d.get('/ready'));
  assert.match(said.wrong[0], /Issues are turned off/);

  const e = bench(); e.state.tokenAnswer = 500;
  said = await json(e.get('/ready'));
  assert.match(said.wrong[0], /could not be asked whose the token is \(GitHub answered 500\)/);
});

test('a secret the check does not know is said so, and so is a check that does not answer', async () => {
  const b = bench(); b.state.secretKnown = false;
  const res = await b.get('/ready');
  assert.equal(res.status, 503);
  let said = await res.json();
  assert.equal(said.ok, false); assert.equal(said.check, false); assert.equal(said.github, true);
  assert.match(said.wrong[0], /TURNSTILE_SECRET/);

  const c = bench(); c.state.checkDown = true;
  said = await json(c.get('/ready'));
  assert.equal(said.ok, false); assert.equal(said.check, false);
  assert.match(said.wrong[0], /could not be asked just now/);
});

test('what is wrong is believed for a minute only, so that a repair shows soon', async () => {
  const b = bench(); b.state.secretKnown = false;
  assert.equal((await json(b.get('/ready'))).ok, false);
  b.state.secretKnown = true;
  b.later(LIMITS.readyAgainSeconds - 1);
  assert.equal((await json(b.get('/ready'))).ok, false, 'still the answer that was kept');
  b.later(2);
  assert.equal((await json(b.get('/ready'))).ok, true);
});

test('with the store down the desk says so and asks nobody else, however often it is asked', async () => {
  const b = bench(); b.state.storeDown = true;
  for (let i = 0; i < 3; i++) {
    const res = await b.get('/ready');
    assert.equal(res.status, 503);
    assert.deepEqual(await res.json(), { ok: false, looked: DAY + 'T10:00:00.000Z', store: false, github: null, github_account: null, check: null, wrong: ['The store could not be reached.'] });
  }
  assert.deepEqual(b.state.tried, []);
});
