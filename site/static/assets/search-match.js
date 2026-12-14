// Match locally, keeping the original spelling and punctuation for the excerpts.
function normal(value) {
  return value.normalize('NFKD').toLowerCase().replace(/[\p{M}’'ʼ*]/gu, '')
    .replace(/æ/g, 'ae').replace(/œ/g, 'oe').replace(/ß/g, 'ss')
    .replace(/[^\p{L}\p{N}]+/gu, ' ');
}
const fold = value => normal(value).trim();

const collator = new Intl.Collator('en', { sensitivity: 'base', numeric: true, ignorePunctuation: true });
const byTitle = (a, b) => collator.compare(a.title, b.title);
function byNumber(a, b) {
  const left = /\d/.test(a.id) ? a.id : '';
  const right = /\d/.test(b.id) ? b.id : '';
  if (!left || !right) return Number(!!right) - Number(!!left);
  return collator.compare(left, right);
}

function byDate(a, b, direction) {
  // Undated pages always go last. Within one month, put partial dates after known days.
  if (!a.date || !b.date) return Number(!!b.date) - Number(!!a.date);
  const month = a.date.slice(0, 7).localeCompare(b.date.slice(0, 7));
  if (month) return direction * month;
  return b.date.length - a.date.length || direction * a.date.localeCompare(b.date);
}

// Sort the complete filtered list before showing the first batch. Stable ties preserve relevance.
export function sortRecords(records, order) {
  let compare;
  switch (order) {
    case 'newest': compare = (a, b) => byDate(a, b, -1); break;
    case 'oldest': compare = (a, b) => byDate(a, b, 1); break;
    case 'az': compare = byTitle; break;
    case 'za': compare = (a, b) => byTitle(b, a); break;
    case 'number': compare = byNumber; break;
    default: return records;
  }
  return [...records].sort(compare);
}

export function prepare(records) {
  return records.map(record => {
    const { id, title, status, text } = record;
    return { record, id: fold(id), title: fold(title), body: fold(text), status: fold(status) };
  });
}

// The only characters passed to RegExp are folded letters, digits and spaces.
// Quoted phrases and short words need both boundaries. A numeric reference to
// lot 67 should not pick up lot 673. Longer words can be entered a prefix at a time.
function pattern(value, exact = false) {
  const end = exact || value.length < 3 || /\d$/.test(value);
  return new RegExp('(?:^|(?<= ))' + value + (end ? '(?= |$)' : ''));
}

function query(raw) {
  const clean = raw.slice(0, 240).replace(/[“”«»]/g, '"')
    .replace(/\b([fdwl])[-‐‑–— ]?(\d+)\b/gi, (_, letter, number) => letter + '-' + number.padStart(2, '0'));
  const terms = [];
  // Preserve record IDs and punctuated shelfmarks as single phrases.
  for (const part of clean.matchAll(/"([^"]+)"|([^\s"]+)/g)) {
    const value = fold(part[1] ?? part[2]);
    if (value) terms.push(pattern(value, !!part[1]));
  }
  return { terms, phrase: fold(clean) };
}

export function find(index, raw) {
  const { terms, phrase } = query(raw);
  if (!phrase) return { terms, hits: raw.trim() ? [] : index.map(d => d.record) };
  const hits = [];
  const whole = pattern(phrase, true);
  for (const doc of index) {
    let score = 0;
    let match = true;
    for (const re of terms) {
      if (re.test(doc.id)) score += 9;
      else if (re.test(doc.title)) score += doc.record.kind === 'dead_end' ? 1 : 6;
      else if (!re.test(doc.body) && !re.test(doc.status)) { match = false; break; }
    }
    if (!match) continue;
    if (doc.id === phrase) score += 1000;
    if (doc.title === phrase) score += 120;
    else if (whole.test(doc.title) && doc.record.kind !== 'dead_end') score += 55;
    const at = doc.body.search(whole);
    if (at >= 0) score += 20 + (at < 180 ? 6 : 0);
    // A direct match in the first sentence (or the author's name on the
    // book page) beats a passing mention in a catalogue of a later sale.
    if (at === 0 && doc.record.kind === 'page') score += 70;
    if (doc.record.kind === 'lead' && terms.some(t => t.test(doc.title))) score += 12;
    if (doc.record.kind === 'page' && whole.test(doc.title)) score += 18;
    if (doc.record.kind === 'quotation' && at >= 0 && at < 180) score += 8;
    if (doc.record.kind === 'finding') score += 9;
    if (doc.status === 'struck out') score -= 30;
    hits.push({ record: doc.record, score });
  }
  hits.sort((a, b) => b.score - a.score);
  return { terms, hits: hits.map(item => item.record) };
}

// Fold with a map back to UTF-16 offsets only for passages on screen. A folded
// character may take two letters (œ) or none (a combining mark).
export function ranges(text, terms) {
  if (!terms.length) return [];
  let folded = '', pos = 0;
  const offsets = [];
  for (const ch of text) {
    const piece = normal(ch);
    if (piece !== ' ' || !folded.endsWith(' ')) {
      folded += piece;
      for (let i = 0; i < piece.length; i++) offsets.push(pos);
    }
    pos += ch.length;
  }
  offsets.push(pos);
  const spans = [];
  for (const re of terms) {
    for (const m of folded.matchAll(new RegExp(re, 'g'))) {
      spans.push([offsets[m.index], offsets[m.index + m[0].length]]);
    }
  }
  const merged = [];
  for (const span of spans.sort((a, b) => a[0] - b[0])) {
    const last = merged.at(-1);
    if (last && last[1] >= span[0]) last[1] = Math.max(last[1], span[1]);
    else merged.push(span);
  }
  return merged;
}

export function excerpt(record, terms) {
  let best = -Infinity, line = '';
  const heading = fold(record.title);
  for (const part of record.text.split('\n')) {
    const text = fold(part);
    if (!text || text === heading) continue;
    const score = terms.reduce((n, term) => n + Number(term.test(text)), 0) * 4
      - Number(text.startsWith(heading)) - Number(/^https?:/.test(part)) * 2;
    if (score > best) { best = score; line = part; }
  }
  const spans = ranges(line, terms);
  // Show the densest passage rather than a match buried at the end of a long URL.
  let focus = 0, count = 0, end = 0;
  for (let i = 0; i < spans.length; i++) {
    while (end < spans.length && spans[end][0] - spans[i][0] < 130) end++;
    if (end - i > count) { focus = spans[i][0]; count = end - i; }
  }
  let start = Math.max(0, Math.min(focus - 50, line.length - 210));
  if (start > 0) {
    const space = line.indexOf(' ', start);
    if (space >= 0 && space < focus) start = space + 1;
  }
  let stop = start + 210;
  if (line.length > stop) {
    const space = line.lastIndexOf(' ', stop);
    if (space > stop - 24) stop = space;
  }
  return (start ? '…' : '') + line.slice(start, stop) + (line.length > stop ? '…' : '');
}
