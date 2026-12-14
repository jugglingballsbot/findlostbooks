import { prepare, find, ranges, excerpt } from './search-match.js';

const byId = id => document.getElementById(id);
const input = byId('archive-query'), form = input.form, results = byId('hits');
const announce = byId('archive-state'), filters = byId('search-types');
const copy = byId('copy-results'), more = byId('more'), clear = byId('erase');
const kinds = new Map([
  ['finding', ['Findings', 'Finding', 'm3']],
  ['dead_end', ['Dead ends', 'Dead end', 'x']],
  ['lead', ['Leads', 'Lead', 'hand']],
  ['letter', ['Letters', 'Letter', 'env']],
  ['quotation', ['Quotations', 'Quotation', 'quill']],
  ['page', ['Pages', 'Page', 'books']]
]);

const make = (tag, cls, text) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text) node.textContent = text;
  return node;
};
function icon(name) {
  const node = make('i', 'i ' + name);
  node.setAttribute('aria-hidden', 'true');
  return node;
}

const batch = 15;
let index, type, selected, terms, timer, copyTimer;
const buttons = new Map();

// Put the search after the # so searches can be shared without sending the
// reader's words in a request to the archive or to a third-party search service.
function save(push = false) {
  const params = new URLSearchParams();
  if (input.value.trim()) params.set('q', input.value.trim());
  if (type !== 'all') params.set('type', type);
  const url = location.pathname + (params.size ? '#' + params : '');
  if (location.pathname + location.search + location.hash !== url) {
    history[push ? 'pushState' : 'replaceState'](null, '', url);
  }
}

function readLocation() {
  const params = new URLSearchParams((location.hash || location.search).slice(1));
  input.value = (params.get('q') || '').slice(0, input.maxLength);
  type = kinds.has(params.get('type')) ? params.get('type') : 'all';
}

function mark(node, text) {
  let cursor = 0;
  for (const [start, stop] of ranges(text, terms)) {
    node.append(text.slice(cursor, start), make('mark', '', text.slice(start, stop)));
    cursor = stop;
  }
  node.append(text.slice(cursor));
}

function showNext() {
  const start = results.childElementCount;
  for (const record of selected.slice(start, start + batch)) {
    const item = make('li'), link = make('a', 'hit');
    link.href = record.href;
    if (record.status === 'Struck out') link.classList.add('struck');
    const meta = make('div', 'px hit-meta');
    if (record.id) meta.append(make('span', 'ref', record.id));
    meta.append(make('span', '', kinds.get(record.kind)[1]));
    if (record.status) meta.append(make('span', 'state', record.status));
    const title = make('h3');
    mark(title, record.title);
    link.append(meta, title);
    const snippet = excerpt(record, terms);
    if (snippet) {
      const body = make('p');
      mark(body, snippet);
      link.append(body);
    }
    link.append(icon('arr'));
    item.append(link);
    results.append(item);
  }
  const remaining = selected.length - results.childElementCount;
  more.hidden = remaining === 0;
  more.textContent = 'Show ' + Math.min(batch, remaining) + ' more';
  if (start) {
    results.children[start].firstChild.focus();
    announce.textContent = 'Showing ' + results.childElementCount + ' of ' + selected.length + ' results.';
  }
}

function render(push = false) {
  clearTimeout(timer);
  save(push);
  clear.hidden = !input.value;
  const browse = type === 'all' && !input.value.trim();
  byId('browse').hidden = !browse;
  byId('matches').hidden = browse;
  byId('link-fallback').hidden = true;
  copy.textContent = 'Copy search link';
  results.replaceChildren();
  if (browse) { announce.textContent = byId('total').textContent; return; }

  const found = find(index, input.value);
  terms = found.terms;
  selected = type === 'all' ? found.hits : found.hits.filter(d => d.kind === type);
  for (const [key, button] of buttons) {
    button.setAttribute('aria-pressed', String(key === type));
    const n = key === 'all' ? found.hits.length : found.hits.filter(d => d.kind === key).length;
    button.lastChild.textContent = String(n);
  }
  const count = selected.length + (selected.length === 1 ? ' result' : ' results');
  byId('result-count').textContent = count;
  announce.textContent = count + (type === 'all' ? '' : ' in ' + kinds.get(type)[0]);
  byId('no-match').hidden = selected.length !== 0;
  if (!selected.length) {
    byId('advice').textContent = found.hits.length
      ? 'No matches in this category. Other categories have matching records.'
      : 'Try fewer words, another spelling or a shorter shelfmark. Remove quotation marks to find words in any order.';
    byId('reset').textContent = found.hits.length ? 'Show all matches' : 'Clear search';
  }
  showNext();
}

function choose(key) {
  type = key;
  render(true);
  if (byId('browse').hidden && !filters.contains(document.activeElement)) byId('result-count').focus({ preventScroll: true });
  if (!byId('browse').hidden) input.focus();
}

function setup() {
  byId('total').textContent = index.length + ' records';
  for (const [key, [name, , image]] of [['all', ['All']], ...kinds]) {
    const filter = make('button', 'px', name + ' ');
    filter.append(make('span'));
    filter.addEventListener('click', () => choose(key));
    filters.append(filter);
    buttons.set(key, filter);
    if (key === 'all') continue;
    const size = index.filter(d => d.record.kind === key).length;
    const group = make('button', 'collection');
    const words = make('span');
    words.append(make('span', 'px', name), make('small', '', size + (size === 1 ? ' record' : ' records')));
    group.append(icon(image), words);
    group.addEventListener('click', () => choose(key));
    byId('collections').append(group);
  }
  byId('archive-fallback').hidden = true;
  byId('suggestions').hidden = false;
  render();
  window.addEventListener('popstate', () => { readLocation(); render(); });
  input.addEventListener('input', () => {
    clearTimeout(timer);
    clear.hidden = !input.value;
    timer = setTimeout(render, 75);
  });
  input.addEventListener('keydown', event => {
    if (event.isComposing) return;
    if (event.key === 'Escape') { event.preventDefault(); reset(); }
    if (event.key === 'ArrowDown') {
      render();
      if (results.firstChild) { event.preventDefault(); results.firstChild.firstChild.focus(); }
    }
  });
  clear.addEventListener('click', reset);
  byId('reset').addEventListener('click', () => {
    if (find(index, input.value).hits.length) choose('all');
    else reset();
  });
  byId('suggestions').addEventListener('click', event => {
    if (event.target.tagName !== 'BUTTON') return;
    input.value = event.target.textContent;
    choose('all');
  });
  more.addEventListener('click', showNext);
  copy.addEventListener('click', async () => {
    clearTimeout(copyTimer);
    try {
      await navigator.clipboard.writeText(location.href);
      announce.textContent = copy.textContent = 'Link copied';
      copyTimer = setTimeout(() => { copy.textContent = 'Copy search link'; }, 2200);
    } catch {
      const url = byId('link-fallback');
      url.hidden = false;
      url.value = location.href;
      url.select();
      announce.textContent = 'Copy the selected address.';
    }
  });
}

function reset() {
  input.value = '';
  type = 'all';
  render();
  input.focus();
}

async function load() {
  announce.className = 'warning';
  announce.textContent = 'Loading the search index…';
  byId('retry').hidden = true;
  try {
    const response = await fetch('/search.json', { cache: 'no-cache' });
    if (!response.ok) throw Error('Index unavailable');
    index = prepare(await response.json());
  } catch {
    announce.textContent = 'The search index could not be loaded. Try again or browse the archive directly.';
    byId('retry').hidden = false;
    return;
  }
  announce.className = '';
  setup();
}

// Let readers begin typing while the index downloads.
readLocation();
form.hidden = false;
if (!input.value && type === 'all' && matchMedia('(pointer:fine)').matches) input.focus({ preventScroll: true });
form.addEventListener('submit', event => {
  event.preventDefault();
  if (!index) return;
  render();
  if (byId('matches').hidden) input.focus();
  else byId('result-count').focus({ preventScroll: true });
});
// On mobile, shorten the hint without shortening the accessible label.
const small = matchMedia('(max-width: 620px)');
const fullHint = input.placeholder;
const hint = () => { input.placeholder = small.matches ? 'Name, words or ID' : fullHint; };
small.addEventListener('change', hint);
hint();
byId('retry').addEventListener('click', load);
load();
