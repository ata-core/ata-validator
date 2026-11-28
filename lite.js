'use strict';

// ata-validator/lite, kept for code that already imports it. The browser build
// of ata-validator now starts on the interpreted engine and loads the code
// generator only on demand, so a page needs nothing else; new code imports
// ata-validator.
//
// The Validator without the code generator. Every schema
// runs on the interpreted engine, which passes the same official test suite as
// the compiled path and never calls `new Function`, so it also runs under a
// strict Content-Security-Policy. The results are the ones `ata-validator`
// gives: the same verdicts, the same errors. What it leaves out is what needs
// the code generator (parse(), the ahead-of-time bundle methods) and the tools
// no Validator calls (TypeScript generation, the renderers). Made for pages
// where the size of what ships matters more than nanoseconds per call.
const core = require('./lib/validator-core.js');
// What differs by platform, as lib/host.js has it and as index.js writes it
// out, so that requiring this file reads one file less. A browser bundle maps
// each file named here.
const callable = (m) => (typeof m === 'function' ? m : m.default);
core._internals.host = {
  native: () => callable(require('./lib/native-load'))(),
  attach: (self, native) => callable(require('./lib/native-attach.js'))(self, native),
  installBufferApis: (self, name, native, keepsVerdict) => require('./lib/buffer-gate.js').installBufferApis(self, name, native, keepsVerdict),
  interpreter: () => require('./lib/interpreter'),
};

// Loaded on first call, like the tools: a process that never calls them does
// not read the file.
function defineSchema (schema) { return require('./lib/schema-helpers.js').defineSchema(schema); }
function schemaOf (...a) { return require('./lib/schema-helpers.js').schemaOf(...a); }

module.exports = {
  Validator: core.Validator,
  validate: core.validate,
  validateAsync: core.validateAsync,
  parseAsync: core.parseAsync,
  defineSchema,
  schemaOf,
  version: core.version,
};
