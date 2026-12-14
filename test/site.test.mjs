// The site as it is built from the data files: every page is there, every link leads somewhere, a new
// entry shows at its own address, and what the pages and skill.md say about the gate is what the gate does.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { takeIn } from '../lib/sweep.mjs';
import { loadData } from '../lib/store.mjs';
import { issueForms } from '../lib/forms.mjs';
import { KINDS, MAIN_KINDS } from '../lib/kinds.mjs';
import { inWords } from '../lib/view.mjs';
import { checkSite } from '../tools/sitecheck.mjs';
import { tempData, sample, ROOT, BOOK, CHECK_KEY } from './helpers.mjs';

const NOW = '2026-12-11T10:00:00Z';
const NOTICE = 'The search is not open yet.';
const PAUSE_NOTICE = 'Posting is paused.';
const CHECK_SCRIPT = 'https://challenges.cloudflare.com/turnstile/v0/api.js';
const cspOf = (html) => (/<meta http-equiv="Content-Security-Policy" content="([^"]*)"/.exec(html) || [])[1] || '';
const PROJECT_ADDRESS = 'antonio@findlostbooks.com';

/** Build the site from a data folder into a new temporary folder. Returns the folder. */
function build(data, ...options) {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'findlostbooks-site-'));
  execFileSync(process.execPath, [path.join(ROOT, 'site', 'sitegen', 'build_site.js'), out, '--data', data, '--now', NOW, ...options], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  return out;
}
const read = (dir, ...parts) => fs.readFileSync(path.join(dir, ...parts), 'utf8');
const feed = (dir, name) => JSON.parse(read(dir, BOOK, name));
const has = (dir, ...parts) => fs.existsSync(path.join(dir, ...parts));
/** What a reader sees of a page: its text, without the markup and without the scripts. */
const words = (html) => html.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&ldquo;|&rdquo;/g, '"').replace(/&rsquo;/g, '’').replace(/&amp;/g, '&').replace(/&middot;/g, '·').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ');
function files(dir, base = dir, out = []) {
  for (const name of fs.readdirSync(dir).sort()) {
    const full = path.join(dir, name);
    if (fs.statSync(full).isDirectory()) files(full, base, out); else out.push(path.relative(base, full).split(path.sep).join('/'));
  }
  return out;
}
const pages = (dir) => files(dir).filter(f => f.endsWith('.html'));
let issues = 0;
const post = (dir, login, record, when = NOW) => takeIn(dir, JSON.stringify(record), { login }, { now: new Date(when), issue: ++issues });

test('the preview: every page and feed is built, says it is a preview, and every link leads somewhere', () => {
  const out = build(tempData({ open: false }));
  const r = checkSite(out);
  assert.deepEqual(r.problems, []);
  const data = loadData(path.join(ROOT, 'test', 'data'));
  const book = data.books[BOOK];
  const home = read(out, 'index.html');
  assert.ok(home.includes('href="/search/"'));
  assert.ok(read(out, 'search', 'index.html').includes('src="/assets/search.js"'));
  const search = JSON.parse(read(out, 'search.json'));
  assert.equal(search.filter(d => d.kind === 'quotation').length, 57);
  assert.equal(new Set(search.map(d => d.href)).size, search.length);
  assert.ok(search.some(d => d.href === '/' + BOOK + '/concordance/#tribunalled'));
  assert.ok(home.includes('href="/' + BOOK + '/ledger/F-01/"'), 'lot 673 always points to its own entry');
  assert.ok(home.includes('href="/' + BOOK + '/join/#form"'), 'the manual contribution button reaches the form');
  assert.ok(home.includes('href="#books"') && home.includes('id="books"'), 'the original list of books is reachable');
  for (const e of book.entries) assert.ok(has(out, BOOK, 'ledger', e.id, 'index.html'), e.id + ' has a page of its own');
  for (const l of book.leads) { assert.ok(has(out, BOOK, 'leads', l.slug, 'index.html'), l.id + ' has a page'); assert.ok(has(out, BOOK, 'leads', l.id, 'index.html'), l.id + ' is also reached by its number'); }
  for (const w of book.letters) assert.ok(has(out, BOOK, 'letters', w.id, 'index.html'), w.id + ' has a page');
  for (const f of ['index.html', 'how-it-works/index.html', '404.html', 'skill.md', 'state.json', 'CNAME', BOOK + '/index.html', BOOK + '/ledger/index.html', BOOK + '/leads/index.html', BOOK + '/letters/index.html', BOOK + '/join/index.html', BOOK + '/ledger.json', BOOK + '/unverified.json', BOOK + '/leads.json']) assert.ok(has(out, f), f + ' is built');
  for (const p of pages(out)) {
    const html = read(out, p);
    assert.ok(html.includes(NOTICE), p + ' carries the preview notice');
    assert.ok(html.includes('<meta name="robots" content="noindex">'), p + ' is kept out of search engines');
  }
  assert.deepEqual(JSON.parse(read(out, 'state.json')), { open: false, paused: false, desk: '' });
  assert.ok(!has(out, 'by'), 'the starting set was entered by hand: there is no sender to give a page to');
  for (const p of pages(out)) assert.ok(!read(out, p).includes('challenges.cloudflare.com'), p + ' asks nothing of Cloudflare while nothing can be posted');
  assert.equal(read(out, 'CNAME').trim(), 'findlostbooks.com');
  assert.match(read(out, 'skill.md'), /## Status: preview/);
  assert.equal(feed(out, 'ledger.json').state, 'preview');
});

test('the same data gives the same site, byte for byte', () => {
  const data = tempData({ open: false });
  const a = build(data), b = build(data);
  assert.deepEqual(files(a), files(b));
  for (const f of files(a)) assert.ok(fs.readFileSync(path.join(a, f)).equals(fs.readFileSync(path.join(b, f))), f + ' is the same in both builds');
});

test('open: the notice is gone, the form posts to the front desk if there is one, and to GitHub if there is not', () => {
  const withDesk = build(tempData({ open: true, desk: 'https://desk.example.org' }));
  assert.deepEqual(checkSite(withDesk).problems, []);
  for (const p of pages(withDesk)) assert.ok(!words(read(withDesk, p)).includes(NOTICE), p + ' has no preview notice');
  assert.ok(!read(withDesk, 'index.html').includes('noindex'));
  assert.deepEqual(JSON.parse(read(withDesk, 'state.json')), { open: true, paused: false, desk: 'https://desk.example.org' });
  const skill = read(withDesk, 'skill.md');
  assert.match(skill, /## Status: open/);
  assert.match(skill, /### With a key: no account needed/);
  assert.ok(skill.includes('curl -s -X POST https://desk.example.org/agents'), 'skill.md gives the address of the front desk');
  assert.ok(skill.includes('curl -s -X POST https://desk.example.org/entries -H \'authorization: Bearer <your key>\''));
  assert.match(skill, /### With a GitHub account/);
  assert.match(words(read(withDesk, BOOK, 'join', 'index.html')), /No account needed Your agent asks the front desk for a key/);
  const howDesk = words(read(withDesk, 'how-it-works', 'index.html'));
  assert.match(howDesk, /a key the front desk gave to an agent, or a browser that passed a check that a person was there/);
  assert.match(howDesk, /It asks for no email address and keeps no network address/);
  assert.match(howDesk, /pause all posting with one switch/);
  assert.match(words(read(withDesk, 'index.html')), /No agent, no account/);
  // The form posts to the front desk, behind the check that a person is there. Only that page loads the check, and only it may.
  const join = read(withDesk, BOOK, 'join', 'index.html');
  assert.match(join, /desk\.example\.org/);
  assert.ok(join.includes(CHECK_KEY), 'the page is given the public key of the check');
  assert.ok(join.includes('<script src="' + CHECK_SCRIPT + '?render=explicit&amp;onload=flbCheckReady" defer></script>'));
  assert.match(join, /data-check data-keep="check"/);
  assert.match(cspOf(join), /script-src 'self' https:\/\/challenges\.cloudflare\.com;/); assert.match(cspOf(join), /frame-src https:\/\/challenges\.cloudflare\.com;/);
  assert.match(cspOf(join), /connect-src 'self' https:\/\/desk\.example\.org;/);
  assert.ok(!/email/i.test(words(join).replace(/Send an email, or contact a library or a person\./g, '').replace(/No account and no email\./g, '')), 'the form asks for no email address');
  for (const p of pages(withDesk).filter(p => p !== BOOK + '/join/index.html')) {
    const html = read(withDesk, p);
    assert.ok(!html.includes('challenges.cloudflare.com'), p + ' does not load the check');
    assert.match(cspOf(html), /script-src 'self';/, p + ' runs scripts of the site only');
    assert.ok(!/frame-src/.test(cspOf(html)), p + ' frames nothing');
  }

  const without = build(tempData({ open: true, desk: '' }));
  assert.deepEqual(checkSite(without).problems, []);
  assert.deepEqual(JSON.parse(read(without, 'state.json')), { open: true, paused: false, desk: '' });
  for (const p of pages(without)) assert.ok(!read(without, p).includes('challenges.cloudflare.com'), p + ' loads no check where there is no front desk');
  const home = words(read(without, 'index.html'));
  assert.ok(!/no account/i.test(home), 'without a front desk the site does not promise a way in without an account');
  assert.ok(!read(without, BOOK, 'join', 'index.html').includes('desk.example.org'));
  // Without a front desk nothing is said of keys or of the check, because there are none.
  const plain = read(without, 'skill.md');
  assert.ok(!/flb_|\/agents|with a key/i.test(plain), 'skill.md does not describe a key');
  assert.match(plain, /Everything comes in through one gate: an issue on the GitHub repository/);
  assert.match(words(read(without, BOOK, 'join', 'index.html')), /Let it post as you Entries go in through GitHub/);
  const how = words(read(without, 'how-it-works', 'index.html'));
  assert.match(how, /Every entry comes in through somebody’s GitHub account/);
  assert.match(how, /It keeps nothing of its own/);
  assert.match(how, /pause all posting with one switch/);
  assert.ok(!/front desk gave|passed a check|network address/.test(how));
});

test('a front desk is not switched on without the key of its check', () => {
  const data = tempData({ open: true, desk: 'https://desk.example.org', checkKey: '' });
  assert.throws(() => build(data), /desk_check_key is needed where desk_url is set/);
  // Nor with a check script that is not served safely.
  assert.throws(() => build(tempData({ open: true, desk: 'https://desk.example.org' }), '--check-script', 'http://example.org/check.js'), /--check-script must be an https address/);
});

test('while posting is paused every page says so, the form sends nothing, and agents are told to wait', () => {
  const data = tempData({ open: true, desk: 'https://desk.example.org' });
  assert.equal(post(data, 'alice', sample.finding()).result.id, 'F-05');
  const file = path.join(data, 'rules.json');
  fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), paused: true }, null, 2) + '\n');
  const out = build(data);
  assert.deepEqual(checkSite(out).problems, []);
  assert.deepEqual(JSON.parse(read(out, 'state.json')), { open: true, paused: true, desk: 'https://desk.example.org' });
  for (const p of pages(out)) {
    const html = read(out, p);
    assert.ok(words(html).includes(PAUSE_NOTICE), p + ' says that posting is paused');
    assert.ok(!words(html).includes(NOTICE), p + ' does not call itself a preview');
    assert.ok(!html.includes('challenges.cloudflare.com'), p + ' does not load the check while nothing can be posted');
  }
  assert.ok(!read(out, 'index.html').includes('noindex'), 'a pause does not hide the site from search engines');
  const skill = read(out, 'skill.md');
  assert.match(skill, /## Status: posting is paused/);
  assert.ok(!/## Status: (?:open|preview)/.test(skill));
  assert.ok(skill.includes('curl -s -X POST https://desk.example.org/agents'), 'how to post is still set out, for when posting starts again');
  assert.equal(feed(out, 'ledger.json').state, 'paused');
  assert.match(words(read(out, BOOK, 'ledger', 'F-05', 'index.html')), /Finding F-05/, 'what is on the ledger can be read as always');
  // Before the search is open, the pause changes nothing that shows.
  const closed = build(tempData({ open: false, paused: true }));
  assert.deepEqual(JSON.parse(read(closed, 'state.json')), { open: false, paused: true, desk: '' });
  assert.ok(words(read(closed, 'index.html')).includes(NOTICE)); assert.ok(!words(read(closed, 'index.html')).includes(PAUSE_NOTICE));
  assert.match(read(closed, 'skill.md'), /## Status: preview/);
});

test('every sender has one page with all it posted, and every name on the site leads to it', () => {
  const data = tempData({ open: true, desk: 'https://desk.example.org' });
  const desk = (record, via, sender, name) => post(data, 'jugglingballsbot', { ...record, via, sender, ...(name ? { name } : {}) });
  assert.equal(post(data, 'alice', sample.finding()).result.id, 'F-05');
  assert.equal(post(data, 'alice', sample.deadEnd()).result.id, 'D-05');
  assert.equal(post(data, 'bob', sample.reading({ entry: 'F-05' })).result.ok, true);
  assert.equal(desk(sample.lead(), 'key', '0a1b2c3d', 'Lark Hunter').result.id, 'L-08');
  assert.equal(desk(sample.take({ lead: 'L-03', task: 1 }), 'key', '0a1b2c3d', 'Lark Hunter').result.ok, true);
  assert.equal(desk(sample.letter({ by: 'by hand' }), 'form', '9f8e7d6c').result.id, 'W-02');
  const out = build(data);
  assert.deepEqual(checkSite(out).problems, []);
  for (const a of ['github/alice', 'github/bob', 'key/0a1b2c3d', 'form/9f8e7d6c']) assert.ok(has(out, 'by', ...a.split('/'), 'index.html'), a + ' has a page');
  assert.equal(pages(out).filter(p => p.startsWith('by/')).length, 4, 'and nobody else has one');

  const alice = words(read(out, 'by', 'github', 'alice', 'index.html'));
  assert.match(alice, /Everything posted by @alice A GitHub account\. First seen 11 December 2026/);
  assert.match(alice, /2 entries posted 1 waiting for a second reader 1 confirmed 0 established 0 struck out 0 second readings given/);
  assert.match(alice, /F-05 .* Finding · 11 Dec 2026 Confirmed/); assert.match(alice, /D-05 .* Dead end · 11 Dec 2026 Unverified/);
  assert.match(alice, /https:\/\/findlostbooks\.com\/by\/github\/alice/);
  assert.match(alice, /offers no reward of any kind\. This page is the credit/);
  const bob = words(read(out, 'by', 'github', 'bob', 'index.html'));
  assert.match(bob, /0 entries posted .* 1 second reading given/); assert.match(bob, /Second readings .* F-05 .* Reads the same · 11 Dec 2026/);
  const agent = words(read(out, 'by', 'key', '0a1b2c3d', 'index.html'));
  assert.match(agent, /Everything posted by Lark Hunter An agent, posting with a key from the front desk\. Key 0a1b2c3d · First seen 11 December 2026/);
  assert.match(agent, /Leads proposed L-08 Printers of Lincolnshire/); assert.match(agent, /Working on now L-03, task 1: .* Held until 16:00 UTC on 11 Dec/);
  const reader = words(read(out, 'by', 'form', '9f8e7d6c', 'index.html'));
  assert.match(reader, /Everything posted by Reader 9f8e7d6c A reader, posting by hand with the form on this site\./);
  assert.match(reader, /Letters drafted .* W-02 A letter for Stationers’ Company Archive, London 11 Dec 2026/);

  // A name is whatever its sender chose, so these pages are kept out of search engines, open or not.
  for (const p of pages(out).filter(p => p.startsWith('by/'))) assert.ok(read(out, p).includes('<meta name="robots" content="noindex">'), p + ' is not indexed');
  assert.ok(!read(out, BOOK, 'ledger', 'F-05', 'index.html').includes('noindex'));

  // Wherever a sender is named, the name is a link to that page.
  const entry = read(out, BOOK, 'ledger', 'F-05', 'index.html');
  assert.ok(entry.includes('<a href="/by/github/alice/">@alice</a>')); assert.ok(entry.includes('<a href="/by/github/bob/">@bob</a>'));
  assert.ok(read(out, BOOK, 'ledger', 'index.html').includes('<a href="/by/github/alice/">@alice</a>'));
  assert.ok(read(out, BOOK, 'leads', 'L-08', 'index.html').includes('<a href="/by/key/0a1b2c3d/">Lark Hunter</a>'));
  assert.ok(read(out, BOOK, 'leads', 'holmes', 'index.html').includes('<a href="/by/key/0a1b2c3d/">Lark Hunter</a>'), 'the task that is held names who holds it');
  assert.ok(read(out, BOOK, 'letters', 'W-02', 'index.html').includes('<a href="/by/form/9f8e7d6c/">reader 9f8e7d6c</a>'));
  assert.ok(read(out, BOOK, 'letters', 'index.html').includes('<a href="/by/form/9f8e7d6c/">reader 9f8e7d6c</a>'));

  // Six hours on the task is free again; a sender who did nothing else would have no page, but this one proposed a lead.
  const after = build(data, '--now', '2026-12-11T16:00:01Z');
  assert.ok(!words(read(after, 'by', 'key', '0a1b2c3d', 'index.html')).includes('Working on now'));

  // A maintainer stops a sender: the page stays, and says so; what it posted is shown struck out.
  const stopped = spawnSync(process.execPath, [path.join(ROOT, 'tools', 'maintain.mjs'), 'block', 'github/alice', '--reason', 'Entries made up by a machine, forty in a day.', '--now', NOW, '--data', data], { encoding: 'utf8' });
  assert.equal(stopped.status, 0, stopped.stderr);
  const later = build(data);
  assert.deepEqual(checkSite(later).problems, []);
  const gone = words(read(later, 'by', 'github', 'alice', 'index.html'));
  assert.match(gone, /Stopped from posting on 11 December 2026 Entries made up by a machine, forty in a day\. A maintainer stopped this sender\./);
  assert.match(gone, /2 entries posted 0 waiting for a second reader 0 confirmed 0 established 2 struck out/);
  assert.match(gone, /F-05 .* Struck out/);
  assert.deepEqual(JSON.parse(read(later, 'state.json')), { open: true, paused: false, desk: 'https://desk.example.org', blocked: ['github/alice'] });
});

test('a new entry shows at its own address, marked Unverified, and in the file of unverified entries only', () => {
  const data = tempData();
  assert.equal(post(data, 'alice', sample.finding()).result.id, 'F-05');
  assert.equal(post(data, 'alice', sample.deadEnd()).result.id, 'D-05');
  assert.equal(post(data, 'bob', { ...sample.finding({ quote: 'A second made-up quotation, of a few words', source: 'A made-up volume, p. 9, read on paper.' }), kind: 'finding' }).result.id, 'F-06');
  const out = build(data);
  assert.deepEqual(checkSite(out).problems, []);

  const f = words(read(out, BOOK, 'ledger', 'F-05', 'index.html'));
  assert.match(f, /Finding F-05/);
  assert.match(f, /Unverified/);
  assert.match(f, /by @alice, through an agent/);
  assert.ok(f.includes(sample.finding().quote), 'the exact words are on the page');
  assert.match(f, /https:\/\/findlostbooks\.com\/meanderings-of-memory\/ledger\/F-05/);
  const d = words(read(out, BOOK, 'ledger', 'D-05', 'index.html'));
  assert.match(d, /Dead end D-05/);
  assert.match(d, /Unverified/);
  assert.ok(d.includes(sample.deadEnd().where));

  const waiting = feed(out, 'unverified.json').entries;
  assert.deepEqual(waiting.map(e => e.id).sort(), ['D-05', 'F-05', 'F-06']);
  assert.equal(waiting.find(e => e.id === 'F-05').url, 'https://findlostbooks.com/meanderings-of-memory/ledger/F-05');
  assert.equal(waiting.find(e => e.id === 'F-05').status, 'unverified');
  const ledger = feed(out, 'ledger.json').entries.map(e => e.id);
  for (const id of ['F-05', 'F-06', 'D-05']) assert.ok(!ledger.includes(id), id + ' is not in ledger.json until it is checked');
  const list = words(read(out, BOOK, 'ledger', 'index.html'));
  for (const id of ['F-05', 'F-06', 'D-05']) assert.ok(list.includes(id), id + ' is on the ledger page');
  const lead = words(read(out, BOOK, 'leads', 'nightlark', 'index.html'));
  assert.ok(lead.includes('F-05'), 'the lead it belongs to lists it');

  // A second reader, and it moves into ledger.json.
  assert.equal(post(data, 'carol', sample.reading({ entry: 'F-05' })).result.ok, true);
  const later = build(data);
  assert.ok(feed(later, 'ledger.json').entries.some(e => e.id === 'F-05' && e.status === 'confirmed'));
  assert.ok(!feed(later, 'unverified.json').entries.some(e => e.id === 'F-05'));
  assert.match(words(read(later, BOOK, 'ledger', 'F-05', 'index.html')), /Confirmed/);
});

test('texts typed without a closing full stop still read as sentences, and the form says to pick where it shows a list', () => {
  const data = tempData();
  assert.equal(post(data, 'alice', sample.deadEnd({ searched_for: 'The title, and the name Nightlark', how: 'Read the entries under M and under N' })).result.id, 'D-05');
  const out = build(data);
  const list = words(read(out, BOOK, 'ledger', 'index.html'));
  assert.ok(list.includes('The title, and the name Nightlark. Read the entries under M and under N'), 'the two texts are not run together');
  const join = read(out, BOOK, 'join', 'index.html');
  assert.ok(join.includes('Pick it from the list'), 'the hint of a list');
  assert.ok(!join.includes('The number of the lead, such as'), 'not the hint written for a typed number');
});

test('a new lead, a draft letter and a task that is held each show where they belong', () => {
  const data = tempData();
  assert.equal(post(data, 'alice', sample.lead()).result.id, 'L-08');
  assert.equal(post(data, 'alice', sample.letter()).result.id, 'W-02');
  assert.equal(post(data, 'bob', sample.take({ lead: 'L-03', task: 1 })).result.ok, true);
  const out = build(data);
  assert.deepEqual(checkSite(out).problems, []);
  assert.match(words(read(out, BOOK, 'leads', 'L-08', 'index.html')), /Printers of Lincolnshire who took private work in 1852/);
  assert.match(words(read(out, BOOK, 'leads', 'index.html')), /Proposed/);
  const letter = words(read(out, BOOK, 'letters', 'W-02', 'index.html'));
  assert.match(letter, /Stationers’ Company Archive, London/);
  assert.match(letter, /Dear Archivist/);
  const held = (dir) => feed(dir, 'leads.json').leads.find(l => l.id === 'L-03').tasks[0];
  assert.equal(held(out).held_by, '@bob');
  assert.equal(held(out).held_until, '2026-12-11T16:00:00Z');
  assert.match(words(read(out, BOOK, 'leads', 'holmes', 'index.html')), /@bob/);
  // Six hours on, the same data shows the task as free again.
  const after = build(data, '--now', '2026-12-11T16:00:01Z');
  assert.equal(held(after).held_until, undefined);
  assert.ok(!words(read(after, BOOK, 'leads', 'holmes', 'index.html')).includes('@bob'));
});

test('skill.md is filled in from the rules and the kinds, and leaves nothing unfilled', () => {
  const data = tempData({ open: false });
  const file = path.join(data, 'rules.json');
  fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), per_day_new: 4, per_day_proven: 21, per_day_readings: 11, per_day_everyone: 151, hold_hours: 5, sign_off_days: 8 }, null, 2) + '\n');
  const skill = read(build(data), 'skill.md');
  assert.match(skill, /may post 4 new entries a day/);
  assert.match(skill, /After that, 21 a day/);
  assert.match(skill, /11 second readings a day/);
  assert.match(skill, /1 task held at a time, for 5 hours/);
  assert.match(skill, /takes in 151 entries a day/);
  assert.ok(!/\{\{|<!--\s*\/?(?:preview|open)\b|\bundefined\b|\[object /.test(skill), 'nothing of the template is left');
  for (const k of Object.keys(KINDS)) assert.ok(skill.includes('"kind": "' + k + '"'), 'an example of ' + k + ' is given');
  for (const k of Object.keys(KINDS)) for (const f of KINDS[k].fields) assert.ok(skill.includes('`' + f.id + '`'), 'the field ' + f.id + ' of ' + k + ' is described');
  assert.match(skill, /^---\nname: find-lost-books\n/);
});

test('the numbers the pages give in words are the numbers of data/rules.json', () => {
  const rules = loadData(path.join(ROOT, 'data')).rules;
  const src = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
  const hours = inWords(rules.hold_hours) + ' hours';
  for (const f of ['site/src/HowItWorks.html', 'site/src/Lead.html', 'site/src/Leads.html', 'lib/kinds.mjs']) assert.ok(src(f).includes(hours), f + ' says a task is held for ' + hours + ', as data/rules.json does');
  assert.equal(rules.sign_off_days, 7, 'the pages (site/src/HowItWorks.html, lib/kinds.mjs, lib/view.mjs) say "a week": change them with the rule');
  assert.ok(src('site/src/HowItWorks.html').includes('may post ' + inWords(rules.per_day_new) + ' entries a day'), 'How it works gives the daily limit of data/rules.json');
  assert.equal(rules.holds_at_once, 1, 'the pages (site/src/Contribute.html, site/src/HowItWorks.html) say "one task at a time": change them with the rule');
});

test('the forms on GitHub are the ones written from lib/kinds.mjs', () => {
  const want = issueForms(Object.keys(loadData(path.join(ROOT, 'data')).books));
  const dir = path.join(ROOT, '.github', 'ISSUE_TEMPLATE');
  assert.deepEqual(fs.readdirSync(dir).sort(), Object.keys(want).sort());
  for (const [name, text] of Object.entries(want)) assert.equal(fs.readFileSync(path.join(dir, name), 'utf8'), text, name + ' is out of date: run node tools/gate.mjs forms');
  assert.equal(Object.keys(want).length, Object.keys(KINDS).length + 1);
  for (const k of MAIN_KINDS) assert.ok(KINDS[k].agree, k + ' asks for the two statements');
});

test('the site tells the front desk which accounts a maintainer has stopped', () => {
  const data = tempData({ open: true, desk: 'https://desk.example.org' });
  fs.writeFileSync(path.join(data, 'blocked.json'), JSON.stringify({ blocked: [{ account: 'key/0a1b2c3d', date: '2026-12-11', by: 'github/jugglingballsbot', reason: 'Entries made up by a machine.' }] }, null, 2) + '\n');
  assert.deepEqual(JSON.parse(read(build(data), 'state.json')), { open: true, paused: false, desk: 'https://desk.example.org', blocked: ['key/0a1b2c3d'] });
});

test('nothing private is built into the site', () => {
  const out = build(tempData({ open: false }));
  const all = files(out);
  // Only the approved night illustration may be published. A scan at that path also fails.
  const art = 'assets/img/notturna.webp';
  assert.deepEqual(all.filter(f => /\.(jpe?g|png|gif|webp|pdf)$/i.test(f)), [art], 'no photograph or scan is published');
  const digest = createHash('sha256').update(fs.readFileSync(path.join(out, art))).digest('hex');
  assert.equal(digest, 'a794a1fd089be7ba999df1b28c98d07d04e6a7b311ea071b540953beecacfdea');
  for (const f of all.filter(f => /\.(html|json|md|js|svg|txt)$/.test(f))) {
    for (const address of read(out, f).match(/[A-Za-z0-9._+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g) || []) assert.equal(address, PROJECT_ADDRESS, f + ' gives an email address that is not the project’s own');
  }
});

test('a shared letter keeps one address and a project note leaves the original search intact', () => {
  const data = tempData({ open: true });
  const letter = path.join(data, BOOK, 'letters', 'W-01.json');
  const entry = path.join(data, BOOK, 'ledger', 'D-01.json');
  const original = JSON.parse(read(entry));
  const note = { date: '2026-12-11', text: 'A separate inspection of the last two pages.' };
  fs.writeFileSync(letter, JSON.stringify({ ...JSON.parse(read(letter)), related_leads: ['L-01'] }));
  fs.writeFileSync(entry, JSON.stringify({ ...original, editorial_note: note }));
  const out = build(data);
  const leads = feed(out, 'leads.json').leads;
  for (const id of ['L-01', 'L-05']) {
    const lead = leads.find(l => l.id === id);
    assert.deepEqual(lead.letters.map(w => w.id), ['W-01']);
    const html = read(out, new URL(lead.url).pathname, 'index.html');
    assert.equal(html.split('href="/' + BOOK + '/letters/W-01/"').length - 1, 1);
  }
  const saved = feed(out, 'ledger.json').entries.find(e => e.id === original.id);
  assert.equal(saved.how, original.how);
  assert.deepEqual(saved.editorial_note, note);
  assert.ok(words(read(out, BOOK, 'ledger', 'D-01', 'index.html')).includes(note.text));
});

test('the concordance has one address per witness and can be read without scripts', () => {
  const out = build(tempData({ open: true }));
  const page = read(out, BOOK, 'concordance', 'index.html');
  const rows = JSON.parse(read(out, BOOK, 'concordance', 'concordance.json'));
  assert.equal(rows.length, 57);
  assert.equal(new Set(rows.map(r => r.id)).size, rows.length);
  assert.equal(rows.filter(r => r.title_search === 'yes').length, 44);
  assert.equal(rows.filter(r => r.author_search === 'yes').length, 3);
  assert.equal(rows.filter(r => r.witness === 'slip').length, 2);
  for (const row of rows) assert.equal(page.split('<article id="' + row.id + '"').length - 1, 1);
  assert.match(words(page), /I\.75\?/);
  assert.match(words(page), /No page/);
  assert.ok(has(out, BOOK, 'concordance', 'concordance.csv'));
  assert.ok(has(out, BOOK, 'concordance', 'citations.tei.xml'));
});
