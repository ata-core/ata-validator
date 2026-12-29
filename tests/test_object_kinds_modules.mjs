// Every module form lib/ir/emit.mjs writes, against the run-time Validator, on
// documents of ten schemas turned into 24 kinds of object: no prototype,
// another prototype, inheriting the whole document, names held hidden, an own
// __proto__ (from JSON.parse, by defineProperty, and one holding
// Object.prototype over an object that inherits the document), arrays and
// functions carrying the names, getters, proxies, a boxed string, and a JSON
// round trip. Each kind is tried at the root and on the first nested object.
// Then, in a child process per schema, a polluted Object.prototype: a required
// name the document lacks put there as data and hidden, and an unlisted
// enumerable name beside a valid document.
//
// The expectation is the instance rule (tests/test_object_kinds.js). For an
// own __proto__ holding Object.prototype over an inheriting object it is
// written out: the same object without it, whose names are all inherited.
//
//   node tests/test_object_kinds_modules.mjs
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
process.env.ATA_NO_NATIVE = '1'
process.env.ATA_NO_SMALL_TWIN = '1'
const HERE = import.meta.dirname
const ROOT = join(HERE, '..')
const require = createRequire(import.meta.url)
const { Validator } = require(ROOT)
const { cloneExprFor } = require(join(ROOT, 'lib/clone-emit.js'))
const { specialize, functionBody } = await import(pathToFileURL(join(ROOT, 'lib/ir/emit.mjs')).href)
const K = await import(pathToFileURL(join(ROOT, 'lib/kernels/index.mjs')).href)
const { nodeModule } = await import(pathToFileURL(join(ROOT, 'lib/ir/nodes.mjs')).href)
const { nodesKernel } = await import(pathToFileURL(join(ROOT, 'lib/ir/nodes-kernel.mjs')).href)
const NK = await import(pathToFileURL(join(ROOT, 'lib/kernels/nodes.mjs')).href)
const bodies = JSON.parse(readFileSync(join(HERE, 'fixtures/object-kinds-documents.json'), 'utf8'))

// ---- schemas and documents -------------------------------------------------

const s = (o = {}) => ({ type: 'string', ...o })
const P = (o, x = {}) => ({ type: 'object', properties: o, required: Object.keys(o), ...x })
const loose = P({ number: { type: 'number' }, negNumber: { type: 'number' }, maxNumber: { type: 'number' }, string: s(), longString: s(), boolean: { type: 'boolean' }, deeplyNested: P({ foo: s(), num: { type: 'number' }, bool: { type: 'boolean' } }) })
const strict = structuredClone(loose); strict.additionalProperties = false; strict.properties.deeplyNested.additionalProperties = false
// The same parts as definitions reached by reference, the way most real
// schemas are written: a closed part twice by $ref, once through allOf.
const part = P({ a: s(), b: { type: 'integer' } }, { additionalProperties: false })
const refs = { $defs: { part }, ...P({ first: { $ref: '#/$defs/part' }, second: { $ref: '#/$defs/part' }, third: { allOf: [{ $ref: '#/$defs/part' }] } }, { additionalProperties: false }) }
const SETS = {
  refs: { schema: refs, docs: [{ first: { a: 'x', b: 1 }, second: { a: 'y', b: 2 }, third: { a: 'z', b: 3 } }] },
  loose: { schema: loose, docs: [{ number: 1, negNumber: -1, maxNumber: Number.MAX_VALUE, string: 'string', longString: 'Lorem ipsum', boolean: true, deeplyNested: { foo: 'bar', num: 1, bool: false } }] },
  strict: { schema: strict, docs: [{ number: 1, negNumber: -1, maxNumber: Number.MAX_VALUE, string: 'string', longString: 'Lorem ipsum', boolean: true, deeplyNested: { foo: 'bar', num: 1, bool: false } }] },
  user: bodies.user,
  order: bodies.order,
  login: { schema: { type: 'object', properties: { email: s({ minLength: 1, format: 'email' }), password: s({ minLength: 8 }) }, required: ['email', 'password'] }, docs: [{ email: 'ada@example.com', password: 'correct horse' }] },
  signup: { schema: { type: 'object', properties: { name: s({ minLength: 2, maxLength: 60 }), email: s({ format: 'email' }), password: s({ minLength: 8, maxLength: 72 }), age: { type: 'integer', minimum: 13, maximum: 120 }, terms: { const: true }, newsletter: { type: 'boolean' } }, required: ['name', 'email', 'password', 'age', 'terms'] }, docs: [{ name: 'Ada Lovelace', email: 'ada@example.com', password: 'correct horse', age: 36, terms: true, newsletter: false }] },
  contact: { schema: { type: 'object', properties: { name: s({ minLength: 1, maxLength: 80 }), email: s({ format: 'email' }), topic: { enum: ['sales', 'support', 'billing', 'other'] }, message: s({ minLength: 10, maxLength: 2000 }), phone: s({ maxLength: 20 }) }, required: ['name', 'email', 'topic', 'message'] }, docs: [{ name: 'Ada', email: 'ada@example.com', topic: 'support', message: 'The form does not submit.', phone: '+90 555 000 0000' }] },
  address: { schema: { type: 'object', additionalProperties: false, properties: { fullName: s({ minLength: 1, maxLength: 80 }), line1: s({ minLength: 3, maxLength: 80 }), line2: s({ maxLength: 80 }), city: s({ minLength: 2, maxLength: 60 }), postalCode: s({ minLength: 3, maxLength: 10 }), country: { enum: ['TR', 'US', 'GB', 'DE', 'FR'] }, saveAddress: { type: 'boolean' } }, required: ['fullName', 'line1', 'city', 'postalCode', 'country'] }, docs: [{ fullName: 'Ada Lovelace', line1: '12 Main Street', city: 'Izmir', postalCode: '35000', country: 'TR', saveAddress: true }] },
  // Bounds with no type beside them: a number that is not finite (from the
  // pool below) meets each of them.
  bounds: { schema: P({ qty: { minimum: 1, maximum: 99 }, price: { exclusiveMinimum: 0, multipleOf: 0.5 }, delta: { exclusiveMaximum: 0 } }), docs: [{ qty: 2, price: 1.5, delta: -1 }] },
  profile: { schema: { type: 'object', properties: { username: s({ minLength: 3, maxLength: 20 }), bio: s({ maxLength: 160 }), theme: { enum: ['light', 'dark', 'system'] }, notifications: { type: 'object', additionalProperties: false, properties: { email: { type: 'boolean' }, push: { type: 'boolean' } }, required: ['email', 'push'] } }, required: ['username', 'theme', 'notifications'] }, docs: [{ username: 'ada', bio: 'Mathematician.', theme: 'dark', notifications: { email: true, push: false } }] },
}

// ---- module forms ----------------------------------------------------------

const load = (src) => new Function('K', functionBody(src))(K)
const FORMS = {
  'only isValid': (sc) => load(specialize(sc, { useDefaults: false, only: 'isValid' })).isValid,
  'only isValid, page': (sc) => load(specialize(sc, { useDefaults: false, only: 'isValid', richErrors: false, smallFormats: true })).isValid,
  'only validate, page': (sc) => { const f = load(specialize(sc, { useDefaults: false, only: 'validate', richErrors: false, smallFormats: true })).validate; return (d) => f(d).valid },
  'isValid and validate': (sc) => { const m = load(specialize(sc, { useDefaults: false })); return (d) => { const a = m.isValid(d); const b = m.validate(d).valid; return a === b ? a : 'isValid and validate disagree' } },
  'verdict': (sc) => load(specialize(sc, { useDefaults: false, verdict: true })).isValid,
  'parse': (sc) => { const f = load(specialize(sc, { useDefaults: false, parse: true, cloneSource: cloneExprFor })).parse; return (d) => { try { f(d); return true } catch (e) { if (e && e.name === 'AtaValidationError') return false; throw e } } },
}
// The nodes form (lib/ir/nodes.mjs), with the kernel written for the
// schema's checks as a page's build writes it, and with every check on.
const nodesKernelOf = (text) => new Function(text.replace(/^export const /gm, 'const ') + '\nreturn {V,O,C,U,L,R,W,nEmail,nUri,nUrl,nUuid,nDate,nDateTime}')()
const loadNodes = (src, N) => new Function('N', 'K', src.replace(/^import \{([^}]*)\} from "ata-validator\/kernels"$/m, 'const {$1}=K').replace(/^import \{([^}]*)\} from "[^"]*"$/m, 'const {$1}=N').replace(/^export const /m, 'const ') + '\nreturn {validate:typeof validate==="undefined"?null:validate,isValid}')(N, K)
const nodesForm = (flagged, fast) => (sc) => {
  const r = nodeModule(sc, { useDefaults: false, ...(fast ? { fast: true } : {}) })
  if (r.source === null) throw new Error('ir: ' + r.refused)
  const m = loadNodes(r.source, flagged ? nodesKernelOf(nodesKernel(r.flags)) : NK)
  return (d) => { const a = m.isValid(d); const b = m.validate(d).valid; return a === b ? a : 'isValid and validate disagree' }
}
FORMS.nodes = nodesForm(true)
FORMS['nodes, every check'] = nodesForm(false)
FORMS['nodes, fast'] = nodesForm(true, true)
// The verdict alone, on the kernel without its errors.
FORMS['nodes, verdict'] = (sc) => {
  const r = nodeModule(sc, { useDefaults: false, only: 'isValid' })
  if (r.source === null) throw new Error('ir: ' + r.refused)
  return loadNodes(r.source, nodesKernelOf(nodesKernel(r.flags))).isValid
}
// The schemas the nodes form takes: all eleven. A set that shrinks fails the
// test.
const NODES_TAKE = ['refs', 'loose', 'strict', 'user', 'order', 'login', 'signup', 'contact', 'address', 'bounds', 'profile']
const build = (sc) => {
  const out = {}
  for (const [name, mk] of Object.entries(FORMS)) { try { out[name] = mk(structuredClone(sc)) } catch (e) { if (!/^ir:/.test(String(e && e.message))) throw e } }
  return out
}

// ---- documents and kinds ---------------------------------------------------

const lens = [0, 1, 2, 3, 4, 5, 6, 9, 10, 11, 20, 21, 30, 31, 40, 41, 60, 61, 80, 81, 100, 101, 128, 129, 160, 161, 162, 200, 201, 202, 256, 257, 258, 500, 501, 1000, 1001, 2000, 2001]
const pool = [undefined, null, 0, 1, -1, 1.5, 7, 13, 130, 131, 1000, 1001, 10001, NaN, Infinity, -Infinity, true, false, [], {}, new Date(), 'USD', 'ABC-1234', 'a@b.co', 'a@localhost', 'not-an-email', 'ada.42@exa mple.com', '\ud800', 'x\udc00y', 'https://www.example.com/a', '2026-12-04T10:00:00Z', '123e4567-e89b-12d3-a456-426614174000', 'TR', 'dark', 'support',
  ...lens.map((n) => 'a'.repeat(n)), ...lens.filter((n) => n % 2 === 0 && n).map((n) => '\u{1F600}'.repeat(n / 2)), ...lens.filter((n) => n > 2).map((n) => '\u{1F600}' + 'a'.repeat(n - 2))]
const clone = (d) => d instanceof Date ? new Date(d.getTime()) : Array.isArray(d) ? d.map(clone) : d && typeof d === 'object' ? Object.fromEntries(Object.entries(d).map(([k, v]) => [k, clone(v)])) : d
const paths = (d, at = []) => d && typeof d === 'object' && !(d instanceof Date) ? [at, ...Object.keys(d).flatMap((k) => paths(d[k], [...at, k]))] : [at]
const setAt = (d, p, v) => { if (!p.length) return v; const c = clone(d); let o = c; for (const k of p.slice(0, -1)) o = o[k]; const last = p[p.length - 1]; if (v === undefined && !Array.isArray(o)) delete o[last]; else o[last] = v; return c }
const extraAt = (d, p) => { const c = clone(d); let o = c; for (const k of p) o = o[k]; if (o && typeof o === 'object' && !Array.isArray(o) && !(o instanceof Date)) o.extra__ = 1; return c }
const put = (t, o) => { for (const k of Object.keys(o)) Object.defineProperty(t, k, { value: o[k], enumerable: true, configurable: true, writable: true }); return t }
const KINDS = {
  plain: (o) => o,
  nullProto: (o) => Object.assign(Object.create(null), o),
  inheritAll: (o) => Object.create(o),
  classInstance: (o) => { class C {} return Object.assign(new C(), o) },
  hiddenOwn: (o) => { const r = {}; for (const k of Object.keys(o)) Object.defineProperty(r, k, { value: o[k], enumerable: false, configurable: true, writable: true }); return r },
  hiddenFirstPlusExtra: (o) => { const r = {}; const ks = Object.keys(o); ks.forEach((k, i) => Object.defineProperty(r, k, { value: o[k], enumerable: i !== 0, configurable: true, writable: true })); r.extra__ = 1; return r },
  ownProtoHoldingObjectPrototype: (o) => Object.defineProperty(Object.create(o), '__proto__', { value: Object.prototype }),
  arrayCarrying: (o) => Object.assign([], o),
  arrayReproto: (o) => Object.setPrototypeOf(Object.assign([], o), Object.prototype),
  getters: (o) => { const r = {}; for (const k of Object.keys(o)) Object.defineProperty(r, k, { get: () => o[k], enumerable: true }); return r },
  frozen: (o) => Object.freeze({ ...o }),
  fnCarrying: (o) => put(function () {}, o),
  fnReproto: (o) => Object.setPrototypeOf(put(function () {}, o), Object.prototype),
  fnReprotoNoLength: (o) => { const f = () => {}; delete f.length; delete f.name; return Object.setPrototypeOf(put(f, o), Object.prototype) },
  proxyObject: (o) => new Proxy({ ...o }, {}),
  proxyArray: (o) => new Proxy(Object.assign([], o), {}),
  proxyArrayHidingLength: (o) => new Proxy(Object.assign([], o), { get: (t, k, r) => (k === 'length' ? undefined : Reflect.get(t, k, r)) }),
  boxedString: (o) => Object.assign(new String('s'), o),
  proxyArrayLying: (o) => new Proxy(Object.assign([], o), { get: (t, k, r) => (k === 'length' ? undefined : k === '__proto__' ? Object.prototype : Reflect.get(t, k, r)), getPrototypeOf: () => Object.prototype }),
  ownLength: (o) => ({ ...o, length: 3 }),
  ownProtoJSON: (o) => JSON.parse(`{"__proto__":${JSON.stringify(o, (k, v) => (typeof v === 'number' && !Number.isFinite(v)) || typeof v === 'bigint' ? null : v)}}`),
  ownProtoDefined: (o) => Object.defineProperty({}, '__proto__', { value: o, enumerable: true, configurable: true, writable: true }),
  proxyAnswering: (o) => new Proxy({}, { get: (t, k) => o[k] }),
  jsonRoundTrip: (o) => { try { return JSON.parse(JSON.stringify(o)) } catch { return o } },
}
// A proxy that answers reads for names it does not own is not held to the
// rule (tests/test_object_kinds.js); here the modules answer it as the
// Validator does.
const isPlain = (v) => v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date)
const rekind = (d, f, nested) => { if (!isPlain(d)) return d; if (!nested) return f(d); const k = Object.keys(d).find((k) => isPlain(d[k]) || (Array.isArray(d[k]) && isPlain(d[k][0]))); if (!k) return null; const c = { ...d }; c[k] = Array.isArray(d[k]) ? [f(d[k][0]), ...d[k].slice(1)] : f(d[k]); return c }
const answer = (f) => (d) => { try { return f(d) } catch (e) { return 'threw: ' + String(e && e.message).slice(0, 60) } }

// ---- throwing getters: reported, not held ----------------------------------
// A property whose getter throws, always or from its second read on, own or
// inherited (on the object's prototype), at the root and on the first nested
// object, on the first and on the last declared name. Each answer gets a fresh
// object, so a getter that throws on its second read counts this answer's
// reads only. The modules and the Validator do not agree on these yet (one
// throws where the other answers), so the differences are reported and do not
// fail the test until there is a ruling.
const THROW = () => { throw new Error('getter threw') }
const secondRead = (v) => { let n = 0; return () => { if (n++) throw new Error('getter threw on a second read'); return v } }
const without = (o, k) => { const r = { ...o }; delete r[k]; return r }
const GETTERS = {
  'own getter throws': (o, k) => Object.defineProperty({ ...o }, k, { get: THROW, enumerable: true, configurable: true }),
  'own getter throws from its second read': (o, k) => Object.defineProperty({ ...o }, k, { get: secondRead(o[k]), enumerable: true, configurable: true }),
  'inherited getter throws': (o, k) => Object.assign(Object.create(Object.defineProperty({}, k, { get: THROW, enumerable: true, configurable: true })), without(o, k)),
  'inherited getter throws from its second read': (o, k) => Object.assign(Object.create(Object.defineProperty({}, k, { get: secondRead(o[k]), enumerable: true, configurable: true })), without(o, k)),
}
const placeGetter = (d, kind, nested, which) => {
  const apply = (o) => { const ks = Object.keys(o); return GETTERS[kind](o, which === 'first' ? ks[0] : ks[ks.length - 1]) }
  if (!nested) return apply(d)
  const k = Object.keys(d).find((k) => isPlain(d[k]) || (Array.isArray(d[k]) && isPlain(d[k][0]))); if (!k) return null
  const c = { ...d }; c[k] = Array.isArray(d[k]) ? [apply(d[k][0]), ...d[k].slice(1)] : apply(d[k]); return c
}
function getters () {
  let total = 0; let differ = 0; const per = {}
  for (const [name, { schema, docs }] of Object.entries(SETS)) {
    const eng = new Validator(structuredClone(schema))
    const fns = Object.entries(build(schema))
    for (const d of docs) for (const kind of Object.keys(GETTERS)) for (const nested of [false, true]) for (const which of ['first', 'last']) {
      const mk = () => placeGetter(d, kind, nested, which)
      if (mk() === null) continue
      let want; try { want = eng.validate(mk()).valid } catch { want = 'threw' }
      for (const [form, f] of fns) {
        total++
        let got; try { got = f(mk()) } catch { got = 'threw' }
        if (got !== want) { differ++; const key = `${kind}, ${form}`; per[key] = (per[key] || 0) + 1 }
      }
    }
  }
  return { total, differ, per }
}

// ---- run -------------------------------------------------------------------

const took = Object.keys(SETS).filter((n) => 'nodes' in build(SETS[n].schema) && 'nodes, every check' in build(SETS[n].schema))
if (took.join() !== NODES_TAKE.join()) { console.error(`FAIL the nodes form takes ${took.join(', ')}, expected ${NODES_TAKE.join(', ')}`); process.exit(1) }

function run (only) {
  let total = 0; let bad = 0; const per = {}
  for (const [name, { schema, docs }] of Object.entries(SETS)) {
    if (only && only !== name) continue
    const eng = new Validator(structuredClone(schema))
    const fns = Object.entries(build(schema)).map(([k, f]) => [k, answer(f)])
    // wantFirst: the expectation is taken before the prototype is changed (an
    // accessor that answers by receiver; the rule reads the name as absent).
    const check = (doc, kind, pre, post, ruleDoc, wantFirst) => {
      let want
      if (wantFirst) { try { want = eng.validate(doc).valid } catch { want = 'threw' } }
      if (pre) pre()
      try {
        if (!wantFirst) try { want = eng.validate(ruleDoc === undefined ? doc : ruleDoc).valid } catch { want = 'threw' }
        for (const [form, f] of fns) {
          total++
          const got = f(doc)
          if (got !== want) { bad++; const key = `${name} | ${form} | ${kind} | want ${want}, got ${got}`; per[key] = (per[key] || 0) + 1 }
        }
      } finally { if (post) post() }
    }
    if (!only) {
      const cases = []
      for (const d of docs) { cases.push(d); for (const p of paths(d)) { for (const v of pool) cases.push(setAt(d, p, v)); cases.push(extraAt(d, p)) } }
      for (const x of [null, 0, 1, 's', true, undefined, [], () => 1, new Date(), Symbol.iterator, 10n]) cases.push(x)
      for (const c of cases) {
        for (const [kn, kf] of Object.entries(KINDS)) {
          for (const nested of [false, true]) {
            if ((kn === 'plain' || kn === 'jsonRoundTrip') && nested) continue
            const doc = rekind(c, kf, nested)
            if (doc !== null) check(doc, kn + (nested ? ', nested' : ''), null, null, kn === 'ownProtoHoldingObjectPrototype' ? rekind(c, KINDS.inheritAll, nested) : undefined)
          }
        }
      }
    } else {
      for (const d of docs) {
        for (const p of paths(d)) {
          if (!p.length) continue
          const k = p[p.length - 1]; if (/^\d+$/.test(k)) continue
          let v = d; for (const q of p) v = v[q]
          const miss = setAt(d, p, undefined)
          check(miss, 'polluted Object.prototype, required name', () => { Object.prototype[k] = v }, () => { delete Object.prototype[k] })
          check(miss, 'polluted Object.prototype, required name hidden', () => { Object.defineProperty(Object.prototype, k, { value: v, configurable: true, enumerable: false }) }, () => { delete Object.prototype[k] })
          check(JSON.parse(JSON.stringify(miss)), 'polluted Object.prototype, required name, JSON', () => { Object.prototype[k] = v }, () => { delete Object.prototype[k] })
          check(miss, 'polluted Object.prototype, required name, accessor answering by receiver', () => { Object.defineProperty(Object.prototype, k, { get () { return this === Object.prototype ? undefined : v }, configurable: true }) }, () => { delete Object.prototype[k] }, undefined, true)
        }
        check(d, 'polluted Object.prototype, unlisted enumerable name', () => { Object.prototype.zz__ = 1 }, () => { delete Object.prototype.zz__ })
        check(JSON.parse(JSON.stringify(d)), 'polluted Object.prototype, unlisted enumerable name, JSON', () => { Object.prototype.zz__ = 1 }, () => { delete Object.prototype.zz__ })
      }
    }
  }
  return { total, bad, per }
}

if (process.env.KINDS_POLLUTE) {
  console.log(JSON.stringify(run(process.env.KINDS_POLLUTE)))
} else {
  const r = run(null)
  let pt = 0; let pb = 0; const pper = {}
  for (const set of Object.keys(SETS)) {
    const out = execFileSync(process.execPath, [fileURLToPath(import.meta.url)], { env: { ...process.env, KINDS_POLLUTE: set }, encoding: 'utf8', maxBuffer: 1 << 26 })
    const c = JSON.parse(out.trim().split('\n').pop()); pt += c.total; pb += c.bad; Object.assign(pper, c.per)
  }
  const all = { ...r.per, ...pper }
  if (r.bad + pb) {
    for (const [k, n] of Object.entries(all).sort((a, b) => b[1] - a[1]).slice(0, 30)) console.error(`  ${n}  ${k}`)
    console.error(`FAIL object kinds in modules: ${r.bad} of ${r.total} answers differ on ${Object.keys(KINDS).length} kinds, ${pb} of ${pt} with a polluted Object.prototype`)
    process.exit(1)
  }
  const g = getters()
  if (g.differ) console.log(`  not held, awaiting a ruling: throwing getters: ${g.differ} of ${g.total} answers differ from the Validator (${Object.entries(g.per).map(([k, n]) => `${k} ${n}`).join('; ')})`)
  console.log(`ok object kinds in modules: ${r.total} answers on ${Object.keys(KINDS).length} kinds and ${pt} with a polluted Object.prototype, ${Object.keys(FORMS).length} module forms of ${Object.keys(SETS).length} schemas (the nodes form of ${took.length}: ${took.join(', ')}), follow the rule`)
}
