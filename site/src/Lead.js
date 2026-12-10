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
