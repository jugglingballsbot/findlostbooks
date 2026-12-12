// The reader, tried against a small server on this machine. It never opens a real site here.

import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import zlib from 'node:zlib';
import { isPublic, refusal, open, readSource, withCheck, holds, squash, wordsOf, LIMITS } from '../lib/reader.mjs';

const RS = String.fromCodePoint(0x2019), LD = String.fromCodePoint(0x201C), RD = String.fromCodePoint(0x201D), NB = String.fromCodePoint(0xA0);
const QUOTE = 'OED' + RS + 's earliest evidence for goalward is from 1852, in Meanderings of Memory.';
const PAGE = '<!doctype html><html><head><title>goalward</title><script>var x = "OED\'s earliest evidence for nothing";</script></head><body>' +
  '<h1>goalward, <abbr>adj.</abbr></h1><p>OED&rsquo;s earliest&nbsp;evidence for <a href="/x">goal<b>ward</b></a> is from 1852,\n   in <i>Meanderings of Memory</i>.</p><!-- OED hidden words --></body></html>';

let server, base;
test.before(async () => {
  server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    const html = (body, extra = {}) => { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', ...extra }); res.end(body); };
    if (u.pathname === '/page') return html(PAGE);
    if (u.pathname === '/other') return html('<p>Nothing about that word here.</p>');
    if (u.pathname === '/gzip') { res.writeHead(200, { 'content-type': 'text/html', 'content-encoding': 'gzip' }); return res.end(zlib.gzipSync(PAGE)); }
    if (u.pathname === '/latin1') { res.writeHead(200, { 'content-type': 'text/html; charset=iso-8859-1' }); return res.end(Buffer.from('<p>caf\xe9 de la paix</p>', 'latin1')); }
    if (u.pathname === '/plain') { res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' }); return res.end('673  Meanderings of Memory, by Nightlark . 1852'); }
    if (u.pathname === '/pdf') { res.writeHead(200, { 'content-type': 'application/pdf' }); return res.end('%PDF-1.4'); }
    if (u.pathname === '/signin') { res.writeHead(403, { 'content-type': 'text/html' }); return res.end('no'); }
    if (u.pathname === '/gone') { res.writeHead(404, { 'content-type': 'text/html' }); return res.end('no'); }
    if (u.pathname === '/moved') { res.writeHead(302, { location: '/page' }); return res.end(); }
    if (u.pathname === '/loop') { res.writeHead(302, { location: '/loop' }); return res.end(); }
    if (u.pathname === '/away') { res.writeHead(302, { location: 'ftp://example.org/x' }); return res.end(); }
    if (u.pathname === '/big') { res.writeHead(200, { 'content-type': 'text/html' }); res.write('<p>start</p>'); const pad = Buffer.alloc(1024 * 1024, 0x20); for (let i = 0; i < 6; i++) res.write(pad); return res.end('<p>' + PAGE + '</p>'); }
    if (u.pathname === '/slow') return;           // never answers
    res.writeHead(404); res.end();
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = 'http://127.0.0.1:' + server.address().port;
});
test.after(() => { server.closeAllConnections(); server.close(); });

test('only machines on the open internet count as public', () => {
  for (const a of ['93.184.216.34', '8.8.8.8', '2606:2800:220:1:248:1893:25c8:1946', '2a00:1450:4001:81b::200e']) assert.equal(isPublic(a), true, a);
  for (const a of ['127.0.0.1', '10.1.2.3', '172.16.0.9', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255',
    '::1', '::', 'fe80::1', 'fc00::1', 'fd12:3456::1', 'ff02::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:10.0.0.1', '64:ff9b::7f00:1', '2001:db8::1', '2002:7f00:1::1', '2001::1', 'not an address', '']) assert.equal(isPublic(a), false, a);
});

test('addresses the reader will not open', () => {
  assert.equal(refusal('https://www.oed.com/dictionary/goalward_adj'), null);
  assert.equal(refusal('http://example.org/'), null);
  assert.equal(refusal('http://library.example/'), 'it is not on the open internet');
  assert.match(refusal('ftp://example.org/x'), /not an http/);
  assert.match(refusal('https://user:pw@www.oed.com/'), /user name/);
  assert.match(refusal('https://www.oed.com:8443/'), /port/);
  for (const u of ['http://localhost/', 'http://127.0.0.1/', 'http://[::1]/', 'http://169.254.169.254/latest/meta-data/', 'http://10.0.0.5/', 'http://intranet/', 'http://printer.local/', 'http://db.internal/', 'http://2130706433/', 'http://0x7f.1/']) {
    assert.equal(refusal(u), 'it is not on the open internet', u);
  }
  assert.equal(refusal('http://127.0.0.1:8080/', { local: true }), null);
});

test('the words are found whatever the markup, the spacing and the kind of quotation mark', () => {
  assert.equal(holds(PAGE, 'text/html', QUOTE), true);
  assert.equal(holds(PAGE, 'text/html', "OED's  earliest evidence for goalward is from 1852, in\nMeanderings of Memory."), true);
  assert.equal(holds(PAGE, 'text/html', 'OED' + RS + 's earliest evidence for goalward is from 1853'), false);
  assert.equal(holds(PAGE, 'text/html', 'oed' + RS + 's earliest evidence'), false, 'capitals count');
  assert.equal(holds(PAGE, 'text/html', 'earliest evidence for nothing'), false, 'what is inside a script is not on the page');
  assert.equal(holds(PAGE, 'text/html', 'hidden words'), false, 'nor is a comment');
  assert.equal(holds('<p>one</p><p>two</p>', 'text/html', 'one two'), true);
  assert.equal(holds('<td>1852</td><td>in</td>', 'text/html', '1852 in'), true);
  assert.equal(holds('a ' + LD + 'Holmes' + RD + NB + 'here', 'text/plain', '"Holmes" here'), true);
  assert.equal(holds(PAGE, 'text/html', '   '), false);
  assert.equal(squash('a — b'), 'a - b');
  assert.equal(wordsOf('x &amp; y &#233; &#x153; &unknown; &shy;z').trim(), 'x & y ' + String.fromCodePoint(0xE9) + ' ' + String.fromCodePoint(0x153) + ' &unknown; z');
});

test('a page on this machine is refused unless the test says so', async () => {
  const r = await readSource({ source: 'See ' + base + '/page', quote: QUOTE });
  assert.equal(r.result, 'unreadable');
  assert.match(r.why, /port|open internet/);
});

test('found, not found and unreadable', async () => {
  const now = new Date('2026-12-11T10:00:00Z');
  const read = (path, quote = QUOTE, ms) => readSource({ source: 'The page, ' + base + path + ', read today.', quote }, { now, local: true, ms });
  assert.deepEqual(await read('/page'), { date: '2026-12-11', url: base + '/page', result: 'found' });
  assert.deepEqual(await read('/other'), { date: '2026-12-11', url: base + '/other', result: 'not_found' });
  assert.equal((await read('/gzip')).result, 'found');
  assert.equal((await read('/moved')).result, 'found');
  assert.equal((await read('/latin1', 'caf' + String.fromCodePoint(0xE9) + ' de la paix')).result, 'found');
  assert.equal((await read('/plain', '673 Meanderings of Memory, by Nightlark . 1852')).result, 'found');
  for (const [path, why] of [['/pdf', /not a page of text \(application\/pdf\)/], ['/signin', /sign-in/], ['/gone', /answered 404/], ['/loop', /circles/], ['/away', /will not open/]]) {
    const r = await read(path);
    assert.equal(r.result, 'unreadable', path);
    assert.match(r.why, why, path);
  }
  const slow = await read('/slow', QUOTE, 300);
  assert.equal(slow.result, 'unreadable');
  assert.match(slow.why, /too long to answer/);
  const big = await read('/big');
  assert.equal(big.result, 'unreadable');
  assert.match(big.why, /too long to read whole/);
});

test('a source with no address gives the reader nothing to do', async () => {
  assert.equal(await readSource({ source: 'Sotheby & Wilkinson, sale catalogue of 13 February 1854, p. 43.', quote: 'x' }), null);
});

test('of several addresses the first that holds the words wins, and no more than three are tried', async () => {
  const seen = [];
  const opener = async (url) => { seen.push(url); return url.endsWith('/c') ? { text: 'the words', kind: 'text/plain' } : url.endsWith('/a') ? { error: 'the page answered 500' } : { text: 'other', kind: 'text/plain' }; };
  const r = await readSource({ source: 'https://a.example.org/a https://a.example.org/b https://a.example.org/c https://a.example.org/d', quote: 'the words' }, { open: opener });
  assert.equal(r.result, 'found'); assert.equal(r.url, 'https://a.example.org/c');
  assert.equal(seen.length, 3);
  const r2 = await readSource({ source: 'https://a.example.org/a https://a.example.org/b', quote: 'the words' }, { open: opener });
  assert.equal(r2.result, 'not_found', 'a page that was read counts for more than one that was not');
  assert.equal(LIMITS.addresses, 3);
});

test('found words lift an Unverified entry to Checked, and nothing else', () => {
  const found = { date: '2026-12-11', url: 'https://x.example.org/', result: 'found' };
  assert.equal(withCheck({ id: 'F-09', status: 'unverified' }, found).status, 'checked');
  assert.equal(withCheck({ id: 'F-09', status: 'confirmed' }, found).status, 'confirmed');
  assert.equal(withCheck({ id: 'F-09', status: 'struck' }, found).status, 'struck');
  assert.equal(withCheck({ id: 'F-09', status: 'unverified' }, { ...found, result: 'not_found' }).status, 'unverified');
  assert.deepEqual(withCheck({ id: 'F-09', status: 'unverified' }, null), { id: 'F-09', status: 'unverified' });
});
