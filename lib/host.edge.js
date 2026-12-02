'use strict';

// The platform for the edge entry (index.edge.js), in place of lib/host.js.
// Cloudflare Workers and Vercel Edge have no native addon, so nothing here
// looks for one. Every file is named exactly and none of them is in the
// package.json `browser` map: wrangler bundles for the browser platform and
// applies that map, a build with esbuild's neutral platform does not, and the
// two now hold the same files and give the same answers.
//
// The interpreted engine gets its plan compiler by a plain require, as in
// Node. The browser form waits for an idle moment and a dynamic import, and a
// Worker may be given neither.
//
// The buffer APIs answer through validate() where the runtime has Buffer
// (nodejs_compat), as they do in Node without the addon.
//
// IDNA2008 for `hostname` and `idn-hostname`, which a Worker checks as a
// server does. lib/formats.js reaches it through lib/idna.js, and the
// `browser` field maps that file to a stand-in that asks for this
// registration (lib/idna.browser.js), so a bundle built with the field checks
// the same names as one built without it.
//
// Nothing is read when this file loads: lib/idna-impl.js with the first name
// that needs it, lib/buffer-slow.js with the first buffer call. Reading both
// at load made requiring the entry 1.5 ms slower in Node.
globalThis[Symbol.for('ata-validator.idna')] = () => require('./idna-impl.js').__ataIdna();

let interp = null;

module.exports = {
  native: () => null,
  attach() {},
  installBufferApis(self, name) {
    if (typeof Buffer === 'undefined') throw new Error(`Native addon required for ${name}(). Use validate(), isValidObject() or validateJSON(), which do not need it.`);
    const slow = require('./buffer-slow.js');
    slow.installSlowBufferApis(self);
  },
  interpreter() {
    if (interp === null) {
      interp = require('./interpreter-core');
      interp._setPlanCompiler(() => require('./plan-compiler').install);
    }
    return interp;
  },
};
