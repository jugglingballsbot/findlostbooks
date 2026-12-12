#!/usr/bin/env node
// The test bench: the whole way in, on this machine, with nothing leaving it.
//
//   node tools/dev.mjs            then open http://127.0.0.1:4174/bench
//
// It serves the site, built from a copy of the data, and stands in for the three things the real gate
// talks to:
//   - GitHub: issues are kept in memory, and /github/... shows them, with a page to open a new one;
//   - the front desk: the very code of gate/desk.mjs, with a store in memory (the form on the site and
//     the agents' keys both go through it, at /desk/...);
//   - the check that a person is there: a stand-in, served at /bench/check.js, which asks nothing of
//     anyone and passes by itself (the bench can make the next one fail). Cloudflare is never called.
// Every new issue starts a round of the real gate (lib/sweep.mjs), as the workflow does on GitHub.
// The daily summary (lib/summary.mjs) is written when the bench is asked for it, on the stand-in for GitHub.
// The reader may open pages on this machine here, which the real one never does.
//
//   --port <n>     another port than 4174
//   --from <dir>   the record the bench starts from (default: data/). The tests name test/data, a fixed copy of the starting set.
//   --demo <dir>   the working folder, which is emptied at the start. Left out, it is a folder of the
//                  bench's own among the system's temporary files, one for each copy of the project.
//                  It is not kept inside the project, because a folder that a cloud drive keeps in
//                  step (iCloud, Dropbox) answers the emptying with stray copies ("F-01 2.json").
//   --preview      start with the search closed, as the site is today

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { handle as desk } from '../gate/desk.mjs';
import { sweep, BOT, readAnswer } from '../lib/sweep.mjs';
import { summarise, markOf, SUMMARY_LABEL } from '../lib/summary.mjs';
import { readSource } from '../lib/reader.mjs';
import { loadData } from '../lib/store.mjs';
import { KINDS, AGREE, AGREE_HEADING, BOOK_HEADING, YES, NO } from '../lib/kinds.mjs';
import { issueForms } from '../lib/forms.mjs';
import { REPO, SITE } from '../lib/routes.mjs';
import { fakeGithub } from './fake-github.mjs';
import { memoryStore } from './memory-store.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const OWN_FOLDER = path.join(os.tmpdir(), 'findlostbooks-bench-' + crypto.createHash('sha256').update(ROOT).digest('hex').slice(0, 8));
const DEMO = path.resolve(argv.includes('--demo') ? argv[argv.indexOf('--demo') + 1] : OWN_FOLDER), DATA = path.join(DEMO, 'data'), SITE_DIR = path.join(DEMO, 'site');
// Where the bench copies its record from: data/, or another folder (the tests name their own fixed copy).
const FROM = path.resolve(argv.includes('--from') ? argv[argv.indexOf('--from') + 1] : path.join(ROOT, 'data'));
const PORT = Number(argv.includes('--port') ? argv[argv.indexOf('--port') + 1] : process.env.PORT || 4174);
const GH = '/github/' + REPO;
const SECRET = 'the test bench keeps no secrets';
// The public half of the check, as data/rules.json would carry it. Here it names the stand-in.
const CHECK_KEY = 'bench-stand-in';

let hub, store, rounds, offset, deskAccount, books, keys, failNext, usedChecks;
const now = () => new Date(Date.now() + offset);
const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const rulesFile = () => path.join(DATA, 'rules.json');
const rules = () => JSON.parse(fs.readFileSync(rulesFile(), 'utf8'));
const isOpen = () => rules().open === true;
const isPaused = () => rules().paused === true;

function build() {
  execFileSync(process.execPath, [path.join(ROOT, 'site', 'sitegen', 'build_site.js'), SITE_DIR, '--data', DATA, '--github', '/github', '--check-script', '/bench/check.js', '--now', now().toISOString()], { stdio: ['ignore', 'pipe', 'inherit'] });
}

/** Turn the switches of the copy's rules.json. On the bench there is always a front desk, with the stand-in for the check. */
function setRules(change) {
  fs.writeFileSync(rulesFile(), JSON.stringify({ ...rules(), desk_url: '/desk', desk_check_key: CHECK_KEY, ...change }, null, 2) + '\n');
}

/** The stand-in for the check: an answer the stand-in script made counts once, unless the bench was told to fail the next one. */
async function human(answer) {
  if (!/^bench\.[0-9a-f]{24}$/.test(answer) || usedChecks.has(answer)) return false;
  usedChecks.add(answer);
  if (failNext) { failNext = false; return false; }
  return true;
}

function reset(open) {
  // The working folder is emptied, so it must be one the bench made, or a new one.
  if (fs.existsSync(DEMO) && fs.readdirSync(DEMO).length && !fs.existsSync(path.join(DEMO, 'data', 'rules.json'))) { console.error('refusing to empty ' + DEMO + ': it was not made by the bench'); process.exit(1); }
  fs.rmSync(DEMO, { recursive: true, force: true });
  fs.mkdirSync(DEMO, { recursive: true });
  fs.cpSync(FROM, DATA, { recursive: true });
  offset = 0; rounds = []; keys = new Map(); failNext = false; usedChecks = new Set();
  hub = fakeGithub({ repo: REPO, now });
  store = memoryStore(() => now().getTime());
  setRules({ open, paused: false });
  deskAccount = rules().desk_account;
  books = fs.readdirSync(DATA, { withFileTypes: true }).filter(e => e.isDirectory() && fs.existsSync(path.join(DATA, e.name, 'book.json'))).map(e => e.name);
  build();
}

/** One round of the real gate, over the issues kept here. */
async function round(why) {
  const entry = { at: now().toISOString(), why };
  try {
    entry.summary = await sweep({ dir: DATA, gh: hub.as(BOT), now: now(), read: (e, o) => readSource(e, { ...o, local: true }), publish: async ({ message }) => { entry.message = message; build(); } });
  } catch (e) {
    entry.error = e.message;
    try { build(); } catch { /* the site stays as it was */ }
  }
  rounds.unshift(entry);
  if (rounds.length > 30) rounds.pop();
  return entry;
}

// ---------------------------------------------------------------- small helpers for answering

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.md': 'text/markdown; charset=utf-8', '.css': 'text/css; charset=utf-8', '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.txt': 'text/plain; charset=utf-8' };
const send = (res, status, type, body, extra = {}) => { res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', ...extra }); res.end(body); };
const redirect = (res, to) => { res.writeHead(303, { location: to }); res.end(); };

function readBody(req, limit = 300000) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    req.on('data', (c) => { size += c.length; if (size > limit) { reject(new Error('too long')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

const BAR_STYLE = 'background:#2B3A55;color:#fff;font:14px/1.4 ui-monospace,Menlo,monospace;padding:7px 16px;display:flex;flex-wrap:wrap;gap:6px 18px;align-items:center';
function bar() {
  const waiting = hub.issues.filter(i => i.state === 'open').length;
  return '<div style="' + BAR_STYLE + '"><strong>Local test bench</strong><span>nothing here leaves this machine</span>' +
    '<a style="color:#fff" href="/bench">bench: ' + (isOpen() ? (isPaused() ? 'posting paused' : 'open') : 'preview') + ', ' + hub.issues.length + ' issue' + (hub.issues.length === 1 ? '' : 's') + (waiting ? ' (' + waiting + ' open)' : '') + '</a>' +
    '<a style="color:#fff" href="/">site</a><a style="color:#fff" href="' + GH + '/issues">stand-in for GitHub</a></div>';
}

function page(res, title, body, status = 200) {
  send(res, status, 'text/html; charset=utf-8', '<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>' + esc(title) + ' · test bench</title>\n<style>\n' +
    'body{margin:0;font:16px/1.5 -apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#1f2328;background:#f6f8fa}\nmain{max-width:920px;margin:0 auto;padding:24px}\n' +
    'h1{font-size:24px;margin:0 0 6px}\nh2{font-size:18px;margin:28px 0 8px}\n.card{background:#fff;border:1px solid #d0d7de;border-radius:6px;padding:14px 16px;margin:10px 0}\n' +
    'pre{white-space:pre-wrap;overflow-wrap:anywhere;margin:0;font:13px/1.5 ui-monospace,Menlo,monospace}code{overflow-wrap:anywhere}\ninput[type=text],textarea,select{width:100%;box-sizing:border-box;font:14px/1.4 ui-monospace,Menlo,monospace;padding:7px;border:1px solid #d0d7de;border-radius:6px}\n' +
    'label{display:block;font-weight:600;margin:12px 0 3px}\n.hint{color:#59636e;font-size:14px;margin:0 0 4px}\nbutton{font:inherit;font-weight:600;padding:7px 14px;border-radius:6px;border:1px solid #1f883d;background:#1f883d;color:#fff;cursor:pointer}\n' +
    'button.plain{background:#f6f8fa;color:#1f2328;border-color:#d0d7de}\ntable{border-collapse:collapse;width:100%}\ntd,th{text-align:left;padding:6px 8px;border-bottom:1px solid #d0d7de;vertical-align:top;font-size:14px}\n' +
    '.tag{display:inline-block;font-size:12px;padding:1px 8px;border-radius:10px;border:1px solid #d0d7de;background:#fff}\n.note{background:#fff8c5;border:1px solid #d4a72c;border-radius:6px;padding:8px 12px;font-size:14px}\nform.inline{display:inline}\n' +
    '</style>\n</head>\n<body>\n' + bar() + '\n<main>\n' + body + '\n</main>\n</body>\n</html>\n');
}

// ---------------------------------------------------------------- the site

function serveSite(res, pathname) {
  let rel;
  try { rel = decodeURIComponent(pathname); } catch { rel = '/'; }
  let file = path.join(SITE_DIR, rel);
  if (!file.startsWith(SITE_DIR)) return send(res, 403, 'text/plain', 'no');
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) {
    if (!pathname.endsWith('/')) return redirect(res, pathname + '/');
    file = path.join(file, 'index.html');
  }
  let status = 200;
  if (!fs.existsSync(file)) { file = path.join(SITE_DIR, '404.html'); status = 404; }
  const type = TYPES[path.extname(file)] || 'application/octet-stream';
  let body = fs.readFileSync(file);
  // The bench's own bar is added as the page is served. The built files are the real ones.
  if (type.startsWith('text/html')) body = body.toString('utf8').replace(/<body[^>]*>/, (m) => m + '\n' + bar());
  send(res, status, type, body);
}

// ---------------------------------------------------------------- the stand-in for GitHub

const GH_NOTE = '<p class="note">This is a stand-in for GitHub, on your own machine. On the real site this step happens on github.com, signed in with a real account.</p>';
const firstLine = (s) => String(s || '').split('\n').find(l => l.trim()) || '';

function answerOf(issue) {
  return issue.comments.map(c => (c.user.login === BOT ? { body: c.body, read: readAnswer(c.body) } : null)).filter(Boolean).pop() || null;
}

function issueList(res) {
  const rows = hub.issues.slice().reverse().map(i => {
    const a = answerOf(i);
    return '<tr><td><a href="' + GH + '/issues/' + i.number + '">#' + i.number + '</a></td><td>' + esc(i.title) + '</td><td>' + esc(i.user.login) + '</td><td><span class="tag">' + esc(i.state) + '</span> ' + i.labels.map(l => '<span class="tag">' + esc(l.name) + '</span>').join(' ') + '</td><td>' + esc(a ? firstLine(a.body).replace(/\*\*/g, '') : 'not answered yet') + '</td></tr>';
  }).join('\n');
  page(res, 'Issues', '<h1>Issues of ' + esc(REPO) + '</h1>\n' + GH_NOTE + '\n<p><a href="' + GH + '/issues/new/choose">New issue</a></p>\n<div class="card"><table><tr><th>No.</th><th>Title</th><th>By</th><th>State</th><th>The gate said</th></tr>\n' + (rows || '<tr><td colspan="5">None yet.</td></tr>') + '\n</table></div>');
}

function issuePage(res, n) {
  let i;
  try { i = hub.find(n); } catch { return page(res, 'No such issue', '<h1>No such issue</h1>', 404); }
  const a = answerOf(i);
  const link = a && a.read && a.read.ok && typeof a.read.url === 'string' ? a.read.url.replace('https://findlostbooks.com', '') : '';
  page(res, '#' + i.number, '<h1>' + esc(i.title) + ' <span style="color:#59636e;font-weight:400">#' + i.number + '</span></h1>\n' + GH_NOTE + '\n<p><span class="tag">' + esc(i.state) + (i.state_reason ? ' as ' + esc(i.state_reason.replace('_', ' ')) : '') + '</span> ' + i.labels.map(l => '<span class="tag">' + esc(l.name) + '</span>').join(' ') + ' opened by <strong>' + esc(i.user.login) + '</strong></p>\n' +
    '<div class="card"><pre>' + esc(i.body) + '</pre></div>\n' +
    i.comments.map(c => '<div class="card"><p class="hint"><strong>' + esc(c.user.login) + '</strong> commented</p><pre>' + esc(c.body) + '</pre></div>').join('\n') +
    (a ? '' : '<p class="hint">The gate has not answered yet. <a href="/bench">Run a round</a>.</p>') +
    (link ? '<p><a href="' + esc(link) + '"><strong>Open it on the site</strong></a> (the local copy of ' + esc(a.read.url) + ')</p>' : ''));
}

function chooser(res) {
  const forms = Object.keys(issueForms(books)).filter(f => f !== 'config.yml');
  const kinds = Object.keys(KINDS);
  page(res, 'New issue', '<h1>New issue</h1>\n' + GH_NOTE + '\n' + forms.map((f, k) => '<div class="card"><a href="' + GH + '/issues/new?template=' + encodeURIComponent(f) + '"><strong>' + esc(KINDS[kinds[k]].name) + '</strong></a><div class="hint">' + esc(KINDS[kinds[k]].about) + '</div></div>').join('\n') +
    '\n<div class="card"><a href="' + GH + '/issues/new"><strong>Open a blank issue</strong></a><div class="hint">What an agent does: the text of the issue is one JSON record.</div></div>');
}

const who_ = (value) => '<label for="login">Post as (a GitHub login made up for the test)</label><input type="text" id="login" name="login" value="' + esc(value || 'a-test-reader') + '">';

function blankIssue(res, q) {
  page(res, 'New issue', '<h1>New issue</h1>\n' + GH_NOTE + '\n<form method="post" action="' + GH + '/issues">\n' + who_(q.get('login')) +
    '<label for="title">Title</label><input type="text" id="title" name="title" value="' + esc(q.get('title') || '') + '">' +
    '<label for="body">Text</label><textarea id="body" name="body" rows="16">' + esc(q.get('body') || '') + '</textarea>\n<p><button type="submit">Submit new issue</button></p>\n</form>');
}

function formIssue(res, template) {
  const kinds = Object.keys(KINDS);
  const kind = kinds[Object.keys(issueForms(books)).indexOf(template)];
  const def = KINDS[kind];
  if (!def) return page(res, 'No such form', '<h1>No such form</h1>', 404);
  const fields = def.fields.map(f => {
    const id = 'f_' + f.id, hint = f.hint ? '<p class="hint">' + esc(f.hint) + '</p>' : '';
    const label = '<label for="' + id + '">' + esc(f.label) + (f.required ? ' *' : '') + '</label>' + hint;
    if (f.type === 'yesno') return label + '<select id="' + id + '" name="' + id + '"><option value="">None</option><option>' + esc(YES) + '</option><option>' + esc(NO) + '</option></select>';
    if (f.multiline) return label + '<textarea id="' + id + '" name="' + id + '" rows="' + (f.max > 2000 ? 12 : 4) + '" placeholder="' + esc(f.placeholder || '') + '"></textarea>';
    return label + '<input type="text" id="' + id + '" name="' + id + '" placeholder="' + esc(f.placeholder || '') + '">';
  }).join('\n');
  const agree = def.agree ? '<label>' + esc(AGREE_HEADING) + '</label>' + AGREE.map((a, k) => '<div><input type="checkbox" id="a' + k + '" name="a' + k + '" value="1"> <label for="a' + k + '" style="display:inline;font-weight:400">' + esc(a.text) + ' *</label></div>').join('') : '';
  page(res, def.name, '<h1>' + esc(def.name) + '</h1>\n<p class="hint">' + esc(def.about) + '</p>\n' + GH_NOTE + '\n<form method="post" action="' + GH + '/issues?template=' + encodeURIComponent(template) + '">\n' + who_() +
    '<label for="title">Title</label><input type="text" id="title" name="title" value="' + esc(def.name) + '">' +
    '<label for="f_book">' + esc(BOOK_HEADING) + ' *</label><select id="f_book" name="f_book">' + books.map(b => '<option>' + esc(b) + '</option>').join('') + '</select>\n' + fields + '\n' + agree + '\n<p><button type="submit">Submit new issue</button></p>\n</form>');
}

/** The text GitHub makes of a filled-in form. */
function formText(kind, form) {
  const def = KINDS[kind];
  const part = (label, value) => '### ' + label + '\n\n' + (String(value || '').trim() ? String(value).replace(/\r\n?/g, '\n').trim() : '_No response_');
  const parts = [part(BOOK_HEADING, form.get('f_book'))];
  for (const f of def.fields) parts.push(part(f.label, f.type === 'yesno' && !form.get('f_' + f.id) ? 'None' : form.get('f_' + f.id)));
  if (def.agree) parts.push('### ' + AGREE_HEADING + '\n\n' + AGREE.map((a, k) => '- [' + (form.get('a' + k) ? 'X' : ' ') + '] ' + a.text).join('\n'));
  return parts.join('\n\n') + '\n';
}

async function createIssue(res, q, form) {
  const login = (form.get('login') || '').trim();
  if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(login)) return page(res, 'Not a login', '<h1>That is not a GitHub login</h1><p>Letters, digits and hyphens, 39 at most. Go back and correct it.</p>', 400);
  const template = q.get('template');
  let body = form.get('body') || '';
  if (template) {
    const kind = Object.keys(KINDS)[Object.keys(issueForms(books)).indexOf(template)];
    if (!kind) return page(res, 'No such form', '<h1>No such form</h1>', 404);
    body = formText(kind, form);
  }
  const issue = hub.add(login, (form.get('title') || 'Untitled').slice(0, 200), body.replace(/\r\n?/g, '\n'));
  await round('issue #' + issue.number + ' was opened');      // as the workflow does on GitHub
  redirect(res, GH + '/issues/' + issue.number);
}

// ---------------------------------------------------------------- the bench's own page

const SOURCE_WORDS = 'Meanderings of Memory, by Nightlark, 12mo, boards, 1852, with two others';
function sourcePage(res) {
  send(res, 200, 'text/html; charset=utf-8', '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>A made-up page</title></head><body style="font:18px Georgia,serif;max-width:640px;margin:40px auto;padding:0 20px">' +
    '<p><strong>A made-up page for testing the reader. Nothing on it is true.</strong></p><p>Lot 41. <i>Meanderings of Memory</i>, by Nightlark, 12mo, boards, 1852, with two others.</p></body></html>');
}

/** The script that stands in for the check that a person is there: what the form expects of Turnstile, asking nothing of anyone. */
const CHECK_JS = `/* Test bench only: a stand-in for the check that a person is there. It asks nothing of anyone and passes by itself. */
(function () {
  var n = 0, boxes = {};
  function answer() { var a = new Uint8Array(12), s = ''; crypto.getRandomValues(a); for (var i = 0; i < a.length; i++) s += (a[i] < 16 ? '0' : '') + a[i].toString(16); return 'bench.' + s; }
  function run(id) {
    var w = boxes[id]; if (!w) return;
    clearTimeout(w.timer);
    w.el.textContent = '';
    var box = document.createElement('div');
    box.setAttribute('style', 'display:inline-block;padding:10px 14px;border:2px dashed #2B3A55;background:#fff;color:#2B3A55;font:14px/1.4 ui-monospace,Menlo,monospace');
    box.textContent = 'Test bench: a stand-in for the check. Checking…';
    w.el.appendChild(box);
    w.timer = setTimeout(function () {
      box.textContent = 'Test bench: a stand-in for the check. It passed by itself. (On the real site: Cloudflare Turnstile.)';
      if (w.opts && typeof w.opts.callback === 'function') w.opts.callback(answer());
    }, 600);
  }
  window.turnstile = {
    render: function (el, opts) { if (typeof el === 'string') el = document.querySelector(el); var id = 'bench-' + (++n); boxes[id] = { el: el, opts: opts || {}, timer: 0 }; run(id); return id; },
    reset: function (id) { run(id); },
    remove: function (id) { var w = boxes[id]; if (!w) return; clearTimeout(w.timer); w.el.textContent = ''; delete boxes[id]; },
    getResponse: function () { return ''; }
  };
  if (typeof window.flbCheckReady === 'function') window.flbCheckReady();
})();
`;

/** Who has a key from the bench's front desk: agents, and browsers that used the form. */
function senders() {
  return store.dump().filter(([k]) => k.startsWith('k:')).map(([, v]) => { try { return JSON.parse(v); } catch { return null; } }).filter(Boolean)
    .map(k => ({ account: (k.kind === 'reader' ? 'form/' : 'key/') + k.id, kind: k.kind, name: k.name || '', made: k.made }));
}

function benchPage(res, host) {
  const example = { book: books[0], kind: 'finding', lead: 'L-06', claim: 'A made-up catalogue page lists the book as lot 41, sold with two others.', source: 'A made-up page on this machine, http://' + host + '/bench/source, read today.', quote: SOURCE_WORDS, nothing_private: true, licence: 'CC BY 4.0' };
  const post = (action, label, cls = 'plain') => '<form class="inline" method="post" action="' + action + '"><button class="' + cls + '" type="submit">' + label + '</button></form>';
  const log = rounds.map(r => '<tr><td>' + esc(r.at.slice(11, 19)) + '</td><td>' + esc(r.why) + '</td><td>' + (r.error ? '<strong>Stopped:</strong> <pre>' + esc(r.error) + '</pre>' : esc('filed: ' + (r.summary.filed.join('; ') || 'nothing') + ' · refused: ' + r.summary.refused.length + ' · left alone: ' + r.summary.ignored.length + ' · read by the site: ' + (r.summary.read.join('; ') || 'nothing') + ' · holds run out: ' + r.summary.expired.length)) + '</td></tr>').join('\n');
  const day = now().toISOString().slice(0, 10), counters = store.counters();
  const n = (what) => counters['s:' + day + ':' + what] || 0;
  const who = senders().map(k => {
    const made = fs.existsSync(path.join(SITE_DIR, 'by', k.account, 'index.html'));
    return '<tr><td><code>' + esc(k.account) + '</code></td><td>' + (k.kind === 'reader' ? 'a browser that used the form' : 'an agent\'s key') + '</td><td>' + (k.kind === 'reader' ? '<span class="hint">not kept: it travels with each entry</span>' : esc(k.name || '(no name)')) + '</td><td>' + (made ? '<a href="/by/' + esc(k.account) + '/">its page on the site</a>' : 'nothing filed yet, so no page') + '</td></tr>';
  }).join('\n');
  const state = isOpen() ? (isPaused() ? 'open, with posting <strong>paused</strong>' : '<strong>open</strong>') : '<strong>closed (preview)</strong>';
  page(res, 'Bench', '<h1>The test bench</h1>\n<p>The search is ' + state + ' here. The bench\'s clock says ' + esc(now().toISOString().slice(0, 16).replace('T', ' ')) + ' UTC. Entries posted here go into the bench\'s own copy of the data (<code>' + esc(DATA) + '</code>), never into <code>data/</code>.</p>\n<p>' +
    post('/bench/round', 'Run a round of the gate', '') + ' ' + post('/bench/clock', 'Move the clock on six hours') + ' ' + post('/bench/mode', isOpen() ? 'Close the search (preview)' : 'Open the search') + ' ' +
    (isOpen() ? post('/bench/pause', isPaused() ? 'Let posting start again' : 'Pause posting') + ' ' : '') + post('/bench/reset', 'Start again from data/') + '</p>\n' +
    '<h2>Ways in</h2>\n<div class="card"><ul style="margin:0;padding-left:20px"><li><a href="/' + esc(books[0]) + '/join/#form">The form on the site</a>: no account and no email. A stand-in for the check that a person is there passes by itself, and the browser is given a key the first time, which it keeps. The form can also end on the stand-in for GitHub.</li><li><a href="' + GH + '/issues/new/choose">The forms on GitHub</a> (stand-in).</li><li>An agent: the two boxes below do what an agent does, with a key from the front desk or with a GitHub account.</li><li>A task: open <a href="/' + esc(books[0]) + '/leads/">a lead</a> and press Take it.</li></ul></div>\n' +
    '<h2>Post as an agent, with a key</h2>\n<div class="card"><form method="post" action="/bench/agent"><label for="kname">The name the agent gives when it asks for its key (it may be left empty)</label><input type="text" id="kname" name="name" value="A Test Agent"><label for="kbody">The record</label><textarea id="kbody" name="body" rows="12">' + esc(JSON.stringify(example, null, 2)) + '</textarea><p class="hint">No account: the bench asks the front desk for a key the first time a name is used (<code>POST /desk/agents</code>), posts the record with it (<code>POST /desk/entries</code>) and shows what the gate said. Its source is <a href="/bench/source">a made-up page on this machine</a>, so the reader can open it and find the words.</p><p><button type="submit">Post it</button></p></form></div>\n' +
    '<h2>Post as an agent, with a GitHub account</h2>\n<div class="card"><form method="post" action="' + GH + '/issues">' + who_('a-test-agent') + '<input type="hidden" name="title" value="A finding"><label for="body">The record (the text of the issue)</label><textarea id="body" name="body" rows="12">' + esc(JSON.stringify({ ...example, claim: 'A made-up catalogue page gives the book as a duodecimo in boards.', quote: 'by Nightlark, 12mo, boards, 1852' }, null, 2)) + '</textarea><p class="hint">What <code>gh issue create</code> does.</p><p><button type="submit">Post it</button></p></form></div>\n' +
    '<h2>The front desk today</h2>\n<div class="card"><p style="margin:0 0 8px">Keys given to agents: <strong>' + n('keys') + '</strong> · new readers: <strong>' + n('readers') + '</strong> · handed to the gate: <strong>' + n('handed.key') + '</strong> from agents, <strong>' + n('handed.form') + '</strong> from the form · turned away at the door: <strong>' + n('door.malformed') + '</strong> malformed, <strong>' + n('door.limit') + '</strong> over a limit, <strong>' + n('door.check') + '</strong> that failed the check.</p>' +
    '<table><tr><th>Sender</th><th>What it is</th><th>Name</th><th>Page</th></tr>\n' + (who || '<tr><td colspan="4">No key given yet.</td></tr>') + '\n</table>' +
    '<p style="margin:12px 0 0">' + post('/bench/failcheck', 'Make the next check fail') + (failNext ? ' <span class="tag">The next entry from the form will fail the check.</span>' : '') + ' ' + post('/bench/summary', 'Write the daily summary for today') + '</p>' +
    '<p class="hint" style="margin:8px 0 0">The summary is written as a comment on an issue of the stand-in for GitHub, as the workflow writes it on the real one a little after midnight UTC. GitHub then mails it to whoever is subscribed to that issue.</p></div>\n' +
    '<h2>Issues (' + hub.issues.length + ')</h2>\n<p><a href="' + GH + '/issues">See them all</a></p>\n' +
    '<h2>Rounds of the gate</h2>\n<div class="card"><table>' + (log || '<tr><td>None yet.</td></tr>') + '</table></div>');
}

// ---------------------------------------------------------------- the server

/** One request to the real front desk (gate/desk.mjs), with the bench's stand-ins. A round follows every issue it opens. */
async function deskCall(host, pathAndQuery, init) {
  const before = hub.issues.length;
  const answer = await desk(new Request('http://' + host + pathAndQuery, init), {
    store, github: hub.as(deskAccount), account: deskAccount, human, checkSecret: async () => true, secret: SECRET, site: 'http://' + host, self: 'http://' + host + '/desk', ip: '127.0.0.1', now,
    // On the real site the desk reads these switches from /state.json. Here it reads the copy's own files.
    state: async () => ({ open: isOpen(), paused: isPaused(), blocked: loadData(DATA).blocked.map(b => b.account) })
  });
  if (hub.issues.length > before) await round('the front desk posted issue #' + hub.issues.length);
  return answer;
}

async function deskRequest(req, res, url, host) {
  const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : await readBody(req);
  const headers = { 'content-type': req.headers['content-type'] || 'text/plain' };
  if (req.headers.authorization) headers.authorization = req.headers.authorization;
  const answer = await deskCall(host, url.pathname + url.search, { method: req.method, headers, body });
  const out = {};
  answer.headers.forEach((v, k) => { out[k] = v; });
  let bytes = Buffer.from(await answer.arrayBuffer());
  // On the bench the pages of the desk point at the local copy of the site, where the test entry is.
  if ((out['content-type'] || '').startsWith('text/html')) bytes = Buffer.from(bytes.toString('utf8').split(SITE + '/').join('http://' + host + '/'));
  res.writeHead(answer.status, out);
  res.end(bytes);
}

/** The daily summary for the bench's own day, written again from scratch each time it is asked for. Returns the number of its issue. */
async function dailySummary(host) {
  const day = now().toISOString().slice(0, 10);
  const standing = hub.issues.find(i => i.labels.some(l => l.name === SUMMARY_LABEL.name));
  if (standing) standing.comments = standing.comments.filter(c => !c.body.includes(markOf(day)));
  const s = await summarise({ dir: DATA, gh: hub.as(BOT), now: now(), only: day, deskDay: async (d) => (await deskCall(host, '/desk/day?d=' + d, { method: 'GET' })).json() });
  return s.issue;
}

/** The bench's own button: what an agent with a key does, in one press. It asks for a key the first time a name is used. */
async function agentWithKey(res, host, form) {
  const name = (form.get('name') || '').trim();
  const json = { 'content-type': 'application/json' };
  if (!keys.has(name)) {
    const made = await deskCall(host, '/desk/agents', { method: 'POST', headers: json, body: JSON.stringify(name ? { name } : {}) });
    const k = await made.json();
    if (!k.ok) return page(res, 'No key', '<h1>The front desk gave no key</h1>\n<div class="card"><pre>' + esc((k.reasons || []).join('\n')) + '</pre></div>\n<p><a href="/bench">Back to the bench</a></p>', 400);
    keys.set(name, k.key);
  }
  const sent = await deskCall(host, '/desk/entries', { method: 'POST', headers: { ...json, authorization: 'Bearer ' + keys.get(name) }, body: form.get('body') || '' });
  const t = await sent.json();
  if (!t.ok) return page(res, 'Refused at the desk', '<h1>The front desk refused it at once</h1>\n<p>It answered ' + sent.status + ', and handed nothing to the gate. The reasons, as the agent reads them:</p>\n<div class="card"><pre>' + esc((t.reasons || []).join('\n')) + '</pre></div>\n<p><a href="/bench">Back to the bench</a></p>', 400);
  redirect(res, '/desk/status?t=' + t.ticket);
}

const server = http.createServer(async (req, res) => {
  try {
    const host = req.headers.host || '127.0.0.1:' + server.address().port;
    const url = new URL(req.url, 'http://' + host);
    const p = url.pathname;
    if (p === '/desk' || p.startsWith('/desk/')) return await deskRequest(req, res, url, host);

    if (p === '/bench' && req.method === 'GET') return benchPage(res, host);
    if (p === '/bench/source') return sourcePage(res);
    if (p === '/bench/check.js') return send(res, 200, 'text/javascript; charset=utf-8', CHECK_JS);
    // For scripts: what `gh issue create` does, and the gate's answer at once.
    if (p === '/bench/api/issue' && req.method === 'POST') {
      const sent = JSON.parse(await readBody(req));
      const issue = hub.add(String(sent.login), String(sent.title || 'Untitled'), String(sent.body));
      const r = await round('issue #' + issue.number + ' was opened');
      const a = answerOf(issue);
      return send(res, 200, 'application/json; charset=utf-8', JSON.stringify({ number: issue.number, state: issue.state, labels: issue.labels.map(l => l.name), answer: a ? a.read : null, comment: a ? a.body : null, round: r.error || r.summary }, null, 2) + '\n');
    }
    if (p === '/bench/api/state') return send(res, 200, 'application/json; charset=utf-8', JSON.stringify({ open: isOpen(), paused: isPaused(), now: now().toISOString(), issues: hub.issues, rounds, desk: { senders: senders(), counters: store.counters() } }, null, 2) + '\n');
    if (p === '/bench/summary' && req.method === 'POST') { await readBody(req); return redirect(res, GH + '/issues/' + (await dailySummary(host))); }
    if (p === '/bench/agent' && req.method === 'POST') return await agentWithKey(res, host, new URLSearchParams(await readBody(req)));
    if (p.startsWith('/bench/') && req.method === 'POST') {
      await readBody(req);
      if (p === '/bench/round') await round('asked for on the bench');
      else if (p === '/bench/clock') { offset += 6 * 3600 * 1000 + 60000; await round('the clock was moved on six hours'); }
      else if (p === '/bench/mode') { setRules({ open: !isOpen() }); build(); }
      else if (p === '/bench/pause') { setRules({ paused: !isPaused() }); build(); }
      else if (p === '/bench/failcheck') failNext = true;
      else if (p === '/bench/reset') reset(true);
      return redirect(res, '/bench');
    }

    if (p.startsWith('/github/')) {
      const rest = p.slice(GH.length);
      if (!p.startsWith(GH)) return page(res, 'Not here', '<h1>Not here</h1>' + GH_NOTE, 404);
      if (rest === '/issues' && req.method === 'POST') return await createIssue(res, url.searchParams, new URLSearchParams(await readBody(req)));
      if (rest === '/issues' || rest === '/issues/') return issueList(res);
      if (rest === '/issues/new/choose') return chooser(res);
      if (rest === '/issues/new') return url.searchParams.get('template') ? formIssue(res, url.searchParams.get('template')) : blankIssue(res, url.searchParams);
      const m = /^\/issues\/(\d+)$/.exec(rest);
      if (m) return issuePage(res, m[1]);
      return page(res, 'On GitHub', '<h1>This page is on GitHub</h1>\n' + GH_NOTE + '\n<p>On the real site this link shows <code>' + esc(rest || '/') + '</code> of the repository: its files, or the history of one of them.</p>');
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'text/plain', 'no');
    return serveSite(res, p);
  } catch (e) {
    send(res, 500, 'text/plain; charset=utf-8', 'The bench tripped: ' + (e && e.stack ? e.stack : e));
  }
});

reset(!argv.includes('--preview'));
server.listen(PORT, '127.0.0.1', () => {
  const port = server.address().port;              // --port 0 takes any free one
  console.log('The test bench is at http://127.0.0.1:' + port + '/bench  (the site itself at http://127.0.0.1:' + port + '/)');
  const rel = path.relative(process.cwd(), DEMO);
  console.log('It works on a copy of the data in ' + (rel.startsWith('..') ? DEMO : rel) + '/. Nothing is sent anywhere.');
});
