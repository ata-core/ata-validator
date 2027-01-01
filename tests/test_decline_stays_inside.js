'use strict'
// A generator that cannot write a schema gives up by throwing a marker of its
// own, and the compile is declined: the interpreted engine answers. The
// marker was caught around the walk of the schema and not around the steps
// after it, so a step that gave up there threw `Symbol(ata.decline)` out of
// validate(), bundleStandalone() and bundleCompact(), read from runs on this
// branch before the schema's text was taken out of those steps' way.
//
// No such step is known to give up now, so this makes one: the function that
// turns a schema's text back (lib/schema-text.js) is read by the steps after
// the walk, and here it gives up for any text that holds one marked name.
// Held: the three generator entry points return null or a function, every
// method of a Validator answers as the interpreted engine, a module writer
// returns a module, null or an Error, and the marker reaches no caller.
const assert = require('node:assert')
const path = require('node:path')
const Module = require('node:module')

// Before the library loads, so every module takes this function.
const st = require('../lib/schema-text.js')
const MARK = 'gives_up_here'
const turnBack = st.plain
let gaveUp = 0
st.plain = (text) => {
  if (typeof text === 'string' && turnBack(text).includes(MARK)) { gaveUp++; throw st.DECLINE }
  return turnBack(text)
}

const { Validator } = require('..')
const build = require('../build.js')
const jc = require('../lib/js-compiler.js')
const { VALID_RESULT } = require('../lib/validator-core.js')._internals

const SCHEMAS = [
  { type: 'object', properties: { [MARK]: { type: 'string', pattern: '^a+$' }, n: { type: 'integer' } }, required: [MARK] },
  { anyOf: [{ type: 'array' }, { type: 'object', properties: { a: { $ref: '#' }, [MARK]: { type: 'string', format: 'ipv4' } } }] },
  { properties: { k: { enum: [MARK, 1] }, m: { type: 'number', multipleOf: 0.5 } }, unevaluatedProperties: false, oneOf: [{ required: ['k'] }, { required: ['m'] }] },
  { $defs: { d: { properties: { [MARK]: { $ref: '#/$defs/d' }, v: { const: MARK } } } }, $ref: '#/$defs/d' },
  { type: 'object', patternProperties: { ['^' + MARK]: { type: 'integer' } }, additionalProperties: false },
]
const DOCS = [{}, { [MARK]: 'aa' }, { [MARK]: 1 }, { [MARK]: 'b', n: 'x' }, { k: MARK }, { k: 2, m: 0.25 }, { m: 1, z: 1 }, { v: MARK }, { [MARK]: { v: 1 } }, { a: { [MARK]: 'x' } }, [], 'x', null]
const list = (r) => JSON.stringify([r.valid, Array.from(r.errors || [], (e) => [e.keyword, e.instancePath, e.schemaPath])])
const notTheMarker = (name, fn) => {
  try { return fn() } catch (e) {
    assert.notStrictEqual(typeof e, 'symbol', `${name} threw the marker`)
    assert.ok(e instanceof Error, `${name} threw something that is not an Error`)
    return e
  }
}
let asked = 0
let n = 0
for (const schema of SCHEMAS) {
  const text = JSON.stringify(schema)
  const fresh = () => JSON.parse(text)
  const interp = new Validator(fresh(), { engine: 'interpreter' })
  const so = new Validator(fresh())._schemaObj
  for (const [name, make] of [
    ['compileToJSCodegen', () => jc.compileToJSCodegen(so, null, null)],
    ['compileToJSCodegen, full', () => jc.compileToJSCodegen(so, null, null, { full: true })],
    ['compileToJSCodegenWithErrors', () => jc.compileToJSCodegenWithErrors(so, null, null)],
    ['compileToJSCombined', () => jc.compileToJSCombined(so, VALID_RESULT, null, null, { runtimeShape: true, local: true })],
    ['compileToJSCombined, rich', () => jc.compileToJSCombined(so, VALID_RESULT, null, null, { runtimeShape: true, local: true, rich: true })],
  ]) {
    let fn
    try { fn = make() } catch (e) { assert.fail(`${name} threw ${typeof e === 'symbol' ? 'the marker' : e.message}: ${text}`) }
    assert.ok(fn === null || typeof fn === 'function', `${name} returns null or a function`)
    // What it hands out beside the function is read without the marker too.
    if (fn !== null) for (const k of ['_source', '_errSource', '_preambleSource', '_hybridSource']) notTheMarker(`${name}.${k}`, () => fn[k])
  }
  const entries = [
    ['validate', () => new Validator(fresh()), (v, d) => list(v.validate(d)), true],
    ['validate, richErrors: false', () => new Validator(fresh(), { richErrors: false }), (v, d) => v.validate(d).valid],
    ['isValidObject', () => new Validator(fresh()), (v, d) => v.isValidObject(d)],
    ['validateJSON', () => new Validator(fresh()), (v, d) => list(v.validateJSON(JSON.stringify(d))), true],
    ['isValidJSON', () => new Validator(fresh()), (v, d) => v.isValidJSON(JSON.stringify(d))],
  ]
  for (const [name, make, call, exact] of entries) {
    for (const rounds of [0, 80]) {
      const v = make()
      for (let k = 0; k < rounds; k++) for (const d of DOCS) call(v, d)
      for (const d of DOCS) {
        const want = interp.validate(d)
        assert.deepStrictEqual(call(v, d), exact ? list(want) : want.valid, `${name}${rounds ? ' past the tier switch' : ''}: ${text} on ${JSON.stringify(d)}`)
        asked++
      }
    }
  }
  for (const [name, make] of [
    ['toStandaloneModule', () => build.toStandaloneModule(fresh(), { format: 'cjs' })],
    ['toStandaloneModule, order', () => build.toStandaloneModule(fresh(), { format: 'cjs', order: true })],
    ['toStandaloneModule, plainErrors', () => build.toStandaloneModule(fresh(), { format: 'esm', plainErrors: true })],
    ['bundleStandalone', () => build.bundleStandalone([fresh()], { format: 'cjs' })],
    ['bundleCompact', () => build.bundleCompact([fresh()], { format: 'cjs' })],
  ]) {
    const out = notTheMarker(name, make)
    assert.ok(out === null || out instanceof Error || typeof out === 'string' || typeof out === 'object', `${name} returns a module, null or an Error`)
    if (typeof out === 'string' && name.startsWith('toStandaloneModule') && !name.includes('plainErrors')) {
      const m = new Module('decline' + n)
      m._compile(out, path.join(__dirname, '__decline' + (n++) + '.js'))
      for (const d of DOCS) { assert.strictEqual(m.exports.isValid(d), interp.validate(d).valid, `${name}: ${text} on ${JSON.stringify(d)}`); asked++ }
    }
  }
}
assert.ok(gaveUp > 0, 'a step after the walk gave up')
console.log(`test_decline_stays_inside: ${SCHEMAS.length} schemas, a step gave up ${gaveUp} times, ${asked} answers agree with the interpreted engine and the marker reached no caller`)
