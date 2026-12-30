'use strict'

// Bytes that are not a JSON document, held against every entry point that
// reads a document from bytes or text: each must answer them as it answers
// other text that is not JSON, which is the answer of JSON.parse throwing.
// For the entry points that read several documents, the bytes stand between
// two documents the schema accepts, and the result must be the one the same
// input gives with `@` in their place.

const NOT_JSON = Buffer.from('@')
const PADDING = 64

// The names of the entry points that did not refuse `bad`, with what they gave.
function notRefused (validator, good, bad) {
  const wrong = []
  const text = bad.toString('latin1') === bad.toString() ? bad.toString() : null
  const one = (name, got, want) => { const a = JSON.stringify(got), b = JSON.stringify(want); if (a !== b) wrong.push(`${name} gave ${a}, not ${b}`) }
  const nd = (middle) => Buffer.concat([good, Buffer.from('\n'), middle, Buffer.from('\n'), good, Buffer.from('\n')])
  const padded = (b) => { const p = Buffer.alloc(b.length + PADDING); b.copy(p); return p }
  const codes = (r) => [r.valid, (r.errors || []).map((e) => [e.code, e.keyword])]

  one('isValid(Buffer)', validator.isValid(bad), false)
  one('isValid(Uint8Array)', validator.isValid(new Uint8Array(bad)), false)
  one('isValidPrepadded', validator.isValidPrepadded(padded(bad), bad.length), false)
  // On 1.x isValidJSON() and validateJSON() decode bytes to text first, and a
  // byte that is not UTF-8 becomes U+FFFD there: they answer for the decoded
  // text. Bytes that are not UTF-8 are held to the entry points that read
  // bytes as bytes. 2.0 refuses them on every entry.
  if (Buffer.from(bad.toString()).equals(bad)) {
    one('isValidJSON(bytes)', validator.isValidJSON(bad), false)
    one('validateJSON(bytes)', codes(validator.validateJSON(bad)), codes(validator.validateJSON(NOT_JSON)))
  }
  if (text !== null) {
    one('isValidJSON(text)', validator.isValidJSON(text), false)
    one('validateJSON(text)', codes(validator.validateJSON(text)), codes(validator.validateJSON('@')))
  }
  const lines = validator.isValidNDJSON(nd(NOT_JSON))
  if (lines.length !== 3 || lines[0] !== true || lines[1] !== false || lines[2] !== true) throw new Error('the control does not read as accepted, refused, accepted: ' + JSON.stringify(lines))
  one('isValidNDJSON', validator.isValidNDJSON(nd(bad)), lines)
  one('isValidParallel', validator.isValidParallel(nd(bad)), validator.isValidParallel(nd(NOT_JSON)))
  one('countValid', validator.countValid(nd(bad)), 2)
  one('batchIsValid', validator.batchIsValid([good, bad, good]), 2)
  return wrong
}

// Whether the byte entry points answer. On 1.x they answer through the JS
// engine when no addon is loaded, and are held to a refusal there too.
function nativeLoaded (Validator) {
  try { new Validator({ type: 'object' }).isValid(Buffer.from('{"a":1}')); return true } catch (e) { return e.message.split('\n')[0] }
}

module.exports = { notRefused, nativeLoaded }
