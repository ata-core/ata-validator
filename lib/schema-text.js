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
// piece of it is written here in another alphabet, quotes and backslashes
// included, and no generator writes a character of that alphabet and no
// rewrite looks for one, so a rewrite sees code and nothing else. The text has
// the same length either way, so every size the generators measure is the
// size of the program. `plain` turns the alphabet back, once, where a text
// becomes a function (`compileHeld` in lib/compile-fn.js) or leaves as a
// module.
//
// The alphabet:
//
//   an ASCII character       U+0080 + ((code + 32) mod 128), so a text of
//                            ASCII stays a string of one-byte characters: a
//                            private-use character for each made every
//                            generated text a two-byte string: a module of
//                            a 50-property schema was written in 6.55 ms
//                            with it and in 6.07 ms with this one.
//                            The 32 keeps every character off U+00A0, the one
//                            place in that block `\s` matches; code 0, which
//                            would land there, is U+E000.
//   U+0080 to U+00FF         U+E000 + code: its place is taken.
//   anything else            itself.
//
// A name the generators make from a name of the schema (`_def0_address`) has
// its tail in the same alphabet, and a reader of names takes the letters,
// digits, `_` and `$` of the alphabet for a part of a name (`NAME_TAIL`). A
// literal that follows a word in code begins with a quote, a bracket or a
// sign (`return"a"`), since a letter or a digit there would not be
// JavaScript, so the name ends where it ends.
//
// Turning back is not idempotent: a text that was never in the alphabet, or
// one turned back already, would have its characters U+0080 to U+00FF read as
// ASCII. So only a text the generators wrote is turned back, and once:
// `compileFunction` takes a text as it is, and tests/test_schema_text.js
// holds both.
//
// Nothing here reads JavaScript: what is the schema's text is known where it
// is written, not found afterwards.

const HIGH = 0xE000
// The private-use characters the alphabets take, U+E000 to U+E0FF. One of
// them in the schema's own text is written as its escape where the text is a
// JSON literal or stands between the quotes of one (`heldValue`, `heldText`);
// anywhere else the compile is declined and the interpreted engine answers.
const RESERVED = /[\uE000-\uE0FF]/
const RESERVED_ALL = /[\uE000-\uE0FF]/g
// Every character of the alphabets.
const HELD = /[\x80-\xFF\uE000-\uE0FF]/
const HELD_RUN = /[\x80-\xFF\uE000-\uE0FF]+/g
const DECLINE = Symbol('ata.decline')

// An ASCII character of the schema's text: U+0080 + ((code + 32) mod 128),
// and U+E000 for code 0, which would have been U+00A0.
const TEXT = new Array(128)
for (let c = 1; c < 128; c++) TEXT[c] = 0x80 + ((c + 0x20) & 0x7F)
TEXT[0] = 0xE000

function shifted (text) {
  const n = text.length
  if (n === 0) return text
  const codes = new Array(n)
  for (let i = 0; i < n; i++) {
    const c = text.charCodeAt(i)
    if (c < 128) codes[i] = TEXT[c]
    else if (c < 256) codes[i] = c + HIGH
    else if (c >= 0xE000 && c < 0xE100) throw DECLINE
    else codes[i] = c
  }
  if (n <= 4096) return String.fromCharCode.apply(null, codes)
  let out = ''
  for (let i = 0; i < n; i += 4096) out += String.fromCharCode.apply(null, codes.slice(i, i + 4096))
  return out
}

// `text` in the alphabet.
const held = (text) => shifted(text)
// The tail of a generated name, in the alphabet of names.
const heldName = held
// The letters, digits, `_` and `$` of the alphabet, for a character class.
const NAME_TAIL = '\\x81-\\x9A\\xC4\\xD0-\\xD9\\xE1-\\xFA\\xFF'

const escapeHeld = (c) => '\\u' + c.charCodeAt(0).toString(16)

// A value of the schema as a JSON literal, in the alphabet. `undefined` where
// JSON.stringify gives it.
function heldValue (value) {
  const json = JSON.stringify(value)
  if (json === undefined) return json
  return held(RESERVED.test(json) ? json.replace(RESERVED_ALL, escapeHeld) : json)
}

// A JSON text, or what stands between the quotes of a string literal, in the
// alphabet.
function heldText (json) {
  return held(RESERVED.test(json) ? json.replace(RESERVED_ALL, escapeHeld) : json)
}

// One character back: U+0080 to U+00FF is an ASCII character, U+E000 the
// character of code 0, U+E080 to U+E0FF the character U+0080 to U+00FF it
// stands for.
const one = (c) => c < 0x100 ? (c - 0xA0) & 0x7F : c & 0xFF
const back = (run) => {
  const n = run.length
  if (n === 1) return String.fromCharCode(one(run.charCodeAt(0)))
  const codes = new Array(n)
  for (let i = 0; i < n; i++) codes[i] = one(run.charCodeAt(i))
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

// The bytes a minifier writes for the text once it is turned back, counted as
// lib/pattern-table.js counts them (a character outside ASCII as an escape),
// without turning it back: a module is a third of a megabyte, and it was
// turned back twice to be measured.
function minifiedLength (text) {
  let n = text.length
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    if (c > 255) { if (c >= 0xE080 && c <= 0xE0FF) n += 3; else if (c !== 0xE000) n += 5 }
  }
  return n
}

// Whether a text has a piece in the alphabet.
const holds = (text) => text.search(HELD) !== -1

// Where a text becomes a function.
const compileFn = require('./compile-fn')
compileFn.turnsBack(plain)

module.exports = { held, heldName, heldValue, heldText, plain, holds, minifiedLength, NAME_TAIL, DECLINE }
