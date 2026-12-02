'use strict';

// require() form of the 2.0 browser and worker entry (index.v2.browser.mjs): the same
// class from the same file, so a bundle that reaches the package through
// both `import` and `require` holds one Validator and one set of pieces. The
// file is an ES module: a bundler takes it either way, and Node requires it
// from 22.12 on.
exports.Validator = require('./lib/core/entry.mjs').Validator;
