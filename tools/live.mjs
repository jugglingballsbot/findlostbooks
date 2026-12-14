#!/usr/bin/env node
// The live site (live/): what it is bundled with, Cloudflare's tool for it, and the way data/ and the
// live record are kept in step.
//
//   node tools/live.mjs deploy --dry-run     builds the Worker and says how big it is; nothing leaves this machine
//   node tools/live.mjs deploy               any wrangler command, with its options, run on a copy outside the project
//   node tools/live.mjs admin-secret         makes the maintainers' secret, keeps it outside the project, and sets it on the Worker
//   node tools/live.mjs pull [--at <address>]   brings the live record into data/ (files the live record does not have are removed)
//   node tools/live.mjs push [--at <address>]   sends what differs in data/ to the live record
//   node tools/live.mjs status [--at <address>] says how data/ differs from the live record, and changes nothing
//   node tools/live.mjs keep [--at <address>]   the hourly round of the workflow "Keeper": pull, let the reader open new sources, send its checks back
//
// The live record is the one that counts: contributions are filed straight into it. So before changing
// anything in data/ by hand or with tools/maintain.mjs, pull; then make the change, check it
// (node tools/gate.mjs validate) and push. A push is refused if the live record has changed since the
// pull: pull again, and nothing of anyone's is lost.
//
// The address is the one the site is served at: https://findlostbooks.com, or with --at (or FLB_LIVE)
// another one, such as the workers.dev address while the site is being tried there.
//
// The maintainers' secret is kept in a file in your own settings folder, outside the project and outside
// any folder a cloud drive keeps in step. It is never printed. FLB_ADMIN_SECRET, if set, is used instead
// (that is how the workflow on GitHub has it).

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadData, writeJson } from '../lib/store.mjs';
import { validate } from '../lib/gate.mjs';
import { readNew } from '../lib/sweep.mjs';
import { withCheck } from '../lib/reader.mjs';
import { makeSite, contextOf, logicText, SCREENS, SCRIPTED } from '../site/sitegen/pages.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WRANGLER = 'wrangler@4';
const SITE = 'https://findlostbooks.com';
export const SECRET_FILE = path.join(os.homedir(), '.config', 'findlostbooks', 'admin-secret');

/** Where the copy is kept for a project at `root`. */
export const copyPlace = (root = ROOT, base = os.tmpdir()) =>
  path.join(base, 'findlostbooks-live-' + crypto.createHash('sha256').update(root).digest('hex').slice(0, 8));

/**
 * What the Worker is bundled with, as the text of a module: the screens, skill.md, the concordance, the
 * function that fills a template, and the scripts of the two pages that change on screen. A Worker may
 * not turn text into code while it runs, so the code is written out here.
 */
export function bundleText(root = ROOT) {
  const read = (...p) => fs.readFileSync(path.join(root, ...p), 'utf8');
  const screens = Object.fromEntries(SCREENS.map(n => [n, read('site', 'project', n + '.dc.html')]));
  const books = fs.readdirSync(path.join(root, 'data'), { withFileTypes: true }).filter(e => e.isDirectory() && fs.existsSync(path.join(root, 'data', e.name, 'book.json'))).map(e => e.name);
  const citations = books.length === 1 ? JSON.parse(read('site', 'static', books[0], 'concordance', 'concordance.json')) : [];
  return '// Written by tools/live.mjs from site/project, site/skill.md, site/sitegen/app.js and the concordance. Not kept in the repository.\n' +
    'export const screens = ' + JSON.stringify(screens) + ';\n' +
    'export const skill = ' + JSON.stringify(read('site', 'skill.md')) + ';\n' +
    'export const citations = ' + JSON.stringify(citations) + ';\n' +
    'export const expandTemplate = (function () {\n' + read('site', 'sitegen', 'app.js') + '\nreturn expandTemplate;\n})();\n' +
    'export const logic = {\n' + Object.keys(SCRIPTED).map(n => JSON.stringify(n) + ': function (DCLogic) {\n' + logicText(screens[n]) + '\nreturn Component;\n}').join(',\n') + '\n};\n';
}

/**
 * Makes the copy anew and returns the folder wrangler is to run in: the code, the bundle, and under assets/
 * the plain files of the site. The pages and feeds are left out of assets/: the Worker makes those.
 */
export function makeCopy(root = ROOT, place = copyPlace(root)) {
  fs.rmSync(place, { recursive: true, force: true });
  const plain = (from) => !path.basename(from).startsWith('.');
  for (const dir of ['gate', 'lib', 'live']) fs.cpSync(path.join(root, dir), path.join(place, dir), { recursive: true, filter: plain });
  fs.mkdirSync(path.join(place, 'site', 'sitegen'), { recursive: true });
  fs.copyFileSync(path.join(root, 'site', 'sitegen', 'pages.mjs'), path.join(place, 'site', 'sitegen', 'pages.mjs'));
  // Pages are kept between requests until the record changes. The build is named by the code and the
  // screens it is made of, so that a page kept by an older build is never served by a newer one.
  const named = crypto.createHash('sha256');
  const take = (dir) => { for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) { const f = path.join(dir, e.name); if (e.isDirectory()) take(f); else named.update(f.slice(place.length) + '\0').update(fs.readFileSync(f)); } };
  const bundled = bundleText(root);
  take(place); named.update(bundled);
  fs.writeFileSync(path.join(place, 'live', 'bundle.gen.mjs'), bundled + 'export const build = ' + JSON.stringify(named.digest('hex').slice(0, 12)) + ';\n');

  // The plain files: a static build, less everything that depends on the record.
  const assets = path.join(place, 'live', 'assets');
  const built = spawnSync(process.execPath, [path.join(root, 'site', 'sitegen', 'build_site.js'), assets, '--open', '--desk', '/desk', '--no-issues'], { encoding: 'utf8' });
  if (built.status !== 0) throw new Error('the site could not be built:\n' + built.stderr);
  const data = loadData(path.join(root, 'data'));
  const site = makeSite({ data, ctx: contextOf(data, { desk: '/desk' }), screenText: () => '', expandTemplate: () => ({ html: '' }), logicOf: () => () => class {}, skillTemplate: '', citations: [] });
  const made = new Set(site.files());
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
  for (const f of walk(assets)) {
    const rel = path.relative(assets, f).split(path.sep).join('/');
    // Nothing made from the record is served as a plain file, nor any page: a page that is gone must be gone.
    if (made.has(rel) || rel.endsWith('/index.html') || rel === 'index.html' || rel === 'CNAME' || rel.startsWith('.')) fs.rmSync(f);
  }
  return path.join(place, 'live');
}

// ---------------------------------------------------------------- data/ and the live record

const dataDir = (root = ROOT) => path.join(root, 'data');
const STAMP = '.live.json';   // which version of the live record data/ was last in step with (not kept in the repository)

/** Every file of a data folder, as { 'rules.json': text, '<book>/ledger/F-01.json': text }. */
export function localFiles(dir) {
  const out = {};
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith('.json') && !e.name.startsWith('.')) out[path.relative(dir, p).split(path.sep).join('/')] = fs.readFileSync(p, 'utf8');
  } };
  walk(dir);
  return out;
}

/** How one set of files differs from another: what to write and what to remove to make `from` into `to`. */
export function difference(from, to) {
  const writes = {}, removes = [];
  for (const [p, body] of Object.entries(to)) if (from[p] !== body) writes[p] = body;
  for (const p of Object.keys(from)) if (!(p in to)) removes.push(p);
  return { writes, removes };
}

function secret() {
  if (process.env.FLB_ADMIN_SECRET) return process.env.FLB_ADMIN_SECRET.trim();
  if (!fs.existsSync(SECRET_FILE)) stop('The maintainers\' secret is not on this machine yet. Make it with: node tools/live.mjs admin-secret');
  return fs.readFileSync(SECRET_FILE, 'utf8').trim();
}

const stop = (message, code = 1) => { console.error(message); process.exit(code); };

async function ask(at, method, route, body) {
  let res;
  try { res = await fetch(at + route, { method, headers: { authorization: 'Bearer ' + secret(), ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined }); }
  catch (e) { stop('The live site could not be reached at ' + at + ' (' + e.message + ').'); }
  let said = null;
  try { said = await res.json(); } catch { said = null; }
  return { status: res.status, said };
}

async function live(at) {
  const { status, said } = await ask(at, 'GET', '/admin/export');
  if (status === 401) stop('The live site does not accept the maintainers\' secret kept on this machine.');
  if (status !== 200 || !said || !said.files) stop('The live site did not give its record (it answered ' + status + ').');
  return said;
}

const list = (d) => [...Object.keys(d.writes).map(p => '  write   ' + p), ...d.removes.map(p => '  remove  ' + p)].join('\n');

async function pull(at, dir) {
  const there = await live(at);
  if (!Object.keys(there.files).length) stop('The live record at ' + at + ' is empty, so nothing was brought in: a pull would have emptied data/. To fill it from data/: node tools/live.mjs push --first');
  const d = difference(localFiles(dir), there.files);
  for (const [p, body] of Object.entries(d.writes)) { const f = path.join(dir, p); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, body); }
  for (const p of d.removes) fs.rmSync(path.join(dir, p));
  fs.writeFileSync(path.join(dir, STAMP), JSON.stringify({ at, version: there.version }) + '\n');
  const n = Object.keys(d.writes).length + d.removes.length;
  console.log('data/ is in step with the live record (version ' + there.version + ')' + (n ? ':\n' + list(d) : ': nothing had changed.'));
  return there;
}

async function push(at, dir, { first = false } = {}) {
  const wrong = validate(loadData(dir));
  if (wrong.length) stop('data/ is not sound, so nothing was sent:\n' + wrong.join('\n'));
  const there = await live(at);
  const stampFile = path.join(dir, STAMP);
  const stamp = fs.existsSync(stampFile) ? JSON.parse(fs.readFileSync(stampFile, 'utf8')) : null;
  const empty = Object.keys(there.files).length === 0;
  if (!empty && !first && (!stamp || stamp.at !== at || stamp.version !== there.version)) {
    stop('The live record has changed since data/ was last in step with it' + (stamp && stamp.at === at ? ' (it is at version ' + there.version + ', data/ at ' + stamp.version + ')' : '') + '.\nPull first (node tools/live.mjs pull): your change will have to be made again on top of what came in.');
  }
  const d = difference(there.files, localFiles(dir));
  if (!Object.keys(d.writes).length && !d.removes.length) { console.log('The live record already holds what data/ holds (version ' + there.version + ').'); return; }
  const { status, said } = await ask(at, 'POST', '/admin/files', { expect: there.version, writes: d.writes, removes: d.removes });
  if (status !== 200 || !said || !said.ok) stop('The live site did not take the change (it answered ' + status + ')' + (said && said.reasons ? ': ' + said.reasons.join(' ') : '.'));
  fs.writeFileSync(stampFile, JSON.stringify({ at, version: said.version }) + '\n');
  console.log('Sent to the live record (now version ' + said.version + '):\n' + list(d));
}

/**
 * The keeper's round, run every hour by the workflow "Keeper": bring the live record into data/, let the
 * reader open the sources of findings nobody has checked yet, and send what it found back. The workflow
 * then commits data/, which is the copy of the record kept on GitHub.
 * If an entry came in while the reader was at work, the checks are put on top of the newer record.
 */
export async function keep(at, dir, { read } = {}) {
  let there = await pull(at, dir);
  const done = await readNew(dir, read ? { read } : {});
  const ids = Object.keys(done);
  if (!ids.length) { console.log('The reader had nothing to open.'); return; }
  for (let round = 0; round < 3; round++) {
    // What is sent is what differs from the record as it was pulled, and it is taken only if the record is still that one.
    const d = difference(there.files, localFiles(dir));
    if (!Object.keys(d.writes).length && !d.removes.length) { console.log('Somebody else had checked them meanwhile.'); return; }
    const { status, said } = await ask(at, 'POST', '/admin/files', { expect: there.version, writes: d.writes, removes: d.removes });
    if (status === 200 && said && said.ok) {
      fs.writeFileSync(path.join(dir, STAMP), JSON.stringify({ at, version: said.version }) + '\n');
      console.log('The reader opened ' + ids.length + (ids.length === 1 ? ' source' : ' sources') + ' (' + ids.map(i => i + ': ' + done[i].result).join(', ') + ') and the live record has them (version ' + said.version + ').');
      return;
    }
    if (status !== 409) stop('The live site did not take the reader\'s checks (it answered ' + status + ')' + (said && said.reasons ? ': ' + said.reasons.join(' ') : '.'));
    // The record moved meanwhile: take it as it is now, and put the checks on the entries that still wait for one.
    there = await pull(at, dir);
    for (const id of ids) {
      const f = path.join(dir, id.split('/')[0], 'ledger', id.split('/')[1] + '.json');
      if (!fs.existsSync(f)) continue;
      const e = JSON.parse(fs.readFileSync(f, 'utf8'));
      if (e.status === 'unverified' && !e.check) writeJson(f, withCheck(e, done[id]));
    }
  }
  console.log('The record kept changing, so the reader\'s checks wait for the next round.');
}

async function status(at, dir) {
  const there = await live(at);
  const d = difference(there.files, localFiles(dir));
  console.log('The live record is at version ' + there.version + ', with ' + Object.keys(there.files).length + ' files.');
  console.log(Object.keys(d.writes).length + d.removes.length ? 'A push would:\n' + list(d) : 'data/ holds the same.');
}

function wrangler(args, { input } = {}) {
  const where = makeCopy();
  console.error('wrangler ' + args.join(' ') + '\n  in a copy of the project: ' + where + '\n');
  const windows = process.platform === 'win32';
  const run = spawnSync(windows ? 'npx.cmd' : 'npx', ['--yes', WRANGLER, ...args], {
    cwd: where, stdio: input === undefined ? 'inherit' : ['pipe', 'inherit', 'inherit'], input, shell: windows, env: { WRANGLER_SEND_METRICS: 'false', ...process.env }
  });
  if (run.error) stop('npx could not be started (' + run.error.message + '). It comes with Node.js.');
  return run.status === null ? 1 : run.status;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const flag = (name) => { const i = args.indexOf('--' + name); if (i < 0) return undefined; const v = args[i + 1]; args.splice(i, 2); return v; };
  const command = args[0];
  if (!command) stop('Say what to do, for instance: node tools/live.mjs status\nThe commands are at the top of this file.', 2);

  if (['pull', 'push', 'status', 'keep'].includes(command)) {
    const at = (flag('at') || process.env.FLB_LIVE || SITE).replace(/\/+$/, '');
    const dir = path.resolve(flag('data') || dataDir());
    const first = args.includes('--first');
    if (command === 'pull') await pull(at, dir);
    else if (command === 'keep') await keep(at, dir);
    else if (command === 'push') await push(at, dir, { first });
    else await status(at, dir);
  } else if (command === 'admin-secret') {
    // Made here, kept in a file only its owner can read, and handed to wrangler without being shown.
    if (!fs.existsSync(SECRET_FILE)) {
      fs.mkdirSync(path.dirname(SECRET_FILE), { recursive: true, mode: 0o700 });
      fs.writeFileSync(SECRET_FILE, crypto.randomBytes(32).toString('hex') + '\n', { mode: 0o600 });
      console.error('A new secret was made and kept in ' + SECRET_FILE);
    } else console.error('The secret kept in ' + SECRET_FILE + ' is set again.');
    process.exit(wrangler(['secret', 'put', 'ADMIN_SECRET'], { input: fs.readFileSync(SECRET_FILE, 'utf8').trim() }));
  } else if (command === 'bundle') {
    // For a look at what the Worker is bundled with: the copy is made, and nothing else is done.
    console.log(makeCopy());
  } else {
    process.exit(wrangler(args));
  }
}
