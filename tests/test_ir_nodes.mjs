// The nodes form (lib/ir/nodes.mjs, lib/kernels/nodes.mjs) against the
// Validator with plain errors, on generated documents over every keyword it
// writes: the verdict of validate() and isValid(), the document afterwards
// (defaults filled), and each error's instancePath and message, in order.
// Each document also comes as other kinds of object at the root: no
// prototype, inheriting it, names held hidden, getters, and a proxy that
// answers reads. Then: the small uuid and date-time checks against the
// scanners, the refusals and their reasons, the schemas that check nothing,
// several schemas in one text with their variables and named nodes, and
// mutants of the kernel that the comparison must catch.
//
//   node tests/test_ir_nodes.mjs
import assert from 'node:assert'
import { createRequire } from 'node:module'
import { nodeModule, nodeChunk, NODE_FLAGS } from '../lib/ir/nodes.mjs'
import { nodesKernel } from '../lib/ir/nodes-kernel.mjs'
import { fmt_url, fmt_uuid, fmt_date, fmt_date_time } from '../lib/kernels/formats.mjs'
import { loadNodes, loadChunk, kernelOf, kernelFor, EVERY } from './nodes-load.mjs'
const require = createRequire(import.meta.url)
process.env.ATA_NO_NATIVE = '1'
const { Validator } = require('../index.js')
const COUNT = Number(process.env.NODES_COUNT || 400)

const s = (o = {}) => ({ type: 'string', ...o })
const SCHEMAS = {
  form: { type: 'object', properties: { email: s({ format: 'email' }), name: s({ minLength: 2, maxLength: 5 }), age: { type: 'integer', minimum: 13, maximum: 120 }, id: s({ format: 'uuid' }), at: s({ format: 'date-time' }), site: s({ format: 'uri' }), code: s({ pattern: '^[A-Z]{2}$' }), topic: { enum: ['a', 'b', 1, null] }, tags: { type: 'array', items: s({ maxLength: 2 }), minItems: 1, maxItems: 3 }, plan: { type: 'string', default: 'free' }, n: { type: ['number', 'null'], maximum: 2.5, multipleOf: 0.5 }, nick: { type: 'string', not: { pattern: '^admin' } } }, required: ['email', 'name', 'age'] },
  messages: { type: 'object', properties: { a: { type: 'string', minLength: 3, errorMessage: { minLength: 'too short', _: 'bad a' } }, b: { type: 'integer', minimum: 1, errorMessage: 'b is wrong' }, c: { type: 'array', items: { type: 'string', errorMessage: { type: 'c item' } }, maxItems: 1, errorMessage: { maxItems: 'too many' } }, d: { not: { type: 'number' }, errorMessage: { not: 'no numbers' } } }, required: ['a'] },
  order: { required: ['z', 'a'], properties: { a: { type: 'number' }, 'x/y': { type: 'string' }, 'p~q': { type: 'integer' }, 1: { type: 'boolean' }, 0: { type: 'string', default: 'zero' } }, type: 'object' },
  nested: { type: 'object', properties: { list: { type: 'array', items: { type: 'object', properties: { k: { type: 'string', default: 'kk' }, v: { type: 'number' } }, required: ['v'] } }, inner: { type: 'object', properties: { q: { type: 'boolean', default: true }, deep: { type: 'object', properties: { r: { type: 'integer', default: 3 } } } } } } },
  union: { anyOf: [{ type: 'string', maxLength: 2 }, { type: 'object', properties: { w: { type: 'integer', default: 5 } }, required: ['w'] }, { type: 'array', maxItems: 0 }] },
  numbers: { type: 'object', properties: { x: { type: 'number', multipleOf: 0.01, minimum: -1 }, y: { multipleOf: 3 }, z: { type: 'integer', maximum: 0 } }, required: ['x'] },
  empty: {},
  yes: true,
  typed: { type: ['object', 'array'] },
  closed: { type: 'object', properties: { a: { type: 'string', maxLength: 3 }, b: { type: 'integer', exclusiveMinimum: 0, exclusiveMaximum: 10 } }, patternProperties: { '^x': { type: 'number' }, '^xy': { minimum: 2 } }, additionalProperties: false, required: ['a'], propertyNames: { maxLength: 3 } },
  open: { type: 'object', properties: { a: { const: { k: [1, 2] } }, b: { enum: [[1], { z: null }, 'q'] } }, additionalProperties: { type: 'string', minLength: 2 } },
  tree: { $defs: { node: { type: 'object', properties: { name: { type: 'string', minLength: 1 }, kids: { type: 'array', items: { $ref: '#/$defs/node' }, maxItems: 2 } }, required: ['name'], additionalProperties: false } }, $ref: '#/$defs/node' },
  self: { type: 'object', properties: { n: { type: 'integer' }, next: { $ref: '#' } }, required: ['n'] },
  refs: { $defs: { s: { type: 'string', maxLength: 2 }, n: { type: 'number', maximum: 9 } }, type: 'object', properties: { a: { $ref: '#/$defs/s' }, b: { $ref: '#/$defs/n' } } },
  branches: { type: 'object', properties: { kind: { enum: ['a', 'b'] } }, oneOf: [{ properties: { kind: { const: 'a' }, x: { type: 'string' } }, required: ['x'] }, { properties: { kind: { const: 'b' } }, required: ['y'] }], allOf: [{ required: ['kind'] }, { properties: { x: { maxLength: 4 } } }], anyOf: [{ required: ['x'] }, { required: ['y'] }, { type: 'object', minProperties: 3 }].slice(0, 2) },
  // Two branches that can both accept: a verdict that stops at one is wrong.
  both: { oneOf: [{ type: 'number' }, { minimum: 1 }, { type: 'string', minLength: 3 }] },
  nullable: { anyOf: [{ type: 'string', minLength: 2 }, { type: 'null' }], maxLength: 4 },
  cond: { type: 'object', properties: { kind: { enum: ['a', 'b'] }, x: { type: 'string' } }, if: { properties: { kind: { const: 'a' } }, required: ['kind'] }, then: { required: ['x'], maxProperties: 2 }, else: { minProperties: 1 } },
  unique: { type: 'array', uniqueItems: true, items: { type: ['integer', 'object', 'string'] }, maxItems: 6 },
}
const GOOD = {
  form: { email: 'a@b.co', name: 'Ada', age: 36, id: '123e4567-e89b-12d3-a456-426614174000', at: '2026-12-04T10:00:00Z', site: 'https://x.test/a', code: 'TR', topic: 'a', tags: ['x'], n: 1.5, nick: 'ada' },
  messages: { a: 'abcd', b: 2, c: ['x'], d: 'y' },
  order: { z: 1, a: 2, 'x/y': 's', 'p~q': 3, 1: true, 0: 'o' },
  nested: { list: [{ v: 1 }, { k: 'a', v: 2 }], inner: { deep: {} } },
  union: { w: 1 },
  numbers: { x: 0.07, y: 9, z: -2 },
  empty: { a: 1 },
  yes: 1,
  typed: [],
  closed: { a: 'ab', b: 3, x1: 4, xy2: 5 },
  open: { a: { k: [1, 2] }, b: { z: null }, c: 'cc' },
  tree: { name: 'a', kids: [{ name: 'b' }, { name: 'c', kids: [] }] },
  self: { n: 1, next: { n: 2, next: { n: 3 } } },
  refs: { a: 'x', b: 1 },
  branches: { kind: 'a', x: 'abc' },
  both: 0,
  nullable: null,
  cond: { kind: 'a', x: 'q' },
  unique: [1, 'a', { z: 1 }],
}

// Documents where the order of the errors is not the order they are found in.
const EXTRA = {
  both: [5, 0.5, 'ab', 'abc'], numbers: [{ x: 0.07, y: Infinity }, { x: 0.07, y: NaN }, { x: -Infinity, z: Infinity }], form: [{ ...GOOD.form, tags: ['abc', 1] }, { ...GOOD.form, plan: undefined }], nested: [{ list: [{ v: 'x', k: 1 }, { k: 2 }] }] }
let seed = 7
const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff }
const pick = (a) => a[Math.floor(rnd() * a.length)]
const STRINGS = ['', 'a', 'ab', 'abc', 'Ada', 'TR', 'tr', 'admin', 'adminx', 'a@b.co', 'a@b', 'https://x.test/a', 'not a uri', '123e4567-e89b-12d3-a456-426614174000', '123e4567-e89b-12d3-a456-42661417400', '2026-12-04T10:00:00Z', '2026-02-30T10:00:00Z', '2016-12-31T23:59:60Z', '😀', '😀😀', '\ud800', 'x\udc00', 'a'.repeat(6), 'b', 'free']
const NUMS = [0, 1, 2, 3, 9, 12, 13, 36, 120, 121, -1, -0, 0.07, 0.1, 0.3, 1.5, 2.5, 3.5, 1e21, NaN, Infinity, -Infinity]
const KEYS = ['kind', 'next', 'kids', 'xy2', 'x1', 'abcd', 'email', 'name', 'age', 'id', 'at', 'site', 'code', 'topic', 'tags', 'plan', 'n', 'nick', 'a', 'b', 'c', 'd', 'z', 'x/y', 'p~q', '1', '0', 'list', 'inner', 'q', 'deep', 'r', 'k', 'v', 'w', 'x', 'y']
const value = (depth) => {
  const r = rnd()
  if (r < 0.3) return pick(STRINGS)
  if (r < 0.55) return pick(NUMS)
  if (r < 0.62) return pick([true, false])
  if (r < 0.67) return null
  if (r < 0.7) return undefined
  if (r < 0.82 || depth > 2) return Array.from({ length: Math.floor(rnd() * 4) }, () => depth > 2 ? pick(STRINGS) : value(depth + 1))
  return obj(depth + 1)
}
const obj = (depth) => { const o = {}; for (let i = Math.floor(rnd() * 6); i > 0; i--) o[pick(KEYS)] = value(depth); return o }
const near = (base) => {
  if (base === null || typeof base !== 'object') return rnd() < 0.5 ? value(1) : base
  const o = Array.isArray(base) ? base.slice() : { ...base }
  const k = Array.isArray(o) ? Math.floor(rnd() * (o.length + 1)) : pick(Object.keys(base).concat(KEYS))
  const r = rnd()
  if (r < 0.25 && !Array.isArray(o)) delete o[k]
  else if (r < 0.5 && o[k] && typeof o[k] === 'object') o[k] = near(o[k])
  else o[k] = value(2)
  return o
}
const clone = (v) => v === null || typeof v !== 'object' ? v : Array.isArray(v) ? v.map(clone) : Object.fromEntries(Object.entries(v).map(([k, x]) => [k, clone(x)]))
const dump = (v) => { try { return JSON.stringify(v, (k, x) => x === undefined ? '<undef>' : typeof x === 'number' && !Number.isFinite(x) ? String(x) : x) } catch { return '<cyclic>' } }
const isPlain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
// Kinds of object at the root, each made fresh for each engine.
const KINDS = {
  plain: (o) => o,
  nullProto: (o) => Object.assign(Object.create(null), o),
  inherited: (o) => Object.create(o),
  hidden: (o) => { const r = {}; for (const k of Object.keys(o)) Object.defineProperty(r, k, { value: o[k], enumerable: false, configurable: true, writable: true }); return r },
  getters: (o) => { const r = {}; for (const k of Object.keys(o)) Object.defineProperty(r, k, { get: () => o[k], enumerable: true, configurable: true }); return r },
  proxyAnswering: (o) => new Proxy({}, { get: (t, k) => o[k] }),
}
// What is compared: the verdict both ways, each error's instancePath and
// message in order, and the document afterwards (own names, as JSON reads them).
const answer = (v, d) => { const r = v.validate(d); return dump([r.valid, r.valid ? r.data === d : true, (r.errors || []).map((e) => [e.instancePath, e.message])]) }
// An infinite number or NaN gets the numeric checks, as the Validator gives
// them since 2.0.0-rc.1. The difference this once allowed (the form adding
// such an error where the Validator skipped it) is counted and must be 0.
const NUMERIC = /^must be (?:>=|<=|multiple of) /
const valueAt = (d, ip) => { let v = d; for (const k of ip.split('/').slice(1)) { if (v === null || typeof v !== 'object') return undefined; v = v[k.replace(/~1/g, '/').replace(/~0/g, '~')] } return v }
const known = (d, ra, rb) => {
  const extra = (e) => NUMERIC.test(e.message) && typeof valueAt(d, e.instancePath) === 'number' && !Number.isFinite(valueAt(d, e.instancePath))
  const keep = (r) => dump((r.errors || []).filter((e) => !extra(e)).map((e) => [e.instancePath, e.message]))
  return (rb.errors || []).some(extra) && !rb.valid && keep(ra) === keep(rb)
}

// Every schema, every document, every kind, with and without defaults; on
// the kernel with every check and on the kernel written for the schema's.
// Returns the number of answers that differ.
let verdictKernel = kernelFor
function differential (kernelFor, { quiet = false, count = COUNT, table = false, fast = false, verdict = false } = {}) {
  let differ = 0; let answers = 0; let allowed = 0
  for (const useDefaults of [false, true]) {
    seed = 7
    for (const [name, schema] of Object.entries(SCHEMAS)) {
      // A Validator of its own for each document: an instance that has
      // rejected documents and had their errors read answers an infinite
      // number under a node with no type as the form does (with the bound),
      // and a fresh one skips the bound; each document is held to the fresh
      // one, the documented answer, with the allowed difference above.
      const fresh = () => new Validator(schema, { richErrors: false, useDefaults })
      const r = nodeModule(schema, { useDefaults, ...(table ? { table: true, names: true } : {}), ...(fast ? { fast: true } : {}) })
      assert.ok(r.source !== null, `${name}: the nodes form takes it (${r.refused})`)
      const m = loadNodes(r.source, kernelFor(r.flags))
      // The verdict alone (`only: 'isValid'`): no errors in the kernel, the
      // same answer and the same defaults filled.
      let alone = null
      if (verdict) {
        const v = nodeModule(schema, { useDefaults, only: 'isValid', ...(fast ? { fast: true } : {}), ...(table ? { table: true, names: true } : {}) })
        assert.ok(v.source !== null && !v.uses.includes('R') && v.flags.__er === false, `${name}: written for the verdict alone`)
        alone = loadNodes(v.source, verdictKernel(v.flags)).isValid
      }
      const docs = [GOOD[name], {}, null, '', 0, [], 'x', ...(EXTRA[name] || [])]
      for (let i = 0; i < count; i++) docs.push(rnd() < 0.6 ? near(GOOD[name]) : rnd() < 0.5 ? obj(0) : value(0))
      for (const d of docs) {
        for (const [kn, kf] of Object.entries(KINDS)) {
          if (kn !== 'plain' && !isPlain(d)) continue
          const a = kf(clone(d)); const b = kf(clone(d))
          let want; let got
          const ref = fresh()
          // A proxy that answers reads for names it does not own is not held
          // to the rule (tests/test_object_kinds.js): its verdict is
          // compared, and the error list only where the schema has no
          // branches, whose error pass the Validator runs another way on it.
          const verdictOnly = kn === 'proxyAnswering' && /"(?:oneOf|anyOf|allOf)"/.test(JSON.stringify(schema))
          const ans = (v, x) => verdictOnly ? String(v.validate(x).valid) : answer(v, x)
          try { want = ans(ref, a) + (useDefaults && kn !== 'proxyAnswering' ? dump(a) : '') } catch (e) { want = 'threw' }
          try { got = ans(m, b) + (useDefaults && kn !== 'proxyAnswering' ? dump(b) : '') } catch (e) { got = 'threw ' + e.message }
          const told = (f) => { try { return f() } catch { return 'threw' } }
          let ok = told(() => fresh().isValidObject(kf(clone(d)))) === told(() => m.isValid(kf(clone(d))))
          if (alone && ok) {
            const x = kf(clone(d)); const y = kf(clone(d))
            const w = fresh(); const wv = told(() => w.isValidObject(x)); const gv = told(() => alone(y))
            ok = wv === gv && (wv === 'threw' || !useDefaults || kn === 'proxyAnswering' || dump(x) === dump(y))
          }
          answers++
          if ((want !== got || !ok) && !want.startsWith('threw') && !got.startsWith('threw')) {
            let ka = false
            try { const a2 = kf(clone(d)); const b2 = kf(clone(d)); const ra = fresh().validate(a2); const rb = m.validate(b2); ka = known(d, ra, rb) && (!useDefaults || kn === 'proxyAnswering' || dump(a2) === dump(b2)) } catch {}
            if (ka) { allowed++; continue }
          }
          if (want !== got || !ok) { differ++; if (!quiet && differ <= 5) console.log(`  differ: ${name}, ${kn}, useDefaults ${useDefaults}: ${dump(d)}\n    Validator ${want}\n    nodes     ${got}${ok ? '' : '\n    isValid differs'}`) }
        }
      }
    }
  }
  return { differ, answers, allowed }
}

{
  const every = differential(() => EVERY)
  const own = differential(kernelFor)
  const tab = differential(kernelFor, { table: true })
  const fst = differential(kernelFor, { fast: true })
  const fstEvery = differential(() => EVERY, { fast: true })
  for (const o of [{}, { fast: true }, { table: true }]) assert.strictEqual(differential(kernelFor, { verdict: true, ...o }).differ, 0, `the verdict alone answers as the Validator (${JSON.stringify(o)})`)
  assert.strictEqual(every.differ, 0, 'the kernel with every check answers as the Validator')
  assert.strictEqual(every.allowed + own.allowed + tab.allowed + fst.allowed + fstEvery.allowed, 0, 'a non-finite number answered apart from the Validator')
  assert.strictEqual(own.differ, 0, 'the kernel written for the schema answers as the Validator')
  assert.strictEqual(tab.differ, 0, 'the nodes as one table answer as the Validator')
  assert.strictEqual(fst.differ, 0, 'a closed object\'s verdict in one walk (fast) answers as the Validator')
  assert.strictEqual(fstEvery.differ, 0, 'the kernel with every check, written with fast, answers as the Validator')
  console.log(`ok: ${every.answers} answers (${every.allowed} of them the allowed difference on a number that is not finite) on ${Object.keys(SCHEMAS).length} schemas and ${Object.keys(KINDS).length} kinds of object, with and without defaults, as the Validator gives them, on the kernel with every check, on the one written for each schema, as one table with one list of names and with the fast verdict of closed objects`)
}

// ---- the small format checks against the scanners --------------------------
{
  const mutate = (v) => { const a = [...v]; const i = Math.floor(rnd() * a.length); const r = rnd(); if (r < 0.4) a[i] = pick('0123456789aAfFgG-:TtZz+.x '.split('')); else if (r < 0.7) a.splice(i, 1); else a.splice(i, 0, pick('0123456789-:.Z'.split(''))); return a.join('') }
  const BASE = { uuid: ['123e4567-e89b-12d3-a456-426614174000', 'ABCDEF01-2345-6789-abcd-ef0123456789'], dt: ['2026-12-04T10:00:00Z', '2024-02-29T23:59:60+00:00', '2016-12-31T23:59:60Z', '2016-12-31T15:59:60-08:00', '1999-01-01t00:00:00.123z', '2023-02-28T00:00:00+23:59', '2023-06-30T23:59:60Z'] }
  const URLS = ['https://example.com', 'http://www.a.co:8080/x?q=1#f', 'mailto:a@b.co', 'https://[::1]/', 'http://1.2.3.4', 'http://1.2.3.400', ' https://a.b ', 'https:\\\\a.b', 'a', '', 'http://a b', 'x:', 'http://', 'http://xn--a', 'http://a.b:99999', 'ht\ntp://a.b']
  let n = 0
  seed = 11
  for (let i = 0; i < 40000; i++) {
    let u = pick(BASE.uuid); for (let j = Math.floor(rnd() * 3); j > 0; j--) u = mutate(u)
    assert.strictEqual(EVERY.nUuid(u), fmt_uuid(u), `uuid ${JSON.stringify(u)}`)
    let t = pick(BASE.dt); for (let j = Math.floor(rnd() * 3); j > 0; j--) t = mutate(t)
    assert.strictEqual(EVERY.nDateTime(t), fmt_date_time(t), `date-time ${JSON.stringify(t)}`)
    let w = pick(URLS); for (let j = Math.floor(rnd() * 3); j > 0; j--) w = mutate(w)
    assert.strictEqual(EVERY.nUrl(w), fmt_url(w), `url ${JSON.stringify(w)}`)
    let dd = pick(BASE.dt).slice(0, 10); for (let j = Math.floor(rnd() * 3); j > 0; j--) dd = mutate(dd)
    assert.strictEqual(EVERY.nDate(dd), fmt_date(dd), `date ${JSON.stringify(dd)}`)
    n += 4
  }
  for (let m = 0; m <= 13; m++) for (let d = 0; d <= 32; d++) for (const y of ['1900', '2000', '2023', '2024', '0000']) { const t = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`; assert.strictEqual(EVERY.nDateTime(t + 'T12:00:00Z'), fmt_date_time(t + 'T12:00:00Z'), t); assert.strictEqual(EVERY.nDate(t), fmt_date(t), t); n += 2 }
  for (let h = 0; h < 25; h++) for (const off of ['Z', '+01:00', '-01:00', '+23:59', '-23:59', '+24:00']) { const t = `2016-12-31T${String(h).padStart(2, '0')}:59:60${off}`; assert.strictEqual(EVERY.nDateTime(t), fmt_date_time(t), t); n++ }
  console.log(`ok: the small url, uuid, date and date-time checks answer as the scanners on ${n} strings`)
}

// ---- refusals ----------------------------------------------------------------
{
  const REFUSED = [
    [{ type: 'array', contains: { type: 'string' } }, 'keyword contains'],
    [{ type: 'object', properties: { a: { type: 'string' } }, errorMessage: 'x' }, 'errorMessage beside object keywords'],
    [{ properties: { __proto__: null, ['__proto__']: { type: 'string' } } }, 'a property named __proto__'],
    [{ $ref: 'other.json' }, 'a $ref that is not a pointer into the document'],
    [{ $ref: '#a', $defs: { a: { $anchor: 'a' } } }, 'a $ref that is not a pointer into the document'],
    [{ $ref: '#/$defs/missing' }, 'a $ref to nothing'],
    [{ $defs: { a: { $id: 'a.json', type: 'string' } }, $ref: '#/$defs/a' }, 'a $id inside the schema'],
    [{ dependentRequired: { a: ['b'] } }, 'keyword dependentRequired'],
    [{ type: 'object', unevaluatedProperties: false }, 'keyword unevaluatedProperties'],
    [{ type: 'object', dependentSchemas: { a: { required: ['b'] } } }, 'keyword dependentSchemas'],
    [{ items: [{ type: 'string' }], $schema: 'http://json-schema.org/draft-07/schema#' }, 'keyword prefixItems'],
    // A pattern that takes the linear engine is written as its table now
    // (lib/ir/pattern-table.mjs); one the construction refuses (past the
    // state limit) is refused here by the reason it had.
    [{ type: 'string', pattern: '(a|b)*a(a|b){20}' }, 'a pattern that needs the linear engine'],
    [{ type: 'string', pattern: '\\p' }, 'Invalid regular expression'],
    [{ type: 'string', format: 'unknown-format' }, null],
    [false, 'the schema false'],
    [{ not: false }, 'the schema false'],
    [{ $dynamicRef: '#a', $defs: { a: { $dynamicAnchor: 'a' } } }, null],
  ]
  for (const [schema, why] of REFUSED) {
    const r = nodeModule(schema)
    if (why === null) continue
    assert.strictEqual(r.source, null, `${JSON.stringify(schema)} is refused`)
    assert.ok(typeof r.refused === 'string' && r.refused.includes(why), `${JSON.stringify(schema)}: the reason names ${why} (${r.refused})`)
  }
  // A default that is not a primitive, under useDefaults: true only.
  const objDefault = { type: 'object', properties: { a: { type: 'object', default: {} } } }
  assert.ok(nodeModule(objDefault, { useDefaults: true }).refused.includes('a default that is not a primitive'))
  // Defaults the Validator fills where this form does not follow them yet.
  for (const [k, sc] of [['allOf', { allOf: [{ properties: { a: { default: 1 } } }] }], ['$ref', { $defs: { p: { properties: { a: { default: 1 } } } }, $ref: '#/$defs/p' }], ['additionalProperties', { additionalProperties: { properties: { a: { default: 1 } } } }], ['patternProperties', { patternProperties: { x: { properties: { a: { default: 1 } } } } }]]) assert.ok(nodeModule(sc, { useDefaults: true }).refused.includes('a default under ' + k), k)
  assert.ok(nodeModule(objDefault).source !== null, 'without useDefaults a default is an annotation')
  // An unknown format asserts nothing, as in the Validator; a dynamic
  // reference is refused by its own reason.
  assert.ok(nodeModule({ type: 'string', format: 'unknown-format' }).source !== null)
  assert.ok(nodeModule({ $dynamicRef: '#a', $defs: { a: { $dynamicAnchor: 'a' } } }).source === null)
  // Options: what the form cannot give is refused by name, decided here.
  const form = SCHEMAS.form
  for (const [opts, why] of [[{ only: 'validate' }, 'option only'], [{ richErrors: true }, 'rich errors'], [{ fields: ['instancePath', 'keyword'] }, 'error field keyword'], [{ fields: ['params'] }, 'error field params'], [{ coerceTypes: true }, 'option coerceTypes'], [{ removeAdditional: true }, 'option removeAdditional'], [{ schemas: [] }, 'option schemas'], [{ formats: {} }, 'option formats'], [{ verbose: true }, 'option verbose']]) {
    const r = nodeModule(form, opts)
    assert.strictEqual(r.source, null, `${JSON.stringify(opts)} is refused`)
    assert.ok(r.refused.includes(why), `${JSON.stringify(opts)}: ${r.refused}`)
  }
  assert.ok(nodeModule(form, { fields: ['instancePath', 'message'], richErrors: false }).source !== null)
  assert.deepStrictEqual([nodeModule({ format: 'url' }).formats, nodeModule({ format: 'url' }, { smallFormats: true }).uses.includes('nUrl')], [['fmt_url'], true])
  console.log(`ok: ${REFUSED.length + 10} refusals, each with its reason`)
}

// ---- schemas that check nothing ---------------------------------------------
{
  for (const schema of [true, {}, { title: 'x', description: 'y', $comment: 'z' }, { properties: { a: true, b: {} } }]) {
    const r = nodeModule(schema)
    assert.ok(r.source !== null && /V\(\[\]\)/.test(r.source), `${JSON.stringify(schema)} is written as a node that checks nothing`)
    const m = loadNodes(r.source, kernelFor(r.flags))
    for (const d of [1, 'x', null, {}, [], { a: 5, b: null }]) assert.strictEqual(m.validate(d).valid, true)
  }
  // And a schema with something to check is never written without the check.
  for (const schema of Object.values(SCHEMAS)) { const r = nodeModule(schema); assert.ok(r.source.includes('const S0=R(')) }
  console.log('ok: a schema that checks nothing is written as a node that accepts, explicitly')
}

// ---- several schemas in one text ---------------------------------------------
{
  const Address = { type: 'object', properties: { city: s({ minLength: 2 }), zip: s({ pattern: '^\\d{5}$' }) }, required: ['city'] }
  const Tag = s({ maxLength: 3 })
  const User = { type: 'object', properties: { mail: s({ format: 'email', maxLength: 80 }), name: s({ minLength: 1 }), home: Address, work: Address, tags: { type: 'array', items: Tag }, alt: { anyOf: [Address, Tag] } }, required: ['name', 'home'] }
  const Team = { type: 'object', properties: { mail: s({ format: 'email', maxLength: 80 }), lead: User, members: { type: 'array', items: User }, addr: Address } }
  const set = [Team, User, Address, Tag]
  const docs = [{ lead: { name: 'a', home: { city: 'Iz' } }, members: [{ name: '', home: { city: 'I', zip: 'x' }, tags: ['abcd', 1], alt: 5 }, {}], addr: { zip: '12345' } }, { name: 'n', home: { city: 'ab' }, work: { city: 1 }, alt: 'abcd' }, {}, { city: 'Izmir' }, 'abcd']
  for (const hoist of [0, 2, 4, 8]) {
    const r = nodeChunk(set, { hoist })
    assert.strictEqual(r.refused.size, 0)
    // Every variable is defined before a line reads it, and a referenced
    // schema is its variable, not a copy.
    const text = r.lines.join('\n')
    assert.ok(text.indexOf('const S2=') < text.indexOf('const S1=') && text.indexOf('const S1=') < text.indexOf('const S0='), 'referenced schemas come first')
    assert.ok(/home:S2/.test(text) && /items:S1|V\(\[0,64,10,S1\]\)/.test(text), 'a referenced schema is its variable')
    const S = loadChunk(r, set.length, kernelFor(r.flags))
    set.forEach((schema, i) => {
      const ref = new Validator(schema, { richErrors: false })
      for (const d of docs) assert.strictEqual(answer(S['S' + i], clone(d)), answer(ref, clone(d)), `schema ${i}, hoist ${hoist}: ${JSON.stringify(d)}`)
    })
    if (hoist === 2) assert.ok(/^const c0=/m.test(text), 'with hoist 2 a node written twice is named')
  }
  // A $ref to another schema of the set by its $id (relative to the
  // referring one's), with a pointer into it, against the Validator given the
  // others as `schemas`; as calls and as one table.
  {
    const Money = { $id: 'https://x.test/money.json', type: 'object', properties: { amount: { type: 'number', minimum: 0 }, currency: { enum: ['TRY', 'EUR'] } }, required: ['amount'], additionalProperties: false, $defs: { code: { type: 'string', pattern: '^[A-Z]{3}$' } } }
    const Order = { $id: 'https://x.test/order.json', type: 'object', properties: { total: { $ref: 'money.json' }, code: { $ref: 'money.json#/$defs/code' }, parent: { $ref: '#' }, items: { type: 'array', items: { $ref: 'https://x.test/order.json#/properties/total' } } }, required: ['total'] }
    for (const table of [false, true]) {
      const r = nodeChunk([Order, Money], { table })
      assert.strictEqual(r.refused.size, 0, [...r.refused].join())
      const S = loadChunk(r, 2, kernelFor(r.flags))
      const v = new Validator(Order, { richErrors: false, schemas: [Money] })
      for (const d of [{ total: { amount: 1 } }, { total: { amount: -1, x: 1 }, code: 'ab', parent: { total: 3 }, items: [{ amount: 'x' }, { amount: 2, currency: 'USD' }] }, {}, { total: null, parent: { parent: { total: { amount: 1, currency: 'EUR' } } } }]) assert.strictEqual(answer(S.S0, clone(d)), answer(v, clone(d)), `table ${table}: ${JSON.stringify(d)}`)
    }
    const r = nodeChunk([{ $id: 'https://x.test/a.json', $ref: 'b.json' }])
    assert.ok(r.refused.get(0).includes('to a schema of the set by $id'), r.refused.get(0))
  }
  // A schema that reaches a refused one is refused, with the reason; a cycle is refused.
  const Bad = { type: 'object', unevaluatedProperties: false }
  const Holder = { type: 'object', properties: { b: Bad } }
  const r = nodeChunk([Holder, Bad])
  assert.ok(r.refused.get(0).includes('reaches schema 1'), r.refused.get(0))
  const Loop = { type: 'object', properties: {} }; Loop.properties.self = Loop
  const c = nodeChunk([Loop])
  assert.ok(c.refused.size === 1, 'a schema that holds itself is refused')
  console.log('ok: several schemas in one text answer as each alone, with references as variables, references by $id across the set, and repeated nodes named')
}

// ---- the kernel written for a set of flags ------------------------------------
{
  // Every flag false but the object node's still answers for a schema of
  // type checks and required names, and the text has no flag left in it.
  const none = nodesKernel({ __ob: true, __er: true })
  assert.ok(!/\b__(?:c\d+|[a-z]{2})\b/.test(none), 'every flag replaced')
  const r = nodeModule({ type: 'object', properties: { a: { type: 'string' } }, required: ['a'] })
  assert.deepStrictEqual(Object.entries(r.flags).filter(([, v]) => v).map(([k]) => k), ['__ob', '__er'], 'a schema of types and required names needs only the object node')
  const m = loadNodes(r.source, kernelOf(none))
  assert.strictEqual(m.validate({ a: 1 }).errors[0].message, 'must be string')
  assert.deepStrictEqual(Object.keys(r.flags), NODE_FLAGS)
  console.log('ok: the kernel for one flag answers for a schema that needs only it')
}

// ---- mutants of the kernel ------------------------------------------------------
{
  const all = nodesKernel(Object.fromEntries(NODE_FLAGS.map((f) => [f, true])))
  const MUTANTS = {
    'an inherited name read': ['Object.getPrototypeOf(d) === OP && !(k in OP)', 'true'],
    'no own test': ['has(d, k) ||', ''],
    'no prototype test': ['has(d, k) || Object.getPrototypeOf(d) === OP && !(k in OP)', 'has(d, k)'],
    'minLength off by one': ['points(d, n, 1) < n', 'points(d, n, 1) <= n'],
    'errors not sorted': ['e[1] ? e.sort(by) : e', 'e'],
    'an own undefined not filled': ['has(d, df[i]) && d[df[i]] !== undefined ||', 'has(d, df[i]) ||'],
    'an own key that is not enumerable counted as additional': ['if (!has(d, y)) continue', 'if (!(y in d)) continue'],
    'a closed object open': ['& closed(d, e, ip, pl', '& true || closed(d, e, ip, pl'],
    'oneOf passing on two': ['k == 18 && c == 1', 'k == 18 && c >= 1'],
    'a reference to the wrong node': ['n[0][n[1]](d, e, ip, q)', 'n[0][0](d, e, ip, q)'],
    'the numeric checks on strings': ["? typeof d == 'number' && (", '? ('],
  }
  for (const [name, [from, to]] of Object.entries(MUTANTS)) {
    assert.ok(all.includes(from), `${name}: the text to change is in the kernel`)
    const N = kernelOf(all.replace(from, to))
    const { differ } = differential(() => N, { quiet: true, count: 200 })
    assert.ok(differ > 0, `the mutant "${name}" is caught`)
  }
  // The same comparison catches mutants of the kernel without its errors.
  const VERDICT = { 'an inherited name read': MUTANTS['an inherited name read'], 'minLength off by one': MUTANTS['minLength off by one'], 'oneOf passing on two': MUTANTS['oneOf passing on two'], 'items not walked': [': n(d[j]))', ': true)'], 'properties not walked': [': nodes[i](y))', ': true)'], 'a reference not followed': [': n[0][n[1]](d)', ': true'], 'then and else not asked': [': n[1](d))', ': true)'] }
  for (const [name, [from, to]] of Object.entries(VERDICT)) {
    assert.ok(all.includes(from), `${name}: the text to change is in the kernel`)
    verdictKernel = (flags) => { const t = nodesKernel(flags); assert.ok(t.includes(from), name); return kernelOf(t.replace(from, to)) }
    const { differ } = differential(kernelFor, { quiet: true, count: 200, verdict: true })
    verdictKernel = kernelFor
    assert.ok(differ > 0, `the mutant "${name}" of the verdict alone is caught`)
  }
  console.log(`ok: ${Object.keys(MUTANTS).length + Object.keys(VERDICT).length} mutants of the kernel caught`)
}

// ---- the schemas as data ---------------------------------------------------------
{
  const r = nodeChunk([{ type: 'object', properties: { a: { type: 'string', minLength: 2, format: 'url' }, b: { anyOf: [{ type: 'null' }, { $ref: '#' }] } }, required: ['b'] }, { contains: {} }], { tree: true, smallFormats: true })
  assert.deepStrictEqual([r.nodes, r.roots[0], r.uses, r.formats, [...r.refused.keys()]], [[[0, 1, 1, 2, 4, ['nUrl', 'url']], [0, 16], [19, 4], [17, [1, 2]], [-2, ['a', 0, 'b', 3], 2]], 2, ['nUrl'], [], [1]])
  // An operand left out of a list of messages is null, so the data is JSON.
  assert.deepStrictEqual(nodeChunk([{ type: 'string', minLength: 1, errorMessage: { minLength: 'x' } }], { tree: true }).nodes, [[-4, [null, 'x'], 0, 1, 1, 1]])
  assert.ok(nodeModule({ type: 'string' }, { tree: true }).refused.includes('tree'))
  console.log('ok: the schemas as data, for a writer outside this package')
}
