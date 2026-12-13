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
//   --no-issues     the site as the live one is: an issue on GitHub is not a way in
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
  else if (['--open', '--preview', '--no-issues'].includes(args[i])) opts[args[i].slice(2)] = true;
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

// The record, and what each page shows of it. The pages themselves are made in pages.mjs, which the live site uses too.
const { loadData, validate } = require('../../lib/gate.mjs');
const { makeSite, contextOf, CHECK_SCRIPT } = require('./pages.mjs');
const data = loadData(path.resolve(opts.data || path.join(ROOT, 'data')));
const unsound = validate(data, { now: opts.now ? new Date(opts.now) : new Date() });
if (unsound.length) { console.error('the data files are not sound:\n  ' + unsound.join('\n  ')); process.exit(1); }

const usedImg = new Set(['books.svg']);
let site;
try {
  const slugs = Object.keys(data.books);
  site = makeSite({
    data, ctx: contextOf(data, opts), expandTemplate,
    screenText: (name) => fs.readFileSync(path.join(SRC, name + '.dc.html'), 'utf8'),
    logicOf: (name, logic) => new Function('DCLogic', logic + '\nreturn Component;'),
    skillTemplate: fs.readFileSync(path.join(HERE, '..', 'skill.md'), 'utf8'),
    citations: slugs.length === 1 ? JSON.parse(fs.readFileSync(path.join(HERE, '..', 'static', slugs[0], 'concordance', 'concordance.json'), 'utf8')) : [],
    checkScript: opts['check-script'] || CHECK_SCRIPT,
    onImage: (f) => usedImg.add(f)
  });
} catch (e) { console.error(e.message); process.exit(1); }

// Every file written is listed in .site-files.json, so that the next build can take away what it no longer makes.
const LIST = '.site-files.json', written = new Set();
const before = fs.existsSync(path.join(OUT, LIST)) ? JSON.parse(fs.readFileSync(path.join(OUT, LIST), 'utf8')) : [];
const write = (rel, text) => { const p = path.join(OUT, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); written.add(rel); return p; };

// The pages, the three files agents read, state.json and skill.md.
try {
  for (const name of site.files()) write(name, site.file(name).body);
  for (const s of site.scripts()) write(s.file, s.text);
} catch (e) { console.error(e.message); process.exit(1); }
console.log(site.summary());

write('assets/app.js', runtime);

// The gate's own check, for the form: the same three files the gate runs, served as they are.
const LIB = path.join(ROOT, 'lib');
for (const name of ['text', 'kinds', 'check']) {
  write('assets/lib/' + name + '.js', fs.readFileSync(path.join(LIB, name + '.mjs'), 'utf8').replace(/from '\.\/(\w+)\.mjs'/g, "from './$1.js'"));
}
write('assets/check.js', "/* The form checks an entry with the same code the gate runs. */\nimport { checkRecord, checkName } from './lib/check.js';\nwindow.flbCheck = checkRecord;\nwindow.flbCheckName = checkName;\n");

// Files published as they are: the domain's name for GitHub Pages, and the like.
const STATIC = path.join(HERE, '..', 'static');
const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
if (fs.existsSync(STATIC)) for (const f of walk(STATIC)) {
  if (path.basename(f) === '.DS_Store') continue;
  write(path.relative(STATIC, f), fs.readFileSync(f));
}
// A drawing is published when a page shows it, and a photograph only when an entry's data file names it.
for (const f of usedImg) {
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
