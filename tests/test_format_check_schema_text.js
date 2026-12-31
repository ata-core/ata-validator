'use strict'
// An inline format check is written into the error code as a labelled block:
// each `return false` of the verdict's check becomes the statement that
// records the error (formatBlock in lib/js-compiler-errors.js). The check
// reads its value as the schema names it, `_c1["date"]` for a property read
// off an object, so the name is in the text that was rewritten:
//
//   { "properties": { "_n": { "properties": { "return false": { "format": "date-time", "type": "string" } } } } }
//     on {"_n":{"return false":"s"}}: validate() threw "Cannot read properties
//     of undefined (reading 'length')". Without "type": "string" the function
//     did not parse, the one-pass function was declined, and validate()
//     reported a placeholder error in place of the format error.
//
// The statement is now written over the code alone. Each case below has a
// property whose name is a statement, a local of a check or a marker, under
// a property whose own name sends the value through `_c<n>["name"]`.
const assert = require('node:assert')
const { Validator } = require('..')
const jc = require('../lib/js-compiler.js')
const { VALID_RESULT } = require('../lib/validator-core.js')._internals

const FORMATS = {
  'date-time': ['2024-01-01T00:00:00Z', 's'], date: ['2024-01-01', 's'], time: ['12:00:00Z', 's'], ipv6: ['::1', 'zz'], ipv4: ['1.2.3.4', '256.1.1.1'], hostname: ['a.b', '-a'],
  'json-pointer': ['/a', 'a'], 'relative-json-pointer': ['0/a', 'x'], 'uri-template': ['a{b}', 'a{'], regex: ['a+', '('], duration: ['P1D', 'x'], email: ['a@b.co', 'x'], uri: ['http://a.b/c', 'a b'], uuid: ['123e4567-e89b-12d3-a456-426614174000', 'x'],
}
const OUTER = ['_n', '_i', '_c', '_h', '_er', '_c2', 'k']
const INNER = ['return false', 'x return false y', 'return false;', '{_fmf1=1;break _fmt1}', 'break _fmt1', '_fmt1', '_fmf1', 'return true', '_e.push(']

// The report.
{
  const v = new Validator({ properties: { _n: { properties: { 'return false': { format: 'date-time', type: 'string' } } } } })
  const r = v.validate({ _n: { 'return false': 's' } })
  assert.strictEqual(r.valid, false)
  assert.strictEqual(r.errors.length, 1)
  assert.strictEqual(r.errors[0].keyword, 'format')
  assert.strictEqual(r.errors[0].instancePath, '/_n/return false')
  const w = new Validator({ properties: { _n: { properties: { 'return false': { format: 'date-time' } } } } })
  assert.strictEqual(w.validate({ _n: { 'return false': 's' } }).errors[0].keyword, 'format')
}

const shape = (r) => JSON.stringify({ valid: r.valid, errors: Array.from(r.errors || [], (e) => [e.keyword, e.instancePath, e.schemaPath, e.message]) })
let schemas = 0
let asked = 0
let onePass = 0
for (const [format, [good, bad]] of Object.entries(FORMATS)) {
  for (const outer of OUTER) {
    for (const inner of INNER) {
      for (const typed of [true, false]) {
        const leaf = typed ? { format, type: 'string' } : { format }
        const schema = { properties: { [outer]: { properties: { [inner]: leaf } } } }
        schemas++
        const interp = new Validator(schema, { engine: 'interpreter' })
        const cold = new Validator(schema)
        const warm = new Validator(schema)
        const docs = [{ [outer]: { [inner]: bad } }, { [outer]: { [inner]: good } }, { [outer]: { [inner]: 1 } }, { [outer]: {} }]
        for (let k = 0; k < 70; k++) for (const d of docs) warm.validate(d)
        // The one-pass function is what validate() reads its errors from: it
        // must be written, not declined to a placeholder.
        const combined = jc.compileToJSCombined(cold._schemaObj, VALID_RESULT, null, null, { runtimeShape: true, local: true })
        if (combined !== null) onePass++
        for (const d of docs) {
          const want = interp.validate(d)
          const where = JSON.stringify(schema) + ' on ' + JSON.stringify(d)
          assert.strictEqual(shape(cold.validate(d)), shape(want), 'validate ' + where)
          assert.strictEqual(shape(warm.validate(d)), shape(want), 'validate past the tier switch ' + where)
          assert.strictEqual(shape(new Validator(schema).validateJSON(JSON.stringify(d))), shape(want), 'validateJSON ' + where)
          assert.strictEqual(new Validator(schema).isValidObject(d), want.valid, 'isValidObject ' + where)
          if (combined !== null) assert.strictEqual(combined(d).valid, want.valid, 'the one-pass function ' + where)
          asked += 5
        }
      }
    }
  }
}
assert.strictEqual(onePass, schemas, 'the one-pass function is written for every case')
console.log(`test_format_check_schema_text: ${schemas} schemas, ${asked} answers agree with the interpreted engine, the one-pass function written for all`)
