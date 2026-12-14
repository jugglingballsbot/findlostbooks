// Use the current link even after the lead filters or the contribution form redraw the header.
document.addEventListener('keydown', event => {
  if (event.key !== '/' || event.defaultPrevented || event.repeat || event.isComposing ||
      event.altKey || event.ctrlKey || event.metaKey || event.target.isContentEditable ||
      event.target.closest?.('input, textarea, select, [role="textbox"], [role="searchbox"]')) return;
  const search = document.querySelector('nav .site-search');
  if (!search) return;
  event.preventDefault();
  const input = document.querySelector('#archive-query');
  if (input) { input.focus(); input.select(); }
  else search.click();
});
