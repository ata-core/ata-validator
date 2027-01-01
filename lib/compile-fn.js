'use strict'

// The one place the package turns generated source into a function. Every
// generator (the verdict, error and one-pass generators, the JSON text
// scanner, the standalone-module probes) calls this instead of `new Function`
// itself, so a reader auditing what the package evaluates has one file to
// read, and a supply-chain scanner reports one site rather than seven files.
// `Function` is looked up at the call, not captured here, so an environment
// that blocks dynamic code (a Content Security Policy, a test that replaces
// the global) blocks this too, and the caller falls back to the interpreted
// engine as before.
// The generators write the schema's own text in an alphabet of its own
// (lib/schema-text.js) and the texts come here with it; it is turned back
// here, after the last rewrite. That module registers the function when it
// loads, which is before any text can hold the alphabet, so a build without
// the generators (ata-validator/lite, the edge bundles) does not carry it.
let turnBack = null
function compileFunction (...args) {
  if (turnBack !== null) for (let i = 0; i < args.length; i++) args[i] = turnBack(args[i])
  return new Function(...args)
}
function turnsBack (fn) { turnBack = fn }

module.exports = { compileFunction, turnsBack }
