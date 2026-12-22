// A property named "" in the errors. Its instance path ends in an empty
// segment, which `~standard` left out of the issue's path (the issue read as
// one about the parent), and a missing one carried no `expected`, where the
// interpreted engine and the modules write `property ''`.
import assert from 'node:assert'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { Validator } = require('..')
const gate = require('../scripts/gate.js')
const v2 = await import('../index.v2.browser.mjs')
const lite = await import('../lite.mjs')
await gate.loadIr()

const PATHS = [
  [{ properties: { '': { type: 'integer' } } }, { '': 'x' }, ['']],
  [{ properties: { a: { properties: { '': { type: 'integer' } } } } }, { a: { '': 'x' } }, ['a', '']],
  [{ properties: { '': { properties: { a: { type: 'integer' } } } } }, { '': { a: 'x' } }, ['', 'a']],
  [{ properties: { '': { items: { type: 'integer' } } } }, { '': [1, 'x'] }, ['', 1]],
  [{ properties: { '': { properties: { '': { type: 'integer' } } } } }, { '': { '': 'x' } }, ['', '']],
  [{ type: 'object' }, 'x', []],
]
let n = 0
for (const [schema, doc, want] of PATHS) for (const [name, V] of [['Validator', Validator], ['ata-validator/v2', v2.Validator], ['lite', lite.Validator]]) {
  const r = new V(schema)['~standard'].validate(doc)
  assert.deepStrictEqual(r.issues[0].path.map((s) => (typeof s === 'object' ? s.key : s)), want, `${name}: ${JSON.stringify(schema)}`)
  n++
}
for (const schema of [{ required: [''] }, { dependentRequired: { a: [''] } }, { required: ['b', ''], properties: { '': {} } }]) {
  const errors = new Validator(schema).validate({ a: 1 }).errors
  assert.strictEqual(errors.at(-1).expected, "property ''")
  assert.strictEqual(errors.at(-1).params.missingProperty, '')
  for (const name of ['interpreted engine', 'generated code, warm', 'module', 'ir module']) {
    const e = await gate.PATHS[name].build(schema, undefined, name)
    if (e) { n++; assert.strictEqual(e.validate({ a: 1 }).errors.at(-1).expected, name === 'module' ? undefined : "property ''", name) }
  }
}
gate.cleanup()
console.log(`ok: a property named "" keeps its place in the path and its name in the error, ${n} checks`)
