// The tool that runs Cloudflare's own tool for the front desk (tools/desk.mjs) works on a copy of gate/ and
// lib/ outside the project. These tests make the copy and ask the tool what it would refuse. Wrangler itself
// is never started, and nothing leaves this machine.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { copyPlace, makeCopy, objection } from '../tools/desk.mjs';
import { REPO, SITE } from '../lib/routes.mjs';
import { ROOT } from './helpers.mjs';

const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'findlostbooks-desktool-'));

test('the copy for wrangler holds what the Worker loads, is made anew each time, and lies outside the project', () => {
  const base = temp(), place = copyPlace(ROOT, base);
  assert.equal(path.dirname(place), base);
  assert.match(path.basename(place), /^findlostbooks-desk-[0-9a-f]{8}$/);

  // What an earlier run left in the copy must not stay.
  fs.mkdirSync(path.join(place, 'gate', '.wrangler', 'tmp'), { recursive: true });
  fs.writeFileSync(path.join(place, 'gate', 'left-behind.mjs'), '');

  const where = makeCopy(ROOT, place);
  assert.equal(where, path.join(place, 'gate'));
  for (const f of ['gate/worker.mjs', 'gate/desk.mjs', 'gate/d1-store.mjs', 'gate/wrangler.jsonc', 'gate/schema.sql', 'lib/answer.mjs', 'lib/check.mjs', 'lib/github.mjs', 'lib/kinds.mjs', 'lib/routes.mjs', 'lib/text.mjs']) {
    assert.ok(fs.existsSync(path.join(place, f)), f + ' is in the copy');
    assert.equal(fs.readFileSync(path.join(place, f), 'utf8'), fs.readFileSync(path.join(ROOT, f), 'utf8'), f + ' is the same as in the project');
  }
  assert.ok(!fs.existsSync(path.join(place, 'gate', 'left-behind.mjs')));
  assert.ok(!fs.existsSync(path.join(place, 'gate', '.wrangler')));
  const hidden = fs.readdirSync(path.join(place, 'gate')).concat(fs.readdirSync(path.join(place, 'lib'))).filter((n) => n.startsWith('.'));
  assert.deepEqual(hidden, [], 'nothing hidden comes along');

  // Left to itself, the tool keeps the copy with the system's temporary files, never inside the project.
  assert.equal(path.dirname(copyPlace()), os.tmpdir());
  assert.ok(path.relative(ROOT, copyPlace()).startsWith('..'));
});

test('a deploy is refused while the settings do not name the database; a trial build and the sign-in are not', () => {
  const root = temp(), settings = path.join(root, 'gate', 'wrangler.jsonc');
  fs.mkdirSync(path.join(root, 'gate'));
  fs.writeFileSync(settings, '{ "d1_databases": [{ "binding": "DB", "database_id": "PUT-THE-DATABASE-ID-HERE" }] }');
  assert.match(objection(['deploy'], root), /database_id/);
  assert.match(objection(['d1', 'execute', 'findlostbooks-desk', '--remote', '--file=schema.sql'], root), /database_id/);
  assert.equal(objection(['deploy', '--dry-run'], root), '');
  assert.equal(objection(['login'], root), '');
  assert.equal(objection(['d1', 'create', 'findlostbooks-desk'], root), '');
  assert.equal(objection(['secret', 'put', 'GITHUB_TOKEN'], root), '');

  // Once the id is there, a comment that still names the placeholder is no objection.
  fs.writeFileSync(settings, '// put the database_id in place of PUT-THE-DATABASE-ID-HERE\n{ "d1_databases": [{ "binding": "DB", "database_id": "0f0e0d0c-0b0a-4908-8706-050403020100" }] }');
  assert.equal(objection(['deploy'], root), '');
  assert.equal(objection(['d1', 'execute', 'findlostbooks-desk', '--remote', '--file=schema.sql'], root), '');
});

test('the settings in the project are ones the tool would let through or stop for the right reason', () => {
  // Whatever state gate/wrangler.jsonc is in, a trial build is never refused, and a deploy is refused only for the placeholder.
  assert.equal(objection(['deploy', '--dry-run']), '');
  const settings = fs.readFileSync(path.join(ROOT, 'gate', 'wrangler.jsonc'), 'utf8');
  const id = /"database_id"\s*:\s*"([^"]*)"/.exec(settings);
  assert.ok(id, 'gate/wrangler.jsonc names a database_id');
  assert.equal(objection(['deploy']) === '', id[1] !== 'PUT-THE-DATABASE-ID-HERE');
});

test('run with nothing to do, the tool says how it is used and starts nothing', () => {
  const run = spawnSync(process.execPath, [path.join(ROOT, 'tools', 'desk.mjs')], { encoding: 'utf8' });
  assert.equal(run.status, 2);
  assert.match(run.stderr, /node tools\/desk\.mjs deploy --dry-run/);
  assert.equal(run.stdout, '');
});

/** gate/wrangler.jsonc as an object: the comments are taken out, minding the strings. */
function settings() {
  const text = fs.readFileSync(path.join(ROOT, 'gate', 'wrangler.jsonc'), 'utf8');
  let out = '', inString = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inString) { out += c; if (c === '\\') out += text[++i]; else if (c === '"') inString = false; continue; }
    if (c === '"') { inString = true; out += c; continue; }
    if (c === '/' && text[i + 1] === '/') { while (i < text.length && text[i] !== '\n') i++; out += '\n'; continue; }
    out += c;
  }
  return JSON.parse(out);
}

test("the Worker's settings say what the data says: the repository, the site, and the account the desk speaks as", () => {
  const s = settings(), rules = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'rules.json'), 'utf8'));
  assert.equal(s.vars.DESK_ACCOUNT, rules.desk_account);
  assert.equal(s.vars.REPO, REPO);
  assert.equal(s.vars.SITE_ORIGIN, SITE);
  assert.equal(s.main, 'worker.mjs');
  assert.equal(s.d1_databases.length, 1); assert.equal(s.d1_databases[0].binding, 'DB');
  assert.ok(!('CHECK_HOST' in s.vars), 'the real desk does not let the test keys of the check through');
});
