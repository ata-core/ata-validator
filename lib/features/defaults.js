'use strict';
// Filling in `default` values before the check (lib/defaults-core.js), for the 2.0 Validator: Validator.use(defaults). A
// schema whose text names `default`, or that reaches a registered document
// through a reference the pass follows, is refused without it under
// `useDefaults: true`; without the option a `default` is an annotation. A
// patternProperties name that needs the linear pattern engine finds the one
// the Validator registered (the patterns feature), and is refused without it.
const core = require('../defaults-core');

const hooks = require('../group-hooks');
function safeKeyMatcher(src, safe, no) {
  if (!hooks.plain(src)) {
    if (!safe) no ? no(src) : hooks.refuse('patterns');
    try { return safe.compileSafe(src); } catch {}
  }
  return core.keyPattern(src);
}

function buildDefaultsApplier(schema, target, safe, no, match) {
  return core.buildDefaultsApplier(schema, target, match || ((src) => safeKeyMatcher(src, safe, no)));
}

// On the web entry (lib/core/table/entry.mjs): the filling pass over the schema as
// the 2.0 Validator's passes read it, made before the engine is built and run
// on each document before the engine sees it. The rewrite of an older
// spelling is the draft7 feature, asked for only by a schema that needs it.
// `targetsOf` (lib/kernels/local-refs.mjs) comes from the piece.
function web (api, targetsOf) {
  // The pass asks the engine's own pattern test for a patternProperties key.
  // A key pattern only the linear engine runs, with no patterns piece, is
  // refused in the table core's form there (P.K is the table registry's).
  // With the patternFallback option the validator's own matcher (`b.rx`)
  // answers for every key.
  const missing = (src) => { throw new Error('ata2: pattern ' + src + api.how('patterns')); };
  api.BEFORE.push((v, b) => {
    // Filled only where the caller asks: a `default` alone is an annotation
    // on this entry.
    if (v._options.useDefaults !== true) return;
    // Nothing to fill and no copy to make: the schema names no default and
    // no document stands behind it. The rewrite adds no `default`, so the
    // schema as written answers this for its copy, and a schema in an older
    // spelling with no default asks for no rewrite here.
    if (!b.schemas && !((JSON.stringify(b.schema) || '').includes('"default"')) && !api.P.meta) return;
    const p = require('../core/pre').of(b, api);
    if (p.pre !== p.schemaObj || p.text.includes('"default"')) {
      hooks.plain = api.onPlatform;
      b.pass[2] = buildDefaultsApplier(p.pre, targetsOf(p.pre), api.F.patterns, api.P.K && missing, b.rx);
    }
  });
}

module.exports = { defaults: Object.freeze({ name: 'defaults', web, buildDefaultsApplier, safeKeyMatcher, isObj: core.isObj, entriesOf: core.entriesOf, setOwn: core.setOwn, reachGraph: core.reachGraph, reachesDefault: core.reachesDefault, MAX_DEPTH: core.MAX_DEPTH }) };
