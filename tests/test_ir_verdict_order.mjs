// A verdict written for speed runs the checks that are one comparison before
// those that call a regular expression or a format, within a run of scalar
// properties. The answers stay the Validator's; what a refused document pays
// for changes, and so does which getters of a refused document run.
import assert from 'node:assert'
import { createRequire } from 'node:module'
import * as kernels from '../lib/kernels/index.mjs'
import { specialize } from '../lib/ir/emit.mjs'
const { Validator } = createRequire(import.meta.url)('../index.js')

const text = (s, o) => specialize(s, { only: 'isValid', richErrors: false, ...o })
const load = (src) => new Function('K', src.replace(/^import \{([^}]*)\} from .*$/m, 'const {$1}=K').replace(/^export\{(\w+) as isValid\}/m, 'return $1').replace(/^export function isValid/m, 'return function isValid'))(kernels)
const form = {
  type: 'object',
  properties: {
    name: { type: 'string', minLength: 2, maxLength: 4 },
    email: { type: 'string', format: 'email' },
    sku: { type: 'string', pattern: '^[A-Z]{3}$' },
    age: { type: 'integer', minimum: 13, maximum: 120 },
    note: { type: 'string', maxLength: 3 },
    address: { type: 'object', properties: { city: { type: 'string', minLength: 1 }, zip: { type: 'string', pattern: '^\\d{5}$' } }, required: ['city', 'zip'] },
    terms: { type: 'boolean', const: true }
  },
  required: ['name', 'email', 'sku', 'age', 'address', 'terms']
}
const good = () => ({ name: 'Ada', email: 'a@b.co', sku: 'ABC', age: 30, note: 'x', address: { city: 'Paris', zip: '75001' }, terms: true })
const pair = String.fromCodePoint(0x1f600)
const values = [undefined, null, 0, 12, 13, 120, 121, 1.5, NaN, true, false, '', 'a', 'ab', 'abcd', 'abcde', pair, pair + 'a', pair.repeat(4), pair.repeat(5), pair[0], pair[0] + 'a', 'a@b.co', 'a.b@c.co', 'a@', 'ABC', '75001', [], {}]
let answers = 0
for (const [schema, make] of [[form, good], [form.properties.address, () => good().address]]) {
  const v = new Validator(schema); const f = load(text(schema))
  const same = (d, what) => { answers++; assert.strictEqual(f(d), v.isValidObject(d), what) }
  same(make(), 'valid')
  const names = Object.keys(schema.properties)
  for (const a of names) {
    const gone = make(); delete gone[a]; same(gone, `without ${a}`)
    for (const x of values) {
      const one = { ...make(), [a]: x }; same(one, `${a}: ${String(JSON.stringify(x))}`)
      for (const b of names) for (const y of [undefined, 7, 'a', false]) same({ ...one, [b]: y }, `${a} and ${b}`)
    }
  }
}

// What runs: a regular expression called for a document a later comparison
// refuses is the cost this order removes.
{
  const f = load(text(form)); const test = RegExp.prototype.test; const charCode = String.prototype.charCodeAt
  const calls = (d) => { let n = 0; RegExp.prototype.test = function (s) { n++; return test.call(this, s) }; String.prototype.charCodeAt = function (i) { n++; return charCode.call(this, i) }; try { return [f(d), n] } finally { RegExp.prototype.test = test; String.prototype.charCodeAt = charCode } }
  for (const [what, d] of [['age below', { ...good(), age: 12 }], ['age a string', { ...good(), age: '30' }], ['short name', { ...good(), name: 'A' }], ['sku a number', { ...good(), sku: 1 }], ['empty email', { ...good(), email: '' }]]) assert.deepStrictEqual(calls(d), [false, 0], what)
  // A nested object ends the run: the checks before it do not wait for it.
  assert.ok(calls({ ...good(), sku: 'abc', address: 1 })[1] > 0)
}

// Values are read once each, in the schema's order, up to the end of the run.
{
  const f = load(text(form)); const seen = []
  const watch = (d) => { seen.length = 0; const o = {}; for (const k of Object.keys(d)) Object.defineProperty(o, k, { enumerable: true, get () { seen.push(k); return d[k] } }); return o }
  assert.strictEqual(f(watch(good())), true)
  const once = seen.slice(1) // the first name is read once more before the prototype is asked
  assert.deepStrictEqual(once, ['name', 'email', 'sku', 'age', 'note', 'address', 'terms'])
  assert.strictEqual(f(watch({ ...good(), email: 'no' })), false)
  assert.ok(!seen.includes('address'))
}

// A const without a type is one comparison too, and an array constant is not.
{
  const S = { type: 'string', pattern: '^a+$' }
  const at = (last) => { const t = text({ type: 'object', properties: { s: S, k: last }, required: ['s', 'k'] }); const body = t.slice(t.lastIndexOf('function ')); return [body.indexOf('["k"]'), body.search(/\.test\(|charCodeAt|re\d|K\d\(/)] }
  const [k, slow] = at({ const: true }); assert.ok(k > 0 && slow > k)
  const f = load(text({ type: 'object', properties: { s: S, k: { const: [1] } }, required: ['s', 'k'] }))
  assert.deepStrictEqual([f({ s: 'a', k: [1] }), f({ s: 'a', k: [2] }), f({ s: 'b', k: [1] })], [true, false, false])
}

// An email up to 64 units is decided by one expression, a longer one and a
// quoted or bracketed one by the format's own check: the same answers.
{
  const s = { type: 'string', format: 'email' }; const f = load(text(s)); const v = new Validator(s); const full = load(specialize(s, { only: 'isValid', richErrors: false, prefer: 'size' }))
  const parts = ['a', 'B', '7', '_', '.', '-', '+', '@', '"', '\\', '[', ']', '127.0.0.1', 'IPv6:::1', ' ', '!', '`', '(', '\u212a', '\u017f', 'xn--a', 'example.com', 'user', '@a.b', 'x'.repeat(30), 'y'.repeat(63)]
  let seed = 5; const rnd = (n) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n
  let yes = 0
  for (let i = 0; i < 300000; i++) {
    let e = ''; for (let n = rnd(9); n > 0; n--) e += parts[rnd(parts.length)]
    if (i % 3 === 0) e = 'user' + e + '@' + parts[rnd(parts.length)] + '.co'
    const a = f(e); yes += a; answers++
    assert.strictEqual(a, full(e), JSON.stringify(e)); assert.strictEqual(a, v.isValidObject(e), JSON.stringify(e))
  }
  assert.ok(yes > 5000, String(yes))
}

// The small form keeps the schema's order: it has no bytes for this.
assert.ok(!text(form, { prefer: 'size' }).includes('.length<2)return false'))
console.log(`ok: ${answers} answers, cheap checks first`)
