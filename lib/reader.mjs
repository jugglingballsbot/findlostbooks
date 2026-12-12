// The site's own reader.
//
// When a finding gives a page on the open web as its source, the reader opens that page once and looks for
// the quoted words. If they are there, the entry is Checked. If they are not, or the page cannot be read
// (a sign-in, a PDF, a page that is drawn by a script), the entry stays Unverified and waits for a person.
//
// The address comes from a stranger, so the reader is careful where it goes: http and https only, the
// usual ports only, never a machine on a private network or this one, a few redirects at most (each one
// checked the same way), a time limit, a size limit, and text pages only. It runs nothing it reads.
//
// Node only.

import http from 'node:http';
import https from 'node:https';
import dns from 'node:dns';
import net from 'node:net';
import zlib from 'node:zlib';
import { addresses } from './text.mjs';

export const LIMITS = { bytes: 5 * 1000 * 1000, ms: 15000, redirects: 5, addresses: 3 };
const TYPES = ['text/html', 'application/xhtml+xml', 'text/plain'];
/** How the reader names itself to the sites it opens. */
export const READER_NAME = 'findlostbooks-reader/1 (+https://findlostbooks.com/how-it-works/)';

// ---------------------------------------------------------------- where it may go

const closed = new net.BlockList();
for (const [range, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]
]) closed.addSubnet(range, bits, 'ipv4');
for (const [range, bits] of [
  ['::', 128], ['::1', 128], ['64:ff9b::', 96], ['64:ff9b:1::', 48], ['100::', 64], ['2001::', 23], ['2001:db8::', 32],
  ['2002::', 16], ['fc00::', 7], ['fe80::', 10], ['fec0::', 10], ['ff00::', 8]
]) closed.addSubnet(range, bits, 'ipv6');

/** Is this a machine on the open internet? (Not this one, not a private network, not a cloud's own service address.) */
export function isPublic(address) {
  const family = net.isIP(address);
  if (family === 4) return !closed.check(address, 'ipv4');
  if (family !== 6) return false;
  // An IPv4 address written as IPv6 is judged as the IPv4 address it is.
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address) || /^::(\d+\.\d+\.\d+\.\d+)$/.exec(address);
  if (mapped) return isPublic(mapped[1]);
  const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(address);
  if (hex) { const a = parseInt(hex[1], 16), b = parseInt(hex[2], 16); return isPublic([a >> 8, a & 255, b >> 8, b & 255].join('.')); }
  if (closed.check(address, 'ipv6')) return false;
  // What is left must be an ordinary address of the internet (2000::/3).
  const first = parseInt(address.split(':')[0] || '0', 16);
  return first >= 0x2000 && first <= 0x3fff;
}

/** Why the reader will not open an address, or null if it will. */
export function refusal(url, { local = false } = {}) {
  let u;
  try { u = new URL(url); } catch { return 'it is not an address'; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return 'it is not an http or https address';
  if (u.username || u.password) return 'it carries a user name or password';
  if (local) return null;
  if (u.port) return 'it names a port of its own';
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(host)) return isPublic(host) ? null : 'it is not on the open internet';
  if (!host.includes('.') || /\.(?:local|localhost|internal|lan|home|corp|test|invalid|example)$/i.test(host)) return 'it is not on the open internet';
  return null;
}

// The name is looked up here, and the connection is made to the very address that was judged.
function carefulLookup(local) {
  return (hostname, options, callback) => {
    if (typeof options === 'function') { callback = options; options = {}; }
    dns.lookup(hostname, { all: true, family: options && options.family ? options.family : 0 }, (err, list) => {
      if (err) return callback(err);
      const ok = local ? list : list.filter(a => isPublic(a.address));
      if (!ok.length || (!local && ok.length !== list.length)) { const e = new Error('not on the open internet'); e.code = 'ECLOSED'; return callback(e); }
      if (options && options.all) return callback(null, ok);
      callback(null, ok[0].address, ok[0].family);
    });
  };
}

// ---------------------------------------------------------------- opening a page

function getOnce(url, { local, deadline }) {
  return new Promise((resolve) => {
    const u = new URL(url);
    const lib = u.protocol === 'https:' ? https : http;
    let settled = false, req, timer;
    const done = (v) => { if (settled) return; settled = true; clearTimeout(timer); if (req) req.destroy(); resolve(v); };
    const left = deadline - Date.now();
    if (left <= 0) return done({ error: 'it took too long to answer' });
    timer = setTimeout(() => done({ error: 'it took too long to answer' }), left);
    req = lib.request(u, {
      method: 'GET', lookup: carefulLookup(local), agent: false,
      headers: { 'user-agent': READER_NAME, accept: 'text/html,application/xhtml+xml,text/plain;q=0.9', 'accept-encoding': 'gzip, deflate, br', 'accept-language': 'en' }
    }, (res) => {
      const status = res.statusCode || 0;
      if ([301, 302, 303, 307, 308].includes(status)) { res.resume(); return done({ redirect: res.headers.location || '' }); }
      if (status !== 200) { res.resume(); return done({ error: status === 401 || status === 403 ? 'the page asks for a sign-in or refuses readers that are not people (it answered ' + status + ')' : 'the page answered ' + status }); }
      const type = String(res.headers['content-type'] || '').toLowerCase();
      const kind = type.split(';')[0].trim();
      if (!TYPES.includes(kind)) { res.resume(); return done({ error: 'it is not a page of text (' + (kind || 'no type given').slice(0, 60) + ')' }); }
      const enc = String(res.headers['content-encoding'] || '').toLowerCase().trim();
      let stream = res;
      if (enc === 'gzip' || enc === 'x-gzip') stream = res.pipe(zlib.createGunzip());
      else if (enc === 'deflate') stream = res.pipe(zlib.createInflate());
      else if (enc === 'br') stream = res.pipe(zlib.createBrotliDecompress());
      else if (enc && enc !== 'identity') { res.resume(); return done({ error: 'it is packed in a way the reader does not know' }); }
      const chunks = []; let size = 0, cut = false;
      stream.on('data', (c) => {
        if (cut) return;
        size += c.length;
        if (size > LIMITS.bytes) { cut = true; chunks.push(c.subarray(0, c.length - (size - LIMITS.bytes))); done({ type, kind, bytes: Buffer.concat(chunks), cut: true }); return; }
        chunks.push(c);
      });
      stream.on('end', () => done({ type, kind, bytes: Buffer.concat(chunks), cut: false }));
      stream.on('error', () => done({ error: 'it could not be unpacked' }));
      res.on('error', () => done({ error: 'the connection broke' }));
    });
    req.on('error', (e) => done({ error: e && e.code === 'ECLOSED' ? 'it is not on the open internet' : e && e.code === 'ENOTFOUND' ? 'there is no such site' : 'the site could not be reached' }));
    req.end();
  });
}

/** Open an address, following a few redirects. Returns { text, kind, cut } or { error }. */
export async function open(url, { local = false, ms = LIMITS.ms } = {}) {
  const deadline = Date.now() + ms;
  let at = url;
  for (let hop = 0; hop <= LIMITS.redirects; hop++) {
    const no = refusal(at, { local });
    if (no) return { error: hop ? 'it sends the reader on to an address the reader will not open' : no };
    const r = await getOnce(at, { local, deadline });
    if (r.error) return r;
    if (r.redirect !== undefined) {
      try { at = new URL(r.redirect, at).href; } catch { return { error: 'it sends the reader on to nowhere' }; }
      continue;
    }
    return { text: decode(r.bytes, r.type), kind: r.kind, cut: r.cut };
  }
  return { error: 'it sends the reader round in circles' };
}

function decode(bytes, type) {
  let label = (/charset\s*=\s*"?([\w.:-]+)/i.exec(type) || [])[1];
  if (!label) label = (/<meta[^>]+charset\s*=\s*["']?([\w.:-]+)/i.exec(bytes.subarray(0, 4096).toString('latin1')) || [])[1];
  try { return new TextDecoder(label || 'utf-8').decode(bytes); } catch { return new TextDecoder('utf-8').decode(bytes); }
}

// ---------------------------------------------------------------- reading it

// Characters are named by number, so that this file holds nothing that cannot be seen.
const NAMED = { amp: 0x26, lt: 0x3C, gt: 0x3E, quot: 0x22, apos: 0x27, nbsp: 0x20, ensp: 0x20, emsp: 0x20, thinsp: 0x20, shy: 0, ndash: 0x2013, mdash: 0x2014, lsquo: 0x2018, rsquo: 0x2019, ldquo: 0x201C, rdquo: 0x201D, hellip: 0x2026, middot: 0xB7, eacute: 0xE9, egrave: 0xE8, aelig: 0xE6, AElig: 0xC6, oelig: 0x153, pound: 0xA3, sect: 0xA7, copy: 0xA9, deg: 0xB0, frac12: 0xBD, times: 0xD7 };
const cls = (...ranges) => new RegExp('[' + ranges.map(r => (Array.isArray(r) ? r : [r]).map(n => '\\u{' + n.toString(16) + '}').join('-')).join('') + ']', 'gu');
const UNSEEN = cls(0xAD, [0x200B, 0x200D], 0x2060, 0xFEFF);
const SINGLE = cls([0x2018, 0x201B], 0x2032, 0x60, 0xB4);
const DOUBLE = cls([0x201C, 0x201F], 0x2033, 0xAB, 0xBB);
const DASH = cls([0x2010, 0x2015], 0x2212);
const INLINE = 'a|abbr|acronym|b|bdi|bdo|big|cite|code|data|del|dfn|em|font|i|ins|kbd|mark|nobr|q|s|samp|small|span|strike|strong|sub|sup|time|tt|u|var|wbr';

function entities(s) {
  return s.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z][a-z0-9]{1,30});/gi, (whole, name) => {
    if (name[0] === '#') {
      const n = name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
      try { return n > 0 && n <= 0x10FFFF ? String.fromCodePoint(n) : ' '; } catch { return ' '; }
    }
    if (!Object.prototype.hasOwnProperty.call(NAMED, name)) return whole;
    return NAMED[name] ? String.fromCodePoint(NAMED[name]) : '';
  });
}

/** The words of an HTML page, without its markup. `tight` joins what inline tags (italics, links) divide. */
export function wordsOf(html, { tight = true } = {}) {
  let s = String(html)
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|template|svg|head)\b[\s\S]*?<\/\1\s*>/gi, ' ');
  if (tight) s = s.replace(new RegExp('</?(?:' + INLINE + ')\\b[^>]*>', 'gi'), '');
  return entities(s.replace(/<[^>]*>/g, ' '));
}

/** Two texts are the same words if they differ only in spacing, in the kind of quotation mark, or in the kind of dash. */
export function squash(text) {
  return String(text || '')
    .normalize('NFKC')
    .replace(UNSEEN, '')
    .replace(SINGLE, "'")
    .replace(DOUBLE, '"')
    .replace(DASH, '-')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Are the quoted words in the page? */
export function holds(page, kind, quote) {
  const want = squash(quote);
  if (!want) return false;
  if (kind === 'text/plain') return squash(page).includes(want);
  return squash(wordsOf(page, { tight: true })).includes(want) || squash(wordsOf(page, { tight: false })).includes(want);
}

// ---------------------------------------------------------------- the check

const today = (now) => now.toISOString().slice(0, 10);

/**
 * Check one finding against its source.
 *   entry   { source, quote }
 *   opts    { now, local, ms, open }   `local` lets tests read from this machine; `open` replaces the network altogether
 * Returns null if the source gives no address (there is nothing for the reader to do), or
 *   { date, url, result: 'found' | 'not_found' | 'unreadable', why? }
 */
export async function readSource(entry, { now = new Date(), local = false, ms = LIMITS.ms, open: opener = open } = {}) {
  const list = addresses(entry.source).slice(0, LIMITS.addresses);
  if (!list.length) return null;
  let first = null;
  for (const url of list) {
    let page;
    try { page = await opener(url, { local, ms }); } catch { page = { error: 'the site could not be reached' }; }
    let r;
    if (page.error) r = { date: today(now), url, result: 'unreadable', why: page.error };
    else if (holds(page.text, page.kind, entry.quote)) return { date: today(now), url, result: 'found' };
    else if (page.cut) r = { date: today(now), url, result: 'unreadable', why: 'the page is too long to read whole, and the words are not in the part that was read' };
    else r = { date: today(now), url, result: 'not_found' };
    // Of several addresses, the answer kept is the most telling one: a page that was read counts for more than one that was not.
    if (!first || (first.result === 'unreadable' && r.result === 'not_found')) first = r;
  }
  return first;
}

/** The entry as it stands after a check: found words lift an Unverified entry to Checked. */
export function withCheck(entry, check) {
  if (!check) return entry;
  const next = { ...entry, check };
  if (check.result === 'found' && (!entry.status || entry.status === 'unverified')) next.status = 'checked';
  return next;
}
