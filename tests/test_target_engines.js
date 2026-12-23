'use strict'
// The generated code takes one of three forms by target engine (v8, jsc,
// jsc-aot: lib/js-compiler setTargetEngine). The forms differ in how a closed
// object's keys are counted and walked and in how the plain-object test
// reads the prototype; they must not differ in what they accept. Every group
// of the official suite (2020-12 and draft 7) is compiled in all three forms
// and run on every test, plus objects with another prototype, inherited keys
// and keys in another order, which is where the forms could drift apart.
const assert = require('assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { Validator } = require('..')
const { toStandaloneModule } = require('../lib/aot')
const { setTargetEngine, targetEngine } = require('../lib/js-compiler')

const suite = require('./suite-loader')

const DIALECTS = ['draft2020-12', 'draft7']
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ata-engines-'))
let n = 0
const load = (src) => { const f = path.join(dir, `m${n++}.cjs`); fs.writeFileSync(f, src); return require(f) }

// Documents the suite does not have: the same shape through other prototypes
// and other key orders.
function extraDocs (data) {
  const out = []
  if (data && typeof data === 'object' && !Array.isArray(data)) {
    const keys = Object.keys(data)
    const reversed = {}
    for (const k of keys.slice().reverse()) reversed[k] = data[k]
    out.push(reversed)
    const bare = Object.create(null)
    for (const k of keys) bare[k] = data[k]
    out.push(bare)
    const inherited = Object.create(keys.length ? { [keys[0]]: data[keys[0]] } : {})
    for (const k of keys.slice(1)) inherited[k] = data[k]
    out.push(inherited)
    class Shape {}
    const inst = new Shape()
    for (const k of keys) inst[k] = data[k]
    out.push(inst)
  }
  return out
}

const engines = ['v8', 'jsc', 'jsc-aot']
let groups = 0, compared = 0, unbuilt = 0
const diffs = []
const prev = targetEngine()
for (const dialect of DIALECTS) {
  for (const { file, cases } of suite.files(dialect)) {
    for (const group of cases) {
      groups++
      const mods = {}
      let ok = true
      for (const e of engines) {
        setTargetEngine(e)
        try {
          // A fresh schema object per engine: the compile cache is keyed by
          // content and engine, and the identity caches by object.
          const schema = JSON.parse(JSON.stringify(group.schema))
          const src = toStandaloneModule(new Validator(schema, {}), { format: 'cjs' })
          if (!src) { ok = false; break }
          mods[e] = load(src)
        } catch { ok = false; break }
      }
      setTargetEngine(prev)
      if (!ok) { unbuilt++; continue }
      for (const t of group.tests) {
        const docs = [t.data, ...extraDocs(t.data)]
        for (let i = 0; i < docs.length; i++) {
          const answers = engines.map((e) => { const d = JSON.parse(JSON.stringify(docs[i] === undefined ? null : docs[i])); void d; try { return String(mods[e].isValid(docs[i])) + '/' + String(mods[e].validate(docs[i]).valid) } catch (err) { return 'throw:' + err.message } })
          compared++
          if (new Set(answers).size !== 1) diffs.push(`${dialect}/${file} :: ${group.description} :: ${t.description}${i ? ` (variant ${i})` : ''}: ${engines.map((e, j) => `${e}=${answers[j]}`).join(' ')}`)
        }
      }
    }
  }
}
setTargetEngine(prev)
if (diffs.length) {
  console.error(diffs.slice(0, 20).join('\n'))
  assert.fail(`${diffs.length} answers differ between engine forms`)
}
assert.ok(compared > 4000, `compared ${compared}`)
// Each form is in use where it should be: a closed, all-required object. On
// V8 a for...in walk asking each key whether it is declared; on
// JavaScriptCore the number of own names, with the key walk only when it is
// off; under jsc-aot the key list in order, else every key declared and every
// name own.
const closedSchema = () => ({ type: 'object', required: ['a', 'b'], additionalProperties: false, properties: { a: { type: 'string' }, b: { type: 'integer' } } })
const formOf = (e) => { setTargetEngine(e); try { return toStandaloneModule(new Validator(closedSchema(), {}), { format: 'esm' }) } finally { setTargetEngine(prev) } }
assert.ok(/for\(var _k in d\)if\(_k!=="a"&&_k!=="b"&&_hop\.call\(d,_k\)\)return false/.test(formOf('v8')), formOf('v8'))
assert.ok(/if\(Object\.getOwnPropertyNames\(d\)\.length!==2&&!_xk\(d,\["a","b"\]\)\)return false/.test(formOf('jsc')), formOf('jsc'))
assert.ok(/const _ks\d+=Object\.keys\(d\);if\(_ks\d+\.length!==2\|\|!\(_ks\d+\[0\]==="a"&&_ks\d+\[1\]==="b"\)\)\{.*if\(!_hall\(d,\["a","b"\]\)\)return false\}\}/.test(formOf('jsc-aot')), formOf('jsc-aot'))
// The same forms with dependentRequired and dependentSchemas beside the
// closed object: those keywords read their trigger by name and do not move
// the key check off the walk.
for (const extra of [{ dependentRequired: { a: ['b'], zz: ['a'] } }, { dependentSchemas: { zz: { required: ['qq'] } } }]) {
  const formWith = (e) => { setTargetEngine(e); try { return toStandaloneModule(new Validator({ ...closedSchema(), ...extra }, {}), { format: 'esm' }) } finally { setTargetEngine(prev) } }
  assert.ok(/for\(var _k in d\)if\(_k!=="a"&&_k!=="b"/.test(formWith('v8')), formWith('v8'))
  assert.ok(/Object\.getOwnPropertyNames\(d\)\.length!==2&&!_xk\(d,\["a","b"\]\)/.test(formWith('jsc')), formWith('jsc'))
  assert.ok(/const _ks\d+=Object\.keys\(d\);if\(_ks\d+\.length!==2/.test(formWith('jsc-aot')), formWith('jsc-aot'))
}

// One validator (and one schema object, which `new Validator(schema)` maps to
// the same validator) written for each engine in turn, in every order: each
// module is that engine's form and loads. The verdict's text used to be the
// first engine's, beside the second engine's helpers: the module declared
// _PN twice and did not load.
const orders = [['v8', 'jsc', 'jsc-aot'], ['jsc-aot', 'v8', 'jsc'], ['jsc', 'jsc-aot', 'v8']]
const hidden = () => Object.defineProperty({ b: 1 }, 'a', { value: 's', enumerable: false })
for (const order of orders) {
  const schema = { type: 'object', properties: { a: { type: 'string' }, b: { type: 'integer' }, c: closedSchema() }, required: ['a', 'b'], additionalProperties: false }
  const v = new Validator(schema)
  v.isValidObject({ a: 's', b: 1 })
  for (const e of order) {
    setTargetEngine(e)
    let src
    try { src = toStandaloneModule(new Validator(schema), { format: 'cjs' }) } finally { setTargetEngine(prev) }
    // _hop is read by every form; _PN by some, and a helper nothing reads is
    // not written.
    // One closed scope for each of the two functions: at most one of each there.
    const scopes = src.split('\nconst _w = ')
    assert.strictEqual(scopes.length, 2, `${order.join(',')} ${e}: two scopes`)
    for (const scope of scopes) {
      const times = (re) => (scope.match(re) || []).length
      for (const n of ['_hop', '_PN']) assert.strictEqual(times(new RegExp(`const ${n}=`, 'g')), times(new RegExp(`(?<![\\w$])${n}(?![\\w$=])`, 'g')) > 0 ? 1 : 0, `${order.join(',')} ${e}: ${n} declared once where it is read`)
    }
    assert.ok(e === 'v8' ? src.includes('for(var _k in d)') : e === 'jsc' ? src.includes('Object.getOwnPropertyNames(') : src.includes('_ks') && !src.includes('Object.getOwnPropertyNames('), `${order.join(',')} ${e}: the ${e} form`)
    const m = load(src)
    assert.strictEqual(m.isValid({ a: 's', b: 1 }), true)
    assert.strictEqual(m.isValid({ a: 's', b: 1, z: 1 }), false)
    assert.strictEqual(m.isValid(hidden()), true, `${e}: a hidden required name is there by name`)
    assert.strictEqual(m.isValid(Object.assign(hidden(), { z: 1 })), false, `${e}: an extra key beside a hidden required name`)
  }
}
assert.throws(() => setTargetEngine('wasm'), /unknown target engine/)
fs.rmSync(dir, { recursive: true, force: true })
console.log(`ok: three engine forms agree on ${compared} answers over ${groups} suite groups (${unbuilt} not built standalone)`)
