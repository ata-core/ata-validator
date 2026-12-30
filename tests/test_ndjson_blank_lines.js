'use strict'

// isValidNDJSON answers each line that has bytes, and its result is as long
// as those lines. A line of no bytes (a blank line, the end after a last
// newline, a newline first) has no answer and takes no place, as in
// isValidParallel, countValid and the JS path (lib/buffer-slow.js).
//
// The addon sized the array by the newlines it counted, so `1\n\n` gave
// [true, <nothing>] where the others gave [true]: one element too many for
// every blank line, read by a caller as lines that were not answered.
// A line of spaces or of a carriage return has bytes and is answered: it is
// not a document.

const assert = require('assert')
const { Validator } = require('..')
const { installSlowBufferApis } = require('../lib/buffer-slow')
const { nativeLoaded } = require('./_buffer_refusal')

const loaded = nativeLoaded(Validator)
if (loaded !== true) { console.log(`skipped: ${loaded}`); process.exit(0) }

const SCHEMAS = [{}, true, { type: 'integer' }, { type: 'integer', maximum: 18446744073709551615 }, { enum: [1, 18446744073709551616, 'a', null] }, { type: 'object', properties: { a: { type: 'integer' } } }, { anyOf: [{ type: 'integer' }, { type: 'object' }] }]
const DOCS = ['1', '{"a":1}', '"x"', '{"a":"a string that brings the line past thirty-two bytes"}', '@']
const SHAPES = [(a, b) => `${a}\n\n`, (a, b) => `${a}\n\n${b}\n`, (a, b) => `\n${a}\n`, (a, b) => `\n\n\n${a}\n\n\n${b}\n\n\n`, (a, b) => `${a}\n${b}`, (a, b) => `${a}\n${b}\n`, (a, b) => `${a}\n \n${b}\n`, (a, b) => `${a}\n\r\n${b}\n`, (a, b) => `${a}\r\n${b}\r\n`, () => '\n', () => '\n\n', () => '']

let held = 0
for (const schema of SCHEMAS) {
  const v = new Validator(schema)
  const js = {}
  installSlowBufferApis(js, (text) => v.isValidJSON(text))
  for (const a of DOCS) for (const b of DOCS) for (const shape of SHAPES) {
    const text = shape(a, b), bytes = Buffer.from(text)
    const want = text.split('\n').filter((l) => l.length > 0).map((l) => v.isValidJSON(l))
    const where = `${JSON.stringify(schema)} ${JSON.stringify(text)}`
    const got = v.isValidNDJSON(bytes)
    assert.strictEqual(got.length, want.length, `isValidNDJSON, length: ${where}`)
    for (let i = 0; i < got.length; i++) assert.ok(i in got, `isValidNDJSON, a place with no answer: ${where}`)
    assert.deepStrictEqual(Array.from(got), want, `isValidNDJSON: ${where}`)
    assert.deepStrictEqual(Array.from(v.isValidParallel(bytes)), want, `isValidParallel: ${where}`)
    assert.strictEqual(v.countValid(bytes), want.filter(Boolean).length, `countValid: ${where}`)
    assert.deepStrictEqual(js.isValidNDJSON(bytes), want, `the JS path: ${where}`)
    held++
  }
}
console.log(`ok: ${held} inputs with blank lines give one answer per line that has bytes, on isValidNDJSON, isValidParallel, countValid and the JS path, ${SCHEMAS.length} schemas`)
