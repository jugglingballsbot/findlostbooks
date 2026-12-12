// Local look-check: expand a .dc.html artboard (sc-for, sc-if, {{holes}}) into plain HTML with local sprite files.
const fs = require('fs'), path = require('path');
const BLOBS = {'95c76b20b56e172b54db0d51feb84672':'moon0','22f2797614bd4a5fd7146119b1bfae16':'moon1','069509c4431bd398e041afa732edb875':'moon2','ba1db63cd3e400aaf6de1b03bb52f7ff':'moon3','bff3dc577a7352af090c4a98d11c32fb':'moon3-paper','cffabbb36c92ddb82f72cb78380493e5':'cross','8afdf60ec63b80ea3412beb24238a951':'hourglass-red','c25ebab276771fa157379482e93c2f99':'arrow','24c29232196d211484d9872fe436dd19':'arrow-paper','9cf28bf0925ff953a4e27a0d91bd0573':'manicule','5b172207df3cd853151cf1d03c927a9a':'manicule-red','cf90a2d71f2f9c2d4416faa1435dad7f':'envelope','d2039fefb2591ec7f8b097efc6d8d4dc':'quill','4dab03e26b5dadf6eaafcc1b11cb7e94':'automaton','54090c8c725dfe2fd4070c324e914a43':'automaton-paper','288c639d9afc3b421d58021ebe61c6f6':'lark','77aa6ad6b749d9e3c0467a387ba7a4db':'rule','3524619f804cae680d353b2a8db7f840':'rule-red','36503e43ff1f58db13eb1836cf123353':'medallion','da79a94243cab8ec074460cc6083d8be':'books','1ed04110d468d433eb4016cd3f187000':'shelf','f7f73f26a2b6e1ce01673afeb77cafa5':'lot673.jpg'};
const file = process.argv[2];
const stateArg = process.argv[3] ? JSON.parse(process.argv[3]) : {};
const src = fs.readFileSync(file, 'utf8');
const helmet = /<helmet>([\s\S]*?)<\/helmet>/.exec(src)[1];
const body = /<\/helmet>([\s\S]*?)<\/x-dc>/.exec(src)[1];
const script = /<script type="text\/x-dc"[^>]*>([\s\S]*?)<\/script>/.exec(src)[1];
class DCLogic { constructor() { this.props = {}; this.state = undefined; } setState(s) { this.state = Object.assign({}, this.state, s); } forceUpdate() {} }
const Component = new Function('DCLogic', script + '\nreturn Component;')(DCLogic);
const c = new Component();
if (Object.keys(stateArg).length) c.state = Object.assign({}, c.state, stateArg);
const vals = c.renderVals();
const look = (scope, p) => { p = p.trim(); if (p === 'true') return true; if (p === 'false') return false; return p.split('.').reduce((o, k) => (o == null ? undefined : o[k]), scope); };
function findClose(s, from, tag) { // matching close for a tag opened before `from`
  const re = new RegExp('<' + tag + '\\b|</' + tag + '>', 'g'); re.lastIndex = from; let depth = 1, m;
  while ((m = re.exec(s))) { if (m[0][1] === '/') { depth--; if (!depth) return m.index; } else depth++; }
  throw new Error('unclosed ' + tag);
}
function render(t, scope) {
  let out = '', i = 0;
  const re = /<(sc-for|sc-if)\b([^>]*)>/g; let m;
  while ((m = re.exec(t))) {
    out += holes(t.slice(i, m.index), scope);
    const end = findClose(t, re.lastIndex, m[1]);
    const inner = t.slice(re.lastIndex, end);
    if (m[1] === 'sc-for') {
      const list = look(scope, /list="\{\{([^}]*)\}\}"/.exec(m[2])[1]) || [];
      const as = /as="([^"]*)"/.exec(m[2])[1];
      list.forEach((it, idx) => { out += render(inner, Object.assign({}, scope, { [as]: it, $index: idx })); });
    } else {
      if (look(scope, /value="\{\{([^}]*)\}\}"/.exec(m[2])[1])) out += render(inner, scope);
    }
    i = end + ('</' + m[1] + '>').length; re.lastIndex = i;
  }
  return out + holes(t.slice(i), scope);
}
function holes(t, scope) {
  t = t.replace(/\s(on[A-Z]\w*)="\{\{[^}]*\}\}"/g, '');
  t = t.replace(/\s([\w-]+)="\{\{([^}]*)\}\}"/g, (all, a, p) => { const v = look(scope, p); if (v === false || v == null || typeof v === 'function') return ''; if (v === true) return ' ' + a; return ' ' + a + '="' + String(v).replace(/"/g, '&quot;') + '"'; });
  return t.replace(/\{\{([^}]*)\}\}/g, (all, p) => { const v = look(scope, p); return v == null ? '' : String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;'); });
}
let html = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' + helmet + '</head><body>' + render(body, vals) + '</body></html>';
const root = path.resolve(__dirname, 'assets');
html = html.replaceAll('/assets/img/notturna.webp', 'file://' + path.resolve(__dirname, 'static/assets/img/notturna.webp'));
html = html.replace(/\/_blob\/([0-9a-f]{32})/g, (a, id) => 'file://' + root + '/' + (BLOBS[id] && BLOBS[id].includes('.') ? BLOBS[id] : BLOBS[id] + '.svg')).replace(/href="(\w+)\.dc\.html"/g, 'href="$1.html"');
fs.mkdirSync(path.join(__dirname, 'preview'), { recursive: true });
const out = path.join(__dirname, 'preview', path.basename(file).replace('.dc.html', (process.argv[4] || '') + '.html'));
fs.writeFileSync(out, html); console.log(out);
