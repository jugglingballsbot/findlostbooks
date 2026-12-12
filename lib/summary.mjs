// The daily summary: what came to the gate on one day, written as one comment on a standing issue.
//
// GitHub mails a new comment to whoever is subscribed to the issue. So the summary reaches the maintainers,
// and the project's mailbox once that is where the project's account is notified, with no mail service of
// our own and nothing new to keep secret. A day on which nothing came is not written up.
//
// The numbers come from three places: the issues opened that day (what came, and what the gate answered),
// the data files (what was filed, and who posted for the first time), and the front desk's own counters
// (keys given, and what it turned away at the door before any issue was made).
//
// Node only.

import { loadData } from './store.mjs';
import { readSubmission } from './check.mjs';
import { BOT } from './answer.mjs';
import { SITE, routes, permanent } from './routes.mjs';

export const SUMMARY_TITLE = 'Daily summary';
export const SUMMARY_LABEL = { name: 'summary', color: '55514A', description: 'One comment a day: what came to the gate' };
/** How far back a summary that was missed is still written. */
export const DAYS_BACK = 7;

const DAY = 86400000;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const A_DAY = /^\d{4}-\d{2}-\d{2}$/;
const THROUGH = /<!-- findlostbooks-summary-through (\d{4}-\d{2}-\d{2}) -->/;
/** The line that marks the summary of one day, so that none is written twice. */
export const markOf = (day) => '<!-- findlostbooks-summary ' + day + ' -->';
const dayOf = (time) => new Date(time).toISOString().slice(0, 10);
const plus = (day, n) => dayOf(Date.parse(day + 'T00:00:00Z') + n * DAY);
const inWords = (day) => { const [y, m, d] = day.split('-'); return Number(d) + ' ' + MONTHS[m - 1] + ' ' + y; };
const some = (n, one, many) => n + ' ' + (n === 1 ? one : many);

const bodyOf = (through) => [
  'One comment a day says what came to the gate the day before: how many entries, how many were filed or refused, who posted for the first time, and what waits for a maintainer. A day on which nothing came is left out.',
  'It is written by the Gate workflow. Subscribe to this issue to have it by email.',
  '<!-- findlostbooks-summary-through ' + through + ' -->'
].join('\n\n') + '\n';

/** What the issues opened on one day say: how many contributions came, by which door, and what the gate answered. */
export function dayInIssues(issues, day, deskAccount) {
  const n = { came: 0, key: 0, form: 0, github: 0, filed: 0, refused: 0, waiting: 0 };
  for (const i of issues || []) {
    if (String(i.created_at || '').slice(0, 10) !== day) continue;
    if (!i.user || !i.user.login || i.user.type === 'Bot') continue;
    const sub = readSubmission(i.body);
    if (sub.door === null) continue;
    n.came++;
    const fromDesk = sub.raw && i.user.login.toLowerCase() === String(deskAccount || '').toLowerCase() && (sub.raw.via === 'key' || sub.raw.via === 'form');
    n[fromDesk ? sub.raw.via : 'github']++;
    const labels = (i.labels || []).map(l => (typeof l === 'string' ? l : l && l.name));
    if (labels.includes('filed')) n.filed++; else if (labels.includes('refused')) n.refused++; else n.waiting++;
  }
  return n;
}

/** What the data files say of one day: what was filed, and who posted for the first time. */
export function dayInData(data, day) {
  const n = { findings: 0, dead_ends: 0, readings: 0, leads: 0, letters: 0, senders: [] };
  const first = new Map();
  const see = (account, name, date) => {
    if (!account) return;
    const d = String(date || '').slice(0, 10);
    const a = first.get(account);
    if (!a || d < a.day) first.set(account, { account, day: d, name: name || (a ? a.name : '') });
    else if (name && !a.name) a.name = name;
  };
  for (const b of Object.values(data.books)) {
    for (const e of b.entries) {
      see(e.account, e.name, e.posted);
      if (e.account && e.posted === day) n[e.kind === 'finding' ? 'findings' : 'dead_ends']++;
      for (const r of e.readings || []) { see(r.account, r.name, r.date); if (r.date === day) n.readings++; }
    }
    for (const l of b.leads) { see(l.account, l.name, l.posted); if (l.account && l.posted === day) n.leads++; }
    for (const w of b.letters) { see(w.account, w.name, w.posted); if (w.account && w.posted === day) n.letters++; }
    for (const h of b.holds) see(h.account, h.name, h.taken);
  }
  n.senders = [...first.values()].filter(a => a.day === day).sort((x, y) => (x.account < y.account ? -1 : 1));
  return n;
}

/** What waits for a maintainer today, as short phrases. */
export function forMaintainer(data, today) {
  const ready = [], differ = [], drafts = [];
  for (const b of Object.values(data.books)) {
    for (const e of b.entries) {
      const standing = (e.readings || []).some(r => r.agrees === false && !r.settled);
      if (standing && e.status !== 'struck') differ.push(e.id);
      if (e.status === 'confirmed' && !standing && A_DAY.test(e.confirmed || '') && plus(e.confirmed, data.rules.sign_off_days) <= today) ready.push(e.id);
    }
    for (const w of b.letters) if (w.status === 'draft') drafts.push(w.id);
  }
  const out = [];
  if (ready.length) out.push(some(ready.length, 'entry can be signed off', 'entries can be signed off') + ' (' + ready.join(', ') + ')');
  if (differ.length) out.push(some(differ.length, 'entry has', 'entries have') + ' a reading that differs (' + differ.join(', ') + ')');
  if (drafts.length) out.push(some(drafts.length, 'draft letter waits', 'draft letters wait') + ' to be read (' + drafts.join(', ') + ')');
  return out;
}

const deskCount = (desk) => (desk ? [desk.keys, desk.readers, desk.handed && desk.handed.key, desk.handed && desk.handed.form, desk.turned_away && desk.turned_away.malformed, desk.turned_away && desk.turned_away.over_a_limit, desk.turned_away && desk.turned_away.failed_the_check].reduce((a, b) => a + (Number(b) || 0), 0) : 0);

/** Did anything at all happen that day? */
export const quiet = (n, d, desk) => n.came === 0 && d.senders.length === 0 && d.findings + d.dead_ends + d.readings + d.leads + d.letters === 0 && deskCount(desk) === 0;

/**
 * The comment for one day.
 *   n      from dayInIssues()      d      from dayInData()
 *   desk   what the front desk's /day gives, null where there is no front desk, or { failed: true } if it could not be asked
 *   more   { state, waiting }      the switches as they stand, and what waits for a maintainer
 */
export function summaryText(day, n, d, desk, more = {}) {
  const lines = [markOf(day), '**' + inWords(day) + '**', ''];
  const doors = [n.key && some(n.key, 'from an agent with a key', 'from agents with a key'), n.form && n.form + ' from the form on the site', n.github && n.github + ' through GitHub'].filter(Boolean);
  lines.push('- Came to the gate: ' + n.came + (doors.length ? ' (' + doors.join(', ') + ')' : ''));
  if (n.came) lines.push('- Filed: ' + n.filed + ' · refused: ' + n.refused + (n.waiting ? ' · not answered yet: ' + n.waiting : ''));
  const filed = [d.findings && some(d.findings, 'finding', 'findings'), d.dead_ends && some(d.dead_ends, 'dead end', 'dead ends'), d.readings && some(d.readings, 'second reading', 'second readings'), d.leads && some(d.leads, 'lead', 'leads'), d.letters && some(d.letters, 'draft letter', 'draft letters')].filter(Boolean);
  if (filed.length) lines.push('- On the record with that date: ' + filed.join(', '));
  // A name is whatever its sender chose. It is quoted, cut short, and can neither ping anyone, nor end the comment, nor become a link.
  const plain = (s) => String(s).replace(/[<>&@`*_\[\]()|\\]|:\/\/|www\./gi, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
  if (d.senders.length) {
    lines.push('- Posted for the first time: ' + d.senders.length);
    for (const a of d.senders.slice(0, 30)) lines.push('  - `' + a.account + '`' + (a.name && !a.account.startsWith('github/') ? ', as “' + plain(a.name) + '”' : '') + ' · ' + permanent(routes.account(a.account)));
    if (d.senders.length > 30) lines.push('  - and ' + (d.senders.length - 30) + ' more');
  } else lines.push('- Posted for the first time: nobody');
  if (desk && desk.failed) lines.push('- The front desk could not be asked for its numbers.');
  else if (desk) {
    const t = desk.turned_away || {};
    lines.push('- At the front desk: ' + some(Number(desk.keys) || 0, 'key given to an agent', 'keys given to agents') + ', ' + some(Number(desk.readers) || 0, 'new reader', 'new readers') +
      '; turned away at the door: ' + (Number(t.malformed) || 0) + ' malformed, ' + (Number(t.over_a_limit) || 0) + ' over a limit, ' + (Number(t.failed_the_check) || 0) + ' that failed the check that a person is there');
  }
  if (more.state) lines.push('', more.state);
  if (more.waiting && more.waiting.length) lines.push('', 'Waiting for a maintainer today: ' + more.waiting.join(' · ') + '.');
  return lines.join('\n') + '\n';
}

/**
 * Write the summaries that are due: one for each day since the last one written, up to yesterday.
 *   dir       the data folder
 *   gh        a client from github.mjs, speaking as the workflow
 *   only      one day, such as "2026-12-11", instead of the days that are due (it is written even if it is today)
 *   deskDay   async (day) => what the front desk's /day gives; left out where there is no front desk
 * Returns { issue, written: [days], quiet: [days], already: [days] }.
 */
export async function summarise({ dir, gh, now = new Date(), only = null, deskDay = null, log = () => {} }) {
  if (only && !A_DAY.test(only)) throw new Error('A day is written 2026-12-11.');
  const data = loadData(dir);
  const today = dayOf(now.getTime()), yesterday = plus(today, -1);

  // The standing issue: made by the workflow itself, once, and kept closed so that it is in nobody's way.
  let issue = (await gh.issuesLabelled(SUMMARY_LABEL.name)).find(i => i.title === SUMMARY_TITLE && i.user && i.user.login === BOT);
  if (!issue) {
    issue = await gh.createIssue(SUMMARY_TITLE, bodyOf(plus(yesterday, -1)));
    await gh.label(issue.number, [SUMMARY_LABEL.name]);
    try { await gh.close(issue.number, 'completed'); } catch (e) { log('The summary issue was left open: ' + e.message); }
    log('Made the issue the summaries are written on: #' + issue.number);
  }

  const through = (THROUGH.exec(issue.body || '') || [])[1] || plus(yesterday, -1);
  let days = [];
  if (only) days = [only];
  else for (let d = plus(through, 1) < plus(yesterday, 1 - DAYS_BACK) ? plus(yesterday, 1 - DAYS_BACK) : plus(through, 1); d <= yesterday; d = plus(d, 1)) days.push(d);
  const out = { issue: issue.number, written: [], quiet: [], already: [] };
  if (!days.length) return out;

  const issues = await gh.issuesSince(days[0] + 'T00:00:00Z');
  const said = await gh.commentsSince(issue.number, days[0] + 'T00:00:00Z');
  const rules = data.rules;
  const state = 'The search is ' + (rules.open ? 'open' : 'not open yet') + (rules.open ? (rules.paused ? ', and posting is paused' : ', and posting is on') : '') + '. ' + SITE + '/';
  const waiting = forMaintainer(data, today);

  for (const day of days) {
    if ((said || []).some(c => String(c.body || '').includes(markOf(day)))) { out.already.push(day); continue; }
    const n = dayInIssues(issues, day, rules.desk_account), d = dayInData(data, day);
    let desk = null;
    if (deskDay) { try { desk = await deskDay(day); } catch (e) { desk = { failed: true }; log('The front desk could not be asked about ' + day + ': ' + e.message); } }
    if (quiet(n, d, desk && !desk.failed ? desk : null)) { out.quiet.push(day); continue; }
    // Only the newest summary says what waits today: an older one would say it of the wrong day.
    await gh.comment(issue.number, summaryText(day, n, d, desk, day === days[days.length - 1] ? { state, waiting } : {}));
    out.written.push(day);
  }
  if (!only && through !== yesterday) await gh.editIssue(issue.number, { body: bodyOf(yesterday) });
  return out;
}
