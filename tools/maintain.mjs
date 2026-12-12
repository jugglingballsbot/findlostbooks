#!/usr/bin/env node
// What only a maintainer does, from the command line.
//
//   node tools/maintain.mjs checked   F-07 [--note "Seen on paper at the reading room."]
//         An Unverified finding whose source you have looked at yourself: it becomes Checked.
//   node tools/maintain.mjs recheck   F-07
//         Have the site open the source again, for instance after a page was down. This goes out to the web.
//   node tools/maintain.mjs establish F-07
//         Sign off a Confirmed entry as Established. Refused sooner than the days in data/rules.json
//         after it was confirmed, and while a different reading stands.
//   node tools/maintain.mjs strike    F-07 --reason "The words quoted are not in the source."
//         Strike an entry out. It stays on the ledger, crossed through, with the reason.
//   node tools/maintain.mjs settle    F-07 --reading 2 --note "The second reader had another edition."
//         A different reading that has been looked into and no longer stands in the way.
//   node tools/maintain.mjs block     key/1a2b3c4d --reason "Entries made up by a machine, forty in a day."
//         Stop an account (github/<login>, key/<number> or form/<number>, as an entry's file gives it): the gate
//         and the front desk take nothing more from it, every entry of its own that is not Established is
//         struck out with the reason, and a task it holds is freed.
//   node tools/maintain.mjs unblock   key/1a2b3c4d
//         Let it post again. What was struck out stays struck out.
//   node tools/maintain.mjs pause
//         Stop all posting for the moment: the gate, the front desk and the form on the site take nothing from
//         anyone but a maintainer. The site stays up, and says that posting is paused.
//   node tools/maintain.mjs resume
//         Let posting start again.
//
//   --as <login>     which maintainer you are (not needed while data/maintainers.json lists only one)
//   --book <slug>    which book (not needed while there is only one)
//   --data <folder>  another data folder than data/
//
//   node tools/maintain.mjs sent      W-03
//         You have sent the letter from the project's address (its page has a button that opens it as a new
//         message in your own mail program). It is marked Sent, with today's date.
//   node tools/maintain.mjs withdraw  W-03
//         The letter will not be sent. It stays on the Letters page, marked Withdrawn.
//
// (pause and resume are the word after "paused" in data/rules.json: in a hurry it can be changed on github.com too.)
//
// Each command changes one file in data/ and then checks that the whole record is still sound; if it is not,
// the file is put back as it was. Nothing is committed or pushed for you: look at `git diff data/`, commit and
// push, and the Gate workflow rebuilds the site. Everything else a maintainer changes (the state of a lead, of
// a task, of a letter, of an institution) is edited in its JSON file by hand and checked the same way, with
// `node tools/gate.mjs validate`.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadData, writeJson } from '../lib/store.mjs';
import { validate, dayOf, whoIs, ACCOUNT } from '../lib/gate.mjs';
import { holdName } from '../lib/store.mjs';
import { readSource, withCheck } from '../lib/reader.mjs';
import { clean, problems as textProblems } from '../lib/text.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const flag = (name) => { const i = args.indexOf('--' + name); if (i < 0) return undefined; const v = args[i + 1]; args.splice(i, 2); return v; };
const DATA = path.resolve(flag('data') || path.join(ROOT, 'data'));
const as = flag('as'), bookName = flag('book'), note = flag('note'), reason = flag('reason'), readingNo = flag('reading');
const nowText = flag('now');                       // for the tests: the day it is
const [command, id] = args;
const USAGE = 'usage: node tools/maintain.mjs checked|recheck|establish|strike|settle <entry> [--note …] [--reason …] [--reading n] [--as login]\n       node tools/maintain.mjs sent|withdraw <letter> [--as login]\n       node tools/maintain.mjs block|unblock <account> [--reason …] [--as login]\n       node tools/maintain.mjs pause|resume [--as login]';

const stop = (message, code = 1) => { console.error(message); process.exit(code); };
const DAY = 86400000;

/** A sentence typed on the command line, tidied as the gate tidies one, or a refusal. */
function sentence(value, name, least) {
  if (value === undefined) stop('--' + name + ' is needed: say it in a sentence.\n' + USAGE, 2);
  const text = clean(value);
  if (Array.from(text).length < least) stop('--' + name + ' is too short to be of use.');
  const wrong = textProblems(text, { multiline: false });
  if (wrong.length) stop('--' + name + ' ' + wrong.join(' '));
  return text;
}

async function main() {
  const SWITCH = ['pause', 'resume'].includes(command);
  if (!SWITCH && (!['checked', 'recheck', 'establish', 'strike', 'settle', 'sent', 'withdraw', 'block', 'unblock'].includes(command) || !id)) stop(USAGE, 2);
  const now = nowText ? new Date(nowText) : new Date();
  if (Number.isNaN(now.getTime())) stop('--now is not a time.', 2);
  const today = dayOf(now);
  const data = loadData(DATA);
  const books = Object.values(data.books);
  const book = bookName ? data.books[bookName] : (books.length === 1 ? books[0] : null);
  if (!book && !SWITCH) stop(bookName ? 'There is no book ' + bookName + '. The books are: ' + Object.keys(data.books).join(', ') + '.' : 'Say which book with --book: ' + Object.keys(data.books).join(', ') + '.');
  const who = as ? 'github/' + as.replace(/^@/, '') : (data.maintainers.length === 1 ? data.maintainers[0] : null);
  if (!who) stop('Say which maintainer you are with --as: ' + data.maintainers.map(m => m.slice(7)).join(', ') + '.');
  if (!data.maintainers.includes(who)) stop(whoIs(who) + ' is not a maintainer. The maintainers are listed in data/maintainers.json.');
  if (SWITCH) return posting(data, now);
  if (command === 'block' || command === 'unblock') return account(data, who, today, now);
  if (command === 'sent' || command === 'withdraw') return letter(book, today, now);
  const entry = book.entries.find(e => e.id === id);
  if (!entry) stop('There is no entry ' + id + ' on the ledger of ' + book.slug + '.');
  const file = path.join(book.dir, 'ledger', entry.id + '.json');
  const rules = data.rules;
  const differing = (entry.readings || []).map((r, i) => ({ r, n: i + 1 })).filter(x => x.r.agrees === false && !x.r.settled);
  let next, done;

  if (command === 'checked') {
    if (entry.kind !== 'finding') stop(id + ' is a dead end. A dead end has no quoted words to check: it moves up by a second reading, sent through the gate like anyone’s.');
    if (entry.status !== 'unverified') stop(id + ' is ' + (entry.status || 'part of the starting set') + ', not Unverified, so there is nothing to mark.');
    const check = { date: today, result: 'found', by: who };
    if (note !== undefined) check.note = sentence(note, 'note', 10);
    next = { ...entry, status: 'checked', check };
    done = id + ' is now Checked, on the word of ' + whoIs(who) + '.';
  }

  if (command === 'recheck') {
    if (entry.kind !== 'finding') stop(id + ' is a dead end: there are no quoted words for the site to look for.');
    if (entry.status === 'struck') stop(id + ' has been struck out.');
    const check = await readSource(entry, { now });
    if (!check) stop('The source of ' + id + ' gives no web address, so there is nothing for the site to open. If you have seen the source yourself: node tools/maintain.mjs checked ' + id);
    next = withCheck(entry, check);
    done = 'The site opened ' + check.url + ': ' + (check.result === 'found' ? 'the quoted words are there.' : check.result === 'not_found' ? 'the page was read, and the quoted words are not on it.' : 'it could not be read (' + check.why + ').') +
      (next.status !== entry.status ? ' ' + id + ' is now Checked.' : ' ' + id + ' stays ' + (entry.status || 'as it was') + '.');
  }

  if (command === 'establish') {
    if (entry.status === 'established') stop(id + ' is already Established.');
    if (entry.status !== 'confirmed') stop(id + ' is ' + (entry.status || 'part of the starting set') + ', not Confirmed. Only an entry that a second reader has confirmed can be signed off.');
    if (differing.length) stop(id + ' has a different reading that still stands (reading ' + differing.map(x => x.n).join(', ') + '). Look into it first, then: node tools/maintain.mjs settle ' + id + ' --reading ' + differing[0].n + ' --note "…"');
    const first = Date.parse(entry.confirmed) + rules.sign_off_days * DAY;
    if (!(Date.parse(today) >= first)) stop(id + ' was confirmed on ' + entry.confirmed + '. It can be signed off from ' + new Date(first).toISOString().slice(0, 10) + ', ' + rules.sign_off_days + ' days later, so that anyone who reads it differently has time to say so.');
    next = { ...entry, status: 'established', established: { by: who, date: today } };
    done = id + ' is now Established, signed off by ' + whoIs(who) + '.';
  }

  if (command === 'strike') {
    if (entry.status === 'struck') stop(id + ' is already struck out.');
    if (!entry.account && !entry.status) stop(id + ' is one of the dead ends of the starting set, which carry no status. Correct its file by hand instead.');
    next = { ...entry, status: 'struck', struck: { by: who, date: today, reason: sentence(reason, 'reason', 10) } };
    done = id + ' is struck out. It stays on the ledger, crossed through, with the reason.';
  }

  if (command === 'settle') {
    const readings = entry.readings || [];
    if (!differing.length) stop(id + ' has no different reading that still stands.');
    const n = readingNo === undefined ? (differing.length === 1 ? differing[0].n : NaN) : Number(readingNo);
    if (!Number.isInteger(n)) stop(id + ' has ' + differing.length + ' different readings standing. Say which with --reading: ' + differing.map(x => x.n).join(' or ') + '.');
    if (!differing.some(x => x.n === n)) stop('Reading ' + n + ' of ' + id + ' is not a different reading that still stands. Those are: ' + differing.map(x => x.n).join(', ') + '.');
    const settled = { by: who, date: today, note: sentence(note, 'note', 10) };
    next = { ...entry, readings: readings.map((r, i) => (i === n - 1 ? { ...r, settled } : r)) };
    done = 'Reading ' + n + ' of ' + id + ', by ' + whoIs(readings[n - 1].account, readings[n - 1].name) + ', is marked Settled. It stays on the page, with your note.';
  }

  commit([{ file, json: next }], [], now);
  console.log(done);
  console.log('Changed: ' + shown(file));
  console.log(NEXT);
}

/** A file as it is named to the person at the keyboard: from where they stand, if it is below them. */
const shown = (file) => { const r = path.relative(process.cwd(), file); return r.startsWith('..') ? file : r; };
const NEXT = 'Next: look at the change (git diff), commit it and push. The Gate workflow rebuilds the site when the push arrives.';

/** Write and remove files, then check the whole record; if it is no longer sound, put everything back. */
function commit(writes, removes, now) {
  const before = [...writes.map(w => w.file), ...removes].map(file => ({ file, text: fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null }));
  for (const w of writes) writeJson(w.file, w.json);
  for (const f of removes) if (fs.existsSync(f)) fs.unlinkSync(f);
  let wrong;
  try { wrong = validate(loadData(DATA), { now }); } catch (e) { wrong = [e.message]; }
  if (!wrong.length) return;
  for (const b of before) { if (b.text === null) { if (fs.existsSync(b.file)) fs.unlinkSync(b.file); } else fs.writeFileSync(b.file, b.text); }
  stop('Nothing was changed, because the record would no longer be sound:\n' + wrong.join('\n'));
}

/** A letter the maintainer has sent from the project's address, or one that will not be sent. */
function letter(book, today, now) {
  const w = book.letters.find(x => x.id === id);
  if (!w) stop('There is no letter ' + id + ' among the letters of ' + book.slug + '.');
  if (w.status === 'sent') stop(id + ' is already marked Sent' + (w.sent ? ', on ' + w.sent : '') + '.');
  if (command === 'withdraw' && w.status === 'withdrawn') stop(id + ' is already withdrawn.');
  const file = path.join(book.dir, 'letters', w.id + '.json');
  const { $file, ...rest } = w;
  const next = command === 'sent' ? { ...rest, status: 'sent', sent: today } : { ...rest, status: 'withdrawn' };
  commit([{ file, json: next }], [], now);
  console.log(command === 'sent' ? id + ', to ' + w.to + ', is now marked Sent, on ' + today + '. Its page no longer offers to open it in mail.' : id + ' is withdrawn. It stays on the Letters page, marked so.');
  console.log('Changed: ' + shown(file));
  console.log(NEXT);
}

/** Stop all posting for the moment, or let it start again. */
function posting(data, now) {
  const file = path.join(DATA, 'rules.json');
  const want = command === 'pause';
  if (data.rules.paused === want) stop(want ? 'Posting is already paused.' : 'Posting is not paused.');
  commit([{ file, json: { ...data.rules, paused: want } }], [], now);
  console.log(want
    ? 'Posting is paused. Once this is pushed the gate, the front desk and the form on the site take nothing from anyone but a maintainer. To start again: node tools/maintain.mjs resume'
    : 'Posting is on again, once this is pushed.');
  if (want && !data.rules.open) console.log('(The search is not open yet in any case: "open" is false in the same file.)');
  console.log('Changed: ' + shown(file));
  console.log('Next: commit it and push. The gate follows at once, the site and the front desk a minute or two later, when the site has been rebuilt.');
}

/** Stop an account, or let it post again. */
function account(data, who, today, now) {
  const name = /^@/.test(id) ? 'github/' + id.slice(1) : id;
  if (!ACCOUNT.test(name)) stop('“' + id + '” is not an account. An account is written github/<login>, form/<8 characters> or key/<8 characters>, as the "account" of an entry’s file gives it.');
  const file = path.join(DATA, 'blocked.json');
  const list = data.blocked.slice();
  const NOTE = 'Accounts a maintainer has stopped. The gate and the front desk take nothing from them. Written by tools/maintain.mjs.';
  const rel = shown;

  if (command === 'unblock') {
    if (!list.some(b => b.account === name)) stop(name + ' is not stopped.');
    commit([{ file, json: { note: NOTE, blocked: list.filter(b => b.account !== name) } }], [], now);
    console.log(name + ' may post again. What was struck out stays struck out.');
    console.log('Changed: ' + rel(file));
    console.log(NEXT);
    return;
  }

  if (list.some(b => b.account === name)) stop(name + ' is already stopped.');
  if (data.maintainers.includes(name)) stop(name + ' is a maintainer. Take it off data/maintainers.json first.');
  const why = sentence(reason, 'reason', 10);
  const writes = [{ file, json: { note: NOTE, blocked: [...list, { account: name, date: today, by: who, reason: why }] } }];
  const removes = [];
  const struck = [], kept = [], others = [];
  for (const b of Object.values(data.books)) {
    for (const e of b.entries.filter(x => x.account === name)) {
      if (e.status === 'struck') continue;
      if (e.status === 'established') { kept.push(e.id); continue; }
      writes.push({ file: path.join(b.dir, 'ledger', e.id + '.json'), json: { ...e, status: 'struck', struck: { by: who, date: today, reason: 'Posted by an account that was stopped: ' + why } } });
      struck.push(e.id);
    }
    for (const h of b.holds.filter(x => x.account === name)) removes.push(path.join(b.dir, 'holds', holdName(h.lead, h.task) + '.json'));
    for (const l of b.leads.filter(x => x.account === name)) others.push('lead ' + l.id);
    for (const w of b.letters.filter(x => x.account === name)) others.push('letter ' + w.id);
    for (const e of b.entries) if ((e.readings || []).some(r => r.account === name)) others.push('a reading of ' + e.id);
  }
  commit(writes, removes, now);
  console.log(name + ' is stopped: the gate and the front desk take nothing more from it.');
  console.log(struck.length ? 'Struck out: ' + struck.join(', ') + '.' : 'It had no entry to strike out.');
  if (removes.length) console.log('Freed: ' + removes.length + ' task' + (removes.length === 1 ? '' : 's') + ' it held.');
  if (kept.length) console.log('Left as they are, because a maintainer signed them off: ' + kept.join(', ') + '. Look at them again.');
  if (others.length) console.log('Also from this account, and left for you to look at by hand: ' + others.join(', ') + '.');
  console.log('Changed: ' + [...writes.map(w => rel(w.file)), ...removes.map(rel)].join(', '));
  console.log(NEXT);
}

main().catch((e) => stop(e && e.message ? e.message : String(e)));
