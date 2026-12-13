// One contribution, judged against the record: the half of the gate that needs no files and no network.
//
// The gate's round (sweep.mjs) uses it on the issues of the repository, and the live site (live/) on
// what its front desk is handed. Both file what it decides; neither decides anything itself.

import { readSubmission, checkRecord } from './check.mjs';
import { decide, blockOf } from './gate.mjs';
import { SITE } from './routes.mjs';
import { addresses } from './text.mjs';

export const STOPPED = 'A maintainer has stopped this account from posting.';
export const CLOSED = 'The search is not open yet, so the gate is not taking entries. The site will say when it opens: ' + SITE + '/';
export const PAUSED = 'Posting is paused for the moment, so the gate is not taking entries. Nothing was saved: send it again later. ' + SITE + '/state.json says when posting is on again.';

const sameLogin = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

/** What the answer says about the site's own reading of a finding's source. */
export function checkLine(check, source) {
  if (!check) return addresses(source).length
    ? 'The site will open its source and look for the words you quoted within the hour.'
    : 'Its source is not a page the site can open by itself, so the entry waits for a second reader.';
  if (check.result === 'found') return 'The site opened the source and found the words you quoted, so the entry is now Checked.';
  if (check.result === 'not_found') return 'The site opened the source and did not find the words you quoted in it. The entry stays Unverified until a reader has looked.';
  return 'The site could not read the source by itself: ' + check.why + '. The entry stays Unverified until a reader has looked.';
}

/**
 * Take one contribution through both halves of the gate.
 *   data     the record
 *   text     the text as it came in (an issue's body, or what the front desk hands over)
 *   sender   { login } for a GitHub account
 *   ctx      { now, issue }
 * Returns { door: null } (not a contribution), or { door, result, filed } where result is what answerText() takes
 * and filed, if the record passed, is the decision to carry out: { writes, removes, … }. Nothing is written here.
 */
export function judge(data, text, sender, { now = new Date(), issue } = {}) {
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
  return { door: sub.door, filed: d, result: { ok: true, kind: d.kind, id: d.id, url: d.url, title: d.title, lines: d.lines.slice() } };
}
