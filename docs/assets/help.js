// The requests and their links are usable without JavaScript. Filters are local
// and shareable. A direct link to #D-89 always reveals that request.
(() => {
  const el = id => document.getElementById(id);
  const list = el('requests');
  const query = el('help-query');
  const sort = el('help-sort');
  const filters = [...document.querySelectorAll('[data-kind]')];
  const empty = document.querySelector('.help-empty');
  const normal = s => s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
  const rows = [...list.children].map((node, index) => ({
    node, index, category: node.dataset.category, title: node.querySelector('h3').textContent,
    text: normal(node.textContent + ' ' + (node.querySelector('[title]')?.title || ''))
  }));
  let kind = 'all';
  const byTitle = new Intl.Collator('en', { sensitivity: 'base', numeric: true });

  function show(save = false) {
    if (save) {
      const params = new URLSearchParams();
      if (kind !== 'all') params.set('type', kind);
      if (query.value.trim()) params.set('q', query.value.trim());
      if (sort.value !== 'newest') params.set('sort', sort.value);
      history.replaceState(null, '', location.pathname + (params.size ? '#' + params : ''));
    }
    for (const f of filters) f.setAttribute('aria-pressed', String(f.dataset.kind === kind));
    const terms = normal(query.value).split(' ');
    let count = 0;
    const ordered = [...rows].sort((a,b) => {
      if (sort.value === 'az') return byTitle.compare(a.title,b.title);
      if (sort.value === 'za') return byTitle.compare(b.title,a.title);
      return sort.value === 'oldest' ? b.index - a.index : a.index - b.index;
    });
    for (const [i,r] of ordered.entries()) {
      r.node.hidden = !(kind === 'all' || r.category === kind) || !terms.every(t => r.text.includes(t));
      if (!r.node.hidden) count++;
      if (list.children[i] !== r.node) list.insertBefore(r.node, list.children[i]);
    }
    el('help-count').textContent = count + ' access request' + (count === 1 ? '' : 's');
    empty.hidden = count > 0;
    el('help-hint').textContent = !query.value.trim() && kind === 'captcha'
      ? 'No one has reported a CAPTCHA or bot check that still needs a reader.'
      : rows.length ? 'Try another keyword or choose a different type of access.' : 'No source is waiting for help right now.';
    el('reset-help').hidden = !rows.length;
  }

  function restore() {
    const hash = location.hash.slice(1);
    const params = new URLSearchParams(hash);
    kind = filters.find(f => f.dataset.kind === params.get('type'))?.dataset.kind || 'all';
    query.value = (params.get('q') || '').slice(0, query.maxLength);
    sort.value = [...sort.options].find(o => o.value === params.get('sort'))?.value || 'newest';
    show();
    if (/^D-\d+$/.test(hash)) el(hash)?.scrollIntoView();
  }
  for (const f of filters) f.addEventListener('click', () => { kind = f.dataset.kind; show(true); });
  query.addEventListener('input', () => show(true));
  sort.addEventListener('change', () => show(true));
  el('reset-help').addEventListener('click', () => {
    kind = 'all';
    query.value = '';
    show(true);
    query.focus();
  });
  window.addEventListener('hashchange', restore);
  document.querySelector('.help-tools').hidden = false;
  restore();
})();
