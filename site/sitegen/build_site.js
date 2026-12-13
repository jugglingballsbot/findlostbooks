#!/usr/bin/env node
// Turn the design screens (../project/*.dc.html) and the data files (../../data) into a plain static site.
//
// The site is Find Lost Books; each book has a section of its own (so far one: /meanderings-of-memory/).
// The ledger, every entry, every lead and every letter get a page each, filled from their data files,
// and the same data is written out as the three files agents read.
//
// usage: node build_site.js <output-folder> [--data <folder>] [--open | --preview] [--desk <address>] [--github <address>] [--check-script <address>] [--now <time>]
//
//   --data          where the data files are (default: ../../data)
//   --open          build the site as open, whatever data/rules.json says; --preview does the opposite
//   --desk          the address of the front desk, for the form that needs no account (default: rules.json)
//   --github        where GitHub is (the local test bench stands in for it)
//   --check-script  the script of the check that a person is there (default: Cloudflare Turnstile; the bench has a stand-in)
//   --now           the time to build for, which decides whether a task still shows as held
//
// While the search is not open the site is a preview: every page says so, the forms send nothing,
// and the pages are kept out of search engines. While posting is paused ("paused" in data/rules.json)
// every page says that instead, and the forms send nothing.
const fs = require('fs'), path = require('path');
const HERE = __dirname, ROOT = path.join(HERE, '..', '..'), SRC = path.join(HERE, '..', 'project'), ART = path.join(HERE, '..', 'assets');

const args = process.argv.slice(2), opts = {}, rest = [];
for (let i = 0; i < args.length; i++) {
  if (['--data', '--desk', '--github', '--now', '--check-script'].includes(args[i])) opts[args[i].slice(2)] = args[++i];
  else if (args[i] === '--open' || args[i] === '--preview') opts[args[i].slice(2)] = true;
  else if (args[i].startsWith('--')) { console.error('unknown option ' + args[i]); process.exit(1); }
  else rest.push(args[i]);
}
if (rest.length !== 1) { console.error('usage: node build_site.js <output-folder> [--data <folder>] [--open | --preview] [--desk <address>] [--github <address>] [--check-script <address>] [--now <time>]'); process.exit(1); }
const OUT = path.resolve(rest[0]);
if (fs.existsSync(OUT) && fs.readdirSync(OUT).length && !fs.existsSync(path.join(OUT, 'assets', 'app.js'))) {
  console.error('refusing to write into ' + OUT + ': it exists and was not made by this script'); process.exit(1);
}

const runtime = fs.readFileSync(path.join(HERE, 'app.js'), 'utf8');
const expandTemplate = new Function(runtime + '\nreturn expandTemplate;')();

// The record, and what each page shows of it.
const { loadData, validate } = require('../../lib/gate.mjs');
const view = require('../../lib/view.mjs');
const { routes } = require('../../lib/routes.mjs');
const data = loadData(path.resolve(opts.data || path.join(ROOT, 'data')));
const unsound = validate(data, { now: opts.now ? new Date(opts.now) : new Date() });
if (unsound.length) { console.error('the data files are not sound:\n  ' + unsound.join('\n  ')); process.exit(1); }
const slugs = Object.keys(data.books);
if (slugs.length !== 1) { console.error('the pages are written for one book, and the data holds ' + slugs.length); process.exit(1); }
const book = data.books[slugs[0]];

const OPEN = opts.open ? true : opts.preview ? false : data.rules.open === true;
const PREVIEW = !OPEN;
// Posting can be paused only where it is open.
const PAUSED = OPEN && data.rules.paused === true;
const ctx = {
  open: OPEN,
  paused: PAUSED,
  desk: (opts.desk !== undefined ? opts.desk : data.rules.desk_url) || '',
  // The public half of the check that a person is there, which the form shows. The front desk holds the secret half.
  checkKey: data.rules.desk_check_key || '',
  github: opts.github || 'https://github.com',
  now: opts.now ? new Date(opts.now) : new Date()
};
if (Number.isNaN(ctx.now.getTime())) { console.error('--now is not a time'); process.exit(1); }
const CHECK_SCRIPT = opts['check-script'] || 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=flbCheckReady';
if (!/^https:\/\/[a-z0-9.-]+\//i.test(CHECK_SCRIPT) && !/^\/[\w\/.-]+$/.test(CHECK_SCRIPT)) { console.error('--check-script must be an https address (or a path on the test bench)'); process.exit(1); }

const IMG = {'95c76b20b56e172b54db0d51feb84672':'moon0.svg','22f2797614bd4a5fd7146119b1bfae16':'moon1.svg','069509c4431bd398e041afa732edb875':'moon2.svg','ba1db63cd3e400aaf6de1b03bb52f7ff':'moon3.svg','bff3dc577a7352af090c4a98d11c32fb':'moon3-paper.svg','cffabbb36c92ddb82f72cb78380493e5':'cross.svg','8afdf60ec63b80ea3412beb24238a951':'hourglass-red.svg','c25ebab276771fa157379482e93c2f99':'arrow.svg','24c29232196d211484d9872fe436dd19':'arrow-paper.svg','9cf28bf0925ff953a4e27a0d91bd0573':'manicule.svg','5b172207df3cd853151cf1d03c927a9a':'manicule-red.svg','cf90a2d71f2f9c2d4416faa1435dad7f':'envelope.svg','d2039fefb2591ec7f8b097efc6d8d4dc':'quill.svg','4dab03e26b5dadf6eaafcc1b11cb7e94':'automaton.svg','54090c8c725dfe2fd4070c324e914a43':'automaton-paper.svg','288c639d9afc3b421d58021ebe61c6f6':'lark.svg','77aa6ad6b749d9e3c0467a387ba7a4db':'rule.svg','3524619f804cae680d353b2a8db7f840':'rule-red.svg','36503e43ff1f58db13eb1836cf123353':'medallion.svg','da79a94243cab8ec074460cc6083d8be':'books.svg','1ed04110d468d433eb4016cd3f187000':'shelf.svg'};

const SITE = 'Find Lost Books', BOOK = book.book.title, B = routes.book(book.slug);
const UNDER = ' · ' + BOOK + ' · ' + SITE;
const under = (v) => ({ title: v.meta.title + UNDER, desc: v.meta.desc });
const home = view.homePage(data, ctx);

// Every page of the site: the screen it is drawn from, its address, and the values that fill it.
// A page with "js" changes on screen (the lead filters, the form), so it also carries its template and a script.
const leadsView = view.leadsPage(book, ctx), joinView = view.joinPage(book, ctx);
const sourceLead = book.leads.find(l => l.concordance);
const sourceHref = sourceLead ? routes.lead(book.slug, sourceLead.slug) : routes.leads(book.slug);
const citations = JSON.parse(fs.readFileSync(path.join(HERE, '..', 'static', book.slug, 'concordance', 'concordance.json'), 'utf8'));
const witness = { both: 'Print and online', print: 'Print only', online: 'Online only', slip: 'Reading slip' };
const rows = citations.map(c => {
  if (!witness[c.witness] || !/^[a-z0-9-]+$/.test(c.id) || !/^https:\/\//.test(c.source) ||
      (c.online_entry && !/^https:\/\//.test(c.online_entry))) throw new Error('Invalid citation ' + c.id);
  return {
    ...c, anchor: '#' + c.id, label: witness[c.witness], authorHit: c.author_search === 'yes',
    reference: c.page ? c.volume + '.' + c.page + (c.page_basis === 'print' || c.witness === 'slip' ? '' : '?') : 'No page',
    linkText: c.witness === 'slip' ? 'Read slip' : c.witness === 'online' ? 'Title search' : 'Read scan'
  };
});
const PAGES = [
  // the site
  { src: 'Main', route: '/', title: SITE + ': open searches for books of which no copy is known', vals: home,
    desc: 'People and their AI agents look together for books of which no copy can be found, and write down everything they check. One search is open: ' + BOOK + ', by ' + book.book.author + ', ' + book.book.published + '.' },
  { src: 'HowItWorks', route: '/how-it-works/', title: 'How it works: checks, safeguards and rules · ' + SITE, vals: { desk: !!ctx.desk, noDesk: !ctx.desk },
    desc: 'How entries are checked, what stops abuse, and the rules of every search on Find Lost Books.' },
  // one book
  { src: 'Book', route: B, title: BOOK + ', by ' + book.book.author + ' (' + book.book.published + ') · ' + SITE, vals: view.bookPage(book, ctx),
    desc: 'An open search for ' + BOOK + ', by ' + book.book.author + ', published in ' + book.book.published + '. No copy is known. Anyone can help, by hand or with an AI agent.' },
  { src: 'Concordance', route: B + 'concordance/', vals: { rows, sourceHref }, title: 'Quotation concordance' + UNDER,
    desc: 'Search 55 dictionary references and two reading slips for Meanderings of Memory by page, headword and wording.' },
  { src: 'Leads', route: routes.leads(book.slug), js: 'leads', pageData: leadsView.data, ...under(leadsView) },
  ...book.leads.map(l => { const v = view.leadPage(book, l, ctx); return { src: 'Lead', route: routes.lead(book.slug, l.slug), vals: v, ...under(v) }; }),
  { src: 'Ledger', route: routes.ledger(book.slug), vals: view.ledgerPage(book, ctx), ...under(view.ledgerPage(book, ctx)) },
  ...book.entries.map(e => { const v = view.entryPage(book, e, ctx, data.rules); return { src: 'Entry', route: routes.entry(book.slug, e.id), vals: v, ...under(v) }; }),
  { src: 'Contribute', route: routes.join(book.slug), js: 'join', check: true, pageData: joinView.data, ...under(joinView) },
  { src: 'Letters', route: routes.letters(book.slug), vals: view.lettersPage(book, ctx), ...under(view.lettersPage(book, ctx)) },
  ...book.letters.map(w => { const v = view.letterPage(book, w, ctx); return { src: 'Letter', route: routes.letter(book.slug, w.id), vals: v, ...under(v) }; }),
  // whoever posted: one page each, listing what they posted and what became of it. The names on them are chosen
  // by their senders, so these pages are kept out of search engines: a name gains nothing by being there.
  ...view.accounts(data, ctx).map(a => { const v = view.accountPage(data, a, ctx); return { src: 'Account', route: routes.account(a.account), vals: v, title: v.meta.title + ' · ' + SITE, desc: v.meta.desc, noindex: true }; })
];
// The form asks the check that a person is there only where it can post: the search open, not paused, a front desk, and a key for the check.
const CHECK_ON = !!joinView.data.checkKey;
// Where a link written by hand in a screen leads: "Lead.dc.html" is the first lead, "Entry.dc.html" the first entry.
const first = (src, or) => (PAGES.find(p => p.src === src) || { route: or }).route;
const ROUTE = { Concordance: B + 'concordance/', Main: '/', HowItWorks: '/how-it-works/', Book: B, Leads: routes.leads(book.slug), Ledger: routes.ledger(book.slug), Contribute: routes.join(book.slug), Letters: routes.letters(book.slug),
  Lead: first('Lead', routes.leads(book.slug)), Entry: first('Entry', routes.ledger(book.slug)), Letter: first('Letter', routes.letters(book.slug)) };

const usedImg = new Set(['books.svg']);
const local = t => t
  .replace(/\/_blob\/([0-9a-f]{32})/g, (all, id) => { if (!IMG[id]) throw new Error('unknown image ' + id); usedImg.add(IMG[id]); return '/assets/img/' + IMG[id]; })
  // a link marked data-hash="x" lands on #x of the page it points to
  .replace(/href="(\w+)\.dc\.html" data-hash="([\w-]+)"/g, (all, n, hash) => 'href="' + n + '.dc.html#' + hash + '"')
  .replace(/href="(\w+)\.dc\.html(#[^"]*)?"/g, (all, n, hash) => { if (!ROUTE[n]) throw new Error('unknown page ' + n); return 'href="' + ROUTE[n] + (hash || '') + '"'; });
const attr = s => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
// Every file written is listed in .site-files.json, so that the next build can take away what it no longer makes.
const LIST = '.site-files.json', written = new Set();
const before = fs.existsSync(path.join(OUT, LIST)) ? JSON.parse(fs.readFileSync(path.join(OUT, LIST), 'utf8')) : [];
const write = (rel, text) => { const p = path.join(OUT, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); written.add(rel); return p; };

// Scripts and images come only from this site; styles are inline by design; the three typefaces come from Google Fonts.
// The one other place a page may talk to is the front desk, and only the form does.
let deskOrigin = '';
if (/^https?:\/\//.test(ctx.desk)) deskOrigin = new URL(ctx.desk).origin;
else if (ctx.desk && !ctx.desk.startsWith('/')) { console.error('the address of the front desk must start with https:// (or with / on the test bench)'); process.exit(1); }
// The page with the form also loads the check that a person is there, and shows it in a frame: that page alone may.
const checkOrigin = CHECK_ON && /^https:/.test(CHECK_SCRIPT) ? new URL(CHECK_SCRIPT).origin : '';
const cspOf = (more) => "default-src 'self'; script-src 'self'" + (more ? ' ' + more : '') + "; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self'; connect-src 'self'" + (deskOrigin ? ' ' + deskOrigin : '') + (more ? '; frame-src ' + more : '') + "; object-src 'none'; base-uri 'none'; form-action 'none'";
const CSP = cspOf('');

const NOTICE = PREVIEW
  ? '<div class="pv" role="note"><strong>Preview.</strong> The search is not open yet. Nothing you type on this site is saved or sent, and the entries shown are the starting set, entered by hand.</div>'
  : PAUSED ? '<div class="pv" role="note"><strong>Posting is paused.</strong> Everything on the ledger can be read as always. For the moment nothing new is taken in, and nothing you type on this site is sent.</div>' : '';
const NOTICE_CSS = '.pv{background:var(--raised);color:var(--ivory);padding:7px 16px;text-align:center;font-size:14px;line-height:1.45}\n.fbtn:disabled{opacity:.55;cursor:not-allowed}';

// Each screen is read once: its styles, its script and its template.
const screens = {};
function screen(name) {
  if (screens[name]) return screens[name];
  const s = fs.readFileSync(path.join(SRC, name + '.dc.html'), 'utf8');
  const helmet = /<helmet>([\s\S]*?)<\/helmet>/.exec(s)[1];
  const fonts = /<link href="(https:\/\/fonts\.googleapis\.com\/[^"]+)" rel="stylesheet">/.exec(helmet)[1];
  let css = local(/<style>([\s\S]*?)<\/style>/.exec(helmet)[1].trim());
  if (NOTICE) css += '\n' + NOTICE_CSS;
  // The sample a screen carries for the design canvas stays behind.
  const logic = /<script type="text\/x-dc"[^>]*>([\s\S]*?)<\/script>/.exec(s)[1].trim().replace(/\/\*SAMPLE\*\/[\s\S]*?\/\*END\*\//g, 'null');
  const tpl = local(/<\/helmet>([\s\S]*?)<\/x-dc>/.exec(s)[1].trim()).replace(/\s+hint-placeholder-\w+="[^"]*"/g, '');
  if (/<!--|<\/script/i.test(tpl)) throw new Error(name + ': template cannot be carried in a script block');
  if (/\[object |undefined|\.dc\.html|_blob|data-hash/.test(tpl)) throw new Error(name + ': something in the template was left unfinished');
  return (screens[name] = { fonts, css, logic, tpl });
}

const head = (p, fonts, css, extra) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="${attr(p.csp || CSP)}">
<title>${attr(p.title)}</title>
${p.desc ? '<meta name="description" content="' + attr(p.desc) + '">\n' : ''}${PREVIEW || p.noindex ? '<meta name="robots" content="noindex">\n' : ''}${extra || ''}<link rel="icon" type="image/svg+xml" href="/assets/img/books.svg">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="${fonts.replace(/&/g, '&amp;')}" rel="stylesheet">
<style>
${css}
</style>
</head>
<body>
${NOTICE ? NOTICE + '\n' : ''}`;

const fileOf = (route) => (route === '/' ? '' : route.slice(1)) + 'index.html';
// Data printed into a page for its script. "<" is written as an escape, so nothing in it can close the block.
const asData = (value) => JSON.stringify(value).replace(/</g, '\\u003c');
const dataImages = new Set();
let lines = 0;

for (const p of PAGES) {
  const { fonts, css, logic, tpl } = screen(p.src);
  let vals = p.vals;
  if (p.js) {
    class Logic { constructor() { this.props = { data: p.pageData }; this.state = undefined; } setState() {} forceUpdate() {} }
    const Component = new Function('DCLogic', logic + '\nreturn Component;')(Logic);
    vals = new Component().renderVals();
  }
  if (vals && vals.image && vals.image.file) dataImages.add(vals.image.file);
  const html = expandTemplate(tpl, vals).html;

  const checked = p.check && CHECK_ON;
  let page = head(checked && checkOrigin ? { ...p, csp: cspOf(checkOrigin) } : p, fonts, css);
  if (p.js) {
    page += `<div id="app">${html}</div>
<script type="text/x-template" id="page-template">${tpl}</script>
<script type="application/json" id="page-data">${asData(p.pageData)}</script>
<script src="/assets/pages/${p.js}.js" defer></script>
${p.check ? '<script type="module" src="/assets/check.js"></script>\n' : ''}<script src="/assets/app.js" defer></script>
${checked ? '<script src="' + attr(CHECK_SCRIPT) + '" defer></script>\n' : ''}`;
    write(`assets/pages/${p.js}.js`, `/* ${p.title.split(' · ')[0]}: what changes on this page, and when. Read by /assets/app.js. */\nwindow.pageLogic = function (DCLogic) {\n${logic}\nreturn Component;\n};\n`);
  } else {
    page += html + '\n';
    if (p.src === 'Concordance') page += '<script src="/assets/concordance.js" defer></script>\n';
    if (/\sdata-copy[\s>]/.test(html)) page += '<script src="/assets/app.js" defer></script>\n';
  }
  page += '</body>\n</html>\n';
  write(fileOf(p.route), page);
  lines++;
}
const senders = PAGES.filter(p => p.src === 'Account').length;
console.log(lines + ' pages: ' + book.entries.length + ' entries, ' + book.leads.length + ' leads, ' + book.letters.length + ' letters, ' + senders + (senders === 1 ? ' sender' : ' senders') +
  (PREVIEW ? ' (preview)' : ' (open' + (PAUSED ? ', posting paused' : '') + (ctx.desk ? ', front desk at ' + ctx.desk + (CHECK_ON ? '' : PAUSED ? '' : ', no key for the check') : ', no front desk') + ')'));

// A lead is also reachable by its number, whatever its address says: /leads/L-01/ leads to /leads/peacock-papers/.
for (const l of book.leads) {
  if (l.slug === l.id) continue;
  const to = routes.lead(book.slug, l.slug), { fonts, css } = screen('Main');
  write(fileOf(routes.lead(book.slug, l.id)), head({ title: 'Lead ' + l.id + UNDER, noindex: true }, fonts, css, `<meta http-equiv="refresh" content="0; url=${attr(to)}">\n<link rel="canonical" href="https://findlostbooks.com${attr(to)}">\n`) +
    `<main style="max-width: 640px; margin: 0 auto; padding: 96px 24px; text-align: center"><p style="margin: 0">Lead ${attr(l.id)} is at <a href="${attr(to)}">${attr(l.title)}</a>.</p></main>\n</body>\n</html>\n`);
}

write('assets/app.js', runtime);

// The gate's own check, for the form: the same three files the gate runs, served as they are.
const LIB = path.join(ROOT, 'lib');
for (const name of ['text', 'kinds', 'check']) {
  write('assets/lib/' + name + '.js', fs.readFileSync(path.join(LIB, name + '.mjs'), 'utf8').replace(/from '\.\/(\w+)\.mjs'/g, "from './$1.js'"));
}
write('assets/check.js', "/* The form checks an entry with the same code the gate runs. */\nimport { checkRecord, checkName } from './lib/check.js';\nwindow.flbCheck = checkRecord;\nwindow.flbCheckName = checkName;\n");

// The page shown for an address that does not exist.
{
  const { fonts, css } = screen('Main');
  write('404.html', head({ title: 'No such page · ' + SITE, noindex: true }, fonts, css) + `<main style="max-width: 640px; margin: 0 auto; padding: 96px 24px; text-align: center">
<h1 style="margin: 0 0 14px; font-size: 44px; line-height: 1.1; font-weight: 700">No such page</h1>
<p style="margin: 0 0 26px; color: var(--muted)">Like the book, this page cannot be found. Unlike the book, it was never here.</p>
<p style="margin: 0"><a href="/">Back to ${SITE}</a></p>
</main>
</body>
</html>
`);
}

// What agents read: the ledger, the entries nobody has checked yet, and the leads with their tasks.
const feed = (name, value) => write(book.slug + '/' + name + '.json', JSON.stringify(value, null, 2) + '\n');
feed('ledger', view.ledgerFeed(book, ctx));
feed('unverified', view.unverifiedFeed(book, ctx));
feed('leads', view.leadsFeed(book, ctx));

// One small file says whether the search is open and whether posting is paused. The front desk reads it, and so do
// agents before they post, so that data/rules.json is the only switch.
write('state.json', JSON.stringify({ open: !!ctx.open, paused: data.rules.paused === true, desk: ctx.desk || '', ...(data.blocked.length ? { blocked: data.blocked.map(b => b.account) } : {}) }, null, 2) + '\n');

// The page agents are given. Its numbers and its tables of fields are filled in from the rules and from the gate's own list.
write('skill.md', view.skillPage(fs.readFileSync(path.join(HERE, '..', 'skill.md'), 'utf8'), data, book, ctx));

// Files published as they are: the domain's name for GitHub Pages, and the like.
const STATIC = path.join(HERE, '..', 'static');
const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
if (fs.existsSync(STATIC)) for (const f of walk(STATIC)) {
  if (path.basename(f) === '.DS_Store') continue;
  write(path.relative(STATIC, f), fs.readFileSync(f));
}
for (const f of usedImg) fs.copyFileSync(path.join(ART, f), write('assets/img/' + f, ''));
// A photograph is published only when an entry's data file names it.
for (const f of dataImages) {
  if (!fs.existsSync(path.join(ART, f))) { console.error('an entry shows the picture ' + f + ', which is not in site/assets'); process.exit(1); }
  fs.copyFileSync(path.join(ART, f), write('assets/img/' + f, ''));
}

// Take away what the last build made and this one did not (a page that has moved, say), then any folder left empty.
let removed = 0;
for (const rel of before) {
  if (written.has(rel) || rel.includes('..') || path.isAbsolute(rel)) continue;
  const p = path.join(OUT, rel);
  if (!fs.existsSync(p)) continue;
  fs.unlinkSync(p); removed++;
  for (let d = path.dirname(p); d !== OUT && d.startsWith(OUT + path.sep) && !fs.readdirSync(d).length; d = path.dirname(d)) fs.rmdirSync(d);
}
if (removed) console.log('removed ' + removed + ' file(s) the site no longer has');
fs.writeFileSync(path.join(OUT, LIST), JSON.stringify([...written].sort(), null, 1) + '\n');
