'use strict'
// A definition that refers to itself on the same value (`X: { allOf: [{ $ref:
// X }] }`) is compiled with that reference dropped, unless some `$ref` points
// inside the definition, which is looked up in the document's text by the
// definition's name and by its percent-encoded form. A name with a surrogate
// outside a pair has no such form: encodeURIComponent threw, and validate()
// and isValidObject() threw `URIError: URI malformed` for
//
//   {"$defs":{"a\ud800":{"allOf":[{"$ref":"#/$defs/a\ud800"}],"type":"object"}},
//    "properties":{"k":{"$ref":"#/$defs/a\ud800"}}}
//
// on 2.0.0-rc.10 and 1.66.5 as well. The interpreted engine answered. Such a
// definition is now left as it is and the schema is answered as the
// interpreted engine answers it.
const assert = require('node:assert')
const { Validator } = require('..')

const NAMES = ['a\ud800', '\udc00', 'x\ud800y', 'ok', 'a b', 'ü']
const DOCS = [{}, { k: {} }, { k: 'x' }, { k: 1 }, { k: { k: 'x' } }, [], null]
let asked = 0
for (const name of NAMES) {
  for (const key of ['$defs', 'definitions']) {
    for (const list of ['allOf', 'anyOf']) {
      const ref = '#/' + key + '/' + name
      const schema = () => ({ [key]: { [name]: { [list]: [{ $ref: ref }], type: 'object' } }, properties: { k: { $ref: ref } } })
      const interp = new Validator(schema(), { engine: 'interpreter' })
      const cold = new Validator(schema())
      const warm = new Validator(schema())
      for (let i = 0; i < 20; i++) for (const d of DOCS) warm.isValidObject(d)
      for (const d of DOCS) {
        const want = interp.validate(d)
        const where = JSON.stringify(schema()) + ' on ' + JSON.stringify(d)
        assert.strictEqual(cold.validate(d).valid, want.valid, 'validate: ' + where)
        assert.strictEqual(cold.isValidObject(d), want.valid, 'isValidObject: ' + where)
        assert.strictEqual(warm.isValidObject(d), want.valid, 'isValidObject past the tier switch: ' + where)
        assert.strictEqual(warm.validate(d).valid, want.valid, 'validate past the tier switch: ' + where)
        assert.strictEqual(cold.validateJSON(JSON.stringify(d)).valid, want.valid, 'validateJSON: ' + where)
        asked += 5
      }
    }
  }
}
console.log(`test_self_reference_surrogate_name: ${NAMES.length} names, ${asked} answers agree with the interpreted engine and nothing throws`)
