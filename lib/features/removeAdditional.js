'use strict';
// removeAdditional for the 2.0 Validator: Validator.use(removeAdditional).
// Keys are matched against patternProperties with the engine the Validator
// hands over, as its own patterns compile: lib/engine-shared.js on the full
// entries, and lib/engine-shared-core.js with the patterns feature's engine
// (`safe`, null without it, and then a name that needs it is refused) on the
// plugin's core. The feature carries no pattern engine of its own.
const { buildRemover, heldBy } = require('../remove-additional');
// `self`: the Validator, whose class gives 'failing' its verdicts.
const holds = (self, schema, docs) => self._options.removeAdditional === 'failing' ? heldBy(schema, docs, self.constructor, self._options) : null;
const build = (schema, safe, engine, self, docs) =>
  buildRemover(schema, engine.targetsOf(schema), (src) => engine.compilePattern(src, safe), self._options.removeAdditional, holds(self, schema, docs));

// On the web entry (lib/core/table/entry.mjs): the first pass over each document.
// A patternProperties key is matched as the engine there matches it: on the
// platform RegExp where the engine's own test sends it, on the patterns
// feature's engine otherwise, refused with none registered. With the
// patternFallback option the validator's own matcher (`b.rx`) answers.
// `targetsOf` (lib/kernels/local-refs.mjs) comes from the piece.
function web (api, targetsOf) {
  api.BEFORE.push((v, b) => {
    const mode = v._options.removeAdditional;
    if (!mode) return;
    const pre = require('../core/pre');
    const { pre: schema, map } = pre.of(b, api);
    // Before coercion and defaults, but for 'failing', which goes last.
    b.pass[mode === 'failing' ? 3 : 0] = buildRemover(schema, targetsOf(schema), b.rx || require('../core/key-matcher')(api), mode, holds(v, schema, map));
  });
}

module.exports = { removeAdditional: Object.freeze({ name: 'removeAdditional', build, web }) };
