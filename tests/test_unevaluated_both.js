'use strict'

// unevaluatedItems and unevaluatedProperties in one node, beside branches: each
// opens a block in the generated code, and the second was ended after the
// first, where its variable is out of reach.
const assert = require('assert')
const { Validator } = require('..')

const SCHEMAS = [
  { oneOf: [{}], unevaluatedItems: false, unevaluatedProperties: false },
  { anyOf: [{ prefixItems: [{}] }, { properties: { a: {} } }], unevaluatedItems: { type: 'string' }, unevaluatedProperties: { type: 'string' } },
  { oneOf: [{ prefixItems: [{}] }, { type: 'object', properties: { a: {} } }], unevaluatedItems: false, unevaluatedProperties: { type: 'string' } },
]
let n = 0
for (const schema of SCHEMAS) {
  const fast = new Validator(schema)
  const slow = new Validator(schema, { engine: 'interpreter' })
  for (const d of [[], [1], [1, 2], [1, 'x'], {}, { a: 1 }, { a: 1, b: 1 }, { b: 'x' }, 's', null]) {
    assert.strictEqual(fast.validate(d).valid, slow.validate(d).valid, `${JSON.stringify(schema)} on ${JSON.stringify(d)}`)
    assert.strictEqual(fast.isValidObject(d), slow.isValidObject(d))
    n++
  }
}
assert.strictEqual(new Validator(SCHEMAS[0]).validate([]).valid, true)
console.log(`ok: both unevaluated keywords beside branches (${n} documents)`)
