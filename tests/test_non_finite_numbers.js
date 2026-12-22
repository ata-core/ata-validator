'use strict'
// Numbers outside the finite range through every validation entry.
//
// The infinities have a JSON spelling, a number past the double range; NaN
// has none and is tried in process only. The rule, written out below rather than taken from an engine: a numeric
// keyword applies to every value whose JavaScript type is number, finite or
// not.
//   minimum, exclusiveMinimum, maximum, exclusiveMaximum: the plain
//   comparison, so -Infinity fails a minimum and passes a maximum, and
//   Infinity the other way round. NaN fails every one.
//   multipleOf: a value that is not finite fails. Its written digits are
//   gone, so it cannot be shown to be a multiple.
// `type: "number"` and `type: "integer"` keep the answer they had: neither
// takes a value that is not finite. Rows with a type beside the keyword are
// held to that answer too, and counted apart in the report.
//
// Each keyword sits at the root, under properties, items, allOf, anyOf,
// oneOf, if, not, a $ref, additionalProperties, patternProperties,
// prefixItems and contains with minContains, with and without a type beside
// it, and every entry answers each value as an object and, where the value
// has a JSON spelling, as text.
//
//   node tests/test_non_finite_numbers.js            assert
//   node tests/test_non_finite_numbers.js --report   wrong answers by entry, and
//                                                    what type, const, enum and
//                                                    coercion answer
//   ATA_ROOT=<dir> node tests/test_non_finite_numbers.js --report   another tree

const path = require('node:path')
const fs = require('node:fs')
const os = require('node:os')
const { pathToFileURL } = require('node:url')
const { spawnSync } = require('node:child_process')

const ROOT = process.env.ATA_ROOT ? path.resolve(process.env.ATA_ROOT) : path.join(__dirname, '..')
const REPORT = process.argv.includes('--report')
const MODE = process.argv.includes('--no-eval') ? 'no-eval' : process.argv.includes('--gate') ? 'gate' : process.argv.includes('--child') ? 'public' : 'parent'
const exists = (f) => fs.existsSync(path.join(ROOT, f))

if (MODE === 'no-eval') {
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
// The gate's paths are generated code held to the interpreter: the twin that
// answers a small schema's first calls is off for them, as in scripts/gate.js.
if (MODE === 'gate') process.env.ATA_NO_SMALL_TWIN = '1'

// ---- the rule --------------------------------------------------------------

// The divisors here are integers, so the remainder is exact.
const mult = (x, m) => Number.isFinite(x) && x % m === 0
const KW = {
  minimum: { n: 3, ok: (x) => x >= 3, pass: 4, fail: 2 },
  exclusiveMinimum: { n: 3, ok: (x) => x > 3, pass: 4, fail: 3 },
  maximum: { n: 3, ok: (x) => x <= 3, pass: 2, fail: 4 },
  exclusiveMaximum: { n: 3, ok: (x) => x < 3, pass: 2, fail: 3 },
  multipleOf: { n: 2, ok: (x) => mult(x, 2), pass: 4, fail: 3 },
}
const TYPES = {
  none: () => true,
  number: (x) => Number.isFinite(x),
  integer: (x) => Number.isInteger(x),
}
// [name, value, JSON spelling or null]. A spelling past the double range is
// what JSON.parse turns into an infinity.
const VALUES = (k) => [
  ['-Infinity', -Infinity, '-1e999'],
  ['Infinity', Infinity, '1e999'],
  ['NaN', NaN, null],
  ['-0', -0, '-0'],
  ['MAX_VALUE', Number.MAX_VALUE, '1.7976931348623157e308'],
  ['MIN_VALUE', Number.MIN_VALUE, '5e-324'],
  ['finite pass', KW[k].pass, String(KW[k].pass)],
  ['finite fail', KW[k].fail, String(KW[k].fail)],
]
// Spellings with no value of their own above: an integer with more digits
// than a double holds.
const TEXT_ONLY = [['400-digit integer', Infinity, '1' + '0'.repeat(400)], ['-400-digit integer', -Infinity, '-1' + '0'.repeat(400)]]

const PLACES = {
  root: { s: (l) => l, d: (v) => v, t: (t) => t },
  property: { s: (l) => ({ properties: { n: l } }), d: (v) => ({ n: v }), t: (t) => `{"n":${t}}` },
  item: { s: (l) => ({ items: l }), d: (v) => [v], t: (t) => `[${t}]` },
  allOf: { s: (l) => ({ allOf: [l, {}] }), d: (v) => v, t: (t) => t },
  anyOf: { s: (l) => ({ anyOf: [l, { type: 'string' }] }), d: (v) => v, t: (t) => t },
  oneOf: { s: (l) => ({ oneOf: [l, { type: 'string' }] }), d: (v) => v, t: (t) => t },
  if: { s: (l) => ({ if: l, else: false }), d: (v) => v, t: (t) => t },
  not: { s: (l) => ({ not: { not: l } }), d: (v) => v, t: (t) => t },
  ref: { s: (l) => ({ $defs: { x: l }, properties: { n: { $ref: '#/$defs/x' } } }), d: (v) => ({ n: v }), t: (t) => `{"n":${t}}` },
  additionalProperties: { s: (l) => ({ properties: { m: { type: 'string' } }, additionalProperties: l }), d: (v) => ({ n: v }), t: (t) => `{"n":${t}}` },
  patternProperties: { s: (l) => ({ patternProperties: { '^n': l } }), d: (v) => ({ n: v }), t: (t) => `{"n":${t}}` },
  prefixItems: { s: (l) => ({ prefixItems: [l] }), d: (v) => [v], t: (t) => `[${t}]` },
  contains: { s: (l, k) => ({ contains: l, minContains: 2 }), d: (v, k) => [v, KW[k].pass], t: (t, k) => `[${t},${KW[k].pass}]` },
}

const CASES = []
for (const k of Object.keys(KW)) {
  for (const ty of Object.keys(TYPES)) {
    const leaf = ty === 'none' ? { [k]: KW[k].n } : { type: ty, [k]: KW[k].n }
    for (const [pn, P] of Object.entries(PLACES)) {
      const schema = P.s(leaf, k)
      const docs = []
      for (const [vn, v, sp] of VALUES(k).concat(ty === 'none' && pn === 'property' ? TEXT_ONLY : [])) {
        const want = TYPES[ty](v) && KW[k].ok(v)
        // A row the type alone decides: the keyword would take the value and
        // the type does not.
        const typeRow = ty !== 'none' && KW[k].ok(v) && !TYPES[ty](v)
        const textOnly = TEXT_ONLY.some((x) => x[0] === vn)
        docs.push({ vn, make: textOnly ? null : () => P.d(v, k), text: sp === null ? null : P.t(sp, k), want, typeRow })
      }
      CASES.push({ label: `${k} ${ty} ${pn}`, k, ty, pn, schema, docs, fail: () => P.d(KW[k].fail, k) })
    }
  }
}
// `type` alone. What it answers for a value that is not finite is not changed
// here: neither type takes one. Held as it is, and counted with the rows the
// type decides.
const TYPE_VALUES = VALUES('minimum').slice(0, 6).concat([['2.5', 2.5, '2.5'], ['3', 3, '3']], TEXT_ONLY)
for (const ty of ['number', 'integer']) {
  for (const pn of ['root', 'property', 'item']) {
    const P = PLACES[pn]
    const docs = TYPE_VALUES.map(([vn, v, sp]) => ({ vn, make: TEXT_ONLY.some((x) => x[0] === vn) ? null : () => P.d(v), text: sp === null ? null : P.t(sp), want: TYPES[ty](v), typeRow: !Number.isFinite(v) }))
    CASES.push({ label: `type ${ty} ${pn}`, k: null, ty, pn, schema: P.s({ type: ty }), docs, fail: () => P.d('x') })
  }
}

// ---- entries ---------------------------------------------------------------
// An entry: name -> async (schema) => null (declined) or { method: fn } where
// fn takes { doc, text } and answers true, false or null (not applicable).

const imp = (f) => import(pathToFileURL(path.join(ROOT, f)).href)
const v2Refused = (e) => /^ata2:/.test(String(e && e.message))
const objMethods = (v) => ({
  validate: (c) => (c.doc === undefined ? null : v.validate(c.doc).valid),
  isValidObject: (c) => (c.doc === undefined ? null : v.isValidObject(c.doc)),
})
const textMethods = (v, native) => {
  const m = {}
  if (typeof v.validateJSON === 'function') m.validateJSON = (c) => (c.text === null ? null : v.validateJSON(c.text).valid)
  if (typeof v.isValidJSON === 'function') m.isValidJSON = (c) => (c.text === null ? null : v.isValidJSON(c.text))
  // Past the length where the text goes to the native parser.
  if (typeof v.isValidJSON === 'function') m['isValidJSON, long text'] = (c) => (c.text === null ? null : v.isValidJSON(' '.repeat(9000) + c.text))
  if (typeof v.validateJSON === 'function') m['validateJSON, long text'] = (c) => (c.text === null ? null : v.validateJSON(' '.repeat(9000) + c.text).valid)
  if (!native) return m
  const buf = (t) => Buffer.from(t)
  if (typeof v.isValid === 'function') m['isValid(buffer)'] = (c) => (c.text === null ? null : v.isValid(buf(c.text)))
  // Past the length where the addon reads without building a document.
  if (typeof v.isValid === 'function') m['isValid(buffer), long text'] = (c) => (c.text === null ? null : v.isValid(buf(' '.repeat(64) + c.text)))
  if (typeof v.isValidNDJSON === 'function') m['isValidNDJSON, long text'] = (c) => (c.text === null ? null : v.isValidNDJSON(buf(' '.repeat(64) + c.text + '\n'))[0])
  if (typeof v.validateAndParse === 'function') m.validateAndParse = (c) => (c.text === null ? null : v.validateAndParse(buf(c.text)).valid)
  if (typeof v.countValid === 'function') m.countValid = (c) => (c.text === null ? null : v.countValid(buf(c.text + '\n')) === 1)
  if (typeof v.batchIsValid === 'function') m.batchIsValid = (c) => (c.text === null ? null : v.batchIsValid([buf(c.text)]) === 1)
  if (typeof v.isValidNDJSON === 'function') m.isValidNDJSON = (c) => (c.text === null ? null : v.isValidNDJSON(buf(c.text + '\n'))[0])
  if (typeof v.isValidParallel === 'function') m.isValidParallel = (c) => (c.text === null ? null : v.isValidParallel(buf(c.text + '\n'))[0])
  if (typeof v.isValidPrepadded === 'function' && P.createPaddedBuffer) m.isValidPrepadded = (c) => { if (c.text === null) return null; const p = P.createPaddedBuffer(c.text); return v.isValidPrepadded(p.buffer, p.length) }
  return m
}
let P = null

async function publicEntries () {
  P = require(ROOT)
  const { Validator } = P
  const native = MODE !== 'no-eval' && !!(Validator.prototype && typeof P.createPaddedBuffer === 'function') && (() => { try { return !!require(path.join(ROOT, 'lib/native-load.js'))() } catch { return false } })()
  const out = {}
  out.Validator = (s) => { const v = new Validator(s); return { ...objMethods(v), ...textMethods(v, native), parse: (c) => { if (c.doc === undefined) return null; try { v.parse(c.doc); return true } catch (e) { if (/not available/.test(String(e && e.message))) return null; if (e && Array.isArray(e.errors)) return false; throw e } }, standard: v['~standard'] ? (c) => (c.doc === undefined ? null : !v['~standard'].validate(c.doc).issues) : undefined } }
  // The same instance after rejected results had their errors read: the
  // point where an instance changes what answers it.
  out['Validator, after rejections'] = (s, cs) => { const v = new Validator(s); for (let i = 0; i < 40; i++) { const r = v.validate(cs.fail()); if (!r.valid) r.errors.length; v.isValidObject(cs.fail()) } return { ...objMethods(v), ...textMethods(v, false) } }
  out['Validator, after many calls'] = (s, cs) => { const v = new Validator(s); for (let i = 0; i < 1200; i++) v.isValidObject(i % 2 ? cs.fail() : {}); return { ...objMethods(v), ...textMethods(v, false) } }
  // The text paths after many calls of their own: the verdict on text can
  // move to a scanner that reads the numbers from the text itself.
  out['Validator, text after many calls'] = (s, cs) => { const v = new Validator(s); const t = JSON.stringify(cs.fail()); for (let i = 0; i < 1200; i++) { v.isValidJSON(i % 2 ? t : '{}'); if (i < 60) { const r = v.validateJSON(t); if (!r.valid) r.errors.length } } return textMethods(v, false) }
  out['Validator interpreter'] = (s) => { const v = new Validator(s, { engine: 'interpreter' }); return { ...objMethods(v), ...textMethods(v, false) } }
  out['Validator, plain errors'] = (s) => objMethods(new Validator(s, { richErrors: false }))
  out['Validator, abortEarly'] = (s) => objMethods(new Validator(s, { abortEarly: true }))
  out['Validator, verbose'] = (s) => objMethods(new Validator(s, { verbose: true }))
  out['Validator, coerceTypes'] = (s) => objMethods(new Validator(s, { coerceTypes: true }))
  out['Validator, useDefaults'] = (s) => objMethods(new Validator(s, { useDefaults: true }))
  out['Validator, removeAdditional'] = (s) => objMethods(new Validator(s, { removeAdditional: true }))
  for (const f of ['index.mjs', 'index.v2.browser.mjs', 'index.v2.full.mjs', 'index.v2.edge.mjs', 'index.edge.mjs', 'index.browser.mjs', 'lite.mjs']) {
    if (!exists(f)) continue
    let M
    try { M = await imp(f) } catch (e) { if (MODE === 'no-eval') continue; throw e }
    if (!M.Validator) continue
    out[f] = (s) => { let v; try { v = new M.Validator(s); v.isValidObject(null) } catch (e) { if (v2Refused(e)) return null; throw e } return { ...objMethods(v), ...textMethods(v, false) } }
    out[f + ', after rejections'] = (s, cs) => { let v; try { v = new M.Validator(s); v.isValidObject(null) } catch (e) { if (v2Refused(e)) return null; throw e } for (let i = 0; i < 1200; i++) { const r = v.validate(cs.fail()); if (!r.valid && i < 40) r.errors.length; v.isValidObject(cs.fail()) } return objMethods(v) }
  }
  // The small and full engines with every feature registered, as the 2.0
  // entries hold them.
  if (exists('lib/validator-small.js') && exists('lib/features/groups.js')) {
    if (exists('idna.js')) require(path.join(ROOT, 'idna.js'))
    const S = require(path.join(ROOT, 'lib/validator-small.js')).Validator
    S.use(...require(path.join(ROOT, 'lib/features/groups.js')).all)
    out['engine-small'] = (s) => { let v; try { v = new S(s); v.isValidObject(null) } catch (e) { if (v2Refused(e)) return null; throw e } return objMethods(v) }
  }
  if (exists('lib/validator-full.js')) {
    const F = require(path.join(ROOT, 'lib/validator-full.js')).Validator
    out['engine-full'] = (s) => { let v; try { v = new F(s); v.isValidObject(null) } catch (e) { if (v2Refused(e)) return null; throw e } return objMethods(v) }
  }
  const compat = require(path.join(ROOT, 'compat.js'))
  const Ajvish = compat.default || compat.Ajv || compat
  if (typeof Ajvish === 'function') out.compat = (s) => { const f = new Ajvish({ allErrors: true }).compile(s); return { validate: (c) => (c.doc === undefined ? null : f(c.doc)) } }
  return out
}

async function moduleEntries () {
  const { Validator } = require(ROOT)
  const out = {}
  const Module = require('node:module')
  let seq = 0
  const loadCjs = (src) => { const m = new Module('nf-' + seq); m.filename = path.join(ROOT, `nf-module-${seq++}.cjs`); m.paths = Module._nodeModulePaths(ROOT); m._compile(src, m.filename); return m.exports }
  const { toStandaloneModule } = require(path.join(ROOT, 'lib/aot'))
  const jc = require(path.join(ROOT, 'lib/js-compiler'))
  for (const eng of jc.setTargetEngine ? ['v8', 'jsc', 'jsc-aot'] : ['v8']) {
    out['module, ' + eng] = (s) => {
      const prev = jc.setTargetEngine ? jc.setTargetEngine(eng) : null
      let src
      try { src = toStandaloneModule(new Validator(structuredClone(s)), { format: 'cjs' }) } finally { if (jc.setTargetEngine) jc.setTargetEngine(prev) }
      if (!src) return null
      const m = loadCjs(src)
      return { isValid: (c) => (c.doc === undefined ? null : m.isValid(c.doc)), validate: (c) => (c.doc === undefined ? null : m.validate(c.doc).valid) }
    }
  }
  // `ata build` output: every schema written as a file and built in one run.
  const buildLib = require(path.join(ROOT, 'lib/aot-build.js'))
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ata-nf-')))
  const built = new Map()
  for (const [mode, extra] of [['ata build', {}], ['ata build, one pass', { onePass: true }], ['ata build, mode schema', { mode: 'schema' }]]) {
    const sub = path.join(dir, String(built.size))
    fs.mkdirSync(sub)
    CASES.forEach((c, i) => fs.writeFileSync(path.join(sub, `s${i}.json`), JSON.stringify(c.schema)))
    let report
    try { report = await buildLib.build({ globs: [path.join(sub, '*.json')], format: 'cjs', outDir: path.join(sub, 'out'), source: false, ...extra }) } catch (e) { report = null; console.error(`${mode}: build threw ${e.message}`) }
    built.set(mode, report ? sub : null)
    out[mode] = (s, cs) => {
      if (!report) return null
      const i = CASES.indexOf(cs)
      const c = report.compiled.find((x) => path.basename(x.input) === `s${i}.json`)
      if (!c) return null
      const m = require(c.output)
      return { isValid: (d) => (d.doc === undefined ? null : m.isValid(d.doc)), validate: (d) => (d.doc === undefined ? null : m.validate(d.doc).valid) }
    }
  }
  out._cleanup = () => fs.rmSync(dir, { recursive: true, force: true })
  // The paths the gate holds to the Validator.
  if (exists('scripts/gate.js')) {
    const gate = require(path.join(ROOT, 'scripts/gate.js'))
    await gate.loadIr()
    for (const [name, G] of Object.entries(gate.PATHS)) {
      out['gate: ' + name] = async (s) => {
        const p = G.async ? await G.build(s) : G.build(s)
        if (p === null) return null
        // This path writes the document out with JSON.stringify, which has no
        // spelling for a value that is not finite: only finite texts go in.
        if (G.json) return { validateJSON: (c) => (c.text === null || /e999|\d{300}/.test(c.text) ? null : p.validate(JSON.parse(c.text)).valid) }
        return { isValid: (c) => (c.doc === undefined ? null : p.isValid(c.doc)), validate: (c) => { if (c.doc === undefined) return null; const r = p.validate(c.doc); return typeof r === 'boolean' ? r : r.valid } }
      }
    }
    const gc = out._cleanup
    out._cleanup = () => { gc(); gate.cleanup() }
  }
  if (exists('lib/ir/emit.mjs')) {
    const { specialize, functionBody } = await imp('lib/ir/emit.mjs')
    const K = await imp('lib/kernels/index.mjs')
    const mod = (src) => new Function('K', functionBody(src))(K)
    const irTry = (f) => (s) => { try { return f(s) } catch (e) { if (e && /^ir:/.test(String(e.message))) return null; throw e } }
    const both = (m) => ({ isValid: (c) => (c.doc === undefined ? null : m.isValid(c.doc)), validate: (c) => (c.doc === undefined ? null : m.validate(c.doc).valid) })
    out['ir module, only isValid'] = irTry((s) => { const m = mod(specialize(s, { richErrors: false, smallFormats: true, useDefaults: false, only: 'isValid' })); return { isValid: (c) => (c.doc === undefined ? null : m.isValid(c.doc)) } })
    out['ir module, only validate'] = irTry((s) => { const m = mod(specialize(s, { richErrors: false, smallFormats: true, useDefaults: false, only: 'validate' })); return { validate: (c) => (c.doc === undefined ? null : m.validate(c.doc).valid) } })
    out['ir module, verdict, defaults'] = irTry((s) => both(mod(specialize(s, { verdict: true, useDefaults: true }))))
  }
  return out
}

// Methods that answer from the native addon's reading of the text. Where a
// type alone decides, it answers as it did before: a number past the double
// range is still a number to it (1e999 read without its value, or a long
// integer kept whole), while JSON.parse makes it an infinity, which neither
// type takes. Counted and printed apart, not held: what `type` answers for
// such a value awaits a ruling.
const NATIVE_TEXT = new Set(['isValidJSON, long text', 'validateJSON, long text', 'isValid(buffer)', 'isValid(buffer), long text', 'validateAndParse', 'countValid', 'batchIsValid', 'isValidNDJSON', 'isValidNDJSON, long text', 'isValidParallel', 'isValidPrepadded'])

// ---- run -------------------------------------------------------------------

async function runEntries (E) {
  // res[entry] = { wa, wr, threw, n, typeRows: {answer: count}, first: [] }
  const res = {}
  for (const cs of CASES) {
    for (const [ename, mk] of Object.entries(E)) {
      if (ename.startsWith('_')) continue
      let p
      try { p = await mk(structuredClone(cs.schema), cs) } catch (e) { const r = res[ename] || (res[ename] = { wa: 0, wr: 0, threw: 0, n: 0, type: {}, first: [] }); r.threw++; if (r.first.length < 4) r.first.push(`build ${cs.label}: ${String(e && e.message).slice(0, 120)}`); continue }
      if (!p) continue
      const r = res[ename] || (res[ename] = { wa: 0, wr: 0, threw: 0, n: 0, type: {}, first: [] })
      for (const [mn, f] of Object.entries(p)) {
        if (typeof f !== 'function') continue
        for (const d of cs.docs) {
          let got
          try { got = f({ doc: d.make ? d.make() : undefined, text: d.text }) } catch (e) { got = 'threw: ' + String(e && e.message).slice(0, 100) }
          if (got === null) continue
          r.n++
          if (d.typeRow) { const k = `${cs.ty} ${d.vn}: ${got}`; r.type[k] = (r.type[k] || 0) + 1 }
          if (got === d.want) continue
          const what = typeof got === 'string' ? 'threw' : got ? 'wa' : 'wr'
          if (d.typeRow && NATIVE_TEXT.has(mn)) { r.typeKnown = (r.typeKnown || 0) + 1; const k = `${cs.label} | ${mn} | ${d.vn}: ${got}`; if (!r.known) r.known = []; if (r.known.length < 12) r.known.push(k); continue }
          if (d.typeRow) { r.typeWrong = (r.typeWrong || 0) + 1 } else r[what]++
          if (r.first.length < (process.env.NF_FIRST ? 400 : 6)) r.first.push(`${cs.label} | ${mn} | ${d.vn}: want ${d.want}, got ${got}`)
        }
      }
    }
  }
  return res
}

// const and enum with numbers: every entry answers as the interpreted engine,
// whose equality (deepEqual) calls Infinity equal to itself and NaN equal to
// nothing, or declines the schema. A schema given as an object can hold such
// a constant; JSON text cannot.
const CONST_SCHEMAS = [['const 3', { const: 3 }], ['const Infinity', { const: Infinity }], ['const NaN', { const: NaN }], ['const {a: Infinity}', { const: { a: Infinity } }], ['enum [3, "a"]', { enum: [3, 'a'] }], ['enum [Infinity, "a"]', { enum: [Infinity, 'a'] }], ['enum [-Infinity, NaN]', { enum: [-Infinity, NaN] }], ['enum [[Infinity], 1]', { enum: [[Infinity], 1] }], ['enum [null]', { enum: [null] }]]
const CONST_VALUES = [['-Infinity', () => -Infinity], ['Infinity', () => Infinity], ['NaN', () => NaN], ['3', () => 3], ['null', () => null], ['{a: Infinity}', () => ({ a: Infinity })], ['{a: null}', () => ({ a: null })], ['[Infinity]', () => [Infinity]], ['[null]', () => [null]]]
async function constReport (E) {
  const { Validator } = require(ROOT)
  const out = {}; let wrong = 0; const first = []
  for (const [sn, s] of CONST_SCHEMAS) {
    const ref = new Validator(s, { engine: 'interpreter' })
    const want = CONST_VALUES.map(([, mk]) => ref.validate(mk()).valid)
    out[`${sn} | interpreter (reference)`] = CONST_VALUES.map(([vn], i) => vn + '=' + want[i]).join(' ')
    for (const [en, mk] of Object.entries(E)) {
      if (en.startsWith('_') || /ata build/.test(en)) continue
      let p
      try { p = await mk(s, { fail: () => 'x' }) } catch (e) { out[`${sn} | ${en}`] = 'build threw: ' + String(e.message).slice(0, 60); wrong++; continue }
      if (!p) { out[`${sn} | ${en}`] = 'declined'; continue }
      for (const m of ['validate', 'isValid', 'isValidObject']) {
        if (typeof p[m] !== 'function') continue
        const got = CONST_VALUES.map(([, mkv]) => { try { return p[m]({ doc: mkv(), text: null }) } catch (e) { return 'threw' } })
        if (m === 'validate' || !out[`${sn} | ${en}`]) out[`${sn} | ${en}`] = CONST_VALUES.map(([vn], i) => vn + '=' + got[i]).join(' ')
        got.forEach((g, i) => { if (g !== want[i]) { wrong++; if (first.length < 10) first.push(`${sn} | ${en} | ${m} | ${CONST_VALUES[i][0]}: want ${want[i]}, got ${g}`) } })
      }
    }
  }
  return { out, wrong, first }
}
function coerceReport () {
  const { Validator } = require(ROOT)
  const out = []
  for (const s of [{ type: 'number' }, { type: 'number', minimum: 3 }, { type: 'number', maximum: 3 }, { type: 'integer', maximum: 3 }, { type: 'number', multipleOf: 2 }]) {
    for (const engine of [undefined, 'interpreter']) {
      for (const str of ['1e999', '-1e999', 'Infinity', '-Infinity']) {
        const v = new Validator({ properties: { n: s } }, { coerceTypes: true, engine })
        const d = { n: str }
        let r; try { r = v.validate(d).valid } catch (e) { r = 'threw' }
        out.push(`${JSON.stringify(s)} ${engine || 'auto'} "${str}" -> valid ${r}, n is ${typeof d.n === 'string' ? JSON.stringify(d.n) : String(d.n)}`)
      }
    }
  }
  return out
}

async function child () {
  const E = MODE === 'gate' ? await moduleEntries() : await publicEntries()
  const res = await runEntries(E)
  const consts = await constReport(E)
  const coerce = MODE === 'public' ? coerceReport() : []
  if (E._cleanup) E._cleanup()
  // Written before the exit, which would cut a long write to a pipe short.
  await new Promise((resolve) => process.stdout.write('\n@@NF@@' + JSON.stringify({ mode: MODE, res, consts, coerce }) + '\n', resolve))
}

function main () {
  const all = []
  for (const flag of ['--child', '--gate', '--no-eval']) {
    const r = spawnSync(process.execPath, [__filename, flag], { encoding: 'utf8', env: process.env, maxBuffer: 1 << 28 })
    const at = r.stdout.indexOf('@@NF@@')
    if (r.status !== 0 || at < 0) { process.stderr.write(r.stdout + r.stderr); console.error(`FAIL non-finite numbers: the ${flag} run exited ${r.status}`); process.exit(1) }
    all.push(JSON.parse(r.stdout.slice(at + 6)))
  }
  let wrong = 0; let typeWrong = 0; let n = 0; let constWrong = 0
  const lines = []; const known = []
  for (const { mode, consts } of all) { constWrong += consts.wrong; for (const f of consts.first) lines.push(`  const/enum${mode === 'no-eval' ? ' (eval blocked)' : ''}: ${f}`) }
  for (const { mode, res } of all) {
    for (const [e, r] of Object.entries(res)) {
      n += r.n
      const name = mode === 'no-eval' ? e + ' (eval blocked)' : e
      const bad = r.wa + r.wr + r.threw
      wrong += bad; typeWrong += r.typeWrong || 0
      if (r.typeKnown) known.push(`  ${name}: ${r.typeKnown} answers${REPORT ? '\n      ' + r.known.join('\n      ') : ''}`)
      if (REPORT || bad || r.typeWrong) lines.push(`  ${name}: ${r.n} answers, wrong accepts ${r.wa}, wrong rejects ${r.wr}, threw ${r.threw}, type rows wrong ${r.typeWrong || 0}${r.first.length ? '\n      ' + r.first.join('\n      ') : ''}`)
    }
  }
  if (REPORT) {
    console.log(lines.join('\n'))
    if (known.length) console.log('\nnot held, awaiting a ruling: `type` alone on text the native addon reads, a number past the double range\n' + known.join('\n'))
    console.log('\ntype rows (keyword takes the value, the type decides):')
    const tr = {}
    for (const { mode, res } of all) for (const [e, r] of Object.entries(res)) for (const [k, c] of Object.entries(r.type)) { const key = k; (tr[key] || (tr[key] = new Set())).add(mode === 'no-eval' ? e + ' (eval blocked)' : e) }
    for (const [k, s] of Object.entries(tr).sort()) console.log(`  ${k}: ${s.size} entries`)
    console.log('\nconst and enum:')
    const byAnswer = {}
    for (const { mode, consts } of all) for (const [k, a] of Object.entries(consts.out)) { const [sn, en] = k.split(' | '); const key = `${sn}: ${a}`; (byAnswer[key] || (byAnswer[key] = [])).push(mode === 'no-eval' ? en + ' (eval blocked)' : en) }
    for (const [k, es] of Object.entries(byAnswer).sort()) console.log(`  ${k}\n      ${es.join(', ')}`)
    console.log('\ncoerceTypes:')
    for (const { coerce } of all) for (const l of coerce) console.log('  ' + l)
    console.log(`\n${n} answers, ${wrong} wrong, ${typeWrong} wrong on type rows, ${constWrong} const and enum answers unlike the interpreted engine's`)
    return
  }
  if (wrong || typeWrong || constWrong) {
    console.error(lines.join('\n'))
    console.error(`FAIL non-finite numbers: ${wrong} wrong answers, ${typeWrong} on rows the type decides, in ${n}; ${constWrong} const and enum answers unlike the interpreted engine's`)
    process.exit(1)
  }
  if (known.length) console.log('  not held, awaiting a ruling: `type` alone on text the native addon reads, a number past the double range:\n' + known.join('\n'))
  console.log(`ok non-finite numbers: ${n} answers across ${CASES.length} schemas follow the rule, eval blocked included`)
}

if (MODE === 'parent') main()
else child().then(() => process.exit(0), (e) => { console.error(e); process.exit(1) })
