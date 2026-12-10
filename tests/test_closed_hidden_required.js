'use strict'
// A closed object whose listed names are all required used to be checked by
// counting its keys: when every required name is there and the object
// enumerates exactly that many keys, nothing is extra. That holds only when
// the required names found are among the keys enumerated. A required name held
// non-enumerable (or a hidden getter) is found by its name and not counted,
// and one extra enumerable key then made the count come out right: the object
// was accepted with a key additionalProperties: false forbids.
//
// The reference is the rule the engines follow for a value built in the
// process, written out here rather than taken from an engine: a keyword that
// looks a property up by name sees every own property of the object,
// enumerable or not; a keyword that enumerates the object's keys sees only its
// own enumerable keys; inherited properties are absent. So a hidden required
// name is there for `required`, and additionalProperties rejects any own
// enumerable key that is not declared. Removal and defaults descend into the
// object and never delete, overwrite or redefine a hidden property: the
// removing answer is the verdict plus every own property of the document,
// enumerable or not, after the call.
//
// Each document is answered by every path the gate knows (scripts/gate.js
// PATHS) and by the entries and module forms the gate does not build.
// Documents are built afresh for every call: a clone would drop the hidden
// and inherited names and the test would check nothing.
//
//   node tests/test_closed_hidden_required.js            assert
//   node tests/test_closed_hidden_required.js --report   list every difference

process.env.ATA_NO_SMALL_TWIN = '1'
const path = require('node:path')
const { pathToFileURL } = require('node:url')

const ROOT = path.join(__dirname, '..')
const REPORT = process.argv.includes('--report')
const NO_EVAL = process.argv.includes('--no-eval')

if (NO_EVAL) {
  // The same block as tests/test_no_eval.js, before anything is loaded.
  process.env.ATA_NO_NATIVE = '1'
  const RealFunction = Function
  globalThis.eval = () => { throw new EvalError('eval is blocked') }
  Object.defineProperty(globalThis, 'Function', {
    value: new Proxy(RealFunction, {
      construct () { throw new EvalError('new Function is blocked') },
      apply (t, self, args) { if (args.length > 0) throw new EvalError('Function(source) is blocked'); return Reflect.apply(t, self, args) },
    }),
    writable: true,
    configurable: true,
  })
}

const { Validator } = require(ROOT)

// ---- schemas ---------------------------------------------------------------

const names = (n) => Array.from({ length: n }, (_, i) => 'p' + i)
const closed = (n, how = 'ap') => {
  const ks = names(n)
  const s = { type: 'object', properties: {}, required: ks.slice() }
  for (const k of ks) s.properties[k] = { type: 'integer' }
  if (how === 'ap') s.additionalProperties = false
  else if (how === 'uneval') s.unevaluatedProperties = false
  else if (how === 'pattern') { s.patternProperties = { '^x_': { type: 'string' } }; s.additionalProperties = false }
  else if (how === 'untyped') { delete s.type; s.additionalProperties = false }
  return s
}
// 8 and 9 sit either side of the verdict generator's change of form (CHAIN_MAX
// in lib/js-compiler.js), 15 and 16 either side of the module's name lookup.
const SIZES = [1, 2, 5, 7, 8, 9, 10, 11, 12, 15, 16]
const SHAPES = []
// `ref`: the verdict under the rule above. `remove`: what removeAdditional
// deletes, own enumerable undeclared keys of a closed object reached through
// properties, items or $ref (not inside oneOf, and not for
// unevaluatedProperties, which removal does not read).
for (const how of ['ap', 'uneval', 'pattern', 'untyped']) {
  for (const n of SIZES) {
    const inner = closed(n, how)
    const ok = (d) => closedOk(d, n, how)
    const rm = (d) => removeIn(d, n, how)
    SHAPES.push({ label: `${how} n=${n} root`, n, schema: inner, at: (d) => d, ref: ok, remove: rm })
    SHAPES.push({ label: `${how} n=${n} nested`, n, schema: { type: 'object', properties: { a: inner, b: { type: 'integer' } }, required: ['a', 'b'], additionalProperties: false }, at: (d) => ({ a: d, b: 1 }), ref: (o) => isObj(o) && Object.hasOwn(o, 'a') && Object.hasOwn(o, 'b') && Number.isInteger(o.b) && Object.keys(o).every((k) => k === 'a' || k === 'b') && ok(o.a), remove: (o) => rm(o.a) })
    SHAPES.push({ label: `${how} n=${n} items`, n, schema: { type: 'array', items: inner }, at: (d) => [okDoc(n), d], ref: (a) => Array.isArray(a) && a.every(ok), remove: (a) => a.forEach(rm) })
  }
}
// A branch: oneOf of two closed objects that differ in their names.
const qOk = (d) => isObj(d) && Object.hasOwn(d, 'q') && typeof d.q === 'string' && Object.keys(d).every((k) => k === 'q')
SHAPES.push({ label: 'oneOf of closed', n: 3, schema: { oneOf: [closed(3), { type: 'object', properties: { q: { type: 'string' } }, required: ['q'], additionalProperties: false }] }, at: (d) => d, ref: (d) => (closedOk(d, 3, 'ap') ? 1 : 0) + (qOk(d) ? 1 : 0) === 1, remove: () => {} })
SHAPES.push({ label: 'allOf + uneval', n: 2, schema: { allOf: [{ properties: { p0: { type: 'integer' }, p1: { type: 'integer' } }, required: ['p0', 'p1'] }], unevaluatedProperties: false, type: 'object' }, at: (d) => d, ref: (d) => closedOk(d, 2, 'uneval'), remove: () => {} })
// A definition behind $ref.
SHAPES.push({ label: '$ref to closed', n: 5, schema: { $defs: { c: closed(5) }, type: 'object', properties: { r: { $ref: '#/$defs/c' } }, required: ['r'] }, at: (d) => ({ r: d }), ref: (o) => isObj(o) && Object.hasOwn(o, 'r') && closedOk(o.r, 5, 'ap'), remove: (o) => removeIn(o.r, 5, 'ap') })

// The closed object held under a hidden name: `required` and `properties`
// find it by name and check it, and removal descends into it and deletes its
// extra keys while the hidden name itself stays as it was.
for (const n of [1, 5, 9, 12]) {
  const inner = closed(n)
  const hideAt = (o, k) => { const x = o[k]; delete o[k]; return Object.defineProperty(o, k, { value: x, enumerable: false }) }
  SHAPES.push({ label: `ap n=${n} nested under a hidden name`, n, schema: { type: 'object', properties: { a: inner, b: { type: 'integer' } }, required: ['a', 'b'], additionalProperties: false }, at: (d) => hideAt({ a: d, b: 1 }, 'a'), ref: (o) => isObj(o) && Object.hasOwn(o, 'a') && Object.hasOwn(o, 'b') && Number.isInteger(o.b) && Object.keys(o).every((k) => k === 'a' || k === 'b') && closedOk(o.a, n, 'ap'), remove: (o) => removeIn(o.a, n, 'ap') })
  SHAPES.push({ label: `$ref n=${n} under a hidden name`, n, schema: { $defs: { c: inner }, type: 'object', properties: { r: { $ref: '#/$defs/c' } }, required: ['r'] }, at: (d) => hideAt({ r: d }, 'r'), ref: (o) => isObj(o) && Object.hasOwn(o, 'r') && closedOk(o.r, n, 'ap'), remove: (o) => removeIn(o.r, n, 'ap') })
}

// dependentRequired and dependentSchemas beside a closed all-required object.
// Both look their trigger up by name, so a hidden trigger is there, and a
// trigger holding undefined is absent, as `required` reads it (1.x b304447).
// An enumerable key holding undefined is still a key additionalProperties
// enumerates.
const present = (d, k) => Object.hasOwn(d, k) && d[k] !== undefined
for (const n of [1, 2, 7, 9, 12]) {
  const dr = closed(n); dr.dependentRequired = { p0: ['p' + (n - 1)], zz: ['p0'] }
  SHAPES.push({ label: `ap n=${n} dependentRequired`, n, schema: dr, at: (d) => d, ref: (d) => closedOk(d, n, 'ap'), remove: (d) => removeIn(d, n, 'ap') })
  const ds = closed(n); ds.dependentSchemas = { zz: { required: ['qq'] }, p0: { properties: { p0: { minimum: 0 } } } }
  SHAPES.push({ label: `ap n=${n} dependentSchemas`, n, schema: ds, at: (d) => d, ref: (d) => closedOk(d, n, 'ap') && !present(d, 'zz') && d.p0 >= 0, remove: (d) => removeIn(d, n, 'ap') })
  const dsn = { type: 'object', properties: { a: ds, b: { type: 'integer' } }, required: ['a', 'b'], additionalProperties: false }
  SHAPES.push({ label: `ap n=${n} dependentSchemas nested`, n, schema: dsn, at: (d) => ({ a: d, b: 1 }), ref: (o) => isObj(o) && Object.keys(o).every((k) => k === 'a' || k === 'b') && closedOk(o.a, n, 'ap') && !present(o.a, 'zz') && o.a.p0 >= 0, remove: (o) => removeIn(o.a, n, 'ap') })
}

function okDoc (n) { const d = {}; for (const k of names(n)) d[k] = 1; return d }
function isObj (d) { return typeof d === 'object' && d !== null && !Array.isArray(d) }
// The closed object under the rule: each required name its own property (by
// name, enumerable or not) holding an integer; each own enumerable key
// declared, or under `pattern` a string at a key matching ^x_.
function closedOk (d, n, how) {
  if (!isObj(d)) return how === 'untyped' && !Array.isArray(d)
  const ks = names(n)
  if (!ks.every((k) => Object.hasOwn(d, k) && Number.isInteger(d[k]))) return false
  return Object.keys(d).every((k) => ks.includes(k) || (how === 'pattern' && /^x_/.test(k) && typeof d[k] === 'string'))
}
function removeIn (d, n, how) {
  if (!isObj(d) || how === 'uneval') return
  const ks = names(n)
  for (const k of Object.keys(d)) if (!ks.includes(k) && !(how === 'pattern' && /^x_/.test(k))) delete d[k]
}
// Every own property of a document, enumerable or not, with its attributes:
// what a removing or defaulting call left, hidden properties included.
function sig (x) {
  if (typeof x !== 'object' || x === null) return JSON.stringify(x)
  const parts = []
  for (const k of Object.getOwnPropertyNames(x)) {
    if (Array.isArray(x) && k === 'length') continue
    const p = Object.getOwnPropertyDescriptor(x, k)
    parts.push(`${JSON.stringify(k)}${p.enumerable ? '' : '~'}${p.writable === false ? '!' : ''}:${p.get ? 'get' : sig(p.value)}`)
  }
  return (Array.isArray(x) ? '[' : '{') + parts.join(',') + (Array.isArray(x) ? ']' : '}')
}

// ---- documents --------------------------------------------------------------
// Each kind: (n) => object. `extra`: the object carries one more enumerable
// key than its enumerable required names, so its key count may equal n.
const hide = (d, k) => Object.defineProperty(d, k, { value: 1, enumerable: false })
const KINDS = {
  // Rejected: the extra key is one a closed object forbids.
  'hidden required + extra': (n) => { const d = okDoc(n); delete d.p0; d.zz = 1; return hide(d, 'p0') },
  'hidden required (last) + extra': (n) => { const d = okDoc(n); const k = 'p' + (n - 1); delete d[k]; d.zz = 1; return hide(d, k) },
  'two hidden + two extra': (n) => { const d = okDoc(n); if (n < 2) { delete d.p0; d.zz = 1; return hide(d, 'p0') } delete d.p0; delete d.p1; d.zz = 1; d.zy = 1; hide(d, 'p0'); return hide(d, 'p1') },
  'hidden getter + extra': (n) => { const d = okDoc(n); delete d.p0; d.zz = 1; return Object.defineProperty(d, 'p0', { get: () => 1, enumerable: false }) },
  'inherited required + extra': (n) => { const own = okDoc(n); delete own.p0; own.zz = 1; return Object.assign(Object.create({ p0: 1 }), own) },
  'null prototype, hidden + extra': (n) => { const d = Object.assign(Object.create(null), okDoc(n)); delete d.p0; d.zz = 1; return hide(d, 'p0') },
  'class instance, hidden + extra': (n) => { const d = Object.assign(new (class X {})(), okDoc(n)); delete d.p0; d.zz = 1; return hide(d, 'p0') },
  // Accepted: a hidden required name is there for `required`, and nothing
  // the object enumerates is extra.
  'hidden required, no extra': (n) => { const d = okDoc(n); delete d.p0; return hide(d, 'p0') },
  'hidden required (last), no extra': (n) => { const d = okDoc(n); const k = 'p' + (n - 1); delete d[k]; return hide(d, k) },
  'hidden getter, no extra': (n) => { const d = okDoc(n); delete d.p0; return Object.defineProperty(d, 'p0', { get: () => 1, enumerable: false }) },
  'null prototype, hidden, no extra': (n) => { const d = Object.assign(Object.create(null), okDoc(n)); delete d.p0; return hide(d, 'p0') },
  'class instance, hidden, no extra': (n) => { const d = Object.assign(new (class X {})(), okDoc(n)); delete d.p0; return hide(d, 'p0') },
  'hidden required + key matching a pattern': (n) => { const d = okDoc(n); delete d.p0; d.x_a = 's'; return hide(d, 'p0') },
  // Accepted: a hidden key that is not listed is not enumerated.
  'hidden extra only': (n) => Object.defineProperty(okDoc(n), 'zz', { value: 1, enumerable: false }),
  'hidden required + hidden extra': (n) => { const d = okDoc(n); delete d.p0; hide(d, 'p0'); return Object.defineProperty(d, 'zz', { value: 1, enumerable: false }) },
  'plain valid': (n) => okDoc(n),
  // A key walk must not depend on the order or the prototype of a valid object.
  'valid, keys reversed': (n) => { const d = {}; for (const k of names(n).reverse()) d[k] = 1; return d },
  'valid, null prototype': (n) => Object.assign(Object.create(null), okDoc(n)),
  'valid, class instance': (n) => Object.assign(new (class Y {})(), okDoc(n)),
  'valid, prototype with an enumerable key': (n) => Object.assign(Object.create({ zz: 1 }), okDoc(n)),
  // Rejected: an inherited name is absent.
  'inherited required, no extra': (n) => { const own = okDoc(n); delete own.p0; return Object.assign(Object.create({ p0: 1 }), own) },
  'plain extra': (n) => Object.assign(okDoc(n), { zz: 1 }),
  // Keys holding undefined. A required name holding one is absent; an
  // undeclared one is a key additionalProperties enumerates; a hidden one is
  // neither enumerated nor present.
  'required holding undefined': (n) => Object.assign(okDoc(n), { p0: undefined }),
  'hidden required holding undefined': (n) => { const d = okDoc(n); delete d.p0; return Object.defineProperty(d, 'p0', { value: undefined, enumerable: false }) },
  'hidden writable required holding undefined': (n) => { const d = okDoc(n); delete d.p0; return Object.defineProperty(d, 'p0', { value: undefined, enumerable: false, writable: true, configurable: true }) },
  'extra holding undefined': (n) => Object.assign(okDoc(n), { zz: undefined }),
  'hidden extra holding undefined': (n) => Object.defineProperty(okDoc(n), 'zz', { value: undefined, enumerable: false }),
  'hidden required + extra holding undefined': (n) => { const d = okDoc(n); delete d.p0; d.zz = undefined; return hide(d, 'p0') },
}

// ---- paths -----------------------------------------------------------------

async function entries () {
  const out = {}
  const add = (name, mk) => { out[name] = mk }
  const plain = (V, o) => (s) => { const v = new V(s, o); return { isValid: (d) => v.isValidObject(d), validate: (d) => v.validate(d).valid } }
  add('Validator', (s) => { const v = new Validator(s); return { isValid: (d) => v.isValidObject(d), validate: (d) => v.validate(d).valid, parse: (d) => { try { v.parse(d); return true } catch (e) { if (/not available/.test(String(e && e.message))) return null; if (e && Array.isArray(e.errors)) return false; throw e } }, standard: (d) => !v['~standard'].validate(d).issues } })
  add('Validator warm', (s) => { const v = new Validator(s); for (let i = 0; i < 120; i++) v.isValidObject(i % 2 ? {} : []); return { isValid: (d) => v.isValidObject(d), validate: (d) => v.validate(d).valid } })
  // Removal: the answer is the verdict and every own property of the
  // document after the call (sig), hidden ones included.
  const removing = (o) => (s) => { const v = new Validator(s, { removeAdditional: true, ...o }); return { removed: (d) => { const ok = v.isValidObject(d); return ok && sig(d) } } }
  add('Validator removeAdditional', removing({}))
  add('Validator removeAdditional interpreter', removing({ engine: 'interpreter' }))
  add('Validator useDefaults', plain(Validator, { useDefaults: true }))
  add('Validator interpreter', plain(Validator, { engine: 'interpreter' }))
  const imp = (f) => import(pathToFileURL(path.join(ROOT, f)).href)
  for (const f of ['index.v2.browser.mjs', 'index.v2.full.mjs', 'index.v2.edge.mjs', 'index.edge.mjs', 'lite.mjs']) {
    let M
    try { M = await imp(f) } catch (e) { if (NO_EVAL) continue; throw e }
    if (!M.Validator) continue
    add(f, (s) => { let v; try { v = new M.Validator(s); v.isValidObject(null) } catch (e) { if (/^ata2:/.test(String(e && e.message))) return null; throw e } return { isValid: (d) => v.isValidObject(d), validate: (d) => v.validate(d).valid, standard: v['~standard'] ? (d) => !v['~standard'].validate(d).issues : undefined } })
  }
  const compat = require(path.join(ROOT, 'compat.js'))
  const Ajvish = compat.default || compat.Ajv || compat
  if (typeof Ajvish === 'function') add('compat', (s) => { const a = new Ajvish({ allErrors: false }); const f = a.compile(s); return { validate: (d) => f(d) } })
  if (!NO_EVAL) {
    // The standalone module in each target engine's form (the forms differ in
    // how a closed object's keys are counted and walked).
    const { toStandaloneModule } = require(path.join(ROOT, 'lib/aot'))
    const { setTargetEngine } = require(path.join(ROOT, 'lib/js-compiler'))
    const Module = require('node:module')
    let seq = 0
    const loadCjs = (src) => { const m = new Module('closed-' + seq); m.filename = path.join(ROOT, `closed-module-${seq++}.cjs`); m.paths = Module._nodeModulePaths(ROOT); m._compile(src, m.filename); return m.exports }
    for (const eng of ['v8', 'jsc', 'jsc-aot']) {
      add('module, ' + eng, (s) => {
        const prev = setTargetEngine(eng)
        let src
        try { src = toStandaloneModule(new Validator(structuredClone(s)), { format: 'cjs' }) } finally { setTargetEngine(prev) }
        if (!src) return null
        const m = loadCjs(src)
        return { isValid: (d) => m.isValid(d), validate: (d) => m.validate(d).valid }
      })
    }
    const gate = require(path.join(ROOT, 'scripts/gate.js'))
    await gate.loadIr()
    for (const [name, P] of Object.entries(gate.PATHS)) {
      add('gate: ' + name, async (s) => { const p = P.async ? await P.build(s) : P.build(s); if (p === null) return null; return { isValid: (d) => p.isValid(d), validate: (d) => { const r = p.validate(d); return typeof r === 'boolean' ? r : r.valid } } })
    }
    out._cleanup = gate.cleanup
  }
  return out
}

// ---- run -------------------------------------------------------------------

// Defaults beside a hidden name: every declared property carries a default,
// and the hidden one is there by name, so nothing is written to it.
function defaultsCheck () {
  let checks = 0; const bad = []
  for (const how of ['ap', 'pattern', 'untyped']) {
    for (const n of [1, 5, 8, 9, 12]) {
      const schema = closed(n, how)
      for (const k of names(n)) schema.properties[k].default = 7
      // At the root, and under a hidden name the passes descend into.
      const wrapped = { type: 'object', properties: { a: schema }, required: ['a'] }
      const under = (d) => Object.defineProperty({}, 'a', { value: d, enumerable: false })
      for (const [s, at, inner] of [[schema, (d) => d, (o) => o], [wrapped, under, (o) => o.a]]) {
      for (const opts of [{ useDefaults: true }, { useDefaults: true, removeAdditional: true }, { useDefaults: true, engine: 'interpreter' }, { useDefaults: true, removeAdditional: true, engine: 'interpreter' }]) {
        const v = new Validator(s, opts)
        for (const kname of ['hidden required, no extra', 'hidden required + extra', 'hidden getter + extra', 'hidden getter, no extra', 'hidden required + hidden extra', 'required holding undefined', 'extra holding undefined']) {
          for (let r = 0; r < 3; r++) {
            const d = at(KINDS[kname](n))
            const exp = at(KINDS[kname](n))
            if (opts.removeAdditional) removeIn(inner(exp), n, how)
            // useDefaults fills a key holding undefined (1.x 251a31a). A
            // hidden name holding undefined is not among these kinds: the
            // fill passes write it, and whether they should is not settled.
            for (const k of names(n)) { const p = Object.getOwnPropertyDescriptor(inner(exp), k); if (p && p.enumerable && 'value' in p && p.value === undefined) inner(exp)[k] = 7 }
            // The hidden p0 is held as it was whatever the verdict.
            const hid = (o) => { const p = Object.getOwnPropertyDescriptor(inner(o), 'p0'); return p && !p.enumerable ? '|' + sig(Object.defineProperty({}, 'p0', p)) : '' }
            const want = (closedOk(inner(exp), n, how) && sig(exp)) + hid(exp)
            let got
            try { got = (v.isValidObject(d) && sig(d)) + hid(d) } catch (e) { got = 'threw: ' + String(e && e.message).slice(0, 80) }
            checks++
            if (got !== want) bad.push(`defaults ${JSON.stringify(opts)} | ${how} n=${n}${s === wrapped ? ' under a hidden name' : ''} | ${kname}: want ${want}, got ${got}`)
          }
        }
      }
      }
    }
  }
  return { checks, bad }
}

async function main () {
  const E = await entries()
  const cleanup = E._cleanup; delete E._cleanup
  let checks = 0; let diffs = 0; let built = 0; const builtBy = new Map()
  const byEntry = new Map(); const first = new Map()
  for (const { label, schema, at, n, ref, remove } of SHAPES) {
    for (const [ename, mk] of Object.entries(E)) {
      let p
      try { p = await mk(schema) } catch (e) { if (REPORT) console.log(`build threw: ${ename} | ${label}: ${String(e.message).slice(0, 100)}`); continue }
      if (!p) continue
      built++; builtBy.set(ename, (builtBy.get(ename) || 0) + 1)
      for (const [kname, kind] of Object.entries(KINDS)) {
        if (kname.includes('pattern') && !label.startsWith('pattern')) continue
        const want = ref(at(kind(n)))
        // A path that takes JSON text answers the document JSON can carry,
        // which has no hidden or inherited name.
        const wantJson = ref(JSON.parse(JSON.stringify(at(kind(n)))))
        const wantRemoved = (() => { const d = at(kind(n)); remove(d); return ref(d) && sig(d) })()
        for (const [m, f] of Object.entries(p)) {
          if (typeof f !== 'function') continue
          const exp = m === 'removed' ? wantRemoved : ename.endsWith('JSON text') ? wantJson : want
          // Three times: a path may change form after its first calls.
          for (let r = 0; r < 3; r++) {
            let got
            try { got = f(at(kind(n))) } catch (e) { got = 'threw: ' + String(e && e.message).slice(0, 80) }
            if (got === null) continue
            checks++
            if (got !== exp) {
              diffs++
              const k = `${ename}.${m}`
              byEntry.set(k, (byEntry.get(k) || 0) + 1)
              const fk = `${k} | ${kname}`
              if (!first.has(fk)) first.set(fk, `${label}: want ${exp}, got ${got}`)
            }
          }
        }
      }
    }
  }
  if (cleanup) cleanup()
  const dc = defaultsCheck()
  checks += dc.checks; diffs += dc.bad.length
  for (const b of dc.bad) if (!first.has(b)) first.set(b, '')
  if (REPORT) {
    console.log(`entries ${Object.keys(E).length}, built ${built}, checks ${checks}, differences ${diffs}`)
    for (const [k, c] of [...byEntry].sort()) console.log(`  ${k}: ${c}`)
    for (const [k, v] of first) console.log(`  first ${k} | ${v}`)
  }
  // A path that built nothing would pass by checking nothing. The nodes
  // form refuses additionalProperties, so it builds none of these schemas
  // by design, which it says by its reason; it is held to the rule on
  // objects of every kind by tests/test_object_kinds_modules.mjs.
  const REFUSES_CLOSED = new Set(['gate: nodes', "gate: nodes, kernel for the schema's checks", 'gate: nodes, no defaults'])
  const none = Object.keys(E).filter((e) => !builtBy.get(e) && !REFUSES_CLOSED.has(e))
  if (none.length) { console.error(`FAIL closed object, hidden required name: no schema built on ${none.join(', ')}`); process.exit(1) }
  if (diffs) {
    if (!REPORT) for (const [k, v] of [...first].slice(0, 20)) console.error(`  ${k} | ${v}`)
    console.error(`FAIL closed object, hidden required name: ${diffs} of ${checks} answers differ from the rule`)
    process.exit(1)
  }
  console.log(`ok closed object, hidden required name: ${checks} answers across ${Object.keys(E).length} entries (${built} built paths) follow the rule${NO_EVAL ? ' (eval blocked)' : ''}`)
  if (!NO_EVAL && !REPORT) {
    // The same documents where code generation is unavailable.
    const r = require('node:child_process').spawnSync(process.execPath, [__filename, '--no-eval'], { stdio: 'inherit' })
    if (r.status !== 0) process.exit(r.status || 1)
  }
}

main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1) })
