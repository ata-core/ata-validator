// The page modes with defaults to fill: the filled document and the answer, against the Validator, for the
// writer's own fill, the fill handed in as source (fillSource) and the shared pass.
import assert from 'node:assert'
import { createRequire } from 'node:module'
import { specialize } from '../lib/ir/index.mjs'
const require = createRequire(import.meta.url)
const { Validator } = require('..')
const { defaultsSource } = require('../lib/aot-build.js')
const kernels = new URL('../lib/kernels/index.mjs', import.meta.url).href
const load = (src) => import('data:text/javascript,' + encodeURIComponent(src))
const SCHEMAS = {
  flat: { type: 'object', properties: { name: { type: 'string', default: 'x' }, n: { type: 'integer', default: 3, minimum: 2 } }, required: ['name'] },
  nested: { type: 'object', properties: { a: { type: 'object', default: {}, properties: { b: { type: 'array', default: [], items: { type: 'object', properties: { c: { default: 1 } } } }, k: { default: { z: [1, { y: 2 }] } } } } } },
  'a default that makes a condition apply': { type: 'object', properties: { kind: { default: 'big' }, size: { type: 'integer' } }, if: { properties: { kind: { const: 'big' } }, required: ['kind'] }, then: { required: ['size'] } },
  'under a reference': { type: 'object', properties: { p: { $ref: '#/$defs/d' }, q: { $ref: '#/$defs/d', default: { v: 9 } } }, $defs: { d: { type: 'object', properties: { v: { type: 'integer', default: 1 } } } } },
  'under allOf and patternProperties': { type: 'object', allOf: [{ properties: { a: { default: 1 } } }, { properties: { b: { type: 'string', default: 'b' } } }], patternProperties: { '^x': { type: 'object', properties: { w: { default: true } } } } },
  'under anyOf': { type: 'object', properties: { u: { anyOf: [{ type: 'object', properties: { m: { default: 5 } } }, { type: 'string' }] } } },
  'many names': { type: 'object', properties: Object.fromEntries([...Array(20)].map((_, i) => ['k' + i, { type: 'integer', default: i }])) },
}
const DOCS = [{}, { name: 'a' }, { n: 1 }, { a: {} }, { a: { b: [{}, { c: 2 }, 1] } }, { size: 1 }, { kind: 'small' }, { kind: 'big' }, { p: {}, q: {} }, { p: { v: 'x' } }, { xa: {}, xb: 1, b: 1 }, { u: {} }, { u: 'x' }, { u: 1 }, { k3: 'x', k19: 1 }, 1, null, [], 'x', Object.create({ name: 'a' })]
let checked = 0; const forms = new Set(); const refused = []
for (const [name, schema] of Object.entries(SCHEMAS)) for (const richErrors of [false, true]) for (const fillSource of [defaultsSource, undefined]) {
  const want = new Validator(schema, { richErrors, useDefaults: true })
  let v, c
  try { v = specialize(schema, { from: kernels, richErrors, only: 'isValid', fillSource, useDefaults: true }); c = specialize(schema, { from: kernels, richErrors, only: 'validate', fillSource, useDefaults: true }) } catch (e) { if (!/^ir: /.test(e.message)) throw e; refused.push(name + ': ' + e.message); continue }
  forms.add((/function FILL/.test(v) ? 'source' : /buildDefaultsApplier/.test(v) ? 'shared' : /^function f\d+\(d\)/m.test(v) ? 'own' : 'none') + (/^export\{/m.test(v) ? '+bare' : ''))
  const mv = await load(v), mc = await load(c)
  for (const d of DOCS) {
    const a = structuredClone(d), b = structuredClone(d), x = structuredClone(d)
    const w = want.validate(a)
    assert.strictEqual(mv.isValid(b), w.valid, `${name}: isValid on ${JSON.stringify(d)}`)
    assert.deepStrictEqual(b, a, `${name}: the document isValid filled, ${JSON.stringify(d)}`)
    const r = mc.validate(x)
    assert.strictEqual(r.valid, w.valid, `${name}: validate on ${JSON.stringify(d)}`)
    assert.deepStrictEqual(x, a, `${name}: the document validate filled, ${JSON.stringify(d)}`)
    assert.deepStrictEqual(JSON.parse(JSON.stringify(r.errors)), JSON.parse(JSON.stringify(w.errors)), `${name} richErrors ${richErrors}: errors on ${JSON.stringify(d)}`)
    checked++
  }
}
console.log(`ok: ${checked} documents filled and answered as the Validator; fills seen: ${[...forms].join(', ')}; refused: ${refused.length ? [...new Set(refused)].join(' | ') : 'none'}`)
