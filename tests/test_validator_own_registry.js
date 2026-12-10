'use strict'

// Every `new Validator(schema)` is a validator of its own, with its own
// registry (issue #122). A second `new Validator(sameObject)` used to return
// the first one, already compiled, so addSchema() on it threw before it had
// validated anything, and a validator that had registered schemas was handed
// to later callers that registered none. Validators over one schema object
// still share the compiled code while their registries are the same; one
// whose registry changes compiles against its own.

const assert = require('node:assert')
const { Validator } = require('..')

const root = () => ({ type: 'object', properties: { x: { $ref: 'urn:x' } }, required: ['x'] })
const SHORT = { $id: 'urn:x', type: 'string', maxLength: 2 }
const LONG = { $id: 'urn:x', type: 'string', minLength: 5 }
const DOCS = [{ x: 'ab' }, { x: 'abc' }, { x: 'abcdef' }, { x: 1 }, {}]
// What a validator with its own registry answers: built with options, which
// never take part in the sharing, and given the same schemas.
const oracle = (schema, added) => { const v = new Validator(schema, {}); for (const s of added) v.addSchema(s); return DOCS.map((d) => v.validate(d).valid) }
const answers = (v) => DOCS.map((d) => [v.validate(d).valid, v.isValidObject(d), v.validateJSON(JSON.stringify(d)).valid, v.isValidJSON(JSON.stringify(d))])
const same = (v, want, what) => { for (const [i, a] of answers(v).entries()) assert.deepStrictEqual(a, [want[i], want[i], want[i], want[i]], `${what}: ${JSON.stringify(DOCS[i])}`) }

let checks = 0

// The report: a second validator over the same object takes addSchema().
{
  const s = root()
  const a = new Validator(s)
  a.validate({ x: 'abc' })
  const b = new Validator(s)
  assert.notStrictEqual(a, b, 'a second new Validator is a validator of its own')
  b.addSchema(SHORT)
  same(b, oracle(s, [SHORT]), 'second validator, its own registry')
  same(a, oracle(s, []), 'first validator, registry untouched')
  checks++
}

// Two validators over one object with different schemas under one $id, in
// both orders, and a third with none, each built before or after the others
// have validated.
for (const order of [[SHORT, LONG], [LONG, SHORT]]) {
  for (const firstValidates of [false, true]) {
    const s = root()
    const v1 = new Validator(s)
    v1.addSchema(order[0])
    if (firstValidates) v1.validate({ x: 'abc' })
    const v2 = new Validator(s)
    v2.addSchema(order[1])
    const v3 = new Validator(s)
    same(v1, oracle(s, [order[0]]), `v1 ${order[0].maxLength ? 'short' : 'long'}`)
    same(v2, oracle(s, [order[1]]), `v2 ${order[1].maxLength ? 'short' : 'long'}`)
    same(v3, oracle(s, []), 'v3 with none')
    // Built after all three have compiled: still the empty registry.
    same(new Validator(s), oracle(s, []), 'a fourth, built last')
    checks++
  }
}

// A validator that registered schemas and then compiled is not what a later
// `new Validator(sameObject)` answers with.
{
  const s = root()
  const v1 = new Validator(s)
  v1.addSchema(SHORT)
  same(v1, oracle(s, [SHORT]), 'registered first')
  const v2 = new Validator(s)
  same(v2, oracle(s, []), 'a later validator does not see the first one\'s registry')
  checks++
}

// Sharing: validators over one object with empty registries answer alike,
// whichever is asked first.
{
  const s = { type: 'object', properties: { n: { type: 'integer', minimum: 0 } }, required: ['n'] }
  const a = new Validator(s)
  assert.strictEqual(a.validate({ n: 1 }).valid, true)
  const b = new Validator(s)
  assert.notStrictEqual(a, b)
  assert.strictEqual(b.validate({ n: -1 }).valid, false)
  assert.strictEqual(b.isValidObject({ n: 2 }), true)
  // A string schema is parsed afresh every time and shares nothing.
  assert.notStrictEqual(new Validator(JSON.stringify(s)), new Validator(JSON.stringify(s)))
  checks++
}

// Extensions (_extendChecks, _extendVerdict, as @ata-project/keywords adds
// them) reach the validator they were added to and no other, in every order:
// the second extended before its first call, after it, and the first
// extended after the second has started answering through it.
{
  const ext = () => ({ check: (d) => d.n !== 13, errors: (d) => (d.n === 13 ? [{ keyword: 'no13', instancePath: '/n', schemaPath: '#', params: {}, message: 'not 13' }] : null) })
  const S = () => ({ type: 'object', properties: { n: { type: 'integer' } } })
  const ans = (v) => [v.validate({ n: 13 }).valid, v.isValidObject({ n: 13 }), v.validate({ n: 1 }).valid, v.isValidObject({ n: 1 })]
  const OPEN = [true, true, true, true]
  for (const [how, extend, closed] of [
    ['_extendChecks', (v) => v._extendChecks(ext), [false, false, true, true]],
    // A verdict extension narrows isValidObject() alone.
    ['_extendVerdict', (v) => v._extendVerdict(() => ext().check), [true, false, true, true]],
  ]) {
    { const s = S(); const a = new Validator(s); a.validate({ n: 1 }); const b = new Validator(s); extend(b); assert.deepStrictEqual(ans(b), closed, how + ': second, before its first call'); assert.deepStrictEqual(ans(a), OPEN, how + ': first untouched') }
    if (how === '_extendVerdict') { const s = S(); const a = new Validator(s); a.validate({ n: 1 }); const b = new Validator(s); b.validate({ n: 1 }); extend(b); assert.deepStrictEqual(ans(b), closed, how + ': second, after its first call'); assert.deepStrictEqual(ans(a), OPEN, how + ': first untouched') }
    if (how === '_extendVerdict') { const s = S(); const a = new Validator(s); a.validate({ n: 1 }); const b = new Validator(s); b.validate({ n: 1 }); extend(a); assert.deepStrictEqual(ans(a), closed, how + ': first'); assert.deepStrictEqual(ans(b), OPEN, how + ': second untouched') }
  }
  checks++
}

console.log(`test_validator_own_registry: ${checks} groups, every validator answers from its own registry`)
