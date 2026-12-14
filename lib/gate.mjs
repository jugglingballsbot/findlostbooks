// The second half of the gate: does this well-formed contribution belong on the ledger, and where?
//
// decide() looks at a checked record (check.mjs) and at the whole ledger, and answers one of two things:
// "refuse, for these reasons", or "file it: write these files". It keeps no memory of its own. What an account
// has posted today, what it holds, what is a duplicate: all of it is read from the data files, every time.
//
// Node only (it reads and writes files).

import fs from 'node:fs';
import path from 'node:path';
import { KINDS } from './kinds.mjs';
import { fingerprint, problems, clean } from './text.mjs';
import { loadData, writeJson, nextId, holdName } from './store.mjs';
import { routes, permanent } from './routes.mjs';

export const STATUS = ['unverified', 'checked', 'confirmed', 'established', 'struck'];
export const LEAD_STATUS = ['proposed', 'open', 'waiting', 'closed', 'solved'];
export const LETTER_STATUS = ['draft', 'read', 'sent', 'withdrawn'];
export const ASKED_STATUS = ['not_asked', 'sent', 'replied', 'closed'];
// An account is a GitHub login, or the number of a key the front desk gave: to an agent (key/) or to the browser of someone who used the form (form/).
export const ACCOUNT = /^(?:github\/[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})|(?:form|key)\/[0-9a-f]{8})$/;
const DATE = /^\d{4}-\d{2}(?:-\d{2})?$/;

export const dayOf = (now) => now.toISOString().slice(0, 10);
const stamp = (now) => now.toISOString().replace(/\.\d{3}Z$/, 'Z');

/** How an account is named on the site: "@login" for GitHub; the chosen name, or "agent 1a2b3c4d", for an agent's key; the chosen name, or "reader 9f8e7d6c", for the form. */
export function whoIs(account, name) {
  if (!account) return '';
  if (account.startsWith('github/')) return '@' + account.slice(7);
  if (account.startsWith('key/')) return name || 'agent ' + account.slice(4);
  return name || 'reader ' + account.slice(5);
}

/** The entry of blocked.json that stops this account, if a maintainer has stopped it. */
export const blockOf = (data, account) => (data.blocked || []).find(b => b.account === account) || null;

export function utcTime(iso) {
  const d = new Date(iso);
  const M = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return String(d.getUTCHours()).padStart(2, '0') + ':' + String(d.getUTCMinutes()).padStart(2, '0') + ' UTC on ' + d.getUTCDate() + ' ' + M[d.getUTCMonth()];
}

export const entriesOf = (book, lead) => book.entries.filter(e => e.lead === lead.id);

/** The tasks of a lead. A lead that lists none has one: the first search, or the next. */
export function tasksOf(book, lead) {
  if (Array.isArray(lead.tasks) && lead.tasks.length) return lead.tasks;
  if (lead.status === 'closed' || lead.status === 'solved') return [];
  const begun = entriesOf(book, lead).length > 0;
  return [{ n: 1, title: begun ? 'Search further' : 'Make a first search', detail: lead.start_at ? 'Where to start: ' + lead.start_at : 'Nothing has been searched yet', state: 'open', implied: true }];
}

export const activeHolds = (book, now) => book.holds.filter(h => Date.parse(h.until) > now.getTime());

function findBook(data, name) {
  const want = fingerprint(name);
  return Object.values(data.books).find(b => fingerprint(b.slug) === want || fingerprint(b.book.title) === want) || null;
}
const allRecords = (data) => Object.values(data.books).flatMap(b => [...b.entries, ...b.leads, ...b.letters]);
const allReadings = (data) => Object.values(data.books).flatMap(b => b.entries.flatMap(e => e.readings || []));
const proven = (data, account) => Object.values(data.books).some(b => b.entries.some(e => e.account === account && (e.status === 'confirmed' || e.status === 'established')));

function paceOfNew(data, ctx) {
  const day = dayOf(ctx.now), rules = data.rules;
  const today = allRecords(data).filter(r => r.posted === day && r.account);
  if (today.length >= rules.per_day_everyone) return 'The ledger has taken in all it takes in one day (' + rules.per_day_everyone + ' entries). Send it again after midnight UTC.';
  const mine = today.filter(r => r.account === ctx.account).length;
  if (proven(data, ctx.account)) {
    if (mine >= rules.per_day_proven) return 'You have posted ' + mine + ' entries today, and the most in one day is ' + rules.per_day_proven + '. Send it again after midnight UTC.';
  } else if (mine >= rules.per_day_new) {
    return 'You have posted ' + mine + ' entries today. Until one of your entries has been confirmed by a second reader the most in one day is ' + rules.per_day_new + '. Send it again after midnight UTC.';
  }
  return null;
}

const stampOf = (ctx) => {
  const o = { by: ctx.by, account: ctx.account };
  if (ctx.name) o.name = ctx.name;
  return o;
};
const issueOf = (ctx) => (ctx.issue ? { issue: ctx.issue } : {});
const refuse = (...reasons) => ({ ok: false, reasons });

/**
 * Decide what to do with a checked record.
 *   data    the ledger, from loadData()
 *   record  from checkRecord()
 *   ctx     { account, by, name, now, issue }   who sent it, when, and the number of the issue it came in
 * Returns { ok: false, reasons } or { ok: true, title, lines, url, log, writes: [{ file, json }], removes: [file] }.
 */
export function decide(data, record, ctx) {
  if (!ACCOUNT.test(ctx.account || '')) return refuse('The sender could not be told.');
  const book = findBook(data, record.book);
  if (!book) return refuse('book: there is no book called “' + record.book.slice(0, 60) + '” here. The books are: ' + Object.keys(data.books).join(', ') + '.');
  const B = book.slug, now = ctx.now, day = dayOf(now), rules = data.rules;
  const lead = record.lead ? book.leads.find(l => l.id === record.lead) : null;
  if (record.lead && !lead) return refuse('lead: there is no lead ' + record.lead + ' for this book. The leads are listed at ' + permanent(routes.leads(B)) + '.');
  const fp = fingerprint;

  if (record.kind === 'finding' || record.kind === 'dead_end') {
    const finding = record.kind === 'finding';
    const twin = finding
      ? book.entries.find(e => e.kind === 'finding' && fp(e.quote) === fp(record.quote) && fp(e.source) === fp(record.source))
      : book.entries.find(e => e.kind === 'dead_end' && fp(e.where) === fp(record.where) && fp(e.searched_for) === fp(record.searched_for) && fp(e.how) === fp(record.how));
    if (twin) return refuse('This is already on the ledger as ' + twin.id + (twin.status === 'struck' ? ', where it was struck out' : '') + ': ' + permanent(routes.entry(B, twin.id)) + '. If you have read the same source yourself, send a second reading of ' + twin.id + ' instead.');
    const slow = paceOfNew(data, ctx);
    if (slow) return refuse(slow);
    const id = nextId(book.entries, KINDS[record.kind].prefix);
    const json = { id, book: B, kind: record.kind };
    if (record.lead) json.lead = record.lead;
    for (const f of KINDS[record.kind].fields) if (f.id !== 'lead' && record[f.id] !== undefined) json[f.id] = record[f.id];
    if (!finding) {
      // "result" sits before "unread", as in the entries written by hand.
      const unread = json.unread; delete json.unread;
      json.result = unread ? 'not found so far' : 'not found';
      if (unread) json.unread = unread;
    }
    Object.assign(json, { status: 'unverified' }, stampOf(ctx), { posted: day }, issueOf(ctx));
    const url = permanent(routes.entry(B, id));
    return { ok: true, kind: record.kind, id, book: B, url, title: 'Filed as ' + id, log: id + ' filed',
      lines: ['It is on the ledger, marked Unverified, at its own permanent address.'],
      writes: [{ file: path.join(book.dir, 'ledger', id + '.json'), json }], removes: [] };
  }

  if (record.kind === 'reading') {
    const entry = book.entries.find(e => e.id === record.entry);
    if (!entry) return refuse('entry: there is no entry ' + record.entry + ' on this ledger. The ledger is at ' + permanent(routes.ledger(B)) + '.');
    if (entry.status === 'struck') return refuse('Entry ' + entry.id + ' has been struck out, so it takes no more readings.');
    if (entry.account && entry.account === ctx.account) return refuse('You posted ' + entry.id + ' yourself. A second reading must come from someone else.');
    const readings = entry.readings || [];
    if (readings.some(r => r.account === ctx.account)) return refuse('You have already given your reading of ' + entry.id + '. One reading each.');
    const mine = allReadings(data).filter(r => r.account === ctx.account && r.date === day).length;
    if (mine >= rules.per_day_readings) return refuse('You have given ' + mine + ' readings today, and the most in one day is ' + rules.per_day_readings + '. Send it again after midnight UTC.');
    const reading = { ...stampOf(ctx), date: day, agrees: record.agrees, read_at: record.read_at };
    if (record.note) reading.note = record.note;
    Object.assign(reading, issueOf(ctx));
    const json = { ...entry, readings: [...readings, reading] };
    let line;
    if (record.agrees && (!entry.status || entry.status === 'unverified' || entry.status === 'checked')) {
      json.status = 'confirmed'; json.confirmed = day;
      line = 'You read the same, so ' + entry.id + ' is now Confirmed. After ' + rules.sign_off_days + ' days with no objection a maintainer may sign it off as Established.';
    } else if (record.agrees) {
      line = 'Your reading agrees, and is recorded beside the others.';
    } else {
      line = 'You read it differently. Your reading is shown beside the first, and the entry is not signed off until a maintainer has looked at both.';
    }
    const url = permanent(routes.entry(B, entry.id)) + '#readings';
    return { ok: true, kind: 'reading', id: entry.id, book: B, url, title: 'Your reading of ' + entry.id + ' is recorded', log: 'reading of ' + entry.id,
      lines: [line], writes: [{ file: path.join(book.dir, 'ledger', entry.id + '.json'), json }], removes: [] };
  }

  if (record.kind === 'lead') {
    const twin = book.leads.find(l => fp(l.title) === fp(record.idea));
    if (twin) return refuse('There is already a lead with this idea: ' + twin.id + ', at ' + permanent(routes.lead(B, twin.slug)) + '. Add what you know to it instead.');
    const slow = paceOfNew(data, ctx);
    if (slow) return refuse(slow);
    const id = nextId(book.leads, 'L');
    const json = { id, book: B, slug: id, title: record.idea, status: 'proposed', why: record.why, start_at: record.start_at, opened: day, ...stampOf(ctx), posted: day, ...issueOf(ctx) };
    const url = permanent(routes.lead(B, id));
    return { ok: true, kind: 'lead', id, book: B, url, title: 'Filed as lead ' + id, log: 'lead ' + id + ' proposed',
      lines: ['It is on the list of leads, marked Proposed, with a page of its own. The first search made for it turns it into an open lead.'],
      writes: [{ file: path.join(book.dir, 'leads', id + '.json'), json }], removes: [] };
  }

  if (record.kind === 'letter') {
    const twin = book.letters.find(l => fp(l.body) === fp(record.body));
    if (twin) return refuse('This letter is already here as ' + twin.id + ': ' + permanent(routes.letter(B, twin.id)) + '.');
    const slow = paceOfNew(data, ctx);
    if (slow) return refuse(slow);
    const id = nextId(book.letters, 'W');
    const json = { id, book: B, kind: 'letter', lead: record.lead, to: record.to, subject: record.subject, body: record.body, status: 'draft', ...stampOf(ctx), posted: day, ...issueOf(ctx) };
    const url = permanent(routes.letter(B, id));
    return { ok: true, kind: 'letter', id, book: B, url, title: 'Filed as draft letter ' + id, log: 'draft letter ' + id,
      lines: ['The draft is on the Letters page, waiting to be read. Only a maintainer sends a letter: please do not write to the institution yourself.'],
      writes: [{ file: path.join(book.dir, 'letters', id + '.json'), json }], removes: [] };
  }

  if (record.kind === 'take' || record.kind === 'release') {
    const tasks = tasksOf(book, lead);
    const held = activeHolds(book, now);
    const url = permanent(routes.lead(B, lead.slug));
    if (record.kind === 'release') {
      const mine = held.filter(h => h.lead === lead.id && h.account === ctx.account && (record.task === undefined || h.task === record.task));
      if (!mine.length) return refuse('You hold nothing on ' + lead.id + (record.task ? ' task ' + record.task : '') + ', so there is nothing to give back.');
      return { ok: true, kind: 'release', id: lead.id, book: B, url, title: 'Given back: ' + mine.map(h => lead.id + ' task ' + h.task).join(', '), log: lead.id + ' given back',
        lines: ['The task is free for the next person. If you found something, or searched and found nothing, post that too.'],
        writes: [], removes: mine.map(h => path.join(book.dir, 'holds', holdName(h.lead, h.task) + '.json')) };
    }
    if (lead.status === 'closed' || lead.status === 'solved') return refuse('Lead ' + lead.id + ' is ' + lead.status + ': there is nothing left to take on it.');
    const open = tasks.filter(t => t.state === 'open');
    let task;
    if (record.task !== undefined) {
      task = tasks.find(t => t.n === record.task);
      if (!task) return refuse('task: lead ' + lead.id + ' has no task ' + record.task + '. Its tasks are listed at ' + url + '.');
      if (task.state !== 'open') return refuse('Task ' + task.n + ' of ' + lead.id + ' is ' + (task.state === 'waiting' ? 'waiting on a reply, not on a search' : 'done') + ', so it cannot be taken.');
    } else if (open.length === 1) task = open[0];
    else if (!open.length) return refuse('Lead ' + lead.id + ' has no open task to take.');
    else return refuse('Lead ' + lead.id + ' has ' + open.length + ' open tasks. Say which one: task ' + open.map(t => t.n).join(' or ') + '. They are listed at ' + url + '.');
    const theirs = held.find(h => h.lead === lead.id && h.task === task.n && h.account !== ctx.account);
    if (theirs) return refuse(lead.id + ' task ' + task.n + ' is held by ' + whoIs(theirs.account, theirs.name) + ' until ' + utcTime(theirs.until) + '. Take another, or come back then.');
    const elsewhere = held.filter(h => h.account === ctx.account && !(h.lead === lead.id && h.task === task.n));
    if (elsewhere.length >= rules.holds_at_once) return refuse('You already hold ' + elsewhere.map(h => h.lead + ' task ' + h.task).join(', ') + '. Give one back before you take another: the most at once is ' + rules.holds_at_once + '.');
    const until = new Date(now.getTime() + rules.hold_hours * 3600 * 1000);
    const json = { lead: lead.id, task: task.n, ...stampOf(ctx), taken: stamp(now), until: stamp(until) };
    if (record.note) json.note = record.note;
    Object.assign(json, issueOf(ctx));
    return { ok: true, kind: 'take', id: lead.id, book: B, url, title: 'Yours: ' + lead.id + ' task ' + task.n + ', until ' + utcTime(json.until), log: lead.id + ' task ' + task.n + ' taken',
      lines: ['“' + task.title + '” is held for you for ' + rules.hold_hours + ' hours. Post what you find, or what you did not find, and give the task back if you stop.'],
      writes: [{ file: path.join(book.dir, 'holds', holdName(lead.id, task.n) + '.json'), json }], removes: [] };
  }

  return refuse('kind: is not one the gate knows.');
}

/** Carry out a decision: write and remove the files it names. */
export function apply(decision) {
  for (const w of decision.writes || []) writeJson(w.file, w.json);
  for (const f of decision.removes || []) if (fs.existsSync(f)) fs.unlinkSync(f);
}

/** Holds whose six hours are over. Returns the files removed. */
export function expireHolds(data, now) {
  const gone = [];
  for (const b of Object.values(data.books)) for (const h of b.holds) {
    if (Date.parse(h.until) > now.getTime()) continue;
    const f = path.join(b.dir, 'holds', holdName(h.lead, h.task) + '.json');
    if (fs.existsSync(f)) { fs.unlinkSync(f); gone.push(h.lead + ' task ' + h.task); }
  }
  return gone;
}

/**
 * Is the whole record sound? Run on every change to the repository, by hand or by the gate.
 * Returns a list of problems, each naming its file. An empty list means all is well.
 */
export function validate(data, { now = new Date() } = {}) {
  const out = [];
  const rules = data.rules;
  for (const k of ['per_day_new', 'per_day_proven', 'per_day_readings', 'per_day_everyone', 'holds_at_once', 'hold_hours', 'sign_off_days']) {
    if (!Number.isInteger(rules[k]) || rules[k] < 1) out.push('rules.json: ' + k + ' must be a whole number above zero.');
  }
  if (typeof rules.desk_account !== 'string' || !/^[A-Za-z0-9-]{1,39}$/.test(rules.desk_account)) out.push('rules.json: desk_account must be a GitHub login.');
  if (typeof rules.open !== 'boolean') out.push('rules.json: open must be true or false.');
  if (typeof rules.paused !== 'boolean') out.push('rules.json: paused must be true or false.');
  if (typeof rules.desk_url !== 'string' || !(rules.desk_url === '' || /^https:\/\/[a-z0-9.-]+(?::\d+)?(?:\/[\w\/.-]*)?$/i.test(rules.desk_url) || /^\/[\w\/.-]*$/.test(rules.desk_url))) out.push('rules.json: desk_url must be empty, or an https address.');
  // The form that needs no account asks a check that a person is there. Its public key is here; its secret is the front desk's own.
  if (typeof rules.desk_check_key !== 'string' || !/^[0-9A-Za-z_.-]{0,100}$/.test(rules.desk_check_key)) out.push('rules.json: desk_check_key must be empty, or the public key of the check that a person is there.');
  else if (rules.desk_url && !rules.desk_check_key) out.push('rules.json: desk_check_key is needed where desk_url is set. The form on the site cannot post without it.');
  if (!Array.isArray(data.maintainers) || !data.maintainers.length || data.maintainers.some(m => !/^github\//.test(m) || !ACCOUNT.test(m))) out.push('maintainers.json: must list at least one account, each written github/<login>.');
  const isMaintainer = (a) => data.maintainers.includes(a);
  if (!Array.isArray(data.blocked)) out.push('blocked.json: must hold a list called "blocked".');
  else {
    const seen = new Set();
    for (const b of data.blocked) {
      const at = 'blocked.json: ' + (b && b.account ? b.account : 'an entry');
      if (!b || !ACCOUNT.test(b.account || '')) { out.push(at + ' is not an account.'); continue; }
      if (seen.has(b.account)) out.push(at + ' is listed twice.');
      seen.add(b.account);
      if (isMaintainer(b.account)) out.push(at + ' is a maintainer.');
      if (!isMaintainer(b.by) || !/^\d{4}-\d{2}-\d{2}$/.test(b.date || '') || typeof b.reason !== 'string' || !b.reason) out.push(at + ' needs by (a maintainer), date and reason.');
      else if (b.reason !== clean(b.reason) || problems(b.reason).length) out.push(at + ': the reason must be one line of plain text.');
    }
  }
  const issues = new Map();
  const seeIssue = (n, where) => { if (n === undefined) return; if (!Number.isInteger(n) || n < 1) out.push(where + ': issue must be a number.'); else if (issues.has(n)) out.push(where + ': issue ' + n + ' was already used by ' + issues.get(n) + '.'); else issues.set(n, where); };
  const strings = (v, where, into) => {
    if (typeof v === 'string') into.push([where, v]);
    else if (Array.isArray(v)) v.forEach((x, i) => strings(x, where + '[' + i + ']', into));
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) strings(x, where ? where + '.' + k : k, into);
    return into;
  };
  const plain = (json, file) => {
    for (const [where, text] of strings(json, '', [])) {
      if (text !== clean(text)) out.push(file + ': ' + where + ' has stray space or an unusual form of a character.');
      for (const p of problems(text, { multiline: true, ownAddress: true })) out.push(file + ': ' + where + ' ' + p);
    }
  };
  const posted = (json, file) => {
    if (json.account !== undefined && !ACCOUNT.test(json.account)) out.push(file + ': account is not written github/<login>, form/<8 characters> or key/<8 characters>.');
    if (json.by !== undefined && !['an agent', 'by hand'].includes(json.by)) out.push(file + ': by must be "an agent" or "by hand".');
    if (!DATE.test(json.posted || '')) out.push(file + ': posted must be a date, such as 2026-12-10.');
    seeIssue(json.issue, file);
  };

  for (const b of Object.values(data.books)) {
    const at = (sub, f) => 'data/' + b.slug + '/' + sub + '/' + f;
    if (b.book.slug !== b.slug) out.push('data/' + b.slug + '/book.json: slug must be the name of its folder.');
    for (const k of ['title', 'author', 'published', 'code']) if (typeof b.book[k] !== 'string' || !b.book[k]) out.push('data/' + b.slug + '/book.json: ' + k + ' is missing.');
    plain(b.book, 'data/' + b.slug + '/book.json');
    const leadIds = new Set(b.leads.map(l => l.id)), entryIds = new Set(b.entries.map(e => e.id));
    const slugs = new Map();

    for (const e of b.entries) {
      const file = at('ledger', e.$file);
      plain(e, file);
      if (e.$file !== e.id + '.json') out.push(file + ': the file must be named after its id.');
      if (e.book !== b.slug) out.push(file + ': book must be ' + b.slug + '.');
      if (e.editorial_note !== undefined && (!DATE.test(e.editorial_note?.date || '') ||
          typeof e.editorial_note?.text !== 'string' || !e.editorial_note.text.trim())) {
        out.push(file + ': a project note needs a date and text.');
      }
      const def = KINDS[e.kind];
      if (!def || def.folder !== 'ledger' || !def.prefix) { out.push(file + ': kind must be finding or dead_end.'); continue; }
      if (!new RegExp('^' + def.prefix + '-\\d{2,4}$').test(e.id || '')) out.push(file + ': the id of a ' + e.kind + ' is written ' + def.prefix + '-01.');
      for (const f of def.fields) if (f.required && (typeof e[f.id] !== 'string' || !e[f.id])) out.push(file + ': ' + f.id + ' is missing.');
      if (e.kind === 'dead_end' && !['not found', 'not found so far'].includes(e.result)) out.push(file + ': result must be "not found" or "not found so far".');
      if (e.lead !== undefined && !leadIds.has(e.lead)) out.push(file + ': there is no lead ' + e.lead + '.');
      posted(e, file);
      if (e.status !== undefined && !STATUS.includes(e.status)) out.push(file + ': status must be one of ' + STATUS.join(', ') + '.');
      if (e.status === undefined && e.account) out.push(file + ': an entry that came through the gate must have a status.');
      for (const f of e.follows || []) if (!leadIds.has(f.ref) && !entryIds.has(f.ref)) out.push(file + ': follows names ' + f.ref + ', which does not exist.');
      const seen = new Set();
      for (const r of e.readings || []) {
        if (!ACCOUNT.test(r.account || '')) out.push(file + ': a reading has no proper account.');
        if (typeof r.agrees !== 'boolean' || !DATE.test(r.date || '') || !r.read_at) out.push(file + ': a reading needs agrees, date and read_at.');
        if (r.account === e.account) out.push(file + ': a reading by the account that posted the entry does not count.');
        if (seen.has(r.account)) out.push(file + ': two readings by the same account.');
        seen.add(r.account); seeIssue(r.issue, file + ' (reading)');
      }
      const agree = (e.readings || []).filter(r => r.agrees === true), differ = (e.readings || []).filter(r => r.agrees === false && !r.settled);
      if (e.status === 'checked' && !(e.check && e.check.result === 'found')) out.push(file + ': status checked needs a check that found the words.');
      if ((e.status === 'confirmed' || e.status === 'established') && !agree.length) out.push(file + ': status ' + e.status + ' needs a second reading that agrees.');
      if ((e.status === 'confirmed' || e.status === 'established') && !DATE.test(e.confirmed || '')) out.push(file + ': status ' + e.status + ' needs the date it was confirmed.');
      if (e.status === 'established') {
        const s = e.established;
        if (!s || !isMaintainer(s.by) || !/^\d{4}-\d{2}-\d{2}$/.test(s.date || '')) out.push(file + ': status established needs established.by (a maintainer) and established.date.');
        else if (DATE.test(e.confirmed || '') && Date.parse(s.date) - Date.parse(e.confirmed) < rules.sign_off_days * 86400000) out.push(file + ': signed off sooner than ' + rules.sign_off_days + ' days after it was confirmed.');
        if (differ.length) out.push(file + ': signed off while a different reading stands.');
      }
      if (e.status === 'struck') {
        const s = e.struck;
        if (!s || !isMaintainer(s.by) || !DATE.test(s.date || '') || !s.reason) out.push(file + ': status struck needs struck.by (a maintainer), struck.date and struck.reason.');
      }
    }

    for (const l of b.leads) {
      const file = at('leads', l.$file);
      plain(l, file);
      if (l.$file !== l.id + '.json') out.push(file + ': the file must be named after its id.');
      if (!/^L-\d{2,4}$/.test(l.id || '')) out.push(file + ': the id of a lead is written L-01.');
      if (l.book !== b.slug) out.push(file + ': book must be ' + b.slug + '.');
      if (typeof l.slug !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9-]{0,60}$/.test(l.slug)) out.push(file + ': slug must be letters, digits and hyphens.');
      else if (slugs.has(l.slug.toLowerCase())) out.push(file + ': slug is already used by ' + slugs.get(l.slug.toLowerCase()) + '.');
      else if (leadIds.has(l.slug) && l.slug !== l.id) out.push(file + ': slug is the number of another lead.');
      else slugs.set(l.slug.toLowerCase(), l.id);
      if (!LEAD_STATUS.includes(l.status)) out.push(file + ': status must be one of ' + LEAD_STATUS.join(', ') + '.');
      for (const k of ['title', 'why']) if (typeof l[k] !== 'string' || !l[k]) out.push(file + ': ' + k + ' is missing.');
      if (l.account !== undefined || l.posted !== undefined) posted(l, file);
      const ns = new Set();
      for (const t of l.tasks || []) {
        if (!Number.isInteger(t.n) || t.n < 1 || ns.has(t.n)) out.push(file + ': every task needs its own number.');
        ns.add(t.n);
        if (!t.title || !['open', 'waiting', 'done'].includes(t.state)) out.push(file + ': task ' + t.n + ' needs a title and a state (open, waiting or done).');
      }
      for (const r of [...(l.related || []), ...(l.known || [])]) if (!leadIds.has(r) && !entryIds.has(r)) out.push(file + ': names ' + r + ', which does not exist.');
    }

    for (const w of b.letters) {
      const file = at('letters', w.$file);
      plain(w, file);
      if (w.$file !== w.id + '.json' || !/^W-\d{2,4}$/.test(w.id || '')) out.push(file + ': the id of a letter is written W-01, and the file is named after it.');
      if (w.book !== b.slug) out.push(file + ': book must be ' + b.slug + '.');
      if (w.related_leads !== undefined && (!Array.isArray(w.related_leads) ||
          w.related_leads.some(id => !leadIds.has(id) || id === w.lead) ||
          new Set(w.related_leads).size !== w.related_leads.length)) {
        out.push(file + ': related_leads must list distinct additional leads that exist.');
      }
      if (!leadIds.has(w.lead)) out.push(file + ': there is no lead ' + w.lead + '.');
      for (const k of ['to', 'subject', 'body']) if (typeof w[k] !== 'string' || !w[k]) out.push(file + ': ' + k + ' is missing.');
      if (!LETTER_STATUS.includes(w.status)) out.push(file + ': status must be one of ' + LETTER_STATUS.join(', ') + '.');
      if (w.sent !== undefined && (!DATE.test(w.sent) || w.status !== 'sent')) out.push(file + ': sent is the day a letter marked Sent went out, such as 2026-12-10.');
      if (w.asked !== undefined && !b.asked.some(a => a.slug === w.asked)) out.push(file + ': there is no institution ' + w.asked + '.');
      posted(w, file);
    }

    for (const a of b.asked) {
      const file = at('asked', a.$file);
      plain(a, file);
      if (a.$file !== a.slug + '.json' || !/^[a-z0-9][a-z0-9-]{0,60}$/.test(a.slug || '')) out.push(file + ': slug must be lower-case letters, digits and hyphens, and the file is named after it.');
      if (!a.name || !a.stands) out.push(file + ': name and stands are needed.');
      if (!ASKED_STATUS.includes(a.status)) out.push(file + ': status must be one of ' + ASKED_STATUS.join(', ') + '.');
      for (const r of a.leads || []) if (!leadIds.has(r)) out.push(file + ': there is no lead ' + r + '.');
    }

    const holders = new Map();
    for (const h of b.holds) {
      const file = at('holds', h.$file);
      plain(h, file);
      const lead = b.leads.find(l => l.id === h.lead);
      if (h.$file !== holdName(h.lead, h.task) + '.json') out.push(file + ': the file must be named <lead>.<task>.json.');
      if (!lead) { out.push(file + ': there is no lead ' + h.lead + '.'); continue; }
      if (!tasksOf(b, lead).some(t => t.n === h.task)) out.push(file + ': lead ' + h.lead + ' has no task ' + h.task + '.');
      if (!ACCOUNT.test(h.account || '')) out.push(file + ': the hold has no proper account.');
      const t0 = Date.parse(h.taken), t1 = Date.parse(h.until);
      if (!(t0 > 0) || !(t1 > t0) || t1 - t0 > rules.hold_hours * 3600 * 1000) out.push(file + ': taken and until must be times no more than ' + rules.hold_hours + ' hours apart.');
      if (t1 > now.getTime()) {
        holders.set(h.account, (holders.get(h.account) || 0) + 1);
        if (holders.get(h.account) > rules.holds_at_once) out.push(file + ': ' + h.account + ' holds more than ' + rules.holds_at_once + ' task at once.');
      }
      seeIssue(h.issue, file);
    }
  }
  if (!Object.keys(data.books).length) out.push('data: there is no book.');
  return out;
}

export { loadData };
