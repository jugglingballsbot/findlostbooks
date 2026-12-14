#!/usr/bin/env node
// Checks a built copy of the site.
//
//   node tools/sitecheck.mjs docs
//   node tools/sitecheck.mjs <the bench's folder>/site --served /github/ --served /desk/ --served /bench/     (the test bench answers those itself)
//
// Every link, image and script that points inside the site must lead to a file that is there, every
// #fragment to an id on the page it points to, and every address given in the three feeds to a page.
// Links to other sites are not followed.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SITE = 'https://findlostbooks.com';

function walk(dir, base = dir, out = []) {
  for (const name of fs.readdirSync(dir).sort()) {
    const full = path.join(dir, name);
    if (fs.statSync(full).isDirectory()) walk(full, base, out);
    else out.push(path.relative(base, full).split(path.sep).join('/'));
  }
  return out;
}

const unescape = (s) => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');

/** The file a path of the site is served from, or null. */
function fileFor(files, pathname) {
  let p;
  try { p = decodeURIComponent(pathname); } catch { return null; }
  p = p.replace(/^\/+/, '');
  if (p === '' || p.endsWith('/')) return files.has(p + 'index.html') ? p + 'index.html' : null;
  if (files.has(p)) return p;
  return null;
}

/** Returns { pages, links, problems }. Paths that start with one of `served` are answered by something else and are not looked for. */
export function checkSite(dir, { served = [] } = {}) {
  const list = walk(dir);
  const files = new Set(list);
  const problems = [];
  const ids = new Map();
  const wanted = [];
  let links = 0;

  for (const file of list.filter(f => f.endsWith('.html'))) {
    const whole = fs.readFileSync(path.join(dir, file), 'utf8');
    // What is inside a <script> is not a link: a page that redraws itself carries its template there.
    const page = whole.replace(/(<script\b[^>]*>)[\s\S]*?<\/script>/gi, '$1</script>').replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '');
    ids.set(file, new Set([...page.matchAll(/\sid="([^"]*)"/g)].map(m => unescape(m[1]))));
    for (const m of page.matchAll(/\s(href|src|content)="([^"]*)"/g)) {
      const value = unescape(m[2]);
      if (m[1] === 'content' && !value.startsWith(SITE)) continue;
      wanted.push({ from: file, to: value });
    }
    if (/\{\{|\}\}|\[\[|\[object |\bundefined\b|<sc-|hint-placeholder|\.dc\.html/.test(page)) problems.push(file + ': something of the template was left unfilled.');
  }

  for (const feed of list.filter(f => f.endsWith('.json') && !f.startsWith('.'))) {
    let data;
    try { data = JSON.parse(fs.readFileSync(path.join(dir, feed), 'utf8')); } catch (e) { problems.push(feed + ': is not JSON (' + e.message + ').'); continue; }
    if (feed === 'search.json') {
      const seen = new Set();
      for (const { href } of data) {
        if (!/^\/(?!\/)/.test(href) || seen.has(href)) problems.push(feed + ': invalid or duplicate search destination ' + href);
        else wanted.push({ from: feed, to: href });
        seen.add(href);
      }
    }
    (function each(x) {
      if (Array.isArray(x)) x.forEach(each);
      else if (x && typeof x === 'object') for (const [k, v] of Object.entries(x)) { if ((k === 'url' || k === 'rules' || k === 'ledger' || k === 'unverified' || k === 'leads') && typeof v === 'string' && v.startsWith(SITE)) wanted.push({ from: feed, to: v }); else each(v); }
    })(data);
  }

  for (const { from, to } of wanted) {
    let target = to;
    const whole = target.startsWith(SITE);       // an address written out in full, as people copy and send it
    if (whole) target = target.slice(SITE.length) || '/';
    if (/^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith('//')) continue;      // another site, or mailto:
    links++;
    const [rest, fragment] = target.split('#');
    const pathname = rest.split('?')[0];
    let file;
    if (pathname === '') file = from;
    else if (!whole && served.some(s => pathname.startsWith(s))) continue;
    else if (pathname.startsWith('/')) file = fileFor(files, pathname);
    else { problems.push(from + ': the link "' + to + '" does not start at the top of the site.'); continue; }
    if (!file) {
      // An address printed for people has no final stroke; the site answers it by sending the reader on.
      const dirFile = whole ? fileFor(files, pathname + '/') : null;
      if (dirFile) file = dirFile;
      else { problems.push(from + ': "' + to + '" leads nowhere.'); continue; }
    }
    if (fragment && file.endsWith('.html') && !(ids.get(file) || new Set()).has(fragment)) problems.push(from + ': "' + to + '" points at #' + fragment + ', which is not on that page.');
  }

  return { pages: list.filter(f => f.endsWith('.html')).length, links, problems };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const served = args.flatMap((a, k) => (a === '--served' && args[k + 1] ? [args[k + 1]] : []));
  const dir = args.find((a, k) => !a.startsWith('--') && args[k - 1] !== '--served');
  if (!dir || !fs.existsSync(dir)) { console.error('usage: node tools/sitecheck.mjs <folder of the built site> [--served /path/ ...]'); process.exit(2); }
  const r = checkSite(dir, { served });
  for (const p of r.problems) console.error(p);
  console.log(r.pages + ' pages, ' + r.links + ' links inside the site, ' + (r.problems.length ? r.problems.length + ' problems' : 'all of them lead somewhere'));
  process.exit(r.problems.length ? 1 : 0);
}
