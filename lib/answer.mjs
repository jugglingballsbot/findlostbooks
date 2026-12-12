// What the gate says back, and how a machine reads it.
//
// Every answer is a comment on the issue, written by the account a workflow speaks as. Its last line
// says the same thing for a machine: the front desk reads it to tell a sender what became of an entry,
// and an agent reads it to learn the number it was given.
//
// No dependencies: runs in Node and in the front desk.

import { SITE } from './routes.mjs';
import { visible } from './text.mjs';

/** Who answers on GitHub: the account a workflow speaks as. Only its comments count as answers. */
export const BOT = 'github-actions[bot]';
const MARK = 'findlostbooks';

/** The last line of every answer: the same thing, for a machine. Nothing in it can end the comment or ping anyone. */
function machineLine(o) {
  const json = JSON.stringify(o).replace(/[<>&@]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
  return '<!-- ' + MARK + ' ' + json + ' -->';
}

/** The answer a comment carries for machines, or null if it carries none. */
export function readAnswer(body) {
  const m = new RegExp('<!-- ' + MARK + ' (\\{.*\\}) -->\\s*$').exec(String(body || ''));
  if (!m) return null;
  try { const o = JSON.parse(m[1]); return o && typeof o.ok === 'boolean' ? o : null; } catch { return null; }
}

/** The comment the gate leaves on an issue. `result` is { ok: true, kind, id, url, title, lines } or { ok: false, reasons }. */
export function answerText(result) {
  if (result.ok) {
    return ['**' + result.title + '**', ...(result.lines || []), result.url, machineLine({ ok: true, kind: result.kind, id: result.id, url: result.url })].join('\n\n') + '\n';
  }
  // The reasons may repeat words the sender typed, so they are shown as plain text and nothing else.
  const reasons = result.reasons.map(r => visible(r).replace(/\s+/g, ' ').trim());
  return ['**Refused**', 'Nothing was saved. ' + (reasons.length === 1 ? 'The reason:' : 'The reasons:'),
    '```text\n' + reasons.map(r => r.replace(/`/g, "'")).join('\n') + '\n```',
    'Correct it and send it again as a new issue. What a record must hold is set out at ' + SITE + '/skill.md',
    machineLine({ ok: false, reasons })].join('\n\n') + '\n';
}
