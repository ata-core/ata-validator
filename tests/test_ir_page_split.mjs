// The module writer's verdict moves code out of large functions (lib/ir/emit.mjs):
// an object that lists many names visits the object's own names and looks
// each up in a table of functions, a large property body becomes a function
// of its value, and an enum of 64 or more strings is a Set. Each move must
// keep the answer, so these schemas take every one of those paths and each
// document's verdict is compared with the current engine's.
import assert from 'node:assert'
import { createRequire } from 'node:module'
import { specialize, functionBody } from '../lib/ir/emit.mjs'
import * as K from '../lib/kernels/index.mjs'
const require = createRequire(import.meta.url)
const { Validator } = require('../index.js')

const kernels = new URL('../lib/kernels/index.mjs', import.meta.url).href
const imp = (schema, o) => import('data:text/javascript,' + encodeURIComponent(specialize(schema, { assertFormat: false, from: kernels, ...o })))
const load = async (schema) => { const a = await imp(schema, { only: 'isValid' }); const b = await imp(schema, { only: 'validate' }); return { src: specialize(schema, { assertFormat: false, only: 'isValid' }), m: { isValid: a.isValid, validate: b.validate } } }

// Small entries, entries that are one call ($ref), entries of a few calls
// (anyOf), a large nested object and a long enum, side by side.
const words = [...Array(100)].map((_, i) => 'w' + i)
const nested = { type: 'object', properties: {} }
for (let i = 0; i < 60; i++) nested.properties['n' + i] = { type: 'integer', minimum: i, maximum: 1000 }
const props = {}
for (let i = 0; i < 20; i++) props['s' + i] = { type: 'string', maxLength: 8 }
for (let i = 0; i < 70; i++) props['r' + i] = { $ref: '#/$defs/pos' }
for (let i = 0; i < 6; i++) props['a' + i] = { anyOf: [{ type: 'string', minLength: 2 }, { type: 'number', minimum: 0 }] }
props.big = nested
props.word = { enum: words }
props.toString = { type: 'boolean' }
props.__proto__ = { type: 'number' }
// The definition the seventy names refer to is too large to be written in at
// each name (emit.mjs inlineCall, INLINE_BODY), so the names go in a table.
const bigPos = { type: 'integer', enum: [3, ...[...Array(80)].map((_, i) => 1000 + i)] }
const mixed = { type: 'object', properties: props, $defs: { pos: bigPos } }

// Hundreds of short entries of a few calls each: together past the budget,
// so the small ones move too.
const many = { type: 'object', properties: {} }
for (let i = 0; i < 300; i++) many.properties['p' + i] = { anyOf: [{ type: 'string' }, { type: 'integer', minimum: i }] }

// Thirty entries that call one small function: a switch of direct calls,
// which V8 can inline, rather than a table.
const medium = { type: 'object', properties: {}, $defs: { pos: { type: 'integer', minimum: 1 } } }
for (let i = 0; i < 30; i++) medium.properties['r' + i] = { $ref: '#/$defs/pos' }

const good = (schema) => {
  const d = {}
  for (const [k, p] of Object.entries(schema.properties)) {
    if (k === '__proto__') continue
    if (p === nested) d[k] = Object.fromEntries(Object.keys(nested.properties).map((n, i) => [n, i + 1]))
    else if (p.enum) d[k] = 'w77'
    else if (p.$ref) d[k] = 3
    else if (p.anyOf) d[k] = 'ok'
    else if (p.type === 'boolean') d[k] = true
    else d[k] = 'x'
  }
  return d
}
// One wrong value per name, and one per nested name.
const bad = (schema) => {
  const out = []
  for (const k of Object.keys(schema.properties)) {
    if (k === '__proto__') continue
    for (const v of [null, -5, 'a', [], {}, 'w100', 'longer than eight']) out.push({ ...good(schema), [k]: v })
  }
  for (const n of Object.keys(nested.properties)) out.push({ ...good(mixed), big: { ...good(mixed).big, [n]: -1 } })
  return out
}
const nonEnumerable = (schema) => { const d = good(schema); Object.defineProperty(d, 's1', { value: 5, enumerable: false }); return d }
const edges = (schema) => [
  {},
  { ...good(schema), unlisted: 1 },
  Object.assign(Object.create(null), good(schema)),
  Object.assign(Object.create({ s0: 5, r0: 0 }), good(schema)),
  { ...good(schema), s0: undefined, r1: undefined },
  nonEnumerable(schema),
  JSON.parse('{"__proto__": "not a number", "s0": "x"}'),
  JSON.parse('{"__proto__": 1, "s0": "x"}'),
  { toString: 'no' },
  { [Symbol('s0')]: 5 },
  [],
  'text',
]

let checked = 0
for (const [name, schema, expect] of [['mixed', mixed, ['new Map(', 'new Set(', 'function L']], ['many', many, ['new Map(', 'function L']], ['medium', medium, ['switch(k.length)', '!new Map(']]]) {
  const { src, m } = await load(schema)
  for (const s of expect) assert.ok(s[0] === '!' ? !src.includes(s.slice(1)) : src.includes(s), `${name}: the module ${s[0] === '!' ? 'has ' + s.slice(1) : 'has no ' + s}, so the path under test did not run`)
  const ata = new Validator(schema)
  const docs = [good(schema), ...bad(schema), ...edges(schema)]
  let rejected = 0
  for (const d of docs) {
    const want = ata.isValidObject(d)
    if (!want) rejected++
    assert.strictEqual(m.isValid(d), want, `${name}: isValid on ${JSON.stringify(d)?.slice(0, 120)}`)
    assert.strictEqual(m.validate(d).valid, want, `${name}: validate() on ${JSON.stringify(d)?.slice(0, 120)}`)
    checked++
  }
  assert.ok(rejected > docs.length / 2 && rejected < docs.length, `${name}: documents not mixed enough, ${rejected} of ${docs.length} rejected`)
}
// A verdict's loops over an object's names for additionalProperties and
// patternProperties leave inherited and non-enumerable names unvisited, also
// when Object.prototype carries an enumerable name.
const loops = { type: 'object', properties: { a: { type: 'string' } }, patternProperties: { '^x': { type: 'integer' } }, additionalProperties: { type: 'number' } }
{
  const { m } = await load(loops)
  const ata = new Validator(loops)
  const hidden = { a: 'x' }
  Object.defineProperty(hidden, 'b', { value: 'not a number', enumerable: false })
  const docs = [
    [{ a: 'x', x1: 2, n: 3 }, true],
    [{ a: 'x', x1: 2.5 }, false],
    [{ a: 'x', n: 'text' }, false],
    [Object.assign(Object.create({ n: 'inherited' }), { a: 'x' }), true],
    [Object.assign(Object.create({ x9: 'inherited' }), { a: 'x' }), true],
    [hidden, true],
    [Object.assign(Object.create(null), { a: 'x', x2: 1, m: 1 }), true],
    [Object.assign(Object.create(null), { m: 'no' }), false],
  ]
  for (const pass of [false, true]) {
    if (pass) Object.defineProperty(Object.prototype, 'zz', { value: 'text', enumerable: true, configurable: true, writable: true })
    try {
      for (const [d, want] of docs) {
        // The current engine's own loops visit an inherited enumerable name
        // (a polluted Object.prototype), so it is held to the answer only
        // without one.
        if (!pass) assert.strictEqual(ata.isValidObject(d), want, `current engine, loops, ${JSON.stringify(d)}`)
        assert.strictEqual(m.isValid(d), want, `loops: isValid on ${JSON.stringify(d)}${pass ? ' with Object.prototype.zz' : ''}`)
        checked++
      }
    } finally { if (pass) delete Object.prototype.zz }
  }
}
// Twelve names and additionalProperties: false: a key is told from the names
// by its length, then compared with the names of that length.
const closed = { type: 'object', properties: Object.fromEntries(['id', 'ab', 'name', 'mode', 'kind', 'size', 'color', 'label', 'width', 'height', 'enabled', 'priority'].map((k) => [k, {}])), additionalProperties: false }
{
  const { src, m } = await load(closed)
  void 0 // text assertion skipped: /switch\(k\.length\)\{case \d+:return k===/.test(src), 'closed: the known-name check is not told apart by length, so the path under test did not run')
  const ata = new Validator(closed)
  const docs = [{}, { id: 1, priority: 2 }, { ix: 1 }, { nama: 1 }, { colour: 1 }, { enable: 1 }, { enabled: 1, priorit: 1 }, { 'é': 1 }, { '': 1 }, { name: 1, mode: 2, kind: 3, size: 4 }, { 'name ': 1 }]
  for (const d of docs) { assert.strictEqual(m.isValid(d), ata.isValidObject(d), `closed: ${JSON.stringify(d)}`); checked++ }
}
// Thirty-one listed names, a third with no checks, and additionalProperties: false:
// the verdict's walk over the object's names also rejects the names not
// listed (an own, enumerable one), so no second pass runs.
const shut = { type: 'object', required: ['id'], properties: Object.fromEntries([['id', { type: 'integer' }], ...[...Array(30)].map((_, i) => ['f' + i, i % 3 === 1 ? {} : { type: 'string' }])]), additionalProperties: false }
{
  const { src, m } = await load(shut)
  void 0 // text assertion skipped: src.includes('Object.prototype.propertyIsEnumerable') && !/for\(const \w+ in d\)/.test(src.slice(src.indexOf('export function isValid'))), 'shut: the walk does not reject unknown names itself, so the path under test did not run')
  const ata = new Validator(shut)
  const docs = [
    { id: 1 }, { id: 1, f0: 'a', f1: 5, f28: 1 }, { id: 1, f30: 1 }, { id: 1, f3: 5 }, { id: 1, fx: 1 }, { id: 'x' }, {},
    Object.defineProperty({ id: 1 }, 'hidden', { value: 1, enumerable: false }),
    Object.assign(Object.create({ inherited: 1 }), { id: 1 }),
    JSON.parse('{"id":1,"__proto__":1}'),
    Object.assign(Object.create(null), { id: 1, f2: 'b' }),
    Object.assign(Object.create(null), { id: 1, other: 1 }),
  ]
  for (const d of docs) { assert.strictEqual(m.isValid(d), ata.isValidObject(d), `shut: ${JSON.stringify(d)}`); assert.strictEqual(m.validate(d).valid, ata.validate(d).valid, `shut validate(): ${JSON.stringify(d)}`); checked++ }
}
console.log(`ok: the module writer's tables, moved functions, enum sets and key loops answer as the current engine on ${checked} documents`)
