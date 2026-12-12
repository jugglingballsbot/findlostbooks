// A stand-in for GitHub's issues, kept in memory. The tests and the local bench use it, so that the
// gate can be run from end to end without anything leaving this machine.

const clone = (x) => JSON.parse(JSON.stringify(x));

export function fakeGithub({ repo = 'jugglingballsbot/findlostbooks', now = () => new Date() } = {}) {
  const issues = [];
  const find = (n) => { const i = issues.find(x => x.number === Number(n)); if (!i) { const e = new Error('GitHub answered 404'); e.status = 404; throw e; } return i; };
  const userOf = (login) => ({ login, type: login.endsWith('[bot]') ? 'Bot' : 'User' });

  /** Open an issue as somebody. */
  function add(login, title, body) {
    const issue = { number: issues.length + 1, title: String(title), body: String(body), user: userOf(login), state: 'open', state_reason: null, labels: [], comments: [], created_at: now().toISOString() };
    issues.push(issue);
    return issue;
  }

  /** The client the gate (or the front desk) is given, acting as one account. */
  function as(login) {
    return {
      repo,
      async openIssues() { return clone(issues.filter(i => i.state === 'open')); },
      async issue(n) { return clone(find(n)); },
      async comments(n) { return clone(find(n).comments); },
      async comment(n, body) { const c = { user: userOf(login), body: String(body), created_at: now().toISOString() }; find(n).comments.push(c); return clone(c); },
      async label(n, labels) { const i = find(n); for (const l of labels) if (!i.labels.some(x => x.name === l)) i.labels.push({ name: l }); return clone(i.labels); },
      async close(n, reason) { const i = find(n); i.state = 'closed'; i.state_reason = reason; return clone(i); },
      async createIssue(title, body) { return clone(add(login, title, body)); },
      async editIssue(n, change) { const i = find(n); if (typeof change.body === 'string') i.body = change.body; if (typeof change.title === 'string') i.title = change.title; i.updated_at = now().toISOString(); return clone(i); },
      async issuesLabelled(label) { return clone(issues.filter(i => i.labels.some(l => l.name === label))); },
      async issuesSince(time) { return clone(issues.filter(i => (i.updated_at || i.created_at) >= time || i.created_at >= time)); },
      async commentsSince(n, time) { return clone(find(n).comments.filter(c => c.created_at >= time)); },
      async ensureLabel() {},
      async pagesBuild() { return {}; },
      async whoami() { return login; },
      async mayOpenIssues() { return true; }
    };
  }

  return { repo, issues, add, as, find };
}
