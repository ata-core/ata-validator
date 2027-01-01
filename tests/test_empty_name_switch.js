'use strict'

// A property named "" among names told apart by their first character: the
// empty name has none, and generated code refused the property beside three
// or more others where unevaluatedProperties or an applicator's names were
// judged by that switch.

const assert = require('assert')
const { Validator } = require('../index.js')

const ints = (names) => Object.fromEntries(names.map((n) => [n, { type: 'integer' }]))
const all = ['', 'a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i']
let answers = 0
for (let n = 1; n <= all.length; n++) {
  const names = all.slice(0, n)
  const properties = ints(names)
  const rest = names.slice(1)
  const forms = {
    closed: { type: 'object', properties, additionalProperties: false },
    unevaluated: { type: 'object', properties, unevaluatedProperties: false },
    allOf: { allOf: [{ properties }], unevaluatedProperties: false },
    conditional: { if: { required: ['zz'] }, then: {}, else: { properties }, unevaluatedProperties: false },
    anyOf: { type: 'object', properties: ints(rest), anyOf: [{ required: [''], properties: ints(['']) }, { required: ['k1'], properties: ints(['k1', 'k2', 'k3', 'k4']) }], unevaluatedProperties: false },
    oneOf: { type: 'object', oneOf: [{ required: [''], properties }, { required: ['k1'], properties: ints(['k1', 'k2', 'k3']) }], unevaluatedProperties: false },
  }
  const docs = [
    [{ '': 1 }, true], [{ '': 1, zz: 1 }, false], [{ '': 'x' }, false],
    [Object.fromEntries(names.map((k) => [k, 1])), true],
  ]
  for (const [form, schema] of Object.entries(forms)) {
    for (const [doc, want] of docs) {
      const v = new Validator(schema)
      const text = JSON.stringify(doc)
      const label = `${form}, ${n} names, ${text}`
      for (const warm of [0, 1100]) {
        for (let i = 0; i < warm; i++) { v.validate(doc); v.isValidObject(doc) }
        assert.strictEqual(v.validate(doc).valid, want, `validate: ${label}`)
        assert.strictEqual(v.isValidObject(doc), want, `isValidObject: ${label}`)
        assert.strictEqual(v.validateJSON(text).valid, want, `validateJSON: ${label}`)
        answers += 3
      }
      assert.strictEqual(v.validate(doc).errors.length > 0, !want, `errors: ${label}`)
    }
  }
}
console.log(`ok: a property named "" is declared like any other, ${answers} answers`)
