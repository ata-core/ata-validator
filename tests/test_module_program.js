'use strict'

// validate() of a module written as one program (lib/module-program.js) decides
// and reports in one walk, so it is held against the Validator on both: the
// verdict, and every error by its fields. isValid() of the same module is the
// verdict function and has to agree too. A keyword the program does not know
// must decline the schema, not pass over it.

const assert = require('node:assert')
const { Validator } = require('..')
const aot = require('../lib/aot.js')
const { moduleProgram } = require('../lib/module-program.js')
const suite = require('./suite-loader')

try { new Function('return 1')() } catch { console.log('skip: code generation is blocked'); process.exit(0) }

const load = (src) => { const m = { exports: {} }; new Function('module', 'exports', 'require', src)(m, m.exports, require); return m.exports }
const written = (src) => src.includes('let _e=null;')
const field = (e) => JSON.stringify([e.keyword, e.instancePath, e.schemaPath, e.params, e.message, e.code, e.docUrl, (e.branchErrors || []).map(field)])
// Without `order` a module promises the errors, not their order.
const sorted = (l) => l.map((e) => field({ ...e, branchErrors: undefined }) + sorted(e.branchErrors || [])).sort()
let programs = 0, documents = 0, rejected = 0

function same (schema, docs, opts, label) {
  let v
  try { v = new Validator(schema, opts) } catch { return false }
  const src = aot.toStandaloneModule(v, { format: 'cjs' })
  if (src === null || !written(src)) return false
  programs++
  const m = load(src)
  const ordered = load(aot.toStandaloneModule(v, { format: 'cjs', order: true }))
  for (const doc of docs) {
    const where = () => `${label || ''} ${JSON.stringify(schema)} on ${typeof doc === 'object' ? JSON.stringify(doc) : String(doc)}`
    const want = v.validate(doc)
    const got = m.validate(doc)
    documents++
    if (!want.valid) rejected++
    assert.strictEqual(got.valid, want.valid, where())
    assert.strictEqual(m.isValid(doc), want.valid, where())
    assert.deepStrictEqual(sorted(got.errors), sorted(want.errors), where())
    // In the runtime's order when asked for it, and with nothing added.
    const inOrder = ordered.validate(doc)
    assert.deepStrictEqual(inOrder.errors.map(field), want.errors.map(field), where())
    for (const e of inOrder.errors) assert.ok(!('_o' in e), where())
    for (const e of [...got.errors, ...inOrder.errors]) if (e.branchErrors === undefined && e.path === undefined) assert.deepStrictEqual(Object.keys(e).sort(), ['code', 'docUrl', 'instancePath', 'keyword', 'message', 'params', 'schemaPath'], where())
  }
  return true
}

// The official suite, every dialect, formats asserted and not.
for (const dialect of ['draft2020-12', 'draft2019-09', 'draft7', 'draft6', 'draft4']) {
  for (const { file, cases } of suite.files(dialect)) for (const g of cases) same(g.schema, g.tests.map((t) => t.data), {}, `${dialect}/${file}`)
}
for (const dir of ['', 'optional']) {
  for (const { file, cases } of suite.files('draft2020-12', { dir, which: 'assertion' })) for (const g of cases) same(g.schema, g.tests.map((t) => t.data), { assertFormat: true }, file)
}
const fromSuite = programs
assert.ok(fromSuite > 500, `only ${fromSuite} schemas of the suite are written as one program`)

// Random schemas of the keywords it knows, and documents near them.
let seed = 20261223
const rnd = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return (seed >> 8) % n }
const pick = (a) => a[rnd(a.length)]
const KEYS = ['a', 'b', 'x-1', 'a/b', 'm~n', 'constructor', "q'\"\\", 'toString', 'k\n\u2028']
const SCANNED = require('../scripts/gen-pattern-scanners.js').PATTERNS
const TEXT = ['', 'a', 'ab', 'abc', 'a@b.co', '2026-12-23', '\u{1f600}', '\u{1f600}\u{1f600}', 'x-1', 'AB-1', '\ud800', '</script>']
const leaf = () => pick([() => pick(TEXT), () => pick([0, 1, -1, 1.5, 3, 0.3, 1e21, -0, NaN, Infinity]), () => pick([true, false, null, undefined])])()
const value = (d) => {
  const r = rnd(d > 0 ? 6 : 3)
  if (r < 3) return leaf()
  if (r === 3) return Array.from({ length: rnd(4) }, () => value(d - 1))
  const o = {}
  for (let i = rnd(5); i > 0; i--) o[pick(KEYS)] = value(d - 1)
  return o
}
const constant = () => { const x = value(1); return JSON.parse(JSON.stringify(x === undefined ? null : x)) }
const schemaOf = (d) => {
  const s = {}
  const T = ['object', 'array', 'string', 'number', 'integer', 'boolean', 'null']
  if (rnd(5)) s.type = rnd(6) ? pick(T.slice(0, 5)) : [pick(T), pick(T)].filter((t, i, a) => a.indexOf(t) === i)
  const t = rnd(8) ? (typeof s.type === 'string' ? s.type : pick(T)) : pick(T)
  if (!rnd(9)) s.enum = [constant(), constant(), pick(TEXT)]
  if (!rnd(12)) s.const = constant()
  if (t === 'string') {
    if (rnd(2)) s.minLength = rnd(4)
    if (rnd(2)) s.maxLength = rnd(4)
    if (!rnd(3)) s.pattern = pick(['^[a-z]+$', '^x-', 'a|b', '^[A-Z]{2}-\\d$', "['\"/]", '^\\p{L}*$', ...SCANNED])
    if (!rnd(3)) s.format = pick(['email', 'date', 'date-time', 'uuid', 'uri', 'ipv4', 'nothing-known', 'constructor'])
  }
  if (t === 'number' || t === 'integer') {
    for (const k of ['minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum']) if (!rnd(3)) s[k] = pick([0, 1, 1.5, -1])
    if (!rnd(3)) s.multipleOf = pick([1, 0.1, 3])
  }
  if (t === 'array') {
    if (!rnd(3)) s.minItems = rnd(3)
    if (!rnd(3)) s.maxItems = rnd(3)
    if (!rnd(3)) s.uniqueItems = true
    if (d > 0 && rnd(3)) s.items = schemaOf(d - 1)
    if (d > 0 && !rnd(4)) s.prefixItems = [schemaOf(d - 1), rnd(2) ? true : schemaOf(d - 1)]
  }
  if (t === 'object') {
    if (rnd(4)) { s.properties = {}; for (let i = 1 + rnd(4); i > 0; i--) s.properties[pick(KEYS)] = d > 0 && rnd(5) ? schemaOf(d - 1) : rnd(2) ? {} : { type: 'string' } }
    if (rnd(2)) s.required = [...new Set([pick(KEYS), pick(KEYS)])]
    if (!rnd(3)) s.additionalProperties = rnd(3) ? false : schemaOf(0)
    if (!rnd(4)) s.patternProperties = { [pick(['^x-', '[/~]', '^(a|b)$'])]: schemaOf(0) }
    if (!rnd(6)) s.dependentRequired = { [pick(KEYS)]: [pick(KEYS)] }
    if (!rnd(6)) s.minProperties = rnd(3)
    if (!rnd(6)) s.maxProperties = rnd(3)
  }
  if (d > 0 && !rnd(8)) s.allOf = [schemaOf(d - 1), schemaOf(0)]
  if (d > 0) {
    if (!rnd(9)) s.anyOf = Array.from({ length: 1 + rnd(3) }, () => schemaOf(d - 1))
    if (!rnd(9)) s.oneOf = Array.from({ length: 1 + rnd(3) }, () => rnd(9) ? schemaOf(d - 1) : rnd(2) === 0)
    if (!rnd(14)) s.not = schemaOf(d - 1)
    if (!rnd(14)) { s.if = schemaOf(d - 1); if (rnd(3)) s.then = schemaOf(d - 1); if (rnd(3)) s.else = schemaOf(d - 1) }
  }
  if (t === 'array' && d > 0 && !rnd(6)) { s.contains = schemaOf(d - 1); if (rnd(2)) s.minContains = rnd(3); if (rnd(2)) s.maxContains = rnd(3) }
  if (t === 'object' && !rnd(8)) s.propertyNames = { ...schemaOf(0), type: 'string' }
  return s
}
for (let i = 0; i < 1500; i++) {
  const s = schemaOf(3)
  same(s, Array.from({ length: 25 }, () => value(3)), {}, 'random')
}
// Under each older dialect the same words are written, some of which it does
// not have or reads otherwise: the words beside a $ref, minContains.
for (const uri of ['https://json-schema.org/draft/2019-09/schema', 'http://json-schema.org/draft-07/schema#', 'http://json-schema.org/draft-06/schema#', 'http://json-schema.org/draft-04/schema#']) {
  const before = programs
  for (let i = 0; i < 500; i++) {
    const { $defs, ...s } = schemaOf(3)
    const at = s.properties && Object.keys(s.properties)[0]
    if (at !== undefined && at !== null && i % 2) {
      s.definitions = { n: schemaOf(1) }
      s.properties[at] = { ...schemaOf(1), $ref: '#/definitions/n' }
    }
    same({ $schema: uri, ...s }, Array.from({ length: 25 }, () => value(3)), {}, 'random ' + uri)
  }
  assert.ok(programs - before > 60, `only ${programs - before} schemas of ${uri} are written as one program`)
}
assert.ok(programs - fromSuite > 1000, `only ${programs - fromSuite} random schemas are written as one program`)

// A reference is followed, and its errors keep the paths the runtime gives.
assert.ok(same({ type: 'object', properties: { a: { $ref: '#/$defs/n' }, b: { $ref: '#/$defs/n' } }, $defs: { n: { type: 'integer', minimum: 2 } } }, [{ a: 1, b: 'x' }, { a: 2 }, { a: null }]))

// Patterns the package holds an automaton for, checked where a value of its own
// is and inside a branch: isValid() read a name its scope did not declare.
{
  const { PATTERNS } = require('../scripts/gen-pattern-scanners.js')
  for (const pattern of PATTERNS) {
    const p = { type: 'string', pattern }
    const docs = ['', 'a', 'a@b.co', 'a@b', 'a-b', '2026-12-23', '1.2.3', 'https://a.b/c', 'x'.repeat(40), 1, null].flatMap((x) => [{ e: x }, { f: x }, { g: [x] }, { h: x }])
    for (const s of [{ properties: { f: { anyOf: [p, { type: 'null' }] } } }, { properties: { e: p, f: { anyOf: [p, { type: 'null' }] }, g: { contains: p }, h: { not: p } } }, { properties: { e: p }, propertyNames: { pattern } }]) assert.ok(same({ type: 'object', ...s }, docs, {}, 'scanner'))
    // And in the two functions a schema outside the program keeps.
    const v = new Validator({ type: 'object', dependentSchemas: {}, properties: { e: p, f: { anyOf: [p, { type: 'null' }] } } })
    const m = load(aot.toStandaloneModule(v, { format: 'cjs' }))
    for (const doc of docs) { assert.strictEqual(m.isValid(doc), v.isValidObject(doc)); assert.strictEqual(m.validate(doc).valid, v.isValidObject(doc)) }
  }
}

// An array an accessor makes longer while it is walked: the new element counts.
{
  const v = new Validator({ type: 'array', items: { type: 'string' } })
  const m = load(aot.toStandaloneModule(v, { format: 'cjs' }))
  const grows = () => { const a = ['x', 'y']; Object.defineProperty(a, 1, { get () { if (a.length === 2) a.push(7); return 'y' } }); return a }
  assert.strictEqual(m.validate(grows()).valid, false)
  assert.strictEqual(m.isValid(grows()), false)
  assert.strictEqual(m.validate(grows()).errors[0].instancePath, '/2')
  // And one it makes shorter: what is gone is not asked about.
  const shrinks = () => { const a = ['x', 'y']; Object.defineProperty(a, 0, { get () { a.length = 1; return 'x' } }); return a }
  for (const f of [v.validate(shrinks()).valid, m.isValid(shrinks()), m.validate(shrinks()).valid]) assert.strictEqual(f, true)
}

// A getter of the first name that gives its object a prototype with the other
// required name: that name is inherited, in a branch as anywhere.
{
  const item = { type: 'object', properties: { a: { type: 'integer' }, size: { type: 'integer' } }, required: ['a', 'size'] }
  const swaps = () => { const o = {}; Object.defineProperty(o, 'a', { enumerable: true, configurable: true, get () { Object.setPrototypeOf(o, { size: 1 }); return 1 } }); return o }
  for (const [schema, at] of [[item, (x) => x], [{ items: item }, (x) => [x]], [{ properties: { v: { anyOf: [item, { type: 'null' }] } } }, (v) => ({ v })], [{ properties: { v: { oneOf: [{ type: 'null' }, item] } } }, (v) => ({ v })], [{ type: 'array', contains: item }, (x) => [x]]]) {
    const m = load(aot.toStandaloneModule(new Validator(schema), { format: 'cjs' }))
    assert.strictEqual(m.validate(at(swaps())).valid, false, JSON.stringify(schema))
    assert.strictEqual(m.isValid(at(swaps())), false)
  }
}

// A closed object of more than eight names is counted before it is walked. The
// documents where the count and the enumerable names differ, against the
// Validator, with every name required and with none.
{
  const names = Array.from({ length: 10 }, (_, i) => 'k' + i)
  const full = () => Object.fromEntries(names.map((n) => [n, 1]))
  const hide = (o, k) => Object.defineProperty(o, k, { value: 1, enumerable: false, configurable: true })
  const docs = {
    full,
    extra: () => ({ ...full(), x: 1 }),
    missing: () => { const o = full(); delete o.k3; return o },
    'one missing, one extra': () => { const o = full(); delete o.k3; o.x = 1; return o },
    'undefined value': () => ({ ...full(), k3: undefined }),
    'undefined value, extra': () => ({ ...full(), k3: undefined, x: 1 }),
    'hidden name': () => hide(full(), 'k3'),
    'hidden name, extra': () => { const o = hide(full(), 'k3'); o.x = 1; return o },
    'hidden extra': () => hide(full(), 'x'),
    'symbol key': () => ({ ...full(), [Symbol('x')]: 1 }),
    'no prototype, extra': () => { const o = Object.assign(Object.create(null), full()); delete o.k3; o.x = 1; return o },
    'inherited name, extra': () => { const o = Object.assign(Object.create({ k3: 1 }), full()); delete o.k3; o.x = 1; return o },
    'inherited extra': () => Object.assign(Object.create({ x: 1 }), full()),
    empty: () => ({}),
    'only extra': () => ({ x: 1 })
  }
  for (const required of [names, names.slice(0, 4), []]) {
    for (const nested of [false, true]) {
      const inner = { type: 'object', properties: Object.fromEntries(names.map((n) => [n, { type: 'integer' }])), required, additionalProperties: false }
      const schema = nested ? { type: 'object', properties: { first: { type: 'string' }, in: inner } } : inner
      const v = new Validator(schema)
      const text = aot.toStandaloneModule(v, { format: 'cjs' })
      assert.ok(text.slice(text.lastIndexOf('return function(d)')).includes('getOwnPropertyNames'))
      const m = load(text)
      for (const [name, make] of Object.entries(docs)) {
        for (const first of nested ? ['a', 1] : [0]) {
          const doc = () => nested ? { first, in: make() } : make()
          const want = v.validate(doc()); const got = m.validate(doc())
          const list = (r) => (r.errors || []).map((e) => [e.keyword, e.instancePath, e.schemaPath, e.params])
          assert.deepStrictEqual([got.valid, list(got)], [want.valid, list(want)], `${name}, ${required.length} required`)
          assert.strictEqual(m.isValid(doc()), want.valid, name)
        }
      }
    }
  }
}

// A schema's own messages, and keywords the Validator was given.
{
  const said = { type: 'object', properties: { a: { type: 'string', minLength: 2, errorMessage: { minLength: 'too short' } }, b: { type: 'integer', errorMessage: 'a whole number' } }, required: ['a'], errorMessage: { required: { a: 'a is needed' } } }
  const v = new Validator(said)
  const m = load(aot.toStandaloneModule(v, { format: 'cjs' }))
  for (const doc of [{}, { a: 'x' }, { a: 1, b: 'x' }, { a: 'xy', b: 1 }]) assert.deepStrictEqual(sorted(m.validate(doc).errors), sorted(v.validate(doc).errors))
  assert.strictEqual(m.validate({ a: 'x' }).errors[0].message, 'too short')
  let src = null
  const even = new Validator({ type: 'object', properties: { a: { even: true } } }, { keywords: { even: (value, data) => data % 2 === 0 } })
  assert.strictEqual(even.validate({ a: 1 }).valid, false)
  try { src = aot.toStandaloneModule(even, { format: 'cjs' }) } catch {}
  if (src !== null) assert.strictEqual(load(src).validate({ a: 1 }).valid, false)
}

// Objects JSON text cannot make: names from a prototype, hidden names, no
// prototype, arrays with names, a getter that changes Object.prototype.
{
  const schema = { type: 'object', properties: { a: { type: 'string' }, z: { type: 'integer' } }, required: ['a', 'z'], additionalProperties: false }
  class K { constructor () { this.a = 'x'; this.z = 1 } }
  const docs = [
    Object.create({ a: 'x', z: 1 }), new K(), Object.assign(Object.create(null), { a: 'x', z: 1 }), Object.assign(Object.create({ q: 1 }), { a: 'x', z: 1 }),
    Object.defineProperty({ a: 'x', z: 1 }, 'h', { value: 1, enumerable: false }), Object.defineProperty({ z: 1 }, 'a', { value: 2, enumerable: false }),
    Object.assign([], { a: 'x', z: 1 }), new Map(), new Date(0), new Proxy({ a: 'x', z: 1 }, {}), { a: 'x', z: undefined }, { a: undefined, z: 1 },
  ]
  assert.ok(same(schema, docs))
  assert.ok(same({ properties: schema.properties, required: ['a'] }, docs))
  const m = load(aot.toStandaloneModule(new Validator(schema), { format: 'cjs' }))
  try {
    // eslint-disable-next-line no-extend-native
    Object.defineProperty(Object.prototype, 'z', { value: 1, configurable: true, writable: true })
    assert.deepStrictEqual(m.validate({ a: 'x' }).errors.map((e) => e.params), [{ missingProperty: 'z' }])
    assert.strictEqual(m.validate({ a: 'x', z: 2 }).valid, true)
  } finally { delete Object.prototype.z }
  const doc = { get a () { Object.defineProperty(Object.prototype, 'z', { value: 1, configurable: true }); return 'x' } }
  try { assert.strictEqual(m.validate(doc).valid, false) } finally { delete Object.prototype.z }
}

// What it does not know, it does not write.
const T = { type: 'object', properties: { a: { type: 'string' } } }
assert.ok(moduleProgram(T, {}) !== null)
for (const extra of [{ unevaluatedProperties: false }, { unevaluatedItems: false },
  { dependentSchemas: {} }, { dependencies: {} }, { $dynamicRef: '#x' }, { nullable: true }, { not: 1 }, { anyOf: [] }, { id: 'x' }, { additionalItems: false }, { divisibleBy: 2 }, { $anchor: 'x' }, { $ref: 'other.json' }, { minLength: 1.5 }, { items: [T] },
  { required: 'a' }, { type: 'text' }, { minimum: '1' }, { uniqueItems: 1 }, { properties: { __proto__x: T, ['__proto__']: T } }, { additionalProperties: 1 }, { allOf: [] }]) {
  assert.strictEqual(moduleProgram({ ...T, properties: { a: { ...T, ...extra } } }, {}), null, JSON.stringify(extra))
}
assert.ok(moduleProgram({ ...T, someWord: 1 }, {}) !== null)
assert.strictEqual(moduleProgram({ type: 'object', properties: { a: { $ref: '#' } } }, {}), null)
assert.strictEqual(moduleProgram({ $ref: '#/$defs/n', $defs: { n: { type: 'object', properties: { a: { $ref: '#/$defs/n' } } } } }, {}), null)

// `.*` matches every name, so neither function asks the linear engine about it
// and the module does not carry one.
for (const patternTables of [undefined, 'never']) {
  const src = aot.toStandaloneModule(new Validator({ type: 'object', properties: { a: { type: 'object', patternProperties: { '.*': { type: 'string' } } } } }), { format: 'cjs', patternTables })
  assert.ok(written(src) && !src.includes('__ataSafeRe') && !src.includes('__ataPT'))
}

console.log(`ok: ${programs} modules as one program (${fromSuite} from the official suite), ${documents} documents, ${rejected} rejected, every verdict and error as the Validator's`)
