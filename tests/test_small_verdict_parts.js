'use strict'

// A small verdict past V8's inlining limit has an inner object in a function
// of its own (inlineParts in lib/js-compiler.js), and validate() is written on
// the instance once (lib/validate-once.js). Both only move code: the answers
// are the interpreted engine's, document by document.

const assert = require('node:assert')
const { Validator } = require('..')

const str = { type: 'string' }, num = { type: 'number' }, bool = { type: 'boolean' }
const schema = (closed) => {
  const c = closed ? { additionalProperties: false } : {}
  return {
    type: 'object',
    properties: {
      number: num, negNumber: num, maxNumber: num, string: str, longString: str, boolean: bool,
      deep: { type: 'object', properties: { foo: str, num, bool }, required: ['foo', 'num', 'bool'], ...c },
    },
    required: ['number', 'negNumber', 'maxNumber', 'string', 'longString', 'boolean', 'deep'],
    ...c,
  }
}
const doc = () => ({ number: 1, negNumber: -1, maxNumber: 9, string: 's', longString: 'l', boolean: true, deep: { foo: 'f', num: 1, bool: false } })
const hide = (o, k) => { Object.defineProperty(o, k, { value: o[k], enumerable: false }); return o }

const docs = [doc(), null, [], 'x', {}]
for (const k of Object.keys(doc())) {
  let d = doc(); delete d[k]; docs.push(d)
  for (const w of [null, undefined, [], {}, 'x', 1, true]) { d = doc(); d[k] = w; docs.push(d) }
  docs.push(hide(doc(), k), Object.assign(hide(doc(), k), { extra: 1 }))
  d = doc(); const v = d[k]; delete d[k]; docs.push(Object.setPrototypeOf(d, { [k]: v }))
}
for (const k of Object.keys(doc().deep)) {
  let d = doc(); delete d.deep[k]; docs.push(d)
  for (const w of [null, undefined, [], 'x', 1, true]) { d = doc(); d.deep[k] = w; docs.push(d) }
  d = doc(); hide(d.deep, k); docs.push(d)
  d = doc(); hide(d.deep, k); d.deep.extra = 1; docs.push(d)
  d = doc(); const v = d.deep[k]; delete d.deep[k]; Object.setPrototypeOf(d.deep, { [k]: v }); docs.push(d)
}
docs.push({ ...doc(), extra: 1 }, { ...doc(), deep: { ...doc().deep, extra: 1 } }, Object.assign(Object.create(null), doc()), Object.create({ inherited: 1 }, Object.getOwnPropertyDescriptors(doc())))

// The inner object did move: with nothing moved this compares nothing new.
{
  const { bundleStandalone } = require('../aot')
  assert.match(bundleStandalone(Validator, [schema(false)], { format: 'esm' }), /function _pf1\(/)
  // Three names fit whole, and stay so.
  const { deep } = schema(false).properties
  assert.doesNotMatch(bundleStandalone(Validator, [{ type: 'object', properties: { deep }, required: ['deep'] }], { format: 'esm' }), /_pf1/)
}

let checked = 0
for (const closed of [false, true]) for (const options of [{}, { richErrors: false }]) {
  const v = new Validator(schema(closed), options)
  const slow = new Validator(schema(closed), { engine: 'interpreter' })
  for (let round = 0; round < 3; round++) {
    docs.forEach((d, i) => {
      const want = slow.validate(d)
      const got = v.validate(d)
      assert.strictEqual(got.valid, want.valid, `closed ${closed}, document ${i}`)
      assert.strictEqual(v.isValidObject(d), want.valid, `closed ${closed}, document ${i}, verdict`)
      assert.deepStrictEqual(got.errors.map((e) => [e.keyword, e.instancePath]), want.errors.map((e) => [e.keyword, e.instancePath]), `closed ${closed}, document ${i}, errors`)
      checked++
    })
  }
  // Names put on Object.prototype are not the document's.
  Object.prototype.polluted = 1
  try { assert.strictEqual(v.validate(doc()).valid, true) } finally { delete Object.prototype.polluted }
}

// Written once: nothing under the name before the last form, the same after.
{
  const v = new Validator(schema(false))
  const own = () => Object.getOwnPropertyDescriptor(v, 'validate')
  const early = v.validate
  for (let i = 0; i < 63; i++) { assert.strictEqual(v.validate(doc()).valid, true); assert.strictEqual(own(), undefined) }
  v.validate(doc())
  const last = own().value
  for (let i = 0; i < 200; i++) v.validate(doc())
  assert.strictEqual(own().value, last)
  // A function taken before the first call keeps answering.
  assert.strictEqual(early(doc()).valid, true)
  assert.strictEqual(early({}).valid, false)
}
// A subclass that overrides validate() is shadowed from its first super call,
// as before, not from the 64th.
{
  class Over extends Validator { validate (d) { return super.validate(d).valid } }
  const v = new Over(schema(false))
  assert.strictEqual(v.validate(doc()), true)
  assert.ok(Object.prototype.hasOwnProperty.call(v, 'validate'))
}
console.log(`ok: ${checked} answers of small verdicts as the interpreted engine gives them; validate() is written once`)
