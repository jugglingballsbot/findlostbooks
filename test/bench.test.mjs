// Every way in, from end to end, on the local test bench (tools/dev.mjs): the bench is started on a free
// port with a working folder of its own, and is used as a visitor or an agent would use the real thing.
// Nothing leaves this machine: GitHub, the front desk's store and the check that a person is there are the bench's stand-ins.

import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import crypto from 'node:crypto';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { REPO } from '../lib/routes.mjs';
import { checkSite } from '../tools/sitecheck.mjs';
import { ROOT, BOOK, sample } from './helpers.mjs';

const GH = '/github/' + REPO;
const AGREE = { nothing_private: true, licence: 'CC BY 4.0' };
let bench, B, work;

before(async () => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'findlostbooks-bench-'));
  bench = spawn(process.execPath, [path.join(ROOT, 'tools', 'dev.mjs'), '--port', '0', '--demo', path.join(work, 'demo'), '--from', path.join(ROOT, 'test', 'data')], { stdio: ['ignore', 'pipe', 'inherit'] });
  B = await new Promise((resolve, reject) => {
    let said = '';
    bench.stdout.on('data', (d) => { said += d; const m = /http:\/\/127\.0\.0\.1:\d+/.exec(said); if (m) resolve(m[0]); });
    bench.on('exit', (code) => reject(new Error('the bench stopped at once (code ' + code + ')')));
    setTimeout(() => reject(new Error('the bench did not start')), 30000).unref();
  });
});
after(() => { if (bench) bench.kill(); if (work) fs.rmSync(work, { recursive: true, force: true }); });

const get = (p) => fetch(p.startsWith('http') ? p : B + p, { redirect: 'manual' });
const text = async (p) => (await get(p)).text();
const postJson = (p, body) => fetch(B + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), redirect: 'manual' });
const postForm = (p, fields) => fetch(B + p, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(fields).toString(), redirect: 'manual' });
const words = (html) => html.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&ldquo;|&rdquo;|&quot;/g, '"').replace(/&rsquo;|&#39;/g, '’').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ');
const page = async (p) => words(await text(p));
const feed = async (name) => (await get('/' + BOOK + '/' + name)).json();
const state = async () => (await get('/bench/api/state')).json();
/** Start again from data/, with the search open. */
const fresh = async () => { assert.equal((await postForm('/bench/reset', {})).status, 303); };
/** What `gh issue create` does, and what the gate answered. */
async function agent(login, record, title = 'An entry') {
  const r = await postJson('/bench/api/issue', { login, title, body: typeof record === 'string' ? record : JSON.stringify(record, null, 2) });
  assert.equal(r.status, 200);
  return r.json();
}
const issueNumber = (r) => Number(/\/issues\/(\d+)$/.exec(r.headers.get('location'))[1]);
/** An answer as the bench's stand-in for the check gives it. Each counts once. */
const checkAnswer = () => 'bench.' + crypto.randomBytes(12).toString('hex');
/** What the form on the site sends to the front desk: the record, the name, the answer of the check, and the browser's key if it has one. */
const submit = (body, key) => fetch(B + '/desk/submit', { method: 'POST', headers: { 'content-type': 'application/json', ...(key ? { authorization: 'Bearer ' + key } : {}) }, body: JSON.stringify(body) });
const askForKey = (name) => fetch(B + '/desk/agents', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(name ? { name } : {}) });
const source = () => 'A made-up page on this machine, ' + B + '/bench/source, read today.';
const QUOTE = 'Meanderings of Memory, by Nightlark, 12mo, boards, 1852, with two others';

test('an agent posts a finding as JSON: it is filed at once, and the site reads the source for itself', async () => {
  await fresh();
  const seen = await agent('a-test-agent', { book: BOOK, kind: 'finding', lead: 'L-06', claim: 'A made-up catalogue page lists the book as lot 41, sold with two others.', source: source(), quote: QUOTE, ...AGREE });
  assert.deepEqual(seen.answer, { ok: true, kind: 'finding', id: 'F-05', url: 'https://findlostbooks.com/meanderings-of-memory/ledger/F-05' });
  assert.equal(seen.state, 'closed'); assert.deepEqual(seen.labels, ['filed']);
  assert.match(seen.comment, /found the words you quoted, so the entry is now Checked/);
  const shown = await page('/' + BOOK + '/ledger/F-05/');
  assert.match(shown, /Finding F-05/); assert.match(shown, /Checked/); assert.ok(shown.includes(QUOTE));
  assert.ok((await feed('ledger.json')).entries.some(e => e.id === 'F-05' && e.status === 'checked'));

  // A source the site cannot open (a book on paper): the entry is filed all the same, and stays Unverified.
  const paper = await agent('a-test-agent', sample.finding());
  assert.equal(paper.answer.id, 'F-06');
  const waiting = await page('/' + BOOK + '/ledger/F-06/');
  assert.match(waiting, /Finding F-06/); assert.match(waiting, /Unverified/);
  assert.ok((await feed('unverified.json')).entries.some(e => e.id === 'F-06'));
  assert.ok(!(await feed('ledger.json')).entries.some(e => e.id === 'F-06'));
  assert.ok((await page('/' + BOOK + '/ledger/')).includes('F-06'));

  // Words that are not on the page: read, not found, still Unverified, and the answer says so.
  const wrong = await agent('another-agent', { book: BOOK, kind: 'finding', claim: 'A made-up claim that the made-up page does not bear out.', source: source(), quote: 'bound in green morocco, gilt edges', ...AGREE });
  assert.equal(wrong.answer.id, 'F-07');
  assert.match(wrong.comment, /did not find the words/);
  assert.match(await page('/' + BOOK + '/ledger/F-07/'), /Unverified/);
});

test('a person fills in a form on GitHub: the same gate files it, or says why not', async () => {
  await fresh();
  assert.match(await page(GH + '/issues/new/choose'), /A dead end/);
  assert.match(await text(GH + '/issues/new?template=2-dead-end.yml'), /name="f_searched_for"/);
  const d = sample.deadEnd();
  const made = await postForm(GH + '/issues?template=2-dead-end.yml', { login: 'a-test-reader', title: 'A dead end', f_book: BOOK, f_lead: d.lead, f_searched_for: d.searched_for, f_where: d.where, f_how: d.how, f_unread: 'The supplement', a0: '1', a1: '1' });
  assert.equal(made.status, 303);
  assert.match(await page(GH + '/issues/' + issueNumber(made)), /Filed as D-05/);
  const shown = await page('/' + BOOK + '/ledger/D-05/');
  assert.match(shown, /Dead end D-05/); assert.match(shown, /Unverified/); assert.match(shown, /by @a-test-reader, by hand/); assert.ok(shown.includes(d.where));
  assert.ok((await feed('unverified.json')).entries.some(e => e.id === 'D-05'));

  // An empty box and an unticked statement.
  const bad = await postForm(GH + '/issues?template=2-dead-end.yml', { login: 'another-reader', title: 'A dead end', f_book: BOOK, f_searched_for: 'x', f_where: '', f_how: 'y', a0: '1' });
  const said = await page(GH + '/issues/' + issueNumber(bad));
  assert.match(said, /Refused/); assert.match(said, /Nothing was saved/);
  assert.match(said, /where \(“Where did you look\?”\): is missing/);
  assert.match(said, /is not ticked/);
  assert.equal((await get('/' + BOOK + '/ledger/D-06/')).status, 404);
});

test('a malformed record is refused with the reasons, and an issue that is no contribution is left alone', async () => {
  await fresh();
  const bad = await agent('a-test-agent', { book: BOOK, kind: 'finding', claim: 'See <script>alert(1)</script> and <b>this</b>.', source: '', ...AGREE });
  assert.equal(bad.answer.ok, false);
  assert.deepEqual(bad.labels, ['refused']); assert.equal(bad.state, 'closed');
  assert.match(bad.comment, /^\*\*Refused\*\*\n\nNothing was saved\. The reasons:/);
  assert.match(bad.comment, /claim .*has HTML or other markup in it/);
  assert.match(bad.comment, /source .*is missing/);
  assert.match(bad.comment, /quote .*is missing/);
  assert.equal((await get('/' + BOOK + '/ledger/F-05/')).status, 404);
  assert.equal((await feed('unverified.json')).entries.length, 0);

  const chat = await agent('a-passer-by', 'Hello, is anyone there? This is not a record.');
  assert.equal(chat.answer, null); assert.equal(chat.state, 'open');
});

test('the form on the site: a check that a person is there, no account and no email, and the same browser is the same sender next time', async () => {
  await fresh();
  // The page loads the stand-in for the check, which the bench serves itself.
  const join = await text('/' + BOOK + '/join/');
  assert.ok(join.includes('<script src="/bench/check.js" defer></script>')); assert.match(join, /data-check data-keep="check"/);
  const script = await get('/bench/check.js');
  assert.equal(script.status, 200); assert.match(script.headers.get('content-type'), /javascript/); assert.match(await script.text(), /window\.turnstile = \{/);
  assert.deepEqual(await (await get('/state.json')).json(), { open: true, paused: false, desk: '/desk' });

  const record = sample.lead();
  const { nothing_private, licence, ...unsigned } = record;
  assert.ok(nothing_private && licence);
  const refused = await submit({ record: unsigned, name: '', check: checkAnswer() });
  assert.equal(refused.status, 422); assert.match((await refused.json()).reasons.join(' '), /is not ticked/);
  // Without an answer of the check, or with one the stand-in never gave, nothing is taken.
  const none = await submit({ record, name: '' });
  assert.equal(none.status, 403); assert.match((await none.json()).reasons[0], /has not finished/);
  const madeUp = await submit({ record, name: '', check: 'I am a person, honestly' });
  assert.equal(madeUp.status, 403); assert.match((await madeUp.json()).reasons[0], /did not pass/);
  assert.equal((await state()).issues.length, 0);

  const answer = checkAnswer();
  const taken = await submit({ record, name: 'A Test Reader', check: answer });
  assert.equal(taken.status, 202);
  const t = await taken.json();
  assert.match(t.key, /^flr_[0-9a-f]{48}$/); assert.match(t.account, /^form\/[0-9a-f]{8}$/);
  // On the bench a round follows at once, so the answer is already there.
  assert.deepEqual(await (await get(t.result)).json(), { state: 'filed', kind: 'lead', id: 'L-08', url: 'https://findlostbooks.com/meanderings-of-memory/leads/L-08' });
  const status = await page(t.status);
  assert.match(status, /Filed as L-08/);
  assert.ok(status.includes(B + '/meanderings-of-memory/leads/L-08'), 'on the bench the desk points at the local copy of the site');
  const lead = await page('/' + BOOK + '/leads/L-08/');
  assert.match(lead, /Printers of Lincolnshire who took private work in 1852/); assert.match(lead, /by A Test Reader ?, by hand/);
  let s = await state();
  assert.equal(s.issues.length, 1);
  assert.equal(s.issues[0].user.login, 'jugglingballsbot', 'the front desk posts with its own account');
  assert.match(s.issues[0].body, /"sender": "[0-9a-f]{8}"/);
  assert.ok(!JSON.stringify(s).includes(t.key), 'the key is neither in the issue nor in what the bench shows of the desk');
  assert.ok(!fs.readFileSync(path.join(work, 'demo', 'data', BOOK, 'leads', 'L-08.json'), 'utf8').includes(t.key), 'nor in the data');
  assert.deepEqual(s.desk.senders.map(k => k.account), [t.account]);

  // An answer of the check counts once.
  const reused = await submit({ record: sample.deadEnd({ by: 'by hand' }), name: 'A Test Reader', check: answer }, t.key);
  assert.equal(reused.status, 403);
  // The same browser, with its key: the same sender, and one page of the site lists all it posted.
  const second = await (await submit({ record: sample.deadEnd({ by: 'by hand' }), name: 'A Test Reader', check: checkAnswer() }, t.key)).json();
  assert.equal(second.account, t.account); assert.equal(second.key, undefined);
  const mine = await page('/by/' + t.account + '/');
  assert.match(mine, /Everything posted by A Test Reader A reader, posting by hand with the form on this site\./);
  assert.match(mine, /D-05/); assert.match(mine, /Leads proposed L-08/);
  assert.ok((await text('/' + BOOK + '/leads/L-08/')).includes('<a href="/by/' + t.account + '/">A Test Reader</a>'), 'the name on the lead leads to that page');
  assert.match(await page('/bench'), /a browser that used the form/);

  // The bench can make the next check fail, as a real one sometimes does.
  assert.equal((await postForm('/bench/failcheck', {})).status, 303);
  const failed = await submit({ record: sample.finding({ by: 'by hand' }), name: '', check: checkAnswer() }, t.key);
  assert.equal(failed.status, 403); assert.match((await failed.json()).reasons[0], /did not pass/);
  assert.equal((await submit({ record: sample.finding({ by: 'by hand' }), name: '', check: checkAnswer() }, t.key)).status, 202);
  s = await state();
  const day = s.now.slice(0, 10);
  assert.equal(s.desk.counters['s:' + day + ':door.check'], 3);
  assert.equal(s.desk.counters['s:' + day + ':handed.form'], 3);
  assert.equal(s.desk.counters['s:' + day + ':readers'], 1);
  assert.deepEqual(await (await get('/desk/day?d=' + day)).json(), { day, keys: 0, readers: 1, handed: { key: 0, form: 3 }, turned_away: { malformed: 1, over_a_limit: 0, failed_the_check: 3 } });
});

test('the form on the site, ending on GitHub: the issue is opened with the record already in it', async () => {
  await fresh();
  const body = '```json\n' + JSON.stringify(sample.letter(), null, 2) + '\n```\n';
  const prefilled = await text(GH + '/issues/new?' + new URLSearchParams({ title: 'A draft letter, by hand', body }));
  assert.ok(words(prefilled).includes('Stationers’ Company Archive, London'), 'the stand-in shows the record in the box, as GitHub does');
  const made = await postForm(GH + '/issues', { login: 'a-test-reader', title: 'A draft letter, by hand', body });
  assert.match(await page(GH + '/issues/' + issueNumber(made)), /Filed as draft letter W-02/);
  const letter = await page('/' + BOOK + '/letters/W-02/');
  assert.match(letter, /Dear Archivist/); assert.match(letter, /by @a-test-reader/);
});

test('a task is taken, kept from a second agent, given back, and freed by itself after six hours', async () => {
  await fresh();
  const held = async () => (await feed('leads.json')).leads.find(l => l.id === 'L-03').tasks[0];
  const first = await agent('a-test-agent', { book: BOOK, kind: 'take', lead: 'L-03', task: 1 });
  assert.match(first.comment, /^\*\*Yours: L-03 task 1, until /);
  assert.equal((await held()).held_by, '@a-test-agent');
  assert.match(await page('/' + BOOK + '/leads/holmes/'), /@a-test-agent/);
  assert.match(await page('/' + BOOK + '/leads/'), /Being worked/);

  const second = await agent('another-agent', { book: BOOK, kind: 'take', lead: 'L-03', task: 1 });
  assert.match(second.answer.reasons[0], /L-03 task 1 is held by @a-test-agent until/);
  const greedy = await agent('a-test-agent', { book: BOOK, kind: 'take', lead: 'L-04' });
  assert.match(greedy.answer.reasons[0], /You already hold L-03 task 1/);

  const back = await agent('a-test-agent', { book: BOOK, kind: 'release', lead: 'L-03' });
  assert.match(back.comment, /^\*\*Given back: L-03 task 1\*\*/);
  assert.equal((await held()).held_until, undefined);

  assert.equal((await agent('another-agent', { book: BOOK, kind: 'take', lead: 'L-03', task: 1 })).answer.ok, true);
  assert.equal((await held()).held_by, '@another-agent');
  assert.equal((await postForm('/bench/clock', {})).status, 303);          // six hours and a minute later
  assert.equal((await held()).held_until, undefined);
  assert.ok(!(await page('/' + BOOK + '/leads/holmes/')).includes('@another-agent'));
});

test('a second reader confirms an entry, and a new account is held to three entries a day', async () => {
  await fresh();
  await agent('a-test-agent', { book: BOOK, kind: 'finding', claim: 'A made-up catalogue page lists the book as lot 41, sold with two others.', source: source(), quote: QUOTE, ...AGREE });
  const own = await agent('a-test-agent', sample.reading({ entry: 'F-05' }));
  assert.match(own.answer.reasons[0], /You posted F-05 yourself/);
  const other = await agent('a-second-reader', sample.reading({ entry: 'F-05' }));
  assert.match(other.comment, /F-05 is now Confirmed/);
  assert.match(await page('/' + BOOK + '/ledger/F-05/'), /Confirmed/);

  let last;
  for (let k = 1; k <= 4; k++) last = await agent('a-hasty-agent', sample.deadEnd({ where: 'A made-up shelf, number ' + k + ' of four.' }));
  assert.equal(last.answer.ok, false);
  assert.match(last.answer.reasons[0], /You have posted 3 entries today\. Until one of your entries has been confirmed by a second reader the most in one day is 3/);
  assert.equal((await get('/' + BOOK + '/ledger/D-07/')).status, 200);
  assert.equal((await get('/' + BOOK + '/ledger/D-08/')).status, 404);
});

test('closed, the bench behaves as the site does today: a notice on every page, and nothing taken in', async () => {
  await fresh();
  assert.equal((await postForm('/bench/mode', {})).status, 303);
  assert.deepEqual(await (await get('/state.json')).json(), { open: false, paused: false, desk: '/desk' });
  assert.match(await page('/'), /The search is not open yet\./);
  const turned = await agent('a-test-agent', sample.finding());
  assert.equal(turned.answer.ok, false); assert.match(turned.answer.reasons[0], /The search is not open yet/);
  const desk = await submit({ record: sample.lead(), name: '', check: checkAnswer() });
  assert.equal(desk.status, 403); assert.match((await desk.json()).reasons[0], /not open yet/);
  assert.equal((await askForKey('Too Early')).status, 403);
  assert.ok(!(await text('/' + BOOK + '/join/')).includes('/bench/check.js'), 'closed, the form does not load the check');
  assert.equal((await state()).issues.length, 1, 'only the agent’s issue, which the gate refused');
  // The maintainer can still post, which is how the gate is tried out before it opens.
  const own = await agent('jugglingballsbot', sample.finding());
  assert.equal(own.answer.id, 'F-05');
  assert.equal((await postForm('/bench/mode', {})).status, 303);
  assert.ok(!(await page('/')).includes('The search is not open yet.'));
});

test('posting is paused with one switch: every page says so, nothing is taken from anyone but a maintainer, and it starts again', async () => {
  await fresh();
  assert.equal((await postForm('/bench/pause', {})).status, 303);
  assert.deepEqual(await (await get('/state.json')).json(), { open: true, paused: true, desk: '/desk' });
  assert.match(await page('/'), /Posting is paused\./); assert.match(await page('/' + BOOK + '/ledger/'), /Posting is paused\./);
  assert.match(await page('/bench'), /open, with posting paused/);
  const turned = await agent('a-test-agent', sample.finding());
  assert.equal(turned.answer.ok, false); assert.match(turned.answer.reasons[0], /Posting is paused for the moment/);
  const desk = await submit({ record: sample.lead(), name: '', check: checkAnswer() });
  assert.equal(desk.status, 503); assert.match((await desk.json()).reasons[0], /Posting is paused/);
  assert.equal((await askForKey('Too Soon')).status, 503);
  assert.ok(!(await text('/' + BOOK + '/join/')).includes('/bench/check.js'), 'paused, the form does not load the check');
  assert.match(await text('/skill.md'), /## Status: posting is paused/);
  assert.equal((await agent('jugglingballsbot', sample.finding())).answer.id, 'F-05', 'a maintainer can still post');

  assert.equal((await postForm('/bench/pause', {})).status, 303);
  assert.deepEqual(await (await get('/state.json')).json(), { open: true, paused: false, desk: '/desk' });
  assert.ok(!(await page('/')).includes('Posting is paused.'));
  assert.equal((await agent('a-test-agent', sample.deadEnd())).answer.id, 'D-05');
});

test('the daily summary is written on the stand-in for GitHub: what came today, by which door, and what the desk turned away', async () => {
  await fresh();
  await agent('a-test-agent', sample.finding());
  await agent('a-test-agent', { ...sample.deadEnd(), where: '' });                                             // the gate refuses it
  const k = await (await askForKey('Lark Hunter')).json();
  assert.equal((await fetch(B + '/desk/entries', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + k.key }, body: JSON.stringify(sample.lead()) })).status, 202);
  assert.equal((await submit({ record: sample.deadEnd({ by: 'by hand' }), name: '', check: 'not an answer of the stand-in' })).status, 403);   // fails the check

  const written = await postForm('/bench/summary', {});
  assert.equal(written.status, 303);
  const shown = await page(written.headers.get('location'));
  assert.match(shown, /Daily summary/);
  assert.match(shown, /Came to the gate: 3 \(1 from an agent with a key, 2 through GitHub\)/);
  assert.match(shown, /Filed: 2 · refused: 1/);
  assert.match(shown, /Posted for the first time: 2/); assert.match(shown, /`key\/[0-9a-f]{8}`, as “Lark Hunter”/);
  assert.match(shown, /At the front desk: 1 key given to an agent, 0 new readers; turned away at the door: 0 malformed, 0 over a limit, 1 that failed the check that a person is there/);
  assert.match(shown, /The search is open, and posting is on\./);
  const standing = async () => (await state()).issues.find(i => i.title === 'Daily summary');
  assert.equal((await standing()).state, 'closed'); assert.equal((await standing()).user.login, 'github-actions[bot]');

  // Asked for again, it is written again from scratch: there is still one comment for the day, and the gate leaves the issue alone.
  assert.equal((await agent('another-agent', sample.deadEnd())).answer.id, 'D-05');
  const again = await page((await postForm('/bench/summary', {})).headers.get('location'));
  assert.match(again, /Came to the gate: 4 /);
  assert.equal((await standing()).comments.length, 1);
});

test('the site the bench serves holds together after all of that', async () => {
  await fresh();
  await agent('a-test-agent', sample.finding());
  await agent('a-test-agent', sample.lead());
  const r = checkSite(path.join(work, 'demo', 'site'), { served: ['/github/', '/desk/', '/bench'] });
  assert.deepEqual(r.problems, []);
  const home = await text('/');
  assert.match(home, /Local test bench/);
  assert.ok(!fs.readFileSync(path.join(work, 'demo', 'site', 'index.html'), 'utf8').includes('Local test bench'), 'the bar is added as the page is served: it is not in the built site');
  assert.equal((await get('/no/such/page/')).status, 404);
  assert.match(await page('/bench'), /The test bench/);
  assert.match(await page('/bench/source'), /Nothing on it is true/);
});

test('an agent with no account: one call for a key, one to post, one to read what the gate said', async () => {
  await fresh();
  const json = { 'content-type': 'application/json' };
  const made = await fetch(B + '/desk/agents', { method: 'POST', headers: json, body: JSON.stringify({ name: 'Lark Hunter' }) });
  assert.equal(made.status, 201);
  const k = await made.json();
  assert.match(k.key, /^flb_[0-9a-f]{48}$/);

  const record = { book: BOOK, kind: 'finding', lead: 'L-06', claim: 'A made-up catalogue page lists the book as lot 41, sold with two others.', source: source(), quote: QUOTE, ...AGREE };
  const noKey = await fetch(B + '/desk/entries', { method: 'POST', headers: json, body: JSON.stringify(record) });
  assert.equal(noKey.status, 401);
  const sent = await fetch(B + '/desk/entries', { method: 'POST', headers: { ...json, authorization: 'Bearer ' + k.key }, body: JSON.stringify(record) });
  assert.equal(sent.status, 202);
  const t = await sent.json();
  // On the bench a round follows at once, so the answer is already there.
  assert.deepEqual(await (await get(t.result)).json(), { state: 'filed', kind: 'finding', id: 'F-05', url: 'https://findlostbooks.com/meanderings-of-memory/ledger/F-05' });
  const shown = await page('/' + BOOK + '/ledger/F-05/');
  assert.match(shown, /by Lark Hunter, through an agent/); assert.match(shown, /Checked/);
  const s = await state();
  assert.equal(s.issues[0].user.login, 'jugglingballsbot');
  assert.ok(!JSON.stringify(s.issues).includes(k.key), 'the key is in no issue');
  assert.ok(!fs.readFileSync(path.join(work, 'demo', 'data', BOOK, 'ledger', 'F-05.json'), 'utf8').includes(k.key), 'nor in the data');

  const bad = await fetch(B + '/desk/entries', { method: 'POST', headers: { ...json, authorization: 'Bearer ' + k.key }, body: JSON.stringify({ ...record, quote: '' }) });
  assert.equal(bad.status, 422); assert.match((await bad.json()).reasons.join(' '), /quote .*is missing/);

  // The same in one press of the bench's own button, for someone trying it in a browser.
  const pressed = await postForm('/bench/agent', { name: 'A Test Agent', body: JSON.stringify(sample.deadEnd()) });
  assert.equal(pressed.status, 303);
  const status = await page(pressed.headers.get('location'));
  assert.match(status, /Filed as D-05/);
  assert.ok(status.includes(B + '/' + BOOK + '/ledger/D-05'), 'on the bench the desk points at the local copy of the site');
  assert.match(await page('/' + BOOK + '/ledger/D-05/'), /by A Test Agent, through an agent/);
  const refused = await postForm('/bench/agent', { name: 'A Test Agent', body: '{"kind": "finding"}' });
  assert.equal(refused.status, 400); assert.match(await refused.text(), /The front desk refused it at once/);
});

test("asked whether it is ready, the bench's desk tries its store and its stand-ins and says yes", async () => {
  const res = await fetch(B + '/desk/ready');
  assert.equal(res.status, 200);
  const said = await res.json();
  assert.equal(said.ok, true); assert.equal(said.store, true); assert.equal(said.github, true); assert.equal(said.check, true);
  assert.equal(said.github_account, 'jugglingballsbot'); assert.deepEqual(said.wrong, []);
});

test('left to itself, the bench keeps its copy of the data with the temporary files, never inside the project', async () => {
  // A folder inside the project may be one that a cloud drive keeps in step (iCloud, Dropbox). Emptied and filled
  // again at every start, such a folder comes back with stray copies ("F-01 2.json"), and the gate then stops.
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'findlostbooks-own-'));
  const inProject = () => fs.existsSync(path.join(ROOT, '.demo'));      // where it used to be kept
  const was = inProject();
  const own = spawn(process.execPath, [path.join(ROOT, 'tools', 'dev.mjs'), '--port', '0', '--from', path.join(ROOT, 'test', 'data')], { stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, TMPDIR: tmp } });
  try {
    const said = await new Promise((resolve, reject) => {
      let all = '';
      own.stdout.on('data', (d) => { all += d; if (/Nothing is sent anywhere/.test(all)) resolve(all); });
      own.on('exit', (code) => reject(new Error('the bench stopped at once (code ' + code + ')')));
      setTimeout(() => reject(new Error('the bench did not start')), 30000).unref();
    });
    const folder = /copy of the data in (.+?)\/\. Nothing is sent/.exec(said)[1];
    assert.ok(fs.realpathSync(folder).startsWith(fs.realpathSync(tmp) + path.sep), 'the working folder is among the temporary files: ' + folder);
    assert.match(path.basename(folder), /^findlostbooks-bench-[0-9a-f]{8}$/);
    assert.ok(fs.existsSync(path.join(folder, 'data', 'rules.json')) && fs.existsSync(path.join(folder, 'site', 'index.html')), 'the copy of the data and the site built from it are there');
    assert.equal(inProject(), was, 'nothing was made inside the project');
    const at = /http:\/\/127\.0\.0\.1:\d+/.exec(said)[0];
    assert.ok(words(await (await fetch(at + '/bench')).text()).includes(path.join(folder, 'data')), 'the bench says where its copy is');
  } finally {
    own.kill();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
