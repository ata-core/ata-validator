'use strict'

// Fixes made on the 1.x line after 2.0 branched, held on every engine the 2.0
// tree has. Each case has a fixed answer, not the Validator's, so an engine
// that agrees with a wrong Validator still fails here; scripts/gate.js
// compares every path with the Validator and cannot see that.
//
// - dependentRequired and dependentSchemas read a key holding undefined as
//   required does: absent (1.x master d2178a5, b304447).
// - useDefaults fills a key holding undefined (1.x master 251a31a).
// - uniqueItems on items whose hashes collide (1.x master d4d3dce and the
//   commits after it): verdict and the reported pair.
//
// Every path of scripts/gate.js runs, and beside them the 2.0 entries in
// Node with every feature registered (the browser entry, the verdict core
// entry, each also tiered up), ata-validator/compat, and the modules a build
// writes with their applyDefaults.

const assert = require('node:assert')
const path = require('node:path')
const fs = require('node:fs')
const { pathToFileURL } = require('node:url')

const ROOT = path.join(__dirname, '..')
const gate = require(path.join(ROOT, 'scripts/gate.js'))
const { Validator } = require(ROOT)
const Compat = (() => { const c = require(path.join(ROOT, 'compat.js')); return c.default || c })()
const at = (f) => pathToFileURL(path.join(ROOT, f)).href

const show = (d) => JSON.stringify(d, (k, v) => (v === undefined ? '<undefined>' : v))
const D7 = 'http://json-schema.org/draft-07/schema#'

// [schema, document, answer]
const DEPENDENT = [
  [{ type: 'object', dependentRequired: { a: ['b'] } }, { a: undefined }, true],
  [{ dependentRequired: { a: ['b'] } }, { a: undefined }, true],
  [{ type: 'object', dependentRequired: { a: ['b'] } }, { a: 1, b: undefined }, false],
  [{ dependentRequired: { a: ['b'] } }, { a: 1, b: undefined }, false],
  [{ type: 'object', properties: { a: {}, b: {} }, dependentRequired: { a: ['b'] } }, { a: 1, b: undefined }, false],
  [{ type: 'object', properties: { a: {}, b: {} }, dependentRequired: { a: ['b'] } }, { a: undefined }, true],
  [{ type: 'object', properties: { a: { type: 'string' }, b: { type: 'string' } }, required: ['a'], dependentRequired: { a: ['b'] } }, { a: 'x', b: undefined }, false],
  [{ $schema: D7, dependencies: { a: ['b'] } }, { a: undefined }, true],
  [{ $schema: D7, dependencies: { a: ['b'] } }, { a: 1, b: undefined }, false],
  [{ type: 'object', dependentSchemas: { a: false } }, { a: undefined }, true],
  [{ dependentSchemas: { a: false } }, { a: undefined }, true],
  [{ type: 'object', dependentSchemas: { a: { required: ['b'] } } }, { a: 1, b: undefined }, false],
  [{ type: 'object', dependentSchemas: { a: { required: ['b'] } } }, { a: undefined }, true],
  [{ $schema: D7, dependencies: { a: false } }, { a: undefined }, true],
  [{ type: 'object', properties: { a: {} }, dependentSchemas: { a: { properties: { b: {} } } }, unevaluatedProperties: false }, { a: undefined, b: 1 }, false],
  [{ type: 'object', properties: { a: {} }, dependentSchemas: { a: { properties: { b: {} } } }, unevaluatedProperties: false }, { a: 1, b: 1 }, true],
  // properties and dependentRequired apply to objects: an array is not
  // looked into by name (the closure fallback did, compileToJS).
  [{ dependentRequired: { length: ['b'] } }, [1], true],
  [{ properties: { 0: { type: 'integer' } } }, ['x'], true],
  [{ properties: { length: { type: 'string' } } }, [1, 2], true],
  // Controls: an own key with a value triggers and satisfies.
  [{ type: 'object', dependentRequired: { a: ['b'] } }, { a: 1 }, false],
  [{ type: 'object', dependentRequired: { a: ['b'] } }, { a: null, b: 0 }, true],
  [{ dependentSchemas: { a: false } }, { a: null }, false],
]

// uniqueItems over items whose structural hashes collide: numbers built so
// that every one hashes alike under the duplicate search's hash (the fixture
// of tests/test_unique_items_collisions.js), each in an object of its own.
const f64 = new Float64Array(1)
const words = new Uint32Array(f64.buffer)
const fixture = []
for (let k = 1; k <= 4096; k++) { const w1 = (0x3ff00000 + k) >>> 0; words[0] = Math.imul(w1, 0x9e3779b1) >>> 0; words[1] = w1; fixture.push(f64[0]) }
const members = (n) => fixture.slice(0, n).map((v) => ({ k: v }))
const UNIQUE = []
for (const n of [13, 64, 65, 80, 81, 200]) {
  UNIQUE.push([{ uniqueItems: true }, members(n), true])
  for (const at of [0, 3, n - 1]) UNIQUE.push([{ uniqueItems: true }, members(n).concat([{ k: fixture[at] }]), false, [at, n]])
  UNIQUE.push([{ type: 'array', items: { type: 'object' }, uniqueItems: true }, members(n).concat([{ k: fixture[7] }, { k: fixture[2] }, { k: fixture[7] }]), false, [2, n + 1]])
}
// Items whose one value is read through a getter, to count the reads a
// search makes: near n log n, where a search that compares every new item with
// every earlier one in its bucket reads n squared.
const readCounted = (n) => { const box = { reads: 0 }; const items = fixture.slice(0, n).map((v) => { const o = {}; Object.defineProperty(o, 'k', { get () { box.reads++; return v }, enumerable: true }); return o }); return { items, box } }

// useDefaults with a key holding undefined: [schema, document, filled].
const SCHEMA_DEF = JSON.parse(JSON.stringify({
  type: 'object',
  required: ['a'],
  properties: {
    a: { type: 'number', default: 1 },
    constructor: { type: 'string', default: 'c' },
    n: { type: 'object', properties: { b: { type: 'string', default: 'x' } } },
    z: { default: null },
  },
  dependentSchemas: { t: { properties: { u: { default: 'u' } } } },
}))
const DEFAULTS = () => [
  [SCHEMA_DEF, { a: undefined }, { a: 1, constructor: 'c', z: null }],
  [SCHEMA_DEF, { a: 2, n: { b: undefined } }, { a: 2, n: { b: 'x' }, constructor: 'c', z: null }],
  [SCHEMA_DEF, { a: 4, constructor: undefined, z: undefined }, { a: 4, constructor: 'c', z: null }],
  [SCHEMA_DEF, { a: 5, z: null, t: 1, u: undefined }, { a: 5, z: null, t: 1, u: 'u', constructor: 'c' }],
  [SCHEMA_DEF, { a: 6, t: undefined }, { a: 6, t: undefined, constructor: 'c', z: null }],
  [SCHEMA_DEF, Object.assign(Object.create(null), { a: undefined }), { a: 1, constructor: 'c', z: null }],
  [{ type: 'object', properties: { p: { type: 'integer', default: 1 } } }, { p: undefined }, { p: 1 }],
  [{ type: 'object', properties: { p: { type: ['integer', 'null'], default: 1 } } }, { p: null }, null],
]
const entries = (o) => show(Object.getOwnPropertyNames(o).sort().map((k) => [k, o[k] !== null && typeof o[k] === 'object' ? JSON.parse(show(o[k])) : o[k]]))

let failures = []
const fail = (m) => { failures.push(m); if (failures.length <= (+process.env.SHOW || 60)) console.log('  FAIL ' + m) }

async function main () {
  await gate.loadIr()
  const F = await import(at('index.v2.features.mjs'))
  const feats = ['metaschemas', 'formats', 'uri', 'draft7', 'defaults', 'uniqueItems', 'branchCollapse', 'patterns', 'richErrors', 'codegen'].map((n) => F[n])
  // The browser entry and the plugin's core are the table core: they take the
  // pieces, the import forms, every one a verdict can need with those above.
  await import(at('idna.mjs'))
  const piece = (n) => import(at(fs.existsSync(path.join(ROOT, 'lib/core/table/pieces', n + '.mjs')) ? `lib/core/table/pieces/${n}.mjs` : `lib/features/${n}.mjs`)).then((m) => m[n])
  const pieces = await Promise.all(['metaschemas', 'formats', 'uri', 'draft7', 'defaults', 'uniqueItems', 'branchCollapse', 'patterns', 'richErrors', 'codegen', 'pattern', 'deepEqual', 'more', 'unevaluated', 'dynamic', 'resources'].map(piece))
  const entry = async (file, table) => { const m = await import(at(file)); const V = m.Validator
    // Each feature the entry takes; the verdict core entry carries the schema-decided groups itself.
    for (const f of table ? pieces : feats) { try { V.use(f) } catch (e) { if (!/^ata2: feature \w+ is not one this Validator takes$/.test(e.message)) throw e } }
    return V
  }
  const Vb = await entry('index.v2.browser.mjs', true)
  const Ve = await entry('index.v2.edge.mjs')
  const Vc = await entry('index.v2.core.mjs', true)
  // The table core with every piece but lax (tests/_table_full.mjs).
  const Vt = (await import(at('tests/_table_full.mjs'))).Validator
  const aot = require(path.join(ROOT, 'lib/aot-impl'))
  const Module = require('node:module')
  const loadCjs = (src) => { const m = new Module('t'); m.filename = path.join(ROOT, 't-module.cjs'); m.paths = Module._nodeModulePaths(ROOT); m._compile(src, m.filename); return m.exports }

  const vpath = (V, tier) => ({ fills: true, async: true, build: async (s, o) => {
    let v
    try { v = new V(s, o); v.isValidObject(null) } catch (e) { if (/^ata2:/.test(String(e && e.message))) return null; throw e }
    if (tier && v._tierUp && !(await v._tierUp())) return null
    return { validate: (d) => v.validate(d), isValid: (d) => v.isValidObject(d) }
  } })
  const PATHS = {
    ...gate.PATHS,
    'v2 browser entry': vpath(Vb),
    'v2 browser entry, tiered up': vpath(Vb, true),
    'v2 verdict core entry': vpath(Ve),
    'v2 verdict core entry, tiered up': vpath(Ve, true),
    'v2 plugin core entry': vpath(Vc),
    'v2 table core, every piece': vpath(Vt),
    // The generator entry points called directly, each answering on its own:
    // validate() takes its verdict from the verdict function, so the error
    // generator's own verdict and the closure fallback (compileToJS) were
    // never compared. Dependent cases only; they report no uniqueItems pair.
    ...directPaths(),
    'v1 compat': { fills: false, build: (s) => { const a = new Compat({ strict: false, validateSchema: false }); const f = a.compile(s); return { validate: (d) => ({ valid: f(d), errors: f.errors || [] }), isValid: (d) => f(d) } } },
  }

  function directPaths () {
    const jc = require(path.join(ROOT, 'lib/js-compiler.js'))
    const VALID = { valid: true, errors: [] }
    const out = {}
    out['compileToJS (closure fallback)'] = { direct: true, build: (s) => { const f = jc.compileToJS(s, null, null); return typeof f === 'function' ? { isValid: (d) => f(d), validate: (d) => ({ valid: f(d), errors: [] }) } : null } }
    for (const eng of ['v8', 'jsc', 'jsc-aot']) {
      const under = (g) => { const prev = jc.setTargetEngine(eng); try { return g() } finally { jc.setTargetEngine(prev) } }
      out[`compileToJSCodegenWithErrors, its own verdict, ${eng}`] = { direct: true, build: (s) => { const f = under(() => jc.compileToJSCodegenWithErrors(s, null, null, { runtimeShape: true })); return typeof f === 'function' ? { isValid: (d) => f(d, true).valid, validate: (d) => f(d, true) } : null } }
      out[`compileToJSCombined, runtime shape, ${eng}`] = { direct: true, build: (s) => { const f = under(() => jc.compileToJSCombined(s, VALID, null, null, { runtimeShape: true })); return typeof f === 'function' ? { isValid: (d) => f(d).valid, validate: (d) => f(d) } : null } }
    }
    return out
  }

  // Verdicts.
  const verdictCases = DEPENDENT.map((c) => ['dependent', ...c]).concat(UNIQUE.map((c) => ['uniqueItems', ...c]))
  const counted = {}
  const pairs = {}
  for (const [name, P] of Object.entries(PATHS)) {
    counted[name] = 0
    for (const [group, schema, doc, want, pair] of verdictCases) {
      if (P.direct && group !== 'dependent') continue
      let p
      try { p = P.async ? await P.build(schema, undefined) : P.build(schema, undefined) } catch (e) { if (/^ata2: /.test(String(e && e.message))) continue; fail(`${name} | ${group} | build threw ${e && e.message} | ${show(schema)}`); continue }
      if (p === null) continue
      counted[name]++
      // JSON text carries what JSON can, and these documents read as they serialize.
      const d = P.json ? JSON.parse(JSON.stringify(doc)) : doc
      for (let i = 0; i < (P.json ? 1 : 3); i++) {
        let ok, r
        try { ok = p.isValid(structuredClone(d)); r = p.validate(structuredClone(d)) } catch (e) { fail(`${name} | ${group} | threw ${e && e.message} | ${show(schema)} | ${show(doc).slice(0, 120)}`); break }
        if (ok !== want || r.valid !== want) { fail(`${name} | ${group} | isValid ${ok} validate ${r.valid}, want ${want} | ${show(schema)} | ${show(doc).slice(0, 120)}`); break }
        // The pair an error reports: the first item with a later equal, and
        // its first later equal. A module that reports only ATA9000 has none.
        // The nodes form gives each error's instancePath and message, no
        // keyword or params: its verdicts are compared, not the pair.
        if (pair && i === 0 && P.branches !== false) {
          const e = (r.errors || []).find((x) => x.keyword === 'uniqueItems')
          if (e === undefined && !(P.abort && r.errors.length === 1 && r.errors[0].code === 'ATA9000')) fail(`${name} | uniqueItems | no uniqueItems error | n=${doc.length}`)
          else if (e !== undefined) {
            pairs[name] = (pairs[name] || 0) + 1
            if (e.params.i !== pair[0] || e.params.j !== pair[1]) fail(`${name} | uniqueItems pair ${e.params.i},${e.params.j}, want ${pair[0]},${pair[1]} | n=${doc.length}`)
          }
        }
      }
    }
  }

  // Reads of colliding items: 1,000 against 4,000.
  const growth = {}
  for (const [name, P] of Object.entries(PATHS)) {
    if (P.json) continue
    let p
    try { p = P.async ? await P.build({ uniqueItems: true }, undefined) : P.build({ uniqueItems: true }, undefined) } catch (e) { if (/^ata2: /.test(String(e && e.message))) continue; throw e }
    if (p === null) continue
    const r = [1000, 4000].map((n) => { const c = readCounted(n); const ok = p.isValid(c.items) && p.validate(c.items).valid; if (ok !== true) fail(`${name} | uniqueItems | ${n} colliding distinct items rejected`); return c.box.reads })
    growth[name] = r[1] / r[0]
    if (!(r[1] / r[0] < 7)) fail(`${name} | uniqueItems | reads grew ${(r[1] / r[0]).toFixed(1)}x for 4x the colliding items (${r[0]} to ${r[1]})`)
  }

  // Defaults: the paths that fill under useDefaults: true.
  const fillers = {}
  for (const [name, P] of Object.entries(PATHS)) {
    const ref = P.ref || {}
    if (!P.fills || ref.useDefaults !== true) continue
    fillers[name] = P
  }
  fillers['v2 browser entry, defaults'] = { ...vpath(Vb), opts: { useDefaults: true } }
  fillers['v2 browser entry, defaults, tiered up'] = { ...vpath(Vb, true), opts: { useDefaults: true } }
  fillers['v2 verdict core entry, defaults'] = { ...vpath(Ve), opts: { useDefaults: true } }
  fillers['v2 verdict core entry, defaults, tiered up'] = { ...vpath(Ve, true), opts: { useDefaults: true } }
  fillers['v2 plugin core entry, defaults'] = { ...vpath(Vc), opts: { useDefaults: true } }
  fillers['Validator, defaults, 200 calls'] = { fills: true, warm: 200, build: (s, o) => { const v = new Validator(s, { ...o, useDefaults: true }); return { validate: (d) => v.validate(d), isValid: (d) => v.isValidObject(d) } } }
  fillers['interpreted engine, defaults, 200 calls'] = { fills: true, warm: 200, build: (s, o) => { const v = new Validator(s, { ...o, useDefaults: true, engine: 'interpreter' }); return { validate: (d) => v.validate(d), isValid: (d) => v.isValidObject(d) } } }
  fillers['module applyDefaults'] = { fills: true, build: (s) => { const src = aot.toStandaloneModule(new Validator(s, { useDefaults: true }), { format: 'cjs', onWarning () {} }); if (!src) return null; const m = loadCjs(src); if (typeof m.applyDefaults !== 'function') return null; return { validate: (d) => { m.applyDefaults(d); return m.validate(d) }, isValid: (d) => m.isValid(d) } } }
  // parse() is refused where the key set cannot be proven (dependentSchemas): declined there.
  fillers['parse()'] = { fills: true, parse: true, build: (s) => { const v = new Validator(s, { useDefaults: true }); try { v.parse({}) } catch (e) { if (/cannot be proven/.test(e.message)) return null } return { parse: (d) => v.parse(d) } } }
  for (const [name, P] of Object.entries(fillers)) {
    counted[name] = counted[name] || 0
    for (const [schema, doc, want] of DEFAULTS()) {
      let p
      try { p = P.async ? await P.build(schema, P.opts) : P.build(schema, P.opts) } catch (e) { if (/^ata2: /.test(String(e && e.message))) continue; fail(`${name} | defaults | build threw ${e && e.message}`); continue }
      if (p === null) continue
      counted[name]++
      for (let i = 0; i < (P.warm || 3); i++) {
        const d = structuredClone(doc)
        if (Object.getPrototypeOf(doc) === null) Object.setPrototypeOf(d, null)
        const expect = want === null ? structuredClone(doc) : want
        if (P.parse) {
          let out
          try { out = p.parse(d) } catch (e) { fail(`${name} | defaults | parse threw ${e.message} | ${show(doc)}`); break }
          const keep = Object.fromEntries(Object.entries(expect).filter(([, v]) => v !== undefined))
          if (show(out) !== show(Object.fromEntries(Object.entries(out).filter(([k]) => k in keep))) || entries(Object.fromEntries(Object.entries(out).filter(([, v]) => v !== undefined))) !== entries(keep)) { fail(`${name} | defaults | parse ${show(out)}, want ${show(keep)}`); break }
          continue
        }
        let r
        try { r = p.validate(d) } catch (e) { fail(`${name} | defaults | threw ${e.message} | ${show(doc)}`); break }
        if (!r.valid) { fail(`${name} | defaults | rejected ${show(doc)}: ${show(r.errors && r.errors[0] && r.errors[0].message)}`); break }
        if (entries(d) !== entries(expect)) { fail(`${name} | defaults | ${show(doc)} filled to ${show(d)}, want ${show(expect)}`); break }
      }
    }
  }

  for (const [name, n] of Object.entries(counted)) if (n === 0) fail(`${name} took no case`)
  // Every path that took the uniqueItems cases compared a reported pair.
  for (const name of Object.keys(PATHS)) if (!PATHS[name].direct && PATHS[name].branches !== false && counted[name] > DEPENDENT.length && !pairs[name]) fail(`${name} compared no uniqueItems pair`)
  gate.cleanup()
  if (failures.length) {
    const by = {}
    for (const f of failures) { const k = f.split(' | ').slice(0, 2).join(' | '); by[k] = (by[k] || 0) + 1 }
    for (const [k, n] of Object.entries(by)) console.log(`  ${n}\t${k}`)
    console.log(`\n${failures.length} failures`); process.exit(1)
  }
  console.log(`ok: ${verdictCases.length} verdict cases and ${DEFAULTS().length} default fills on ${Object.keys(counted).length} paths`)
}
main().catch((e) => { console.error(e); process.exit(1) })
