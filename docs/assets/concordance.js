// All quotations and their sources are also available with scripting disabled.
(() => {
  const byId = id => document.getElementById(id);
  const query = byId('q'), source = byId('witness');
  const fold = value => value.normalize('NFKD').toLowerCase().replace(/[\u0300-\u036f’'*]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
  const rows = [...document.querySelectorAll('article[data-witness]')].map(row => ({
    row,
    words: fold([...row.querySelectorAll('.page-number, h2, blockquote, .gloss, .source > div:first-child')].map(el => el.textContent).join(' '))
  }));
  function filter() {
    const phrase = fold(query.value), choice = source.value;
    let shown = 0;
    for (const { row, words } of rows) {
      const match = choice === 'all' || row.dataset.witness === choice || (choice === 'author' && row.dataset.author === 'yes');
      row.hidden = !match || !words.includes(phrase);
      if (!row.hidden) shown++;
    }
    byId('count').textContent = shown + ' of ' + rows.length;
    byId('empty').hidden = shown !== 0;
  }
  function reset() {
    query.value = '';
    source.value = 'all';
    filter();
  }
  query.addEventListener('input', filter);
  source.addEventListener('change', filter);
  byId('clear').addEventListener('click', () => { reset(); query.focus(); });
  function reveal() {
    const target = byId(location.hash.slice(1));
    if (target?.matches('article[hidden]')) {
      reset();
      target.scrollIntoView();
    }
  }
  window.addEventListener('hashchange', reveal);
  document.querySelector('.filters').hidden = false;
  filter();
  reveal();
})();
