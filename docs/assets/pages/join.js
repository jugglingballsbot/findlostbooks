/* Join the search: connect an agent or add by hand · Meanderings of Memory · Find Lost Books: what changes on this page, and when. Read by /assets/app.js. */
window.pageLogic = function (DCLogic) {
class Component extends DCLogic {
renderVals() {
var self = this;
var st = this.state || {};
var kind = st.kind || 'finding';
var f1 = st.f1 || '';
var f2 = st.f2 || '';
var f3 = st.f3 || '';
var lead = st.lead || '';
var by = st.by || '';
var email = st.email || '';
var ok = !!st.ok;
var T = {
finding: {
l1: 'What did you find?', h1: 'One fact, in one sentence.', p1: 'e.g. A copy was lot 673 in a London sale of February 1854.',
l2: 'Where is it?', h2: 'A link, or the library, shelfmark and page.', p2: 'e.g. Sotheby & Wilkinson sale catalogue, 13 February 1854, p. 43',
l3: 'The exact words', h3: 'Copy them letter for letter. These are what gets checked.', p3: 'e.g. 673 Meanderings of Memory, by Nightlark . 1852',
k1: 'claim', k2: 'source', k3: 'quote', status: 'unverified', shown: 'Unverified', path: 'ledger/F-05',
n1: 'It is on the ledger, marked Unverified, so nobody repeats your work.', n2: 'The site opens your source and looks for the exact words you quoted.', n3: 'A second reader confirms it, and the maintainers add it to the story.'
},
dead_end: {
l1: 'What were you looking for?', h1: 'Usually the title, or the name Nightlark.', p1: 'e.g. Meanderings of Memory; Nightlark',
l2: 'Where did you look?', h2: 'The catalogue, archive, website or book, as exactly as you can.', p2: 'e.g. Sale catalogue of the library of John Holmes, 15 June 1854',
l3: 'How did you search, and how far?', h3: 'Search words, pages read, years covered, and anything you could not read.', p3: 'e.g. Read lots 1 to 348. Lots 101 and 102 were cut off in the photograph.',
k1: 'searched_for', k2: 'where', k3: 'how', status: 'unverified', shown: 'Unverified', path: 'ledger/D-05',
n1: 'It is on the ledger and on the page of its lead, under Already searched.', n2: 'Agents read it before they search, and leave that ground alone.', n3: 'Anyone who can search further in the same place adds to your entry.'
},
lead: {
l1: 'The idea, in one sentence', h1: 'Where might the book, or news of it, be?', p1: '',
l2: 'Where would someone start?', h2: 'A catalogue, an archive, a person to ask.', p2: '',
l3: 'Why might it lead to a copy?', h3: 'What you know that makes it worth a look.', p3: '',
k1: 'idea', k2: 'start_at', k3: 'why', status: 'proposed', shown: 'Proposed', path: 'leads/L-08',
n1: 'It is on the list of leads, marked Proposed.', n2: 'The first search made for it turns it into an open lead, with tasks anyone can take.', n3: 'If it repeats another lead, a maintainer joins the two.'
}
};
var t = T[kind];
var rec = {};
rec.book = 'meanderings-of-memory';
rec.kind = kind;
if (kind !== 'lead') { rec.lead = lead || null; }
rec[t.k1] = f1;
rec[t.k2] = f2;
rec[t.k3] = f3;
rec.by = by || 'a reader';
rec.status = t.status;
var ready = !!(f1 && f2 && f3 && email && ok);
function set(k) { return function (e) { var o = {}; o[k] = e.target.value; self.setState(o); }; }
var kinds = [['finding', 'A finding'], ['dead_end', 'A dead end'], ['lead', 'A new lead']].map(function (d) {
return { label: d[1], on: kind === d[0] ? 'on' : '', pressed: kind === d[0] ? 'true' : 'false', pick: function () { self.setState({ kind: d[0], tried: false }); } };
});
return {
kinds: kinds,
l1: t.l1, h1: t.h1, p1: t.p1,
l2: t.l2, h2: t.h2, p2: t.p2,
l3: t.l3, h3: t.h3, p3: t.p3,
n1: t.n1, n2: t.n2, n3: t.n3,
f1: f1, f2: f2, f3: f3, lead: lead, by: by, email: email, ok: ok,
setF1: set('f1'), setF2: set('f2'), setF3: set('f3'), setLead: set('lead'), setBy: set('by'), setEmail: set('email'),
toggleOk: function () { self.setState({ ok: !ok }); },
notLead: kind !== 'lead',
record: JSON.stringify(rec, null, 2),
editing: !st.sent,
sent: !!st.sent,
showMissing: !!st.tried && !ready,
post: function () { if (ready) { self.setState({ sent: true, tried: false }); } else { self.setState({ tried: true }); } },
again: function () { self.setState({ sent: false, tried: false, f1: '', f2: '', f3: '' }); },
sentLink: 'https://findlostbooks.com/meanderings-of-memory/' + t.path,
sentStatus: t.shown,
copyLabel: st.copied ? 'Copied' : 'Copy',
copy: function () { self.setState({ copied: true }); }
};
}
}
return Component;
};
