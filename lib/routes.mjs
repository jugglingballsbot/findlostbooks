// Where things live: on the site, and in the repository.

import { PROJECT_SITE } from './text.mjs';

export const SITE = PROJECT_SITE;
export const REPO = 'jugglingballsbot/findlostbooks';
export const REPO_URL = 'https://github.com/' + REPO;

export const routes = {
  contributors: '/contributors/',
  book: (b) => '/' + b + '/',
  help: (b) => '/' + b + '/help/',
  ledger: (b) => '/' + b + '/ledger/',
  entry: (b, id) => '/' + b + '/ledger/' + id + '/',
  leads: (b) => '/' + b + '/leads/',
  lead: (b, slug) => '/' + b + '/leads/' + slug + '/',
  letters: (b) => '/' + b + '/letters/',
  letter: (b, id) => '/' + b + '/letters/' + id + '/',
  join: (b) => '/' + b + '/join/',
  /** The page of one sender, whatever the book: /by/key/1a2b3c4d/, /by/form/9f8e7d6c/, /by/github/alice/. */
  account: (a) => '/by/' + a + '/'
};

/** The address to print, copy and send: the route without its last slash. */
export const permanent = (route) => SITE + route.replace(/\/$/, '');

/** The history of one data file on GitHub. */
export const historyOf = (file) => REPO_URL + '/commits/main/' + file;
