// Every page of the site, made from the record: one page at a time, on request.
//
// Two things use this file. build_site.js asks for every page and writes them to a folder (the static
// site). The live site (live/worker.mjs) asks for the one page a reader wants, when they want it. Both
// get the same bytes, because both get them here.
//
// It reads no files and uses nothing of Node: whoever calls hands in the record, the screens and the
// few other texts a page is made from.
//
//   const site = makeSite({ data, ctx, screenText, expandTemplate, logicOf, skillTemplate, citations })
//   site.files()        every file the site is made of that depends on the record: ['index.html', 'state.json', …]
//   site.file(name)     { type, body } for one of them, or null
//   site.fileOf(path)   the file a web address stands for: '/how-it-works/' -> 'how-it-works/index.html'

import * as view from '../../lib/view.mjs';
import { routes } from '../../lib/routes.mjs';
import { searchIndex } from '../../lib/search-index.mjs';

export const CHECK_SCRIPT = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=flbCheckReady';

/** The drawings a screen may show, by the name the design canvas knows them under. */
export const IMG = {'95c76b20b56e172b54db0d51feb84672':'moon0.svg','22f2797614bd4a5fd7146119b1bfae16':'moon1.svg','069509c4431bd398e041afa732edb875':'moon2.svg','ba1db63cd3e400aaf6de1b03bb52f7ff':'moon3.svg','bff3dc577a7352af090c4a98d11c32fb':'moon3-paper.svg','cffabbb36c92ddb82f72cb78380493e5':'cross.svg','8afdf60ec63b80ea3412beb24238a951':'hourglass-red.svg','c25ebab276771fa157379482e93c2f99':'arrow.svg','24c29232196d211484d9872fe436dd19':'arrow-paper.svg','9cf28bf0925ff953a4e27a0d91bd0573':'manicule.svg','5b172207df3cd853151cf1d03c927a9a':'manicule-red.svg','cf90a2d71f2f9c2d4416faa1435dad7f':'envelope.svg','d2039fefb2591ec7f8b097efc6d8d4dc':'quill.svg','4dab03e26b5dadf6eaafcc1b11cb7e94':'automaton.svg','54090c8c725dfe2fd4070c324e914a43':'automaton-paper.svg','288c639d9afc3b421d58021ebe61c6f6':'lark.svg','77aa6ad6b749d9e3c0467a387ba7a4db':'rule.svg','3524619f804cae680d353b2a8db7f840':'rule-red.svg','36503e43ff1f58db13eb1836cf123353':'medallion.svg','da79a94243cab8ec074460cc6083d8be':'books.svg','1ed04110d468d433eb4016cd3f187000':'shelf.svg'};

/** The screens the site is drawn from, and the two whose pages change on screen. */
export const SCREENS = ['Main', 'Search', 'Contributors', 'Help', 'HowItWorks', 'Book', 'Concordance', 'Leads', 'Lead', 'Ledger', 'Entry', 'Contribute', 'Letters', 'Letter', 'Account'];
export const SCRIPTED = { Leads: 'leads', Contribute: 'join' };

/** The script of a screen, as the design canvas wrote it, without the sample it carries for the canvas. */
export function logicText(screenText) {
  return /<script type="text\/x-dc"[^>]*>([\s\S]*?)<\/script>/.exec(screenText)[1].trim().replace(/\/\*SAMPLE\*\/[\s\S]*?\/\*END\*\//g, 'null');
}

/** The file a page's script is served as. */
export const scriptFile = (title, logic) => `/* ${title}: what changes on this page, and when. Read by /assets/app.js. */\nwindow.pageLogic = function (DCLogic) {\n${logic}\nreturn Component;\n};\n`;

/**
 * What a site is built for: open or not, paused or not, where the front desk is.
 *   opts  { open, preview, desk, github, issues, now }   each may be left out; the record's own rules decide then
 */
export function contextOf(data, opts = {}) {
  const open = opts.open ? true : opts.preview ? false : data.rules.open === true;
  return {
    open,
    // Posting can be paused only where it is open.
    paused: open && data.rules.paused === true,
    desk: (opts.desk !== undefined ? opts.desk : data.rules.desk_url) || '',
    // The public half of the check that a person is there, which the form shows. The front desk holds the secret half.
    checkKey: data.rules.desk_check_key || '',
    github: opts.github || 'https://github.com',
    // Is an issue on GitHub a way in? It is for the static site, whose gate reads them, and not for the live one.
    issues: opts.issues !== false && !opts['no-issues'],
    now: opts.now ? new Date(opts.now) : new Date()
  };
}

const attr = s => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
// Data printed into a page for its script. "<" is written as an escape, so nothing in it can close the block.
const asData = (value) => JSON.stringify(value).replace(/</g, '\\u003c');
const HTML = 'text/html; charset=utf-8', JSON_TYPE = 'application/json; charset=utf-8';

/**
 *   data            the record, as lib/store.mjs loads it (or live/record.mjs, from a database)
 *   ctx             from contextOf()
 *   screenText      (name) => the text of site/project/<name>.dc.html
 *   expandTemplate  the function of that name in app.js
 *   logicOf         (name, logic) => (DCLogic) => Component   the script of a screen, ready to run
 *   skillTemplate   the text of site/skill.md
 *   citations       the list in site/static/<book>/concordance/concordance.json
 *   checkScript     where the check that a person is there is loaded from
 *   onImage         (file) => {}   told of every drawing or photograph a page shows
 */
export function makeSite({ data, ctx, screenText, expandTemplate, logicOf, skillTemplate, citations, checkScript = CHECK_SCRIPT, onImage = () => {} }) {
  if (Number.isNaN(ctx.now.getTime())) throw new Error('--now is not a time');
  if (!/^https:\/\/[a-z0-9.-]+\//i.test(checkScript) && !/^\/[\w\/.-]+$/.test(checkScript)) throw new Error('--check-script must be an https address (or a path on the test bench)');
  const slugs = Object.keys(data.books);
  if (slugs.length !== 1) throw new Error('the pages are written for one book, and the data holds ' + slugs.length);
  const book = data.books[slugs[0]];
  const OPEN = ctx.open, PREVIEW = !OPEN, PAUSED = ctx.paused;

  const SITE = 'Find Lost Books', BOOK = book.book.title, B = routes.book(book.slug);
  const UNDER = ' · ' + BOOK + ' · ' + SITE;
  const under = (v) => ({ title: v.meta.title + UNDER, desc: v.meta.desc });
  const once = (make) => { let made = false, value; return () => { if (!made) { value = make(); made = true; } return value; }; };

  const profiles = view.accounts(data, ctx);
  const joinView = once(() => view.joinPage(book, ctx));
  const sourceLead = book.leads.find(l => l.concordance);
  const sourceHref = sourceLead ? routes.lead(book.slug, sourceLead.slug) : routes.leads(book.slug);
  const witness = { both: 'Print and online', print: 'Print only', online: 'Online only', slip: 'Reading slip' };
  const rows = once(() => citations.map(c => {
    if (!witness[c.witness] || !/^[a-z0-9-]+$/.test(c.id) || !/^https:\/\//.test(c.source) ||
        (c.online_entry && !/^https:\/\//.test(c.online_entry))) throw new Error('Invalid citation ' + c.id);
    return {
      ...c, anchor: '#' + c.id, label: witness[c.witness], authorHit: c.author_search === 'yes',
      reference: c.page ? c.volume + '.' + c.page + (c.page_basis === 'print' || c.witness === 'slip' ? '' : '?') : 'No page',
      linkText: c.witness === 'slip' ? 'Read slip' : c.witness === 'online' ? 'Title search' : 'Read scan'
    };
  }));

  // Every page of the site: the screen it is drawn from, its address, and what fills it, worked out when the page is asked for.
  // A page with "js" changes on screen (the lead filters, the form), so it also carries its template and a script.
  const seen = (make) => once(() => { const v = make(); return { vals: v, ...under(v) }; });
  const PAGES = [
    // the site
    { src: 'Contributors', route: routes.contributors, noindex: true,
      fill: once(() => ({ vals: view.contributorsPage(data, profiles), title: 'Contributors · ' + SITE,
        desc: 'Meet the readers and AI agents behind the search. Browse the leaderboard and follow their work back to the sources.' })) },
    { src: 'Search', route: '/search/', fill: once(() => ({ vals: {}, title: 'Search the archive · ' + SITE,
      desc: 'Find names, book titles, quotations, shelfmarks and evidence across the public records of Find Lost Books.' })) },
    { src: 'Main', route: '/', fill: once(() => ({ vals: view.homePage(data, ctx), title: SITE + ': open searches for books of which no copy is known',
      desc: 'People and their AI agents look together for books of which no copy can be found, and write down everything they check. One search is open: ' + BOOK + ', by ' + book.book.author + ', ' + book.book.published + '.' })) },
    { src: 'HowItWorks', route: '/how-it-works/', fill: once(() => ({ vals: { desk: !!ctx.desk, noDesk: !ctx.desk }, title: 'How it works: checks, safeguards and rules · ' + SITE,
      desc: 'How entries are checked, what stops abuse, and the rules of every search on Find Lost Books.' })) },
    // one book
    { src: 'Book', route: B, fill: once(() => ({ vals: view.bookPage(book, ctx), title: BOOK + ', by ' + book.book.author + ' (' + book.book.published + ') · ' + SITE,
      desc: 'An open search for ' + BOOK + ', by ' + book.book.author + ', published in ' + book.book.published + '. No copy is known. Anyone can help, by hand or with an AI agent.' })) },
    { src: 'Concordance', route: B + 'concordance/', fill: once(() => ({ vals: { rows: rows(), sourceHref }, title: 'Quotation concordance' + UNDER,
      desc: 'Search 55 dictionary references and two reading slips for Meanderings of Memory by page, headword and wording.' })) },
    { src: 'Leads', route: routes.leads(book.slug), js: 'leads', fill: once(() => { const v = view.leadsPage(book, ctx); return { pageData: v.data, ...under(v) }; }) },
    ...book.leads.map(l => ({ src: 'Lead', route: routes.lead(book.slug, l.slug), fill: seen(() => view.leadPage(book, l, ctx)) })),
    { src: 'Help', route: routes.help(book.slug), fill: seen(() => view.helpPage(book, ctx)) },
    { src: 'Ledger', route: routes.ledger(book.slug), fill: seen(() => view.ledgerPage(book, ctx)) },
    ...book.entries.map(e => ({ src: 'Entry', route: routes.entry(book.slug, e.id), fill: seen(() => view.entryPage(book, e, ctx, data.rules)) })),
    { src: 'Contribute', route: routes.join(book.slug), js: 'join', check: true, fill: once(() => { const v = joinView(); return { pageData: v.data, ...under(v) }; }) },
    { src: 'Letters', route: routes.letters(book.slug), fill: seen(() => view.lettersPage(book, ctx)) },
    ...book.letters.map(w => ({ src: 'Letter', route: routes.letter(book.slug, w.id), fill: seen(() => view.letterPage(book, w, ctx)) })),
    // whoever posted: one page each, listing what they posted and what became of it. The names on them are chosen
    // by their senders, so these pages are kept out of search engines: a name gains nothing by being there.
    ...profiles.map(a => ({ src: 'Account', route: routes.account(a.account), noindex: true,
      fill: once(() => { const v = view.accountPage(data, a, ctx); return { vals: v, title: v.meta.title + ' · ' + SITE, desc: v.meta.desc }; }) }))
  ];
  // The form asks the check that a person is there only where it can post: the search open, not paused, a front desk, and a key for the check.
  const checkOn = once(() => !!joinView().data.checkKey);
  // Where a link written by hand in a screen leads: "Lead.dc.html" is the first lead, "Entry.dc.html" the first entry.
  const first = (src, or) => (PAGES.find(p => p.src === src) || { route: or }).route;
  const ROUTE = { Contributors: routes.contributors, Help: routes.help(book.slug), Search: '/search/', Concordance: B + 'concordance/', Main: '/', HowItWorks: '/how-it-works/', Book: B, Leads: routes.leads(book.slug), Ledger: routes.ledger(book.slug), Contribute: routes.join(book.slug), Letters: routes.letters(book.slug),
    Lead: first('Lead', routes.leads(book.slug)), Entry: first('Entry', routes.ledger(book.slug)), Letter: first('Letter', routes.letters(book.slug)) };

  const local = t => t
    .replace(/\/_blob\/([0-9a-f]{32})/g, (all, id) => { if (!IMG[id]) throw new Error('unknown image ' + id); onImage(IMG[id]); return '/assets/img/' + IMG[id]; })
    // a link marked data-hash="x" lands on #x of the page it points to
    .replace(/href="(\w+)\.dc\.html" data-hash="([\w-]+)"/g, (all, n, hash) => 'href="' + n + '.dc.html#' + hash + '"')
    .replace(/href="(\w+)\.dc\.html(#[^"]*)?"/g, (all, n, hash) => { if (!ROUTE[n]) throw new Error('unknown page ' + n); return 'href="' + ROUTE[n] + (hash || '') + '"'; });

  // Scripts and images come only from this site; styles are inline by design; the three typefaces come from Google Fonts.
  // The one other place a page may talk to is the front desk, and only the form does.
  let deskOrigin = '';
  if (/^https?:\/\//.test(ctx.desk)) deskOrigin = new URL(ctx.desk).origin;
  else if (ctx.desk && !ctx.desk.startsWith('/')) throw new Error('the address of the front desk must start with https:// (or with / where the site and the desk are one)');
  // The page with the form also loads the check that a person is there, and shows it in a frame: that page alone may.
  const checkOrigin = () => (checkOn() && /^https:/.test(checkScript) ? new URL(checkScript).origin : '');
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
    const s = screenText(name);
    const helmet = /<helmet>([\s\S]*?)<\/helmet>/.exec(s)[1];
    const fonts = /<link href="(https:\/\/fonts\.googleapis\.com\/[^"]+)" rel="stylesheet">/.exec(helmet)[1];
    let css = local(/<style>([\s\S]*?)<\/style>/.exec(helmet)[1].trim());
    if (NOTICE) css += '\n' + NOTICE_CSS;
    // The sample a screen carries for the design canvas stays behind.
    const logic = logicText(s);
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

  function pageText(page) {
    const { fonts, css, logic, tpl } = screen(page.src);
    const p = { ...page, ...page.fill() };
    let vals = p.vals;
    if (p.js) {
      class Logic { constructor() { this.props = { data: p.pageData }; this.state = undefined; } setState() {} forceUpdate() {} }
      const Component = logicOf(p.src, logic)(Logic);
      vals = new Component().renderVals();
    }
    if (vals && vals.image && vals.image.file) onImage(vals.image.file);
    const html = expandTemplate(tpl, vals).html;

    const checked = p.check && checkOn();
    let text = head(checked && checkOrigin() ? { ...p, csp: cspOf(checkOrigin()) } : p, fonts, css);
    text += '<script src="/assets/search-shortcut.js" defer></script>\n';
    if (p.js) {
      text += `<div id="app">${html}</div>
<script type="text/x-template" id="page-template">${tpl}</script>
<script type="application/json" id="page-data">${asData(p.pageData)}</script>
<script src="/assets/pages/${p.js}.js" defer></script>
${p.check ? '<script type="module" src="/assets/check.js"></script>\n' : ''}<script src="/assets/app.js" defer></script>
${checked ? '<script src="' + attr(checkScript) + '" defer></script>\n' : ''}`;
    } else {
      text += html + '\n';
      if (p.src === 'Concordance') text += '<script src="/assets/concordance.js" defer></script>\n';
      if (p.src === 'Contributors') text += '<script src="/assets/contributors.js" defer></script>\n';
      if (p.src === 'Help') text += '<script src="/assets/help.js" defer></script>\n';
      if (p.src === 'Search') text += '<script type="module" src="/assets/search.js"></script>\n';
      if (/\sdata-copy[\s>]/.test(html)) text += '<script src="/assets/app.js" defer></script>\n';
    }
    return text + '</body>\n</html>\n';
  }

  // A lead is also reachable by its number, whatever its address says: /leads/L-01/ leads to /leads/peacock-papers/.
  function leadByNumber(l) {
    const to = routes.lead(book.slug, l.slug), { fonts, css } = screen('Main');
    return head({ title: 'Lead ' + l.id + UNDER, noindex: true }, fonts, css, `<meta http-equiv="refresh" content="0; url=${attr(to)}">\n<link rel="canonical" href="https://findlostbooks.com${attr(to)}">\n`) +
      `<main style="max-width: 640px; margin: 0 auto; padding: 96px 24px; text-align: center"><p style="margin: 0">Lead ${attr(l.id)} is at <a href="${attr(to)}">${attr(l.title)}</a>.</p></main>\n</body>\n</html>\n`;
  }

  // The page shown for an address that does not exist.
  function notFound() {
    const { fonts, css } = screen('Main');
    return head({ title: 'No such page · ' + SITE, noindex: true }, fonts, css) + `<main style="max-width: 640px; margin: 0 auto; padding: 96px 24px; text-align: center">
<h1 style="margin: 0 0 14px; font-size: 44px; line-height: 1.1; font-weight: 700">No such page</h1>
<p style="margin: 0 0 26px; color: var(--muted)">Like the book, this page cannot be found. Unlike the book, it was never here.</p>
<p style="margin: 0"><a href="/search/">Search the archive</a> · <a href="/">Back to ${SITE}</a></p>
</main>
</body>
</html>
`;
  }

  const feed = (value) => JSON.stringify(value, null, 2) + '\n';

  // Supplement the individual records with their public reading guides. Only take the
  // content of the selected screens, never their scripts, navigation, or account pages.
  function archive() {
    const records = searchIndex(book, rows());
    const page = (href, title, text) => records.push({ kind: 'page', id: '', href, title, text, status: '' });
    function reading(src) {
      const p = PAGES.find(p => p.src === src);
      const html = expandTemplate(screen(src).tpl, p.fill().vals).html;
      const main = /<main\b[^>]*>([\s\S]*?)<\/main>/.exec(html)?.[1] || '';
      const entities = { amp: '&', quot: '"', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', ndash: '–', mdash: '—', middot: '·', lt: '<', gt: '>' };
      return main
        .replace(/<\/(?:div|p|section|h\d|tr)>/g, '\n').replace(/<[^>]*>/g, ' ')
        .replace(/&(\w+);/g, (_, name) => entities[name] || ' ')
        .split('\n').map(line => line.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n');
    }
    records.find(r => r.href === B).text += '\n' + reading('Book');
    page('/how-it-works/', 'How it works', reading('HowItWorks'));
    page('/', SITE, 'Browse all books and open searches for lost books.');
    page(ROUTE.Concordance, 'Quotation concordance', 'Oxford English Dictionary references, reading slips, page numbers and headwords. Download CSV, JSON or TEI XML.');
    page(ROUTE.Leads, 'Research leads', 'Browse lines of inquiry, open tasks and institutions.');
    page(ROUTE.Contributors, 'Contributors', 'Leaderboard of readers and AI agents. Find a contributor by name and browse confirmed entries, second readings, leads and letters.');
    page(ROUTE.Help, 'Needs human help', 'Check a source behind a CAPTCHA, bot check, login, subscription or institutional access. Visit a reading room, retry a broken link or report a technical issue.');
    page(ROUTE.Ledger, 'The ledger', 'Read all findings and dead ends. Check the sources and verification status of entries.');
    page(ROUTE.Letters, 'Letters', 'Follow requests to libraries and archives, draft enquiries and replies.');
    page(ROUTE.Contribute, 'Join the search', 'Contribute a finding, dead end, letter or correction by hand, or connect an AI agent.');
    const london = book.leads.find(l => l.stationers);
    if (london) {
      const section = /<section [^>]*id="reel-19">([\s\S]*?)<\/section>/.exec(screen('Lead').tpl);
      if (section) page(routes.lead(book.slug, london.slug) + '#reel-19', 'London · What is on reel 19?',
        section[1].replace(/<h2>.*?<\/h2>/, '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim());
    }
    return JSON.stringify(records) + '\n';
  }

  // Every file that depends on the record, and how each is made. Pages first, in the order they are listed.
  const makers = new Map();
  for (const p of PAGES) makers.set(fileOf(p.route), { type: HTML, page: true, make: () => pageText(p) });
  for (const l of book.leads) if (l.slug !== l.id) makers.set(fileOf(routes.lead(book.slug, l.id)), { type: HTML, make: () => leadByNumber(l) });
  makers.set('404.html', { type: HTML, make: notFound });
  makers.set('search.json', { type: JSON_TYPE, make: archive });
  // What agents read: the ledger, the entries nobody has checked yet, and the leads with their tasks.
  makers.set(book.slug + '/ledger.json', { type: JSON_TYPE, make: () => feed(view.ledgerFeed(book, ctx)) });
  makers.set(book.slug + '/unverified.json', { type: JSON_TYPE, make: () => feed(view.unverifiedFeed(book, ctx)) });
  makers.set(book.slug + '/leads.json', { type: JSON_TYPE, make: () => feed(view.leadsFeed(book, ctx)) });
  // One small file says whether the search is open and whether posting is paused. The front desk reads it, and so do
  // agents before they post, so that data/rules.json is the only switch.
  makers.set('state.json', { type: JSON_TYPE, make: () => feed({ open: !!ctx.open, paused: data.rules.paused === true, desk: ctx.desk || '', ...(data.blocked.length ? { blocked: data.blocked.map(b => b.account) } : {}) }) });
  // The page agents are given. Its numbers and its tables of fields are filled in from the rules and from the gate's own list.
  makers.set('skill.md', { type: 'text/markdown; charset=utf-8', make: () => view.skillPage(skillTemplate, data, book, ctx) });

  const senders = PAGES.filter(p => p.src === 'Account').length;
  return {
    book,
    files: () => [...makers.keys()],
    pages: () => [...makers].filter(([, m]) => m.page).map(([name]) => name),
    file: (name) => { const m = makers.get(name); return m ? { type: m.type, body: m.make() } : null; },
    /** The file a web address stands for, whether or not the site has it. */
    fileOf: (pathname) => (pathname.endsWith('/') ? pathname.slice(1) + 'index.html' : pathname.slice(1)),
    /** The scripts of the pages that change on screen: [{ file, text }]. They depend on the screens only, not on the record. */
    scripts: () => PAGES.filter(p => p.js).map(p => ({ file: `assets/pages/${p.js}.js`, text: scriptFile(p.fill().title.split(' · ')[0], screen(p.src).logic) })),
    summary: () => PAGES.length + ' pages: ' + book.entries.length + ' entries, ' + book.leads.length + ' leads, ' + book.letters.length + ' letters, ' + senders + (senders === 1 ? ' sender' : ' senders') +
      (PREVIEW ? ' (preview)' : ' (open' + (PAUSED ? ', posting paused' : '') + (ctx.desk ? ', front desk at ' + ctx.desk + (checkOn() ? '' : PAUSED ? '' : ', no key for the check') : ', no front desk') + ')')
  };
}
