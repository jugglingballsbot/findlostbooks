import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { loadData } from '../lib/store.mjs';
import { searchIndex } from '../lib/search-index.mjs';
import { BOOK, ROOT } from './helpers.mjs';

const fixture = () => loadData(path.join(ROOT, 'test', 'data')).books[BOOK];
const get = (docs, id) => docs.find(d => d.id === id);

test('the public search covers the book, leads, all entries and letters once at their own addresses', () => {
  const b = fixture();
  const docs = searchIndex(b, []);
  assert.equal(new Set(docs.map(d => d.href)).size, 1 + b.leads.length + b.entries.length + b.letters.length);
  assert.equal(get(docs, '').title, b.book.title);
  assert.equal(get(docs, 'L-01').href, '/' + BOOK + '/leads/peacock-papers/');
  assert.match(get(docs, 'L-01').text, /Read the catalogues of Peacock’s estate sales/);
  assert.equal(get(docs, 'F-01').href, '/' + BOOK + '/ledger/F-01/');
  assert.match(get(docs, 'F-01').text, /lot 673/);
  assert.match(get(docs, 'F-01').text, /pence column/);
  assert.equal(get(docs, 'D-01').status, 'Not found');
  assert.equal(get(docs, 'D-04').status, 'Not found so far');
  assert.notEqual(get(docs, 'D-01').title, get(docs, 'D-02').title);
  assert.equal(get(docs, 'W-01').status, 'Draft');
  assert.match(get(docs, 'W-01').text, /finding list/);
});

test('the search preserves witnesses, page uncertainty and the Edinburgh shelfmarks', () => {
  const b = fixture();
  b.leads.find(l => l.id === 'L-07').collations = [{
    mark: '3.68', rows: [{ title: 'A vision', modern: '3.68(1)', reading: '3/68.1.' }]
  }];
  const row = { page: 75, reference: 'I.75?', anchor: '#revirg-2015', word: 'Revirginize', quotation: 'Where that cosmetic', label: 'Online only' };
  const slip = { ...row, reference: 'I.75', anchor: '#another-witness', label: 'Reading slip' };
  const docs = searchIndex(b, [row, slip, row]);
  const q = docs.filter(d => d.kind === 'quotation');
  assert.equal(q.length, 2);
  assert.equal(q[0].href, '/' + BOOK + '/concordance/#revirg-2015');
  assert.equal(q[0].id, 'I.75?');
  assert.match(q[0].text, /Page 75\?/);
  assert.equal(q[1].status, 'Reading slip');
  const volumes = docs.find(d => d.href.endsWith('#edinburgh'));
  assert.match(volumes.text, /A vision · 3\.68\(1\) · 3\/68\.1\./);
});

test('dates describe the archive action and retain the precision of the public record', () => {
  const book = fixture();
  book.leads[0].opened = '2026-11';
  book.leads[1].opened = null;
  book.leads[1].posted = '2026-12-02';
  const docs = searchIndex(book, [{
    reference: 'I.5', anchor: '#unshooned', word: 'Un-', label: 'Print only',
    checked: '2026-12-12', work_year: 1852
  }]);
  assert.equal(get(docs, book.leads[0].id).date, '2026-11');
  assert.equal(get(docs, book.leads[0].id).dateLabel, 'Opened Nov 2026');
  assert.equal(get(docs, book.leads[1].id).dateLabel, 'Proposed 2 Dec 2026');
  assert.equal(get(docs, 'F-01').dateLabel, 'Posted 10 Dec 2026');
  assert.equal(get(docs, 'W-01').dateLabel, 'Written 10 Dec 2026');
  assert.equal(get(docs, 'I.5').dateLabel, 'Checked 12 Dec 2026');
  assert.equal(get(docs, '').date, undefined);
});

test('new notes, disputes and corrections appear without leaking unrelated fields or private replies', () => {
  const b = fixture();
  const e = b.entries.find(e => e.id === 'F-01');
  const secret = 'do-not-index';
  e.account = e.name = e.internal = secret;
  e.struck = { reason: secret };
  e.image = { file: 'catalogue.jpg', alt: 'A catalogue page', internal: secret };
  e.image_note = secret;
  e.readings = [{ account: secret, name: secret, agrees: false, read_at: 'Register 5', note: 'Possible variant' }];
  e.editorial_note = { text: 'Compare the manuscript', internal: secret };
  b.letters[0].reply = secret;
  b.asked[0].email = secret;
  b.holds.push({ lead: 'L-01', note: secret });
  const docs = searchIndex(b, []);
  const item = get(docs, e.id);
  assert.match(item.text, /Register 5\nPossible variant/);
  assert.match(item.text, /Compare the manuscript/);
  assert.match(item.text, /A catalogue page/);
  assert.match(item.status, /Readers differ/);
  assert.ok(!JSON.stringify(docs).includes(secret));
  e.status = 'struck';
  e.struck = { reason: 'Mistaken identity' };
  const revised = get(searchIndex(b, []), e.id);
  assert.equal(revised.status, 'Struck out');
  assert.ok(revised.text.startsWith('Mistaken identity'));
});
