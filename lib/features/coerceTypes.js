'use strict';
// coerceTypes for the 2.0 Validator: Validator.use(coerceTypes).
const { buildCoercer } = require('../mutators');

// On the web entry (lib/core/table/entry.mjs): the pass over each document before
// the engine sees it, after removeAdditional and before default filling.
function web (api) {
  api.BEFORE.push((v, b) => {
    const c = v._options.coerceTypes;
    if (c) b.pass[1] = buildCoercer(require('../core/pre').of(b, api).pre, c === 'array');
  });
}

module.exports = { coerceTypes: Object.freeze({ name: 'coerceTypes', build: buildCoercer, web }) };
