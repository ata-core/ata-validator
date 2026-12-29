// A procedure of a module gathers errors into the list it is handed, or, where
// it is handed null (isValid(), a branch of anyOf or oneOf), answers false at
// the first failure. In a module with a verdict of its own (`verdict: true`)
// the root and whatever only the root reaches are always handed a list, and
// their text does not ask. Every other procedure has to. The verdict there
// takes the list and the paths only where it reads one of them.
import assert from 'node:assert'
import { createRequire } from 'node:module'
import { specialize } from '../lib/ir/index.mjs'
const { Validator } = createRequire(import.meta.url)('..')
const kernels = new URL('../lib/kernels/index.mjs', import.meta.url).href
const load = (src) => import('data:text/javascript,' + encodeURIComponent(src.replace(/(['"])ata-validator\/kernels\1/g, `'${kernels}'`)))
const ASKS = 'if(e===null)return false;'
const str = { type: 'string', minLength: 2 }; const obj = (properties, more) => ({ type: 'object', properties, ...more })
const T = { a: 'x' }; const OK = { a: 'xx' }
// [the schema, whether some procedure still asks, documents]
const CASES = {
  'a flat form': [obj({ a: str, b: { type: 'integer', minimum: 1 } }, { required: ['a'], additionalProperties: false }), false, [{ a: 'x', b: 0, c: 1 }, { b: 1.5 }]],
  'a definition the root alone refers to': [obj({ a: { $ref: '#/$defs/n' }, b: { $ref: '#/$defs/n' } }, { $defs: { n: obj({ a: str, next: { $ref: '#/$defs/n' } }, { required: ['a'] }) } }), false, [{ a: T, b: { a: 'xx', next: T } }, { a: OK, b: {} }]],
  anyOf: [obj({ v: { anyOf: [obj({ a: str }, { required: ['a'] }), { type: 'integer', minimum: 3 }] } }), true, [{ v: T }, { v: 1 }, { v: null }, { v: 3 }, { v: OK }]],
  oneOf: [obj({ v: { oneOf: [obj({ a: str }), { type: 'object', required: ['b'] }] } }), true, [{ v: T }, { v: 1 }, { v: { a: 'x', b: 1 } }, { v: { a: 'xx', b: 1 } }]],
  not: [obj({ v: { not: { $ref: '#/$defs/n' } }, w: str }, { $defs: { n: obj({ a: str }, { required: ['a'] }) } }), false, [{ v: T }, { v: OK }, { v: OK, w: 'x' }, { v: 1, w: 1 }]],
  if: [obj({ v: { if: { $ref: '#/$defs/n' }, then: { required: ['b'] }, else: { required: ['c'] } } }, { $defs: { n: obj({ a: str }, { required: ['a'] }) } }), false, [{ v: T }, { v: OK }, { v: { a: 'xx', b: 1 } }, { v: { c: 1 } }]],
  'a definition the root and a branch refer to': [obj({ a: { $ref: '#/$defs/n' }, v: { anyOf: [{ $ref: '#/$defs/n' }, { type: 'null' }] } }, { $defs: { n: obj({ a: str }, { required: ['a'] }) } }), true, [{ a: T, v: T }, { a: OK, v: {} }, { a: {}, v: null }]],
  'a branch that hands its list on': [obj({ v: { anyOf: [obj({ a: { $ref: '#/$defs/m' } }), { type: 'null' }] } }, { $defs: { m: obj({ a: str, m: { $ref: '#/$defs/m' } }) } }), true, [{ v: { a: T } }, { v: { a: { m: { m: T } } } }, { v: null }]],
  'the root inside a branch': [obj({ a: str, v: { anyOf: [{ $ref: '#' }, { type: 'null' }] } }), true, [{ a: 'x' }, { v: { a: 'x' } }, { v: { v: { a: 'x' } } }, { a: 'x', v: null }]],
  contains: [{ type: 'array', contains: { $ref: '#/$defs/n' }, items: { $ref: '#/$defs/n' }, $defs: { n: str } }, null, [['x'], ['xx', 'x'], [], [1, 'xx']]],
  'evaluated names': [{ allOf: [{ $ref: '#/$defs/n' }], if: { required: ['q'] }, then: { properties: { q: str } }, unevaluatedProperties: false, $defs: { n: obj({ a: str }) } }, null, [T, OK, { a: 'x', q: 'x' }, { a: 'xx', q: 'xx', z: 1 }]],
  'the text itself as data': [obj({ a: { const: ASKS + 'e.push(' }, [ASKS]: str }), false, [{ a: 1, [ASKS]: 'x' }]],
}
const same = (mod, schema, docs, richErrors, name) => {
  const want = new Validator(schema, { richErrors, useDefaults: false })
  for (const d of [...docs, undefined, null, 1, 'x', [], {}]) {
    const w = want.validate(structuredClone(d)); const r = mod.validate(structuredClone(d)); const at = `${name}: ${JSON.stringify(d)}`
    assert.strictEqual(mod.isValid(structuredClone(d)), w.valid, at)
    assert.strictEqual(r.valid, w.valid, at)
    assert.deepStrictEqual(r.errors.map((e) => [e.keyword, e.instancePath, e.schemaPath, e.params, e.message]), w.errors.map((e) => [e.keyword, e.instancePath, e.schemaPath, e.params, e.message]), at)
  }
}
const asks = (src) => src.replace(/"(?:[^"\\]|\\.)*"/g, '""').includes(ASKS)
for (const [name, [schema, still, docs]] of Object.entries(CASES)) for (const richErrors of [true, false]) {
  const src = specialize(schema, { verdict: true, richErrors, useDefaults: false })
  assert.ok(!/[\u0000-\u0008]/.test(src), name)
  if (still !== null) assert.strictEqual(asks(src), still, `${name}, richErrors ${richErrors}: a procedure ${still ? 'has to ask' : 'asks'} for the list`)
  same(await load(src), schema, docs, richErrors, name)
  // One procedure answers both isValid() and validate(): it asks.
  const one = specialize(schema, { richErrors, useDefaults: false })
  assert.ok(asks(one), name)
  same(await load(one), schema, docs, richErrors, `${name}, no verdict of its own`)
  // A verdict that reads nothing but its value is a function of the value
  // alone, and plain errors at paths known here are gathered from (d,e).
  if (still === false && schema.properties.b?.type) { assert.match(src, /^export function isValid\(d\)\{return (\w+)\(d\)\}$/m, name); assert.match(src, /^export function validate\(d\)\{if\(\w+\(d\)\)/m, name); assert.strictEqual(/const e=\[\];\w+\(d,e\);/.test(src), !richErrors, name) }
  // Without the question a branch that fails calls push on null: in either
  // module for oneOf, in the one without a verdict for the others (beside a
  // verdict, `not` and `if` ask a procedure that gathers nothing, and the
  // branches of anyOf get lists).
  const throws = async (text, call) => { const m = await load(text.replaceAll('{' + ASKS + 'e.push(', '{e.push(')); assert.throws(() => { for (const d of docs) m[call](d) }, /null/, `${name}, ${call}`) }
  if (['anyOf', 'oneOf', 'not', 'if'].includes(name)) { await throws(one, 'isValid'); if (name === 'oneOf') await throws(src, 'validate') }
}
console.log(`ok: ${Object.keys(CASES).length} schemas, a list is asked for only where null can come`)
