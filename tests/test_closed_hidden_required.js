'use strict'
// A closed object whose listed names are all required can be checked by
// counting its keys: when every required name is there and the object
// enumerates exactly that many keys, nothing is extra. That holds only when
// the required names it found are among the keys it enumerates. A required
// name held non-enumerable (or inherited, or a hidden getter) is found by its
// name and not counted, and one extra enumerable key then made the count come
// out right: the object was accepted with a key additionalProperties: false
// forbids.
//
// Every document here is built in the process, as JSON text cannot carry a
// hidden or inherited name. Each is answered by every path the gate knows
// (scripts/gate.js PATHS) and by the entries and module forms the gate does not
// build, and compared with a reference that validates the document as JSON
// sees it: JSON.parse(JSON.stringify(doc)) through the interpreted engine.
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
const SIZES = [1, 2, 5, 10, 11, 12, 16]
const SHAPES = []
for (const how of ['ap', 'uneval', 'pattern', 'untyped']) {
  for (const n of SIZES) {
    const inner = closed(n, how)
    SHAPES.push({ label: `${how} n=${n} root`, schema: inner, at: (d) => d })
    SHAPES.push({ label: `${how} n=${n} nested`, schema: { type: 'object', properties: { a: inner, b: { type: 'integer' } }, required: ['a', 'b'], additionalProperties: false }, at: (d) => ({ a: d, b: 1 }) })
    SHAPES.push({ label: `${how} n=${n} items`, schema: { type: 'array', items: inner }, at: (d) => [okDoc(n), d] })
  }
}
// A branch: oneOf of two closed objects that differ in their names.
SHAPES.push({ label: 'oneOf of closed', schema: { oneOf: [closed(3), { type: 'object', properties: { q: { type: 'string' } }, required: ['q'], additionalProperties: false }] }, at: (d) => d })
SHAPES.push({ label: 'allOf + uneval', schema: { allOf: [{ properties: { p0: { type: 'integer' }, p1: { type: 'integer' } }, required: ['p0', 'p1'] }], unevaluatedProperties: false, type: 'object' }, at: (d) => d, n: 2 })
// A definition behind $ref.
SHAPES.push({ label: '$ref to closed', schema: { $defs: { c: closed(5) }, type: 'object', properties: { r: { $ref: '#/$defs/c' } }, required: ['r'] }, at: (d) => ({ r: d }) })

function okDoc (n) { const d = {}; for (const k of names(n)) d[k] = 1; return d }

// ---- documents --------------------------------------------------------------
// Each kind: (n) => object. `extra`: the object carries one more enumerable
// key than its enumerable required names, so its key count may equal n.
const KINDS = {
  // Rejected under either reading of a hidden name: the extra key is one a
  // closed object forbids.
  'hidden required + extra': (n) => { const d = okDoc(n); delete d.p0; d.zz = 1; return Object.defineProperty(d, 'p0', { value: 1, enumerable: false }) },
  'hidden required (last) + extra': (n) => { const d = okDoc(n); const k = 'p' + (n - 1); delete d[k]; d.zz = 1; return Object.defineProperty(d, k, { value: 1, enumerable: false }) },
  'two hidden + two extra': (n) => { const d = okDoc(n); if (n < 2) { delete d.p0; d.zz = 1; return Object.defineProperty(d, 'p0', { value: 1, enumerable: false }) } delete d.p0; delete d.p1; d.zz = 1; d.zy = 1; Object.defineProperty(d, 'p0', { value: 1, enumerable: false }); return Object.defineProperty(d, 'p1', { value: 1, enumerable: false }) },
  'hidden getter + extra': (n) => { const d = okDoc(n); delete d.p0; d.zz = 1; return Object.defineProperty(d, 'p0', { get: () => 1, enumerable: false }) },
  'inherited required + extra': (n) => { const own = okDoc(n); delete own.p0; own.zz = 1; return Object.assign(Object.create({ p0: 1 }), own) },
  'null prototype, hidden + extra': (n) => { const d = Object.assign(Object.create(null), okDoc(n)); delete d.p0; d.zz = 1; return Object.defineProperty(d, 'p0', { value: 1, enumerable: false }) },
  'class instance, hidden + extra': (n) => { const d = Object.assign(new (class X {})(), okDoc(n)); delete d.p0; d.zz = 1; return Object.defineProperty(d, 'p0', { value: 1, enumerable: false }) },
  // Accepted under either reading: a hidden key that is not listed is not
  // part of the JSON view and is not enumerated.
  'hidden extra only': (n) => Object.defineProperty(okDoc(n), 'zz', { value: 1, enumerable: false }),
  'plain valid': (n) => okDoc(n),
  // A key walk must not depend on the order or the prototype of a valid object.
  'valid, keys reversed': (n) => { const d = {}; for (const k of names(n).reverse()) d[k] = 1; return d },
  'valid, null prototype': (n) => Object.assign(Object.create(null), okDoc(n)),
  'valid, class instance': (n) => Object.assign(new (class Y {})(), okDoc(n)),
  'valid, prototype with an enumerable key': (n) => Object.assign(Object.create({ zz: 1 }), okDoc(n)),
  // Rejected under either reading: an inherited name is absent.
  'inherited required, no extra': (n) => { const own = okDoc(n); delete own.p0; return Object.assign(Object.create({ p0: 1 }), own) },
  'plain extra': (n) => Object.assign(okDoc(n), { zz: 1 }),
}
// Where the two readings of a hidden name differ (a hidden required name and
// nothing else): the JSON view rejects, by-name keywords seeing every own
// property accepts. Reported, not asserted.
const OPEN = {
  'hidden required, no extra': (n) => { const d = okDoc(n); delete d.p0; return Object.defineProperty(d, 'p0', { value: 1, enumerable: false }) },
  'hidden required + key matching a pattern': (n) => { const d = okDoc(n); delete d.p0; d.x_a = 's'; return Object.defineProperty(d, 'p0', { value: 1, enumerable: false }) },
}

// ---- paths -----------------------------------------------------------------

async function entries () {
  const out = {}
  const add = (name, mk) => { out[name] = mk }
  const plain = (V, o) => (s) => { const v = new V(s, o); return { isValid: (d) => v.isValidObject(d), validate: (d) => v.validate(d).valid } }
  add('Validator', (s) => { const v = new Validator(s); return { isValid: (d) => v.isValidObject(d), validate: (d) => v.validate(d).valid, parse: (d) => { try { v.parse(d); return true } catch (e) { if (/not available/.test(String(e && e.message))) return null; if (e && Array.isArray(e.errors)) return false; throw e } }, standard: (d) => !v['~standard'].validate(d).issues } })
  add('Validator warm', (s) => { const v = new Validator(s); for (let i = 0; i < 120; i++) v.isValidObject(i % 2 ? {} : []); return { isValid: (d) => v.isValidObject(d), validate: (d) => v.validate(d).valid } })
  // Removal: the answer is the verdict and what is left of the document as
  // JSON, held to the interpreted engine given the same document (its own
  // reference, see main).
  const removing = (o) => (s) => { const v = new Validator(s, { removeAdditional: true, ...o }); return { removed: (d) => { const ok = v.isValidObject(d); return ok && JSON.stringify(d) } } }
  add('Validator removeAdditional', removing({}))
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

async function main () {
  const E = await entries()
  const cleanup = E._cleanup; delete E._cleanup
  let checks = 0; let diffs = 0; let built = 0; const builtBy = new Map()
  const byEntry = new Map(); const first = new Map(); const open = new Map()
  // ATA_DUMP_OPEN=<file>: every answer on the open-reading documents, to
  // compare two trees line by line.
  const dump = REPORT && process.env.ATA_DUMP_OPEN ? [] : null
  for (const { label, schema, at, n: nOver } of SHAPES) {
    const n = nOver || Number(/n=(\d+)/.exec(label)?.[1] || (label.startsWith('oneOf') ? 3 : 5))
    const ref = new Validator(schema, { engine: 'interpreter' })
    const remRef = new Validator(schema, { engine: 'interpreter', removeAdditional: true })
    for (const [ename, mk] of Object.entries(E)) {
      let p
      try { p = await mk(schema) } catch (e) { if (REPORT) console.log(`build threw: ${ename} | ${label}: ${String(e.message).slice(0, 100)}`); continue }
      if (!p) continue
      built++; builtBy.set(ename, (builtBy.get(ename) || 0) + 1)
      for (const [kname, kind] of Object.entries({ ...KINDS, ...OPEN })) {
        if (kname.includes('pattern') && !label.startsWith('pattern')) continue
        if (OPEN[kname] && !REPORT) continue
        const want = ref.isValidObject(JSON.parse(JSON.stringify(at(kind(n)))))
        const wantRemoved = (() => { const d = at(kind(n)); return remRef.isValidObject(d) && JSON.stringify(d) })()
        for (const [m, f] of Object.entries(p)) {
          if (typeof f !== 'function') continue
          // Removal is not a question of how a hidden name is read when the
          // interpreted engine answers it: held to that engine on the same document.
          const exp = m === 'removed' ? wantRemoved : want
          // Twice: a path may change form after its first call.
          for (let r = 0; r < 3; r++) {
            let got
            try { got = f(at(kind(n))) } catch (e) { got = 'threw: ' + String(e && e.message).slice(0, 80) }
            if (got === null) continue
            // A removing path that refuses where the interpreted engine removes
            // and accepts: the two readings of a hidden name again (the JSON
            // view has the required name missing). Reported, not asserted; an
            // accept that leaves a forbidden key is asserted below.
            if (m === 'removed' && got === false && exp !== false && kname !== 'plain extra' && kname !== 'plain valid') { const k = `${ename}.${m}`; open.set(k, (open.get(k) || 0) + 1); continue }
            if (OPEN[kname] && dump) dump.push(`${ename}.${m}|${label}|${kname}|${r}|${got}`)
            if (OPEN[kname]) { if (got !== exp) { const k = `${ename}.${m}`; open.set(k, (open.get(k) || 0) + 1) } continue }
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
  if (dump) require('node:fs').writeFileSync(process.env.ATA_DUMP_OPEN, dump.join('\n') + '\n')
  if (REPORT) {
    console.log(`entries ${Object.keys(E).length}, built ${built}, checks ${checks}, differences ${diffs}`)
    for (const [k, c] of [...byEntry].sort()) console.log(`  ${k}: ${c}`)
    for (const [k, v] of first) console.log(`  first ${k} | ${v}`)
    console.log('open reading (hidden required, no extra), answers other than the JSON view:')
    for (const [k, c] of [...open].sort()) console.log(`  ${k}: ${c}`)
  }
  // A path that built nothing would pass by checking nothing.
  const none = Object.keys(E).filter((e) => !builtBy.get(e))
  if (none.length) { console.error(`FAIL closed object, hidden required name: no schema built on ${none.join(', ')}`); process.exit(1) }
  if (diffs) {
    if (!REPORT) for (const [k, v] of [...first].slice(0, 20)) console.error(`  ${k} | ${v}`)
    console.error(`FAIL closed object, hidden required name: ${diffs} of ${checks} answers differ from the JSON view`)
    process.exit(1)
  }
  console.log(`ok closed object, hidden required name: ${checks} answers across ${built} built paths agree with the JSON view${NO_EVAL ? ' (eval blocked)' : ''}`)
  if (!NO_EVAL && !REPORT) {
    // The same documents where code generation is unavailable.
    const r = require('node:child_process').spawnSync(process.execPath, [__filename, '--no-eval'], { stdio: 'inherit' })
    if (r.status !== 0) process.exit(r.status || 1)
  }
}

main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1) })
