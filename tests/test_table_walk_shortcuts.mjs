// The object walk of the keyword-table core (lib/core/table/kw.mjs, props)
// answers a property, a pattern property or an additional property whose
// schema is a type alone from the value's type, without calling the
// subschema, and `required` asks only whose a name is where `properties`
// declares every required name, since the walk fails a declared name held
// undefined. Both are shortcuts of a verdict and of a passing value; a failure
// under validate() still goes through the subschema, for its error.
//
// Held here: for schemas that take each shortcut and schemas one keyword away
// from taking it, isValid and validate of the table core, and the browser
// entry, answer as the Node Validator on documents whose names are absent,
// held undefined, inherited, hidden (not enumerable), or of another type, and
// a rejection through validate() names an error.
import assert from 'node:assert'
import { createRequire } from 'node:module'
import { compile } from '../lib/core/table/web.mjs'
import { pattern } from '../lib/core/table/pieces/pattern.mjs'
import { uniqueItems } from '../lib/core/table/pieces/uniqueItems.mjs'
import { Validator as Browser } from '../index.v2.browser.mjs'
const require = createRequire(import.meta.url)
const { Validator: Node } = require('../index.js')

const T = ['string', 'number', 'integer', 'boolean', 'null', 'object', 'array']
const leaf = [...T.map((t) => ({ type: t })), { type: ['string', 'null'] }, { type: 'string', minLength: 2 }, { minimum: 1 }, {}, true, { $ref: '#/$defs/s' }]
const schemas = []
for (const a of leaf) {
  for (const req of [undefined, ['a'], ['a', 'b'], ['a', 'z'], []]) {
    for (const ap of [undefined, false, { type: 'number' }, { type: 'number', minimum: 0 }]) {
      const s = { $defs: { s: { type: 'string' } }, type: 'object', properties: { a, b: { type: 'integer' } } }
      if (req) s.required = req
      if (ap !== undefined) s.additionalProperties = ap
      schemas.push(s)
    }
  }
}
// The shortcut with no `type` on the node, with patterns, and for a node that names itself.
schemas.push(
  { properties: { a: { type: 'string' } }, required: ['a'] },
  { required: ['a'] },
  { patternProperties: { '^s_': { type: 'string' }, '^n_': { type: 'number', minimum: 0 } }, additionalProperties: false },
  { patternProperties: { '^s_': { type: 'string' } }, properties: { s_a: { type: ['string', 'number'] } }, required: ['s_a'] },
  { $defs: { n: { type: 'object', properties: { v: { type: 'number' }, kid: { $ref: '#/$defs/n' } }, required: ['v'], additionalProperties: false } }, $ref: '#/$defs/n' },
  { properties: { a: { type: 'string' }, __proto__: null }, required: ['a', 'toString'] },
  { properties: { toString: { type: 'string' }, constructor: { type: 'number' } }, required: ['toString'] }
)

const values = ['x', 'xy', '', 0, 1, 1.5, -1, true, null, undefined, {}, [], { v: 1 }, NaN, Infinity]
const docs = []
for (const a of values) for (const b of [1, 'no', undefined]) { docs.push({ a, b }); docs.push({ a }); docs.push({ a, b, c: 1 }); docs.push({ a, c: 'x' }) }
docs.push({}, { b: 1 }, { z: 1 }, { a: 'x', z: undefined }, [], null, 'x', 5)
// A name that is inherited, and one that is own and not listed.
const inherits = (proto, own) => Object.assign(Object.create(proto), own)
docs.push(inherits({ a: 'xy' }, {}), inherits({ a: 'xy' }, { b: 1 }), inherits({ a: 5 }, { a: 'xy' }), inherits({ b: 'no' }, { a: 'xy' }), inherits({ c: 'x' }, { a: 'xy', b: 1 }))
const hidden = (own, name, value) => Object.defineProperty({ ...own }, name, { value, enumerable: false })
docs.push(hidden({}, 'a', 'xy'), hidden({ b: 1 }, 'a', 'xy'), hidden({ b: 1 }, 'a', 5), hidden({ a: 'xy' }, 'c', 1), hidden({ a: 'xy' }, 'b', 'no'), hidden({ a: 'xy' }, 'b', undefined), hidden({}, 'a', undefined))
docs.push({ s_a: 'x', n_a: 1 }, { s_a: 1 }, { n_a: -1 }, { n_a: 'x' }, { s_a: 'x', other: 1 }, { s_a: undefined }, hidden({}, 's_a', 5), hidden({ s_a: 'x' }, 'n_a', 'x'))
docs.push({ v: 1 }, { v: 1, kid: { v: 2, kid: { v: 3 } } }, { v: 1, kid: { v: 'x' } }, { v: 1, kid: { kid: { v: 1 } } }, { v: 1, kid: { v: 2, extra: 1 } }, { kid: { v: 1 } })
docs.push({ toString: 'x' }, { toString: 'x', constructor: 1 }, { a: 'x' }, { toString: 5 }, { constructor: 'x', toString: 'x' }, inherits({ toString: 'x' }, {}))

const show = (d) => { try { return JSON.stringify(d, (k, v) => v === undefined ? '<undefined>' : v) + (d && typeof d === 'object' ? ' own ' + Object.getOwnPropertyNames(d).join(',') + ' proto ' + JSON.stringify(Object.getPrototypeOf(d)) : '') } catch { return String(d) } }
let answers = 0; let rejected = 0
for (const schema of schemas) {
  const node = new Node(JSON.parse(JSON.stringify(schema)))
  const core = compile(JSON.parse(JSON.stringify(schema)), { pieces: [pattern] })
  const whole = new Browser(JSON.parse(JSON.stringify(schema)))
  for (const d of docs) {
    const want = node.isValidObject(d)
    const where = `${JSON.stringify(schema)} on ${show(d)}`
    assert.strictEqual(node.validate(d).valid, want, `the Node Validator answers twice: ${where}`)
    assert.strictEqual(core.isValid(d), want, `isValid of the table core: ${where}`)
    const r = core.validate(d)
    assert.strictEqual(r.valid, want, `validate of the table core: ${where}`)
    assert.strictEqual(whole.isValidObject(d), want, `isValidObject of the browser entry: ${where}`)
    const w = whole.validate(d)
    assert.strictEqual(w.valid, want, `validate of the browser entry: ${where}`)
    if (!want) {
      rejected++
      assert.ok(r.errors.length > 0, `a rejection of the table core with no error: ${where}`)
      assert.ok(w.errors.length > 0, `a rejection of the browser entry with no error: ${where}`)
    }
    answers += 5
  }
}
assert.ok(rejected > 1000, `rejections seen: ${rejected}`)

// uniqueItems: a verdict of the browser entry asks whether the items are
// distinct and stops at the first duplicate, and validate() looks for the pair
// its error names. The two are different searches and must agree.
{
  const many = (n, f) => Array.from({ length: n }, (_, i) => f(i))
  const lists = [[], [1], [1, 1], [1, 2], [1, 1.0], [0, -0], [NaN, NaN], [1, '1'], [null, null], [null, 0, false, ''], [true, 1], [false, 0], ['a', 'b', 'a'],
    [{ a: 1, b: 2 }, { b: 2, a: 1 }], [{ a: 1 }, { a: 2 }], [[1, 2], [1, 2]], [[1, 2], [2, 1]], [{ a: [1, { b: null }] }, { a: [1, { b: null }] }], [[], {}], [{}, {}], [[0], [false]],
    many(13, (i) => i), many(13, (i) => i % 12), many(50, (i) => 'item' + i), [...many(50, (i) => 'item' + i), 'item0'], [...many(50, (i) => 'item' + i), 'item49'],
    many(60, (i) => i % 2 ? i : 'k' + i), [...many(60, (i) => i % 2 ? i : 'k' + i), 59], [...many(60, (i) => i % 2 ? i : 'k' + i), '59'], [...many(20, (i) => i), NaN, NaN], [...many(20, (i) => i + 1), 0, -0],
    many(40, (i) => ({ id: i })), [...many(40, (i) => ({ id: i })), { id: 7 }], many(40, (i) => [i, { k: i }]), [...many(40, (i) => [i, { k: i }]), [39, { k: 39 }]], [...many(30, (i) => 'x' + i), { a: 1 }, { a: 1 }],
    many(300, (i) => i * 0.5), [...many(300, (i) => i * 0.5), 149.5], many(20, () => undefined), [...many(14, (i) => i), undefined], 'aa', { 0: 1, 1: 1, length: 2 }, 5, null]
  let n = 0; let dup = 0
  for (const schema of [{ uniqueItems: true }, { type: 'array', uniqueItems: true }, { uniqueItems: false }, { properties: { l: { uniqueItems: true } } }]) {
    const node = new Node(JSON.parse(JSON.stringify(schema))); const whole = new Browser(JSON.parse(JSON.stringify(schema))); const core = compile(JSON.parse(JSON.stringify(schema)), { pieces: [uniqueItems] })
    for (const l of lists) for (const d of schema.properties ? [{ l }] : [l]) {
      const want = node.isValidObject(d); const where = `${JSON.stringify(schema)} on ${show(d)}`
      assert.strictEqual(whole.isValidObject(d), want, `isValidObject of the browser entry: ${where}`)
      assert.strictEqual(core.isValid(d), want, `isValid of the table core: ${where}`)
      const w = whole.validate(d); assert.strictEqual(w.valid, want, `validate of the browser entry: ${where}`)
      if (!want) { dup++; assert.ok(w.errors.length > 0, `a rejection of the browser entry with no error: ${where}`) }
      n += 3
    }
  }
  assert.ok(dup > 30, `lists refused: ${dup}`)
  console.log(`ok: uniqueItems, ${n} answers of the browser entry and the table core as the Node Validator gives them, ${dup} lists refused`)
}
console.log(`ok: ${answers} answers of the table core and the browser entry on ${schemas.length} schemas and ${docs.length} documents as the Node Validator gives them, ${rejected} rejections each with an error`)
