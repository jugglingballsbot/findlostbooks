// The gate from end to end: issues come in on a stand-in for GitHub, a round is run, and the data
// folder and the answers are looked at.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { sweep, readAnswer, answerText, CLOSED, PAUSED, BOT } from '../lib/sweep.mjs';
import { loadData } from '../lib/store.mjs';
import { validate, decide, whoIs } from '../lib/gate.mjs';
import { checkRecord } from '../lib/check.mjs';
import { KINDS } from '../lib/kinds.mjs';
import { fakeGithub } from '../tools/fake-github.mjs';
import { tempData, readEntry, exists, sample, formBody, AGREED, BOOK } from './helpers.mjs';

const NOW = new Date('2026-12-11T10:00:00Z');
const json = (o) => JSON.stringify(o, null, 2);

/** One round over a stand-in GitHub. Returns what happened. */
async function round(dir, hub, { now = NOW, read = async () => null, publish } = {}) {
  const published = [];
  const summary = await sweep({ dir, gh: hub.as(BOT), now, read, publish: publish || (async (p) => { published.push(p.message); }) });
  return { summary, published };
}
const answerOf = (issue) => issue.comments.filter(c => c.user.login === BOT).map(c => c.body).pop() || '';

test('a finding sent as JSON is filed as Unverified, at its own address, and answered', async () => {
  const dir = tempData(), hub = fakeGithub();
  const issue = hub.add('alice', 'A finding', json(sample.finding()));
  const { summary, published } = await round(dir, hub);
  const e = readEntry(dir, 'F-05');
  assert.equal(e.status, 'unverified');
  assert.equal(e.account, 'github/alice');
  assert.equal(e.by, 'an agent');
  assert.equal(e.posted, '2026-12-11');
  assert.equal(e.issue, 1);
  assert.equal(e.quote, sample.finding().quote);
  assert.equal(e.nothing_private, undefined, 'the two statements are not kept in the entry');
  assert.deepEqual(summary.filed, ['F-05 filed']);
  assert.deepEqual(published, ['Gate: F-05 filed']);
  const said = answerOf(issue);
  assert.match(said, /^\*\*Filed as F-05\*\*/);
  assert.match(said, /marked Unverified/);
  assert.match(said, /https:\/\/findlostbooks\.com\/meanderings-of-memory\/ledger\/F-05\n/);
  assert.deepEqual(readAnswer(said), { ok: true, kind: 'finding', id: 'F-05', url: 'https://findlostbooks.com/meanderings-of-memory/ledger/F-05' });
  assert.equal(issue.state, 'closed'); assert.equal(issue.state_reason, 'completed');
  assert.deepEqual(issue.labels, [{ name: 'filed' }]);
  assert.deepEqual(validate(loadData(dir), { now: NOW }), []);
});

test('a record inside a json block, as the form on the site sends it, is read the same way', async () => {
  const dir = tempData(), hub = fakeGithub();
  hub.add('alice', 'A dead end, by hand', 'Posted from the site.\n\n```json\n' + json(sample.deadEnd({ by: 'by hand', unread: 'the supplement' })) + '\n```\n');
  await round(dir, hub);
  const e = readEntry(dir, 'D-05');
  assert.equal(e.by, 'by hand'); assert.equal(e.result, 'not found so far'); assert.equal(e.unread, 'the supplement'); assert.equal(e.status, 'unverified');
});

test('the form on GitHub gives the same entry', async () => {
  const dir = tempData(), hub = fakeGithub();
  const d = sample.deadEnd();
  const issue = hub.add('carol', 'A dead end', formBody([['Which book?', BOOK], ['Which lead does it belong to?', 'L-07'], ['What were you looking for?', d.searched_for], ['Where did you look?', d.where], ['How did you search, and how far?', d.how], ['What could you not read or reach?', ''], ['Before you post', AGREED]]));
  await round(dir, hub);
  const e = readEntry(dir, 'D-05');
  assert.equal(e.where, d.where); assert.equal(e.by, 'by hand'); assert.equal(e.result, 'not found'); assert.equal(e.account, 'github/carol');
  assert.match(answerOf(issue), /Filed as D-05/);
});

test('a malformed entry is refused, with reasons that say why, and nothing is saved', async () => {
  const dir = tempData(), hub = fakeGithub();
  const before = fs.readdirSync(path.join(dir, BOOK, 'ledger')).length;
  const bad = sample.finding({ claim: 'See <b>this</b> and [here](https://example.org/x)', lead: 'L-99x' }); delete bad.quote; delete bad.licence; bad.extra = 'x';
  const a = hub.add('alice', 'A finding', json(bad));
  const b = hub.add('bob', 'A finding', '{ "book": "meanderings-of-memory", "kind": "finding", ');
  const c = hub.add('carol', 'A finding', json(sample.finding({ lead: 'L-55' })));
  const { summary, published } = await round(dir, hub);
  assert.equal(fs.readdirSync(path.join(dir, BOOK, 'ledger')).length, before);
  assert.deepEqual(summary.filed, []); assert.equal(summary.refused.length, 3);
  assert.deepEqual(published, ['Gate: site rebuilt']);
  const said = answerOf(a), reasons = readAnswer(said).reasons;
  assert.match(said, /^\*\*Refused\*\*\n\nNothing was saved\. The reasons:/);
  for (const want of [/quote .*is missing/, /claim .*HTML or other markup/, /claim .*Markdown link/, /lead .*must be the number of a lead/, /extra: is not a field/, /licence: must be "CC BY 4\.0"/]) assert.ok(reasons.some(r => want.test(r)), String(want));
  assert.equal(a.state_reason, 'not_planned'); assert.deepEqual(a.labels, [{ name: 'refused' }]);
  assert.match(readAnswer(answerOf(b)).reasons[0], /not valid JSON/);
  assert.match(readAnswer(answerOf(c)).reasons[0], /there is no lead L-55/);
});

test('what is refused is shown back as plain text: no markup, nobody pinged, the comment cannot be broken', async () => {
  const dir = tempData(), hub = fakeGithub();
  const issue = hub.add('mallory', 'x', '### What did you find?\n\nx\n\n### @everyone `--> <img src=x onerror=alert(1)>` ```\n\ny\n');
  await round(dir, hub);
  const said = answerOf(issue);
  assert.equal(readAnswer(said).ok, false);
  assert.match(readAnswer(said).reasons[0], /There is a question this form does not have/);
  const [, fenced, rest] = /```text\n([\s\S]*?)\n```([\s\S]*)$/.exec(said);
  assert.ok(!fenced.includes('`'), 'no backtick can close the block early');
  assert.ok(fenced.includes('@everyone'), 'inside a code block a name pings nobody');
  const line = rest.slice(rest.indexOf('<!--'));
  assert.ok(!/[@<>]/.test(line.replace(/^<!-- | -->\s*$/g, '')), 'the machine line carries no @, < or >');
  assert.equal(readAnswer(answerText({ ok: false, reasons: ['a --> b @x <y> & z'] })).reasons[0], 'a --> b @x <y> & z');
});

test('an issue that is not a contribution is left alone', async () => {
  const dir = tempData(), hub = fakeGithub();
  const issue = hub.add('dave', 'A typo on the home page', 'The second paragraph says "teh".\n\nThanks!');
  const { summary } = await round(dir, hub);
  assert.deepEqual(summary.ignored, [1]);
  assert.equal(issue.state, 'open'); assert.equal(issue.comments.length, 0);
});

test('before the search opens the gate takes entries from maintainers only', async () => {
  const dir = tempData({ open: false }), hub = fakeGithub();
  const a = hub.add('alice', 'A finding', json(sample.finding()));
  const m = hub.add('jugglingballsbot', 'A dead end', json(sample.deadEnd()));
  await round(dir, hub);
  assert.deepEqual(readAnswer(answerOf(a)).reasons, [CLOSED]);
  assert.equal(readAnswer(answerOf(m)).id, 'D-05');
  assert.equal(exists(dir, 'ledger', 'F-05.json'), false);
});

test('while posting is paused the gate turns everyone away but a maintainer, and says where to look for the restart', async () => {
  const dir = tempData({ paused: true }), hub = fakeGithub();
  const a = hub.add('alice', 'A finding', json(sample.finding()));
  const viaDesk = hub.add('jugglingballsbot', 'A dead end, by an agent', json({ ...sample.deadEnd(), via: 'key', sender: '0a1b2c3d' }));
  const m = hub.add('jugglingballsbot', 'A dead end', json(sample.deadEnd({ where: 'A made-up shelf nobody else has looked at.' })));
  await round(dir, hub);
  assert.deepEqual(readAnswer(answerOf(a)).reasons, [PAUSED]);
  assert.deepEqual(readAnswer(answerOf(viaDesk)).reasons, [PAUSED], 'what the front desk handed on just before it heard of the pause is turned away too');
  assert.equal(readAnswer(answerOf(m)).id, 'D-05', 'a maintainer can still post, to try the gate');
  assert.match(PAUSED, /Nothing was saved/); assert.match(PAUSED, /state\.json/);
  assert.equal(exists(dir, 'ledger', 'F-05.json'), false);
  // The switch is one word in the rules, and must be a plain yes or no.
  const file = path.join(dir, 'rules.json');
  const rules = JSON.parse(fs.readFileSync(file, 'utf8'));
  fs.writeFileSync(file, JSON.stringify({ ...rules, paused: 'yes' }, null, 2) + '\n');
  assert.ok(validate(loadData(dir), { now: NOW }).some(p => /paused must be true or false/.test(p)));
  fs.writeFileSync(file, JSON.stringify({ ...rules, paused: false, desk_url: 'https://desk.example.org', desk_check_key: '' }, null, 2) + '\n');
  assert.ok(validate(loadData(dir), { now: NOW }).some(p => /desk_check_key/.test(p)), 'a front desk needs the key of its check');
});

test('a web address may stand only where the source is given, and a letter may point only at this site', async () => {
  const dir = tempData(), hub = fakeGithub();
  const inClaim = hub.add('alice', 'A finding', json(sample.finding({ claim: 'A notice of 1852, shown at https://example.org/notice, says the book was printed for its author.' })));
  const bare = hub.add('alice', 'A dead end', json(sample.deadEnd({ how: 'Read the entries under M and under N at www.example.org. Nothing under either.' })));
  const inSource = hub.add('alice', 'A finding', json(sample.finding({ source: 'The Lincolnshire Gazette, 4 September 1852, p. 3, as shown at https://example.org/notice' })));
  const letterOut = hub.add('bob', 'A letter', json(sample.letter({ body: sample.letter().body + '\nMore about us: https://example.org/us' })));
  const letterOwn = hub.add('bob', 'A letter', json(sample.letter({ body: sample.letter().body + '\nWhat has been checked so far: https://findlostbooks.com/meanderings-of-memory/ledger' })));
  await round(dir, hub);
  assert.match(readAnswer(answerOf(inClaim)).reasons[0], /^claim .*has a web address in it\. In this kind of entry a web address goes in source .*and nowhere else\./);
  assert.match(readAnswer(answerOf(bare)).reasons[0], /^how .*has a web address in it\./);
  assert.equal(readAnswer(answerOf(inSource)).id, 'F-05');
  assert.match(readAnswer(answerOf(letterOut)).reasons[0], /has a web address that is not a page of findlostbooks\.com/);
  assert.equal(readAnswer(answerOf(letterOwn)).id, 'W-02');
  assert.deepEqual(validate(loadData(dir), { now: NOW }), []);
});

test('a sender is shown by its GitHub login, by the name it chose, or by the number of its key', async () => {
  assert.equal(whoIs('github/alice', 'ignored'), '@alice');
  assert.equal(whoIs('key/0a1b2c3d', 'Lark Hunter'), 'Lark Hunter');
  assert.equal(whoIs('key/0a1b2c3d', ''), 'agent 0a1b2c3d');
  assert.equal(whoIs('form/9f8e7d6c', 'A. Reader'), 'A. Reader');
  assert.equal(whoIs('form/9f8e7d6c'), 'reader 9f8e7d6c');
  // Nobody may choose a name that looks like one of those: the gate refuses it even from the front desk.
  const dir = tempData(), hub = fakeGithub();
  const names = ['@alice', 'agent 0a1b2c3d', 'Reader 9F8E7D6C', 'see www.example.org'];
  const sent = names.map((name, i) => hub.add('jugglingballsbot', 'A finding, by hand', json({ ...sample.finding({ by: 'by hand', quote: 'words number ' + i + ' printed for the author' }), via: 'form', sender: '9f8e7d6c', name })));
  await round(dir, hub);
  for (const issue of sent) assert.ok(readAnswer(answerOf(issue)).reasons.some(r => /^name: must be a plain name/.test(r)), answerOf(issue));
  assert.equal(exists(dir, 'ledger', 'F-05.json'), false);
});

test('an entry from the form on the site carries the sender the front desk gave it, and only the front desk may say so', async () => {
  const dir = tempData(), hub = fakeGithub();
  const viaForm = { ...sample.finding({ by: 'by hand' }), via: 'form', sender: '0a1b2c3d', name: 'A. Reader' };
  hub.add('jugglingballsbot', 'A finding, by hand', json(viaForm));
  const forged = hub.add('mallory', 'A finding', json({ ...sample.finding({ quote: 'other words entirely, printed for the author' }), via: 'form', sender: '0a1b2c3d' }));
  await round(dir, hub);
  const e = readEntry(dir, 'F-05');
  assert.equal(e.account, 'form/0a1b2c3d'); assert.equal(e.name, 'A. Reader'); assert.equal(e.by, 'by hand');
  assert.equal(e.via, undefined); assert.equal(e.sender, undefined);
  assert.ok(readAnswer(answerOf(forged)).reasons.some(r => /via: is set by the front desk/.test(r)));
});

test('a new account may post three entries a day; a fourth waits for tomorrow; a duplicate is named', async () => {
  const dir = tempData(), hub = fakeGithub();
  const q = (i) => sample.finding({ quote: 'words number ' + i + ' printed for the author', source: 'A made-up source, page ' + i + '.' });
  for (let i = 1; i <= 4; i++) hub.add('alice', 'A finding', json(q(i)));
  const dup = hub.add('bob', 'A finding', json(q(1)));
  const starting = hub.add('bob', 'A finding', json(KINDS.finding.example));
  await round(dir, hub);
  assert.equal(exists(dir, 'ledger', 'F-07.json'), true); assert.equal(exists(dir, 'ledger', 'F-08.json'), false);
  assert.match(readAnswer(answerOf(hub.find(4))).reasons[0], /You have posted 3 entries today.*the most in one day is 3/);
  assert.match(readAnswer(answerOf(dup)).reasons[0], /already on the ledger as F-05/);
  assert.match(readAnswer(answerOf(starting)).reasons[0], /already on the ledger as F-02/);
  // The next day the fourth goes in.
  const again = hub.add('alice', 'A finding', json(q(4)));
  await round(dir, hub, { now: new Date('2026-12-12T00:05:00Z') });
  assert.equal(readAnswer(answerOf(again)).id, 'F-08');
});

test('a second reading from another account confirms an entry; one from its own author does not count', async () => {
  const dir = tempData(), hub = fakeGithub();
  hub.add('alice', 'A finding', json(sample.finding()));
  await round(dir, hub);
  const own = hub.add('alice', 'A reading', json(sample.reading({ entry: 'F-05' })));
  const other = hub.add('bob', 'A reading', json(sample.reading({ entry: 'F-05' })));
  const twice = hub.add('bob', 'A reading', json(sample.reading({ entry: 'F-05', read_at: 'The same microfilm, a second time.' })));
  const differs = hub.add('carol', 'A reading', json(sample.reading({ entry: 'F-05', agrees: false, note: 'I read “printed by the author”, not “for”.' })));
  const silent = hub.add('dave', 'A reading', json(sample.reading({ entry: 'F-05', agrees: false })));
  await round(dir, hub);
  assert.match(readAnswer(answerOf(own)).reasons[0], /You posted F-05 yourself/);
  assert.equal(readAnswer(answerOf(other)).url, 'https://findlostbooks.com/meanderings-of-memory/ledger/F-05#readings');
  assert.match(answerOf(other), /F-05 is now Confirmed/);
  assert.match(readAnswer(answerOf(twice)).reasons[0], /already given your reading/);
  assert.match(answerOf(differs), /You read it differently/);
  assert.ok(readAnswer(answerOf(silent)).reasons.some(r => /give the words as you read them/.test(r)));
  const e = readEntry(dir, 'F-05');
  assert.equal(e.status, 'confirmed'); assert.equal(e.confirmed, '2026-12-11'); assert.equal(e.readings.length, 2);
  assert.deepEqual(validate(loadData(dir), { now: NOW }), []);
});

test('a task is taken by one account at a time, given back, and freed after six hours', async () => {
  const dir = tempData(), hub = fakeGithub();
  const a = hub.add('alice', 'Take', json(sample.take({ lead: 'L-06', note: 'Halkett and Laing first.' })));
  const b = hub.add('bob', 'Take', json(sample.take({ lead: 'L-06' })));
  const c = hub.add('alice', 'Take', json(sample.take({ lead: 'L-07' })));
  const d = hub.add('bob', 'Take', json(sample.take({ lead: 'L-01' })));
  const e = hub.add('bob', 'Take', json(sample.take({ lead: 'L-02' })));
  await round(dir, hub);
  assert.match(answerOf(a), /\*\*Yours: L-06 task 1, until 16:00 UTC on 11 Dec\*\*/);
  const hold = JSON.parse(fs.readFileSync(path.join(dir, BOOK, 'holds', 'L-06.1.json'), 'utf8'));
  assert.equal(hold.account, 'github/alice'); assert.equal(hold.until, '2026-12-11T16:00:00Z'); assert.equal(hold.note, 'Halkett and Laing first.');
  assert.match(readAnswer(answerOf(b)).reasons[0], /L-06 task 1 is held by @alice until 16:00 UTC on 11 Dec/);
  assert.match(readAnswer(answerOf(c)).reasons[0], /You already hold L-06 task 1.*the most at once is 1/);
  assert.match(readAnswer(answerOf(d)).reasons[0], /Lead L-01 has 2 open tasks\. Say which one: task 2 or 3/);
  assert.match(readAnswer(answerOf(e)).reasons[0], /Lead L-02 is closed/);

  const back = hub.add('alice', 'Give back', json(sample.release({ lead: 'L-06' })));
  const none = hub.add('bob', 'Give back', json(sample.release({ lead: 'L-06' })));
  const now2 = hub.add('bob', 'Take', json(sample.take({ lead: 'L-06' })));
  await round(dir, hub, { now: new Date('2026-12-11T11:00:00Z') });
  assert.match(answerOf(back), /Given back: L-06 task 1/);
  assert.match(readAnswer(answerOf(none)).reasons[0], /You hold nothing on L-06/);
  assert.match(answerOf(now2), /Yours: L-06 task 1, until 17:00 UTC/);

  const { summary, published } = await round(dir, hub, { now: new Date('2026-12-11T17:00:01Z') });
  assert.deepEqual(summary.expired, ['L-06 task 1']);
  assert.equal(exists(dir, 'holds', 'L-06.1.json'), false);
  assert.deepEqual(published, ['Gate: 1 hold run out']);
});

test('a new lead is filed as Proposed and a letter as a draft; a letter may name no address but the project’s own', async () => {
  const dir = tempData(), hub = fakeGithub();
  const l = hub.add('alice', 'A lead', json(sample.lead()));
  const w = hub.add('alice', 'A letter', json(sample.letter({ body: sample.letter().body + '\nReplies to antonio@findlostbooks.com, please.' })));
  const bad = hub.add('bob', 'A letter', json(sample.letter({ body: sample.letter().body + '\nOr write to someone@example.org.' })));
  const same = hub.add('bob', 'A lead', json(sample.lead({ idea: 'Who was  NIGHTLARK?' })));
  await round(dir, hub);
  const data = loadData(dir), book = data.books[BOOK];
  const lead = book.leads.find(x => x.id === 'L-08');
  assert.equal(lead.status, 'proposed'); assert.equal(lead.slug, 'L-08'); assert.equal(lead.title, sample.lead().idea);
  assert.equal(readAnswer(answerOf(l)).url, 'https://findlostbooks.com/meanderings-of-memory/leads/L-08');
  const letter = book.letters.find(x => x.id === 'W-02');
  assert.equal(letter.status, 'draft'); assert.equal(letter.lead, 'L-07');
  assert.match(answerOf(w), /Only a maintainer sends a letter/);
  assert.ok(readAnswer(answerOf(bad)).reasons.some(r => /email address/.test(r)));
  assert.match(readAnswer(answerOf(same)).reasons[0], /already a lead with this idea: L-06/);
  assert.deepEqual(validate(data, { now: NOW }), []);
});

test('the reader looks at a new finding whose source is a web page, and the answer says what it saw', async () => {
  const dir = tempData(), hub = fakeGithub();
  const web = (n, over) => sample.finding({ source: 'A page on the web, https://pages.example.org/' + n + ', read today.', quote: 'words number ' + n + ' printed for the author', ...over });
  const found = hub.add('alice', 'A finding', json(web(1)));
  const missing = hub.add('bob', 'A finding', json(web(2)));
  const locked = hub.add('carol', 'A finding', json(web(3)));
  const paper = hub.add('dave', 'A finding', json(sample.finding()));
  const opened = [];
  const read = async (entry, { now }) => {
    const url = /https:\S+?(?=,)/.exec(entry.source); if (!url) return null;
    opened.push(url[0]);
    const date = now.toISOString().slice(0, 10);
    if (url[0].endsWith('/1')) return { date, url: url[0], result: 'found' };
    if (url[0].endsWith('/2')) return { date, url: url[0], result: 'not_found' };
    return { date, url: url[0], result: 'unreadable', why: 'the page asks for a sign-in or refuses readers that are not people (it answered 403)' };
  };
  const { summary, published } = await round(dir, hub, { read });
  assert.deepEqual(opened, ['https://pages.example.org/1', 'https://pages.example.org/2', 'https://pages.example.org/3']);
  assert.equal(readEntry(dir, 'F-05').status, 'checked'); assert.equal(readEntry(dir, 'F-05').check.result, 'found');
  assert.equal(readEntry(dir, 'F-06').status, 'unverified'); assert.equal(readEntry(dir, 'F-06').check.result, 'not_found');
  assert.equal(readEntry(dir, 'F-07').check.result, 'unreadable');
  assert.equal(readEntry(dir, 'F-08').check, undefined);
  assert.match(answerOf(found), /found the words you quoted, so the entry is now Checked/);
  assert.match(answerOf(missing), /did not find the words you quoted/);
  assert.match(answerOf(locked), /could not read the source by itself: the page asks for a sign-in/);
  assert.match(answerOf(paper), /not a page the site can open by itself/);
  assert.deepEqual(summary.read, ['F-05 found', 'F-06 not found', 'F-07 unreadable']);
  assert.equal(published[0], 'Gate: F-05 filed; F-06 filed; F-07 filed; F-08 filed; F-05 found; F-06 not found; F-07 unreadable');
  assert.deepEqual(validate(loadData(dir), { now: NOW }), []);
  // A source is read once: the next round opens nothing.
  opened.length = 0;
  await round(dir, hub, { read });
  assert.deepEqual(opened, []);
});

test('a round that cannot publish answers nobody, and the next one files nothing twice', async () => {
  const dir = tempData(), hub = fakeGithub();
  const issue = hub.add('alice', 'A finding', json(sample.finding()));
  await assert.rejects(round(dir, hub, { publish: async () => { throw new Error('the push was refused'); } }), /push was refused/);
  assert.equal(issue.state, 'open'); assert.equal(issue.comments.length, 0);
  // Here the file stayed on disk, as if it had been published after all: the next round only answers.
  const { summary } = await round(dir, hub);
  assert.deepEqual(summary.filed, []);
  assert.equal(exists(dir, 'ledger', 'F-06.json'), false);
  assert.match(answerOf(issue), /\*\*Filed as F-05\*\*/);
  assert.equal(issue.state, 'closed');
});

test('an issue that was answered and is open again is closed without a second answer', async () => {
  const dir = tempData(), hub = fakeGithub();
  const issue = hub.add('alice', 'A finding', json(sample.finding({ lead: 'L-55' })));
  await round(dir, hub);
  assert.equal(issue.comments.length, 1);
  issue.state = 'open';
  issue.body = json(sample.finding());       // edited after the answer: it is not read again
  await round(dir, hub);
  assert.equal(issue.comments.length, 1); assert.equal(issue.state, 'closed'); assert.equal(issue.state_reason, 'not_planned');
  assert.equal(exists(dir, 'ledger', 'F-05.json'), false);
  // A comment by anyone else that imitates the gate does not count as its answer.
  const fake = hub.add('mallory', 'A finding', json(sample.finding()));
  fake.comments.push({ user: { login: 'mallory', type: 'User' }, body: '**Filed as F-99**\n\n<!-- findlostbooks {"ok":true,"kind":"finding","id":"F-99","url":"x"} -->' });
  await round(dir, hub);
  assert.match(answerOf(fake), /\*\*Filed as F-05\*\*/);
});

test('if the record would not be sound, nothing is published and nobody is answered', async () => {
  const dir = tempData(), hub = fakeGithub();
  const f = path.join(dir, BOOK, 'ledger', 'F-01.json');
  fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, 'utf8')), status: 'established' }, null, 2) + '\n');
  const issue = hub.add('alice', 'A finding', json(sample.finding()));
  let published = 0;
  await assert.rejects(sweep({ dir, gh: hub.as(BOT), now: NOW, read: async () => null, publish: async () => { published++; } }), /would not be sound[\s\S]*F-01\.json: status established needs/);
  assert.equal(published, 0); assert.equal(issue.comments.length, 0); assert.equal(issue.state, 'open');
});

test('every example given to agents is well formed, and none of them can be filed as it stands', () => {
  const dir = tempData();
  for (const [kind, def] of Object.entries(KINDS)) {
    const checked = checkRecord(def.example, { door: 'json' });
    assert.deepEqual(checked.reasons, [], kind + ': the example must pass the check');
    const d = decide(loadData(dir), checked.record, { account: 'github/someone', by: 'an agent', now: NOW, issue: 99 });
    assert.equal(d.ok, false, kind + ': the example must not be fileable, so that nobody posts it by mistake');
  }
});
