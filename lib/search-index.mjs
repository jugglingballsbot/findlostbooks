// Plain text for the public search. Only copy named, public fields. In particular,
// editor metadata, accounts, holds and private correspondence stay out of this file.
import { routes } from './routes.mjs';
import { dateShort } from './view.mjs';

// Keep the precision supplied by the record. '2026-12' is a month, not 1 December.
function dated(value, action) {
  const display = dateShort(value);
  return display ? { date: value.slice(0, 10), dateLabel: action + ' ' + display } : {};
}

const labels = {
  struck: 'Struck out', waiting: 'Waiting on a reply', read: 'Read by a maintainer'
};
const label = value => labels[value] || value.charAt(0).toUpperCase() + value.slice(1);

// Keep passages separate so a snippet can lead with the matching source or note.
// Some transcriptions also appear as the finding's quote.
function passages(...parts) {
  const lines = parts.flat().filter(p => typeof p === 'string' && p.trim())
    .map(p => p.trim().replace(/\s+/g, ' '));
  return [...new Set(lines)].join('\n');
}

function heading(s) {
  const words = s.replace(/\s+/g, ' ').trim();
  if (words.length <= 110) return words;
  const start = Array.from(words).slice(0, 109).join('');
  return (start.replace(/\s+\S*$/, '') || start) + '…';
}

function ledgerEntry(slug, e, repeated) {
  const finding = e.kind === 'finding';
  // The earliest dead ends share the same short question. The place distinguishes them.
  const subject = finding ? e.claim : (repeated ? e.where : e.searched_for);
  const struck = e.status === 'struck';
  const disagreed = e.readings?.some(r => r.agrees === false && !r.settled);
  const status = label(e.status || e.result || 'unverified');
  const body = finding
    ? [e.claim, e.summary, e.quote, e.source_detail, e.source, e.reported_not_checked,
      ...(e.words || []).flatMap(w => [w.label, w.text, w.gloss]), e.words_note,
      e.image ? e.image.alt : e.image_note]
    : [e.searched_for, e.where, e.how, e.unread, e.result];
  return {
    kind: e.kind, id: e.id, href: routes.entry(slug, e.id), title: e.title || heading(subject),
    ...dated(e.posted, 'Posted'),
    status: disagreed && !struck ? status + ' · Readers differ' : status,
    text: passages(struck ? e.struck?.reason : '', body, e.editorial_note?.text,
      (e.readings || []).flatMap(r => [r.read_at, r.note]),
      (e.follows || []).flatMap(f => [f.ref, f.note]), e.lead)
  };
}

/** The same rows as the concordance, including each witness's page uncertainty and anchor. */
export function searchIndex(book, rows) {
  const { slug } = book;
  const root = routes.book(slug);
  const docs = [{
    kind: 'page', id: '', href: root, title: book.book.title, status: '',
    text: passages(book.book.author, book.book.published)
  }];

  for (const lead of book.leads) {
    const href = routes.lead(slug, lead.slug);
    const correspondence = book.asked.filter(a => a.leads?.includes(lead.id));
    docs.push({
      kind: 'lead', id: lead.id, href, title: lead.title, status: label(lead.status),
      ...dated(lead.opened || lead.posted, lead.opened ? 'Opened' : 'Proposed'),
      text: passages(lead.about, lead.why, lead.start_at,
        (lead.tasks || []).flatMap(t => [t.title, t.detail]),
        (lead.events || []).map(e => e.text),
        lead.note, lead.searched_note, lead.aside?.title, lead.aside?.text,
        correspondence.flatMap(a => [a.name, a.place, a.summary || a.stands]))
    });
    if (lead.collations?.length) {
      docs.push({
        kind: 'page', id: '', href: href + '#edinburgh',
        title: 'Inside two Edinburgh volumes', status: 'Provisional',
        text: passages(lead.collations.flatMap(v => [
          'Volume ' + v.mark, v.summary,
          ...v.rows.map(r => [r.title, r.modern, r.reading, r.mms].filter(Boolean).join(' · '))
        ]))
      });
    }
  }

  const questions = new Map();
  for (const e of book.entries) {
    if (e.kind === 'dead_end') questions.set(e.searched_for, (questions.get(e.searched_for) || 0) + 1);
  }
  for (const e of book.entries) docs.push(ledgerEntry(slug, e, questions.get(e.searched_for) > 1));

  for (const w of book.letters) {
    docs.push({
      kind: 'letter', id: w.id, href: routes.letter(slug, w.id),
      title: w.to, status: label(w.status),
      ...dated(w.posted, 'Written'),
      text: passages(w.subject, w.body, w.lead)
    });
  }

  for (const row of rows) {
    const page = row.page ? 'Page ' + row.page + (row.reference.endsWith('?') ? '?' : '') : '';
    docs.push({
      kind: 'quotation', id: row.reference, href: root + 'concordance/' + row.anchor,
      title: row.word, status: row.label,
      ...dated(row.checked, 'Checked'),
      text: passages(row.quotation, page, row.note, row.locator, row.source, row.online_entry)
    });
  }
  // Different witnesses may share a page or quotation. Only an identical address is a duplicate.
  return [...new Map(docs.map(doc => [doc.href, doc])).values()];
}
