'use strict';

// require() form of the 2.0 browser and worker entry (index.v2.browser.mjs): the same
// class from the same file, so a bundle that reaches the package through
// both `import` and `require` holds one Validator and one set of pieces. The
// file is an ES module: a bundler takes it either way, and Node requires it
// where require() of an ES module is available (docs/server-bundles.md).
exports.Validator = require('./lib/core/table/whole.mjs').Validator;
// Identity at run time, written here rather than required, so the require
// form adds a few bytes to a bundle and no second file.
exports.defineSchema = function defineSchema (schema) { return schema; };
