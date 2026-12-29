'use strict';

// ata-validator/v2/plugin-core outside a browser or worker bundle: a page the
// build plugin compiled, rendered on a server. the table core
// (index.v2.core.mjs) with IDNA2008 registered, as index.v2.node.js does and
// says why. The file it requires is an ES module: Node requires it where
// require() of an ES module is available.
const key = Symbol.for('ata-validator.idna');
if (typeof globalThis[key] !== 'function') globalThis[key] = () => require('./lib/idna-impl.js').__ataIdna();

exports.Validator = require('./lib/core/table/entry.mjs').Validator;
