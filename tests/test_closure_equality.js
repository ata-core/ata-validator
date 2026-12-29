'use strict'

// The shapes the closure compiler answered until 2.0, where the code generator
// declined a schema and it did not. Over the official suite and SchemaStore
// they were three: a `dependentRequired` (or draft-07 `dependencies`) with an
// empty list, `additionalItems` with no `items` list beside it, and a
// `$dynamicRef` to a boolean definition. The generator writes the first two
// now, and the interpreted engine answers the third.
//
// The closure compiler once compared `enum`, `const` and `uniqueItems` values
// by a canonical string that wrote a string inside an array without quotes, so
// ["a", "b"] and ["a,string:b"] were one item. Those rows stay, on the engine
// that answers them now: every answer is held to the interpreted engine, and
// the JSON ones to the value they must have.

const assert = require('assert')
const { Validator } = require('..')
const jc = require('../lib/js-compiler.js')

assert.strictEqual(jc.compileToJS, undefined, 'the closure compiler is gone')
let checked = 0
let uniq = 0

const VALID = Object.freeze({ valid: true, errors: Object.freeze([]) })
// Every call as a first call and later, and the three generators where they
// take the schema. `wants`: the engine that must answer, null for either.
function agree (label, schema, data, want, wants = 'codegen') {
  const s = () => ({ ...JSON.parse(JSON.stringify(schema)), title: 'n' + uniq++ })
  const interp = new Validator(s(), { engine: 'interpreter' }).validate(data).valid
  if (want !== undefined) assert.strictEqual(interp, want, `${label}: the interpreted engine said ${interp}`)
  const v = new Validator(s())
  if (wants !== null) assert.strictEqual(v.engine(), wants, `${label}: the engine`)
  const text = JSON.stringify(data)
  const json = JSON.stringify(JSON.parse(text)) === text && interp === new Validator(s(), { engine: 'interpreter' }).validate(JSON.parse(text)).valid
  const got = [
    ['validate', v.validate(data).valid], ['isValidObject', v.isValidObject(data)],
    ['validate, first call', new Validator(s()).validate(data).valid], ['isValidObject, first call', new Validator(s()).isValidObject(data)],
    ['abortEarly', new Validator(s(), { abortEarly: true }).validate(data).valid],
  ]
  if (json) got.push(['validateJSON', v.validateJSON(text).valid], ['isValidJSON', v.isValidJSON(text)])
  const n = new Validator(s()); n.validate(null)
  const cg = jc.compileToJSCodegen(n._schemaObj, null)
  assert.strictEqual(cg !== null, v.engine() === 'codegen', `${label}: the verdict generator`)
  if (cg) got.push(['compileToJSCodegen', cg(data)])
  const one = jc.compileToJSCombined(n._schemaObj, VALID, null, null, { runtimeShape: true })
  if (one) got.push(['compileToJSCombined', one(data).valid])
  const err = jc.compileToJSCodegenWithErrors(n._schemaObj, null, null, { runtimeShape: true })
  if (err) got.push(['compileToJSCodegenWithErrors', err(data, true).valid])
  for (const [where, x] of got) { assert.strictEqual(x, interp, `${label}: ${where} said ${x}, the interpreted engine ${interp}`); checked++ }
}

// From JSON: strings that spell the canonical form of other items.
const EMPTY = { dependentRequired: { zzz: [] } }
const pairs = [
  [['a', 'b'], ['a,string:b'], false],
  [{ a: 'x', b: 'y' }, { a: 'x,"b":string:y' }, false],
  [['1'], [1], false],
  [[true], ['true'], false],
  [{ a: null }, { a: 'null' }, false],
  [[''], [], false],
  [{ b: 2, a: 1 }, { a: 1, b: 2 }, true],
  [[-0], [0], true],
]
for (const [x, y, equal] of pairs) {
  agree(`uniqueItems ${JSON.stringify([x, y])}`, { uniqueItems: true, ...EMPTY }, [x, y], !equal)
  agree(`uniqueItems ${JSON.stringify([y, x])}`, { uniqueItems: true, ...EMPTY }, [y, x], !equal)
  agree(`const ${JSON.stringify(x)} on ${JSON.stringify(y)}`, { const: x, ...EMPTY }, y, equal)
  agree(`enum [${JSON.stringify(x)}] on ${JSON.stringify(y)}`, { enum: [x, 'zz'], ...EMPTY }, y, equal)
}
// In-process values: the interpreted engine's answer, whatever it is.
const odd = [[1, , 2], [1, undefined, 2], [1, null, 2], [1, NaN, 2], [,], [undefined], [], [NaN], { a: 1, b: undefined }]
for (const x of [[1, null, 2], [], [null], { a: 1 }]) {
  for (const y of odd) {
    agree(`const ${JSON.stringify(x)} on an in-process value`, { const: x, ...EMPTY }, y)
    agree('enum on an in-process value', { enum: [x], ...EMPTY }, y)
  }
}
for (const a of odd) for (const b of odd) agree('uniqueItems on in-process values', { uniqueItems: true, ...EMPTY }, [a, b])

const PLAIN = new Set(['root', 'property', 'item'])
// An empty list asks for nothing, and a list beside it is still asked for.
const D7 = 'http://json-schema.org/draft-07/schema#'
for (const [name, at] of Object.entries({ root: (s) => s, property: (s) => ({ properties: { p: s } }), item: (s) => ({ items: s }), definition: (s) => ({ $ref: '#/$defs/h', $defs: { h: s } }), not: (s) => ({ not: { not: s } }), branch: (s) => ({ anyOf: [s, { type: 'null' }] }) })) {
  const put = (d) => name === 'property' ? { p: d } : name === 'item' ? [d] : d
  for (const extra of [{}, { type: 'object' }]) {
    agree(`${name}, empty beside a list`, at({ ...extra, dependentRequired: { bar: [], a: ['b'] } }), put({ a: 1, bar: 1 }), false)
    agree(`${name}, empty beside a list`, at({ ...extra, dependentRequired: { bar: [], a: ['b'] } }), put({ a: 1, b: 1, bar: 1 }), true)
    // Behind a reference, a not or a branch a schema that checks nothing
    // writes nothing, which the generators do not take for an answer.
    agree(`${name}, empty alone`, at({ ...extra, dependentRequired: { bar: [] } }), put({ bar: 1 }), true, PLAIN.has(name) ? 'codegen' : null)
  }
  agree(`${name}, additionalItems alone`, at({ additionalItems: false }), put([1, 'a', null]), true, PLAIN.has(name) ? 'codegen' : null)
  agree(`${name}, additionalItems beside items`, at({ items: { type: 'string' }, additionalItems: false }), put(['a', 'b']), true)
  agree(`${name}, additionalItems beside items`, at({ items: { type: 'string' }, additionalItems: false }), put(['a', 1]), false)
}
// Nothing that passes everything is taken for nothing to check.
agree('not of additionalItems alone', { not: { additionalItems: false } }, [1], false, null)
agree('not of an empty list', { not: { dependentRequired: { bar: [] } } }, {}, false, null)
agree('oneOf of two that pass', { oneOf: [{ additionalItems: false }, { dependentRequired: { bar: [] } }] }, [1], false, null)
for (const $schema of [D7, 'http://json-schema.org/draft-06/schema#', 'http://json-schema.org/draft-04/schema#']) {
  agree(`${$schema}: alone`, { $schema, additionalItems: { type: 'null' } }, [1], true)
  agree(`${$schema}: beside an items list`, { $schema, items: [{}], additionalItems: { type: 'null' } }, [1, 2], false)
  agree(`${$schema}: beside an items list`, { $schema, items: [{}], additionalItems: { type: 'null' } }, [1, null], true)
  agree(`${$schema}: beside one items schema`, { $schema, items: {}, additionalItems: false }, [1, 2], true)
  if (!$schema.includes('04')) agree(`${$schema}: dependencies`, { $schema, dependencies: { bar: [], a: ['b'] } }, { a: 1 }, false)
  agree(`${$schema}: dependencies`, { $schema, dependencies: { a: ['b'] } }, { a: 1 }, false)
}
const TF = { $defs: { t: true, f: false }, properties: { t: { $dynamicRef: '#/$defs/t' }, f: { $dynamicRef: '#/$defs/f' } } }
agree('$dynamicRef to true', TF, { t: 1 }, true, 'interpreter')
agree('$dynamicRef to false', TF, { f: 1 }, false, 'interpreter')

console.log(`ok: the shapes the closure compiler answered, on the engines that answer them now (${checked} answers)`)
