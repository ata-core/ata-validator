'use strict';

// The package for runtimes that cannot run generated code: Cloudflare Workers
// (the `workerd` export condition) and Vercel Edge (`edge-light`) refuse
// `new Function`, so the code generator in the full package could only ever
// fail there and fall back. This entry leaves it out and answers through the
// interpreted engine, as the full package does in those runtimes: the same
// names, the same verdicts and errors, a bundle about half the size. Modules
// from `ata build` and Validator.bundle() load as they do in a browser bundle
// (lib/aot.browser.js); the emitters are not here, as they are not there.
const core = require('./lib/validator-core.js');
// The platform files by their exact names, so a bundle holds the same ones
// with and without the package.json `browser` field. This is lib/host.edge.js,
// which index.edge.mjs imports and which has the notes, written out here so
// that requiring the entry reads one file less.
globalThis[Symbol.for('ata-validator.idna')] = () => require('./lib/idna-impl.js').__ataIdna();
let interp = null;
core._internals.host = {
  native: () => null,
  attach() {},
  installBufferApis(self, name) {
    if (typeof Buffer === 'undefined') throw new Error(`Native addon required for ${name}(). Use validate(), isValidObject() or validateJSON(), which do not need it.`);
    const slow = require('./lib/buffer-slow.js');
    slow.installSlowBufferApis(self);
  },
  interpreter() {
    if (interp === null) {
      interp = require('./lib/interpreter-core');
      interp._setPlanCompiler(() => require('./lib/plan-compiler').install);
    }
    return interp;
  },
};
core._registerAot(() => require('./lib/aot.browser.js'));

module.exports = require('./lib/public-api.js');
