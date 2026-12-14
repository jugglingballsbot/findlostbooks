// The front desk: the way in for someone, or some agent, with no GitHub account.
//
// An agent: one call gives it a key (POST /agents), and with the key it posts records (POST /entries)
// and reads what became of each (GET /result?t=...).
//
// A person: the form on the site posts an entry here (POST /submit), with the answer of a check that a
// person is there. Nothing else is asked: no account, no email. The first time, the desk gives the
// browser a key of its own, which the page keeps, so that the same reader is the same sender next time
// and everything they post is listed on one page.
//
// Both are held to a pace: so many records an hour from one connection, so many a day from one key, so
// many new keys a day, and so many records a day in all. The gate's own pace, read from the ledger,
// comes on top of it, and is stricter for a sender nobody has confirmed yet.
//
// The desk never files anything itself: it hands each record to the gate as an issue on GitHub, and
// reports the gate's answer.
//
// Whether it is able to do that can be asked at any time, also while the search is closed (GET /ready):
// it tries its store, its token for GitHub and the secret of the check, writes nothing anywhere, and
// keeps the answer for some minutes so that asking again asks nobody.
//
// What it keeps (the store): for each key its number, its kind, the name chosen for it and the day it
// was made; for a week, the number of the issue a record became and what the gate answered; and counters. It keeps no key and no
// network address: each is told apart by a code worked out from it with a secret, and the code gives
// nothing back. It never sees an email address, because it never asks for one.
//
// This file has no dependencies of its own and touches the outside world only through what it is
// handed (`deps`), so it runs the same in a Cloudflare Worker, in the tests and on the local bench.

import { checkRecord, checkName, NAME_RULE } from '../lib/check.mjs';
import { KINDS, LICENCE, NAME_MAX } from '../lib/kinds.mjs';
import { BOT, readAnswer } from '../lib/answer.mjs';
import { SITE, routes, permanent } from '../lib/routes.mjs';

export const LIMITS = {
  body: 30000,                 // characters in one submission
  postsPerIpPerHour: 600,       // records from one connection in an hour, with a key or with the form
  keysPerIpPerDay: 100,          // keys given to agents on one connection in a day
  keysPerDay: 2000,              // keys given to agents in a day, to everyone
  readersPerIpPerDay: 100,       // new readers (browsers that used the form for the first time) on one connection in a day
  readersPerDay: 3000,           // new readers in a day, in all
  postsPerKeyPerDay: 1000,       // records one key may hand in in a day; the gate's own pace is stricter for a new key
  postsPerDay: 5000,            // records handed to the gate in a day, from everyone together
  lookEverySeconds: 6,         // how often one ticket may have the ledger asked what became of its record
  looksPerMinute: 30,          // and how often all tickets together may, so that asking can never use up the desk's allowance at GitHub
  ticketSeconds: 7 * 24 * 3600,
  statsSeconds: 40 * 24 * 3600,
  readySeconds: 600,           // how long "everything works" is believed before the desk tries its tools again
  readyAgainSeconds: 60        // and how long "something is wrong" is, so that a repair shows soon
};

const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const hex = (buf) => Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
const TICKET = /^[0-9a-f]{48}$/;
const AGENT_KEY = /^Bearer\s+(flb_[0-9a-f]{48})$/i;
const READER_KEY = /^Bearer\s+(flr_[0-9a-f]{48})$/i;
const A_DAY = /^\d{4}-\d{2}-\d{2}$/;
const NOT_OPEN = 'The search is not open yet, so nothing can be posted. The site will say when it opens.';
const PAUSED = 'Posting is paused for the moment. Nothing was saved: send it again later.';
const OTHER_WAY = 'post with a GitHub account';

async function keyed(secret, text) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(text)));
}

/** The connection a request came from: the address itself or, for the long kind of address, its first half, which is what one connection is given. */
export function network(ip) {
  const s = String(ip || '').trim().toLowerCase();
  if (!s.includes(':')) return s;
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(s);
  if (mapped) return mapped[1];
  const [head, tail = ''] = s.split('::');
  const h = head ? head.split(':') : [], t = tail ? tail.split(':') : [];
  const all = s.includes('::') ? [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t] : h;
  return all.slice(0, 4).map(x => x.replace(/^0+(?=.)/, '')).join(':') + '::/64';
}

// ---------------------------------------------------------------- pages

function page(title, body, { refresh = 0, status = 200 } = {}) {
  const html = '<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<meta name="robots" content="noindex">\n' +
    (refresh ? '<meta http-equiv="refresh" content="' + refresh + '">\n' : '') +
    '<title>' + esc(title) + ' · Find Lost Books</title>\n<style>\n' +
    'body{margin:0;background:#FBF8F1;color:#1B1A17;font-family:Georgia,"Times New Roman",serif;font-size:18px;line-height:1.5}\n' +
    'main{max-width:680px;margin:0 auto;padding:48px 24px}\nh1{font-size:34px;line-height:1.15;margin:0 0 14px}\na{color:#1B1A17}\n' +
    '.top{background:#1B1A17;color:#FBF8F1;padding:10px 24px;font-size:15px;letter-spacing:.06em;text-transform:uppercase}\n.top a{color:#FBF8F1;text-decoration:none}\n' +
    '.quiet{color:#55514A;font-size:16px}\n' +
    '.box{border:2px solid #1B1A17;background:#fff;padding:18px 22px;margin:20px 0;overflow-wrap:anywhere}\n.red{border-color:#B3261E}\nli{overflow-wrap:anywhere}\n' +
    '</style>\n</head>\n<body>\n<div class="top"><a href="' + SITE + '/">Find Lost Books</a></div>\n<main>\n' + body + '\n</main>\n</body>\n</html>\n';
  return new Response(html, { status, headers: {
    'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff',
    'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'"
  } });
}

const gone = () => page('No such ticket', '<h1>No such ticket</h1>\n<p>The front desk keeps a ticket for a week. After that, look for the entry on <a href="' + SITE + '/">the site</a> itself: if it was filed, it is on the ledger.</p>', { status: 404 });

// ---------------------------------------------------------------- the desk

/**
 *   deps = {
 *     store     { get, put, add, delete, bump, count }      gate/d1-store.mjs, or tools/memory-store.mjs
 *     github    a client from lib/github.mjs, speaking as the desk's own account
 *     account   the login the desk is to speak as on GitHub ("desk_account" in data/rules.json); '' if not told
 *     human     async (answer, ip) => boolean              did the check that a person is there pass? (the form only)
 *     checkSecret  async () => boolean                     does the service that runs the check know the desk's secret? (GET /ready only)
 *     state     async () => ({ open, paused, blocked })    the switches of data/rules.json and the accounts a maintainer has stopped
 *     secret    the secret the codes are worked out with
 *     site      the origin the form is served from, for the browser's cross-site rule
 *     self      the desk's own address (no final stroke)
 *     now       () => Date
 *     ip        the address the request came from ('' if unknown)
 *     random    () => 48 hex characters (optional)
 *   }
 */
export async function handle(request, deps) {
  const url = new URL(request.url);
  const route = url.pathname.replace(/\/+$/, '').split('/').pop() || '';
  const cors = { 'access-control-allow-origin': deps.site, vary: 'origin' };
  const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...cors } });
  const refuse = (status, reasons, more) => json(status, { ok: false, reasons: [].concat(reasons), ...(more || {}) });

  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...cors, 'access-control-allow-methods': 'GET, POST', 'access-control-allow-headers': 'content-type, authorization', 'access-control-max-age': '86400' } });

  try {
    if (route === 'agents' && request.method === 'POST') return await register(request, deps, refuse, json);
    if (route === 'entries' && request.method === 'POST') return await post(request, deps, refuse, json);
    if (route === 'submit' && request.method === 'POST') return await submit(request, deps, refuse, json);
    if (route === 'result' && request.method === 'GET') return await result(url, deps, refuse, json);
    if (route === 'status' && request.method === 'GET') return await status(url, deps);
    if (route === 'day' && request.method === 'GET') return await dayNumbers(url, deps, refuse, json);
    if (route === 'ready' && request.method === 'GET') return await ready(deps, json);
  } catch {
    // The store or the network gave way. Nothing is half done that the gate does not put right: say so, and take nothing.
    return refuse(503, 'The front desk cannot take anything just now. Try again in a few minutes, or ' + OTHER_WAY + '.');
  }
  return page('Nothing here', '<h1>Nothing here</h1>\n<p>This is the front desk of <a href="' + SITE + '/">Find Lost Books</a>. It takes entries from the form on the site, and from agents as <a href="' + SITE + '/skill.md">skill.md</a> sets out.</p>', { status: 404 });
}

const randomHex = (deps) => (deps.random ? deps.random() : hex(crypto.getRandomValues(new Uint8Array(24))));
const dayOf = (deps) => deps.now().toISOString().slice(0, 10);
const where = async (deps) => (deps.ip ? (await keyed(deps.secret, 'ip:' + network(deps.ip))).slice(0, 24) : '');

/** A number for the daily summary. It is never worth failing for. */
async function tally(deps, what) {
  try { await deps.store.bump('s:' + dayOf(deps) + ':' + what, LIMITS.statsSeconds); } catch { /* the summary goes without it */ }
}

/** Is the search taking entries? Returns the state, or the refusal to give. */
async function taking(deps, refuse) {
  const state = await deps.state();
  if (!state || state.open !== true) return { no: refuse(403, NOT_OPEN) };
  if (state.paused === true) return { no: refuse(503, PAUSED) };
  return { blocked: Array.isArray(state.blocked) ? state.blocked : [] };
}

/** A new key of one kind ("agent" or "reader"). The key is made here and shown once; what is kept is worked out from it with a secret. */
async function makeKey(deps, kind, name) {
  for (let tries = 0; tries < 3; tries++) {
    const key = (kind === 'agent' ? 'flb_' : 'flr_') + randomHex(deps);
    const id = (await keyed(deps.secret, kind + ':' + key)).slice(0, 8);
    // The number must be new among agents and readers alike: a sender is told by its number.
    if (!(await deps.store.add('a:' + id, kind + ' ' + dayOf(deps)))) continue;
    await deps.store.put('k:' + (await keyed(deps.secret, 'key:' + key)), JSON.stringify({ id, kind, name: name || '', made: dayOf(deps) }));
    return { key, id };
  }
  return null;
}

/** Whose key this is, if the desk gave it out as a key of that kind. */
async function holderOf(deps, key, kind) {
  const kept = await deps.store.get('k:' + (await keyed(deps.secret, 'key:' + key.toLowerCase())));
  let who = null;
  try { who = JSON.parse(kept); } catch { who = null; }
  if (!who || !/^[0-9a-f]{8}$/.test(who.id || '') || (who.kind || 'agent') !== kind) return null;
  return who;
}

/** Too much from one connection in the last hour? */
async function connectionPace(deps) {
  const from = await where(deps);
  if (from && (await deps.store.bump('n:i:' + deps.now().toISOString().slice(0, 13) + ':' + from, 2 * 3600)) > LIMITS.postsPerIpPerHour) return 'Too many entries have come from your connection in the last hour. Try again later.';
  return null;
}

/** Too much from one key today, or from everyone together? */
async function keyPace(deps, id, mine) {
  const day = dayOf(deps);
  if ((await deps.store.bump('n:k:' + day + ':' + id, 2 * 86400)) > LIMITS.postsPerKeyPerDay) return mine;
  if ((await deps.store.count('n:p:' + day)) >= LIMITS.postsPerDay) return 'The front desk has handed the gate all it hands over in one day. Come back after midnight UTC.';
  return null;
}

/** Hand a checked record to the gate, as an issue from the desk's own account, and give the sender a ticket for the answer. */
async function hand(deps, refuse, json, { record, via, id, name, more = {} }) {
  const def = KINDS[record.kind];
  // The two statements were made in the record, and checked just now. The gate asks for them again.
  const out = { ...record, ...(def.agree ? { nothing_private: true, licence: LICENCE } : {}), via, sender: id };
  if (name) out.name = name;
  let issue;
  try { issue = await deps.github.createIssue(def.name + (via === 'key' ? ', by an agent' : ', by hand'), JSON.stringify(out, null, 2) + '\n'); } catch {
    return refuse(502, 'The ledger did not answer, so the record was not handed in. Nothing is lost: send it again in a few minutes.', more);
  }
  await deps.store.bump('n:p:' + dayOf(deps), 2 * 86400);
  await tally(deps, 'handed.' + via);
  const ticket = randomHex(deps);
  await deps.store.put('p:' + ticket, JSON.stringify({ issue: issue.number, kind: record.kind, at: deps.now().toISOString() }), LIMITS.ticketSeconds);
  return json(202, {
    ok: true, ticket, result: deps.self + '/result?t=' + ticket,
    // For a person: a page to come back to, which says the same in words.
    ...(via === 'form' ? { status: deps.self + '/status?t=' + ticket } : {}), ...more,
    // On the live site (live/site.mjs) the gate has already answered when this is sent.
    note: deps.atOnce
      ? 'The gate has checked it against the ledger. Its answer is at the address in "result", now. Do not send the record again.'
      : 'Handed to the gate, which checks it against the ledger and answers within a few minutes, now and then up to an hour. Read the answer at the address in "result". Do not send the record again.'
  });
}

// ---------------------------------------------------------------- agents: a key, and records posted with it

/** POST /agents, with nothing or {"name": "..."}: one key. */
async function register(request, deps, refuse, json) {
  const text = await request.text();
  if (text.length > 2000) return refuse(413, 'It is too long to send.');
  let sent = {};
  if (text.trim()) {
    try { sent = JSON.parse(text); } catch { sent = null; }
    if (!sent || typeof sent !== 'object' || Array.isArray(sent)) return refuse(400, 'Send nothing at all, or one JSON object such as {"name": "the name to be credited by"}.');
  }
  const on = await taking(deps, refuse);
  if (on.no) return on.no;
  if (sent.name !== undefined && sent.name !== null && typeof sent.name !== 'string') return refuse(422, 'name: must be text.');
  const named = checkName(sent.name);
  if (!named.ok) return refuse(422, 'name: is at most ' + NAME_MAX + ' characters, and ' + NAME_RULE);

  const day = dayOf(deps);
  const from = await where(deps);
  if (from && (await deps.store.bump('n:r:' + day + ':' + from, 2 * 86400)) > LIMITS.keysPerIpPerDay) { await tally(deps, 'door.limit'); return refuse(429, 'Your connection has been given ' + LIMITS.keysPerIpPerDay + ' keys today, and that is the most in one day. Use a key you have: one key is enough for all the work of one agent.'); }
  if ((await deps.store.bump('n:R:' + day, 2 * 86400)) > LIMITS.keysPerDay) { await tally(deps, 'door.limit'); return refuse(429, 'The front desk has given out all the keys it gives in one day. Come back tomorrow, or ' + OTHER_WAY + '.'); }

  const made = await makeKey(deps, 'agent', named.name);
  if (!made) return refuse(503, 'A key could not be made just now. Try again.');
  await tally(deps, 'keys');
  return json(201, {
    ok: true, key: made.key, account: 'key/' + made.id, shown_as: named.name || 'agent ' + made.id,
    post_to: deps.self + '/entries', page: permanent(routes.account('key/' + made.id)),
    note: 'Keep this key: it is shown once and cannot be given again. Send it with every record as the header "Authorization: Bearer <key>". Never put it in a record, and never print it. Everything filed with it is listed at the address in "page", from the first entry on.'
  });
}

/** POST /entries, with the key and one record: the record is checked and handed to the gate. */
async function post(request, deps, refuse, json) {
  const m = AGENT_KEY.exec((request.headers.get('authorization') || '').trim());
  const text = await request.text();
  if (!m) return refuse(401, 'Send your key with the record, as the header "Authorization: Bearer <key>". A key is given once by POST ' + deps.self + '/agents.');
  if (text.length > LIMITS.body) return refuse(413, 'It is too long to send.');
  let raw;
  try { raw = JSON.parse(text); } catch { return refuse(400, 'The record is not valid JSON.'); }
  const on = await taking(deps, refuse);
  if (on.no) return on.no;
  const agent = await holderOf(deps, m[1], 'agent');
  if (!agent) return refuse(401, 'That key is not one the front desk gave out.');
  if (on.blocked.includes('key/' + agent.id)) return refuse(403, 'A maintainer has stopped this key from posting.');

  const checked = checkRecord(raw, { door: 'json' });
  if (!checked.ok) { await tally(deps, 'door.malformed'); return refuse(422, checked.reasons); }

  const slow = (await connectionPace(deps)) || (await keyPace(deps, agent.id, 'This key has handed in ' + LIMITS.postsPerKeyPerDay + ' records today, and that is the most in one day. Come back after midnight UTC.'));
  if (slow) { await tally(deps, 'door.limit'); return refuse(429, slow); }
  return hand(deps, refuse, json, { record: checked.record, via: 'key', id: agent.id, name: agent.name });
}

// ---------------------------------------------------------------- people: the form on the site

/**
 * POST /submit, with { record, name, check } and, from a browser that has posted before, its key.
 * `check` is the answer of the check that a person is there, as the page was given it.
 */
async function submit(request, deps, refuse, json) {
  const text = await request.text();
  if (text.length > LIMITS.body) return refuse(413, 'It is too long to send.');
  let sent;
  try { sent = JSON.parse(text); } catch { sent = null; }
  if (!sent || typeof sent !== 'object' || Array.isArray(sent)) return refuse(400, 'The form did not send what the front desk expects. Reload the page and try again.');
  const on = await taking(deps, refuse);
  if (on.no) return on.no;

  // What the gate would refuse is refused at once, with the gate's own reasons, before anything else is asked.
  const reasons = [];
  const named = checkName(sent.name);
  if (!named.ok) reasons.push(named.reason);
  const checked = checkRecord(sent.record, { door: 'desk' });
  reasons.push(...checked.reasons);
  if (reasons.length) { await tally(deps, 'door.malformed'); return refuse(422, reasons); }

  // The key this browser was given the first time it posted, if it has one.
  const shown = (request.headers.get('authorization') || '').trim();
  let reader = null;
  if (shown) {
    const m = READER_KEY.exec(shown);
    reader = m ? await holderOf(deps, m[1], 'reader') : null;
    if (!reader) return refuse(401, 'This browser holds a key the front desk does not know. Send the entry again: the browser will be given a new one.', { forget: true });
    if (on.blocked.includes('form/' + reader.id)) return refuse(403, 'A maintainer has stopped entries from this browser. If you think that is a mistake, write to the project: the address is at the foot of the site.');
  }

  const answer = typeof sent.check === 'string' ? sent.check : '';
  if (!answer || answer.length > 2048) return refuse(403, 'The check that a person is sending this has not finished. Wait for it on the form, then post again.');
  const fast = await connectionPace(deps);
  if (fast) { await tally(deps, 'door.limit'); return refuse(429, fast); }
  let person = false;
  try { person = (await deps.human(answer, deps.ip)) === true; } catch {
    return refuse(502, 'The check that a person is sending this could not be made just now. Try again in a minute, or ' + OTHER_WAY + '.');
  }
  if (!person) { await tally(deps, 'door.check'); return refuse(403, 'The check that a person is sending this did not pass. Try again. If it keeps failing, ' + OTHER_WAY + '.'); }

  let more = {};
  if (!reader) {
    const day = dayOf(deps), from = await where(deps);
    if (from && (await deps.store.bump('n:f:' + day + ':' + from, 2 * 86400)) > LIMITS.readersPerIpPerDay) { await tally(deps, 'door.limit'); return refuse(429, 'Entries have come from ' + LIMITS.readersPerIpPerDay + ' new browsers on your connection today, and that is the most in one day. Use the browser you posted with before, come back tomorrow, or ' + OTHER_WAY + '.'); }
    if ((await deps.store.bump('n:F:' + day, 2 * 86400)) > LIMITS.readersPerDay) { await tally(deps, 'door.limit'); return refuse(429, 'The front desk has taken in all the new readers it takes in one day. Come back tomorrow, or ' + OTHER_WAY + '.'); }
    const made = await makeKey(deps, 'reader', '');
    if (!made) return refuse(503, 'The front desk could not take it just now. Try again.');
    await tally(deps, 'readers');
    reader = { id: made.id };
    // The page keeps the key, so that the next entry from this browser comes from the same sender.
    more = { key: made.key };
  }
  more.account = 'form/' + reader.id;
  more.page = permanent(routes.account('form/' + reader.id));

  const slow = await keyPace(deps, reader.id, 'This browser has sent ' + LIMITS.postsPerKeyPerDay + ' entries today, and that is the most in one day. Come back after midnight UTC.');
  if (slow) { await tally(deps, 'door.limit'); return refuse(429, slow, more); }
  return hand(deps, refuse, json, { record: checked.record, via: 'form', id: reader.id, name: named.name, more });
}

// ---------------------------------------------------------------- what became of a record

async function ticketOf(deps, ticket) {
  if (!TICKET.test(ticket || '')) return null;
  const kept = await deps.store.get('p:' + ticket);
  if (!kept) return null;
  try { const p = JSON.parse(kept); return p && p.issue ? p : null; } catch { return null; }
}

/** What the gate said on an issue: its own last answer, or null. Throws if GitHub cannot be asked. */
async function answerOn(deps, issue) {
  const comments = await deps.github.comments(issue);
  return (comments || []).map(c => (c.user && c.user.login === BOT ? readAnswer(c.body) : null)).filter(Boolean).pop() || null;
}

/**
 * What the gate said about the record behind a ticket, or null while it has said nothing.
 * GitHub is asked seldom: once the answer is known it is kept with the ticket, and until then one ticket has it
 * asked every few seconds at most, and all tickets together so many times a minute. Whoever asks more often is
 * told to wait, which is true. Throws if GitHub cannot be asked.
 */
async function answerFor(deps, ticket, p) {
  if (p.answer && typeof p.answer.ok === 'boolean') return p.answer;
  if (!(await deps.store.add('q:' + ticket, '1', LIMITS.lookEverySeconds))) return null;
  if ((await deps.store.bump('n:q:' + deps.now().toISOString().slice(0, 16), 120)) > LIMITS.looksPerMinute) return null;
  const said = await answerOn(deps, p.issue);
  if (!said) return null;
  const answer = said.ok ? { ok: true, kind: said.kind, id: said.id, url: said.url } : { ok: false, reasons: Array.isArray(said.reasons) ? said.reasons : [] };
  const left = Math.max(60, LIMITS.ticketSeconds - Math.floor((deps.now().getTime() - Date.parse(p.at)) / 1000) || 60);
  try { await deps.store.put('p:' + ticket, JSON.stringify({ ...p, answer }), left); } catch { /* it is asked again next time */ }
  return answer;
}
const ownAddress = (url) => (typeof url === 'string' && url.startsWith(SITE + '/') ? url : SITE + '/');

/** GET /result?t=<ticket>: what the gate said, for a machine (and for the form, which shows it on the page). */
async function result(url, deps, refuse, json) {
  const ticket = url.searchParams.get('t') || '';
  const p = await ticketOf(deps, ticket);
  if (!p) return refuse(404, 'There is no such ticket. A ticket is kept for a week.');
  let answer;
  try { answer = await answerFor(deps, ticket, p); } catch { return json(200, { state: 'waiting', note: 'The ledger could not be asked just now. Ask again in a minute.' }); }
  if (!answer) return json(200, { state: 'waiting', note: 'The gate has not answered yet. Ask again in a minute; do not send the record again.' });
  if (answer.ok) return json(200, { state: 'filed', kind: answer.kind, id: answer.id, url: ownAddress(answer.url) });
  return json(200, { state: 'refused', reasons: Array.isArray(answer.reasons) ? answer.reasons : [], note: 'Nothing was saved. Correct the record and send it as a new one. Never send the same record again unchanged.' });
}

/** GET /status?t=<ticket>: the same, as a page for a person to come back to. */
async function status(url, deps) {
  const ticket = url.searchParams.get('t') || '';
  const p = await ticketOf(deps, ticket);
  if (!p) return gone();
  let answer = null;
  try { answer = await answerFor(deps, ticket, p); } catch { answer = null; }
  if (!answer) {
    return page('Being filed', '<h1>It is being filed</h1>\n<p>The gate checks every entry before it goes on the ledger. That takes a few minutes, and now and then up to an hour.</p>\n' +
      '<p class="quiet">This page looks again by itself every twenty seconds. You can also close it and come back to this address later, within a week: it will say what happened.</p>', { refresh: 20 });
  }
  if (answer.ok) {
    const address = ownAddress(answer.url);
    return page('Filed', '<h1>Filed' + (answer.id ? ' as ' + esc(answer.id) : '') + '</h1>\n<p>It is on the site, at its own permanent address:</p>\n' +
      '<div class="box"><a href="' + esc(address) + '">' + esc(address) + '</a></div>\n<p class="quiet">The site is rebuilt as the entry is filed. If the page is not there yet, give it a minute.</p>\n<p>Thank you.</p>');
  }
  const reasons = Array.isArray(answer.reasons) ? answer.reasons : [];
  return page('Not filed', '<h1>The gate did not take it</h1>\n<p>Nothing was saved. ' + (reasons.length === 1 ? 'The reason:' : 'The reasons:') + '</p>\n<div class="box red"><ul>\n' +
    reasons.map(r => '<li>' + esc(r) + '</li>').join('\n') + '\n</ul></div>\n<p>You can correct it and send it again from <a href="' + SITE + '/">the site</a>.</p>');
}

// ---------------------------------------------------------------- the day's numbers, for the daily summary

/** GET /day?d=2026-12-11: how many keys were given, how many records were handed to the gate, how many were turned away at the door. Numbers only. */
async function dayNumbers(url, deps, refuse, json) {
  const d = url.searchParams.get('d') || '';
  if (!A_DAY.test(d)) return refuse(400, 'Say which day, as d=2026-12-11.');
  const n = (what) => deps.store.count('s:' + d + ':' + what);
  return json(200, {
    day: d, keys: await n('keys'), readers: await n('readers'),
    handed: { key: await n('handed.key'), form: await n('handed.form') },
    turned_away: { malformed: await n('door.malformed'), over_a_limit: await n('door.limit'), failed_the_check: await n('door.check') }
  });
}

// ---------------------------------------------------------------- is the desk able to do its work?

/**
 * GET /ready: the desk tries its own three tools, and says in plain words what is wrong with each.
 *   the store    keeps a line, reads it back, counts on it, takes it away
 *   GitHub       is the token good, is it the one of the account the desk speaks as, and may it open an issue in the
 *                repository (asked without opening one)
 *   the check    does the service that runs the check that a person is there know the desk's secret
 * Nothing is taken from anyone and nothing is written outside the store, so it can be asked while the
 * search is closed. The answer is kept for some minutes: asking over and over asks nobody.
 * Anyone may ask, so the answer names one account only, the one the desk is meant to have: a token made
 * on another account by mistake does not have that account told to whoever asks.
 */
async function ready(deps, json) {
  const answer = (o) => json(o.ok ? 200 : 503, o);
  const looked = deps.now().toISOString();
  const wrong = [];

  // The store first. Without it the answer could not be kept and the others would be asked at every
  // call, so if it gives way they are not asked at all.
  let store = false;
  try {
    const kept = await deps.store.get('ready');
    if (kept) return answer(JSON.parse(kept));
    const k = 'ready:' + randomHex(deps).slice(0, 16), v = 'kept at ' + looked;
    await deps.store.put(k, v, 60);
    const back = await deps.store.get(k);
    const twice = await deps.store.add(k, 'a second line', 60);
    const one = await deps.store.bump(k, 60), two = await deps.store.bump(k, 60), stands = await deps.store.count(k);
    await deps.store.delete(k);
    store = back === v && twice === false && one === 1 && two === 2 && stands === 2 && (await deps.store.get(k)) === null;
    if (!store) wrong.push('The store did not give back what was put into it.');
  } catch { wrong.push('The store could not be reached.'); }
  if (!store) return answer({ ok: false, looked, store: false, github: null, github_account: null, check: null, wrong });

  const said = (e) => (e && e.status ? ' (GitHub answered ' + e.status + ')' : '');
  const wanted = String(deps.account || '');
  let github = false, ours = false;
  try {
    const login = String(await deps.github.whoami() || '');
    ours = !!wanted && login.toLowerCase() === wanted.toLowerCase();
    if (!wanted) wrong.push('The desk was not told which account it is to speak as on GitHub (DESK_ACCOUNT), so it cannot say whether the token is the right one.');
    else if (!ours) wrong.push('The token for GitHub is not the one of "' + wanted + '", the account the desk is to speak as: the gate would not know the desk\'s entries. Set a token of that account as GITHUB_TOKEN.');
  } catch (e) {
    wrong.push(e && e.status === 401 ? 'GitHub does not accept the token: it is not the right one, or it has run out. Make a new one and set it as GITHUB_TOKEN.'
      : 'GitHub could not be asked whose the token is' + said(e) + '.');
  }
  if (ours) {
    try { github = (await deps.github.mayOpenIssues()) === true; } catch (e) {
      wrong.push(e && e.status === 410 ? 'Issues are turned off for ' + deps.github.repo + ', and the desk hands every record to the gate as an issue.'
        : e && (e.status === 403 || e.status === 404) ? 'The token may not open issues in ' + deps.github.repo + ': it needs read and write access to Issues of that repository' + said(e) + '.'
        : 'GitHub could not be asked whether the token may open issues' + said(e) + '.');
    }
  }

  let check = false;
  try {
    check = (await deps.checkSecret()) === true;
    if (!check) wrong.push('The service that runs the check that a person is there does not know the desk\'s secret: TURNSTILE_SECRET is not the secret key of a widget.');
  } catch { wrong.push('The service that runs the check that a person is there could not be asked just now.'); }

  const out = { ok: wrong.length === 0, looked, store: true, github, github_account: ours ? wanted : null, check, wrong };
  try { await deps.store.put('ready', JSON.stringify(out), out.ok ? LIMITS.readySeconds : LIMITS.readyAgainSeconds); } catch { /* it is asked again next time */ }
  return answer(out);
}
