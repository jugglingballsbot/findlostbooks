/* Lead L-01: Edward Peacock’s papers · Meanderings of Memory · Find Lost Books: what changes on this page, and when. Read by /assets/app.js. */
window.pageLogic = function (DCLogic) {
class Component extends DCLogic {
renderVals() {
var self = this;
var copied = !!(this.state && this.state.copied);
return {
copyLabel: copied ? 'Copied' : 'Copy link',
copy: function () { self.setState({ copied: true }); }
};
}
}
return Component;
};
