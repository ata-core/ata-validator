'use strict'

// The `patternFallback` option of the 2.0 Validator (the patternFallback
// feature, lib/features/patternFallback.js) and of ata-validator/ir: what
// happens to a pattern ata cannot show to run in linear time, which otherwise
// runs on the platform RegExp and can backtrack. The 1.x Validator's option
// is lib/pattern-fallback.js, which hooks the interpreter's compilePattern;
// this file loads no engine, so a 2.0 bundle with the feature carries none.
// The scan and the hook are lib/pattern-fallback-walk.js.
//
// Which patterns count is decided by the caller's own pattern compile, handed
// in as `compile`: the engine's compilePattern (lib/engine-shared.js, or
// lib/engine-shared-core.js on the plugin's core) for a Validator, matcherFor
// (lib/ir/pattern-deps.mjs) for the IR. A pattern counts when that compile
// gives it the platform RegExp and lib/regex-linear.js, the proof the code
// generator uses, does not show the RegExp to run it in linear time. So
// `^\p{L}+$` runs on the RegExp as before, and `^(\p{L}+)+$` counts. The
// answer cannot drift from the engine, because it is the engine's own choice
// and the generator's own proof.
//
// A schema is scanned when its validator is built. Every object in every
// document is read, not only the places a keyword is known to hold a
// subschema: a `$ref` can point anywhere in a document, `#/default` included,
// and a scan that skipped a place a reference reaches would let that pattern
// through to the RegExp. A `pattern` string inside a `default`, `const` or
// `enum` value therefore counts too. The engines read a keyword by name, so
// one that is not enumerable, or sits on a schema object's prototype, is read
// here as well.

// The proof is read on the first pattern asked about, not with this module.
let linear = null
const make = require('./pattern-fallback-walk').maker((src) => (linear || (linear = require('./regex-linear').nativeIsLinear))(src))

// For what writes a module, whose patterns stay as they were compiled: a
// function cannot reach them, and 'reject' refuses the schema given and the
// documents in `schemas`. Unset or 'platform', nothing is read.
function forModule (mode, compile, schema, schemas) {
  if (mode === undefined || mode === 'platform') return
  if (typeof mode === 'function') throw new TypeError("patternFallback: a function cannot be carried into a compiled module, which imports nothing; 'reject' refuses such patterns at build time")
  const hook = make(mode, compile)
  hook.scan(schema)
  hook.scanAll(schemas)
}

module.exports = { make, forModule }
