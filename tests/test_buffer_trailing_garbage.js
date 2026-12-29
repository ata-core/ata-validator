'use strict'

// A number of twenty or more digits followed by a letter is not JSON.
// simdjson 4 read `123456789123456789123x` as a big integer and stopped
// there, so isValid(Buffer.from('123456789123456789123x')) was true under {}
// and {type: 'integer'} while validateJSON refused the text. simdjson 5.0.0
// refuses the token. Held on every entry point that reads bytes, alone, in an
// array and as an object's value.

const assert = require('assert')
const { Validator } = require('..')
const { notRefused, nativeLoaded } = require('./_buffer_refusal')

const loaded = nativeLoaded(Validator)
if (loaded !== true) { console.log(`skipped: ${loaded}`); process.exit(0) }

// At every length: alone, and behind a string of 40 characters, which puts
// the document past the 32 bytes from which the verdict-only reader answers.
// That reader accepted such text whichever simdjson read it, until its
// acceptances were held to a full parse (tests/test_buffer_not_json.js).
const NUMBERS = ['123456789123456789123', '18446744073709551616', '99999999999999999999', '100000000000000000000', '-123456789123456789123']
const TAILS = ['x', 'e', 'n', 'true', '_']
const BAD = []
for (const n of NUMBERS) for (const t of TAILS) {
  for (const text of [n + t, `[${n}${t}]`, `[1,${n}${t}]`, `{"a":${n}${t}}`, `["${'x'.repeat(40)}",${n}${t}]`, `{"pad":"${'x'.repeat(40)}","a":${n}${t}}`, `{"a":${n}${t},"pad":"${'x'.repeat(40)}"}`]) BAD.push(text)
}

const ROWS = [
  [{}, '1'],
  [true, '1'],
  [{ type: 'integer' }, '1'],
  [{ type: 'number' }, '1.5'],
  [{ type: 'array' }, '[1]'],
  [{ type: 'array', items: { type: 'integer' } }, '[1]'],
  [{ type: 'object', properties: { a: { type: 'integer' } } }, '{"a":1}'],
  [{ type: 'object', properties: { a: { type: 'number' }, b: {} }, required: ['a'] }, '{"a":1}'],
  [{ type: 'integer', maximum: 18446744073709551615 }, '1'],
  [{ anyOf: [{ type: 'integer' }, { type: 'array' }, { type: 'object' }] }, '1'],
]

let held = 0
for (const [schema, good] of ROWS) {
  const v = new Validator(schema)
  assert.strictEqual(v.isValid(Buffer.from(good)), true, `${JSON.stringify(schema)} accepts ${good}`)
  for (const bad of BAD) {
    assert.throws(() => JSON.parse(bad), SyntaxError, `the text is not JSON: ${bad.slice(0, 40)}`)
    assert.deepStrictEqual(notRefused(v, Buffer.from(good), Buffer.from(bad)), [], `${JSON.stringify(schema)}: ${bad.slice(0, 60)}`)
    held++
  }
}
console.log(`ok: ${held} texts with a letter after a long number refused on every byte and text entry point, ${ROWS.length} schemas`)
