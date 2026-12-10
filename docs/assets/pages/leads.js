/* Leads · Meanderings of Memory · Find Lost Books: what changes on this page, and when. Read by /assets/app.js. */
window.pageLogic = function (DCLogic) {
class Component extends DCLogic {
renderVals() {
var all = [
{ id: 'L-01', group: 'waiting', hasPage: true, noPage: false, wait: true, title: 'Edward Peacock’s papers and library', why: 'Peacock sent the OED its quotations, so he owned or borrowed a copy. His papers, his library or his estate sale may say where it went.', meta: 'Three places searched · one letter answered · two tasks open', chip: 'red', status: 'Waiting on a reply', last: 'Museum replied this week' },
{ id: 'L-02', group: 'closed', hasPage: false, noPage: true, wait: false, title: 'The 1854 Sotheby sale', why: 'The auction catalogue of a London sale in February 1854: “the valuable library of a distinguished ambassador and literary character”.', meta: 'One finding: lot 673, sold for sixpence to “Holmes” · led to L-03', chip: 'shade', status: 'Closed', last: 'Transcribed today' },
{ id: 'L-03', group: 'open', hasPage: false, noPage: true, wait: false, title: 'Who was “Holmes”?', why: 'The buyer of lot 673. One candidate is John Holmes of the British Museum, whose own library was sold in June 1854. If the book was his, it may have been sold again that summer.', meta: 'Holmes sale catalogue read: the book is not named in lots 1–348 · eight lots unreadable in the photographs', chip: '', status: 'Open', last: 'Opened today' },
{ id: 'L-04', group: 'open', hasPage: false, noPage: true, wait: false, title: 'The OED quotations', why: 'More than fifty quotations survive in the dictionary. Together they are the only text of the book we have: its words, its subjects, perhaps its page numbers.', meta: 'One task open', chip: '', status: 'Open', last: 'Not started' },
{ id: 'L-05', group: 'open', hasPage: false, noPage: true, wait: false, title: 'John Rylands Library, Manchester', why: 'The library holds Peacock material, as the North Lincolnshire curator pointed out. We have not written to it yet.', meta: 'Part of L-01 · one letter to draft', chip: '', status: 'Open', last: 'Opened this week' },
{ id: 'L-06', group: 'proposed', hasPage: false, noPage: true, wait: false, title: 'Who was Nightlark?', why: 'A pseudonym. Dictionaries of anonymous and pseudonymous literature, and reviews printed in 1852, may name the author.', meta: 'Nothing searched yet', chip: 'dim', status: 'Proposed', last: 'Needs a first search' },
{ id: 'L-07', group: 'proposed', hasPage: false, noPage: true, wait: false, title: 'Trade and copyright records, 1852', why: 'A book published in London should leave traces: publishers’ lists, trade journals, copyright deposit. Does any record of 1852 list it?', meta: 'Nothing searched yet', chip: 'dim', status: 'Proposed', last: 'Needs a first search' }
];
var cur = (this.state && this.state.filter) || 'all';
var self = this;
var defs = [['all', 'All'], ['open', 'Open'], ['waiting', 'Waiting on a reply'], ['proposed', 'Proposed'], ['closed', 'Closed']];
var filters = defs.map(function (d) {
var n = d[0] === 'all' ? all.length : all.filter(function (l) { return l.group === d[0]; }).length;
return { label: d[1] + ' (' + n + ')', on: cur === d[0] ? 'on' : '', pressed: cur === d[0] ? 'true' : 'false', pick: function () { self.setState({ filter: d[0] }); } };
});
var leads = cur === 'all' ? all : all.filter(function (l) { return l.group === cur; });
return { filters: filters, leads: leads };
}
}
return Component;
};
