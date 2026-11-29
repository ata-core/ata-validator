'use strict';

// ata-validator/v2/plugin-core outside a browser or worker bundle: a page the
// build plugin compiled, rendered on a server. index.v2.core.mjs with
// IDNA2008 registered, as index.v2.node.js does and says why.
const key = Symbol.for('ata-validator.idna');
if (typeof globalThis[key] !== 'function') globalThis[key] = () => require('./lib/idna-impl.js').__ataIdna();

exports.Validator = require('./lib/validator-small.js').Validator;
