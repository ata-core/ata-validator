'use strict';

// ata-validator/v2/verdict-core outside a browser or worker bundle (Node, a
// bundle for a server): the Validator of index.v2.edge.js with IDNA2008
// registered, so `idn-hostname`, `idn-email` and a hostname with an `xn--`
// label are checked with no import, as the package's Node entry checks them.
// The 2.0 files name the stand-in (lib/idna.browser.js), which asks for this
// registration. Under the workerd, edge-light and browser conditions the
// export map names index.v2.edge.js itself, and nothing registers it.
//
// lib/idna-impl.js is read with the first name that needs it, not when this
// file loads. A registration already there (ata-validator/idna) is left. The
// class is written out as index.v2.edge.js writes it, so that a process reads
// one file less.
const key = Symbol.for('ata-validator.idna');
if (typeof globalThis[key] !== 'function') globalThis[key] = () => require('./lib/idna-impl.js').__ataIdna();

const full = require('./lib/validator-full.js');
const core = require('./lib/core/feature.js');
class Validator extends full.Validator {}
Validator.prototype.core = core;
exports.Validator = Validator;
