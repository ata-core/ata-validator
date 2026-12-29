'use strict'

// `new Validator(schema)` without options, over a schema object another
// validator has compiled, is a validator of its own (issue #122): addSchema()
// on it works before its first call. It used to be the first validator, and
// threw. An options object, even {}, or a copy of the schema gives one too.
// The first validator is not touched by any of them.

const assert = require('assert')
const { Validator } = require('..')

const root = { type: 'object', properties: { x: { $ref: 'urn:x' } } }
const first = new Validator(root)
assert.strictEqual(first.validate({ x: 'abc' }).valid, false, 'the reference is unresolved for the first validator')

for (const make of [() => new Validator(root), () => new Validator(root, {}), () => new Validator(structuredClone(root))]) {
  const own = make()
  assert.notStrictEqual(own, first)
  own.addSchema({ $id: 'urn:x', maxLength: 2 })
  assert.strictEqual(own.validate({ x: 'ab' }).valid, true)
  assert.strictEqual(own.validate({ x: 'abc' }).valid, false)
}
assert.strictEqual(first.validate({ x: 'ab' }).valid, false, 'the first validator keeps its registry')

console.log('ok: addSchema() works on every new validator over a compiled schema object, and the first keeps its registry')
