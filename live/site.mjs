// The live site: pages made from the record when they are asked for, and contributions filed the moment
// they pass the gate. No file is rebuilt and nothing is published: a reader who asks for a page after a
// change gets the page as it now stands.
//
//   GET  /<any page or feed of the site>     made from the record, and kept until the record next changes
//   *    /desk/<…>                           the front desk (gate/desk.mjs), which here files what it is handed at once
//   GET  /admin/export                       the whole record, for the copy kept on GitHub and for the maintainers' tools
//   POST /mcp                                the same, for a chat assistant: an MCP server (live/mcp.mjs)
//   POST /admin/files                        change files of the record: what the maintainers' tools and the reader send back
//
// The two /admin addresses need the maintainers' secret. Everything else that is served (drawings,
// scripts, the concordance) is a plain file and never reaches this code.
//
// Like the desk, this file touches the outside world only through what it is handed, so the tests run it
// as it is, with the record kept in memory.

import { handle as desk } from '../gate/desk.mjs';
import { BOT, answerText } from '../lib/answer.mjs';
import { judge, checkLine } from '../lib/intake.mjs';
import { makeSite, contextOf } from '../site/sitegen/pages.mjs';
import { recordFrom, nextExpiry, fileText } from './record.mjs';
import { mcp } from './mcp.mjs';

const TICKET_SECONDS = 7 * 86400;
const TRIES = 4;
// Rendered pages can change on a code deployment even if no record has changed.
// Bump this edition when changing the shared shell or the format of a feed.
const EDITION = '4-';
const text = (status, body, type = 'text/plain; charset=utf-8', more = {}) => new Response(body, { status, headers: { 'content-type': type, ...more } });
const json = (status, body) => text(status, JSON.stringify(body) + '\n', 'application/json; charset=utf-8', { 'cache-control': 'no-store' });

/** Are two secrets the same? Every character is looked at, however early they differ. */
function same(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

/**
 *   deps = {
 *     record    live/record.mjs: d1Record(db) or memoryRecord()
 *     store     the desk's store (gate/d1-store.mjs or tools/memory-store.mjs)
 *     bundle    { screens, skill, citations, expandTemplate, logic }   what the pages are made from (tools/live.mjs writes it)
 *     human, checkSecret, secret, ip      as the desk takes them
 *     admin     the maintainers' secret ('' turns the /admin addresses off)
 *     origin    the address the site is served at (no final stroke)
 *     deskAt    how pages and skill.md name the desk: '/desk' where the site is at its own address
 *     now       () => Date
 *   }
 */
export function liveSite(deps) {
  const now = () => (deps.now ? deps.now() : new Date());
  // One record, and the pages made from it, are kept for as long as this copy of the code runs and the version stands.
  let held = null;

  async function loaded() {
    if (held && held.version === (await deps.record.version()).version) return held;
    const all = await deps.record.all();
    held = { version: all.version, expires: all.expires, files: new Map(all.rows.map(r => [r.path, r.body])), data: recordFrom(all.rows), site: null };
    return held;
  }

  /** The record as it would stand after a change. Throws if it would not be one. */
  function after(h, writes, removes) {
    const next = new Map(h.files);
    for (const w of writes) next.set(w.path, w.body);
    for (const p of removes) next.delete(p);
    return recordFrom([...next].map(([path, body]) => ({ path, body })));
  }

  function siteOf(h) {
    if (!h.site) {
      const b = deps.bundle;
      h.site = makeSite({
        data: h.data, ctx: contextOf(h.data, { desk: deps.deskAt || '/desk', issues: false, now: now() }),
        screenText: (name) => b.screens[name], expandTemplate: b.expandTemplate, logicOf: (name) => b.logic[name],
        skillTemplate: b.skill, citations: b.citations
      });
    }
    return h.site;
  }

  /** Carry a change out, if the record is still as it was read. Says whether it was. */
  const change = (h, writes, removes) => deps.record.apply(h.version, writes, removes, nextExpiry(after(h, writes, removes)));

  /** Take away the holds whose time is over. A hold shows on several pages, so this is a change like any other. */
  async function expire() {
    for (let i = 0; i < TRIES; i++) {
      const h = await loaded();
      const t = now().getTime(), gone = [];
      for (const b of Object.values(h.data.books)) for (const x of b.holds) if (!(Date.parse(x.until) > t)) gone.push(b.slug + '/holds/' + x.$file);
      // Nothing has run out after all, and the time to look again is right: leave the record as it is.
      if (!gone.length && nextExpiry(h.data) === h.expires) return;
      if (await change(h, [], gone)) return;
    }
  }

  // ---------------------------------------------------------------- pages

  async function page(request, url) {
    let pathname;
    try { pathname = decodeURIComponent(url.pathname); } catch { pathname = url.pathname; }
    // An address of a page is written with or without its final stroke; the page lives at the one with it.
    if (!pathname.endsWith('/') && !/\.[a-z0-9]+$/i.test(pathname)) return new Response(null, { status: 301, headers: { location: pathname + '/' + url.search } });
    const name = pathname.endsWith('/') ? pathname.slice(1) + 'index.html' : pathname.slice(1);

    const cacheKey = EDITION + (deps.bundle.build ? deps.bundle.build + ':' : '') + name;
    let kept = await deps.record.page(cacheKey);
    if (kept.expires && kept.expires <= now().getTime()) { await expire(); kept = await deps.record.page(cacheKey); }
    const headers = (type, version) => ({ 'content-type': type, 'cache-control': 'no-cache', etag: '"' + EDITION + (deps.bundle.build ? deps.bundle.build + '-' : '') + version + '"', 'x-content-type-options': 'nosniff' });
    const send = (status, type, body) => {
      if (status === 200 && request.headers.get('if-none-match') === headers(type, kept.version).etag) return new Response(null, { status: 304, headers: headers(type, kept.version) });
      return new Response(request.method === 'HEAD' ? null : body, { status, headers: headers(type, kept.version) });
    };
    if (kept.page) return send(200, kept.page.type, kept.page.body);

    const h = await loaded();
    const site = siteOf(h);
    let made = site.file(name), status = 200;
    if (!made || name === '404.html') { made = site.file('404.html'); status = 404; }
    kept = { ...kept, version: h.version };
    // A page that does not exist is not kept under its name: there is no end to such names.
    if (status === 200) { try { await deps.record.keepPage(cacheKey, h.version, made.type, made.body); } catch { /* it is made again next time */ } }
    return send(status, made.type, made.body);
  }

  // ---------------------------------------------------------------- the desk, which files at once

  // The desk hands each record over as an issue and reads the answer in its comments. Here both are this file:
  // the record is judged and filed there and then, and the answer is kept for the ticket.
  const filer = {
    repo: 'the record',
    async createIssue(title, body) {
      const n = await deps.store.bump('filed', 50 * 365 * 86400);
      let result = null;
      for (let i = 0; i < TRIES && !result; i++) {
        const h = await loaded();
        const took = judge(h.data, body, { login: h.data.rules.desk_account }, { now: now() });
        if (took.door === null) { result = { ok: false, reasons: ['The front desk handed over something that is not a record.'] }; break; }
        if (!took.filed) { result = took.result; break; }
        const writes = took.filed.writes.map(w => ({ path: w.file, body: fileText(w.json) }));
        const removes = took.filed.removes || [];
        if (!(await change(h, writes, removes))) continue;   // someone else was filed meanwhile: judge again
        result = took.result;
        if (took.filed.kind === 'finding') result.lines.push(checkLine(null, took.filed.writes[0].json.source));
      }
      if (!result) throw new Error('the record kept changing');
      await deps.store.put('filed:' + n, JSON.stringify(result), TICKET_SECONDS);
      return { number: n };
    },
    async comments(n) {
      const kept = await deps.store.get('filed:' + Number(n));
      return kept ? [{ user: { login: BOT }, body: answerText(JSON.parse(kept)) }] : [];
    },
    // GET /ready asks whether the desk can hand records on. Here it can if the record can be read.
    async whoami() { return (await loaded()).data.rules.desk_account; },
    async mayOpenIssues() { await deps.record.version(); return true; }
  };

  async function atDesk(request) {
    let h;
    try { h = await loaded(); } catch { return json(503, { ok: false, reasons: ['The record cannot be read just now. Try again in a few minutes.'] }); }
    const rules = h.data.rules;
    return desk(request, {
      store: deps.store, github: filer, account: rules.desk_account || '',
      human: deps.human, checkSecret: deps.checkSecret,
      state: async () => ({ open: rules.open === true, paused: rules.paused === true, blocked: h.data.blocked.map(b => b.account) }),
      secret: deps.secret, site: deps.origin, self: deps.origin + '/desk', now, ip: deps.ip || '', random: deps.random, atOnce: true
    });
  }

  // ---------------------------------------------------------------- the maintainers' two addresses

  async function admin(request, url) {
    const shown = /^Bearer\s+(\S+)$/i.exec((request.headers.get('authorization') || '').trim());
    if (!deps.admin || !shown || !same(shown[1], deps.admin)) return json(401, { ok: false, reasons: ['This address is for the maintainers\' tools.'] });
    if (url.pathname === '/admin/export' && request.method === 'GET') {
      const all = await deps.record.all();
      return json(200, { version: all.version, files: Object.fromEntries(all.rows.map(r => [r.path, r.body]).sort((a, b) => (a[0] < b[0] ? -1 : 1))) });
    }
    if (url.pathname === '/admin/files' && request.method === 'POST') {
      let sent;
      try { sent = JSON.parse(await request.text()); } catch { sent = null; }
      const writes = sent && sent.writes && typeof sent.writes === 'object' ? Object.entries(sent.writes) : null;
      const removes = sent && Array.isArray(sent.removes) ? sent.removes : [];
      const good = (p) => typeof p === 'string' && /^[A-Za-z0-9][A-Za-z0-9._/-]*\.json$/.test(p) && !p.includes('..');
      if (!sent || !Number.isInteger(sent.expect) || !writes || !writes.every(([p, b]) => good(p) && typeof b === 'string') || !removes.every(good)) {
        return json(400, { ok: false, reasons: ['Send { "expect": <the version the change was worked out from>, "writes": { "<path>": "<text>" }, "removes": ["<path>"] }.'] });
      }
      const all = await deps.record.all();
      if (all.version !== sent.expect) return json(409, { ok: false, version: all.version, reasons: ['The record has changed since version ' + sent.expect + ' (it is at ' + all.version + '). Read it again and work the change out anew.'] });
      const h = { version: all.version, files: new Map(all.rows.map(r => [r.path, r.body])) };
      const w = writes.map(([path, body]) => ({ path, body }));
      let done;
      try { done = await change(h, w, removes); } catch (e) { return json(422, { ok: false, reasons: ['The record would not be one after this change: ' + e.message] }); }
      if (!done) return json(409, { ok: false, reasons: ['The record changed while the change was being made. Read it again.'] });
      return json(200, { ok: true, version: sent.expect + 1, written: writes.length, removed: removes.length });
    }
    return json(404, { ok: false, reasons: ['There is nothing at this address.'] });
  }

  let connector = null;
  const site = {
    async fetch(request) {
      const url = new URL(request.url);
      try {
        if (url.pathname === '/mcp' || url.pathname === '/mcp/') {
          connector = connector || mcp({ site: (r) => site.fetch(r), origin: deps.origin });
          return await connector(request);
        }
        if (url.pathname === '/desk' || url.pathname.startsWith('/desk/')) return await atDesk(request);
        if (url.pathname.startsWith('/admin/')) return await admin(request, url);
        if (request.method !== 'GET' && request.method !== 'HEAD') return text(405, 'This address only shows pages.\n', undefined, { allow: 'GET, HEAD' });
        return await page(request, url);
      } catch (e) {
        console.error(request.method + ' ' + url.pathname + ': ' + (e && e.stack || e));   // read with: node tools/live.mjs tail
        return text(503, 'The site cannot show this page just now. Try again in a minute.\n', undefined, { 'retry-after': '60' });
      }
    },
    expire
  };
  return site;
}
