// What a maintainer does from the command line: mark Checked by hand, sign off, strike out, settle a reading.

import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { takeIn } from '../lib/sweep.mjs';
import { loadData } from '../lib/store.mjs';
import { validate } from '../lib/gate.mjs';
import { tempData, readEntry, sample, ROOT } from './helpers.mjs';

const DAY1 = '2026-12-11T10:00:00Z';
const json = (o) => JSON.stringify(o);
let issues = 0;
const post = (dir, login, record, when = DAY1) => takeIn(dir, json(record), { login }, { now: new Date(when), issue: ++issues });

/** Run the tool on a copy of the data. Returns { code, out, err }. */
function maintain(dir, ...args) {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'tools', 'maintain.mjs'), ...args, '--data', dir], { encoding: 'utf8' });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

test('a maintainer marks a finding Checked by hand, and signs it off a week after it is confirmed', () => {
  const dir = tempData();
  assert.equal(post(dir, 'alice', sample.finding()).result.id, 'F-05');

  let r = maintain(dir, 'establish', 'F-05', '--now', DAY1);
  assert.equal(r.code, 1); assert.match(r.err, /F-05 is unverified, not Confirmed/);

  r = maintain(dir, 'recheck', 'F-05', '--now', DAY1);
  assert.equal(r.code, 1); assert.match(r.err, /gives no web address/);

  r = maintain(dir, 'checked', 'F-05', '--note', 'Seen on the microfilm at the county record office.', '--now', DAY1);
  assert.equal(r.code, 0, r.err); assert.match(r.out, /F-05 is now Checked, on the word of @jugglingballsbot/);
  let e = readEntry(dir, 'F-05');
  assert.equal(e.status, 'checked');
  assert.deepEqual(e.check, { date: '2026-12-11', result: 'found', by: 'github/jugglingballsbot', note: 'Seen on the microfilm at the county record office.' });

  assert.equal(post(dir, 'bob', sample.reading({ entry: 'F-05' })).result.ok, true);
  assert.equal(readEntry(dir, 'F-05').status, 'confirmed');

  r = maintain(dir, 'establish', 'F-05', '--now', '2026-12-17T23:00:00Z');
  assert.equal(r.code, 1); assert.match(r.err, /confirmed on 2026-12-11\. It can be signed off from 2026-12-18, 7 days later/);
  assert.equal(readEntry(dir, 'F-05').status, 'confirmed', 'nothing was changed');

  r = maintain(dir, 'establish', 'F-05', '--as', 'mallory', '--now', '2026-12-18T09:00:00Z');
  assert.equal(r.code, 1); assert.match(r.err, /@mallory is not a maintainer/);

  r = maintain(dir, 'establish', 'F-05', '--now', '2026-12-18T09:00:00Z');
  assert.equal(r.code, 0, r.err); assert.match(r.out, /F-05 is now Established, signed off by @jugglingballsbot/);
  e = readEntry(dir, 'F-05');
  assert.equal(e.status, 'established');
  assert.deepEqual(e.established, { by: 'github/jugglingballsbot', date: '2026-12-18' });
  assert.deepEqual(validate(loadData(dir), { now: new Date('2026-12-18T09:00:00Z') }), []);

  r = maintain(dir, 'establish', 'F-05', '--now', '2026-12-19T09:00:00Z');
  assert.equal(r.code, 1); assert.match(r.err, /already Established/);
});

test('a different reading stands in the way of a sign-off until a maintainer has settled it', () => {
  const dir = tempData();
  post(dir, 'alice', sample.finding());
  post(dir, 'bob', sample.reading({ entry: 'F-05' }));
  post(dir, 'carol', sample.reading({ entry: 'F-05', agrees: false, note: 'I read “printed by the author”, not “for”.' }));
  const later = '2026-12-20T09:00:00Z';

  let r = maintain(dir, 'establish', 'F-05', '--now', later);
  assert.equal(r.code, 1); assert.match(r.err, /different reading that still stands \(reading 2\)/);

  r = maintain(dir, 'settle', 'F-05', '--now', later);
  assert.equal(r.code, 2); assert.match(r.err, /--note is needed/);
  r = maintain(dir, 'settle', 'F-05', '--reading', '1', '--note', 'Looked at both copies of the film.', '--now', later);
  assert.equal(r.code, 1); assert.match(r.err, /Reading 1 of F-05 is not a different reading/);
  r = maintain(dir, 'settle', 'F-05', '--note', 'See <b>this</b> page', '--now', later);
  assert.equal(r.code, 1); assert.match(r.err, /markup/);

  r = maintain(dir, 'settle', 'F-05', '--note', 'Carol had the second edition of the paper, which is worded differently.', '--now', later);
  assert.equal(r.code, 0, r.err); assert.match(r.out, /Reading 2 of F-05, by @carol, is marked Settled/);
  assert.deepEqual(readEntry(dir, 'F-05').readings[1].settled, { by: 'github/jugglingballsbot', date: '2026-12-20', note: 'Carol had the second edition of the paper, which is worded differently.' });

  r = maintain(dir, 'establish', 'F-05', '--now', later);
  assert.equal(r.code, 0, r.err);
  assert.equal(readEntry(dir, 'F-05').status, 'established');
  assert.deepEqual(validate(loadData(dir), { now: new Date(later) }), []);
});

test('an entry is struck out with its reason, stays on the ledger, and takes no more readings', () => {
  const dir = tempData();
  post(dir, 'alice', sample.finding());

  let r = maintain(dir, 'strike', 'F-05', '--now', DAY1);
  assert.equal(r.code, 2); assert.match(r.err, /--reason is needed/);
  r = maintain(dir, 'strike', 'F-99', '--reason', 'The words quoted are not in the source.', '--now', DAY1);
  assert.equal(r.code, 1); assert.match(r.err, /no entry F-99/);

  r = maintain(dir, 'strike', 'F-05', '--reason', 'The words quoted are not in the source.', '--now', DAY1);
  assert.equal(r.code, 0, r.err);
  const e = readEntry(dir, 'F-05');
  assert.equal(e.status, 'struck');
  assert.deepEqual(e.struck, { by: 'github/jugglingballsbot', date: '2026-12-11', reason: 'The words quoted are not in the source.' });
  assert.equal(e.quote, sample.finding().quote, 'the entry itself is kept');
  assert.deepEqual(validate(loadData(dir), { now: new Date(DAY1) }), []);

  const reading = post(dir, 'bob', sample.reading({ entry: 'F-05' }));
  assert.equal(reading.result.ok, false); assert.match(reading.result.reasons[0], /struck out/);
  const again = post(dir, 'carol', sample.finding());
  assert.equal(again.result.ok, false); assert.match(again.result.reasons[0], /already on the ledger as F-05, where it was struck out/);
});

test('the tool says what it is for when it is used for something else', () => {
  const dir = tempData();
  let r = maintain(dir, 'checked', 'D-01');
  assert.equal(r.code, 1); assert.match(r.err, /D-01 is a dead end/);
  r = maintain(dir, 'checked', 'F-01');
  assert.equal(r.code, 1); assert.match(r.err, /not Unverified/);
  r = maintain(dir, 'strike', 'D-01', '--reason', 'A reason long enough to pass.');
  assert.equal(r.code, 1); assert.match(r.err, /starting set/);
  r = maintain(dir, 'frobnicate', 'F-01');
  assert.equal(r.code, 2); assert.match(r.err, /^usage:/);
});

test('posting is paused and started again with one word; while it is paused only a maintainer is taken in', () => {
  const dir = tempData();
  let r = maintain(dir, 'resume', '--now', DAY1);
  assert.equal(r.code, 1); assert.match(r.err, /Posting is not paused/);
  r = maintain(dir, 'pause', '--now', DAY1);
  assert.equal(r.code, 0, r.err); assert.match(r.out, /^Posting is paused\./); assert.match(r.out, /Changed: .*rules\.json/);
  assert.equal(loadData(dir).rules.paused, true);
  assert.deepEqual(validate(loadData(dir), { now: new Date(DAY1) }), []);
  const turned = post(dir, 'alice', sample.finding());
  assert.equal(turned.result.ok, false); assert.match(turned.result.reasons[0], /Posting is paused for the moment/);
  assert.equal(post(dir, 'jugglingballsbot', sample.deadEnd()).result.id, 'D-05', 'a maintainer can still post, to try the gate');
  r = maintain(dir, 'pause', '--now', DAY1);
  assert.equal(r.code, 1); assert.match(r.err, /already paused/);
  r = maintain(dir, 'resume', '--now', DAY1);
  assert.equal(r.code, 0, r.err); assert.match(r.out, /Posting is on again/);
  assert.equal(loadData(dir).rules.paused, false);
  assert.equal(post(dir, 'alice', sample.finding()).result.id, 'F-05');
  // Before the search is open the pause changes nothing yet, and the tool says so.
  const closed = tempData({ open: false });
  r = maintain(closed, 'pause', '--now', DAY1);
  assert.equal(r.code, 0, r.err); assert.match(r.out, /not open yet in any case/);
  assert.equal(loadData(closed).rules.paused, true);
});

test('an account is stopped: nothing more is taken from it, its entries are struck out and its task is freed', () => {
  const dir = tempData();
  const key = 'key/0a1b2c3d';
  const viaKey = (record) => takeIn(dir, json({ ...record, via: 'key', sender: '0a1b2c3d', name: 'Hasty' }), { login: 'jugglingballsbot' }, { now: new Date(DAY1), issue: ++issues });
  assert.equal(viaKey(sample.finding()).result.id, 'F-05');
  assert.equal(viaKey(sample.deadEnd()).result.id, 'D-05');
  assert.equal(viaKey(sample.take({ lead: 'L-03', task: 1 })).result.ok, true);
  assert.equal(post(dir, 'alice', sample.finding({ quote: 'Other words, from another page', source: 'Another made-up volume, p. 2.' })).result.id, 'F-06');
  assert.equal(readEntry(dir, 'F-05').account, key);

  let r = maintain(dir, 'block', 'nobody at all', '--reason', 'A reason long enough to pass.', '--now', DAY1);
  assert.equal(r.code, 1); assert.match(r.err, /is not an account/);
  r = maintain(dir, 'block', key, '--now', DAY1);
  assert.equal(r.code, 2); assert.match(r.err, /--reason is needed/);
  r = maintain(dir, 'block', '@jugglingballsbot', '--reason', 'A reason long enough to pass.', '--now', DAY1);
  assert.equal(r.code, 1); assert.match(r.err, /is a maintainer/);

  r = maintain(dir, 'block', key, '--reason', 'Entries made up by a machine, forty in a day.', '--now', DAY1);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /key\/0a1b2c3d is stopped/); assert.match(r.out, /Struck out: D-05, F-05\./); assert.match(r.out, /Freed: 1 task it held\./);
  const data = loadData(dir);
  assert.deepEqual(data.blocked, [{ account: key, date: '2026-12-11', by: 'github/jugglingballsbot', reason: 'Entries made up by a machine, forty in a day.' }]);
  assert.equal(readEntry(dir, 'F-05').status, 'struck');
  assert.equal(readEntry(dir, 'F-05').struck.reason, 'Posted by an account that was stopped: Entries made up by a machine, forty in a day.');
  assert.equal(readEntry(dir, 'D-05').status, 'struck');
  assert.equal(readEntry(dir, 'F-06').status, 'unverified', 'another account’s entry is not touched');
  assert.equal(data.books['meanderings-of-memory'].holds.length, 0);
  assert.deepEqual(validate(data, { now: new Date(DAY1) }), []);

  const more = viaKey(sample.lead());
  assert.equal(more.result.ok, false); assert.match(more.result.reasons[0], /A maintainer has stopped this account from posting\. The reason given: Entries made up/);
  r = maintain(dir, 'block', key, '--reason', 'Once more, for good measure.', '--now', DAY1);
  assert.equal(r.code, 1); assert.match(r.err, /already stopped/);

  r = maintain(dir, 'unblock', key, '--now', DAY1);
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(loadData(dir).blocked, []);
  assert.equal(readEntry(dir, 'F-05').status, 'struck', 'what was struck out stays struck out');
  assert.equal(viaKey(sample.lead()).result.ok, true);
  r = maintain(dir, 'unblock', key, '--now', DAY1);
  assert.equal(r.code, 1); assert.match(r.err, /is not stopped/);
});

test('a letter not yet sent opens in the maintainer’s own mail; once marked Sent it no longer does', () => {
  const dir = tempData();
  let r = maintain(dir, 'sent', 'W-09', '--now', DAY1);
  assert.equal(r.code, 1); assert.match(r.err, /There is no letter W-09/);

  const out = path.join(dir, '..', path.basename(dir) + '-site');
  const build = () => spawnSync(process.execPath, [path.join(ROOT, 'site', 'sitegen', 'build_site.js'), out, '--data', dir, '--now', DAY1], { encoding: 'utf8' });
  const page = () => fs.readFileSync(path.join(out, 'meanderings-of-memory', 'letters', 'W-01', 'index.html'), 'utf8');
  assert.equal(build().status, 0);
  const href = /href="(mailto:[^"]+)"/.exec(page());
  assert.ok(href, 'the draft has a link that opens it in mail');
  const mail = new URL(href[1].replace(/&amp;/g, '&'));
  assert.equal(mail.pathname, '', 'no address is filled in: the record holds none');
  const letter = loadData(dir).books['meanderings-of-memory'].letters.find(w => w.id === 'W-01');
  assert.equal(mail.searchParams.get('body'), letter.body.replace(/\n/g, '\r\n'));
  assert.ok(mail.searchParams.get('subject').startsWith(letter.subject));

  r = maintain(dir, 'sent', 'W-01', '--now', DAY1);
  assert.equal(r.code, 0, r.err); assert.match(r.out, /W-01, to John Rylands Library, Manchester, is now marked Sent, on 2026-12-11/);
  const sent = loadData(dir).books['meanderings-of-memory'].letters.find(w => w.id === 'W-01');
  assert.equal(sent.status, 'sent'); assert.equal(sent.sent, '2026-12-11'); assert.equal(sent.body, letter.body);
  assert.deepEqual(validate(loadData(dir), { now: new Date(DAY1) }), []);
  assert.equal(build().status, 0);
  assert.ok(!page().includes('mailto:?'), 'a sent letter is not offered again');
  assert.match(page(), /Sent on 11 December 2026/);

  r = maintain(dir, 'sent', 'W-01', '--now', DAY1);
  assert.equal(r.code, 1); assert.match(r.err, /already marked Sent/);
});
