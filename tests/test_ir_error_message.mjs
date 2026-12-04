// errorMessage written into the module at build time, against the Validator: every error, every field, in order.
import assert from 'node:assert'
import { createRequire } from 'node:module'
import { specialize } from '../lib/ir/index.mjs'
const require = createRequire(import.meta.url)
const { Validator } = require('..')
const kernels = new URL('../lib/kernels/index.mjs', import.meta.url).href
const load = (src) => import('data:text/javascript,' + encodeURIComponent(src.replace(/(['"])ata-validator\/kernels\1/g, `'${kernels}'`)))
// valibot.dev's login form, its four messages as errorMessage.
const LOGIN = { type: 'object', properties: { email: { type: 'string', allOf: [{ minLength: 1, errorMessage: 'Please enter your email.' }, { format: 'email', errorMessage: 'The email address is badly formatted.' }] }, password: { type: 'string', allOf: [{ minLength: 1, errorMessage: 'Please enter your password.' }, { minLength: 8, errorMessage: 'Your password must have 8 characters or more.' }] } }, required: ['email', 'password'] }
const VALUES = [undefined, null, 0, '', 'a', true, [], {}, { email: '', password: '' }, { email: 'ada', password: 'short' }, { email: 'ada@example.com', password: 'correct horse' }, { email: 1, password: null }, { email: 'a@b.co', password: '\u{1F600}'.repeat(4) }, { email: 'a@localhost', password: '12345678' }, { name: 1, age: -1, tags: [1, 'x', 2], more: 1 }, { name: 'a', age: 3 }, { name: '', kind: 'c', age: 1.5 }, { name: 'abcdef', kind: 3, age: 200, extra: 1 }, { any: 5 }, { any: 'y' }, { any: { k: 1 } }, { pick: 'baz' }, { kind: 'c' }, { kind: 'c', name: 'x' }, { age: 20 }, { kind: 'c', age: 20 }, Object.create({ name: 'a' })]
const SCHEMAS = {
  login: LOGIN,
  'object form': { type: 'object', properties: { name: { type: 'string', minLength: 2, maxLength: 5, errorMessage: { minLength: 'Too short.', _: 'Bad name.' } }, age: { type: 'integer', minimum: 0, maximum: 150, errorMessage: { type: 'Age is a whole number.', maximum: 'Too old.' } }, kind: { enum: ['a', 'b'], errorMessage: 'Pick a or b.' } }, required: ['name', 'age'], additionalProperties: false, errorMessage: { required: { name: 'Name is needed.' }, additionalProperties: 'No extras.', type: 'An object, please.' } },
  'required as one string': { type: 'object', required: ['name', 'age'], properties: { name: { type: 'string' } }, errorMessage: { required: 'Fill every field.' } },
  'fallback only': { type: 'object', required: ['name'], properties: { name: { type: 'string', pattern: '^[a-z]+$' } }, errorMessage: { _: 'Something is wrong.' } },
  branches: { type: 'object', properties: { any: { anyOf: [{ type: 'string', minLength: 2 }, { type: 'object', required: ['k'] }], errorMessage: 'A long string or an object with k.' }, pick: { oneOf: [{ const: 'foo' }, { const: 'bar' }], errorMessage: { oneOf: 'foo or bar.' } } } },
  'branches without a message of their own': { type: 'object', properties: { any: { anyOf: [{ type: 'string', minLength: 2, errorMessage: 'inner' }, { type: 'object', required: ['k'] }] } }, errorMessage: { type: 'obj' } },
  'not and const': { type: 'object', properties: { name: { not: { const: 'a' }, errorMessage: 'Not a.' }, kind: { const: 'c', errorMessage: { const: 'Only c.' } } } },
  'under a reference': { type: 'object', properties: { name: { $ref: '#/$defs/name' }, other: { $ref: '#/$defs/name', errorMessage: 'Other.' } }, $defs: { name: { type: 'string', minLength: 2, errorMessage: 'Bad name.' } } },
  'draft-07 definitions': { $schema: 'http://json-schema.org/draft-07/schema#', type: 'object', properties: { name: { $ref: '#/definitions/n' } }, required: ['name'], definitions: { n: { type: 'string', maxLength: 3, errorMessage: { maxLength: 'Three at most.' } } }, errorMessage: { required: 'Name is needed.' } },
  'if then else': { type: 'object', if: { properties: { kind: { const: 'c' } } }, then: { required: ['name'], errorMessage: 'A c needs a name.' }, else: { properties: { age: { maximum: 10 } }, errorMessage: { properties: 'Age too big.' } } },
  'array items': { type: 'object', properties: { tags: { type: 'array', items: { type: 'string', errorMessage: 'A tag is text.' }, maxItems: 2, errorMessage: { maxItems: 'Two tags at most.' } } } },
}
let docs = 0, withCustom = 0, refused = []
for (const [name, schema] of Object.entries(SCHEMAS)) for (const richErrors of [false, true]) for (const only of [null, 'validate']) {
  let mod
  try { mod = await load(specialize(schema, { richErrors, smallFormats: true, useDefaults: false, ...(only ? { only } : {}) })) } catch (e) { if (!/^ir: /.test(e.message)) throw e; refused.push(`${name} (richErrors ${richErrors}): ${e.message}`); continue }
  const want = new Validator(schema, { richErrors, useDefaults: false })
  for (const d of VALUES) {
    const w = want.validate(structuredClone(d)); const r = mod.validate(structuredClone(d))
    assert.strictEqual(r.valid, w.valid, `${name}: valid on ${JSON.stringify(d)}`)
    assert.deepStrictEqual(JSON.parse(JSON.stringify(r.errors)), JSON.parse(JSON.stringify(w.errors)), `${name} richErrors ${richErrors} only ${only}: errors on ${JSON.stringify(d)}`)
    docs++; if (JSON.stringify(w.errors).match(/Please|Too|Bad name|Age is|Pick|needed|No extras|An object|Fill|Something|A long|foo or bar|inner|obj|Not a|Only c|A tag|Two tags|A c needs|Age too/)) withCustom++
  }
}
// fields: the plain errors with only the listed fields, as the Validator's errors cut to them.
let cut = 0
for (const [name, schema] of Object.entries(SCHEMAS)) for (const fields of [['message'], ['instancePath', 'message'], ['keyword', 'params']]) for (const only of [null, 'validate']) {
  let mod
  try { mod = await load(specialize(schema, { richErrors: false, smallFormats: true, useDefaults: false, fields, ...(only ? { only } : {}) })) } catch (e) { if (!/^ir: /.test(e.message)) throw e; continue }
  const want = new Validator(schema, { richErrors: false, useDefaults: false })
  for (const d of VALUES) {
    const w = want.validate(structuredClone(d)); const r = mod.validate(structuredClone(d))
    assert.strictEqual(r.valid, w.valid)
    assert.deepStrictEqual(JSON.parse(JSON.stringify(r.errors)), JSON.parse(JSON.stringify(w.errors.map((e) => Object.fromEntries(fields.map((f) => [f, e[f]]))))), `${name} fields ${fields}: errors on ${JSON.stringify(d)}`)
    cut++
  }
}
assert.throws(() => specialize(LOGIN, { fields: ['message'] }), /^Error: ir: fields/)
assert.throws(() => specialize(LOGIN, { richErrors: false, fields: ['nope'] }), /^Error: ir: fields/)
assert.throws(() => specialize(LOGIN, { only: 'parse' }), /^Error: ir: only/)
console.log(`ok: ${cut} documents with fields cut, as the Validator's errors cut to them`)
console.log(`ok: ${docs} documents, ${withCustom} with a custom message, as the Validator; refused: ${refused.length ? '\n  ' + [...new Set(refused)].join('\n  ') : 'none'}`)
