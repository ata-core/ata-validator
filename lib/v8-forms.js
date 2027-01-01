'use strict'

// The forms of generated code that are faster on V8 and slower on
// JavaScriptCore. The generators write one text for both; what is known to run
// on V8 goes through here: the functions a Node or Deno process makes
// (index.js, which holds the same expression) and a module written with
// `target: 'node'` (lib/aot-impl.js, here). Neither is in the browser and
// worker bundles.

// A closed object's walk (exactKeys in lib/js-compiler.js) compares a key with
// the declared names and then asks whether the object owns it, for names put on
// Object.prototype, which a for-in meets too. V8 answers that question from the
// walk, without a call, when it comes first, and the comparisons then cost
// less: 14.4 against 12.6 ns for ten names in two objects (Node 24).
// JavaScriptCore calls it for each key, 12.7 against 14.5 ns (Bun 1.4).
// A name is the schema's text, written in the alphabet of lib/schema-text.js
// while the module's text is put together: no ASCII character.
const CLOSED_WALK = /for\(var _k in ([^()]+)\)if\(((?:_k!==[^\x00-\x7f]+&&)+)_hop\.call\(\1,_k\)\)(return false|break _no)/g
// A module is loaded once, and V8 knows what its `_hop` is.
const moduleText = (text) => text.replace(CLOSED_WALK, (m, v, names, out) => `for(var _k in ${v})if(_hop.call(${v},_k)&&${names.slice(0, -2)})${out}`)

module.exports = { moduleText }
