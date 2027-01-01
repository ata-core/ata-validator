'use strict';
// coerceTypes for the 2.0 Validator: Validator.use(coerceTypes).
// Keys are matched against patternProperties as lib/features/removeAdditional.js
// matches them, with the engine the Validator hands over.
const { buildCoercer } = require('../mutators');
const build = (schema, arrayMode, safe, engine) => buildCoercer(schema, arrayMode, engine.targetsOf(schema), (src) => engine.compilePattern(src, safe));

// On the web entry (lib/core/table/entry.mjs): the pass over each document before
// the engine sees it, after removeAdditional and before default filling.
// `targetsOf` (lib/kernels/local-refs.mjs) comes from the piece.
function web (api, targetsOf) {
  api.BEFORE.push((v, b) => {
    const c = v._options.coerceTypes;
    if (!c) return;
    const pre = require('../core/pre');
    const schema = pre.of(b, api).pre;
    b.pass[1] = buildCoercer(schema, c === 'array', targetsOf(schema), b.rx || require('../core/key-matcher')(api));
  });
}

module.exports = { coerceTypes: Object.freeze({ name: 'coerceTypes', build, web }) };
