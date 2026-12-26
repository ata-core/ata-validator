'use strict'

// A validator made again from one schema text takes the validate() the last one
// warmed (attachLazyHeavy in lib/js-compiler.js). What must stay its own:
// every option that changes an answer, and every check added to one of them.

const assert = require('assert')
const { Validator } = require('../index')

const schema = () => ({
  type: 'object',
  additionalProperties: false,
  required: ['id', 'mail'],
  properties: { id: { type: 'integer', minimum: 1 }, mail: { type: 'string', maxLength: 8 }, n: { type: 'number', default: 3 } },
})
const good = { id: 1, mail: 'a@b.c' }
const bad = { id: 0, mail: 'much too long', x: 1 }
const warm = (v, n = 100) => { for (let i = 0; i < n; i++) v.validate(good); return v }
const plain = (r) => JSON.parse(JSON.stringify({ valid: r.valid, errors: r.errors }))
let passed = 0
const test = (name, f) => { f(); passed++; console.log('  PASS  ' + name) }

console.log('\nValidators made again from one schema\n')

test('the warmed function is shared by text, for a new schema object too', () => {
  const a = warm(new Validator(schema(), {})), b = warm(new Validator(schema(), {}))
  assert.strictEqual(a.validate, b.validate)
})

test('richErrors, verbose and abortEarly each keep their own answers', () => {
  const want = {}
  const options = [{}, { richErrors: false }, { verbose: true }, { abortEarly: true }, { richErrors: false, verbose: true }]
  for (const o of options) want[JSON.stringify(o)] = plain(new Validator(schema(), o).validate(bad))
  assert.strictEqual(new Set(Object.values(want).map((w) => JSON.stringify(w))).size, options.length, 'the options differ on this document')
  for (let round = 0; round < 3; round++) {
    for (const o of options) {
      const v = warm(new Validator(schema(), o))
      for (let i = 0; i < 5; i++) assert.deepStrictEqual(plain(v.validate(bad)), want[JSON.stringify(o)], JSON.stringify(o) + ' round ' + round)
      assert.strictEqual(v.validate(good).valid, true)
    }
  }
})

test('one that reads plain errors moves the others to the collecting function, and only them', () => {
  const o = { richErrors: false }
  const a = warm(new Validator(schema(), o)), b = warm(new Validator(schema(), o)), rich = warm(new Validator(schema(), {}))
  const before = b.validate, richBefore = rich.validate
  assert.strictEqual(a.validate, before)
  const first = plain(b.validate(bad))
  for (let i = 0; i < 6; i++) assert.deepStrictEqual(plain(a.validate(bad)), first)
  assert.notStrictEqual(a.validate, before)
  assert.strictEqual(a.validate, b.validate)
  assert.strictEqual(rich.validate, richBefore)
  assert.deepStrictEqual(plain(b.validate(bad)), first)
  assert.strictEqual(b.validate(good).valid, true)
})

test('defaults and coercion reach the document of the validator that has them', () => {
  for (let i = 0; i < 3; i++) {
    const d = { ...good }, c = { id: '4', mail: 'x' }
    warm(new Validator(schema(), {}))
    warm(new Validator(schema(), { useDefaults: true })).validate(d)
    assert.strictEqual(d.n, 3)
    assert.strictEqual(warm(new Validator(schema(), { coerceTypes: true })).validate(c).valid, true)
    assert.strictEqual(c.id, 4)
    assert.strictEqual(warm(new Validator(schema(), {})).validate({ id: '4', mail: 'x' }).valid, false)
  }
})

test('custom formats stay with their validator', () => {
  const s = () => ({ type: 'string', format: 'mine' })
  const of = (f) => { const v = new Validator(s(), { formats: { mine: f } }); for (let i = 0; i < 100; i++) v.validate('a'); return v }
  const yes = of(() => true), no = of(() => false)
  assert.strictEqual(yes.validate('a').valid, true)
  assert.strictEqual(no.validate('a').valid, false)
})

test('a registered schema is part of the text', () => {
  const s = () => ({ $ref: 'urn:part' })
  const of = (type) => { const v = new Validator(s(), { schemas: [{ $id: 'urn:part', type }] }); for (let i = 0; i < 100; i++) v.validate('a'); return v }
  const str = of('string'), num = of('number'), again = of('string')
  assert.deepStrictEqual([str, num, again].map((v) => v.validate('a').valid), [true, false, true])
})

test('schemas under one $id and options set to false keep their own errors', () => {
  const read = (v, d) => JSON.stringify([v.validate(d).valid, v.validate(d).errors])
  const root = { type: 'object', properties: { p: { $ref: 'urn:p' } } }, docs = [{ p: 'abc' }, { p: 5 }, { p: 'abcdefgh' }]
  const parts = [{ $id: 'urn:p', type: 'string', maxLength: 4 }, { $id: 'urn:p', type: 'number', maximum: 3 }, { $id: 'urn:p', type: 'string', minLength: 6 }]
  const on = (v, d) => { for (let i = 0; i < 100; i++) v.validate(d); return v }
  for (const o of [{}, { richErrors: false }]) {
    const make = (s) => new Validator(root, { ...o, schemas: [s] })
    const want = parts.map((s) => docs.map((d) => read(make(s), d)))
    for (let r = 0; r < 3; r++) parts.forEach((s, i) => { const v = on(make(s), docs[0]); for (let k = 0; k < 4; k++) docs.forEach((d, j) => assert.strictEqual(read(v, d), want[i][j])) })
  }
  const s = { type: 'object', properties: { m: { type: 'string', format: 'email' } } }, d = { m: 'nope' }
  for (const o of [{}, { assertFormat: false }, { verbose: false }, { richErrors: false }, { richErrors: false, assertFormat: false }]) {
    const want = read(new Validator(structuredClone(s), o), d)
    for (const other of [{}, { assertFormat: false }, { richErrors: false }]) {
      on(new Validator(s, other), { m: 'a@b.co' })
      const v = on(new Validator(s, o), { m: 'a@b.co' })
      for (let k = 0; k < 4; k++) assert.strictEqual(read(v, d), want, JSON.stringify([o, other]))
    }
  }
})

test('a check added to one validator does not reach the others', () => {
  const a = warm(new Validator(schema(), {})), b = new Validator(schema(), {})
  b._extendChecks(() => ({ check: (d) => d.id !== 1, errors: () => [{ keyword: 'mine', instancePath: '/id', schemaPath: '#', params: {}, message: 'not one' }] }))
  warm(b)
  const c = warm(new Validator(schema(), {}))
  assert.deepStrictEqual([a, b, c].map((v) => v.validate(good).valid), [true, false, true])
  assert.deepStrictEqual([a, b, c].map((v) => v.isValidObject(good)), [true, false, true])
})

test('more validators of one text than are followed still answer alike', () => {
  const o = { richErrors: false }, all = []
  for (let i = 0; i < 80; i++) all.push(warm(new Validator(schema(), o), 70))
  const want = plain(new Validator(schema(), o).validate(bad))
  for (let r = 0; r < 4; r++) for (const v of all) { assert.deepStrictEqual(plain(v.validate(bad)), want); assert.strictEqual(v.validate(good).valid, true) }
})

console.log(`\n${passed} passed\n`)
