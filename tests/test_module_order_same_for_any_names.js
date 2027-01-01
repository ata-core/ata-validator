'use strict'
// A standalone module lists its errors in the order of its own walk unless
// it is built with `order: true` (docs/API.md, toStandaloneModule), which
// puts them in the order validate() reports.
//
// On 2.0.0-rc.10 the order of a module without that option depended on the
// property names of the schema. For
//
//   { "properties": { "_c2": { "items": { "properties": { "_c": { "format": "ipv6" } }, "anyOf": [ ... ] } },
//                     "k2": { "items": { "type": "string", "maxLength": 3 } } }, "required": ["_scn", "k2"] }
//
// on {"_c2":[{"_c":"h"}],"_scn":1,"k2":[1]} it listed the format error and
// then the type error, and with the names written `c2`, `c`, `s` the type
// error first: names that are also names of the generated code made one
// error program fail to build, and the module fell to another with another
// walk. A name that is also a local of the generated code no longer does
// that: each pair of spellings below, one of names the generated code uses
// and one of ordinary names of the same lengths, gives a module of one
// length and one order, and `order: true` gives the interpreted
// engine's order for each. The lengths are held equal because which program
// a module is written with depends on how long its text comes out (a closed
// scope is written up to 20000 characters), so the order without the option
// is the order of a walk and no more than that.
const assert = require('node:assert')
const path = require('node:path')
const Module = require('node:module')
const { Validator } = require('..')
const build = require('../build.js')

const make = (c2, c, f, o, scn) => ({
  properties: {
    [c2]: { items: { properties: { [c]: { format: 'ipv6' } }, anyOf: [{ properties: { [f]: { format: 'ipv6' } } }, { properties: { [o]: { format: 'duration' } }, required: ['a'], additionalProperties: false }] } },
    k2: { items: { type: 'string', maxLength: 3 } },
  },
  required: [scn, 'k2'],
})
const NAMES = [['_c2', '_c', '_fmf1', '_o', '_scn'], ['xc2', 'xc', 'xfmf1', 'xo', 'xscn'], ['_e', '_p', '_av', '_h', '_er'], ['xe', 'xp', 'xav', 'xh', 'xer'], ['_n', '_i', '_k', '_v', '_d'], ['c2', 'cc', 'ff', 'oo', 'ss']]
const docsFor = ([c2, c, f, o, scn]) => [
  { [c2]: [{ [c]: 'h' }], [scn]: 1, k2: [1] },
  { [c2]: [{ [c]: 'h', [f]: 'zz' }, { [o]: 'x' }], k2: ['long text', 2] },
  { k2: [1, 'abcd'], [c2]: [{ [c]: '::1' }, { [c]: 'zz', [o]: 'P1D', a: 1 }] },
  { [scn]: 1, k2: [] },
]
const keys = (r) => r.errors.map((e) => e.keyword + ' ' + e.instancePath.split('/').length)
const shape = (r) => JSON.stringify({ valid: r.valid, errors: Array.from(r.errors || [], (e) => [e.keyword, e.instancePath, e.schemaPath, e.message]) })

let n = 0
let asked = 0
const walks = []
const texts = []
for (const names of NAMES) {
  const schema = make(...names)
  const interp = new Validator(schema, { engine: 'interpreter' })
  const text = (order) => build.toStandaloneModule(JSON.parse(JSON.stringify(schema)), { format: 'cjs', order })
  const load = (order) => { const m = new Module('ord' + n); m._compile(text(order), path.join(__dirname, '__ord' + (n++) + '.js')); return m.exports }
  texts.push(text(false))
  const plain = load(false)
  const ordered = load(true)
  const walk = []
  for (const d of docsFor(names)) {
    const want = interp.validate(d)
    assert.strictEqual(shape(ordered.validate(d)), shape(want), 'order: true, ' + JSON.stringify(names) + ' on ' + JSON.stringify(d))
    const got = plain.validate(d)
    assert.strictEqual(got.valid, want.valid)
    assert.deepStrictEqual(keys(got).sort(), keys(want).sort(), 'the same errors, ' + JSON.stringify(names) + ' on ' + JSON.stringify(d))
    walk.push(keys(got))
    asked += 2
  }
  walks.push(walk)
}
for (let i = 1; i < walks.length; i += 2) {
  assert.deepStrictEqual(walks[i], walks[i - 1], 'the order of a module does not depend on the names: ' + JSON.stringify(NAMES[i - 1]))
  assert.strictEqual(texts[i - 1].length, texts[i].length, 'one program for ' + JSON.stringify(NAMES[i - 1]) + ' and ' + JSON.stringify(NAMES[i]))
}
console.log(`test_module_order_same_for_any_names: ${NAMES.length} spellings of one schema in ${NAMES.length / 2} pairs of equal lengths, ${asked} answers, one order a pair without the option and the interpreted engine's with it`)
