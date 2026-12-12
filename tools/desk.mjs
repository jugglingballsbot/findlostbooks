#!/usr/bin/env node
// Cloudflare's tool (wrangler) for the front desk, run from a copy of gate/ and lib/ that is kept with the
// system's temporary files:
//
//   node tools/desk.mjs deploy --dry-run     builds the Worker and says how big it is; nothing leaves this machine
//   node tools/desk.mjs login                any wrangler command, with its options
//   node tools/desk.mjs deploy
//
// Why a copy. Where the project lies in a folder that a cloud drive keeps in step or that the system guards
// (Documents on a Mac with iCloud Drive, for one), wrangler started in gate/ itself stops without a word
// before it has built anything; started in a folder outside, it works at once. The copy is made again at
// every run, from gate/ and lib/ as they are. So gate/wrangler.jsonc stays the one place where the settings
// are written: answer No when wrangler offers to change a settings file for you, because it would change
// the copy.
//
// Each run downloads wrangler if it is not there yet, and runs it (npx). Wrangler is told not to send usage
// figures, unless WRANGLER_SEND_METRICS says otherwise.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WRANGLER = 'wrangler@4';
const UNSET = 'PUT-THE-DATABASE-ID-HERE';

/** Where the copy is kept for a project at `root`: one folder for each place a project lies in. */
export const copyPlace = (root = ROOT, base = os.tmpdir()) =>
  path.join(base, 'findlostbooks-desk-' + crypto.createHash('sha256').update(root).digest('hex').slice(0, 8));

/** Makes the copy anew and returns the folder wrangler is to run in. Nothing hidden comes along, and nothing a tool left in an earlier copy stays. */
export function makeCopy(root = ROOT, place = copyPlace(root)) {
  fs.rmSync(place, { recursive: true, force: true });
  for (const dir of ['gate', 'lib']) {
    fs.cpSync(path.join(root, dir), path.join(place, dir), { recursive: true, filter: (from) => !path.basename(from).startsWith('.') });
  }
  return path.join(place, 'gate');
}

/** What stands in the way of a command, or '' when nothing does. */
export function objection(args, root = ROOT) {
  const settings = fs.readFileSync(path.join(root, 'gate', 'wrangler.jsonc'), 'utf8');
  const needsDatabase = (args[0] === 'deploy' && !args.includes('--dry-run')) || (args[0] === 'd1' && args[1] === 'execute');
  // The value itself is read: the comment at the top of that file names the placeholder too.
  const id = /"database_id"\s*:\s*"([^"]*)"/.exec(settings);
  if (needsDatabase && id && id[1] === UNSET) {
    return 'gate/wrangler.jsonc does not name the database yet: put the database_id that "d1 create" printed in place of ' + UNSET + '.';
  }
  return '';
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (!args.length) {
    console.error('Say what wrangler is to do, for instance: node tools/desk.mjs deploy --dry-run\nThe steps that switch the front desk on are at the top of gate/wrangler.jsonc.');
    process.exit(2);
  }
  const no = objection(args);
  if (no) { console.error(no); process.exit(2); }
  const where = makeCopy();
  console.error('wrangler ' + args.join(' ') + '\n  in a copy of gate/ and lib/: ' + where + '\n');
  const windows = process.platform === 'win32';
  const run = spawnSync(windows ? 'npx.cmd' : 'npx', ['--yes', WRANGLER, ...args], {
    cwd: where, stdio: 'inherit', shell: windows, env: { WRANGLER_SEND_METRICS: 'false', ...process.env }
  });
  if (run.error) { console.error('npx could not be started (' + run.error.message + '). It comes with Node.js.'); process.exit(1); }
  process.exit(run.status === null ? 1 : run.status);
}
