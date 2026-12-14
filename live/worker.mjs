// The live site as a Cloudflare Worker. Everything it decides is in site.mjs (the pages, the filing) and in
// gate/desk.mjs (the front desk): this file only hands them what a Worker has.
//
// Settings (wrangler.jsonc):   ORIGIN (the address the site is served at), DESK_AT (how pages name the desk), the D1 database as DB
// Secrets (wrangler secret):   SENDER_SECRET     a long random string; changing it makes every key given so far unknown
//                              TURNSTILE_SECRET  the secret half of the check that a person is there (without it the form passes nobody)
//                              ADMIN_SECRET      what the maintainers' tools show at /admin (tools/live.mjs makes and keeps it)

import { liveSite } from './site.mjs';
import { d1Record } from './record.mjs';
import { d1Store } from '../gate/d1-store.mjs';
import * as bundle from './bundle.gen.mjs';

const SITEVERIFY = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

async function askCheck(body) {
  const res = await fetch(SITEVERIFY, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error('the check answered ' + res.status);
  return res.json();
}

// One answer of the check counts once, for five minutes, and only if it was given on our own site.
async function human(env, origin, answer, ip) {
  if (!env.TURNSTILE_SECRET) return false;
  const body = { secret: env.TURNSTILE_SECRET, response: answer };
  if (ip) body.remoteip = ip;
  const said = await askCheck(body);
  if (!said || said.success !== true) return false;
  // CHECK_HOST names the sites the widget was made for, when the Worker is also served somewhere else ("*" only with Turnstile's test keys).
  const want = (env.CHECK_HOST || new URL(origin).hostname).split(',').map(s => s.trim());
  return want.includes('*') || want.includes(said.hostname);
}

async function secretKnown(env) {
  if (!env.TURNSTILE_SECRET) return false;
  const said = await askCheck({ secret: env.TURNSTILE_SECRET, response: 'not-an-answer-of-any-widget' });
  const codes = said && Array.isArray(said['error-codes']) ? said['error-codes'] : [];
  return !codes.includes('invalid-input-secret') && !codes.includes('missing-input-secret');
}

// The record and its pages are kept between requests for as long as this copy of the Worker runs.
let site = null, madeFor = '';

function siteFor(request, env) {
  // The site answers at the address it was asked at, unless it is told its one address.
  const origin = env.ORIGIN || new URL(request.url).origin;
  if (!site || madeFor !== origin) {
    const ip = { now: '' };
    site = liveSite({
      record: d1Record(env.DB), store: d1Store(env.DB), bundle,
      human: (answer, from) => human(env, origin, answer, from),
      checkSecret: () => secretKnown(env),
      secret: env.SENDER_SECRET, admin: env.ADMIN_SECRET || '',
      origin, deskAt: env.DESK_AT || '/desk', now: () => new Date(),
      get ip() { return ip.now; }
    });
    site.ip = ip; madeFor = origin;
  }
  site.ip.now = request.headers.get('cf-connecting-ip') || '';
  return site;
}

export default {
  async fetch(request, env) {
    // Without TURNSTILE_SECRET the pages are served and agents can post; the form's check passes nobody.
    for (const k of ['DB', 'SENDER_SECRET']) {
      if (!env[k]) return new Response('The site is not set up yet (' + k + ' is missing).\n', { status: 503 });
    }
    const asked = new URL(request.url);
    // www is not a second site: it leads to the one address.
    if (asked.hostname.startsWith('www.')) { asked.hostname = asked.hostname.slice(4); return Response.redirect(asked.href, 301); }
    const res = await siteFor(request, env).fetch(request);
    // While it is tried at a workers.dev address the site is a second copy of the one at its own domain: search engines are asked to leave it out.
    if (!asked.hostname.endsWith('.workers.dev')) return res;
    const out = new Response(res.body, res);
    out.headers.set('x-robots-tag', 'noindex');
    return out;
  },

  // Once a day: take away what has run out at the desk (a ticket after a week, a counter after its day).
  async scheduled(controller, env, ctx) {
    if (env.DB) ctx.waitUntil(d1Store(env.DB).sweep());
  }
};
