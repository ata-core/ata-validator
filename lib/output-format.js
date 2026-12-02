'use strict';

// toOutput, the spec output format (lib/output-format-impl.js). lib/tools.mjs
// imports this file statically, so index.bundle.mjs and index.browser.mjs
// read it when Node imports them, and the annotation walk made the module
// 21 KB: 0.5 to 0.7 ms of every import of those entries. The work loads on
// the first call instead. A bundler still follows the require and keeps the
// whole module when the application calls toOutput, and drops both files
// when it does not.
let impl = null;
module.exports = { toOutput: (validator, data, opts) => (impl || (impl = require('./output-format-impl.js'))).toOutput(validator, data, opts) };
