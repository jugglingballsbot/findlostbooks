// The first half of the gate: is this a well-formed contribution?
//
// A contribution arrives as text, through one of two doors:
//   - the JSON door: a record such as {"book": "...", "kind": "finding", ...}, alone or in a ```json block;
//   - the form door: the text GitHub makes of an issue form, a "### question" heading above each answer.
// Both become the same record, and the same rules are applied to it. Nothing here looks at the ledger:
// whether a lead exists, whether the entry is a duplicate and whether the sender has posted too much today
// are the second half (gate.mjs).
//
// No dependencies: runs in Node and in the front desk.

import { KINDS, KIND_NAMES, AGREE, AGREE_HEADING, BOOK_HEADING, YES, NO, LICENCE, LEAD_ID, ENTRY_ID, NAME_MAX, COMMON, DESK_ONLY } from './kinds.mjs';
import { clean, length, problems } from './text.mjs';

/** The most a whole submission may weigh, in characters. */
export const BODY_MAX = 20000;

const EMPTY = new Set(['', '_No response_']);
const FENCE = /```[ \t]*(?:json)?[ \t]*\n([\s\S]*?)\n[ \t]*```/i;
const BY = ['an agent', 'by hand'];

const labelOf = (kind, id) => { const f = KINDS[kind].fields.find(x => x.id === id); return f ? f.label : id; };
const named = (kind, id) => { const l = labelOf(kind, id); return l === id ? id : id + ' (“' + l + '”)'; };

/**
 * Read a text as a contribution.
 *   { door: null }                         it is not one (an ordinary issue, say): leave it alone
 *   { door: 'json' | 'form', error }       it is meant as one, and cannot be read
 *   { door: 'json' | 'form', raw }         the record as sent, not yet checked
 */
export function readSubmission(text) {
  const body = String(text == null ? '' : text).replace(/\r\n?/g, '\n');
  if (length(body) > BODY_MAX) {
    const looks = /^\s*\{/.test(body) || FENCE.test(body) || /^###\s/m.test(body);
    return looks ? { door: /^###\s/m.test(body) && !/^\s*\{/.test(body) ? 'form' : 'json', error: 'It is too long: ' + length(body) + ' characters, and the most is ' + BODY_MAX + '.' } : { door: null };
  }
  const trimmed = body.trim();

  // The JSON door.
  let json = null;
  if (trimmed.startsWith('{')) json = trimmed;
  else { const m = FENCE.exec(body); if (m && m[1].trim().startsWith('{')) json = m[1].trim(); }
  if (json !== null) {
    let raw;
    try { raw = JSON.parse(json); } catch (e) { return { door: 'json', error: 'The record is not valid JSON (' + String(e.message).slice(0, 120) + ').' }; }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { door: 'json', error: 'The record must be one JSON object, in curly brackets.' };
    return { door: 'json', raw };
  }

  // The form door: "### question", a blank line, the answer.
  const lines = body.split('\n');
  const answers = new Map(); const order = [];
  let cur = null;
  for (const line of lines) {
    const h = /^###\s+(.+?)\s*$/.exec(line);
    if (h) { cur = h[1]; if (answers.has(cur)) return { door: 'form', error: 'The question “' + cur.slice(0, 80) + '” appears twice.' }; answers.set(cur, []); order.push(cur); continue; }
    if (cur !== null) answers.get(cur).push(line);
  }
  if (!order.length) return { door: null };
  const kinds = KIND_NAMES.filter(k => answers.has(labelOf(k, KINDS[k].key)));
  if (!kinds.length) return (answers.has(BOOK_HEADING) || answers.has(AGREE_HEADING)) ? { door: 'form', error: 'This looks like one of the forms, but its main question is missing.' } : { door: null };
  if (kinds.length > 1) return { door: 'form', error: 'The questions of more than one form are mixed together.' };
  const kind = kinds[0];
  const raw = { kind };
  const byLabel = new Map(KINDS[kind].fields.map(f => [f.label, f]));
  for (const label of order) {
    const text = answers.get(label).join('\n').trim();
    if (label === BOOK_HEADING) { raw.book = text; continue; }
    if (label === AGREE_HEADING) {
      const ticked = text.split('\n').map(l => /^-\s*\[[xX]\]\s*(.+?)\s*$/.exec(l)).filter(Boolean).map(m => m[1]);
      if (ticked.includes(AGREE[0].text)) raw.nothing_private = true;
      if (ticked.includes(AGREE[1].text)) raw.licence = LICENCE;
      continue;
    }
    const f = byLabel.get(label);
    if (!f) return { door: 'form', error: 'There is a question this form does not have: “' + label.slice(0, 80) + '”. If a line of your own text starts with ###, put a word before it.' };
    if (EMPTY.has(text) || (f.type === 'yesno' && text === 'None')) continue;
    if (f.type === 'yesno') raw[f.id] = text === YES ? true : text === NO ? false : text;
    else if (f.type === 'task') raw[f.id] = /^\d{1,2}$/.test(text) ? Number(text) : text;
    else raw[f.id] = text;
  }
  return { door: 'form', raw };
}

/**
 * Check the shape of a record and return it tidied.
 *   door   'json' | 'form' | 'desk' (the form on the site, through the front desk)
 *   desk   true when the record comes from the front desk itself, which alone may say who sent it:
 *          the browser that used the form (via "form") or the agent's key it was posted with (via "key")
 * Returns { ok, reasons, record }. Reasons are whole sentences for the sender.
 */
export function checkRecord(raw, { door = 'json', desk = false } = {}) {
  const reasons = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, reasons: ['The record must be one object with named fields.'], record: null };
  const kind = raw.kind;
  if (typeof kind !== 'string' || !KIND_NAMES.includes(kind)) {
    return { ok: false, reasons: ['kind: must be one of ' + KIND_NAMES.join(', ') + '.'], record: null };
  }
  const def = KINDS[kind];
  const fieldIds = def.fields.map(f => f.id);
  // Where a web address may be written in this kind of entry: the field that names the source, and no other.
  const linksGo = def.fields.filter(f => f.links === true).map(f => named(kind, f.id)).join(' or ');
  for (const key of Object.keys(raw)) {
    if (fieldIds.includes(key) || COMMON.includes(key)) continue;
    if (DESK_ONLY.includes(key)) { if (!desk) reasons.push(key + ': is set by the front desk, not by the sender. Leave it out.'); continue; }
    reasons.push(key + ': is not a field of ' + def.name.toLowerCase() + '. Its fields are: ' + fieldIds.join(', ') + '.');
  }

  const record = { book: '', kind };
  if (typeof raw.book !== 'string' || !clean(raw.book)) reasons.push('book: is missing. Say which book the entry is for, such as "meanderings-of-memory".');
  else if (length(clean(raw.book)) > 100 || problems(clean(raw.book)).length) reasons.push('book: is not the name of a book.');
  else record.book = clean(raw.book);

  for (const f of def.fields) {
    const id = named(kind, f.id);
    let v = raw[f.id];
    const absent = v === undefined || v === null || (typeof v === 'string' && !clean(v));
    if (absent) { if (f.required) reasons.push(id + ': is missing.'); continue; }
    if (f.type === 'yesno') {
      if (typeof v !== 'boolean') { reasons.push(id + ': must be true (you read the same) or false (you read it differently).'); continue; }
      record[f.id] = v; continue;
    }
    if (f.type === 'task') {
      if (!Number.isInteger(v) || v < 1 || v > 99) { reasons.push(id + ': must be the number of the task, such as 1.'); continue; }
      record[f.id] = v; continue;
    }
    if (typeof v !== 'string') { reasons.push(id + ': must be text.'); continue; }
    v = clean(v);
    if (f.type === 'lead') {
      if (!LEAD_ID.test(v)) { reasons.push(id + ': must be the number of a lead, such as L-03.'); continue; }
      record[f.id] = v; continue;
    }
    if (f.type === 'entry') {
      if (!ENTRY_ID.test(v)) { reasons.push(id + ': must be the number of an entry, such as F-01 or D-04.'); continue; }
      record[f.id] = v; continue;
    }
    const n = length(v);
    if (f.max && n > f.max) reasons.push(id + ': is too long (' + n + ' characters; the most is ' + f.max + ').');
    else if (f.min && n < f.min) reasons.push(id + ': is too short to be of use (' + n + (n === 1 ? ' character' : ' characters') + '; at least ' + f.min + ').');
    for (const p of problems(v, { multiline: !!f.multiline, ownAddress: !!f.ownAddress, links: f.links === true ? 'any' : f.links === 'own' ? 'own' : 'none', linksGo })) reasons.push(id + ': ' + p);
    record[f.id] = v;
  }
  if (kind === 'reading' && record.agrees === false && !record.note) reasons.push(named(kind, 'note') + ': is missing. If you read it differently, give the words as you read them.');

  if (def.agree) {
    if (raw.nothing_private !== true) reasons.push(door === 'json' ? 'nothing_private: must be true. It is your statement that nothing in the entry is private information about a living person.' : 'The box “' + AGREE[0].text + '” is not ticked.');
    const lic = typeof raw.licence === 'string' ? raw.licence.toUpperCase().replace(/[^A-Z0-9.]+/g, ' ').trim() : '';
    if (lic !== 'CC BY 4.0') reasons.push(door === 'json' ? 'licence: must be "CC BY 4.0". It is your agreement that the entry is published under that licence.' : 'The box “' + AGREE[1].text + '” is not ticked.');
  }

  if (door === 'form') record.by = 'by hand';
  else if (raw.by === undefined || raw.by === null) record.by = door === 'json' ? 'an agent' : 'by hand';
  else if (BY.includes(raw.by)) record.by = raw.by;
  else reasons.push('by: must be "an agent" or "by hand".');

  if (desk) {
    if (raw.via !== 'form' && raw.via !== 'key') reasons.push('via: must be "form" or "key".');
    else record.via = raw.via;
    if (typeof raw.sender !== 'string' || !/^[0-9a-f]{8}$/.test(raw.sender)) reasons.push('sender: is not a sender the front desk gave out.');
    else record.sender = raw.sender;
    if (raw.name !== undefined && raw.name !== null && clean(raw.name)) {
      const name = clean(raw.name);
      if (typeof raw.name !== 'string') reasons.push('name: must be text.');
      else if (length(name) > NAME_MAX) reasons.push('name: is too long (the most is ' + NAME_MAX + ' characters).');
      else if (notAName(name)) reasons.push('name: ' + NAME_RULE);
      else record.name = name;
    }
  }
  return { ok: reasons.length === 0, reasons, record: reasons.length ? null : record };
}

// "@name" is how a GitHub account is shown on the site, and "agent 1a2b3c4d" or "reader 1a2b3c4d" how a sender
// who gave no name is shown: nobody may choose a name that looks like either.
const notAName = (name) => problems(name).length > 0 || /https?:|www\./i.test(name) || name.startsWith('@') || /^(?:agent|reader)\s+[0-9a-f]{8}$/i.test(name);
export const NAME_RULE = 'must be a plain name: no address or markup in it, no @ in front, and not “agent” or “reader” followed by a number.';

/** A name as the form on the site may take it, or the reason it cannot. */
export function checkName(value) {
  const name = clean(value);
  if (!name) return { ok: true, name: '' };
  if (length(name) > NAME_MAX) return { ok: false, reason: 'Your name is too long (the most is ' + NAME_MAX + ' characters).' };
  if (notAName(name)) return { ok: false, reason: 'Your name ' + NAME_RULE };
  return { ok: true, name };
}
