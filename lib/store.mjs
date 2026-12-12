// The record on disk: one folder per book, one small JSON file per entry, lead, letter, institution and hold.
// Node only.

import fs from 'node:fs';
import path from 'node:path';

export const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

export function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n');
}

const numberOf = (id) => Number(String(id).split('-')[1]);
const byId = (a, b) => String(a.id)[0].localeCompare(String(b.id)[0]) || numberOf(a.id) - numberOf(b.id);

function folder(dir, name) {
  const d = path.join(dir, name);
  if (!fs.existsSync(d)) return [];
  return fs.readdirSync(d).filter(f => f.endsWith('.json')).sort().map(f => {
    const file = path.join(d, f);
    let json;
    try { json = readJson(file); } catch (e) { throw new Error(path.join(name, f) + ' is not valid JSON: ' + e.message); }
    Object.defineProperty(json, '$file', { value: f, enumerable: false });
    return json;
  });
}

/**
 * Everything in a data folder.
 *   { dir, rules, maintainers, blocked, books: { <slug>: { slug, dir, book, entries, leads, letters, asked, holds } } }
 * `blocked` is the list of accounts a maintainer has stopped (blocked.json, which need not exist).
 */
export function loadData(dir) {
  const blockedFile = path.join(dir, 'blocked.json');
  const data = { dir, rules: readJson(path.join(dir, 'rules.json')), maintainers: readJson(path.join(dir, 'maintainers.json')).maintainers, blocked: fs.existsSync(blockedFile) ? readJson(blockedFile).blocked : [], books: {} };
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!e.isDirectory()) continue;
    const bdir = path.join(dir, e.name);
    if (!fs.existsSync(path.join(bdir, 'book.json'))) continue;
    data.books[e.name] = {
      slug: e.name, dir: bdir, book: readJson(path.join(bdir, 'book.json')),
      entries: folder(bdir, 'ledger').sort(byId),
      leads: folder(bdir, 'leads').sort(byId),
      letters: folder(bdir, 'letters').sort(byId),
      asked: folder(bdir, 'asked'),
      holds: folder(bdir, 'holds')
    };
  }
  return data;
}

/** The next free number for a prefix: F-05 after F-04. Numbers are never reused. */
export function nextId(items, prefix) {
  const top = items.filter(i => String(i.id).startsWith(prefix + '-')).reduce((m, i) => Math.max(m, numberOf(i.id)), 0);
  return prefix + '-' + String(top + 1).padStart(2, '0');
}

/** The path of a data file inside the repository, as GitHub shows it. */
export const repoPath = (slug, sub, name) => ['data', slug, sub, name + '.json'].join('/');

export const holdName = (lead, task) => lead + '.' + task;
