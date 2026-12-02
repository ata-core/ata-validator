'use strict';

// Browser twin of lib/buffer-gate.js, wired by the package.json `browser`
// field. The gate exists to route schemas the native walker answers wrongly;
// a browser bundle never loads the native walker, so there is nothing to
// route and the shape list can stay out of the bundle. What the buffer APIs
// answer in a page is in lib/host.browser.js; index.js, bundled for a
// browser, reaches it through here.

module.exports = {
  bufferNeedsSlowPath: () => false,
  installBufferApis: (self, name) => require('./host.browser.js').installBufferApis(self, name),
};
