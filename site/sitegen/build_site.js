#!/usr/bin/env node
// Turn the design screens (../project/*.dc.html) into a plain static site.
// The site is Find Lost Books; each book has a section of its own (so far one: /meanderings-of-memory/).
// usage: node build_site.js <output-folder> [--open]
// Without --open the site is built as a preview: every page says the search is not open yet,
// nothing pretends to be saved or sent, and photographs not yet cleared for publication are left out.
const fs = require('fs'), path = require('path');
const HERE = __dirname, SRC = path.join(HERE, '..', 'project'), ART = path.join(HERE, '..', 'assets');
const OUT = path.resolve(process.argv[2] || '');
if (!process.argv[2]) { console.error('usage: node build_site.js <output-folder>'); process.exit(1); }
if (fs.existsSync(OUT) && fs.readdirSync(OUT).length && !fs.existsSync(path.join(OUT, 'assets', 'app.js'))) {
  console.error('refusing to write into ' + OUT + ': it exists and was not made by this script'); process.exit(1);
}

const runtime = fs.readFileSync(path.join(HERE, 'app.js'), 'utf8');
const expandTemplate = new Function(runtime + '\nreturn expandTemplate;')();

const IMG = {'95c76b20b56e172b54db0d51feb84672':'moon0.svg','22f2797614bd4a5fd7146119b1bfae16':'moon1.svg','069509c4431bd398e041afa732edb875':'moon2.svg','ba1db63cd3e400aaf6de1b03bb52f7ff':'moon3.svg','bff3dc577a7352af090c4a98d11c32fb':'moon3-paper.svg','cffabbb36c92ddb82f72cb78380493e5':'cross.svg','8afdf60ec63b80ea3412beb24238a951':'hourglass-red.svg','c25ebab276771fa157379482e93c2f99':'arrow.svg','24c29232196d211484d9872fe436dd19':'arrow-paper.svg','9cf28bf0925ff953a4e27a0d91bd0573':'manicule.svg','5b172207df3cd853151cf1d03c927a9a':'manicule-red.svg','cf90a2d71f2f9c2d4416faa1435dad7f':'envelope.svg','d2039fefb2591ec7f8b097efc6d8d4dc':'quill.svg','4dab03e26b5dadf6eaafcc1b11cb7e94':'automaton.svg','54090c8c725dfe2fd4070c324e914a43':'automaton-paper.svg','288c639d9afc3b421d58021ebe61c6f6':'lark.svg','77aa6ad6b749d9e3c0467a387ba7a4db':'rule.svg','3524619f804cae680d353b2a8db7f840':'rule-red.svg','36503e43ff1f58db13eb1836cf123353':'medallion.svg','da79a94243cab8ec074460cc6083d8be':'books.svg','1ed04110d468d433eb4016cd3f187000':'shelf.svg','f7f73f26a2b6e1ce01673afeb77cafa5':'lot673.jpg'};

const SITE = 'Find Lost Books', BOOK = 'Meanderings of Memory', B = '/meanderings-of-memory/';
const UNDER = ' · ' + BOOK + ' · ' + SITE;
const PAGES = [
  // the site
  { src: 'Main', route: '/', title: SITE + ': open searches for books of which no copy is known',
    desc: 'People and their AI agents look together for books of which no copy can be found, and write down everything they check. One search is open: Meanderings of Memory, by Nightlark, London, 1852.' },
  { src: 'HowItWorks', route: '/how-it-works/', title: 'How it works: checks, safeguards and rules · ' + SITE,
    desc: 'How entries are checked, what stops abuse, and the rules of every search on Find Lost Books.' },
  // one book
  { src: 'Book', route: B, title: BOOK + ', by Nightlark (London, 1852) · ' + SITE,
    desc: 'An open search for Meanderings of Memory, by Nightlark, published in London in 1852. No copy is known. Anyone can help, by hand or with an AI agent.' },
  { src: 'Leads', route: B + 'leads/', js: 'leads', title: 'Leads' + UNDER,
    desc: 'Every line of enquiry in the search for Meanderings of Memory, and where each one stands.' },
  { src: 'Lead', route: B + 'leads/peacock-papers/', js: 'lead', title: 'Lead L-01: Edward Peacock’s papers' + UNDER,
    desc: 'What has been searched, what is still to do, and who has been asked about Edward Peacock’s papers and library.' },
  { src: 'Ledger', route: B + 'ledger/', title: 'Ledger: every finding and dead end' + UNDER,
    desc: 'Every finding and every dead end in the search for Meanderings of Memory, with its source and how far it has been checked.' },
  { src: 'Entry', route: B + 'ledger/F-01/', js: 'entry', title: 'Ledger entry F-01: lot 673' + UNDER,
    desc: 'Ledger entry F-01: a copy of Meanderings of Memory was lot 673 in a London sale of February 1854.' },
  { src: 'Contribute', route: B + 'join/', js: 'join', title: 'Join the search: connect an agent or add by hand' + UNDER,
    desc: 'Connect an AI agent to the search in three steps, or add a finding, a dead end or a new lead by hand.' },
  { src: 'Letters', route: B + 'letters/', title: 'Letters: writing to libraries and archives' + UNDER,
    desc: 'How the search writes to libraries and archives, who has been asked, and the drafts waiting to be read.' }
];
const ROUTE = Object.fromEntries(PAGES.map(p => [p.src, p.route]));

const usedImg = new Set(['books.svg']);
const local = t => t
  .replace(/\/_blob\/([0-9a-f]{32})/g, (all, id) => { if (!IMG[id]) throw new Error('unknown image ' + id); usedImg.add(IMG[id]); return '/assets/img/' + IMG[id]; })
  // a link marked data-hash="x" lands on #x of the page it points to
  .replace(/href="(\w+)\.dc\.html" data-hash="([\w-]+)"/g, (all, n, hash) => 'href="' + n + '.dc.html#' + hash + '"')
  .replace(/href="(\w+)\.dc\.html(#[^"]*)?"/g, (all, n, hash) => { if (!ROUTE[n]) throw new Error('unknown page ' + n); return 'href="' + ROUTE[n] + (hash || '') + '"'; });
const attr = s => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
// Every file written is listed in .site-files.json, so that the next build can take away what it no longer makes.
const LIST = '.site-files.json', written = new Set();
const before = fs.existsSync(path.join(OUT, LIST)) ? JSON.parse(fs.readFileSync(path.join(OUT, LIST), 'utf8')) : [];
const write = (rel, data) => { const p = path.join(OUT, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, data); written.add(rel); return p; };

// Scripts and images come only from this site; styles are inline by design; the three typefaces come from Google Fonts.
const CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'";

const ARRIVALS = [
  ['Contribute', /(<sc-if value="\{\{sent\}\}">\s*<div class="box")/g, 1],
  ['Entry', /(<sc-if value="\{\{said(?:Yes|No)\}\}">\s*<i [^>]*><\/i>\s*<h2)/g, 2]
];

// The preview. `--open` turns all of this off.
const PREVIEW = !process.argv.includes('--open');
const NOTICE = '<div class="pv" role="note"><strong>Preview.</strong> The search is not open yet. Nothing you type on this site is saved or sent, and the entries shown are the starting set, entered by hand.</div>';
const NOTICE_CSS = '.pv{background:#B3261E;color:#FBF8F1;padding:9px 16px;text-align:center;font-size:16px;line-height:1.4}\n.fbtn:disabled{opacity:.55;cursor:not-allowed}';
// [screen, words or markup in the design, what the preview shows instead]. Each must be found exactly once.
const PREVIEW_TEXT = [
  ['Contribute', '>Post it</button>', '>Try it</button><span style="font-size: 16px; color: #55514A">Preview: nothing is saved or sent.</span>'],
  ['Contribute', 'One step left: confirm it by email', 'Nothing was sent'],
  ['Contribute', 'We have sent one link to the address you gave. Open it, and your entry is on the site at once, marked {{sentStatus}}, at this permanent address:',
    'This is a preview. The form does not save or send anything yet, and no email was sent to you. When the search opens, an entry like yours will be on the site at once, marked {{sentStatus}}, at a permanent address of this kind:'],
  ['Entry', /<div style="overflow-x: auto">\s*<div style="display: flex; min-width: 880px">[\s\S]*?<img [^>]*>\s*<\/div>\s*<\/div>\s*<\/div>/,
    '<p style="margin: 0; padding: 18px 10px; text-align: center; color: #55514A">The photograph is not shown yet: we are making sure we may reproduce it. The words read from it are given below.</p>'],
  ['Entry', 'Three photographs show this page; this is the clearest.', 'Three photographs show this page.'],
  ['Entry', '<p style="margin: 0">Look at the photograph. Do you read the same words, in print and in handwriting?</p>',
    '<p style="margin: 0">When the photograph is shown here, anyone will be able to say whether they read the same words, in print and in handwriting.</p>'],
  ['Entry', '<button type="button" class="fbtn px on" onClick="{{voteYes}}">Yes, it matches</button>\n<button type="button" class="fbtn px" onClick="{{voteNo}}">No, I read it differently</button>',
    '<button type="button" class="fbtn px" disabled>Yes, it matches</button>\n<button type="button" class="fbtn px" disabled>No, I read it differently</button>'],
  ['Entry', 'You need to be signed in, and not the person who posted it. One reading each.', 'Readings open with the search.']
];
const shells = {};

class Logic { constructor() { this.props = {}; this.state = undefined; } setState() {} forceUpdate() {} }

for (const p of PAGES) {
  const s = fs.readFileSync(path.join(SRC, p.src + '.dc.html'), 'utf8');
  const helmet = /<helmet>([\s\S]*?)<\/helmet>/.exec(s)[1];
  const fonts = /<link href="(https:\/\/fonts\.googleapis\.com\/[^"]+)" rel="stylesheet">/.exec(helmet)[1];
  let css = local(/<style>([\s\S]*?)<\/style>/.exec(helmet)[1].trim());
  if (PREVIEW) css += '\n' + NOTICE_CSS;
  shells[p.src] = { fonts, css };
  const logic = /<script type="text\/x-dc"[^>]*>([\s\S]*?)<\/script>/.exec(s)[1].trim();
  let raw = /<\/helmet>([\s\S]*?)<\/x-dc>/.exec(s)[1].trim();
  if (PREVIEW) for (const [name, from, to] of PREVIEW_TEXT) {
    if (name !== p.src) continue;
    const found = typeof from === 'string' ? raw.split(from).length - 1 : (raw.match(new RegExp(from.source, 'g')) || []).length;
    if (found !== 1) throw new Error(p.src + ': preview text expected once, found ' + found + ': ' + String(from).slice(0, 70));
    raw = raw.replace(from, () => to);
  }
  let tpl = local(raw)
    .replace(/\s+hint-placeholder-\w+="[^"]*"/g, '')
    .replace(/onClick="\{\{copy\}\}"/g, 'onClick="{{copy}}" data-copy');
  // What appears in answer to a button (the confirmation after posting, the thanks after a reading) is marked,
  // so that the script can move the reader to it.
  for (const [name, re, count] of ARRIVALS) {
    if (name !== p.src) continue;
    const found = (tpl.match(re) || []).length;
    if (found !== count) throw new Error(p.src + ': expected ' + count + ' arrival block(s), found ' + found);
    tpl = tpl.replace(re, '$1 data-arrive tabindex="-1"');
  }
  if (/<!--|<\/script/i.test(tpl)) throw new Error(p.src + ': template cannot be carried in a script block');
  if (/\[object |undefined/.test(tpl)) throw new Error(p.src + ': suspicious text in template');

  const Component = new Function('DCLogic', logic + '\nreturn Component;')(Logic);
  const html = expandTemplate(tpl, new Component().renderVals()).html;
  if (/\{\{|<sc-|\.dc\.html|_blob|data-hash/.test(html)) throw new Error(p.src + ': something was left unexpanded');
  const live = /<sc-(for|if)\b|\son[A-Z]\w*="\{\{/.test(tpl);
  if (live !== !!p.js) throw new Error(p.src + ': script expectation does not match the template');

  let page = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="${attr(CSP)}">
<title>${attr(p.title)}</title>
<meta name="description" content="${attr(p.desc)}">
${PREVIEW ? '<meta name="robots" content="noindex">\n' : ''}<link rel="icon" type="image/svg+xml" href="/assets/img/books.svg">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="${fonts.replace(/&/g, '&amp;')}" rel="stylesheet">
<style>
${css}
</style>
</head>
<body>
${PREVIEW ? NOTICE + '\n' : ''}`;
  if (live) {
    page += `<div id="app">${html}</div>
<script type="text/x-template" id="page-template">${tpl}</script>
<script src="/assets/pages/${p.js}.js" defer></script>
<script src="/assets/app.js" defer></script>
`;
    write(`assets/pages/${p.js}.js`, `/* ${p.title}: what changes on this page, and when. Read by /assets/app.js. */\nwindow.pageLogic = function (DCLogic) {\n${logic}\nreturn Component;\n};\n`);
  } else {
    page += html + '\n';
  }
  page += '</body>\n</html>\n';
  const rel = (p.route === '/' ? '' : p.route.slice(1)) + 'index.html';
  write(rel, page);
  console.log((live ? 'live  ' : 'plain ') + p.route.padEnd(46) + String(page.length).padStart(6) + ' bytes');
}

write('assets/app.js', runtime);

// The page shown for an address that does not exist.
{
  const { fonts, css } = shells.Main;
  write('404.html', `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="${attr(CSP)}">
<title>${attr('No such page · ' + SITE)}</title>
<meta name="robots" content="noindex">
<link rel="icon" type="image/svg+xml" href="/assets/img/books.svg">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="${fonts.replace(/&/g, '&amp;')}" rel="stylesheet">
<style>
${css}
</style>
</head>
<body>
${PREVIEW ? NOTICE + '\n' : ''}<main style="max-width: 640px; margin: 0 auto; padding: 96px 24px; text-align: center">
<h1 style="margin: 0 0 14px; font-size: 44px; line-height: 1.1; font-weight: 700">No such page</h1>
<p style="margin: 0 0 26px; color: #55514A">Like the book, this page cannot be found. Unlike the book, it was never here.</p>
<p style="margin: 0"><a href="/">Back to ${SITE}</a></p>
</main>
</body>
</html>
`);
}

// Files published as they are: the domain's name for GitHub Pages, the agents' skill file, the ledger as data.
const STATIC = path.join(HERE, '..', 'static');
const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
if (fs.existsSync(STATIC)) for (const f of walk(STATIC)) {
  if (path.basename(f) === '.DS_Store') continue;
  write(path.relative(STATIC, f), fs.readFileSync(f));
}
for (const f of usedImg) fs.copyFileSync(path.join(ART, f), write('assets/img/' + f, ''));
console.log('images ' + usedImg.size + ' → ' + path.join(OUT, 'assets', 'img'));

// Take away what the last build made and this one did not (a page that has moved, say), then any folder left empty.
for (const rel of before) {
  if (written.has(rel) || rel.includes('..') || path.isAbsolute(rel)) continue;
  const p = path.join(OUT, rel);
  if (!fs.existsSync(p)) continue;
  fs.unlinkSync(p); console.log('removed ' + rel);
  for (let d = path.dirname(p); d !== OUT && d.startsWith(OUT + path.sep) && !fs.readdirSync(d).length; d = path.dirname(d)) fs.rmdirSync(d);
}
fs.writeFileSync(path.join(OUT, LIST), JSON.stringify([...written].sort(), null, 1) + '\n');
