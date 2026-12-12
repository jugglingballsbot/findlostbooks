// One round of the gate.
//
// A round reads every open issue of the repository, oldest first. An issue that is a contribution is
// checked (check.mjs), judged against the ledger (gate.mjs) and, if it passes, filed as a data file.
// Findings that give a web page as their source are then read by the site itself (reader.mjs).
// Only when the new state of the record is sound, and published, is each issue answered and closed.
//
// So a round that is cut short loses nothing: what was not published is done again from the start by
// the next round, and what was published but not answered is only answered.
//
// Node only.

import path from 'node:path';
import { loadData, writeJson } from './store.mjs';
import { readSubmission, checkRecord } from './check.mjs';
import { decide, apply, expireHolds, validate, utcTime, blockOf } from './gate.mjs';
import { readSource, withCheck } from './reader.mjs';
import { routes, permanent, SITE } from './routes.mjs';
import { addresses } from './text.mjs';
import { BOT, readAnswer, answerText } from './answer.mjs';

export { BOT, readAnswer, answerText };

export const LABELS = [
  { name: 'filed', color: '1B1A17', description: 'Taken in by the gate and filed' },
  { name: 'refused', color: 'B3261E', description: 'Turned away by the gate, with the reasons' }
];
/** How many sources the reader opens in one round. The rest wait for the next. */
export const READS_PER_ROUND = 20;
export const STOPPED = 'A maintainer has stopped this account from posting.';
export const CLOSED = 'The search is not open yet, so the gate is not taking entries. The site will say when it opens: ' + SITE + '/';
export const PAUSED = 'Posting is paused for the moment, so the gate is not taking entries. Nothing was saved: send it again later. ' + SITE + '/state.json says when posting is on again.';

// ---------------------------------------------------------------- what the answer says

function checkLine(check, source) {
  if (!check) return addresses(source).length
    ? 'The site will open its source and look for the words you quoted within the hour.'
    : 'Its source is not a page the site can open by itself, so the entry waits for a second reader.';
  if (check.result === 'found') return 'The site opened the source and found the words you quoted, so the entry is now Checked.';
  if (check.result === 'not_found') return 'The site opened the source and did not find the words you quoted in it. The entry stays Unverified until a reader has looked.';
  return 'The site could not read the source by itself: ' + check.why + '. The entry stays Unverified until a reader has looked.';
}

/** What was filed from an issue in an earlier round, if anything. */
function filedFrom(data, n) {
  for (const b of Object.values(data.books)) {
    const B = b.slug;
    for (const e of b.entries) {
      if (e.issue === n) return { ok: true, kind: e.kind, id: e.id, url: permanent(routes.entry(B, e.id)), title: 'Filed as ' + e.id, lines: ['It is on the ledger, at its own permanent address.'] };
      if ((e.readings || []).some(r => r.issue === n)) return { ok: true, kind: 'reading', id: e.id, url: permanent(routes.entry(B, e.id)) + '#readings', title: 'Your reading of ' + e.id + ' is recorded', lines: ['It is shown on the page of the entry.'] };
    }
    for (const l of b.leads) if (l.issue === n) return { ok: true, kind: 'lead', id: l.id, url: permanent(routes.lead(B, l.slug)), title: 'Filed as lead ' + l.id, lines: ['It is on the list of leads, with a page of its own.'] };
    for (const w of b.letters) if (w.issue === n) return { ok: true, kind: 'letter', id: w.id, url: permanent(routes.letter(B, w.id)), title: 'Filed as draft letter ' + w.id, lines: ['The draft is on the Letters page, waiting to be read. Only a maintainer sends a letter.'] };
    for (const h of b.holds) if (h.issue === n) {
      const lead = b.leads.find(l => l.id === h.lead);
      return { ok: true, kind: 'take', id: h.lead, url: permanent(routes.lead(B, lead ? lead.slug : h.lead)), title: 'Yours: ' + h.lead + ' task ' + h.task + ', until ' + utcTime(h.until), lines: ['The task is held for you until then.'] };
    }
  }
  return null;
}

const sameLogin = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

// ---------------------------------------------------------------- one contribution

/**
 * Take one contribution through both halves of the gate, and file it if it passes.
 *   text     the text as it came in (an issue's body, or a file)
 *   sender   { login } for a GitHub account
 *   ctx      { now, issue }
 * Returns { door: null } (not a contribution), or { door, result, filed } where result is what answerText() takes.
 */
export function takeIn(dir, text, sender, { now = new Date(), issue } = {}) {
  const data = loadData(dir);
  const sub = readSubmission(text);
  if (sub.door === null) return { door: null };
  if (sub.error) return { door: sub.door, result: { ok: false, reasons: [sub.error] } };
  // An entry sent with the form on the site, or by an agent with a key, arrives through the front desk's own account,
  // which alone may say who it is from.
  const fromDesk = sameLogin(sender.login, data.rules.desk_account) && sub.door === 'json' && (sub.raw.via === 'form' || sub.raw.via === 'key');
  const checked = checkRecord(sub.raw, { door: fromDesk && sub.raw.via === 'form' ? 'desk' : sub.door, desk: fromDesk });
  if (!checked.ok) return { door: sub.door, result: { ok: false, reasons: checked.reasons } };
  const account = fromDesk ? (checked.record.via === 'key' ? 'key/' : 'form/') + checked.record.sender : 'github/' + sender.login;
  const stopped = blockOf(data, account);
  if (stopped) return { door: sub.door, result: { ok: false, reasons: [STOPPED + ' The reason given: ' + stopped.reason] } };
  // Before the search opens, only its maintainers can post: that is how the gate is tried out.
  const maintainer = data.maintainers.some(m => sameLogin(m, account));
  if (!data.rules.open && !maintainer) return { door: sub.door, result: { ok: false, reasons: [CLOSED] } };
  // A maintainer can stop all posting with one switch ("paused" in rules.json), and still post to try the gate.
  if (data.rules.paused && !maintainer) return { door: sub.door, result: { ok: false, reasons: [PAUSED] } };
  const d = decide(data, checked.record, { account, by: checked.record.by, name: checked.record.name, now, issue });
  if (!d.ok) return { door: sub.door, result: { ok: false, reasons: d.reasons } };
  apply(d);
  return { door: sub.door, filed: d, result: { ok: true, kind: d.kind, id: d.id, url: d.url, title: d.title, lines: d.lines.slice() } };
}

/** Let the reader look at findings nobody has checked yet. Returns { '<book>/<id>': check }. */
export async function readNew(dir, { now = new Date(), read = readSource, most = READS_PER_ROUND, only = null } = {}) {
  const data = loadData(dir);
  const done = {};
  let n = 0;
  for (const b of Object.values(data.books)) for (const e of b.entries) {
    if (e.kind !== 'finding' || e.status !== 'unverified' || !e.account || e.check) continue;
    if (only && !only.includes(b.slug + '/' + e.id)) continue;
    if (!addresses(e.source).length) continue;
    if (n++ >= most) return done;
    let check;
    try { check = await read(e, { now }); } catch { check = null; }
    if (!check) continue;
    writeJson(path.join(b.dir, 'ledger', e.id + '.json'), withCheck(e, check));
    done[b.slug + '/' + e.id] = check;
  }
  return done;
}

// ---------------------------------------------------------------- the round

/**
 *   dir      the data folder
 *   gh       a client from github.mjs
 *   publish  async ({ message, summary }) => {}   builds the site and puts data and site where readers see them; throws if it cannot
 *   read     the reader (tests hand in their own)
 * Returns a summary: { filed, refused, ignored, expired, read, answered, unanswered }.
 */
export async function sweep({ dir, gh, now = new Date(), read = readSource, publish = async () => {}, log = () => {} }) {
  const summary = { filed: [], refused: [], ignored: [], expired: [], read: [], answered: [], unanswered: [] };
  summary.expired = expireHolds(loadData(dir), now);

  const answers = [];
  const fresh = new Map();   // '<book>/<id>' -> the answer that will speak of it, and the source it gave
  for (const issue of await gh.openIssues()) {
    const n = issue.number;
    const login = issue.user && issue.user.login;
    if (!login || issue.user.type === 'Bot') { summary.ignored.push(n); continue; }
    if (readSubmission(issue.body).door === null) { summary.ignored.push(n); continue; }

    // Answered already (the last round was cut short before it closed the issue, or someone opened it again): close it, and say nothing twice.
    const said = (await gh.comments(n) || []).map(c => (c.user && c.user.login === BOT ? readAnswer(c.body) : null)).filter(Boolean).pop();
    if (said) { answers.push({ n, result: said, silent: true }); continue; }
    // Filed already (the last round was cut short before it answered): answer, and file nothing twice.
    const before = filedFrom(loadData(dir), n);
    if (before) { answers.push({ n, result: before }); continue; }

    const took = takeIn(dir, issue.body, { login }, { now, issue: n });
    if (took.filed) {
      summary.filed.push(took.filed.log);
      if (took.filed.kind === 'finding') fresh.set(took.filed.book + '/' + took.filed.id, { result: took.result, source: took.filed.writes[0].json.source });
    } else summary.refused.push(n);
    answers.push({ n, result: took.result });
  }

  const checks = await readNew(dir, { now, read });
  for (const [key, check] of Object.entries(checks)) summary.read.push(key.split('/')[1] + ' ' + check.result.replace('_', ' '));
  for (const [key, f] of fresh) f.result.lines.push(checkLine(checks[key], f.source));

  const problems = validate(loadData(dir), { now });
  if (problems.length) {
    const e = new Error('The record would not be sound, so nothing was published and nobody was answered:\n' + problems.join('\n'));
    e.problems = problems;
    throw e;
  }

  const parts = [...summary.filed, ...summary.read, ...(summary.expired.length ? [summary.expired.length + (summary.expired.length === 1 ? ' hold' : ' holds') + ' run out'] : [])];
  await publish({ message: ('Gate: ' + (parts.join('; ') || 'site rebuilt')).slice(0, 200), summary });

  for (const a of answers) {
    try {
      if (!a.silent) await gh.comment(a.n, answerText(a.result));
      try { await gh.label(a.n, [a.result.ok ? 'filed' : 'refused']); } catch (e) { log('issue ' + a.n + ': the label was not set (' + e.message + ')'); }
      await gh.close(a.n, a.result.ok ? 'completed' : 'not_planned');
      summary.answered.push(a.n);
    } catch (e) {
      log('issue ' + a.n + ' was not answered: ' + e.message);
      summary.unanswered.push(a.n);
    }
  }
  return summary;
}
