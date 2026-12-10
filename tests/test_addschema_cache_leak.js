'use strict'

// `new Validator(schema)` without options returns the validator already
// compiled for that schema object. A validator answers with the schemas
// registered on it and no others, so one that registered schemas with
// addSchema() is never the one handed out to a later caller.

const assert = require('node:assert')
const { Validator } = require('..')

const root = () => ({ type: 'object', properties: { x: { $ref: 'urn:x' } }, required: ['x'] })
const DOCS = [{ x: 'ab' }, { x: 'abc' }, { x: 1 }, {}]
const answers = (v) => DOCS.map((d) => [v.validate(d).valid, v.isValidObject(d), v.validateJSON(JSON.stringify(d)).valid, v.isValidJSON(JSON.stringify(d))])
// What a validator with a registry of its own answers: options keep it out of
// the cache.
const own = (s, added) => { const v = new Validator(s, {}); for (const x of added) v.addSchema(x); return answers(v) }

let checks = 0
for (const first of ['validate', 'isValidObject', 'validateJSON']) {
  const s = root()
  const v1 = new Validator(s)
  v1.addSchema({ $id: 'urn:x', type: 'string', maxLength: 2 })
  v1[first](first === 'validateJSON' ? '{"x":"ab"}' : { x: 'ab' })
  assert.deepStrictEqual(answers(v1), own(s, [{ $id: 'urn:x', type: 'string', maxLength: 2 }]), 'the first validator answers with its schema')
  const v2 = new Validator(s)
  assert.notStrictEqual(v2, v1, 'a validator that registered schemas is not handed out')
  assert.deepStrictEqual(answers(v2), own(s, []), `a later validator answers with no registry (first call ${first})`)
  checks++
}

// A validator that registered nothing is still the one handed out.
{
  const s = { type: 'object', properties: { n: { type: 'integer' } } }
  const a = new Validator(s)
  a.validate({ n: 1 })
  assert.strictEqual(new Validator(s), a)
  checks++
}

console.log(`test_addschema_cache_leak: ${checks} checks, a validator's registry stays its own`)
