import { test } from 'node:test';
import assert from 'node:assert/strict';
import { accessHref, barriers, helpQueue } from '../lib/help.mjs';
import { helpPage, joinPage } from '../lib/view.mjs';
import { loadData } from '../lib/store.mjs';
import { checkRecord } from '../lib/check.mjs';

const slug = 'meanderings-of-memory';
const request = (id, unread, changes = {}) => ({
  id, book: slug, kind: 'dead_end', status: 'unverified', result: 'not found so far',
  posted: '2026-12-12', where: 'Catalogue https://example.org/book?id=34&page=24.',
  how: 'The catalogue stopped at the viewer.', searched_for: 'Check the margin of lot 325.',
  unread, ...changes
});
const book = (...entries) => ({ slug, entries, leads: [], book: { title: 'Meanderings of Memory' } });

test('all five barrier labels round trip through a standard dead end', () => {
  assert.equal(barriers.length, 5);
  for (const { id, prefix } of barriers) {
    const { book: b, kind, where, how, searched_for, unread } = request('D-101', prefix + ' Page 24.');
    const res = checkRecord({ book: b, kind, where, how, searched_for, unread, by: 'by hand', nothing_private: true, licence: 'CC BY 4.0' }, { door: 'desk' });
    assert.deepEqual(res.reasons, []);
    const [t] = helpQueue(book(request('D-101', unread)));
    assert.equal(t.category, id);
    assert.equal(t.url, 'https://example.org/book?id=34&page=24');
    assert.equal(t.host, 'example.org');
    assert.equal(t.entryHref, '/' + slug + '/ledger/D-101/');
    assert.equal(t.submitHref, '/' + slug + '/join/?kind=finding&help=D-101#form');
    assert.equal(t.emptyHref, '/' + slug + '/join/?kind=dead_end&help=D-101#form');
  }
});

test('an HTTP error is not a CAPTCHA, and partial checks, struck or resolved records stay out', () => {
  const b = book(
    request('D-05', 'Eight lots.'), // unrelated fixture with the same ID as a historical record
    request('D-102', 'HTTP 429 on two pages.'),
    request('D-103', 'The listing is behind a CAPTCHA: needs a person'),
    request('D-104', 'No CAPTCHA required.'),
    request('D-105', 'CAPTCHA required.', { status: 'struck' }),
    request('D-106', 'Login required.', { access_resolved: true }),
    request('D-107', '', { how: 'HTTP 403 on one URL, but all pages read in the archive.' }),
    request('D-108', 'OCR is incomplete.')
  );
  assert.deepEqual(helpQueue(b).map(t => [t.id, t.category]), [['D-103','captcha'],['D-102','technical']]);
  assert.equal(helpPage(b, { open: true, paused: true }).posting, false);
  assert.equal(helpPage(b, { open: false }).posting, false);
  assert.equal(helpPage(b, { open: true }).posting, true);
});

test('only public web references become links and shelfmarks work without URLs', () => {
  for (const where of ['Bodleian, MS 504', 'javascript:alert(1)', 'https://bad:pass@example.org/']) {
    const [t] = helpQueue(book(request('D-105', 'Reading room only.', { where })));
    assert.equal(t.url, '');
    assert.equal(t.shelfOnly, true);
  }
});

test('a reply points back to the original request, without opening a duplicate', () => {
  const source = 'Follow-up to D-141. Example library, MS 504';
  const follow = request('D-142', 'Technical issue.', { where: source });
  const b = book(request('D-141', 'Login required.'), follow,
    { kind: 'finding', id: 'F-61', source, status: 'unverified' },
    request('D-143', 'Login required.', { where: source, status: 'struck' }));
  const tasks = helpQueue(b);
  assert.equal(tasks.length, 1);
  assert.equal(accessHref(b, follow), '/' + slug + '/help/#D-141');
  assert.deepEqual(tasks[0].replies.map(r => r.id), ['D-142', 'F-61']);
});

test('the Join form receives original citations and questions, without identity or private fields', () => {
  const b = loadData('data').books[slug];
  const asks = helpQueue(b);
  const seed = joinPage(b, { open: true, now: new Date() }).data.help;
  assert.deepEqual(seed.map(s => s.id), asks.map(t => t.id));
  for (const s of seed) {
    assert.deepEqual(Object.keys(s).sort(), ['href','id','lead','question','source','task','title']);
    assert.ok(s.href.endsWith('/help/#' + s.id));
    assert.ok(s.question && s.source);
  }
});
