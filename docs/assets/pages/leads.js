/* Leads: what changes on this page, and when. Read by /assets/app.js. */
window.pageLogic = function (DCLogic) {
class Component extends DCLogic {
renderVals() {
var self = this;
var data = (this.props && this.props.data) || null || { leads: [] };
var all = data.leads;
var cur = (this.state && this.state.filter) || 'all';
var defs = [['all', 'All'], ['open', 'Open'], ['waiting', 'Waiting on a reply'], ['proposed', 'Proposed'], ['closed', 'Closed'], ['solved', 'Solved']];
var filters = [];
defs.forEach(function (d) {
var n = d[0] === 'all' ? all.length : all.filter(function (l) { return l.group === d[0]; }).length;
if (d[0] === 'solved' && !n) { return; }
filters.push({ label: d[1] + ' (' + n + ')', on: cur === d[0] ? 'on' : '', pressed: cur === d[0] ? 'true' : 'false', pick: function () { self.setState({ filter: d[0] }); } });
});
var leads = cur === 'all' ? all : all.filter(function (l) { return l.group === cur; });
return { filters: filters, leads: leads, proposeHref: data.proposeHref || 'Contribute.dc.html' };
}
}
return Component;
};
