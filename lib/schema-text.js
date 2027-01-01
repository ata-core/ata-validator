'use strict'

// Generated code holds text of the schema: a property name in `d["name"]`, the
// members of an enum, a constant, a pattern's source, an instance path, the
// source of a format function the caller registered. The generators also
// rewrite what they generated (a `return false` that becomes a `break`, a
// parameter that becomes a local, a marker that becomes a number), and a
// rewrite that finds its piece inside that text changes the schema: a
// property called `_av` under an anyOf was renamed with the branch's
// parameter, and the document was accepted.
//
// So the schema's text is never in the code while it is being written. Every
// piece of it is written here in another alphabet: each ASCII character as
// the private-use character U+E000 + its code, quotes and backslashes
// included, every other character as it is. No generator writes a private-use
// character and no rewrite looks for one, so a rewrite sees code and nothing
// else. The text has the same length either way, so every size the generators
// measure is the size of the program. `plain` turns the alphabet back, once,
// where a text becomes a function (lib/compile-fn.js) or leaves as a module.
//
// A name the generators make from a name of the schema (`_def0_address`) has
// its tail in a second alphabet, U+E080 + code, so a reader of names can tell
// the end of a name from a literal that follows it (`return"a"`).
//
// Nothing here reads JavaScript: what is the schema's text is known where it
// is written, not found afterwards.

const BASE = 0xE000
const NAME = 0xE080
// The characters of the two alphabets, U+E000 to U+E0FF. One of them in the
// schema's own text is written as its escape where the text is a JSON literal
// or stands between the quotes of one (`heldValue`, `heldText`); anywhere else
// the compile is declined and the interpreted engine answers.
const HELD = /[\uE000-\uE0FF]/
const HELD_ALL = /[\uE000-\uE0FF]/g
const HELD_RUN = /[\uE000-\uE0FF]+/g
const DECLINE = Symbol('ata.decline')

function shifted (text, base) {
  const n = text.length
  if (n === 0) return text
  const codes = new Array(n)
  for (let i = 0; i < n; i++) {
    const c = text.charCodeAt(i)
    if (c < 128) codes[i] = c + base
    else if (c >= BASE && c < BASE + 256) throw DECLINE
    else codes[i] = c
  }
  if (n <= 4096) return String.fromCharCode.apply(null, codes)
  let out = ''
  for (let i = 0; i < n; i += 4096) out += String.fromCharCode.apply(null, codes.slice(i, i + 4096))
  return out
}

// `text` in the alphabet.
const held = (text) => shifted(text, BASE)
// The tail of a generated name, in the alphabet of names.
const heldName = (text) => shifted(text, NAME)

const escapeHeld = (c) => '\\u' + c.charCodeAt(0).toString(16)

// A value of the schema as a JSON literal, in the alphabet. `undefined` where
// JSON.stringify gives it.
function heldValue (value) {
  const json = JSON.stringify(value)
  if (json === undefined) return json
  return held(HELD.test(json) ? json.replace(HELD_ALL, escapeHeld) : json)
}

// A JSON text, or what stands between the quotes of a string literal, in the
// alphabet.
function heldText (json) {
  return held(HELD.test(json) ? json.replace(HELD_ALL, escapeHeld) : json)
}

const back = (run) => {
  const n = run.length
  if (n === 1) return String.fromCharCode(run.charCodeAt(0) & 0x7F)
  const codes = new Array(n)
  for (let i = 0; i < n; i++) codes[i] = run.charCodeAt(i) & 0x7F
  if (n <= 4096) return String.fromCharCode.apply(null, codes)
  let out = ''
  for (let i = 0; i < n; i += 4096) out += String.fromCharCode.apply(null, codes.slice(i, i + 4096))
  return out
}

// The text as it is run or written out.
function plain (text) {
  if (typeof text !== 'string' || text.search(HELD) === -1) return text
  return text.replace(HELD_RUN, back)
}

// Whether a text has a piece in the alphabet.
const holds = (text) => text.search(HELD) !== -1

// Where a text becomes a function.
const compileFn = require('./compile-fn')
compileFn.turnsBack(plain)

module.exports = { held, heldName, heldValue, heldText, plain, holds, DECLINE }
