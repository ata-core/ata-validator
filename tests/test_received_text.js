'use strict'

// lib/enrich-site.js answers `received` from less than the whole value and
// builds most errors without the general path. Both have to give what
// enrich() gives, on the values where the short cuts could go wrong: escapes
// and surrogates, lengths around the 60 characters shown, toJSON, getters,
// inherited keys, proxies, and more keys than are read.
const assert = require('assert')
const { errorSite, makeRich, read } = require('../lib/enrich-site')
const { enrich } = require('../lib/enrich-error')

let seed = 20261224
const rnd = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return (seed >>> 8) % n }
const PIECES = ['a', 'b', 'word', ' ', '"', '\\', '\n', '\u0000', '\u001f', '\u007f', '\u2028', 'é', '漢', '😀', '\ud800', '\udc00', '/', '~']
const LENGTHS = [0, 1, 2, 5, 19, 20, 21, 22, 54, 55, 56, 57, 58, 59, 60, 61, 62, 80, 300]
function text () {
  const n = LENGTHS[rnd(LENGTHS.length)]
  const plain = rnd(3) > 0
  let s = ''
  while (s.length < n) s += plain ? 'x' : PIECES[rnd(PIECES.length)]
  s = s.slice(0, n)
  // One awkward character at any place, the places past the cut included.
  if (n && rnd(3) === 0) { const at = rnd(n); s = s.slice(0, at) + PIECES[rnd(PIECES.length)] + s.slice(at + 1) }
  return s
}
class Point { constructor () { this.x = 1 } }
class Named { constructor () { this.x = 1 } toJSON () { return 'n' } }
const LEAVES = [
  () => text(), () => rnd(1000), () => rnd(1000) / 7, () => NaN, () => -Infinity, () => -0, () => true, () => null, () => undefined,
  () => () => 1, () => Symbol('s'), () => 10n, () => new Date(1e12), () => new Date(NaN), () => /x/, () => new Map(),
  () => new Point(), () => new Named(), () => ({ toJSON: () => undefined, pad: 'x'.repeat(70) }), () => ({ toJSON: () => 1 }), () => [], () => [1, 'two', null],
]
const KEYS = ['a', 'name', 'nam', 'nmae', 'email', 'e"q', 'k'.repeat(20), 'k'.repeat(61), '😀', 'toJSON', '__proto__x', '7']
function object (depth) {
  const n = [0, 1, 2, 3, 5, 11, 12, 13, 64, 65][rnd(10)]
  const kind = rnd(8)
  const base = kind === 0 ? Object.create(null) : kind === 1 ? Object.create({ inherited: 'y'.repeat(70) }) : kind === 2 ? new Named() : {}
  for (let i = 0; i < n; i++) {
    const k = rnd(3) ? KEYS[rnd(KEYS.length)] : 'p' + i
    base[k] = depth < 2 && rnd(6) === 0 ? object(depth + 1) : LEAVES[rnd(LEAVES.length)]()
  }
  if (kind === 3) Object.defineProperty(base, 'hidden', { value: 'z'.repeat(70), enumerable: false })
  if (kind === 4) Object.defineProperty(base, 'got', { get: () => 'g', enumerable: true })
  if (kind === 5) base[Symbol('k')] = 'z'.repeat(70)
  if (kind === 6) return new Proxy(base, {})
  if (kind === 7 && depth === 0) base.self = base
  return base
}

const SITES = [
  ['type', { type: 'integer' }], ['type', { type: 'number' }], ['type', { type: 'boolean' }], ['type', { type: 'string' }],
  ['required', { missingProperty: 'name' }], ['required', { missingProperty: 'id' }],
  ['enum', { allowedValues: ['name', 'email', 3] }], ['format', { format: 'email' }], ['format', { format: 'uuid' }], ['format', { format: 'date' }], ['format', { format: 'uri' }],
  ['minLength', { limit: 3 }], ['minimum', { limit: 3 }], ['pattern', { pattern: '^x' }], ['additionalProperties', { additionalProperty: 'nmae' }],
  ['multipleOf', { multipleOf: 2 }], ['not', {}],
]
const PATHS = [['', '""'], ['/a', "'/a'"], ['/list/0', "'/list/'+_j0"], ['/a/name', "'/a/name'"]]
const show = (e) => JSON.stringify(e, (k, v) => (typeof v === 'bigint' ? v + 'n' : v === undefined ? '__undefined' : v)) + '|' + Object.keys(e)

let compared = 0
let hinted = 0
function check (value) {
  for (const [keyword, params] of SITES) {
    for (const [path, pathExpr] of PATHS) {
      const doc = path === '' ? value : path === '/a' ? { a: value } : path === '/list/0' ? { list: [value] } : { a: { name: value } }
      const raw = { keyword, instancePath: path, schemaPath: '#/x/' + keyword, params, message: 'no' }
      let want, got
      try { want = show(enrich(raw, { data: doc })) } catch (e) { want = 'threw ' + e.message }
      for (const fixed of [true, false]) {
        const site = errorSite(keyword, raw.schemaPath, fixed ? params : undefined, params.format, pathExpr)
        read.container = null
        // Twice: the second error on one object reads the text kept for it.
        for (let i = 0; i < 2; i++) {
          try { got = show(makeRich(site, path, params, 'no', value, doc, undefined)) } catch (e) { got = 'threw ' + e.message }
          assert.strictEqual(got, want)
        }
        compared++
      }
      if (want.includes('"suggestion"')) hinted++
    }
  }
}

for (const leaf of LEAVES) check(leaf())
for (const s of ['12', '-1.5', 'true', 'nmae', 'emial', 'a@b', '2024-1-1']) check(s)
for (let i = 0; i < 400; i++) check(text())
for (let i = 0; i < 600; i++) check(object(0))

// Every size around the 60 characters an object may take.
for (let i = 40; i < 64; i++) {
  check({ a: 'x'.repeat(i) })
  for (const v of [1, null, true, false, [], {}, undefined]) { check({ a: 'x'.repeat(i), b: v }); check({ b: v, a: 'x'.repeat(i) }) }
}

// Missing names beside keys one to three edits away.
const ABC = 'abcd'
const word = (n) => { let s = ''; while (s.length < n) s += ABC[rnd(4)]; return s }
let near = 0
const sites = new Map()
for (let i = 0; i < 20000; i++) {
  const name = word(2 + rnd(6))
  const doc = {}
  for (let k = 0; k < 1 + rnd(3); k++) {
    let key = name
    for (let e = 1 + rnd(3); e > 0; e--) { const at = rnd(key.length + 1); key = rnd(3) ? key.slice(0, at) + word(rnd(2)) + key.slice(at + 1) : key.slice(0, at) + word(1) + key.slice(at) }
    if (key !== name) doc[key] = 1
  }
  const params = { missingProperty: name }
  // One site for each name, as a compiled schema has: what it keeps from one
  // document must not answer for the next.
  if (!sites.has(name)) sites.set(name, errorSite('required', '#/required', params, undefined, '""'))
  const site = sites.get(name)
  const want = show(enrich({ keyword: 'required', instancePath: '', schemaPath: '#/required', params, message: 'no' }, { data: doc }))
  read.container = null
  assert.strictEqual(show(makeRich(site, '', params, 'no', doc, doc, undefined)), want)
  // Again on the site that now knows these names.
  read.container = null
  assert.strictEqual(show(makeRich(site, '', params, 'no', doc, doc, undefined)), want)
  if (want.includes('"suggestion"')) near++
  // With a value that is no string, and with strings alone, which are looked
  // through first; past 30 values nothing is offered.
  const strings = Object.keys(doc)
  for (const words of [[3, null, ...strings], strings, [...strings, ...Array.from({ length: 28 }, (_, i) => 'zzzz' + i)]]) {
    const enumParams = { allowedValues: words }
    const wantEnum = show(enrich({ keyword: 'enum', instancePath: '/a', schemaPath: '#/enum', params: enumParams, message: 'no' }, { data: { a: name } }))
    assert.strictEqual(show(makeRich(errorSite('enum', '#/enum', enumParams, undefined, "'/a'"), '/a', enumParams, 'no', name, { a: name }, undefined)), wantEnum)
    if (wantEnum.includes('"suggestion"')) near++
  }
}
assert.ok(near > 5000, `too few near names: ${near}`)

// Text at the edge of what reads as a number, and the formats, those with
// nothing to say and those named like something every object has included.
let coerced = 0
const NUMBERISH = ['', '-', '0', '-0', '9', '12', '-12', '1.5', '-1.5', '1.', '.5', '-.5', '1..2', '1.2.3', '12.50', '--1', '1-', '-1.', '+1', '1e3', ' 1', '1 ', '1\n', '/', ':', '0x1', '١', 'true', 'false', 'True', 't', 'truely', 'abc', '\u0000']
for (const value of [...NUMBERISH, 1, null, true, undefined, {}, []]) {
  for (const [keyword, params] of [...['integer', 'number', 'boolean', 'string', 'object', 'null'].map((type) => ['type', { type }]), ['type', { type: ['integer', 'null'] }],
    ...['email', 'date', 'uuid', 'ipv4', 'ipv6', 'url', 'uri', 'time', 'nope', 'constructor', 'toString', '__proto__'].map((format) => ['format', { format }]), ['enum', { allowedValues: [] }], ['enum', { allowedValues: [1, 2] }]]) {
    const build = (f) => { try { return show(f()) } catch (e) { return 'threw ' + e.message } }
    const want = build(() => enrich({ keyword, instancePath: '/a', schemaPath: '#/x', params, message: 'no' }, { data: { a: value } }))
    read.container = null
    assert.strictEqual(build(() => makeRich(errorSite(keyword, '#/x', params, params.format, "'/a'"), '/a', params, 'no', value, { a: value }, undefined)), want)
    if (want.includes('would coerce')) coerced++
  }
}
assert.ok(coerced > 8, `too few numbers in text: ${coerced}`)

// Enumerable names on Object.prototype are not the object's own.
Object.prototype.polluted = 'p'.repeat(70) // eslint-disable-line no-extend-native
try {
  for (let i = 0; i < 100; i++) check(object(0))
  check({ a: 1 })
  check({})
} finally { delete Object.prototype.polluted }

assert.ok(compared > 100000, `too few errors compared: ${compared}`)
assert.ok(hinted > 1000, `too few errors with a hint: ${hinted}`)
console.log(`ok: ${compared} errors built where they happen are the ones enrich() builds, ${hinted} kinds with a hint`)
