#!/usr/bin/env node
// The gate, from the command line.
//
//   node tools/gate.mjs check record.json     Would the gate take this record? Says what it would answer. Writes nothing.
//   node tools/gate.mjs validate              Is everything in data/ sound?
//   node tools/gate.mjs forms [--check]       Write the forms of .github/ISSUE_TEMPLATE from lib/kinds.mjs (or only compare them).
//   node tools/gate.mjs sweep                 One round over the open issues. This is what the workflow runs.
//   node tools/gate.mjs summary [--day 2026-12-11]
//                                             Write the daily summaries that are due, as comments on the issue "Daily summary".
//                                             The workflow runs it once an hour; only the first run after midnight UTC has anything to write.
//
// `check` reads the record from the file named, or from standard input if the name is "-". The text is what
// would be the text of the issue: a JSON record, a record inside a ```json block, or the text of a GitHub form.
//   --as <login>     the GitHub account it would be posted with (default: someone new)
//   --data <folder>  another data folder than data/

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadData } from '../lib/store.mjs';
import { validate } from '../lib/gate.mjs';
import { takeIn, sweep, answerText, LABELS } from '../lib/sweep.mjs';
import { issueForms } from '../lib/forms.mjs';
import { github } from '../lib/github.mjs';
import { summarise, SUMMARY_LABEL } from '../lib/summary.mjs';
import { REPO } from '../lib/routes.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const command = args.shift();
const flag = (name, fallback) => { const i = args.indexOf('--' + name); if (i < 0) return fallback; const v = args[i + 1]; args.splice(i, 2); return v; };
const has = (name) => { const i = args.indexOf('--' + name); if (i < 0) return false; args.splice(i, 1); return true; };
const DATA = path.resolve(flag('data', path.join(ROOT, 'data')));
const FORMS = path.join(ROOT, '.github', 'ISSUE_TEMPLATE');

function check() {
  const login = flag('as', 'someone-new');
  const file = args[0];
  if (!file) { console.error('usage: node tools/gate.mjs check <file, or - for standard input> [--as <GitHub login>]'); process.exit(2); }
  const text = fs.readFileSync(file === '-' ? 0 : file, 'utf8');
  // The real gate is run on a copy of the data, with the search open, so that nothing here is written.
  const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'findlostbooks-check-'));
  try {
    fs.cpSync(DATA, copy, { recursive: true });
    const rules = JSON.parse(fs.readFileSync(path.join(copy, 'rules.json'), 'utf8'));
    const open = rules.open;
    fs.writeFileSync(path.join(copy, 'rules.json'), JSON.stringify({ ...rules, open: true }, null, 2) + '\n');
    const took = takeIn(copy, text, { login }, { now: new Date() });
    if (took.door === null) { console.log('This is not a contribution: the gate would leave it alone. A contribution is one JSON record, or the text of one of the forms.'); process.exit(1); }
    if (took.result.ok) {
      console.log('The gate would take it. Its answer would be:\n');
      console.log(answerText({ ...took.result, lines: [...took.result.lines, '(The number is the next free one today. A finding whose source is a web page is then read by the site.)'] }).replace(/\n<!--.*-->\n$/, ''));
      if (!open) console.log('But the search is not open yet: until it is, the gate turns away everyone except its maintainers.');
      process.exit(0);
    }
    console.log(answerText(took.result).replace(/\n<!--.*-->\n$/, ''));
    process.exit(1);
  } finally { fs.rmSync(copy, { recursive: true, force: true }); }
}

function validateAll() {
  let data;
  try { data = loadData(DATA); } catch (e) { console.error(e.message); process.exit(1); }
  const problems = validate(data);
  for (const p of problems) console.error(p);
  const books = Object.values(data.books);
  const count = (k) => books.reduce((n, b) => n + b[k].length, 0);
  console.log(count('entries') + ' entries, ' + count('leads') + ' leads, ' + count('letters') + ' letters, ' + count('holds') + ' tasks held: ' + (problems.length ? problems.length + ' problems' : 'all sound'));
  process.exit(problems.length ? 1 : 0);
}

function forms() {
  const only = has('check');
  const want = issueForms(Object.keys(loadData(DATA).books));
  const have = fs.existsSync(FORMS) ? fs.readdirSync(FORMS).filter(f => f.endsWith('.yml')) : [];
  const stale = Object.keys(want).filter(f => !fs.existsSync(path.join(FORMS, f)) || fs.readFileSync(path.join(FORMS, f), 'utf8') !== want[f]);
  const extra = have.filter(f => !(f in want));
  if (only) {
    for (const f of stale) console.error('.github/ISSUE_TEMPLATE/' + f + ' is not what lib/kinds.mjs gives. Run: node tools/gate.mjs forms');
    for (const f of extra) console.error('.github/ISSUE_TEMPLATE/' + f + ' is not one of the forms.');
    console.log(Object.keys(want).length + ' forms: ' + (stale.length || extra.length ? 'out of date' : 'up to date'));
    process.exit(stale.length || extra.length ? 1 : 0);
  }
  fs.mkdirSync(FORMS, { recursive: true });
  for (const f of stale) fs.writeFileSync(path.join(FORMS, f), want[f]);
  for (const f of extra) fs.unlinkSync(path.join(FORMS, f));
  console.log(Object.keys(want).length + ' forms, ' + stale.length + ' written' + (extra.length ? ', ' + extra.length + ' removed' : ''));
}

async function round() {
  const token = process.env.GITHUB_TOKEN;
  const repo = process.env.GITHUB_REPOSITORY || REPO;
  if (!token) { console.error('GITHUB_TOKEN is not set. The round runs in the workflow; to try the gate on this machine use: node tools/dev.mjs'); process.exit(2); }
  const gh = github({ token, repo });
  const git = (a) => execFileSync('git', a, { cwd: ROOT, encoding: 'utf8' });
  let pagesFailed = null;

  async function publish({ message }) {
    execFileSync(process.execPath, [path.join(ROOT, 'site', 'sitegen', 'build_site.js'), path.join(ROOT, 'docs'), '--data', DATA], { cwd: ROOT, stdio: 'inherit' });
    if (!git(['status', '--porcelain', '--', 'data', 'docs']).trim()) { console.log('Nothing new to publish.'); return; }
    git(['add', '--all', '--', 'data', 'docs']);
    git(['-c', 'user.name=github-actions[bot]', '-c', 'user.email=41898282+github-actions[bot]@users.noreply.github.com', 'commit', '--quiet', '-m', message]);
    // If the branch moved meanwhile this fails, nobody is answered, and the next round starts again from the new state.
    git(['push', '--quiet', 'origin', 'HEAD:' + (process.env.GITHUB_REF_NAME || 'main')]);
    console.log('Published: ' + message);
    // A push made by a workflow does not make GitHub Pages publish by itself.
    try { await gh.pagesBuild(); } catch (e) { pagesFailed = e.message; }
  }

  for (const l of LABELS) { try { await gh.ensureLabel(l.name, l.color, l.description); } catch (e) { console.log('The label "' + l.name + '" could not be made: ' + e.message); } }
  const s = await sweep({ dir: DATA, gh, publish, log: (m) => console.log(m) });
  console.log('Filed: ' + (s.filed.join('; ') || 'nothing') + '. Refused: ' + s.refused.length + '. Left alone: ' + s.ignored.length + '. Read by the site: ' + (s.read.join('; ') || 'nothing') + '. Holds run out: ' + s.expired.length + '.');
  if (s.unanswered.length) console.log('::warning::Not answered, and left for the next round: issues ' + s.unanswered.join(', '));
  if (pagesFailed) { console.log('::error::The site was pushed, but GitHub Pages was not asked to publish it: ' + pagesFailed); process.exit(1); }
}

async function summary() {
  const token = process.env.GITHUB_TOKEN;
  const repo = process.env.GITHUB_REPOSITORY || REPO;
  if (!token) { console.error('GITHUB_TOKEN is not set. The summary is written by the workflow; to see one on this machine use: node tools/dev.mjs'); process.exit(2); }
  const gh = github({ token, repo });
  const only = flag('day', null);
  try { await gh.ensureLabel(SUMMARY_LABEL.name, SUMMARY_LABEL.color, SUMMARY_LABEL.description); } catch (e) { console.log('The label "' + SUMMARY_LABEL.name + '" could not be made: ' + e.message); }
  // The front desk counts what it turns away at the door. It is asked for numbers only, and only where there is one.
  const desk = /^https:\/\//.test(loadData(DATA).rules.desk_url || '') ? loadData(DATA).rules.desk_url.replace(/\/+$/, '') : '';
  const deskDay = desk ? async (day) => {
    const res = await fetch(desk + '/day?d=' + day, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(10000) });
    if (!res.ok) throw new Error('it answered ' + res.status);
    return res.json();
  } : null;
  const s = await summarise({ dir: DATA, gh, only, deskDay, log: (m) => console.log(m) });
  console.log('Daily summary (issue #' + s.issue + '): written for ' + (s.written.join(', ') || 'no day') + (s.quiet.length ? '; nothing came on ' + s.quiet.join(', ') : '') + (s.already.length ? '; already written for ' + s.already.join(', ') : '') + '.');
}

const run = { check, validate: validateAll, forms, sweep: round, summary }[command];
if (!run) { console.error('usage: node tools/gate.mjs check <file> | validate | forms [--check] | sweep | summary [--day <day>]'); process.exit(2); }
Promise.resolve().then(run).catch((e) => { console.error(e.message); process.exit(1); });
