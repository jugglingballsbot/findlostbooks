import test from 'node:test';
import assert from 'node:assert/strict';
import { prepare, find, excerpt, ranges, sortRecords } from '../site/static/assets/search-match.js';

const example = (kind, id, title, text, status = '') => ({ kind, id, title, text, status });
const records = [
  example('dead_end', 'D-43', 'A possible link to lot 673', 'Lot 673. An inconclusive search.'),
  example('finding', 'F-01', 'A copy sold in London', 'A copy was lot 673 in the sale.'),
  example('finding', 'F-41', 'The manuscript', 'London.\nSee GB 2156 TSC/E/09/01/03 for titles L–P.', 'Unverified'),
  example('letter', 'W-07', 'Stationers’ Company', 'Could you check F-41?'),
  example('page', '', 'What is on reel 19?', 'Two indexes.'),
  example('quotation', 'I.32', 'Tribunal (tribunalled)', 'He weds the weaker cause, Holds sternly up as he lays down the laws.'),
  example('lead', 'L-09', 'Félix Grélot', 'Search for the Œuvres in the Hôtel Drouot catalogue.')
];
const index = prepare(records);
const ids = q => find(index, q).hits.map(hit => hit.id);

test('sort complete result sets, keeping undated pages last and month precision in both directions', () => {
  const input = [undefined, '2026-11', '2026-12-01', '2026-11-25', '2026-12', '2025-12-01']
    .map((date, n) => ({ date, n }));
  const sorted = key => sortRecords(input, key).map(r => r.n);
  assert.deepEqual(sorted('newest'), [2, 4, 3, 1, 5, 0]);
  assert.deepEqual(sorted('oldest'), [5, 3, 1, 2, 4, 0]);
  assert.deepEqual(sorted(''), [0, 1, 2, 3, 4, 5]);
});

test('title ordering treats accented letters naturally and compares numbers numerically', () => {
  const input = ['Zulu', 'Émile', 'Books 10', 'books 2', 'Apple'].map(title => ({ title }));
  const titles = ['Apple', 'books 2', 'Books 10', 'Émile', 'Zulu'];
  assert.deepEqual(sortRecords(input, 'az').map(d => d.title), titles);
  assert.deepEqual(sortRecords(input, 'za').map(d => d.title), titles.reverse());
});

test('number order compares record IDs and page references naturally, with blanks last', () => {
  const input = ['F-100', 'I.32', '', 'F-09', 'No page', 'I.5', 'F-10'].map(id => ({ id }));
  assert.deepEqual(sortRecords(input, 'number').map(d => d.id),
    ['F-09', 'F-10', 'F-100', 'I.5', 'I.32', '', 'No page']);
  const hits = find(index, 'lot 673').hits;
  assert.deepEqual(sortRecords(hits, 'number').map(d => d.id), ['D-43', 'F-01']);
  assert.deepEqual(hits.map(d => d.id), ['F-01', 'D-43']);
});

test('search respects IDs, lots and catalogue punctuation, prioritising the actual record', () => {
  for (const q of ['F41', 'F-41', 'f 41', 'f‑41']) assert.deepEqual(ids(q), ['F-41', 'W-07']);
  assert.equal(ids('F1')[0], 'F-01');
  assert.equal(ids('TSC/E/09/01/03')[0], 'F-41');
  assert.equal(ids('lot 673')[0], 'F-01');
  assert.deepEqual(ids('lot 67'), []);
  assert.deepEqual(ids('I.32'), ['I.32']);
  assert.deepEqual(ids('Stationers Company'), ['W-07']);
  assert.deepEqual(ids('F-41 london'), ['F-41']);
  assert.equal(ids('Unverified')[0], 'F-41');
});

test('partial words, independent terms, quoted phrases and punctuation-only text', () => {
  assert.deepEqual(ids('grél hotel felix'), ['L-09']);
  assert.deepEqual(ids('“weaker cause”'), ['I.32']);
  assert.deepEqual(ids('cause judge'), []);
  assert.deepEqual(ids('laws "weaker cause"'), ['I.32']);
  assert.deepEqual(ids('"cause weaker"'), []);
  assert.equal(ids(' ').length, records.length);
  assert.deepEqual(ids('.*['), []);
  assert.deepEqual(ids('<img src=x>'), []);
});

test('the excerpt starts near matching words and keeps original spelling and punctuation', () => {
  const terms = find(index, 'Oeuvres').terms;
  const line = excerpt(records.at(-1), terms);
  const [a, b] = ranges(line, terms)[0];
  assert.equal(line.slice(a, b), 'Œuvres');
  const term = find(index, '"Félix Grélot"').terms;
  const title = 'École · Fe\u0301lix Grélot';
  const [x, y] = ranges(title, term)[0];
  assert.equal(title.slice(x, y), 'Fe\u0301lix Grélot');
  assert.match(excerpt({ ...records[1], text: 'An introduction\n' + 'words '.repeat(200) + 'reel 19' }, find(index, 'reel 19').terms), /^….*reel 19$/);
});
