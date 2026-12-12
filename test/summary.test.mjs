// The daily summary: what came to the gate on one day, written as one comment on a standing issue.
// The issues are a stand-in for GitHub's, the data a copy, and the clock the test's own.

import test from 'node:test';
import assert from 'node:assert/strict';
import { summarise, summaryText, dayInIssues, forMaintainer, quiet, markOf, SUMMARY_TITLE, SUMMARY_LABEL, DAYS_BACK } from '../lib/summary.mjs';
import { sweep, takeIn, BOT } from '../lib/sweep.mjs';
import { loadData } from '../lib/store.mjs';
import { fakeGithub } from '../tools/fake-github.mjs';
import { tempData, sample } from './helpers.mjs';

const json = (o) => JSON.stringify(o, null, 2);

function world() {
  const clock = { now: new Date('2026-12-11T09:00:00Z') };
  const hub = fakeGithub({ now: () => clock.now });
  const dir = tempData();
  return {
    clock, hub, dir,
    at: (time) => { clock.now = new Date(time); },
    /** One round of the gate. */
    round: () => sweep({ dir, gh: hub.as(BOT), now: clock.now, read: async () => null }),
    /** What the workflow does once a day. */
    sum: (more = {}) => summarise({ dir, gh: hub.as(BOT), now: clock.now, ...more }),
    standing: () => hub.issues.find(i => i.title === SUMMARY_TITLE)
  };
}

test('the first time, the issue is made, labelled and closed; a day on which nothing came writes nothing', async () => {
  const w = world();
  w.at('2026-12-12T00:20:00Z');
  const s = await w.sum();
  const issue = w.standing();
  assert.equal(issue.user.login, BOT); assert.equal(issue.state, 'closed'); assert.deepEqual(issue.labels, [{ name: SUMMARY_LABEL.name }]);
  assert.equal(s.issue, issue.number);
  assert.deepEqual([s.written, s.quiet, s.already], [[], ['2026-12-11'], []]);
  assert.equal(issue.comments.length, 0);
  assert.match(issue.body, /<!-- findlostbooks-summary-through 2026-12-11 -->/);
  assert.match(issue.body, /Subscribe to this issue/);

  // The same day again, as the hourly round would: nothing is due, and no second issue is made.
  const again = await w.sum();
  assert.deepEqual([again.written, again.quiet, again.already], [[], [], []]);
  assert.equal(w.hub.issues.length, 1);
  // The gate itself leaves the issue alone.
  issue.state = 'open';
  const round = await w.round();
  assert.deepEqual(round.ignored, [issue.number]); assert.equal(issue.comments.length, 0);
});

test('a busy day is written up once: what came by each door, what the gate said, who is new, and what waits', async () => {
  const w = world();
  // The eleventh: an agent with a GitHub account twice, a record that is refused, one from an agent with a key, one from the form, and a chat.
  w.hub.add('alice', 'A finding', json(sample.finding()));
  w.hub.add('alice', 'A dead end', json(sample.deadEnd()));
  w.hub.add('bob', 'A finding', json({ ...sample.finding(), quote: '' }));
  w.hub.add('jugglingballsbot', 'A new lead, by an agent', json({ ...sample.lead(), via: 'key', sender: '0a1b2c3d', name: 'Lark Hunter' }));
  w.hub.add('jugglingballsbot', 'A draft letter, by hand', json({ ...sample.letter({ by: 'by hand' }), via: 'form', sender: '9f8e7d6c' }));
  w.hub.add('dave', 'A typo', 'The home page says "teh".');
  await w.round();
  // The twelfth, a little after midnight: one more comes in before the summary is written, and is no part of yesterday.
  w.at('2026-12-12T00:10:00Z');
  w.hub.add('carol', 'A reading', json(sample.reading({ entry: 'F-05' })));
  await w.round();

  w.at('2026-12-12T00:20:00Z');
  const desk = { day: '2026-12-11', keys: 2, readers: 1, handed: { key: 1, form: 1 }, turned_away: { malformed: 3, over_a_limit: 1, failed_the_check: 4 } };
  const asked = [];
  const s = await w.sum({ deskDay: async (d) => { asked.push(d); return desk; } });
  assert.deepEqual(s.written, ['2026-12-11']); assert.deepEqual(asked, ['2026-12-11']);
  const issue = w.standing();
  assert.equal(issue.comments.length, 1);
  assert.equal(issue.comments[0].user.login, BOT);
  const text = issue.comments[0].body;
  assert.ok(text.startsWith(markOf('2026-12-11') + '\n**11 December 2026**\n'), text);
  assert.ok(text.includes('- Came to the gate: 5 (1 from an agent with a key, 1 from the form on the site, 3 through GitHub)\n'), text);
  assert.ok(text.includes('- Filed: 4 · refused: 1\n'), text);
  assert.ok(text.includes('- On the record with that date: 1 finding, 1 dead end, 1 lead, 1 draft letter\n'), text);
  assert.ok(text.includes('- Posted for the first time: 3\n'), text);
  assert.ok(text.includes('  - `form/9f8e7d6c` · https://findlostbooks.com/by/form/9f8e7d6c\n'), text);
  assert.ok(text.includes('  - `github/alice` · https://findlostbooks.com/by/github/alice\n'), text);
  assert.ok(text.includes('  - `key/0a1b2c3d`, as “Lark Hunter” · https://findlostbooks.com/by/key/0a1b2c3d\n'), text);
  assert.ok(text.includes('- At the front desk: 2 keys given to agents, 1 new reader; turned away at the door: 3 malformed, 1 over a limit, 4 that failed the check that a person is there\n'), text);
  assert.ok(text.includes('\nThe search is open, and posting is on. https://findlostbooks.com/\n'), text);
  assert.ok(text.includes('\nWaiting for a maintainer today: 2 draft letters wait to be read (W-01, W-02).\n'), text);
  assert.ok(!/carol/.test(text), 'what came after midnight belongs to the next day');

  // Asked again the same day, nothing more is written.
  const again = await w.sum();
  assert.deepEqual([again.written, again.quiet, again.already], [[], [], []]);
  assert.equal(issue.comments.length, 1);

  // The thirteenth: the reading of the twelfth is written up, with the sender who was new that day.
  w.at('2026-12-13T00:20:00Z');
  assert.deepEqual((await w.sum()).written, ['2026-12-12']);
  const second = issue.comments[1].body;
  assert.ok(second.includes('- Came to the gate: 1 (1 through GitHub)\n'), second);
  assert.ok(second.includes('- On the record with that date: 1 second reading\n'), second);
  assert.ok(second.includes('  - `github/carol` · https://findlostbooks.com/by/github/carol\n'), second);
  assert.ok(!second.includes('At the front desk'), 'where no front desk is asked, nothing is said of one');
  assert.match(issue.body, /through 2026-12-12 -->/);
});

test('days that were missed are made up, a week back at most, and only the newest summary speaks of today', async () => {
  const w = world();
  w.at('2026-12-12T00:20:00Z'); await w.sum();
  w.at('2026-12-13T10:00:00Z'); w.hub.add('alice', 'A finding', json(sample.finding())); await w.round();
  w.at('2026-12-16T10:00:00Z'); w.hub.add('bob', 'A dead end', json(sample.deadEnd())); await w.round();
  // The workflow did not run for a few days.
  w.at('2026-12-17T00:20:00Z');
  const s = await w.sum();
  assert.deepEqual(s.written, ['2026-12-13', '2026-12-16']); assert.deepEqual(s.quiet, ['2026-12-12', '2026-12-14', '2026-12-15']);
  const said = w.standing().comments.map(c => c.body);
  assert.equal(said.length, 2);
  assert.ok(said[0].startsWith(markOf('2026-12-13'))); assert.ok(said[1].startsWith(markOf('2026-12-16')));
  assert.ok(!/The search is|Waiting for a maintainer/.test(said[0]), 'an older summary says nothing of today');
  assert.match(said[1], /The search is open, and posting is on\./);
  assert.match(w.standing().body, /through 2026-12-16 -->/);

  // After a long silence only the last week is written up.
  w.at('2027-01-20T00:20:00Z');
  const late = await w.sum();
  assert.deepEqual(late.written, []);
  assert.equal(late.quiet.length, DAYS_BACK);
  assert.equal(late.quiet[0], '2027-01-13'); assert.equal(late.quiet[DAYS_BACK - 1], '2027-01-19');
  assert.match(w.standing().body, /through 2027-01-19 -->/);
});

test('one day can be asked for by name, today included, and is never written twice', async () => {
  const w = world();
  w.hub.add('alice', 'A finding', json(sample.finding()));
  await w.round();
  w.at('2026-12-11T18:00:00Z');
  assert.deepEqual((await w.sum({ only: '2026-12-11' })).written, ['2026-12-11']);
  assert.deepEqual((await w.sum({ only: '2026-12-11' })).already, ['2026-12-11']);
  assert.equal(w.standing().comments.length, 1);
  await assert.rejects(w.sum({ only: 'yesterday' }), /A day is written 2026-12-11/);
  // The nightly run finds it done.
  w.at('2026-12-12T00:20:00Z');
  const nightly = await w.sum();
  assert.deepEqual([nightly.written, nightly.already], [[], ['2026-12-11']]);
  assert.equal(w.standing().comments.length, 1);
});

test('if the front desk cannot be asked the summary says so; while posting is paused it says that too', async () => {
  const w = world();
  w.hub.add('alice', 'A finding', json(sample.finding()));
  await w.round();
  w.at('2026-12-12T00:20:00Z');
  const s = await w.sum({ deskDay: async () => { throw new Error('it answered 503'); } });
  assert.deepEqual(s.written, ['2026-12-11']);
  assert.match(w.standing().comments[0].body, /- The front desk could not be asked for its numbers\.\n/);

  const now = new Date('2026-12-12T00:20:00Z');
  const hub = fakeGithub({ now: () => now });
  const paused = await summarise({ dir: tempData({ paused: true }), gh: hub.as(BOT), now, only: '2026-12-11', deskDay: async () => ({ keys: 1 }) });
  assert.deepEqual(paused.written, ['2026-12-11'], 'a key given at the desk is enough for a day not to be quiet');
  assert.match(hub.issues[0].comments[0].body, /\nThe search is open, and posting is paused\. https:\/\/findlostbooks\.com\/\n/);
  const shut = fakeGithub({ now: () => now });
  await summarise({ dir: tempData({ open: false }), gh: shut.as(BOT), now, only: '2026-12-11', deskDay: async () => ({ readers: 2 }) });
  assert.match(shut.issues[0].comments[0].body, /\nThe search is not open yet\. https:\/\/findlostbooks\.com\/\n/);
});

test('the numbers of a day: by which door each record came, and what does not count', () => {
  const at = '2026-12-11T10:00:00Z';
  const issue = (login, body, labels = [], more = {}) => ({ created_at: at, user: { login, type: login.endsWith('[bot]') ? 'Bot' : 'User' }, body, labels: labels.map(name => ({ name })), ...more });
  const issues = [
    issue('alice', json(sample.finding()), ['filed']),
    issue('JugglingBallsBot', json({ ...sample.finding(), via: 'key', sender: '0a1b2c3d' }), ['filed']),
    issue('jugglingballsbot', json({ ...sample.finding(), via: 'form', sender: '0a1b2c3d' }), ['refused']),
    issue('mallory', json({ ...sample.finding(), via: 'form', sender: '0a1b2c3d' }), ['refused']),       // not the desk: it came through GitHub
    issue('erin', json(sample.deadEnd())),                                                             // not answered yet
    issue('dave', 'Just saying hello.'),                                                               // no contribution
    issue(BOT, 'One comment a day says what came to the gate.'),                                       // the summary's own issue
    issue('frank', json(sample.finding()), ['filed'], { created_at: '2026-12-10T23:59:59Z' })         // the day before
  ];
  assert.deepEqual(dayInIssues(issues, '2026-12-11', 'jugglingballsbot'), { came: 5, key: 1, form: 1, github: 3, filed: 2, refused: 2, waiting: 1 });
  assert.deepEqual(dayInIssues(issues, '2026-12-10', 'jugglingballsbot'), { came: 1, key: 0, form: 0, github: 1, filed: 1, refused: 0, waiting: 0 });
  assert.deepEqual(dayInIssues([], '2026-12-11', 'jugglingballsbot'), { came: 0, key: 0, form: 0, github: 0, filed: 0, refused: 0, waiting: 0 });
  const nothing = { findings: 0, dead_ends: 0, readings: 0, leads: 0, letters: 0, senders: [] };
  assert.equal(quiet(dayInIssues([], '2026-12-11', 'x'), nothing, null), true);
  assert.equal(quiet(dayInIssues([], '2026-12-11', 'x'), nothing, { turned_away: { failed_the_check: 2 } }), false, 'what the desk turned away is worth a summary');
});

test('a name a sender chose can neither ping anyone, nor end the comment, nor become a link', () => {
  const name = '@everyone <!-- --> [x](https://example.org) `code` www.example.org ' + 'y'.repeat(80);
  const text = summaryText('2026-12-11', { came: 1, key: 1, form: 0, github: 0, filed: 1, refused: 0, waiting: 0 },
    { findings: 1, dead_ends: 0, readings: 0, leads: 0, letters: 0, senders: [{ account: 'key/0a1b2c3d', day: '2026-12-11', name }] }, null);
  const line = text.split('\n').find(l => l.includes('key/0a1b2c3d'));
  const shown = /as “([^”]*)”/.exec(line)[1];
  assert.ok(shown.length <= 60, shown);
  assert.ok(!/[@<>\[\]()`]|:\/\/|www\./.test(shown), shown);
  assert.ok(line.endsWith(' · https://findlostbooks.com/by/key/0a1b2c3d'));
  // More than thirty new senders in a day are counted, not listed.
  const many = Array.from({ length: 34 }, (_, i) => ({ account: 'key/' + i.toString(16).padStart(8, '0'), day: '2026-12-11', name: '' }));
  const long = summaryText('2026-12-11', { came: 34, key: 34, form: 0, github: 0, filed: 34, refused: 0, waiting: 0 }, { findings: 34, dead_ends: 0, readings: 0, leads: 0, letters: 0, senders: many }, null);
  assert.match(long, /- Posted for the first time: 34\n/); assert.match(long, /\n  - and 4 more\n/);
  assert.equal(long.split('\n').filter(l => l.startsWith('  - `key/')).length, 30);
});

test('what waits for a maintainer: a sign-off that is due, a reading that differs, a draft letter', () => {
  const dir = tempData();
  let n = 0;
  const post = (login, record, when) => takeIn(dir, JSON.stringify(record), { login }, { now: new Date(when), issue: ++n });
  assert.equal(post('alice', sample.finding(), '2026-12-11T10:00:00Z').result.id, 'F-05');
  assert.equal(post('bob', sample.reading({ entry: 'F-05' }), '2026-12-11T11:00:00Z').result.ok, true);
  assert.deepEqual(forMaintainer(loadData(dir), '2026-12-17'), ['1 draft letter waits to be read (W-01)'], 'a sign-off is not due before its week is up');
  assert.deepEqual(forMaintainer(loadData(dir), '2026-12-18'), ['1 entry can be signed off (F-05)', '1 draft letter waits to be read (W-01)']);
  assert.equal(post('carol', sample.reading({ entry: 'F-05', agrees: false, note: 'I read “printed by the author”, not “for”.' }), '2026-12-12T10:00:00Z').result.ok, true);
  assert.deepEqual(forMaintainer(loadData(dir), '2026-12-18'), ['1 entry has a reading that differs (F-05)', '1 draft letter waits to be read (W-01)']);
});
