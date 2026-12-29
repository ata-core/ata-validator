// specialize(schema, { parse: true, cloneSource }): a module whose parse(data)
// throws an Error named AtaValidationError where the schema refuses the data and
// otherwise returns the copy cloneSource writes, the input untouched. The hot
// path in front of the verdict only ever says yes, so every answer is held to
// the verdict procedure followed by the copy, key order included: on valid and
// invalid documents, arrays, class instances, objects with no prototype or
// another one, values inherited, getters, and a polluted Object.prototype.
import assert from 'node:assert'
import { createRequire } from 'node:module'
import { specialize, functionBody } from '../lib/ir/emit.mjs'
import * as K from '../lib/kernels/index.mjs'
const require = createRequire(import.meta.url)
const { Validator } = require('..')
const { cloneExprFor } = require('../lib/clone-emit.js')
const kernels = new URL('../lib/kernels/index.mjs', import.meta.url).href
const load = (src) => import('data:text/javascript,' + encodeURIComponent(src.replace(/(['"])ata-validator\/kernels\1/g, `'${kernels}'`)))

const P = (o, extra) => ({ type: 'object', properties: o, required: Object.keys(o), ...extra })
const E = '\u{1F600}'
const SCHEMAS = {
  moltar: P({ number: { type: 'number' }, negNumber: { type: 'number' }, maxNumber: { type: 'number' }, string: { type: 'string' }, longString: { type: 'string' }, boolean: { type: 'boolean' }, deeplyNested: P({ foo: { type: 'string' }, num: { type: 'number' }, bool: { type: 'boolean' } }) }),
  bounds: P({ name: { type: 'string', minLength: 2, maxLength: 5 }, age: { type: 'integer', minimum: 0, exclusiveMaximum: 150 }, score: { type: 'number', exclusiveMinimum: -1, maximum: 1 }, ok: { type: 'boolean' } }),
  'two nested': P({ a: P({ x: { type: 'integer' } }), b: P({ y: P({ z: { type: 'string', minLength: 1 } }) }) }, { title: 'T' }),
  'draft-04 bounds': { $schema: 'http://json-schema.org/draft-04/schema#', ...P({ n: { type: 'number', minimum: 0, exclusiveMinimum: true, maximum: 10 } }) },
  // No hot path: an optional property, a format, an enum, a reference.
  optional: { type: 'object', properties: { a: { type: 'string' }, b: { type: 'integer' } }, required: ['a'] },
  format: P({ email: { type: 'string', format: 'email' } }),
  enum: P({ kind: { enum: ['a', 'b'] }, n: { type: 'number' } }),
  ref: { type: 'object', properties: { p: { $ref: '#/$defs/p' } }, required: ['p'], $defs: { p: P({ v: { type: 'number' } }) } },
  closed: P({ a: { type: 'string' } }, { additionalProperties: false }),
  // A name every plain object has by its prototype: a read would find it on
  // {} too, so no hot path.
  'inherited name': P({ constructor: { type: 'string' }, toString: { type: 'string' }, n: { type: 'number' } }),
}
class C { constructor () { this.number = 1; this.a = 'x'; this.name = 'ab' } }
const docsFor = (good) => {
  const out = [good, structuredClone(good), { ...good, extra: 1 }, {}, null, 1, 'x', [], [good], Object.assign(Object.create(null), structuredClone(good)), Object.assign(new C(), structuredClone(good)), Object.assign(Object.create(structuredClone(good)), {})]
  for (const k of Object.keys(good)) {
    for (const v of [undefined, null, 'text', '', 1.5, -1, 0, NaN, Infinity, true, {}, [], E.repeat(3), E, 'a' + E, E.repeat(5), E.repeat(6), 'abcdef', 151, 150, 2]) out.push({ ...structuredClone(good), [k]: v })
    const g = structuredClone(good); delete g[k]; out.push(g)
    const h = structuredClone(good); Object.defineProperty(h, k, { get () { return good[k] }, enumerable: true }); out.push(h)
    if (good[k] && typeof good[k] === 'object') for (const k2 of Object.keys(good[k])) for (const v of [undefined, 'q', 3, null, {}]) out.push({ ...structuredClone(good), [k]: { ...good[k], [k2]: v } })
  }
  // Objects that are not plain but carry the fields: an array re-prototyped to
  // Object.prototype (which passes a prototype probe), an array with the
  // fields as extra own keys, typed arrays, a Map and a Date given the
  // fields. At the root and in place of each nested object.
  for (const make of LOOKALIKES) {
    out.push(make(structuredClone(good)))
    for (const k of Object.keys(good)) if (good[k] && typeof good[k] === 'object') out.push({ ...structuredClone(good), [k]: make(structuredClone(good[k])) })
  }
  return out
}
const LOOKALIKES = [
  (o) => Object.setPrototypeOf(Object.assign([], o), Object.prototype),
  (o) => Object.assign([], o),
  (o) => Object.assign([1, 2], o),
  (o) => Object.assign(new Uint8Array(2), o),
  (o) => Object.setPrototypeOf(Object.assign(new Float64Array(1), o), Object.prototype),
  (o) => Object.assign(new Map(), o),
  (o) => Object.setPrototypeOf(Object.assign(new Map(), o), Object.prototype),
  (o) => Object.assign(new Date(0), o),
  (o) => Object.setPrototypeOf(Object.assign(new Date(0), o), Object.prototype),
]
const GOOD = {
  moltar: { number: 1, negNumber: -1, maxNumber: Number.MAX_VALUE, string: 'string', longString: 'Lorem ipsum '.repeat(120), boolean: true, deeplyNested: { foo: 'bar', num: 1, bool: false } },
  bounds: { name: 'ab', age: 3, score: 0.5, ok: true },
  'two nested': { a: { x: 1 }, b: { y: { z: 'q' } } },
  'draft-04 bounds': { n: 10 },
  optional: { a: 'x', b: 2 },
  format: { email: 'a@b.co' },
  enum: { kind: 'a', n: 1 },
  ref: { p: { v: 1 } },
  closed: { a: 'x' },
  'inherited name': { constructor: 'c', toString: 't', n: 1 },
}
const run = (f, d) => { try { return { ok: f(d) } } catch (e) { return { threw: e.name, message: e.message } } }
const show = (r) => JSON.stringify(r, (k, v) => typeof v === 'number' && !Number.isFinite(v) ? String(v) : v)
let checked = 0; const hot = []
for (const [name, schema] of Object.entries(SCHEMAS)) {
  const src = specialize(schema, { parse: true, cloneSource: cloneExprFor, useDefaults: false })
  if (/^export function parse\(d\)\{if\(/m.test(src)) hot.push(name)
  const viaImport = await load(src)
  const viaBody = new Function('K', functionBody(src))(K) // eslint-disable-line no-new-func
  assert.deepStrictEqual(Object.keys(viaBody), ['parse'])
  // The reference: the Validator's verdict, then the copy.
  const ata = new Validator(schema, { useDefaults: false })
  const copy = new Function('data', 'return ' + cloneExprFor(schema)) // eslint-disable-line no-new-func
  const want = (d) => { if (!ata.isValidObject(d)) { const e = new Error('validation failed'); e.name = 'AtaValidationError'; throw e } return copy(d) }
  for (const d of docsFor(GOOD[name])) {
    const before = show(d)
    const w = run(want, d)
    for (const m of [viaImport, viaBody]) {
      const r = run(m.parse, d)
      assert.strictEqual(show(r), show(w), `${name}: parse(${before.slice(0, 120)})`)
      if (r.ok) assert.notStrictEqual(r.ok, d, `${name}: parse returned its input`)
    }
    assert.strictEqual(show(d), before, `${name}: parse changed its input`)
    checked++
  }
  // A polluted Object.prototype: the module's own verdict (slow alone) is the
  // reference here, as the writer's verdict reads a plain object's values.
  const slowOnly = await load(src.replace(/^export function parse\(d\)\{[^]*$/m, 'export function parse(d){return slow(d)}\n'))
  for (const k of Object.keys(GOOD[name])) {
    Object.defineProperty(Object.prototype, k, { value: GOOD[name][k], enumerable: true, configurable: true, writable: true })
    try {
      for (const d of [{}, structuredClone(GOOD[name]), Object.create(null)]) { assert.strictEqual(show(run(viaImport.parse, d)), show(run(slowOnly.parse, d)), `${name}: Object.prototype.${k}`); checked++ }
    } finally { delete Object.prototype[k] }
  }
}
assert.deepStrictEqual(hot, ['moltar', 'bounds', 'two nested', 'draft-04 bounds'], 'the hot path is written where it should be and nowhere else')
// Refused with an ir: error, never a module without the copy or the fill.
for (const [schema, o, re] of [[SCHEMAS.moltar, {}, /cloneSource/], [{ type: 'object', properties: { a: { type: 'string' } }, patternProperties: { '^x': { type: 'number' } } }, { cloneSource: cloneExprFor }, /copy/], [P({ a: { type: 'string', default: 'x' } }), { cloneSource: cloneExprFor, useDefaults: true }, /defaults/], [SCHEMAS.moltar, { cloneSource: cloneExprFor, only: 'isValid' }, /only/]]) {
  assert.throws(() => specialize(schema, { parse: true, ...o }), (e) => e.message.startsWith('ir: ') && re.test(e.message))
}
// The official suite, every dialect: each group whose copy is provable and has
// no default, against the compiled module's parse() (lib/aot.js), every case.
const suite = require('./suite-loader.js')
const { toStandaloneModule } = require('../lib/aot.js')
const { writeFileSync, mkdtempSync } = await import('node:fs')
const { tmpdir } = await import('node:os')
const { join } = await import('node:path')
const dir = mkdtempSync(join(tmpdir(), 'ir-parse-')); let files = 0; let groups = 0; let cases = 0; let hotGroups = 0
if (suite.HAVE_SUITE) {
  for (const dialect of Object.keys(suite.DIALECTS)) for (const { cases: list } of suite.files(dialect)) for (const g of list) {
    if (g.schema === null || typeof g.schema !== 'object' || Object.keys(suite.registry(g) || {}).length) continue
    let src
    try { src = specialize(g.schema, { parse: true, cloneSource: cloneExprFor, assertFormat: false, useDefaults: false }) } catch (e) { if (/^ir: /.test(e.message)) continue; throw e }
    let old
    try { old = toStandaloneModule(new Validator(g.schema, { assertFormat: false, useDefaults: false }), { format: 'cjs', parse: true }) } catch { continue }
    if (!old || !/_ataParse/.test(old)) continue
    const f = join(dir, 'm' + (files++) + '.cjs'); writeFileSync(f, old)
    const ref = require(f).parse
    const m = await load(src); groups++
    if (/^export function parse\(d\)\{if\(/m.test(src)) hotGroups++
    for (const t of g.tests) { const r = run(m.parse, structuredClone(t.data)); const w = run(ref, structuredClone(t.data)); assert.strictEqual(show(r), show(w), `${dialect} ${g.description} / ${t.description}`); cases++ }
  }
}
assert.ok(groups > 0 && cases > 0, `parse compared ${groups} suite groups and ${cases} cases: nothing from the suite`)
console.log(`ok: parse as the compiled module's on ${groups} suite groups (${hotGroups} with the hot path), ${cases} cases`)
console.log(`ok: parse answers as the verdict and the copy on ${checked} documents; hot path on ${hot.join(', ')}`)
