'use strict'

// A standalone module keeps its verdict and its errors in two closed scopes
// (scopedCore in lib/aot-impl.js), so ten modules in one page compress as one
// text. Each helper is written into the scope that reads it. The cut is made on
// the generated text, and a cut in the wrong place drops a helper: that module
// throws a ReferenceError, or not, depending on the document. So the cutter is
// tested on its own, and modules are run against the Validator with documents
// that reach their helpers.

const assert = require('node:assert')
const zlib = require('node:zlib')
const { Validator } = require('..')
const aot = require('../lib/aot.js')
const { _topLevelParts: parts } = require('../lib/aot-impl.js')

const names = (text) => { const p = parts(text); return p && p.map((x) => x.names.join(',') + (x.runs ? '!' : '')) }
// A function after a declaration with no semicolon is a declaration of its own.
assert.deepStrictEqual(names('const a=/x/\nfunction f(){return a}\nconst b=1'), ['a', 'f', 'b'])
assert.deepStrictEqual(names('const a=[1]\nfunction f(){}'), ['a', 'f'])
assert.deepStrictEqual(names('const a=g(1)\nfunction f(){}'), ['a', 'f'])
// As a value it is not.
assert.deepStrictEqual(names('const a=function f(){return 1},b=2;let c'), ['a,b', 'c'])
// Statements after a declaration are marked, they may fill a table.
assert.deepStrictEqual(names('const t=[];for(let i=0;i<3;i++)t[i]=1;function f(){}'), ['t!', 'f'])
// Braces and names inside strings, comments, templates and expressions.
assert.deepStrictEqual(names('const a="}const z=1";// function q(){\nconst b=/[/}]{2}\\/const y/g;/* let w */const c=`}{`;let d'), ['a', 'b', 'c', 'd'])
assert.deepStrictEqual(names('const a=6/2/1;const b=(1)/2'), ['a', 'b'])
// Not read for certain: refused, and the module keeps the older layout.
for (const t of ["const c=`${1}`", 'const {a}=b', 'const a="', 'const a=(1', 'function* g(){}', 'a=1;const b=2']) assert.strictEqual(parts(t), null, t)

const load = (src) => { const m = { exports: {} }; new Function('module', 'exports', 'require', src)(m, m.exports, require); return m.exports }
const T = (o) => ({ type: 'object', ...o })
const text = ['a@b.co', 'x', '', '2026-12-23', '2026-12-23T10:00:00Z', '10:00:00Z', 'https://a.b/c', '123e4567-e89b-42d3-a456-426614174000', '::1', '127.0.0.1', 'P1D', '\u{1f600}\u{1f600}', 'AB-1']
const formats = ['email', 'date', 'date-time', 'time', 'uri', 'uuid', 'ipv4', 'ipv6', 'hostname', 'duration', 'regex', 'json-pointer']
const schemas = [
  ...formats.map((format) => T({ properties: { a: { type: 'string', format }, b: { type: 'string', minLength: 2 } }, required: ['a'] })),
  T({ properties: { a: { type: 'array', uniqueItems: true, items: { enum: [1, { k: [1] }, 'x'] } } }, additionalProperties: false }),
  T({ properties: { a: { const: { k: [1] } }, b: { multipleOf: 0.1 } }, patternProperties: { '^x-': { type: 'string' } }, additionalProperties: false }),
  T({ properties: { a: { anyOf: [{ type: 'string', format: 'date' }, T({ properties: { b: { type: 'integer' } }, required: ['b'] })] } } }),
  T({ properties: { a: { $ref: '#/$defs/n' } }, $defs: { n: T({ properties: { a: { $ref: '#/$defs/n' }, b: { type: 'string', format: 'email' } } }) } }),
  T({ properties: { a: { type: 'string', pattern: '^(?:[A-Z]{2}-\\d|\\p{L}+)$' } }, dependentRequired: { a: ['b'] } }),
]
const values = [...text, 1, 0.3, 1.5, null, true, [], [1, 1], [{ k: [1] }, { k: [1] }], { k: [1] }, { b: 1 }, { b: 'x' }, { a: { b: 'no' } }]
const docs = [null, 1, [], {}, ...values.flatMap((v) => [{ a: v }, { a: 'x', b: v }, { a: v, 'x-1': v }, { a: v, z: v }])]
let scoped = 0
let unreadable = false
try { new Function('return 1')() } catch { unreadable = true }
if (!unreadable) {
  for (const schema of schemas) {
    const v = new Validator(schema)
    const src = aot.toStandaloneModule(v, { format: 'cjs' })
    const ordered = load(aot.toStandaloneModule(v, { format: 'cjs', order: true }))
    const m = load(src)
    if (src.includes('const _v = ')) scoped++
    for (const d of docs) {
      const want = v.validate(d)
      const where = JSON.stringify(schema) + ' on ' + JSON.stringify(d)
      assert.strictEqual(m.isValid(d), want.valid, where)
      const got = m.validate(d)
      assert.strictEqual(got.valid, want.valid, where)
      const key = (e) => [e.keyword, e.instancePath, e.schemaPath, e.message, e.code].join('|')
      assert.deepStrictEqual(got.errors.map(key).sort(), want.errors.map(key).sort(), where)
      assert.strictEqual(ordered.validate(d).errors.length, want.errors.length, where)
    }
  }
  assert.ok(scoped >= 10, `the closed scopes were used by ${scoped} of ${schemas.length} modules`)
}

// The sizes this is for: ten forms in one page, gzip -9 after esbuild.
// Ceilings, they only go down.
const login = { type: 'object', properties: { email: { type: 'string', format: 'email' }, password: { type: 'string', minLength: 8 } }, required: ['email', 'password'] }
const order = { type: 'object', properties: { id: { type: 'string', format: 'uuid' }, items: { type: 'array', minItems: 1, items: { type: 'object', properties: { sku: { type: 'string', pattern: '^[A-Z]{3}-[0-9]{4}$' }, qty: { type: 'integer', minimum: 1 }, price: { type: 'number', minimum: 0 } }, required: ['sku', 'qty', 'price'] } }, ship: { type: 'object', properties: { city: { type: 'string', minLength: 1 }, zip: { type: 'string', pattern: '^[0-9]{5}$' }, country: { enum: ['DE', 'FR', 'US'] } }, required: ['city', 'zip', 'country'] } }, required: ['id', 'items', 'ship'] }
const forms = Array.from({ length: 10 }, (_, i) => {
  const s = JSON.parse(JSON.stringify(i % 2 ? order : login))
  s.properties['extra' + i] = { type: 'string', minLength: i + 1, maxLength: 50 + i }
  s.properties['n' + i] = { type: 'integer', minimum: i }
  s.required.push('extra' + i)
  return aot.toStandaloneModule(new Validator(s))
})
// A small and a large form in turn. The large one repeats behind the small one,
// and gzip finds it only within 32 KB: 1,300 characters more in the two of them
// once took this page from 8,320 bytes to 20,212.
const small = { type: 'object', properties: { id: { type: 'integer', minimum: 1 }, name: { type: 'string', minLength: 1 } }, required: ['id', 'name'] }
const large = { type: 'object', properties: { id: { type: 'integer', minimum: 1 }, createdAt: { type: 'string', format: 'date-time' }, status: { type: 'string', enum: ['active', 'inactive', 'pending'] }, user: { type: 'object', properties: { firstName: { type: 'string', minLength: 1 }, lastName: { type: 'string', minLength: 1 }, email: { type: 'string', format: 'email' }, age: { type: 'integer', minimum: 0, maximum: 150 } }, required: ['firstName', 'lastName', 'email'] }, items: { type: 'array', items: { type: 'object', properties: { sku: { type: 'string', minLength: 1 }, quantity: { type: 'integer', minimum: 1 }, price: { type: 'number', minimum: 0 } }, required: ['sku', 'quantity', 'price'] }, minItems: 1 } }, required: ['id', 'status', 'user', 'items'] }
const turns = Array.from({ length: 10 }, (_, i) => {
  const s = JSON.parse(JSON.stringify(i % 2 ? large : small))
  s.properties['extra' + i] = { type: 'string', minLength: i + 1 }
  s.properties['n' + i] = { type: 'integer', minimum: i }
  s.required.push('extra' + i)
  return aot.toStandaloneModule(new Validator(s))
})
async function page (mods, name) {
  const esbuild = require('esbuild')
  const contents = mods.map((_, i) => `import * as m${i} from 'm:${i}';globalThis.x${i}=m${i}.${name};`).join('')
  const r = await esbuild.build({ stdin: { contents }, bundle: true, minify: true, format: 'esm', write: false, plugins: [{ name: 'm', setup (b) { b.onResolve({ filter: /^m:/ }, (a) => ({ path: a.path.slice(2), namespace: 'm' })); b.onLoad({ filter: /./, namespace: 'm' }, (a) => ({ contents: mods[a.path] })) } }] })
  const out = r.outputFiles[0]
  return { bytes: zlib.gzipSync(out.contents, { level: 9 }).length, text: out.text }
}
;(async () => {
  const errors = await page(forms, 'validate')
  const verdict = await page(forms, 'isValid')
  assert.ok(!/ATA\d{4}/.test(verdict.text), 'a page that reads isValid alone carries no error')
  const inTurn = await page(turns, 'validate')
  assert.ok(inTurn.bytes <= 4720, `ten forms, a small and a large in turn: ${inTurn.bytes} B`)
  assert.ok(errors.bytes <= 4200, `ten forms with errors: ${errors.bytes} B`)
  assert.ok(verdict.bytes <= 2620, `ten forms, isValid alone: ${verdict.bytes} B`)
  console.log(`ok: ${scoped} of ${schemas.length} modules in closed scopes agree with the Validator; ten forms ${errors.bytes} B with errors, ${verdict.bytes} B for isValid, ${inTurn.bytes} B a small and a large in turn`)
})().catch((e) => { console.error(e); process.exit(1) })
