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
// (lib/schema-text.js) and rewrite their code with it still there. Such a
// text becomes a function through `compileHeld`, which turns the alphabet
// back first, after the last rewrite. `compileFunction` takes a text as it
// is: turning back a text that was never in the alphabet would change it.
// lib/schema-text.js registers the function that turns back when it loads,
// and every generator loads it, so a build without the generators
// (ata-validator/lite, the edge bundles) does not carry it.
function compileFunction (...args) {
  return new Function(...args)
}
let turnBack = null
function compileHeld (...args) {
  for (let i = 0; i < args.length; i++) args[i] = turnBack(args[i])
  return new Function(...args)
}
function turnsBack (fn) { turnBack = fn }

module.exports = { compileFunction, compileHeld, turnsBack }
