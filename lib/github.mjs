// The few things the gate asks of GitHub, over its REST API.
//
// The gate reads issues and answers them. It never puts the text of an issue into a command line:
// the text travels as data, from this file to the checks, and from there into a JSON file.
//
// `fetch` is handed in, so that the tests and the local bench can stand in for GitHub.
// Runs in Node and in the front desk.

const API = 'https://api.github.com';

export class GithubError extends Error {
  constructor(status, method, path, detail) {
    super('GitHub answered ' + status + ' to ' + method + ' ' + path + (detail ? ': ' + detail : ''));
    this.status = status;
  }
}

/**
 *   token   a token that may read and write issues of the repository (in a workflow, GITHUB_TOKEN)
 *   repo    "owner/name"
 */
export function github({ token, repo, fetch = globalThis.fetch, api = API }) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo || '')) throw new Error('repo must be written owner/name');
  const base = api.replace(/\/$/, '') + '/repos/' + repo;

  // `root` is the repository, but for the one question that is not about it (whose token this is).
  async function call(method, path, body, root = base) {
    const headers = { accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': 'findlostbooks-gate' };
    if (token) headers.authorization = 'Bearer ' + token;
    if (body !== undefined) headers['content-type'] = 'application/json';
    const res = await fetch(root + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    let json = null;
    if (text) { try { json = JSON.parse(text); } catch { json = null; } }
    if (!res.ok) throw new GithubError(res.status, method, path, json && typeof json.message === 'string' ? json.message.slice(0, 200) : '');
    return json;
  }

  return {
    repo,
    /** Open issues, oldest first, a hundred at most. Pull requests are left out. */
    async openIssues() {
      const list = await call('GET', '/issues?state=open&sort=created&direction=asc&per_page=100');
      return (list || []).filter(i => !i.pull_request);
    },
    issue: (n) => call('GET', '/issues/' + Number(n)),
    comments: (n) => call('GET', '/issues/' + Number(n) + '/comments?per_page=100'),
    comment: (n, body) => call('POST', '/issues/' + Number(n) + '/comments', { body }),
    label: (n, labels) => call('POST', '/issues/' + Number(n) + '/labels', { labels }),
    /** reason: 'completed' (filed) or 'not_planned' (refused) */
    close: (n, reason) => call('PATCH', '/issues/' + Number(n), { state: 'closed', state_reason: reason }),
    createIssue: (title, body) => call('POST', '/issues', { title, body }),
    /** Change an issue: its text, say. */
    editIssue: (n, change) => call('PATCH', '/issues/' + Number(n), change),
    /** Every issue that carries a label, open or closed, a hundred at most. */
    async issuesLabelled(label) {
      const list = await call('GET', '/issues?state=all&labels=' + encodeURIComponent(label) + '&sort=created&direction=asc&per_page=100');
      return (list || []).filter(i => !i.pull_request);
    },
    /** Every issue, open or closed, that was opened or changed since a time, oldest first: a thousand at most. For the daily summary. */
    async issuesSince(time) {
      const out = [];
      for (let page = 1; page <= 10; page++) {
        const list = await call('GET', '/issues?state=all&since=' + encodeURIComponent(time) + '&sort=created&direction=asc&per_page=100&page=' + page);
        out.push(...(list || []).filter(i => !i.pull_request));
        if (!list || list.length < 100) break;
      }
      return out;
    },
    commentsSince: (n, time) => call('GET', '/issues/' + Number(n) + '/comments?since=' + encodeURIComponent(time) + '&per_page=100'),
    /** Make a label if it is not there yet. */
    async ensureLabel(name, color, description) {
      try { await call('POST', '/labels', { name, color, description }); } catch (e) { if (!(e instanceof GithubError) || e.status !== 422) throw e; }
    },
    /** Ask GitHub Pages to publish the site again (a push made by a workflow does not do it by itself). */
    pagesBuild: () => call('POST', '/pages/builds'),
    /** Whose token this is: the account's login. */
    async whoami() {
      const me = await call('GET', '/user', undefined, api.replace(/\/$/, ''));
      return me && typeof me.login === 'string' ? me.login : '';
    },
    /**
     * May this token open an issue here? Asked without opening one: an empty form is sent, and GitHub
     * turns it away for what is missing (422) only once it has let the token through. A token that may
     * not write is turned away sooner (403 or 404), and that is thrown, like every other failure.
     */
    async mayOpenIssues() {
      try { await call('POST', '/issues', {}); } catch (e) { if (e instanceof GithubError && e.status === 422) return true; throw e; }
      return true;
    }
  };
}
