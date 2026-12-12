// Plain text, and nothing else.
//
// Everything that comes in through the gate is text typed by a stranger. These are the rules it must pass
// before it is filed, and the two small helpers the site uses to show it. Nothing here runs anything:
// the site escapes every value it prints, and this file only decides what may be printed at all.
//
// No dependencies, so the same file runs in Node (the gate) and in the front desk (a Worker).

export const PROJECT_ADDRESS = 'antonio@findlostbooks.com';
export const PROJECT_SITE = 'https://findlostbooks.com';

// Characters are named by number here, never typed, so that this file itself holds nothing invisible.
const set = (...ranges) => '[' + ranges.map(r => (Array.isArray(r) ? r : [r]).map(n => '\\u{' + n.toString(16) + '}').join('-')).join('') + ']';

// What may not be in a field, with the words the sender is given.
const INVISIBLE = new RegExp(set(
  [0x00, 0x09], [0x0B, 0x1F], [0x7F, 0x9F],   // controls (a line break is 0x0A, and is judged apart)
  0xAD,                                       // soft hyphen
  [0x200B, 0x200F], [0x2028, 0x202E],         // zero-width characters, line separators, direction overrides
  [0x2060, 0x206F], 0xFEFF, [0xFFF9, 0xFFFB], // word joiners, isolates, byte-order mark, annotation marks
  [0xE000, 0xF8FF], [0xE0000, 0xE0FFF], [0xF0000, 0x10FFFF] // private use, and the "tag" characters used to hide text
), 'u');
const INVISIBLE_ALL = new RegExp(INVISIBLE.source, 'gu');
const HTML = /<\s*[A-Za-z!/?]/;
const ENTITY = /&(?:#\d+|#x[0-9a-f]+|[a-z][a-z0-9]{1,30});/i;
const MARKDOWN = /!\[|\]\(|\]\s*\[|```|~~~/;
const SCRIPT_SCHEME = /\b(?:javascript|vbscript)\s*:\s*\S|\bdata:[\w.+-]+\/[\w.+-]+/i;
const OTHER_SCHEME = /\b(?!https?:\/\/)[a-z][a-z0-9+.-]*:\/\//i;
const STACKED_MARKS = /\p{M}{5,}/u;
const CURLIES = /\{\{|\}\}/;
// A web address written without its scheme. With one, addresses() below finds it.
const BARE_WWW = /(?:^|[^\w./-])www\.[a-z0-9-]+\.[a-z]{2,}/i;
const ADDRESS = /[^\s@<>()[\]",;:]+@[^\s@<>()[\]",;:]+\.[a-z]{2,}/gi;
const TRAILING_SPACE = new RegExp('[ ' + set(0xA0).slice(1, -1) + ']+$', 'gmu');
const SINGLE_QUOTES = new RegExp(set([0x2018, 0x201B], 0x2032, 0x60, 0xB4), 'gu');
const DOUBLE_QUOTES = new RegExp(set([0x201C, 0x201F], 0x2033, 0xAB, 0xBB), 'gu');
const DASHES = new RegExp(set([0x2010, 0x2015], 0x2212), 'gu');
// An address ends at a space, a bracket or a quotation mark of any kind.
const URL_IN_TEXT = new RegExp('https?://[^\\s<>"\'' + set([0x2018, 0x201F], 0xAB, 0xBB).slice(1, -1) + ']+', 'gu');

/** The text as it will be kept: one form for every character, Unix line ends, no stray space. */
export function clean(value) {
  return String(value == null ? '' : value)
    .normalize('NFC')
    .replace(/\r\n?/g, '\n')
    .replace(/\t/g, ' ')
    .replace(TRAILING_SPACE, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** A text with whatever cannot be seen taken out of it. For words of a stranger that are shown back to them. */
export const visible = (value) => String(value == null ? '' : value).replace(INVISIBLE_ALL, '');

/** Length as a reader counts it: in characters, not in bytes or code units. */
export function length(text) {
  return Array.from(text).length;
}

/**
 * Why a piece of text cannot be filed, as a list of sentences that start with a verb ("has ...", "must ...").
 * An empty list means the text is plain.
 *   links     'any': web addresses may appear (the field that names a source);
 *             'own': only pages of the project's own site (a letter);
 *             'none': no web address at all (every other field)
 *   linksGo   for the sender: where in this kind of entry a web address does belong
 */
export function problems(text, { multiline = false, ownAddress = false, links = 'any', linksGo = '' } = {}) {
  const out = [];
  if (INVISIBLE.test(text)) out.push('has a character that cannot be seen (a control, zero-width or private-use character). Type it again as plain text.');
  if (!multiline && text.includes('\n')) out.push('must be on one line.');
  if (HTML.test(text)) out.push('has HTML or other markup in it. Entries are plain text.');
  if (ENTITY.test(text)) out.push('has an HTML entity in it (such as &amp;). Write the character itself.');
  if (MARKDOWN.test(text)) out.push('has a Markdown link, image or code block in it. Write addresses out in full, as plain text.');
  if (SCRIPT_SCHEME.test(text)) out.push('has a script or data address in it. Only http and https addresses may appear.');
  if (OTHER_SCHEME.test(text)) out.push('has an address that is not http or https.');
  if (CURLIES.test(text)) out.push('has double curly brackets in it, which the site keeps for its own use. Write single ones.');
  if (STACKED_MARKS.test(text)) out.push('has letters with a pile of accents on them. Type it again as plain text.');
  const addresses = (text.match(ADDRESS) || []).filter(a => !(ownAddress && a.toLowerCase() === PROJECT_ADDRESS));
  if (addresses.length) out.push('has an email address in it. Name the institution instead: private details stay out of the ledger.');
  if (links !== 'any') {
    const web = webAddresses(text);
    if (links === 'none' && (web.length || BARE_WWW.test(text))) out.push('has a web address in it. ' + (linksGo ? 'In this kind of entry a web address goes in ' + linksGo + ', and nowhere else.' : 'This field takes none.'));
    if (links === 'own' && (web.some(u => !isOwn(u)) || BARE_WWW.test(text))) out.push('has a web address that is not a page of ' + PROJECT_SITE.replace(/^https:\/\//, '') + '. Here only pages of the project\u2019s own site may be given.');
  }
  return out;
}

/** For telling two entries apart: the same words in the same order, whatever the spacing, case or kind of quote mark. */
export function fingerprint(text) {
  return String(text || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(SINGLE_QUOTES, "'")
    .replace(DOUBLE_QUOTES, '"')
    .replace(DASHES, '-')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** Trailing punctuation belongs to the sentence, not to the address. */
function trimAddress(url) {
  let u = url;
  for (;;) {
    const last = u.slice(-1);
    if ('.,;:!?'.includes(last)) { u = u.slice(0, -1); continue; }
    if (last === ')' && (u.match(/\(/g) || []).length < (u.match(/\)/g) || []).length) { u = u.slice(0, -1); continue; }
    if (last === ']' && !u.includes('[')) { u = u.slice(0, -1); continue; }
    return u;
  }
}

const isOwn = (url) => url === PROJECT_SITE || url.startsWith(PROJECT_SITE + '/');

/** Every http(s) address written in a text, in order. */
export function addresses(text) {
  return (String(text || '').match(URL_IN_TEXT) || []).map(trimAddress).filter(u => {
    try { const p = new URL(u); return (p.protocol === 'https:' || p.protocol === 'http:') && !!p.hostname; } catch { return false; }
  });
}

const webAddresses = addresses;

/**
 * A text cut into the pieces the site prints: plain words, addresses (which become links) and,
 * when asked, the title of the book (which is set in italics). Each piece is printed as text.
 *   [{ t: 'see ', s: true }, { t: 'https://...', a: 'https://...' }, { t: 'Meanderings of Memory', em: true }]
 */
export function pieces(text, { title = '' } = {}) {
  const out = [];
  const plain = (s) => {
    if (!s) return;
    if (!title) { out.push({ t: s, s: true }); return; }
    let at = 0, i;
    while ((i = s.indexOf(title, at)) !== -1) {
      if (i > at) out.push({ t: s.slice(at, i), s: true });
      out.push({ t: title, em: true });
      at = i + title.length;
    }
    if (at < s.length) out.push({ t: s.slice(at), s: true });
  };
  const src = String(text || '');
  let at = 0, m;
  URL_IN_TEXT.lastIndex = 0;
  while ((m = URL_IN_TEXT.exec(src))) {
    const url = trimAddress(m[0]);
    let ok = false;
    try { const p = new URL(url); ok = (p.protocol === 'https:' || p.protocol === 'http:') && !!p.hostname; } catch { ok = false; }
    if (!ok) continue;
    plain(src.slice(at, m.index));
    out.push({ t: url, a: url });
    at = m.index + url.length;
    URL_IN_TEXT.lastIndex = at;
  }
  plain(src.slice(at));
  return out;
}
