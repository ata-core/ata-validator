'use strict'
// A definition that a branch refers to is written by the error generator as
// a function of its own (`_defE<n>`). With `unevaluatedProperties: false` or
// `unevaluatedItems: false` on a node whose evaluated names depend on its
// branches, that generator had only the static form and declined, and with
// it the whole one-pass function: a standalone module then reported a
// placeholder error.
//
//   { "properties": { "a": { "$ref": "#/$defs/root" } },
//     "$defs": { "root": { "unevaluatedProperties": false,
//       "anyOf": [ { "properties": { "a": { "$ref": "#/$defs/root" } } } ] } } }
//     on {"a":{"a":{"b":1}}}
//
// 2.0.0-rc.10 answered this one with the right errors for another reason: the
// error code called the verdict's function for the definition, which pushed
// no error at all (fixed since, tests/test_error_code_reaches_its_own_functions.js).
// The node is now written with the run-time form the one-pass generator has.
// Each schema below is held to the interpreted engine: the one-pass function
// is written, and it and the module report the same errors, in the order of
// their own walk.
const assert = require('node:assert')
const path = require('node:path')
const Module = require('node:module')
const { Validator } = require('..')
const build = require('../build.js')
const jc = require('../lib/js-compiler.js')
const { VALID_RESULT } = require('../lib/validator-core.js')._internals

const R = { $ref: '#/$defs/root' }
const ROOTS = [
  { unevaluatedProperties: false, anyOf: [{ properties: { a: R } }] },
  { unevaluatedProperties: false, anyOf: [{ properties: { a: R } }, { properties: { c: { type: 'integer' } }, required: ['c'] }] },
  { unevaluatedProperties: false, oneOf: [{ properties: { a: R }, required: ['a'] }, { properties: { c: { type: 'integer' } }, required: ['c'] }] },
  { unevaluatedProperties: false, properties: { a: R }, if: { required: ['c'] }, then: { properties: { c: { type: 'integer' } } }, else: { properties: { d: { type: 'string' } } } },
  { unevaluatedProperties: false, allOf: [{ properties: { a: R } }], dependentSchemas: { c: { properties: { c: { type: 'integer' }, d: {} } } } },
  { type: 'object', unevaluatedProperties: false, properties: { a: R }, anyOf: [{ patternProperties: { '^c': { type: 'integer' } } }, { required: ['d'], properties: { d: { type: 'string' } } }] },
  { unevaluatedItems: false, anyOf: [{ prefixItems: [R] }, { prefixItems: [{ type: 'integer' }, { type: 'integer' }], minItems: 2 }] },
  { unevaluatedItems: false, oneOf: [{ prefixItems: [{ type: 'array', items: R }] }, { prefixItems: [{ type: 'integer' }, true], minItems: 2 }] },
]
const WRAPS = [
  (root) => ({ properties: { a: R }, $defs: { root } }),
  (root) => ({ anyOf: [{ type: 'string' }, R], $defs: { root } }),
  (root) => ({ type: 'object', additionalProperties: { oneOf: [R, { type: 'integer' }] }, $defs: { root } }),
  (root) => ({ items: R, properties: { a: { anyOf: [R, { const: 0 }] } }, $defs: { root } }),
]
const LEAVES = [{}, { b: 1 }, { c: 1 }, { c: 'x' }, { d: 'x' }, { c: 1, d: 'x' }, { d: 1 }, [], [1], [1, 2], [1, 2, 3], [[]], [[[1, 2]]], 1, 'x', null]
const shape = (r) => JSON.stringify({ valid: r.valid, errors: Array.from(r.errors || [], (e) => [e.keyword, e.instancePath, e.schemaPath, e.message]) })
const sorted = (r) => JSON.stringify({ valid: r.valid, errors: Array.from(r.errors || [], (e) => JSON.stringify([e.keyword, e.instancePath, e.schemaPath, e.message])).sort() })
const PLACE = new Set(['__abort_early__', 'validation'])

// The report.
{
  const schema = WRAPS[0](ROOTS[0])
  const onePass = jc.compileToJSCombined(new Validator(schema)._schemaObj, VALID_RESULT, null, null, { runtimeShape: true, local: true })
  assert.notStrictEqual(onePass, null, 'the one-pass function is written')
  const want = new Validator(schema, { engine: 'interpreter' }).validate({ a: { a: { b: 1 } } })
  assert.deepStrictEqual(want.errors.map((e) => e.keyword), ['unevaluatedProperties', 'anyOf'])
  assert.strictEqual(shape(onePass({ a: { a: { b: 1 } } })), shape(want))
  const m = new Module('uneval')
  m._compile(build.toStandaloneModule(JSON.parse(JSON.stringify(schema)), { format: 'cjs' }), path.join(__dirname, '__uneval.js'))
  assert.strictEqual(shape(m.exports.validate({ a: { a: { b: 1 } } })), shape(want))
}

let schemas = 0
let asked = 0
let written = 0
let n = 0
for (const root of ROOTS) {
  for (const wrap of WRAPS) {
    const text = JSON.stringify(wrap(root))
    const fresh = () => JSON.parse(text)
    schemas++
    const interp = new Validator(fresh(), { engine: 'interpreter' })
    const cold = new Validator(fresh())
    const onePass = jc.compileToJSCombined(new Validator(fresh())._schemaObj, VALID_RESULT, null, null, { runtimeShape: true, local: true })
    if (onePass !== null) written++
    const m = new Module('uneval' + n)
    m._compile(build.toStandaloneModule(fresh(), { format: 'cjs' }), path.join(__dirname, '__uneval' + (n++) + '.js'))
    const docs = []
    for (const x of LEAVES) docs.push(x, { a: x }, { a: { a: x } }, { a: { a: x, c: 1 } }, { k: x }, [x], [[x], x], { a: [x], d: 'x' })
    for (const d of docs) {
      const want = interp.validate(d)
      const where = text + ' on ' + JSON.stringify(d)
      assert.strictEqual(shape(cold.validate(d)), shape(want), 'validate ' + where)
      // The one-pass function and the module list their errors as they walk;
      // validate() puts them in the interpreted engine's order.
      if (onePass !== null) assert.strictEqual(sorted(onePass(d)), sorted(want), 'the one-pass function ' + where)
      const got = m.exports.validate(d)
      assert.strictEqual(got.valid, want.valid, 'the standalone module ' + where)
      assert.ok(!got.errors.some((e) => PLACE.has(e.keyword)), 'the standalone module reports a placeholder: ' + where)
      assert.strictEqual(sorted(got), sorted(want), 'the standalone module ' + where)
      asked += 3
    }
  }
}
assert.strictEqual(written, schemas, 'the one-pass function is written for every schema')

// A module asked for the runtime's order (`order: true`, `plainErrors: true`)
// hands its list out as the program left it, and the errors a definition's
// function records come in the order of its walk. With the node above
// written, such a module listed `type` ahead of the `not` the interpreted
// engine reports first (read from SchemaStore's yamllint, reduced below, on
// the document 1). It keeps the decline: its list is the interpreted
// engine's, in order, or the one placeholder error.
const ORDERED = [
  [{ $ref: '#/$defs/ignorable', $defs: { ignorable: { type: 'object', properties: { ignore: { anyOf: [{ type: 'string' }, { type: 'array' }] }, 'ignore-from-file': { anyOf: [{ type: 'string' }, { type: 'array' }], items: { type: 'string' } } }, not: {} }, rule: {} }, type: 'object', properties: { rules: { properties: { truthy: { oneOf: [{ $ref: '#/$defs/rule', unevaluatedProperties: false }] } } } } }, [1, 'x', null, [], {}, { ignore: 1 }, { rules: 1 }, { rules: { truthy: 1 } }, { ignore: 'a', 'ignore-from-file': [1] }]],
]
for (const root of ROOTS) for (const wrap of WRAPS) { const docs = []; for (const x of LEAVES) docs.push(x, { a: x }, { a: { a: x } }, { a: { a: x, c: 1 } }, [x], { a: [x], d: 'x' }); ORDERED.push([wrap(root), docs]) }
let ordered = 0
let inOrder = 0
for (const [schema, docs] of ORDERED) {
  const text = JSON.stringify(schema)
  const interp = new Validator(JSON.parse(text), { engine: 'interpreter' })
  for (const opts of [{ order: true }, { plainErrors: true }]) {
    const m = new Module('unevalOrd' + n)
    m._compile(build.toStandaloneModule(JSON.parse(text), { format: 'cjs', ...opts }), path.join(__dirname, '__unevalOrd' + (n++) + '.js'))
    for (const d of docs) {
      const want = interp.validate(d)
      const got = m.exports.validate(d)
      const where = text + ' with ' + JSON.stringify(opts) + ' on ' + JSON.stringify(d)
      assert.strictEqual(got.valid, want.valid, 'the ordered module ' + where)
      ordered++
      if (got.valid || (got.errors.length === 1 && PLACE.has(got.errors[0].keyword))) continue
      const places = (r) => JSON.stringify(Array.from(r.errors, (e) => [e.keyword, e.instancePath, e.schemaPath]))
      assert.strictEqual(places(got), places(want), 'the ordered module lists its errors in another order: ' + where)
      inOrder++
    }
  }
}
console.log(`test_unevaluated_in_definition_errors: ${schemas} schemas, ${asked} answers agree with the interpreted engine, the one-pass function written for all; ${ordered} answers of ${ORDERED.length} ordered modules, ${inOrder} lists in the interpreted engine's order and the rest valid or the placeholder`)
