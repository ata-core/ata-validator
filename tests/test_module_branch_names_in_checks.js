'use strict'
// Run-time unevaluatedProperties beside an anyOf or a oneOf reads the names
// each branch evaluates from a list the verdict generator binds as a closure
// value (`_bk<n>`). Inside a `not`, an `if` or a `contains` that verdict code
// is part of the error program, whose closure values a standalone module
// does not carry: patterns and name sets were written out as declarations,
// these lists were not.
//
//   { "properties": { "x": { "not": { "items": { "properties": { "id": {
//       "properties": { "k2": {} }, "required": ["k2"], "additionalProperties": false,
//       "unevaluatedProperties": false, "anyOf": [ {} ] } } } } } } }
//     on {"x":[{"id":1}]}: the module threw "_bk8 is not defined" (also on
//     2.0.0-rc.10)
//
// The lists are now declarations too. Each schema below puts such a node in a
// check the error program runs as a verdict, and the module is held to the
// interpreted engine on every document.
const assert = require('node:assert')
const path = require('node:path')
const Module = require('node:module')
const { Validator } = require('..')
const build = require('../build.js')

const NODES = [
  { properties: { k2: {} }, required: ['k2'], additionalProperties: false, unevaluatedProperties: false, anyOf: [{}] },
  { unevaluatedProperties: false, anyOf: [{ properties: { a: { type: 'integer' } }, required: ['a'] }, { properties: { b: {} }, required: ['b'] }] },
  { unevaluatedProperties: false, oneOf: [{ properties: { a: { type: 'integer' } }, required: ['a'] }, { properties: { b: {} }, required: ['b'] }] },
  { type: 'object', unevaluatedProperties: { type: 'string' }, anyOf: [{ properties: { a: {} }, required: ['a'] }, { patternProperties: { '^b': {} }, minProperties: 2 }] },
]
const WRAPS = [
  (n) => ({ properties: { x: { not: { items: { properties: { id: n } } } } } }),
  (n) => ({ properties: { x: { not: n } } }),
  (n) => ({ if: { properties: { x: n }, required: ['x'] }, then: { required: ['t'] }, else: { required: ['e'] } }),
  (n) => ({ properties: { x: { contains: n, minContains: 2 } } }),
  (n) => ({ anyOf: [{ properties: { x: { not: n } }, required: ['x'] }, { type: 'array', contains: n }] }),
]
const LEAVES = [1, {}, { k2: 1 }, { a: 1 }, { a: 'x' }, { b: 1 }, { a: 1, b: 1 }, { a: 1, c: 1 }, { b: 1, bb: 'x' }, { c: 'x', a: 1 }]
const sorted = (r) => JSON.stringify({ valid: r.valid, errors: Array.from(r.errors || [], (e) => JSON.stringify([e.keyword, e.instancePath, e.schemaPath, e.message])).sort() })

let schemas = 0
let asked = 0
let n = 0
for (const node of NODES) {
  for (const wrap of WRAPS) {
    const text = JSON.stringify(wrap(node))
    schemas++
    const interp = new Validator(JSON.parse(text), { engine: 'interpreter' })
    const cold = new Validator(JSON.parse(text))
    const mods = [false, true].map((order) => {
      const m = new Module('names' + n)
      m._compile(build.toStandaloneModule(JSON.parse(text), { format: 'cjs', order }), path.join(__dirname, '__names' + (n++) + '.js'))
      return m.exports
    })
    const docs = []
    for (const v of LEAVES) docs.push(v, { x: v }, { x: [v] }, { x: [{ id: v }] }, { x: [v, v], t: 1 }, [v], { x: v, e: 1 })
    for (const d of docs) {
      const want = interp.validate(d)
      const where = text + ' on ' + JSON.stringify(d)
      assert.strictEqual(sorted(cold.validate(d)), sorted(want), 'validate ' + where)
      for (const m of mods) {
        let got
        try { got = m.validate(d) } catch (e) { assert.fail('the standalone module threw ' + e.message + ': ' + where) }
        assert.strictEqual(sorted(got), sorted(want), 'the standalone module ' + where)
        assert.strictEqual(m.isValid(d), want.valid, 'the standalone module verdict ' + where)
        asked += 2
      }
      asked++
    }
  }
}
console.log(`test_module_branch_names_in_checks: ${schemas} schemas, ${asked} answers agree with the interpreted engine and no module throws`)
