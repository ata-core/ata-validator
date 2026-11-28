'use strict';

// Browser build of lib/host.js, wired by the package.json `browser` field. A
// page has no native addon, so nothing looks for one, and the interpreted
// engine takes its plan compiler when the page is idle
// (lib/interpreter.browser.js).
module.exports = {
  native: () => null,
  attach() {},
  // A browser build has no addon, and without Buffer nothing to decode
  // with. A polyfilled Buffer gets the second message: fail loudly rather
  // than return with the methods still uninstalled.
  installBufferApis(self, name) {
    if (typeof Buffer === 'undefined') throw new Error(`Native addon required for ${name}(). Use validate(), isValidObject() or validateJSON(), which do not need it.`);
    throw new Error('The buffer APIs are not available in the browser build. Use validate(), isValidObject() or validateJSON().');
  },
  interpreter: () => require('./interpreter.browser.js'),
};
