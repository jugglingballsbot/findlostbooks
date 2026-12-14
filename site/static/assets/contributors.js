// The default leaderboard and profile links work without JavaScript.
(() => {
  const list = document.getElementById('contributors-list');
  if (!list) return;
  const board = list.closest('table');
  const query = document.getElementById('find-contributor');
  const order = document.getElementById('order-contributors');
  const count = document.getElementById('contributor-count');
  const empty = document.getElementById('no-contributors');
  const caption = document.getElementById('board-caption');
  const labels = {
    confirmed: caption.textContent,
    readings: 'Each independent reading counts, including disagreements.',
    entries: 'Includes entries awaiting review. Struck entries are excluded.',
    leads: 'Includes proposed leads.',
    letters: 'Includes drafts awaiting review.',
    recent: 'Latest contribution first.',
    name: 'Alphabetical by public name.'
  };
  const clean = s => s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
  const alpha = new Intl.Collator('en', { sensitivity: 'base', numeric: true });
  const rows = [...list.rows].map(node => {
    const link = node.querySelector('a');
    const scores = {};
    for (const cell of node.querySelectorAll('td[data-column]')) scores[cell.dataset.column] = Number(cell.textContent);
    return { node, name: link.textContent, scores, latest: node.dataset.latest,
      keywords: clean(link.textContent + ' ' + link.pathname + ' ' + node.querySelector('.identity').textContent) };
  });
  const headers = [...board.querySelectorAll('thead [data-column], thead .person')];
  for (const head of headers) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = head.textContent;
    button.addEventListener('click', () => {
      order.value = head.dataset.column || 'name';
      update();
    });
    head.replaceChildren(button);
  }

  function update(save = true) {
    const by = order.value;
    const ranked = by !== 'name' && by !== 'recent';
    board.dataset.order = by;
    caption.textContent = labels[by];
    for (const head of headers) {
      head.removeAttribute('aria-sort');
      if ((head.dataset.column || 'name') === by) head.setAttribute('aria-sort', ranked ? 'descending' : 'ascending');
    }
    const terms = clean(query.value.trim()).split(/\s+/);
    const sorted = rows.slice().sort((a, b) => {
      const diff = ranked ? b.scores[by] - a.scores[by] : by === 'recent' ? b.latest.localeCompare(a.latest) : 0;
      return diff || alpha.compare(a.name, b.name);
    });
    let total = 0, rank = 0;
    for (const [i, row] of sorted.entries()) {
      if (ranked && sorted[i - 1]?.scores[by] !== row.scores[by]) rank = i + 1;
      const place = ranked && row.scores[by] ? String(rank) : '–';
      row.node.dataset.rank = place;
      row.node.querySelector('.position span').textContent = place;
      row.node.hidden = !terms.every(t => row.keywords.includes(t));
      if (!row.node.hidden) total++;
    }
    list.replaceChildren(...sorted.map(row => row.node));
    count.textContent = (total === rows.length ? '' : total + ' of ') + rows.length + (rows.length === 1 ? ' contributor' : ' contributors');
    empty.hidden = total !== 0;
    board.hidden = !total;
    if (save) {
      const params = new URLSearchParams();
      if (by !== 'confirmed') params.set('sort', by);
      if (query.value.trim()) params.set('q', query.value.trim());
      history.replaceState(null, '', location.pathname + location.search + (params.size ? '#' + params : ''));
    }
  }

  function restore() {
    const params = new URLSearchParams(location.hash.slice(1));
    order.value = params.get('sort');
    if (!order.value) order.value = 'confirmed';
    query.value = (params.get('q') || '').slice(0, query.maxLength);
    update(false);
  }
  query.addEventListener('input', () => update());
  order.addEventListener('change', () => update());
  empty.querySelector('button').addEventListener('click', () => { query.value = ''; update(); query.focus(); });
  window.addEventListener('hashchange', restore);
  document.getElementById('board-tools').hidden = false;
  restore();
})();
