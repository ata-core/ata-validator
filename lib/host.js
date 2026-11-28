'use strict';

// What the core takes from the platform: the native addon and what attaches
// it, the buffer APIs and the interpreted engine with its plan compiler. The
// entries hand this to the core (core._internals.host) so that lib/validator-core.js names
// none of these files itself. A browser bundle gets the stand-ins through the
// package.json `browser` field, which maps each file required here. The edge
// entry hands over lib/host.edge.js instead, which names its files exactly,
// so a Workers bundle holds the same files whether or not the bundler applies
// that field.
const callable = (m) => (typeof m === 'function' ? m : m.default);

module.exports = {
  native: () => callable(require('./native-load'))(),
  attach: (self, native) => callable(require('./native-attach.js'))(self, native),
  installBufferApis: (self, name, native, keepsVerdict) => require('./buffer-gate.js').installBufferApis(self, name, native, keepsVerdict),
  interpreter: () => require('./interpreter'),
};
