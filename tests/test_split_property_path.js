'use strict'
// The one-pass error function moves the checks of a large property schema
// into a function of their own (emitPropFnC in lib/js-compiler-errors.js).
// In a program whose errors are read, a path with indexes in it is kept by
// index, and the function takes the indexes and writes the path itself. The
// path it wrote was the caller's expression, and for a guarded value that is
// a local the caller put together once (`_iq<n>`): the function named a
// variable it does not have, and its first error threw "_iq24 is not
// defined" ("_ip24" on 2.0.0-rc.10).
//
// It takes a path of twelve characters or more to be kept by index, and a
// shorter one at the guard to be a local: `/0/g` there, `/0/g/pppppp` at the
// property.
//
// The path is now written from its texts and indexes. Each schema below has
// a property that is split because the function has grown past its budget,
// under a guarded property of an item, and the one-pass function in each of
// its forms is held to the interpreted engine: same verdict, same errors at
// the same paths.
const assert = require('node:assert')
const { Validator } = require('..')
const jc = require('../lib/js-compiler.js')
const { VALID_RESULT } = require('../lib/validator-core.js')._internals

// Enough inline code before the property to pass the budget, from a schema
// small enough that the object holding it is not split itself.
const filler = {}
for (let i = 0; i < 22; i++) filler['u' + i] = { format: ['uri-template', 'email', 'ipv6'][i % 3], type: 'string' }
const SPLIT = [
  { oneOf: [{ type: 'array', items: { type: 'string', format: 'regex' }, maxItems: 1, uniqueItems: true }, { anyOf: [{ type: 'string', format: 'duration' }, { format: 'ipv4', minLength: 2, type: 'string' }, { type: 'integer', minimum: 3, maximum: 9, multipleOf: 3 }] }] },
  { type: 'object', properties: { q: { enum: ['name-1', 'name-2', 'name-3'] }, r: { type: 'array', items: { type: 'integer', minimum: 0 } }, w: { type: 'string', minLength: 2, maxLength: 5, pattern: '^n' } }, required: ['q'] },
  { anyOf: [{ type: 'string', enum: ['name-1', 'name-2'] }, { type: 'array', items: { type: 'array', items: { const: 'name-1' }, minItems: 1 }, minItems: 1 }, { type: 'object', required: ['zz'], properties: { zz: { type: 'null' } } }] },
]
const WRAPS = [
  (big) => ({ items: { properties: { g: { if: { type: 'string' }, then: { minLength: 2 }, else: { properties: { ...filler, pppppp: big } } } } } }),
  (big) => ({ items: { type: 'object', properties: { g: { type: 'object', properties: { ...filler, pppppp: big }, required: ['pppppp'] } } } }),
  (big) => ({ properties: { l: { items: { items: { properties: { g: { properties: { ...filler, pppppp: big } } } } } } } }),
  (big) => ({ items: { properties: { g: { properties: { ...filler, h: { properties: { pppppp: big, t: { type: 'null' } } } } } } } }),
]
const VALUES = [['('], ['a+', 1], ['a', 'a'], 1, 6, 'zz', 'P1D', 'name-2', { q: 'zz' }, { q: 'name-3', r: [1, 'x'], w: 'x' }, {}, [[1]], [['name-1']], null]
const sorted = (r) => JSON.stringify({ valid: r.valid, errors: Array.from(r.errors || [], (e) => JSON.stringify([e.keyword, e.instancePath, e.schemaPath, e.message])).sort() })
const shape = (r) => JSON.stringify({ valid: r.valid, errors: Array.from(r.errors || [], (e) => [e.keyword, e.instancePath, e.schemaPath, e.message]) })

// The schema of the report, reduced: "_def0_d" is guarded and its path is a
// local, the checks before "_p" pass the budget, and "_p" is split.
{
  const text = "{\"items\":{\"properties\":{\"_e)\":{\"items\":{\"additionalProperties\":{\"type\":\"string\"}}},\"_def0_d\":{\"if\":{\"type\":\"string\"},\"then\":{\"properties\":{\"k2\":{\"if\":true,\"then\":{\"format\":\"uri-template\",\"type\":\"string\"},\"else\":{\"uniqueItems\":true}},\"constructor\":{\"properties\":{\"id\":{\"items\":{\"type\":\"number\"}},\"a/b\":{\"type\":\"string\",\"pattern\":\"b$\"},\"_iq3\":{\"format\":\"date\",\"type\":\"string\"}},\"additionalProperties\":{\"format\":\"ipv4\",\"type\":\"string\"}},\"b\":{\"properties\":{\"_r\":{\"type\":\"string\"}},\"required\":[\"_r\"]}}},\"else\":{\"properties\":{\"(_e\":{\"items\":{\"type\":\"array\",\"items\":{\"type\":\"null\"}},\"uniqueItems\":true},\"_p\":{\"oneOf\":[{\"items\":{\"format\":\"regex\",\"type\":\"string\"},\"uniqueItems\":true},{\"anyOf\":[{\"format\":\"duration\",\"type\":\"string\"},{\"format\":\"ipv4\",\"minLength\":2},true]}]}}}}}}}"
  const docs = [[{ _def0_d: { '(_e': [], _p: ['xxxxx'] } }, { '_e)': null, _def0_d: 'a+' }], [{ _def0_d: { _p: ['(', '('] } }], [{ _def0_d: { _p: 'P1D', '(_e': [[1]] } }, { _def0_d: { _p: 1 } }], [{ _def0_d: { k2: 1 } }]]
  const interp = new Validator(JSON.parse(text), { engine: 'interpreter' })
  const so = new Validator(JSON.parse(text))._schemaObj
  let failing = 0
  for (const o of [{}, { read: true }, { rich: true }]) {
    const fn = jc.compileToJSCombined(so, VALID_RESULT, null, null, { runtimeShape: true, local: true, ...o })
    assert.notStrictEqual(fn, null)
    for (const d of docs) {
      const want = interp.validate(d)
      if (!want.valid) failing++
      assert.strictEqual(sorted(fn(d)), sorted(want), JSON.stringify(o) + ' on ' + JSON.stringify(d))
    }
  }
  assert.ok(failing >= 6)
  // What reaches that function from outside: validate() with richErrors
  // off, which threw at its second call.
  for (const o of [{ richErrors: false }, { richErrors: false, allErrors: true }, {}]) {
    const v = new Validator(JSON.parse(text), o)
    for (let k = 0; k < 200; k++) for (const d of docs) assert.strictEqual(v.validate(d).valid, interp.validate(d).valid)
  }
}

let schemas = 0
let asked = 0
for (const big of SPLIT) {
  for (const wrap of WRAPS) {
    const text = JSON.stringify(wrap(big))
    schemas++
    const interp = new Validator(JSON.parse(text), { engine: 'interpreter' })
    const cold = new Validator(JSON.parse(text))
    const so = new Validator(JSON.parse(text))._schemaObj
    const forms = [['', {}], [' with read', { read: true }], [' with rich', { rich: true }]].map(([name, o]) => [name, jc.compileToJSCombined(so, VALID_RESULT, null, null, { runtimeShape: true, local: true, ...o })])
    for (const [name, fn] of forms) assert.notStrictEqual(fn, null, 'the one-pass function' + name + ' is written: ' + text.slice(0, 200))
    const docs = []
    for (const p of VALUES) {
      const g = { p, s: 1, h: { p, t: 1 } }
      docs.push([{ g }], [{ g: 'a' }, { g }, { g }], [{}, { g: { s: 'x', pppppp: 5 } }], { l: [[{ g }], [{ g }, { g }]] }, [{ g: { ...g, u0: 'a{', u1: 'x', u2: 'zz' } }], [{ g: { h: { pppppp: p } } }])
    }
    for (const d of docs) {
      const want = interp.validate(d)
      const where = text.slice(0, 200) + ' on ' + JSON.stringify(d).slice(0, 300)
      assert.strictEqual(shape(cold.validate(d)), shape(want), 'validate ' + where)
      for (const [name, fn] of forms) {
        let got
        try { got = fn(d) } catch (e) { assert.fail('the one-pass function' + name + ' threw ' + e.message + ': ' + where) }
        // The errors of the read form are made when they are read.
        assert.strictEqual(sorted(got), sorted(want), 'the one-pass function' + name + ' ' + where)
        asked++
      }
      asked++
    }
  }
}
console.log(`test_split_property_path: ${schemas} schemas, ${asked} answers agree with the interpreted engine and nothing throws`)
