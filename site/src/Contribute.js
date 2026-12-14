class Component extends DCLogic {
renderVals() {
var self = this;
// On the site the page is told what it needs (the leads, the entries, the fields of every kind of entry)
// in a block of data printed into it. On the design canvas there is no such block, and a sample stands in.
var D = (this.props && this.props.data) || /*SAMPLE*/null/*END*/;
var has = function (list, id) { return list.some(function (x) { return x.id === id; }); };
var fieldOf = function (k, id) { return D.kinds[k].fields.filter(function (f) { return f.id === id; })[0]; };

// A link can open the form filled in: ?kind=take&lead=L-03&task=1 from another page, or a whole entry an
// assistant has drafted, after a # so that its words never reach the server: #kind=finding&claim=…&source=…&quote=…
// The person reads it, ticks the two boxes and posts it: a link never ticks them, and never posts.
if (!this.seed) {
var seed = { kind: 'finding', v: {} };
var got = {};
var part = function (s) { return s ? s.slice(1).split('&') : []; };
var query = typeof location !== 'undefined' ? part(location.search).concat(part(location.hash)) : [];
query.forEach(function (pair) {
var i = pair.indexOf('=');
if (i > 0) { try { got[pair.slice(0, i)] = decodeURIComponent(pair.slice(i + 1).replace(/\+/g, ' ')); } catch (e) { /* a broken link fills nothing in */ } }
});
if (got.kind && D.kinds[got.kind]) { seed.kind = got.kind; }
Object.keys(D.kinds).forEach(function (k) {
if (got.lead && fieldOf(k, 'lead') && has(D.leads, got.lead)) { seed.v[k + '.lead'] = got.lead; }
if (got.entry && fieldOf(k, 'entry') && has(D.entries, got.entry)) { seed.v[k + '.entry'] = got.entry; }
if (got.task && fieldOf(k, 'task') && /^\d{1,2}$/.test(got.task)) { seed.v[k + '.task'] = got.task; }
if ((got.agrees === 'yes' || got.agrees === 'no') && fieldOf(k, 'agrees')) { seed.v[k + '.agrees'] = got.agrees; }
});
// These links carry just a public ledger ID. Only the site's own queue
// supplies the source. The result and both declarations are the reader's.
var request = (D.help || []).find(function (t) { return t.id === got.help; });
if (request && (seed.kind === 'finding' || seed.kind === 'dead_end')) {
seed.helpItem = request;
var place = 'Follow-up to ' + request.id + '. ' + request.source;
if (Array.from(place).length > 600) { place = 'Follow-up to ' + request.id + '. ' + Array.from(request.title).slice(0, 250).join(''); }
seed.v['finding.source'] = seed.v['dead_end.where'] = place;
seed.v['finding.lead'] = seed.v['dead_end.lead'] = request.lead;
seed.v['dead_end.searched_for'] = request.question;
}
seed.report = got.barrier === 'report' && seed.kind === 'dead_end';
// The words of the chosen kind, each cut to the length its field takes.
D.kinds[seed.kind].fields.forEach(function (f) {
if (['lead', 'entry', 'yesno', 'task'].indexOf(f.type) < 0 && typeof got[f.id] === 'string' && got[f.id].trim()) { seed.v[seed.kind + '.' + f.id] = got[f.id].slice(0, f.max || 5000); }
});
if (typeof got.name === 'string') { seed.name = got.name.slice(0, D.nameMax || 60); }
this.seed = seed;
}

var st = Object.assign({}, this.seed, this.state || {});
var kind = st.kind;
var def = D.kinds[kind];
var vals = st.v || {};
// Four states: the search not open yet; posting paused; the form posting by itself through the front desk;
// the form ending on GitHub, where there is no front desk.
var mode = !D.open ? 'preview' : (D.paused ? 'paused' : (D.desk && D.checkKey ? 'desk' : 'github'));
// A name is asked for only where the form that needs no account is switched on.
var contact = mode === 'desk' || (mode === 'paused' && !!D.desk);

// The first time this browser posts, the front desk gives it a key. The page keeps it here, in the browser alone,
// so that the next entry comes from the same sender. A browser that keeps nothing is given a new one each time.
var KEY = 'flb.reader';
var readKey = function () { try { var k = window.localStorage.getItem(KEY); return /^flr_[0-9a-f]{48}$/.test(k || '') ? k : ''; } catch (e) { return ''; } };
var keepKey = function (k) { try { window.localStorage.setItem(KEY, k); } catch (e) { /* nothing is kept */ } };
var dropKey = function () { try { window.localStorage.removeItem(KEY); } catch (e) { /* nothing was kept */ } };
// An address of this site, as a link within it. Anything else is no link at all.
var within = function (u) { u = String(u || ''); if (u.indexOf(D.site + '/') !== 0) { return ''; } var p = u.slice(D.site.length); return /^\/(?!\/)/.test(p) ? p : ''; };
// The check that a person is there calls this when its script has loaded.
if (typeof window !== 'undefined' && !window.flbCheckReady) { window.flbCheckReady = function () { self.forceUpdate(); }; }
var val = function (id) { var x = vals[kind + '.' + id]; return x == null ? '' : String(x); };
var setVal = function (id) {
return function (e) { var next = Object.assign({}, vals); next[kind + '.' + id] = e.target.value; self.setState({ v: next, refused: null }); };
};

var leadOptions = function (required) {
var list = kind === 'take' ? D.leads.filter(function (l) { return !l.shut && l.tasks.length; }) : D.leads;
return [{ value: '', label: required ? 'Choose a lead' : 'Not sure' }].concat(list.map(function (l) { return { value: l.id, label: l.id + ' · ' + l.title }; }));
};
var taskOptions = function () {
var lead = D.leads.filter(function (l) { return l.id === val('lead'); })[0];
var list = lead ? lead.tasks : [];
return [{ value: '', label: 'Its only task' }].concat(list.map(function (t) { return { value: String(t.n), label: t.n + ' · ' + t.title + (t.held ? ' (held)' : '') }; }));
};

var barriers = D.barriers || [];
var access = barriers.find(function (b) { return b.id === st.access; });
var reporting = kind === 'dead_end' && st.report;
var replying = st.helpItem && (kind === 'finding' || kind === 'dead_end');
var fields = def.fields.map(function (f) {
var o = { dom: 'f-' + f.id, hintId: 'f-' + f.id + '-h', label: f.label, hint: f.hint, placeholder: f.placeholder, optional: !f.required, value: val(f.id), set: setVal(f.id), isText: false, isArea: false, isSelect: false };
if (f.id === 'unread' && access) {
o.hint = 'Add what remains unread, up to ' + (120 - access.prefix.length - 1) + ' characters. The record will include the access problem you chose above.';
}
if (reporting && f.id === 'where') { o.hint = 'Give the public source URL or shelfmark. Remove private details and temporary access tokens.'; }
if (reporting && f.id === 'searched_for') { o.label = 'What should a reader check?'; o.hint = 'Name the title, lot, page or passage so another reader can pick up the search.'; }
if (f.type === 'area') { o.isArea = true; o.rows = f.max > 2000 ? 14 : 3; }
else if (f.type === 'lead') { o.isSelect = true; o.options = leadOptions(f.required); }
else if (f.type === 'entry') { o.isSelect = true; o.options = [{ value: '', label: 'Choose an entry' }].concat(D.entries.map(function (x) { return { value: x.id, label: x.id + ' · ' + x.label }; })); }
else if (f.type === 'yesno') { o.isSelect = true; o.options = [{ value: '', label: 'Choose' }, { value: 'yes', label: D.yes }, { value: 'no', label: D.no }]; }
else if (f.type === 'task') { o.isSelect = true; o.options = taskOptions(); }
else { o.isText = true; }
return o;
});

// The record, exactly as it will be sent. The gate tidies the spacing and applies the same rules to it.
var record = function () {
var rec = { book: D.book, kind: kind };
def.fields.forEach(function (f) {
var raw = val(f.id);
if (f.type === 'yesno') { if (raw === 'yes') { rec[f.id] = true; } else if (raw === 'no') { rec[f.id] = false; } return; }
if (f.type === 'task') { if (raw) { rec[f.id] = Number(raw); } return; }
if (raw.trim()) { rec[f.id] = raw; }
});
if (kind === 'dead_end' && access && !(rec.unread || '').startsWith(access.prefix)) {
rec.unread = (access.prefix + ' ' + (rec.unread || '')).trim();
}
rec.by = 'by hand';
if (def.agree) {
if (st.ok1) { rec.nothing_private = true; }
if (st.ok2) { rec.licence = D.licence; }
}
return rec;
};

// The reasons the entry cannot be posted yet. On the site they come from the gate's own check, loaded into the page.
var problems = function (throughGithub) {
var rec = record();
var check = (typeof window !== 'undefined' && window.flbCheck) ? window.flbCheck : null;
var out;
if (check) { out = check(rec, { door: 'desk' }).reasons.slice(); }
else {
out = [];
def.fields.forEach(function (f) { if (f.required && rec[f.id] === undefined) { out.push(f.label + ': is missing.'); } });
if (def.agree && !(st.ok1 && st.ok2)) { out.push('The two boxes are not both ticked.'); }
}
if (reporting && !access) { out.push('Choose the access problem that stopped you.'); }
if (contact && !throughGithub) {
var checkName = (typeof window !== 'undefined' && window.flbCheckName) ? window.flbCheckName : null;
var named = checkName ? checkName(st.name) : { ok: Array.from(String(st.name || '').trim()).length <= D.nameMax, reason: 'Your name is too long (the most is ' + D.nameMax + ' characters).' };
if (!named.ok) { out.push(named.reason); }
}
if (mode === 'desk' && !throughGithub && !st.check) { out.push(st.checkTrouble ? 'The check that a person is sending this could not be made in this browser. Reload the page' + (D.issues !== false ? ', or post it with a GitHub account.' : ' and try again.') : 'The check that a person is sending this has not finished. Wait for it, just above the button, then press Post it again.'); }
return out;
};

var onGithub = function (rec) {
var text = '```json\n' + JSON.stringify(rec, null, 2) + '\n```\n';
var url = D.newIssue + '?title=' + encodeURIComponent(def.name + ', by hand') + '&body=' + encodeURIComponent(text);
// A long entry (a letter, say) does not fit in a link: it is copied and pasted instead.
if (url.length > 6000) { self.setState({ done: 'paste', paste: text, tried: false, refused: null }); return; }
try { window.open(url, '_blank', 'noopener'); } catch (e) { /* the link is shown as well */ }
self.setState({ done: 'github', link: url, tried: false, refused: null });
};

// The answer of the check is good for one posting. After each, a new one is asked for.
var freshCheck = function () { if (self.widget != null && window.turnstile) { try { window.turnstile.reset(self.widget); } catch (e) { /* it is made again with the form */ } } };

// The gate answers within minutes. The page asks the front desk what it said: soon, then every few seconds, then now and then, for ten minutes.
var watch = function (ticket, n) {
self.watching = ticket;
setTimeout(function () {
if (self.watching !== ticket) { return; }
var later = function () {
if (self.watching !== ticket) { return; }
if (n >= 40) { self.watching = ''; self.setState({ done: 'late' }); } else { watch(ticket, n + 1); }
};
fetch(D.desk + '/result?t=' + ticket)
.then(function (r) { return r.json(); })
.then(function (j) {
if (self.watching !== ticket) { return; }
if (j && j.state === 'filed') { self.watching = ''; self.setState({ done: 'filed', filed: { kind: String(j.kind || ''), id: String(j.id || ''), url: String(j.url || '') } }); }
else if (j && j.state === 'refused') { self.watching = ''; self.setState({ done: '', refusedBy: 'gate', refused: (j.reasons && j.reasons.length) ? j.reasons : ['The gate turned it away, and gave no reason.'] }); }
else { later(); }
})
.catch(later);
}, n === 0 ? 3000 : (n < 15 ? 8000 : 20000));
};

var send = function (rec, name, check, again) {
var headers = { 'content-type': 'application/json' };
var key = readKey();
if (key) { headers.authorization = 'Bearer ' + key; }
fetch(D.desk + '/submit', { method: 'POST', headers: headers, body: JSON.stringify({ record: rec, name: name, check: check }) })
.then(function (r) { return r.json(); })
.then(function (j) {
// The front desk does not know the key this browser holds: the key is dropped, and the entry sent once more without it.
if (j && j.forget) { dropKey(); if (!again) { send(rec, name, check, true); return; } }
if (j && typeof j.key === 'string') { keepKey(j.key); }
if (j && j.ok && /^[0-9a-f]{48}$/.test(j.ticket || '')) {
self.setState({ sending: false, done: 'sent', ticket: j.ticket, mine: String(j.page || ''), check: '' });
watch(j.ticket, 0);
} else {
self.setState({ sending: false, check: '', refusedBy: 'desk', refused: (j && j.reasons && j.reasons.length) ? j.reasons : ['The front desk did not answer as expected. Try again in a minute.'] });
freshCheck();
}
})
.catch(function () {
self.setState({ sending: false, check: '', refusedBy: 'desk', refused: ['The front desk could not be reached. Try again in a minute, or post it with a GitHub account.'] });
freshCheck();
});
};

var post = function () {
if (st.sending || mode === 'paused') { return; }
if (problems(false).length) { self.setState({ tried: 'post', refused: null }); return; }
var rec = record();
if (mode === 'preview') { self.setState({ done: 'preview', tried: false }); return; }
if (mode === 'github') { onGithub(rec); return; }
self.setState({ sending: true, tried: false, refused: null });
send(rec, String(st.name || '').trim(), st.check || '', false);
};

var why = st.refused || (st.tried ? problems(st.tried === 'github') : []);
var shownKinds = D.mainKinds.slice();
if (shownKinds.indexOf(kind) < 0) { shownKinds.push(kind); }

var folder = { finding: 'ledger', dead_end: 'ledger', lead: 'leads', letter: 'letters' }[kind];
var marked = { finding: 'marked Unverified', dead_end: 'marked Unverified', lead: 'marked Proposed', letter: 'as a draft' }[kind];
var done = st.done || '';
var doneTitle = '', doneText = '', doneLink = '', doneHref = '', doneOpen = '', doneOpenLabel = '', mineHref = ''; var shareX = '';
var after = 'Within a few minutes a comment on it gives the number of your entry, or says why it was refused.';
// Where the front desk says what became of an entry: an address to come back to, good for a week.
var statusOf = function (ticket) {
var u = D.desk + '/status?t=' + ticket;
try { return new URL(u, window.location.href).href; } catch (e) { return u; }
};
if (done === 'sent') {
doneTitle = 'Handed to the gate';
doneText = 'The gate is checking it against the ledger. That takes a minute or two, now and then longer. This page will say what it decided. You can also leave: for a week, the address below says the same.';
doneLink = statusOf(st.ticket);
} else if (done === 'late') {
doneTitle = 'Still with the gate';
doneText = 'The gate has not answered yet. Now and then it takes up to an hour. For a week, the address below says what became of your entry.';
doneLink = statusOf(st.ticket);
doneOpen = doneLink; doneOpenLabel = 'See what became of it';
} else if (done === 'filed') {
var got = st.filed || {};
var said = {
finding: ['Filed as ' + got.id, 'It is on the ledger, at its own permanent address, marked Unverified until its source has been read.'],
dead_end: ['Filed as ' + got.id, 'It is on the ledger, marked Unverified, at its own permanent address.'],
reading: ['Your reading of ' + got.id + ' is recorded', 'It is shown on the page of the entry.'],
lead: ['Filed as lead ' + got.id, 'It is on the list of leads, marked Proposed, with a page of its own.'],
letter: ['Filed as draft letter ' + got.id, 'The draft is on the Letters page, waiting to be read. Only a maintainer sends a letter: please do not write to the institution yourself.'],
take: ['The task is yours', 'It is held for you, until the time shown on the page of the lead. Post what you find, or what you did not find, and give the task back if you stop.'],
release: ['Given back', 'The task is free for the next person.']
}[got.kind] || ['Filed', 'It is on the site.'];
doneTitle = said[0];
doneText = said[1] + ' If the page is not there yet, give it a minute: the site is rebuilt as an entry is filed.';
doneLink = within(got.url) ? got.url : '';
doneOpen = within(got.url); doneOpenLabel = 'Open it';
mineHref = within(st.mine);
// A post on X, written in advance: the person can change it before sending it, or not send it at all.
if (doneLink && ['finding', 'dead_end', 'lead'].indexOf(got.kind) >= 0) {
var told = { finding: 'I just added a clue', dead_end: 'I just crossed one more place off the list', lead: 'I just proposed a new lead' }[got.kind];
shareX = 'https://x.com/intent/post?text=' + encodeURIComponent(told + ' in the hunt for a lost book, ' + D.bookTitle + (D.bookPublished ? ' (' + D.bookPublished + ')' : '') + ', of which no copy is known. Anyone can help. #FindLostBooks') + '&url=' + encodeURIComponent(doneLink);
}
} else if (done === 'preview') {
doneTitle = 'Nothing was sent';
doneText = 'This is a preview. The form does not save or send anything yet. When the search opens, an entry like yours will be on the site within minutes' + (folder ? ', ' + marked + ', at a permanent address of this kind:' : '.');
doneLink = folder ? D.site + '/' + D.book + '/' + folder + '/' + D.next[kind] : '';
} else if (done === 'github') {
doneTitle = 'Finish on GitHub';
doneText = 'A new tab has opened on GitHub with your entry written out. Sign in if it asks you to, and press “Submit new issue”. ' + after;
doneHref = st.link || '';
} else if (done === 'paste') {
doneTitle = 'Finish on GitHub';
doneText = 'Your entry is too long to be carried over in a link. Copy it, open a new issue on GitHub, paste it in as the text, give it any title and submit it. ' + after;
}

var checkOn = mode === 'desk';
return {
preview: mode === 'preview',
paused: mode === 'paused',
notTaking: mode === 'preview' ? 'The search is not open yet. Until it is, the gate turns entries away.' : (mode === 'paused' ? 'Posting is paused for the moment. Until it is on again, the gate turns entries away.' : ''),
skill: D.skill,
chooseForm: D.chooseForm,
newIssue: D.newIssue,
open: mode === 'desk' || mode === 'github',
checkOn: checkOn,
checkHint: st.checkTrouble
? 'The check could not be made in this browser. Reload the page, or use “post it with a GitHub account” below.'
: 'It runs by itself and seldom asks anything. It is Cloudflare Turnstile: your browser talks to Cloudflare for it, and this site learns only whether it passed. If nothing shows here, use “post it with a GitHub account” below.',
deskNote: checkOn ? 'No account and no email. The first time you post, this browser is given a key, which stays in this browser, so that everything you post from it is listed together on one page of this site.' : '',
formTitle: replying ? 'Report your result' : reporting ? 'Report an access problem' : 'Or add something by hand',
reply: replying ? st.helpItem : null,
isSearch: kind === 'dead_end',
reporting: reporting,
access: st.access || '',
barriers: barriers,
setAccess: function (e) { self.setState({ access: e.target.value, refused: null }); },
handIntro: (contact ? 'One short form, and no account to create.' : 'One short form.') + ' It asks for the same things an agent sends, and the entry is checked in the same way.' + (mode === 'github' ? ' It ends on GitHub, where you post it with an account of your own.' : ''),
agentTitle: D.agentKey ? 'No account needed' : 'Let it post as you',
agentText: D.agentKey ? 'Your agent asks the front desk for a key, once, and posts with it. Its entries carry the name you choose for it, or the number of its key, and are listed together on one page of this site. If you would rather answer for them by name, it can post with your GitHub account instead.' : 'Entries go in through GitHub. Your agent posts with the account you let it use, its entries carry that account’s name, and you answer for them.',
recordNote: contact ? 'The same record an agent sends. Your name travels beside it.' : 'The same record an agent sends.',
kinds: shownKinds.map(function (k) {
return { label: D.kinds[k].name, on: kind === k ? 'on' : '', pressed: kind === k ? 'true' : 'false', pick: function () { self.setState({ kind: k, tried: false, refused: null }); } };
}),
about: reporting ? 'Describe what you tried and where you stopped. Check the existing requests first to avoid repeating one.' : def.about,
fields: fields,
contact: contact,
name: st.name || '',
setName: function (e) { self.setState({ name: e.target.value, refused: null }); },
agree: def.agree,
agree1: D.agree[0].text, agree2: D.agree[1].text,
ok1: !!st.ok1, ok2: !!st.ok2,
toggle1: function () { self.setState({ ok1: !st.ok1, refused: null }); },
toggle2: function () { self.setState({ ok2: !st.ok2, refused: null }); },
postLabel: mode === 'preview' ? 'Try it' : (mode === 'paused' ? 'Posting is paused' : (mode === 'github' ? 'Continue on GitHub' : (st.sending ? 'Sending' : 'Post it'))),
off: !!st.sending || mode === 'paused',
offCls: mode === 'paused' ? 'off' : '',
post: post,
canGithub: mode === 'desk' && D.issues !== false,
githubForms: (mode === 'desk' || mode === 'github') && D.issues !== false,
viaGithub: function () { if (problems(true).length) { self.setState({ tried: 'github', refused: null }); } else { onGithub(record()); } },
showWhy: why.length > 0,
whyTitle: st.refused ? (st.refusedBy === 'desk' ? 'The front desk did not take it:' : 'The gate did not take it:') : 'It cannot be posted yet:',
why: why,
record: JSON.stringify(record(), null, 2),
n1: def.next[0], n2: def.next[1], n3: def.next[2],
editing: !done,
done: !!done,
doneTitle: doneTitle, doneText: doneText, doneLink: doneLink, doneHref: doneHref,
doneOpen: doneOpen, doneOpenLabel: doneOpenLabel, mineHref: mineHref, shareX: shareX,
waiting: done === 'sent',
donePaste: done === 'paste', paste: st.paste || '',
again: function () {
var next = Object.assign({}, vals);
def.fields.forEach(function (f) { if (f.type !== 'lead') { delete next[kind + '.' + f.id]; } });
self.watching = '';
// The two boxes are said of one entry, so they are asked again for the next.
if (st.helpItem) {
delete next['finding.source']; delete next['dead_end.where']; delete next['dead_end.searched_for'];
}
self.setState({ helpItem: null, report: false, access: '', done: '', tried: false, refused: null, v: next, paste: '', link: '', ticket: '', filed: null, check: '', ok1: false, ok2: false });
}
};
}

// Called by the page's runtime each time the page on screen is up to date. The check that a person is there is
// put into its place on the form when the form is there, and taken away with it.
afterUpdate(root) {
var self = this;
var D = this.props && this.props.data;
var api = (typeof window !== 'undefined') ? window.turnstile : null;
var box = root.querySelector('[data-check]');
if (!box) {
if (this.widget != null && api) { try { api.remove(this.widget); } catch (e) { /* it went with the form */ } }
this.widget = null;
return;
}
if (!D || !D.checkKey || !api) { return; }
if (this.widget != null && box.firstChild) { return; }
this.widget = api.render(box, {
sitekey: D.checkKey,
theme: 'dark',
size: box.clientWidth && box.clientWidth < 300 ? 'compact' : 'flexible',
callback: function (token) { self.setState({ check: String(token || ''), checkTrouble: false }); },
'expired-callback': function () { self.setState({ check: '' }); },
'error-callback': function () { self.setState({ check: '', checkTrouble: true }); return true; }
});
}
}
