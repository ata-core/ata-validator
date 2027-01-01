'use strict'

// `(?i:k)`, `(?m:^a)` and the other inline modifiers: RE2 folds case, ends a
// line and matches `.` by rules of its own, and the byte calls answered
// differently from validate() on a document long enough for the native walk.
// An engine without the syntax refuses the pattern itself; then there is
// nothing to compare.

const assert = require('assert')
const { Validator } = require('../index.js')

const zpad = 'some padding text, long enough for the native walk'
const strings = ['k', 'K', '\u212a', 's', '\u017f', 'a', 'A', '\u2028a\n', 'x\u2028a', 'x\ra', 'x\na', '\u00e9', '\u00c9', 'ab', '\u{1F600}', '']
const patterns = ['(?i:k)', '\\:*(?i:k)', '^(?i:s)$', '(?m:^a)', '(?m:^a)+?', '(?m:x$)', '(?s:.)', '(?-i:k)', '(?i-m:^k$)', '^(?i:\u00e9)$', '[(?i]', '(?:k)', '(?=k)k']
let answers = 0
let skipped = 0
for (const pattern of patterns) {
  let v
  try { new RegExp(pattern); v = new Validator({ type: 'object', properties: { a: { type: 'string', pattern } } }) } catch { skipped++; continue }
  for (const a of strings) {
    const doc = { a, zpad }
    const text = JSON.stringify(doc)
    const want = v.validate(doc).valid
    const bytes = Buffer.from(text)
    const got = {
      isValidJSON: v.isValidJSON(text),
      isValid: v.isValid(bytes),
      isValidNDJSON: v.isValidNDJSON(Buffer.from(text + '\n'))[0],
      countValid: v.countValid(Buffer.from(text + '\n')) === 1,
    }
    for (const [call, answer] of Object.entries(got)) {
      assert.strictEqual(answer, want, `${call}: ${pattern} on ${JSON.stringify(a)}`)
      answers++
    }
  }
}
console.log(`ok: inline modifiers are answered as validate() answers them, ${answers} answers, ${skipped} patterns this engine does not take`)
