'use strict';
// ata-validator/load on Node: the Validator there carries every piece, so
// there is nothing to fetch. The browser and worker form is lib/core/load.mjs.
const { Validator } = require('./index.js');
exports.load = async (schema, options) => new Validator(schema, options);
