// A schema's keyword that listing the schema's names does not give: an own
// property that is not enumerable, or a getter of a class. ata reads a
// keyword by its name, which finds both. The verdict core of
// ata-validator/v2/verdict-core listed them, so isValidObject took a value
// validate refused; ata-validator/ir copies the schema first, which leaves
// them out, and an inherited keyword too, and its modules took every value.
// The core now leaves such a schema to the engine that reads by name, and ir
// refuses it. A Validator is held to the interpreted engine's answer for the
// same schema as plain data.

import assert from 'node:assert'
import fs from 'node:fs'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { Validator } = require('..')
const gate = require('../scripts/gate.js')
await gate.loadIr()

const S = { type: 'string' }
// keyword: [its value, documents, the plain keywords beside it]
const CASES = {
  $ref: ['#/$defs/x', ['a', 1], { $defs: { x: S } }],
  $dynamicRef: ['#x', ['a', 1], { $defs: { x: { $dynamicAnchor: 'x', type: 'string' } } }],
  unevaluatedProperties: [false, [{}, { a: 1 }]],
  unevaluatedItems: [false, [[], [1]]],
  enum: [[1], [1, 2]],
  required: [['a'], [{ a: 1 }, {}]],
  type: ['string', ['a', 1]],
  const: [1, [1, 2]],
  minimum: [2, [2, 1]],
  maximum: [2, [2, 3]],
  exclusiveMinimum: [2, [3, 2]],
  exclusiveMaximum: [2, [1, 2]],
  multipleOf: [2, [4, 3]],
  minLength: [2, ['ab', 'a']],
  maxLength: [1, ['a', 'ab']],
  pattern: ['^b$', ['b', 'a']],
  format: ['ipv4', ['127.0.0.1', 'x']],
  minItems: [1, [[1], []]],
  maxItems: [0, [[], [1]]],
  uniqueItems: [true, [[1, 2], [1, 1]]],
  prefixItems: [[S], [['a'], [1]]],
  items: [S, [['a'], [1]]],
  contains: [S, [['a'], [1]]],
  properties: [{ a: S }, [{ a: 'a' }, { a: 1 }]],
  minProperties: [1, [{ a: 1 }, {}]],
  maxProperties: [0, [{}, { a: 1 }]],
  dependentRequired: [{ a: ['b'] }, [{ a: 1, b: 1 }, { a: 1 }]],
  propertyNames: [{ maxLength: 1 }, [{ a: 1 }, { aa: 1 }]],
  patternProperties: [{ a: S }, [{ a: 'a' }, { a: 1 }]],
  additionalProperties: [false, [{}, { a: 1 }]],
  dependentSchemas: [{ a: { required: ['b'] } }, [{ a: 1, b: 1 }, { a: 1 }]],
  propertyDependencies: [{ a: { x: { required: ['b'] } } }, [{ a: 'x', b: 1 }, { a: 'x' }]],
  allOf: [[S], ['a', 1]],
  anyOf: [[S], ['a', 1]],
  oneOf: [[S], ['a', 1]],
  not: [S, [1, 'a']],
  if: [S, [1, 'a'], { then: false }],
  then: [false, [1, 'a'], { if: S }],
  else: [false, ['a', 1], { if: S }],
  minContains: [2, [['a', 'b'], ['a']], { contains: S }],
  maxContains: [1, [['a'], ['a', 'b']], { contains: S }],
  $defs: [{ x: S }, ['a', 1], { $ref: '#/$defs/x' }],
}
// Every keyword the engine that reads by name has a bit for is in the table.
const read = /const KW = new Map\('([^']+)'/.exec(fs.readFileSync(new URL('../lib/engine-small.js', import.meta.url), 'utf8'))[1].split(' ')
assert.deepStrictEqual(read.filter((k) => !(k in CASES)), [], 'a keyword with no row')

const SHAPES = {
  'not enumerable': (k, v, o) => Object.defineProperty(o, k, { value: v }),
  'a class getter': (k, v, o) => { class A {} Object.defineProperty(A.prototype, k, { get: () => v, configurable: true }); return Object.assign(new A(), o) },
  'a getter two classes up': (k, v, o) => { class A {} Object.defineProperty(A.prototype, k, { get: () => v }); class B extends A {} return Object.assign(new B(), o) },
  inherited: (k, v, o) => Object.assign(Object.create({ [k]: v }), o),
  'not enumerable, no prototype': (k, v, o) => Object.defineProperty(Object.assign(Object.create(null), o), k, { value: v }),
}
// Where the node sits: [the schema around it, the document around the value].
const PLACES = {
  root: [(s) => s, (d) => d],
  property: [(s) => ({ properties: { p: s } }), (d) => ({ p: d })],
  item: [(s) => ({ items: s }), (d) => [d]],
  definition: [(s) => ({ $ref: '#/$defs/h', $defs: { h: s } }), (d) => d],
  branch: [(s) => ({ anyOf: [s, false] }), (d) => d],
  'not not': [(s) => ({ not: { not: s } }), (d) => d],
}
// A name of its own for each schema: a cache by the JSON text, which holds
// none of these keywords, would give one schema the answer of another.
let uniq = 0
const REFS = new Set(['$ref', '$dynamicRef', '$defs'])

const { Validator: Core } = require('../index.v2.edge.js')
const { Validator: CoreModule } = await import('../index.v2.edge.mjs')
const { Validator: CoreNode } = require('../index.v2.node.js')
const J = JSON.stringify
const std = (v, d) => v['~standard'].validate(d).issues === undefined
const repeat = (n, f) => { for (let i = 0; i < n; i++) f(); return f() }
const METHODS = {
  isValidObject: (V, s, d) => new V(s()).isValidObject(d),
  validate: (V, s, d) => new V(s()).validate(d).valid,
  isValidJSON: (V, s, d) => new V(s()).isValidJSON(J(d)),
  validateJSON: (V, s, d) => new V(s()).validateJSON(J(d)).valid,
  '~standard': (V, s, d) => std(new V(s()), d),
  abortEarly: (V, s, d) => new V(s(), { abortEarly: true }).validate(d).valid,
  'isValidObject, later': (V, s, d) => { const v = new V(s()); return repeat(20, () => v.isValidObject(d)) },
  'validate after a value that passed': (V, s, d, pass) => { const v = new V(s()); assert.ok(v.validate(pass).valid); return repeat(20, () => v.validate(d).valid) },
  'validate after isValidObject': (V, s, d) => { const v = new V(s()); v.isValidObject(d); return v.validate(d).valid },
}
let answers = 0
for (const [entry, V] of [['require', Core], ['import', CoreModule], ['Node', CoreNode]]) {
  for (const [shape, make] of Object.entries(SHAPES)) {
    for (const [k, [value, docs, beside]] of Object.entries(CASES)) {
      for (const [place, [around, wrap]] of Object.entries(PLACES)) {
        if (REFS.has(k) && place !== 'root') continue
        const s = () => { const x = around(make(k, value, { ...beside })); if (place !== 'root') x.description = 'n' + uniq++; else Object.defineProperty(x, 'description', { value: 'n' + uniq++, enumerable: true }); return x }
        for (const d of docs) {
          const want = d === docs[0]
          assert.strictEqual(new Validator(around({ ...beside, [k]: value }), { engine: 'interpreter' }).validate(wrap(d)).valid, want, `${k}, ${place}: the plain schema`)
          for (const [m, ask] of Object.entries(METHODS)) {
            assert.strictEqual(ask(V, s, wrap(d), wrap(docs[0])), want, `verdict-core by ${entry}, ${m}: ${k} ${shape}, ${place}, on ${J(d)}`)
            answers++
          }
        }
      }
    }
  }
}
// In a registered document, which only a reference reaches.
for (const [shape, make] of Object.entries(SHAPES)) {
  const o = () => ({ schemas: [{ $id: 'http://e.test/r', properties: { p: make('minimum', 2, {}) } }] })
  const v = new Core({ $ref: 'http://e.test/r' }, o())
  assert.deepStrictEqual([v.isValidObject({ p: 1 }), v.isValidObject({ p: 2 }), v.validate({ p: 1 }).valid], [false, true, false], `registered, ${shape}`)
}
// A name on Object.prototype does not stand in for the one not listed.
Object.prototype.zzz = 1
try {
  const v = new Core(SHAPES['not enumerable']('minimum', 2, {}))
  assert.deepStrictEqual([v.isValidObject(1), v.isValidObject(2)], [false, true], 'a name on Object.prototype')
} finally { delete Object.prototype.zzz }
// Plain schemas are still the core's, one of another realm too.
const vm = require('node:vm')
const verdict = require('../lib/core/verdict.js')
assert.ok(verdict.createVerdict(vm.runInNewContext('({ properties: { a: { minimum: 2 } } })')) !== null, 'another realm')
assert.ok(verdict.createVerdict({ properties: { a: { minimum: 2 } }, $defs: { x: { items: [S] } } }) !== null, 'plain')
assert.strictEqual(verdict.createVerdict(SHAPES['not enumerable']('minimum', 2, {})), null)

// ir: every form refuses, for a keyword and not for any name.
const ir = await import('../lib/ir/index.mjs')
const HIDDEN = { message: /^ir: minimum is not/ }
for (const [shape, make] of Object.entries(SHAPES)) {
  for (const [place, [around]] of Object.entries(PLACES)) {
    const s = () => around(make('minimum', 2, { type: 'number' }))
    assert.throws(() => ir.specialize(s()), HIDDEN, `specialize: ${shape}, ${place}`)
    assert.throws(() => ir.compileClosures(s()), HIDDEN, `compileClosures: ${shape}, ${place}`)
    assert.strictEqual(ir.tableModule(s()), null, `tableModule: ${shape}, ${place}`)
    assert.strictEqual(ir.tablePlan(s()), null, `tablePlan: ${shape}, ${place}`)
    assert.strictEqual(ir.closureModule(s(), { richErrors: false }), null, `closureModule: ${shape}, ${place}`)
  }
  assert.throws(() => ir.compileClosures({ $ref: 'http://e.test/r' }, { schemas: [{ $id: 'http://e.test/r', items: make('minimum', 2, {}) }] }), HIDDEN, `registered: ${shape}`)
}
// A property or a definition named like a keyword that holds a value.
for (const name of ['default', 'const', 'enum', 'examples', 'properties']) {
  const s = SHAPES['not enumerable']('minimum', 2, {})
  for (const x of [{ properties: { [name]: s } }, { patternProperties: { [name]: s } }, { $ref: '#/$defs/' + name, $defs: { [name]: s } }, { propertyDependencies: { a: { [name]: s } } }]) assert.throws(() => ir.compileClosures(x), HIDDEN, `under a name ${name}: ${Object.keys(x)[0]}`)
}
class Named { get minimumAge () { return 2 } check () {} }
assert.strictEqual(ir.compileClosures(Object.assign(new Named(), { minimum: 2 })).isValid(1), false)
assert.strictEqual(ir.compileClosures({ const: Object.defineProperty({ a: 1 }, 'minimum', { value: 2 }) }).isValid({ a: 1 }), true, 'a value is not a schema')

// The gate's paths that are an ir form, nodes or the web engine: none takes
// what the plain schema refuses.
let declined = 0; let forms = 0
for (const [name, P] of Object.entries(gate.PATHS)) {
  // The gate's own `wrapped` copies a schema by JSON for its schemas map.
  if (!/^(?:ir |nodes|table web|small engine)/.test(name) || name === 'table web engine, schemas map') continue
  forms++
  for (const [shape, make] of Object.entries(SHAPES)) {
    for (const [k, [value, docs, beside]] of Object.entries(CASES)) {
      const s = Object.assign(make(k, value, { ...beside }))
      s.description = 'g' + uniq++
      let v
      try { v = await P.build(s, undefined, name) } catch (e) { assert.match(String(e.message), /^(?:ata2?|ir): /, `${name}: ${k} ${shape}`); v = null }
      if (v === null) { declined++; continue }
      for (const d of docs) { assert.strictEqual(v.isValid(d), d === docs[0], `${name}: ${k} ${shape} on ${J(d)}`); answers++ }
    }
  }
}
assert.ok(forms >= 12, `${forms} forms`)
gate.cleanup()
console.log(`ok: ${Object.keys(CASES).length} keywords not listed among a schema's names, ${answers} answers, ${forms} forms of ir and the 2.0 engines (${declined} refusals)`)
