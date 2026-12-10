/* Find Lost Books: all the script this site needs.

   Most pages are plain HTML and load no script at all. A page that changes on screen
   (the lead filters, the hand form, the second-reader buttons) carries its own template in
   <script type="text/x-template" id="page-template"> and its logic in /assets/pages/<name>.js.
   When its state changes, the template is filled in again and the page is patched in place.

   Every value written into the page is escaped as text. Nothing found in a value is ever run. */

function expandTemplate(tpl, vals) {
  var handlers = [];

  function look(scope, path) {
    path = path.trim();
    if (path === 'true') return true;
    if (path === 'false') return false;
    return path.split('.').reduce(function (o, k) { return o == null ? undefined : o[k]; }, scope);
  }

  function esc(v) {
    return String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  // One pass over the text, so a value that was just written in is never read as a hole itself.
  function fill(text, scope) {
    var hole = /\s(on[A-Z]\w*)="\{\{([^}]*)\}\}"|\s([\w-]+)="\{\{([^}]*)\}\}"|\{\{([^}]*)\}\}/g;
    return text.replace(hole, function (all, ev, evPath, attr, attrPath, textPath) {
      var v;
      if (ev) {                                     // onClick="{{fn}}" becomes data-on-click="3"
        v = look(scope, evPath);
        if (typeof v !== 'function') return '';
        handlers.push(v);
        return ' data-on-' + (ev === 'onChange' ? 'input' : ev.slice(2).toLowerCase()) + '="' + (handlers.length - 1) + '"';
      }
      if (attr) {                                   // checked="{{ok}}", value="{{name}}"
        v = look(scope, attrPath);
        if (v === false || v == null || typeof v === 'function') return '';
        return v === true ? ' ' + attr : ' ' + attr + '="' + esc(v) + '"';
      }
      v = look(scope, textPath);                    // {{label}} in running text
      return v == null ? '' : esc(v);
    });
  }

  function closeOf(text, from, tag) {
    var re = new RegExp('<' + tag + '\\b|</' + tag + '>', 'g'), depth = 1, m;
    re.lastIndex = from;
    while ((m = re.exec(text))) {
      if (m[0].charAt(1) === '/') { depth--; if (!depth) return m.index; } else depth++;
    }
    throw new Error('unclosed ' + tag);
  }

  function render(text, scope) {
    var block = /<(sc-for|sc-if)\b([^>]*)>/g, out = '', at = 0, m, end, inner;
    while ((m = block.exec(text))) {
      out += fill(text.slice(at, m.index), scope);
      end = closeOf(text, block.lastIndex, m[1]);
      inner = text.slice(block.lastIndex, end);
      if (m[1] === 'sc-for') {
        var list = look(scope, /list="\{\{([^}]*)\}\}"/.exec(m[2])[1]) || [];
        var name = /as="([^"]*)"/.exec(m[2])[1];
        list.forEach(function (item) {
          var s = Object.assign({}, scope); s[name] = item;
          out += render(inner, s);
        });
      } else if (look(scope, /value="\{\{([^}]*)\}\}"/.exec(m[2])[1])) {
        out += render(inner, scope);
      }
      at = end + m[1].length + 3;
      block.lastIndex = at;
    }
    return out + fill(text.slice(at), scope);
  }

  return { html: render(tpl, vals), handlers: handlers };
}

(function () {
  if (typeof document === 'undefined') return;      // at build time only expandTemplate is used
  var root = document.getElementById('app');
  var source = document.getElementById('page-template');
  if (!root || !source || typeof window.pageLogic !== 'function') return;

  var template = source.textContent, handlers = [];

  class Logic {
    constructor() { this.props = {}; this.state = undefined; }
    setState(change) { this.state = Object.assign({}, this.state, change); update(); }
    forceUpdate() { update(); }
  }
  var Page = window.pageLogic(Logic);
  var page = new Page();

  // A <select value> or <textarea value> that has just been put in the page does not show its value by itself.
  function settle(node) {
    if (node.nodeType !== 1) return;
    var list = [].slice.call(node.querySelectorAll('select[value],textarea[value]'));
    if (node.matches('select[value],textarea[value]')) list.push(node);
    list.forEach(function (el) { el.value = el.getAttribute('value'); });
  }

  // Make the page on screen match a freshly filled copy, touching only what differs,
  // so the field being typed in keeps its cursor.
  function patch(from, to) {
    if (from.nodeType !== 1) {
      if (from.nodeValue !== to.nodeValue) from.nodeValue = to.nodeValue;
      return;
    }
    var i, a, name;
    for (i = from.attributes.length - 1; i >= 0; i--) {
      name = from.attributes[i].name;
      if (!to.hasAttribute(name)) from.removeAttribute(name);
    }
    for (i = 0; i < to.attributes.length; i++) {
      a = to.attributes[i];
      if (from.getAttribute(a.name) !== a.value) from.setAttribute(a.name, a.value);
    }
    var tag = from.tagName;
    if (tag === 'INPUT' && (from.type === 'checkbox' || from.type === 'radio')) {
      if (from.checked !== to.hasAttribute('checked')) from.checked = to.hasAttribute('checked');
    } else if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
      var v = to.getAttribute('value');
      if (v != null && from.value !== v) from.value = v;
    }
    var f = from.firstChild, t = to.firstChild, next;
    while (t) {
      next = t.nextSibling;
      if (f && f.nodeType === t.nodeType && f.nodeName === t.nodeName) {
        patch(f, t);
        f = f.nextSibling;
      } else {
        from.insertBefore(t, f);
        settle(t);
      }
      t = next;
    }
    while (f) { next = f.nextSibling; from.removeChild(f); f = next; }
    if (tag === 'SELECT') { v = to.getAttribute('value'); if (v != null && from.value !== v) from.value = v; }
  }

  // A block marked data-arrive is the answer to something the reader has just done. When it appears,
  // the keyboard moves to it, and it is brought into view if it is off screen.
  function arrive(el) {
    el.focus({ preventScroll: true });
    var r = el.getBoundingClientRect();
    if (r.top < 0 || r.bottom > window.innerHeight) window.scrollTo(0, window.scrollY + r.top - 24);
  }

  function update() {
    var had = root.querySelector('[data-arrive]');
    var out = expandTemplate(template, page.renderVals());
    handlers = out.handlers;
    var doc = new DOMParser().parseFromString('<!doctype html><title>.</title><div id="app">' + out.html + '</div>', 'text/html');
    patch(root, doc.getElementById('app'));
    var now = root.querySelector('[data-arrive]');
    if (now && !had) arrive(now);
  }

  // "Copy" buttons copy the address or command printed beside them. If the browser refuses,
  // the text is selected instead, so it can be copied by hand.
  function copyThen(button, done, e) {
    var src = button.parentElement && button.parentElement.querySelector('.mono');
    if (!src) return;
    function ok() { done(e); setTimeout(function () { page.setState({ copied: false }); }, 2000); }
    function byHand() {
      var range = document.createRange(), sel = window.getSelection();
      range.selectNodeContents(src); sel.removeAllRanges(); sel.addRange(range);
    }
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(src.textContent.trim()).then(ok, byHand);
    else byHand();
  }

  function fire(kind, e) {
    var el = e.target.closest ? e.target.closest('[data-on-' + kind + ']') : null;
    if (!el || !root.contains(el)) return;
    var fn = handlers[+el.getAttribute('data-on-' + kind)];
    if (!fn) return;
    if (el.hasAttribute('data-copy')) copyThen(el, fn, e); else fn(e);
  }
  root.addEventListener('click', function (e) { fire('click', e); });
  root.addEventListener('input', function (e) { fire('input', e); });

  update();
})();
