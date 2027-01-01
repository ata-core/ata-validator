'use strict';

// Defaults uses these hooks without the registry of built-in formats.
// `plain`: the test that sends a pattern to the platform RegExp, set by the
// Validator that holds the engine (lib/engine-shared-core.js on the plugin's
// core, lib/core/web-linear.mjs on the web entry), for the defaults pass.
const refuse = (name) => { throw new Error('ata2: ' + name + ', Validator.use(' + name + ')'); };
module.exports = { plain: null, refuse };
