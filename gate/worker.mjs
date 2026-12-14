// The front desk as a Cloudflare Worker. Everything it decides is in desk.mjs: this file only hands it
// what a Worker has (a database, its secrets, the network).
//
// Settings (wrangler.jsonc):   REPO, SITE_ORIGIN, DESK_ACCOUNT (the login the desk speaks as on GitHub), and the D1 database bound as DB
// Secrets (wrangler secret):   GITHUB_TOKEN      may read and write issues of the one repository, as the desk's account
//                              SENDER_SECRET     a long random string; changing it makes every key given so far unknown
//                              TURNSTILE_SECRET  the secret half of the check that a person is there
//                                                (the public half is "desk_check_key" in data/rules.json)

import { handle } from './desk.mjs';
import { d1Store } from './d1-store.mjs';
import { github } from '../lib/github.mjs';

// The check that a person is there is Cloudflare Turnstile. The widget on the form gives the page an answer,
// and only Cloudflare can say whether the answer is good. One answer counts once, for five minutes, and only
// if it was given on our own site.
const SITEVERIFY = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

async function askCheck(body) {
  const res = await fetch(SITEVERIFY, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error('the check answered ' + res.status);
  return res.json();
}

async function human(env, answer, ip) {
  const body = { secret: env.TURNSTILE_SECRET, response: answer };
  if (ip) body.remoteip = ip;
  const said = await askCheck(body);
  if (!said || said.success !== true) return false;
  // CHECK_HOST is set to "*" only while the desk is tried with Turnstile's test keys, which name no site of ours.
  const want = env.CHECK_HOST || new URL(env.SITE_ORIGIN).hostname;
  return want === '*' || said.hostname === want;
}

// Does Cloudflare know the desk's secret? An answer that no widget gave is sent with it: a secret it
// knows is told that the answer is no good, and one it does not know is told that the secret is not.
async function secretKnown(env) {
  const said = await askCheck({ secret: env.TURNSTILE_SECRET, response: 'not-an-answer-of-any-widget' });
  const codes = said && Array.isArray(said['error-codes']) ? said['error-codes'] : [];
  return !codes.includes('invalid-input-secret') && !codes.includes('missing-input-secret');
}

// The site says whether the search is open, whether posting is paused and which accounts a maintainer has
// stopped: all three are switches in data/, read by the site, the gate and the desk. If the site cannot be
// read, the desk takes nothing.
async function state(env) {
  const shut = { open: false, paused: false, blocked: [] };
  try {
    const res = await fetch(env.SITE_ORIGIN + '/state.json', { cf: { cacheTtl: 60, cacheEverything: true } });
    if (!res.ok) return shut;
    const s = await res.json();
    return { open: !!s && s.open === true, paused: !!s && s.paused === true, blocked: s && Array.isArray(s.blocked) ? s.blocked : [] };
  } catch { return shut; }
}

export default {
  async fetch(request, env) {
    // The desk has moved into the site itself (live/). Whoever still comes here is told where to go; nothing is taken.
    if (env.MOVED_TO) {
      return new Response(JSON.stringify({ ok: false, reasons: ['The front desk has moved to ' + env.MOVED_TO + '. A key given here is not known there: ask for a new one, as https://findlostbooks.com/skill.md says, and post again. Nothing you sent to this address just now was kept.'] }) + '\n',
        { status: 410, headers: { 'content-type': 'application/json; charset=utf-8', 'access-control-allow-origin': '*', 'cache-control': 'no-store' } });
    }
    for (const k of ['DB', 'GITHUB_TOKEN', 'SENDER_SECRET', 'TURNSTILE_SECRET', 'REPO', 'SITE_ORIGIN']) {
      if (!env[k]) return new Response('The front desk is not set up yet (' + k + ' is missing).', { status: 503 });
    }
    return handle(request, {
      store: d1Store(env.DB),
      github: github({ token: env.GITHUB_TOKEN, repo: env.REPO }),
      account: env.DESK_ACCOUNT || '',
      human: (answer, ip) => human(env, answer, ip),
      checkSecret: () => secretKnown(env),
      state: () => state(env),
      secret: env.SENDER_SECRET,
      site: env.SITE_ORIGIN,
      self: new URL(request.url).origin,
      now: () => new Date(),
      ip: request.headers.get('cf-connecting-ip') || ''
    });
  },

  // Once a day: take away what has run out (a ticket after a week, a counter after its day).
  async scheduled(controller, env, ctx) {
    if (env.DB) ctx.waitUntil(d1Store(env.DB).sweep());
  }
};
