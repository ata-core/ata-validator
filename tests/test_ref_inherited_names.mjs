// A $ref to a name only Object.prototype has. `#/$defs/constructor` with no
// such definition named the function every object inherits, and the reference
// accepted every value, on every engine and on 1.66.2. It names nothing, and
// every call answers it as it answers `#/$defs/missing`.
//
// A definition the schema inherits by design (a class instance, a schema that
// stands on another) is found as before. The matrix `pointer` of
// tests/test_rules_matrix.js has the JSON schemas; here are the calls it does
// not make and the schemas JSON cannot write.
import assert from 'node:assert'
import { createRequire } from 'node:module'
import { compile as table } from '../lib/core/table/web.mjs'
import { Validator as Table } from '../lib/core/table/entry.mjs'
import { PIECE, OPTIONS } from './_table_pieces.mjs'
import { compile as small, Validator as Small } from './_v2_oracle.mjs'
const require = createRequire(import.meta.url)
const { Validator, describeSchema, toOutput } = require('../index.js')
const build = require('../build.js')
const Compat = require('../compat.js')
const jsc = require('../lib/js-compiler.js')
const { toTypeScript } = require('../lib/ts-gen.js')
const EDGE = require('../index.v2.edge.js').Validator
Small.use(require('../lib/features/coerceTypes.js').coerceTypes)
Table.use(PIECE.resources, PIECE.lax, OPTIONS.coerceTypes)
let checks = 0
const same = (a, b, what) => { checks++; assert.deepStrictEqual(a, b, what) }

// 1. Answered as a missing name is: the same text once the name is the same.
const NAMES = ['constructor', '__proto__', 'toString', 'hasOwnProperty', 'valueOf']
const parse = (t) => JSON.parse(t)
const SHAPES = {
  $defs: (n) => parse(`{"properties":{"p":{"$ref":"#/$defs/${n}"}},"$defs":{"a":{"type":"string"}}}`),
  root: (n) => parse(`{"$ref":"#/$defs/${n}","$defs":{"a":{"type":"string"}}}`),
  'under properties': (n) => parse(`{"properties":{"a":{"type":"string"},"p":{"$ref":"#/properties/${n}"}}}`),
  'on the way': (n) => parse(`{"properties":{"p":{"$ref":"#/$defs/${n}/prototype"}},"$defs":{"a":{"type":"string"}}}`),
  array: (n) => parse(`{"properties":{"p":{"$ref":"#/allOf/${n}"}},"allOf":[true]}`),
  chain: (n) => parse(`{"properties":{"p":{"$ref":"#/$defs/a"}},"$defs":{"a":{"$ref":"#/$defs/${n}"},"b":{"type":"string"}}}`),
  propertyNames: (n) => parse(`{"propertyNames":{"$ref":"#/$defs/${n}"},"$defs":{"a":{"type":"string"}}}`),
  unevaluated: (n) => parse(`{"$ref":"#/$defs/${n}","unevaluatedProperties":false,"$defs":{"a":{"type":"string"}}}`),
  registered: (n) => [parse(`{"properties":{"p":{"$ref":"http://x.test/d#/$defs/${n}"}}}`), { schemas: [{ $id: 'http://x.test/d', $defs: { a: { type: 'string' } } }] }],
}
const answered = new Set()
const attempt = (f, call) => { try { const r = f(); answered.add(call); return r } catch (e) { return 'threw: ' + e.message } }
const errors = (r) => [r.valid, r.errors && JSON.parse(JSON.stringify(r.errors))]
const CALLS = {
  'Validator, first call': (s, o, d) => errors(new Validator(s, o).validate(d)),
  'Validator, warm': (s, o, d) => { const v = new Validator(s, o); for (let i = 0; i < 1100; i++) v.isValidObject(i % 2 ? {} : []); return [v.isValidObject(d), v.isValidJSON(JSON.stringify(d)), errors(v.validate(d))] },
  'coerced, filled and trimmed': (s, o, d) => { const c = structuredClone(d); return [errors(new Validator(s, { ...o, coerceTypes: true, useDefaults: true, removeAdditional: true }).validate(c)), c] },
  toOutput: (s, o, d) => toOutput(new Validator(s, o), d, { format: 'basic' }),
  'small engine': (s, o, d) => { const v = small(s, { ...o }); return [v.isValid(d), errors(v.validate(d))] },
  // The walk that follows a reference into a registered document to coerce.
  'small engine, coerced': (s, o, d) => { const c = structuredClone(d); return [errors(new Small(s, { ...o, coerceTypes: true }).validate(c)), c] },
  'table core, coerced': (s, o, d) => { const c = structuredClone(d); return [errors(new Table(s, { ...o, coerceTypes: true }).validate(c)), c] },
  'verdict core': (s, o, d) => { const v = new EDGE(s, o); return [v.isValidObject(d), errors(v.validate(d))] },
  'compat class': (s, o, d) => { const a = new Compat({ strict: false, allErrors: true }); for (const x of (o && o.schemas) || []) a.addSchema(x); const f = a.compile(s); return [f(d), f.errors] },
  bundleCompact: (s, o) => build.bundleCompact([s], { format: 'cjs' }),
  bundleStandalone: (s, o) => build.bundleStandalone([s], { format: 'cjs' }),
  toTypeScript: (s) => toTypeScript(s, { name: 'X' }),
  describeSchema: (s) => describeSchema(s),
}
// Whether each entry point of the generator wrote a program.
const generated = (shape) => {
  const [s, o] = Array.isArray(shape) ? shape : [shape]
  const map = o ? new Map(o.schemas.map((x) => [x.$id, x])) : null
  return [jsc.compileToJSCodegen(s, map), jsc.compileToJSCombined(s, { valid: true, errors: [] }, map), jsc.compileToJSCodegenWithErrors(s, map)].map((f) => f !== null)
}
const DOCS = [{ p: 1 }, { p: 'x', q: {} }, {}, 7]
for (const [shape, make] of Object.entries(SHAPES)) {
  for (const name of NAMES) {
    for (const [call, f] of Object.entries(CALLS)) {
      for (const d of DOCS) {
        const [a, b] = [name, 'missing'].map((n) => { const s = make(n); const [schema, o] = Array.isArray(s) ? s : [s]; return JSON.stringify(attempt(() => f(schema, o, structuredClone(d)), call)) })
        // The build writes a hash of the schema's text into what it makes.
        const plain = (t) => (t === undefined ? t : t.replaceAll(name, 'missing').replace(/[0-9a-f]{16,}/g, 'hash').replace(/ata:[0-9a-z]+/g, 'hash'))
        same(plain(a), plain(b), `${call}, ${shape}, ${name}, ${JSON.stringify(d)}`)
      }
    }
    // No generator writes a program for it: one with nothing in it accepts.
    same(generated(make(name)), [false, false, false], `generators, ${shape}, ${name}`)
  }
}
// The same shapes with a name that is there: the generators do write these,
// and coercion does reach through the reference. (No generator follows a
// pointer to a member of an array, or past a definition, and the one for
// errors leaves `unevaluatedProperties` beside a reference to the walk.)
for (const [shape, name] of [['$defs', 'a'], ['root', 'a'], ['under properties', 'a'], ['chain', 'b'], ['propertyNames', 'a'], ['unevaluated', 'a'], ['registered', 'a']]) same(generated(SHAPES[shape](name)).slice(0, 3), [true, true, shape !== 'unevaluated'], `generators, ${shape}, a name that is there`)
for (const call of ['coerced, filled and trimmed', 'small engine, coerced', 'table core, coerced']) {
  const [s, o] = SHAPES.registered('a')
  same(CALLS[call](s, o, { p: 1 }), [[true, []], { p: '1' }], `${call}: a name that is there`)
}
// The bundles refuse a schema no program is written for, by its index; given a
// name that is there, they write it.
const BUNDLES = ['bundleCompact', 'bundleStandalone']
assert.deepStrictEqual([...answered].sort(), Object.keys(CALLS).filter((c) => !BUNDLES.includes(c)).sort(), 'every other call answered, and did not only throw')
for (const call of BUNDLES) {
  assert.throws(() => CALLS[call](SHAPES.$defs('constructor')), /no validator could be generated for the schema at index 0/)
  assert.strictEqual(typeof CALLS[call](SHAPES.$defs('a')), 'string')
}
assert.strictEqual(new Validator(SHAPES.$defs('constructor')).validate({ p: 1 }).valid, false)
assert.strictEqual(new Validator(SHAPES.$defs('constructor')).validate({}).valid, true)

// 2. Schemas whose definitions are not own members, with a target that takes
// a string. `held`: the reference finds it.
const str = { type: 'string' }
const at = (name, $defs) => ({ properties: { p: { $ref: '#/$defs/' + name } }, $defs })
class Defs { get held () { return str } }
class Own { constructor () { this.held = str } }
const bare = Object.create(null); bare.held = str; bare.constructor = str
const CASES = [
  ['an own __proto__', () => parse('{"properties":{"p":{"$ref":"#/$defs/__proto__"}},"$defs":{"__proto__":{"type":"string"}}}'), true],
  ['an own constructor', () => at('constructor', { constructor: str }), true],
  ['an own toString', () => at('toString', { toString: str }), true],
  ['inherited from another object', () => at('held', Object.create({ held: str })), true],
  ['a getter of a class', () => at('held', new Defs()), true],
  ['a field of a class', () => at('held', new Own()), true],
  ['no prototype', () => at('held', bare), true],
  ['no prototype, an own constructor', () => at('constructor', bare), true],
  ['a hidden own member', () => at('held', Object.defineProperty({}, 'held', { value: str })), true],
  ['a whole schema that stands on another', () => Object.create(at('held', { held: str })), true],
  ['__proto__ where the definitions stand on another object', () => at('__proto__', Object.create({ held: str })), false],
  ["a class's constructor", () => at('constructor', new Own()), false],
  // Given up: an inherited definition under one of Object.prototype's own
  // names is not told from what every object inherits, and is refused.
  ['an inherited toString', () => at('toString', Object.create({ toString: str })), false],
]
const ENGINES = {
  'first call': (s) => (d) => [new Validator(s).isValidObject(d), new Validator(s).validate(d).valid],
  warm: (s) => { const v = new Validator(s); for (let i = 0; i < 1100; i++) v.isValidObject(i % 2 ? {} : []); return (d) => [v.isValidObject(d), v.validate(d).valid] },
  interpreter: (s) => { const v = new Validator(s, { engine: 'interpreter' }); return (d) => [v.isValidObject(d), v.validate(d).valid] },
  'small engine': (s) => { const v = small(s, {}); return (d) => [v.isValid(d), v.validate(d).valid] },
  'verdict core': (s) => { const v = new EDGE(s); return (d) => [v.isValidObject(d), v.validate(d).valid] },
  'table core': (s) => { const v = tableOf(s); return (d) => [v.isValid(d), v.validate(d).valid] },
}
const tableOf = (s) => table(s, { pieces: PIECES })
const PIECES = ['resources', 'dynamic', 'draft7', 'more', 'lax', 'branches', 'order'].map((n) => PIECE[n])
for (const [label, make, held] of CASES) {
  for (const [engine, f] of Object.entries(ENGINES)) {
    const g = f(make())
    same([g({ p: 'x' }), g({ p: 1 }), g({})], [[held, held], [false, false], [true, true]], `${engine}: ${label}`)
  }
}
console.log(`ok: ${checks} answers, a name only Object.prototype has is a missing name`)
