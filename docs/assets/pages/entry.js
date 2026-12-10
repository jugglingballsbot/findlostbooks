/* Ledger entry F-01: lot 673 · Meanderings of Memory · Find Lost Books: what changes on this page, and when. Read by /assets/app.js. */
window.pageLogic = function (DCLogic) {
class Component extends DCLogic {
renderVals() {
var self = this;
var st = this.state || {};
var vote = st.vote || '';
return {
copyLabel: st.copied ? 'Copied' : 'Copy link',
copy: function () { self.setState({ copied: true }); },
ask: vote === '',
saidYes: vote === 'yes',
saidNo: vote === 'no',
isChecked: vote !== 'yes',
isConfirmed: vote === 'yes',
voteYes: function () { self.setState({ vote: 'yes' }); },
voteNo: function () { self.setState({ vote: 'no' }); },
undo: function () { self.setState({ vote: '' }); }
};
}
}
return Component;
};
