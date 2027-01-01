'use strict'
// `unevaluatedProperties: false` beside a branch keyword, where no branch and
// nothing else evaluates a name: every own key is unevaluated. The verdict
// generator writes one walk for such a node, skipping the names and patterns
// that are evaluated, and with none of either the skip was `if()continue`,
// which does not parse. The compile failed and the schema was left to the
// interpreted engine, on 2.0.0-rc.10 as well: the answers were right and the
// generated code was never used. The walk is now written without the skip,
// so these schemas are answered by generated code and built as modules for
// the first time: the verdicts and the error lists are held to the
// interpreted engine, the list of a module built with `order: true` too.
const assert = require('node:assert')
const path = require('node:path')
const Module = require('node:module')
const { Validator } = require('..')
const build = require('../build.js')
const jc = require('../lib/js-compiler.js')

const generation = (() => { try { return require('../lib/compile-fn.js').compileFunction('return 1')() === 1 } catch { return false } })()
const SCHEMAS = [
  { unevaluatedProperties: false, anyOf: [{ type: 'object' }] },
  { unevaluatedProperties: false, oneOf: [{ minProperties: 0 }] },
  { unevaluatedProperties: false, if: { type: 'object' }, then: { maxProperties: 3 } },
  { type: 'object', unevaluatedProperties: false, allOf: [{ anyOf: [{}, { required: ['a'] }] }] },
  { properties: { x: { unevaluatedProperties: false, dependentSchemas: { a: { minProperties: 1 } } } } },
  { $defs: { n: { anyOf: [true] } }, $ref: '#/$defs/n', unevaluatedProperties: false },
  // Branches that fail, beside other checks of the same object.
  { type: 'object', unevaluatedProperties: false, anyOf: [{ minProperties: 2 }, { required: ['a'] }], maxProperties: 1 },
  { unevaluatedProperties: false, oneOf: [{ type: 'array' }, { type: 'object', maxProperties: 0 }] },
  { properties: { x: { unevaluatedProperties: false, if: { minProperties: 1 }, then: { required: ['b'] }, else: { type: 'object' } }, y: { type: 'integer' } }, required: ['y'] },
  { items: { unevaluatedProperties: false, anyOf: [{ type: 'string', minLength: 2 }, { type: 'object' }] } },
  { unevaluatedProperties: false, dependentSchemas: { a: { required: ['b'] } }, not: { type: 'array' } },
]
const DOCS = [{}, { a: 1 }, { a: 1, b: 2 }, [], 'x', null, { x: {} }, { x: { a: 1 } }, { x: { a: 1 }, y: 'n' }, { y: 1 }, [{}, { a: 1 }, 'x', 'long', 3], [[]], Object.create({ inherited: 1 })]
let asked = 0
let written = 0
let modules = 0
let n = 0
for (const schema of SCHEMAS) {
  const text = JSON.stringify(schema)
  const fresh = () => JSON.parse(text)
  const interp = new Validator(fresh(), { engine: 'interpreter' })
  const list = (r) => JSON.stringify([r.valid, Array.from(r.errors || [], (e) => [e.keyword, e.instancePath, e.schemaPath, e.message])])
  const want = DOCS.map((d) => interp.validate(d).valid)
  const wantList = DOCS.map((d) => list(interp.validate(d)))
  const check = (name, fn) => DOCS.forEach((d, i) => { assert.strictEqual(fn(d), want[i], `${name}: ${text} on ${JSON.stringify(d)}`); asked++ })
  const checkList = (name, fn) => DOCS.forEach((d, i) => { assert.strictEqual(list(fn(d)), wantList[i], `${name}: ${text} on ${JSON.stringify(d)}`); asked++ })
  const cold = new Validator(fresh())
  checkList('validate', (d) => cold.validate(d))
  const warm = new Validator(fresh())
  for (let k = 0; k < 80; k++) for (const d of DOCS) { warm.isValidObject(d); warm.validate(d) }
  check('isValidObject past the tier switch', (d) => warm.isValidObject(d))
  checkList('validate past the tier switch', (d) => warm.validate(d))
  // An inherited key has no JSON text: the prototype's document is left out.
  const texts = DOCS.filter((d) => d === null || typeof d !== 'object' || [Object.prototype, Array.prototype].includes(Object.getPrototypeOf(d)))
  const json = new Validator(fresh())
  for (let k = 0; k < 2; k++) for (const d of texts) { assert.strictEqual(list(json.validateJSON(JSON.stringify(d))), list(interp.validate(d)), `validateJSON: ${text} on ${JSON.stringify(d)}`); asked++ }
  if (!generation) continue
  const fn = jc.compileToJSCodegen(new Validator(fresh())._schemaObj, null, null)
  if (fn !== null) { written++; check('the verdict function', (d) => fn(d)) }
  const src = build.toStandaloneModule(fresh(), { format: 'cjs' })
  if (src !== null) {
    const m = new Module('nothing-evaluated' + n)
    m._compile(src, path.join(__dirname, '__nothing_evaluated' + (n++) + '.js'))
    check('the standalone module', (d) => m.exports.isValid(d))
    check('the standalone module, validate', (d) => m.exports.validate(d).valid)
    modules++
  }
  const ordered = build.toStandaloneModule(fresh(), { format: 'cjs', order: true })
  if (ordered !== null) {
    const m = new Module('nothing-evaluated-ordered' + n)
    m._compile(ordered, path.join(__dirname, '__nothing_evaluated' + (n++) + '.js'))
    checkList('the module built with order: true', (d) => m.exports.validate(d))
    modules++
  }
}
if (generation) assert.ok(written >= 3 && modules >= 6, 'the walk is written')
console.log(`test_unevaluated_nothing_evaluated: ${SCHEMAS.length} schemas, ${asked} answers agree with the interpreted engine, ${written} verdict functions and ${modules} modules written`)
