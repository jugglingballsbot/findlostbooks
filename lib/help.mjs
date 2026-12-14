// A view of public ledger records. A missing page or a failed OCR search is not
// evidence of an access restriction. New reports use a plain phrase in "unread",
// which also works with old clients and the existing seven record types.
import { addresses } from './text.mjs';
import { routes } from './routes.mjs';
import { notes } from './help-notes.mjs';

export const barriers = [
  { id: 'captcha', label: 'CAPTCHA or bot check', prefix: 'CAPTCHA or bot check.' },
  { id: 'login', label: 'Login or subscription', prefix: 'Login or subscription required.' },
  { id: 'institution', label: 'Institutional access', prefix: 'Institutional access required.' },
  { id: 'onsite', label: 'Reading room', prefix: 'Reading room visit needed.' },
  { id: 'technical', label: 'Technical issue', prefix: 'Technical issue.' }
];

function reported(e) {
  const text = e.unread.trim();
  const tagged = barriers.find(b => text.startsWith(b.prefix));
  if (tagged) return tagged.id;
  if (/\b(?:no|without|not behind a) CAPTCHA\b/i.test(text)) return '';
  if (/\b(?:behind a CAPTCHA|CAPTCHA (?:required|blocked|challenge|prevented)|blocked by (?:a )?(?:CAPTCHA|bot check))\b/i.test(text)
      || /^captcha[.!]?$/i.test(text)) return 'captcha';
  if (/^(?:institutional (?:login|access)|library login) required\b/i.test(text)) return 'institution';
  if (/^(?:subscription|login|sign[- ]in) required\b/i.test(text)) return 'login';
  if (/^(?:on[- ]site (?:access )?only|reading room only)\b/i.test(text)) return 'onsite';
  if (/^(?:HTTP (?:403|404|429|5\d\d)|broken link|request timed out)\b/i.test(text)) return 'technical';
  return '';
}

// Only use URLs present in the public citation. Editorial notes may choose
// which link to highlight. A printed shelfmark always works without a URL.
function taskFor(book, e) {
  if (e.kind !== 'dead_end' || !e.unread || e.status === 'struck' || e.access_resolved) return null;
  const links = [...new Set(addresses(e.where))].filter(s => {
    const u = new URL(s);
    return !u.username && !u.password;
  });
  const note = book.slug === 'meanderings-of-memory' && notes[e.id];
  const curated = note && (note.url ? links.includes(note.url) :
    [e.where, e.how, e.unread].some(s => s?.includes(note.match)));
  const category = curated ? note.category : reported(e);
  if (!category) return null;
  const barrier = barriers.find(b => b.id === category);
  const related = curated && note.related && book.entries.find(r => r.id === note.related && r.status !== 'struck');
  const reference = related && addresses(related.source || related.where).includes(note.relatedUrl) && note.relatedUrl;
  const url = reference || (curated ? note.url : links[0]) || '';
  const host = url && new URL(url).hostname.replace(/^www\./, '');
  const title = curated ? note.title : (host || e.where);
  const lead = book.leads.find(l => l.id === e.lead);
  const task = curated ? note.task : e.searched_for;
  const reason = curated ? note.reason : e.unread;
  const source = curated ? [title, url].filter(Boolean).join(' · ') : e.where;
  return {
    id: e.id, category, label: barrier.label, title, task, reason,
    url, host, context: !url && links.length ? links[0] : '', shelfOnly: !url && !links.length,
    date: e.posted || '', lead: lead?.id || '', leadTitle: lead?.title || '',
    leadHref: lead && routes.lead(book.slug, lead.slug),
    entryHref: routes.entry(book.slug, e.id),
    submitHref: routes.join(book.slug) + '?kind=finding&help=' + e.id + '#form',
    emptyHref: routes.join(book.slug) + '?kind=dead_end&help=' + e.id + '#form',
    status: e.status || 'Original record', source, question: curated ? task : e.searched_for
  };
}

function parentOf(e) {
  const id = /^Follow-up to (D-\d+)\. /.exec(e.source || e.where || '')?.[1];
  return id !== e.id ? id : '';
}

export function accessHref(book, e) {
  if (e.status === 'struck') return '';
  const parent = parentOf(e);
  const original = parent && book.entries.find(t => t.id === parent);
  const target = (original && taskFor(book, original)) || taskFor(book, e);
  return target ? routes.help(book.slug) + '#' + target.id : '';
}

export function helpQueue(book) {
  const tasks = new Map();
  for (const e of book.entries) {
    const task = taskFor(book, e);
    if (task) tasks.set(e.id, { ...task, replies: [], hasReplies: false });
  }
  for (const e of book.entries) {
    const parent = tasks.get(parentOf(e));
    if (!parent || e.status === 'struck') continue;
    // A report that the same source is still blocked is a reply on the original card.
    tasks.delete(e.id);
    parent.hasReplies = true;
    parent.replies.push({ id: e.id, href: routes.entry(book.slug, e.id), status: e.status || 'original record' });
  }
  return [...tasks.values()].sort((a, b) => b.date.localeCompare(a.date) || Number(b.id.slice(2)) - Number(a.id.slice(2)));
}
