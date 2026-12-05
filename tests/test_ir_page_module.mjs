// The module a page's build writes: specialize(schema, { richErrors: false,
// smallFormats: true }), no verdict procedure. Three things keep it small,
// and each has to leave every answer as the Validator's:
//   - a schema of one procedure that reads only its value and its list takes
//     those two parameters alone;
//   - minLength of one or less, and maxLength of less than one, are settled
//     by the string's length, and the module does not import the code point
//     count;
//   - an anyOf or a oneOf brings the sort of the errors only where one of its
//     branches needs it.
import assert from 'node:assert'
import { createRequire } from 'node:module'
import { specialize } from '../lib/ir/index.mjs'
const require = createRequire(import.meta.url)
const { Validator } = require('..')
const kernels = new URL('../lib/kernels/index.mjs', import.meta.url).href
const load = (src) => import('data:text/javascript,' + encodeURIComponent(src.replace(/(['"])ata-validator\/kernels\1/g, `'${kernels}'`)))
const OPTS = { richErrors: false, smallFormats: true, useDefaults: false }

let docs = 0; let refused = 0
async function same (schema, list, name) {
  const src = specialize(schema, OPTS)
  const mod = await load(src)
  const want = new Validator(schema, { richErrors: false, useDefaults: false })
  for (const d of list) {
    const w = want.validate(structuredClone(d)); const r = mod.validate(structuredClone(d))
    assert.strictEqual(r.valid, w.valid, `${name}: valid on ${JSON.stringify(d)}`)
    assert.strictEqual(mod.isValid(structuredClone(d)), w.valid, `${name}: isValid on ${JSON.stringify(d)}`)
    assert.deepStrictEqual(JSON.parse(JSON.stringify(r.errors)), JSON.parse(JSON.stringify(w.errors)), `${name}: errors on ${JSON.stringify(d)}`)
    docs++; if (!w.valid) refused++
  }
  return src
}

const VALUES = [undefined, null, 0, -1, 1.5, 9, '', 'a', 'ab', '\u{1F600}', '\u{1F600}\u{1F600}', '\ud800', 'á', true, [], [1], ['x', 2], {}, { name: 'a' }, { name: '' }, { name: 1, age: -1, tags: [1, 'x', 2], more: 1 }, { name: 'a', age: 3, tags: ['x'] }, { name: '\u{1F600}', tags: Array(9).fill('t') }, Object.create({ name: 'a' })]

// One procedure, two parameters.
const PLAIN = { type: 'object', properties: { name: { type: 'string', minLength: 1 }, age: { type: 'integer', minimum: 0 }, tags: { type: 'array', items: { type: 'string' }, maxItems: 8 } }, required: ['name'], additionalProperties: false }
{
  const src = await same(PLAIN, VALUES, 'plain')
  assert.match(src, /^function \w+\(d,e\)\{/m, 'one procedure takes (d,e)')
  assert.ok(!src.includes('(d,e,s,P,V,SP,A)'), 'no procedure takes the full list')
  assert.ok(!/\bcpLen\b/.test(src), 'minLength 1 does not import the code point count')
  assert.ok(!/^import /m.test(src) || !/\bordered\b/.test(src.split('\n')[0]), 'no sort')
}
// A name that is one of the parameters' own, as a property and in a message.
await same({ type: 'object', properties: { s: { const: 'P' }, A: { type: 'string', pattern: '^SP$' }, V: { enum: ['s', 'V'] } }, required: ['s', 'A'] }, [...VALUES, { s: 'P', A: 'SP', V: 'V' }, { s: 'p', A: 'sp', V: 'A' }, { A: 1 }], 'parameter names as data')
// Two procedures keep the full list: the root calls the other with paths.
{
  const src = await same({ type: 'object', properties: { a: { $ref: '#/$defs/n' }, b: { $ref: '#/$defs/n' } }, $defs: { n: { type: 'object', properties: { next: { $ref: '#/$defs/n' }, v: { type: 'integer' } }, required: ['v'] } } }, [...VALUES, { a: { v: 1, next: { v: 'x' } }, b: { next: {} } }, { a: 1, b: { v: 1.5 } }], 'two procedures')
  assert.ok(src.includes('(d,e,s,P,V,SP,A)'), 'a called procedure takes the full list')
}

// Length bounds by the length alone, each against the code point count.
for (const [kw, n, counts] of [['minLength', 0, false], ['minLength', 1, false], ['minLength', 0.5, false], ['minLength', 2, true], ['minLength', 1.5, true], ['maxLength', 0, false], ['maxLength', 0.5, false], ['maxLength', 1, true], ['maxLength', 2, true]]) {
  const src = await same({ type: 'string', [kw]: n }, VALUES, `${kw} ${n}`)
  assert.strictEqual(/\bcpLen\b/.test(src), counts, `${kw} ${n}: the code point count is ${counts ? '' : 'not '}imported`)
}

// Branches: one error where the keyword stands, so no sort unless a branch needs it.
const TITLED = { type: 'object', properties: { a: { type: 'string', minLength: 3 }, pick: { type: 'string', oneOf: [{ const: 'foo', title: 'Foo' }, { const: 'bar', title: 'Bar' }] }, any: { anyOf: [{ type: 'string', minLength: 2, pattern: '^x' }, { type: 'object', required: ['k', 'l'], properties: { k: { type: 'integer', minimum: 2 } } }] }, z: { type: 'integer', maximum: 3 } }, required: ['z'] }
{
  const src = await same(TITLED, [...VALUES, { pick: 'baz', a: 'x', z: 9, any: 'y' }, { z: 1, any: { k: 1 }, pick: 1 }, { any: 1, z: 'x', pick: 'foo', a: 1 }, { any: { k: 'x' }, pick: 'zzz' }, { z: 1, pick: 'foo', any: 'xx' }], 'titled branches')
  assert.ok(!/\bordered\b/.test(src), 'a oneOf of constants brings no sort')
}
{
  const src = await same({ type: 'object', properties: { list: { anyOf: [{ type: 'array', items: { type: 'string', minLength: 2, pattern: '^x' } }, { type: 'null' }] }, n: { type: 'integer' } } }, [...VALUES, { list: ['a', 1, 'xx', 'b'], n: 'x' }, { list: 3, n: 1 }, { list: null }], 'a branch that loops')
  assert.ok(/\bordered\b/.test(src), 'a branch whose loop fails in two places brings the sort')
}

// A module of one export (only). The login form: the verdict alone is the
// export and declares its temporaries once; validate alone gathers its errors in
// one pass; neither carries the prototype probe's line where nothing reads it.
{
  const LOGIN = { type: 'object', properties: { email: { type: 'string', minLength: 1, format: 'email' }, password: { type: 'string', minLength: 8 } }, required: ['email', 'password'] }
  const v = specialize(LOGIN, { ...OPTS, only: 'isValid' })
  assert.ok(/^export\{\w+ as isValid\}$/m.test(v) && !/\bvalidate\b/.test(v) && !/NONE/.test(v), 'only isValid: one export, the verdict procedure itself')
  assert.strictEqual((v.match(/^function \w+\(d\)\{(?:let|var) [\w,]+\n/gm) || []).length, 1, 'only isValid: the temporaries are declared once, at the top')
  assert.ok(!/\{const /.test(v), 'only isValid: no block per value')
  const c = specialize(LOGIN, { ...OPTS, only: 'validate' })
  assert.ok(/^export function validate\(d\)\{const e=\w+\(d\);/m.test(c) && !/\bisValid\b/.test(c), 'only validate: one export, one pass')
  assert.ok(c.includes('(e??=[]).push(') && !/\bisObj\b/.test(c), 'only validate: the list is made at the first error, the object test written in')
  const n = specialize({ type: 'string', maxLength: 3 }, { ...OPTS, only: 'isValid' })
  assert.ok(!/\bPN\b/.test(n), 'only: no prototype probe where nothing reads it')
  // The prototype is read with Object.getPrototypeOf, which no own property
  // named __proto__ answers for, so no module carries the probe line.
  assert.ok(!/\bPN\b/.test(specialize({ type: 'string', maxLength: 3 }, OPTS)), 'without only: no probe line either')
  for (const [m, docsOf] of [[v, 'isValid'], [c, 'validate']]) {
    const mod = await load(m); const want = new Validator(LOGIN, { richErrors: false, useDefaults: false })
    for (const d of [...VALUES, { email: 'a@b.co', password: '12345678' }, { email: 'ada', password: 1 }, { email: '', password: '\u{1F600}'.repeat(5) }]) {
      const w = want.validate(structuredClone(d))
      if (docsOf === 'isValid') assert.strictEqual(mod.isValid(structuredClone(d)), w.valid)
      else assert.deepStrictEqual(JSON.parse(JSON.stringify(mod.validate(structuredClone(d)))), JSON.parse(JSON.stringify(w.valid ? { valid: true, data: d, errors: [] } : w)))
      docs++
    }
  }
}

// A closed object whose names are all required: a key count would accept an
// unlisted key beside a listed name that is own but not enumerable. The walk
// (one comparison a key in the schema's order, the full test otherwise) does not.
{
  const closed = { type: 'object', properties: { a: { type: 'number' }, b: { type: 'number' }, c: { type: 'number' } }, required: ['a', 'b', 'c'], additionalProperties: false }
  const m = await load(specialize(closed, { ...OPTS, only: 'isValid' }))
  const want = new Validator(closed, { richErrors: false, useDefaults: false })
  const hidden = () => { const d = { a: 1, c: 3, x: 2 }; Object.defineProperty(d, 'b', { value: 2, enumerable: false }); return d }
  const docs2 = [hidden(), { a: 1, b: 2, c: 3 }, { c: 3, b: 2, a: 1 }, { a: 1, b: 2, c: 3, x: 1 }, { x: 1, a: 1, b: 2, c: 3 }, { a: 1, b: 2 }, Object.assign(Object.create({ x: 1 }), { a: 1, b: 2, c: 3 }), Object.assign(Object.create(null), { a: 1, b: 2, c: 3, z: 0 })]
  for (const d of docs2) { assert.strictEqual(m.isValid(d), want.isValidObject(d), `closed walk: ${JSON.stringify(d)}`); docs++ }
  assert.strictEqual(m.isValid(hidden()), false, 'an unlisted key beside a hidden listed one is refused')
}

assert.ok(refused > docs / 3, `only ${refused} of ${docs} documents were refused`)
console.log(`ok: the page module answers as the Validator, ${docs} documents, ${refused} refused`)
