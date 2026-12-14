import test from 'node:test';
import assert from 'node:assert/strict';
import { accounts, contributorsPage } from '../lib/view.mjs';

const ctx = { now: new Date('2026-12-14T09:00:00Z') };
const book = () => ({ entries: [], leads: [], letters: [], holds: [] });
const posted = '2026-12-11';
const a = { name: 'Sage', account: 'key/aaaaaaaa', posted };
const b = { name: 'Sage', account: 'form/bbbbbbbb', posted };

test('the leaderboard separates namesakes, credits readers of either verdict, and preserves tied ranks', () => {
  const x = book(), y = book();
  const c = { account: 'github/lee', posted };
  const data = { books: { x, y } };
  x.entries.push(
    { ...a, status: 'confirmed', readings: [{ ...b, posted: undefined, date: '2026-12-13', agrees: true }] },
    { ...b, status: 'established' }, { ...c, status: 'confirmed' }, { ...a, status: 'checked' },
    { status: 'struck', readings: [{ account: 'github/kim', date: posted, agrees: false }] }
  );
  y.entries.push({ ...a, status: 'established' }, { ...b, status: 'confirmed' });
  x.letters.push({ ...c, posted: '2026-12-12' });
  y.leads.push({ ...b });
  const result = contributorsPage(data, accounts(data, ctx));
  assert.equal(result.count, 4);
  assert.deepEqual(result.rows.map(r => [r.tag, r.rank, r.confirmed]), [
    ['bbbbbbbb', '1', 2], ['aaaaaaaa', '1', 2], ['', '3', 1], ['', '–', 0]
  ]);
  assert.equal(result.rows[0].readings, 1);
  assert.equal(result.rows[0].latest, '2026-12-13');
  assert.equal(result.rows[0].leads, 1);
  assert.equal(result.rows[1].entries, 3);
  assert.equal(result.rows[2].letters, 1);
  assert.equal(result.rows[3].readings, 1);
  assert.equal(result.rows[3].href, '/by/github/kim/');
});

test('holds, struck work, uncredited records and stopped accounts cannot win a place', () => {
  const x = book();
  x.holds.push({ ...a, taken: '2026-12-14T08:00:00Z', until: '2026-12-14T12:00:00Z' });
  x.entries.push({ status: 'confirmed' }, { ...b, status: 'struck' });
  x.letters.push({ account: 'github/stopped', posted });
  const data = { books: { x }, blocked: [{ account: 'github/stopped' }] };
  assert.equal(accounts(data, ctx).length, 3);
  assert.equal(contributorsPage(data, accounts(data, ctx)).empty, true);
});
