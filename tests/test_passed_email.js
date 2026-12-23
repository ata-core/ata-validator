'use strict'

// A rejection found after an email passed hands that string to the reader of
// its errors, which does not check the same string twice. The errors must be
// those of a full check: whatever the order of the properties, wherever the
// email sits, however many there are, and when the document changes between
// the verdict and the read. The reference is a fresh validator's first read,
// which takes another path, on a document of its own.

const assert = require('node:assert')
const { Validator } = require('..')
const E = { type: 'string', format: 'email' }
const S = { type: 'string', minLength: 3 }
const o = (properties, more) => ({ type: 'object', properties, required: Object.keys(properties), ...more })
const GOOD = 'a@b.co', BAD = 'nope'
const SCHEMAS = {
  'email first': [o({ e: E, s: S }), ['e', 's']],
  'email last': [o({ s: S, e: E }), ['e', 's']],
  'two emails': [o({ e: E, f: E, s: S }), ['e', 'f', 's']],
  'email or null': [o({ e: { ...E, type: ['string', 'null'] }, s: S }), ['e', 's']],
  'email without a type': [o({ e: { format: 'email' }, s: S }), ['e', 's']],
  'email with a length': [o({ e: { ...E, maxLength: 9 }, s: S }), ['e', 's']],
  'text that reads like the check': [o({ e: E, s: { enum: ['abc', '\n  if(!_em(d))return false\n', '_fmt1:{if(!_em(d)'] } }), ['e', 's']],
  // Closed objects and maps call helpers of the generated code beside the
  // email: the name the string is kept under once hid one, and validate()
  // threw.
  'closed': [o({ e: E, s: S }, { additionalProperties: false }), ['e', 's', 'extra']],
  'closed, with more names': [o({ e: E, s: S, a: {}, b: {}, c: {}, d: {} }, { required: ['e', 's'], additionalProperties: false }), ['e', 's', 'extra']],
  'other keys by pattern': [o({ e: E, s: S }, { patternProperties: { '^x': S }, additionalProperties: false }), ['e', 's', 'x1']],
  'unevaluated': [o({ e: E, s: S }, { unevaluatedProperties: false }), ['e', 's', 'extra']],
  'names and counts': [o({ e: E, s: S }, { propertyNames: { maxLength: 3 }, minProperties: 2, maxProperties: 3 }), ['e', 's', 'extra']],
  'a name of the generated code': [o({ _ok: E, s: S }), ['_ok', 's']],
}
const VALUES = [GOOD, BAD, 'x', 'c@d.org', 'abc', null, 5, undefined]
const plain = (list) => JSON.stringify(list)
let n = 0, read = 0
for (const [name, [schema, keys]] of Object.entries(SCHEMAS)) {
  const v = new Validator(schema)
  const ok = Object.fromEntries(keys.map((k) => [k, 'a@b.co']))
  if (name.startsWith('text')) ok.s = 'abc'
  for (let i = 0; i < 40; i++) { v.validate(ok); v.validate({}).errors }
  const ref = (d) => { const r = new Validator(schema).validate(d); return r.valid ? null : plain(r.errors) }
  const docs = keys.reduce((list, k) => list.flatMap((d) => VALUES.map((x) => ({ ...d, [k]: x }))), [{}])
  for (const d of docs) {
    const r = v.validate(d)
    assert.strictEqual(r.valid ? null : plain(r.errors), ref(d), `${name}: ${JSON.stringify(d)}`)
    n++
    if (r.valid || docs.length > 600) continue
    // Changed after the verdict, before the read.
    for (const k of keys) for (const x of VALUES) {
      const a = { ...d }
      const late = v.validate(a)
      a[k] = x
      const want = ref(a)
      if (want !== null) { assert.strictEqual(plain(late.errors), want, `${name}: ${JSON.stringify(d)} then ${k} = ${x}`); read++ }
    }
  }
}
// Nested, in a list, and behind a branch.
for (const schema of [o({ list: { type: 'array', items: o({ e: E, s: S }) }, s: S }), o({ u: o({ e: E }), e: E, s: S }), o({ u: { anyOf: [E, { type: 'integer' }] }, e: E, s: S })]) {
  const v = new Validator(schema)
  for (let i = 0; i < 40; i++) v.validate({}).errors
  const leaf = (e, s) => ({ e, s })
  for (const a of VALUES) for (const b of VALUES) for (const c of VALUES) {
    const d = { list: [leaf(a, 'abc'), leaf(b, 'abc')], u: schema.properties.u && schema.properties.u.anyOf ? a : leaf(a), e: b, s: c }
    const r = v.validate(d), w = new Validator(schema).validate(d)
    assert.strictEqual(r.valid, w.valid)
    if (!r.valid) assert.strictEqual(plain(r.errors), plain(w.errors), JSON.stringify(d))
    n++
  }
}
// The string is handed on: without that this file would test nothing.
let checks = 0
const v = new Validator(o({ e: E, s: S }))
for (let i = 0; i < 40; i++) { v.validate({ e: GOOD, s: 'abc' }); v.validate({ e: GOOD, s: 'x' }).errors }
const test = RegExp.prototype.test
RegExp.prototype.test = function (s) { if (s === GOOD) checks++; return test.call(this, s) }
v.validate({ e: GOOD, s: 'x' }).errors
RegExp.prototype.test = test
if (typeof Bun === 'undefined') assert.strictEqual(checks, 1, 'the email is checked once')
console.log(`ok: ${n} documents and ${read} changed before the read have the errors of a full check`)
