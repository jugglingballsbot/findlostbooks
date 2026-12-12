// What the tests share. Every test works on a copy of the data in a temporary folder: nothing here writes to data/.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const BOOK = 'meanderings-of-memory';

/** The public half of a check that a person is there, as a test needs one: the key Cloudflare publishes for tests. No real site has it. */
export const CHECK_KEY = '1x00000000000000000000AA';

/**
 * A copy of the tests' own record (test/data, the starting set as it was on 12 December 2026, so that the tests
 * do not change as the real record in data/ grows) in a new temporary folder, with the search open unless told otherwise.
 * `desk` is the address of a front desk; with one, the rules also carry the key of the check (`checkKey`, or the test key).
 */
export function tempData({ open = true, desk = '', paused = false, checkKey = null } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'findlostbooks-test-'));
  fs.cpSync(path.join(ROOT, 'test', 'data'), dir, { recursive: true });
  const file = path.join(dir, 'rules.json');
  const rules = JSON.parse(fs.readFileSync(file, 'utf8'));
  rules.open = open; rules.paused = paused; rules.desk_url = desk;
  rules.desk_check_key = checkKey !== null ? checkKey : (desk ? CHECK_KEY : '');
  fs.writeFileSync(file, JSON.stringify(rules, null, 2) + '\n');
  return dir;
}

export const readEntry = (dir, id) => JSON.parse(fs.readFileSync(path.join(dir, BOOK, 'ledger', id + '.json'), 'utf8'));
export const exists = (dir, ...parts) => fs.existsSync(path.join(dir, BOOK, ...parts));

const AGREE = { nothing_private: true, licence: 'CC BY 4.0' };

/** Records made up for the tests. None of them is true, and none is ever filed in data/. */
export const sample = {
  finding: (over = {}) => ({ book: BOOK, kind: 'finding', lead: 'L-06', claim: 'A notice of 1852 says the book was printed for its author in a small edition.', source: 'The Lincolnshire Gazette, 4 September 1852, p. 3, read on microfilm.', quote: 'Meanderings of Memory, a volume of verse printed for the author', ...AGREE, ...over }),
  deadEnd: (over = {}) => ({ book: BOOK, kind: 'dead_end', lead: 'L-07', searched_for: 'The title, and the name Nightlark.', where: 'The English Catalogue of Books, volume for 1835 to 1862.', how: 'Read the entries under M and under N, and the index of pseudonyms. Nothing under either.', ...AGREE, ...over }),
  reading: (over = {}) => ({ book: BOOK, kind: 'reading', entry: 'F-02', agrees: true, read_at: 'The page given as the source, opened on 11 December 2026.', ...AGREE, ...over }),
  lead: (over = {}) => ({ book: BOOK, kind: 'lead', idea: 'Printers of Lincolnshire who took private work in 1852', start_at: 'County directories of the 1850s, and the printers named in them.', why: 'A book printed for its author in a small edition may survive in the printer’s own file copies.', ...AGREE, ...over }),
  letter: (over = {}) => ({ book: BOOK, kind: 'letter', lead: 'L-07', to: 'Stationers’ Company Archive, London', subject: 'A book of 1852 in the registers of copyright', body: 'Dear Archivist,\n\nWe are volunteers looking for a book of which no copy is known: Meanderings of Memory, by “Nightlark”, London, 1852. Is the title entered in the registers for that year?\n\nWith thanks for any help you can give,\n[YOUR NAME], for Find Lost Books', ...AGREE, ...over }),
  take: (over = {}) => ({ book: BOOK, kind: 'take', lead: 'L-06', ...over }),
  release: (over = {}) => ({ book: BOOK, kind: 'release', lead: 'L-06', ...over })
};

/** The text GitHub makes of an issue form: a heading for each question, then the answer. */
export function formBody(pairs) {
  return pairs.map(([label, value]) => '### ' + label + '\n\n' + (value === '' ? '_No response_' : value)).join('\n\n') + '\n';
}
export const AGREED = '- [X] Nothing here is private information about a living person.\n- [X] I agree that this is published under the Creative Commons Attribution 4.0 licence (CC BY 4.0).';
