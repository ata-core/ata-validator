'use strict'
// The error generators push a block's lines one by one and join them with
// `;`. An `else{` after a block's `}` is a line of its own (the else of an
// `if` keyword, of a type check), and joined that way it read `};else{`,
// which does not parse:
//
//   { "anyOf": [ { "type": "object", "properties": { "x": { "if": { "type": "string" },
//       "then": { "minLength": 2 }, "else": { "type": "object" } } }, "required": ["x"] },
//     { "type": "object", "properties": { "b": { "type": "integer" } }, "required": ["b"] } ] }
//     on {"x":"a"}: the error function was declined ("Unexpected token
//     'else'"), and a standalone module reported a placeholder error.
//
// The lines are now joined by one helper that writes no `;` before an `else`
// (joinLines in lib/js-compiler-errors.js). Each schema below puts an
// if/then/else, or a typed check with an else, inside a branch of an anyOf or
// a oneOf, a not, a contains or an item: both error functions are written,
// and they and the module report what the interpreted engine reports.
const assert = require('node:assert')
const path = require('node:path')
const Module = require('node:module')
const { Validator } = require('..')
const build = require('../build.js')
const jc = require('../lib/js-compiler.js')
const { VALID_RESULT } = require('../lib/validator-core.js')._internals

const CONDS = [
  { if: { type: 'string' }, then: { minLength: 2 }, else: { type: 'object' } },
  { if: { type: 'string' }, else: { type: 'object' } },
  { if: { type: 'string' }, then: { minLength: 2 } },
  { if: { required: ['k'] }, then: { properties: { k: { type: 'integer' } } }, else: { if: { type: 'string' }, then: { maxLength: 1 }, else: { type: ['object', 'null'] } } },
  { type: ['string', 'object'], minLength: 2, required: ['k'] },
  { if: { type: 'string' }, then: { format: 'date' }, else: { enum: [1, { k: 1 }] } },
]
const WRAPS = [
  (c) => ({ anyOf: [{ type: 'object', properties: { x: c }, required: ['x'] }, { type: 'object', properties: { b: { type: 'integer' } }, required: ['b'] }] }),
  (c) => ({ oneOf: [{ type: 'object', properties: { x: c }, required: ['x'] }, { type: 'object', properties: { b: { type: 'integer' } }, required: ['b'] }] }),
  (c) => ({ anyOf: [c, { type: 'integer' }] }),
  (c) => ({ properties: { x: { anyOf: [{ items: c }, { type: 'boolean' }] } } }),
  (c) => ({ type: 'object', properties: { x: { oneOf: [c, { const: 0 }] } }, additionalProperties: c }),
  (c) => ({ allOf: [{ anyOf: [{ properties: { x: c } }, { required: ['zz'] }] }], if: { required: ['x'] }, then: { properties: { x: c } }, else: { not: c } }),
]
const VALUES = ['a', 'ab', '2024-01-01', {}, { k: 1 }, { k: 'a' }, 1, 0, null, true, ['a', {}], [1]]
const shape = (r) => JSON.stringify({ valid: r.valid, errors: Array.from(r.errors || [], (e) => [e.keyword, e.instancePath, e.schemaPath, e.message]) })

// The report.
{
  const schema = WRAPS[0](CONDS[0])
  const v = new Validator(schema)
  assert.notStrictEqual(jc.compileToJSCodegenWithErrors(v._schemaObj, null, null), null, 'the error function is written')
  const m = new Module('join')
  m._compile(build.toStandaloneModule(JSON.parse(JSON.stringify(schema)), { format: 'cjs' }), path.join(__dirname, '__join.js'))
  const r = m.exports.validate({ x: 'a' })
  assert.strictEqual(r.valid, false)
  assert.deepStrictEqual(r.errors.map((e) => e.keyword), ['anyOf'])
}

let schemas = 0
let asked = 0
let n = 0
for (const cond of CONDS) {
  for (const wrap of WRAPS) {
    const text = JSON.stringify(wrap(cond))
    const fresh = () => JSON.parse(text)
    schemas++
    const interp = new Validator(fresh(), { engine: 'interpreter' })
    const so = new Validator(fresh())._schemaObj
    const errFn = jc.compileToJSCodegenWithErrors(so, null, null)
    const onePass = jc.compileToJSCombined(so, VALID_RESULT, null, null, { runtimeShape: true, local: true })
    assert.notStrictEqual(errFn, null, 'the error function is written: ' + text)
    assert.notStrictEqual(onePass, null, 'the one-pass function is written: ' + text)
    const m = new Module('join' + n)
    m._compile(build.toStandaloneModule(fresh(), { format: 'cjs', order: true }), path.join(__dirname, '__join' + (n++) + '.js'))
    const cold = new Validator(fresh())
    const docs = []
    for (const x of VALUES) docs.push(x, { x }, { x, b: 1 }, { x: [x] }, { y: x })
    for (const d of docs) {
      const want = interp.validate(d)
      const where = text + ' on ' + JSON.stringify(d)
      assert.strictEqual(shape(cold.validate(d)), shape(want), 'validate ' + where)
      assert.strictEqual(errFn(d).valid, want.valid, 'the error function ' + where)
      assert.strictEqual(onePass(d).valid, want.valid, 'the one-pass function ' + where)
      assert.strictEqual(shape(m.exports.validate(d)), shape(want), 'the standalone module in order ' + where)
      asked += 4
    }
  }
}
console.log(`test_branch_lines_join: ${schemas} schemas, ${asked} answers agree with the interpreted engine, both error functions written for all`)
