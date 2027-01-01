'use strict'

// lib/buffer-gate.js decides per schema whether the buffer APIs may answer
// from the native walker. Typical request schemas must stay on it; the shapes
// the walker gets wrong must go through validate(). When routed, every buffer
// entry point must behave like the native one, including NDJSON line rules.

const assert = require('assert')
const { bufferNeedsSlowPath, installSlowBufferApis } = require('../lib/buffer-gate')
const { Validator } = require('..')

let passed = 0
function check(name, fn) { fn(); console.log(`  PASS  ${name}`); passed++ }

console.log('buffer gate\n')

check('a typical request schema stays on the native walker', () => {
  const s = {
    type: 'object',
    required: ['id', 'email'],
    properties: {
      id: { type: 'integer', minimum: 1 },
      email: { type: 'string', format: 'email', maxLength: 120 },
      tags: { type: 'array', items: { type: 'string', pattern: '^[a-z-]+$' }, maxItems: 10 },
      role: { enum: ['admin', 'user'] },
      address: { $ref: '#/$defs/addr' },
    },
    additionalProperties: false,
    $defs: { addr: { type: 'object', properties: { zip: { type: 'string' } } } },
  }
  assert.strictEqual(bufferNeedsSlowPath(s, new Map()), false)
})

check('shapes the walker gets wrong are routed', () => {
  const routed = [
    true,
    { enum: [] },
    { type: 'array', contains: { type: 'integer' } },
    { properties: { a: {} }, unevaluatedProperties: false },
    { patternProperties: { '^x-': { type: 'string' } } },
    { propertyNames: { maxLength: 3 } },
    { dependentRequired: { a: ['b'] } },
    { properties: { p: { dependentSchemas: { a: { required: ['b'] } } } } },
    { $ref: 'http://example.com/other.json' },
    { $defs: { inner: { $id: 'http://example.com/inner', type: 'integer' } } },
    { format: 'date-time' },
    { pattern: '^\\p{L}+$' },
    { prefixItems: [{ type: 'integer' }] },
    { items: [{ type: 'integer' }] },
    { allOf: [{ items: false }] },
    // A count bound that is not a whole number from zero: the walker skips it.
    { minLength: 1.5 }, { maxLength: -1 }, { properties: { a: { minItems: 0.5 } } }, { maxItems: -1 },
    { minProperties: 2.5 }, { maxProperties: -1 }, { items: { maxLength: '2' } },
  ]
  for (const s of routed) assert.strictEqual(bufferNeedsSlowPath(s, new Map()), true, JSON.stringify(s))
  for (const s of [{ minLength: 1 }, { maxLength: 2.0 }, { minItems: 0 }, { maxProperties: 3 }]) assert.strictEqual(bufferNeedsSlowPath(s, new Map()), false, JSON.stringify(s))
})

check('a count bound the walker skips gives the validate() verdict on every buffer API', () => {
  const cases = [
    [{ type: 'string', minLength: 1.5 }, '"a"'], [{ type: 'string', maxLength: -1 }, '""'],
    [{ type: 'array', minItems: 1.5 }, '[1]'], [{ type: 'array', maxItems: -1 }, '[]'],
    [{ type: 'object', minProperties: 0.5 }, '{}'], [{ type: 'object', maxProperties: -1 }, '{}'],
  ]
  for (const [s, text] of cases) {
    const v = new Validator(s, {})
    const want = v.validate(JSON.parse(text)).valid
    assert.strictEqual(want, false, JSON.stringify(s))
    assert.strictEqual(v.isValid(Buffer.from(text)), want, `isValid ${JSON.stringify(s)}`)
    assert.strictEqual(v.countValid(Buffer.from(text + '\n' + text)), 0, `countValid ${JSON.stringify(s)}`)
    assert.strictEqual(v.isValidJSON(text + ' '.repeat(9000)), want, `isValidJSON past the native threshold ${JSON.stringify(s)}`)
  }
})

check('an external schema with a routed shape routes the validator', () => {
  const map = new Map([['http://example.com/x', { contains: { type: 'string' } }]])
  assert.strictEqual(bufferNeedsSlowPath({ type: 'object' }, map), true)
})

check('a validator with defaults, coerceTypes or removeAdditional answers the buffer APIs as validate()', () => {
  // The native walker reads the bytes as they came; these passes change the
  // document before it is judged.
  const cases = [
    [{ type: 'object', required: ['a'], properties: { a: { default: 1 } } }, '{}', {}],
    [{ type: 'object', properties: { a: { type: 'boolean', default: 'false' } } }, '{}', {}],
    [{ type: 'object', properties: { n: { type: 'integer' } } }, '{"n":"1"}', { coerceTypes: true }],
    [{ type: 'object', properties: { a: {} }, additionalProperties: false }, '{"a":1,"b":2}', { removeAdditional: true }],
  ]
  for (const [s, text, opts] of cases) {
    const v = new Validator(s, opts)
    const want = v.validate(JSON.parse(text)).valid
    assert.strictEqual(v.isValid(Buffer.from(text)), want, `isValid ${JSON.stringify(s)}`)
    assert.strictEqual(v.countValid(Buffer.from(text + '\n' + text)), want ? 2 : 0, `countValid ${JSON.stringify(s)}`)
    assert.strictEqual(v.batchIsValid([Buffer.from(text)]), want ? 1 : 0, `batchIsValid ${JSON.stringify(s)}`)
    assert.deepStrictEqual(v.isValidParallel(Buffer.from(text + '\n' + text)), [want, want], `isValidParallel ${JSON.stringify(s)}`)
  }
})

check('routed APIs give the validate() verdict', () => {
  const v = new Validator({ type: 'array', contains: { type: 'integer' }, minContains: 2 })
  // Works with or without the native addon: the slow APIs only need validate().
  installSlowBufferApis(v)
  assert.strictEqual(v.isValid(Buffer.from('[1, 2, "x"]')), true)
  assert.strictEqual(v.isValid('[1, "x"]'), false)
  assert.strictEqual(v.isValid(Buffer.from('not json')), false)
  assert.strictEqual(v.isValidJSON('[3, 4]'), true)
  assert.throws(() => v.isValid({}), TypeError)
  const ndjson = Buffer.from('[1,2]\n\n[1]\n[5,6,7]')
  assert.deepStrictEqual(v.isValidNDJSON(ndjson), [true, false, true])
  assert.strictEqual(v.countValid(ndjson), 2)
  assert.deepStrictEqual(v.isValidParallel(ndjson), [true, false, true])
  assert.strictEqual(v.batchIsValid([Buffer.from('[1,2]'), Buffer.from('[]')]), 1)
  assert.throws(() => v.batchIsValid(['[1,2]']), TypeError)
  const padded = Buffer.alloc(64)
  padded.write('[7,8]')
  assert.strictEqual(v.isValidPrepadded(padded, 5), true)
})

// Every entry that can reach the native engine, held to validate().
function agrees(schema, value) {
  const want = new Validator(schema).validate(value).valid
  const v = new Validator(schema)
  const text = JSON.stringify(value)
  for (const pad of [0, 40, 8200]) {
    const t = text + ' '.repeat(pad), b = Buffer.from(t)
    const got = [v.isValid(b), v.batchIsValid([b]) === 1, v.isValidNDJSON(b)[0], v.countValid(b) === 1, v.isValidParallel(b)[0], v.isValidJSON(t), v.validateJSON(t).valid]
    assert.deepStrictEqual(got, got.map(() => want), `${JSON.stringify(schema)} ${text} padded ${pad}`)
  }
  return want
}

check('a pattern the two engines read differently goes through validate()', () => {
  const refused = [
    ['^\\pL+$', 'abc'], ['^[\\pL]$', 'a'], ['^\\PN$', 'a'], ['^[[:alpha:]]+$', 'xyz'], ['^[a[:digit:]]$', '1'],
    ['^a\\z', 'a'], ['\\Aa', 'a'], ['^\\x{41}$', 'A'], ['^\\a$', '\u0007'], ['^[\\a]$', '\u0007'], ['^\\C$', 'a'],
    ['^\\Qab\\E$', 'ab'], ['^[]a]$', 'a'], ['^[^x]\\_?$', '\ud83d\ude00'], ['^[^\\:]$', '\ud83d\ude00'], ['^\\W\\-$', '\ud83d\ude00-'],
  ]
  for (const [pattern, value] of refused) {
    const schema = { type: 'string', pattern }
    assert.strictEqual(bufferNeedsSlowPath(schema), true, pattern)
    assert.strictEqual(agrees(schema, value), false, pattern)
    assert.strictEqual(agrees({ type: 'object', properties: { a: { type: 'array', items: schema } } }, { a: [value] }), false, pattern)
  }
  // An escaped punctuation character both engines read alike stays native.
  for (const [pattern, value, want] of [['^\\d{3}\\-\\d{4}$', '555-1234', true], ['^\\d{3}\\-\\d{4}$', '5551234', false], ['^[a-z]+\\_[a-z]+\\:$', 'ab_cd:', true], ['^\\@\\w+$', '@x', true], ['^\\@\\w+$', '\ud83d\ude00', false]]) {
    const schema = { type: 'string', pattern }
    assert.strictEqual(bufferNeedsSlowPath(schema), false, pattern)
    assert.strictEqual(agrees(schema, value), want, pattern)
  }
  for (const pattern of ['^[a-z-]+$', '^\\d+$', '^[\\w-]+$', '^(?:a|b)c{2,3}$', '^[^a-z]$', '^\\u0041$']) assert.strictEqual(bufferNeedsSlowPath({ type: 'string', pattern }), false, pattern)
})

check('a pattern with an empty class or a POSIX class name goes through validate()', () => {
  // The `u` flag takes `[]`, `[^]` and `[:digit:]`, so the check above let
  // them through, and RE2 reads them as other classes: `^[[:digit:][]$`
  // accepted "8" and `[^]z[^a-z0-91]` accepted "{" on the byte calls.
  const rows = [
    ['^[[:digit:][]$', '8'], ['^[[:digit:][]$', '['],
    ['[^]z[^a-z0-91]', '{'], ['[^]z[^a-z0-91]', '1z!'],
    ['[^a[:alpha:][]', '\t'], ['^a[]$', 'a'], ['^[[:digit:]]$', ':]'], ['^[^]$', 'a'],
  ]
  let accepted = 0, refused = 0
  for (const [pattern, value] of rows) {
    assert.strictEqual(bufferNeedsSlowPath({ type: 'string', pattern }), true, pattern)
    agrees({ type: 'string', pattern }, value) ? accepted++ : refused++
    agrees({ type: 'object', properties: { a: { type: 'string', pattern } } }, { a: value })
    agrees({ type: 'array', items: { type: 'string', pattern } }, [value])
  }
  assert.ok(accepted >= 2 && refused >= 2, `${accepted} accepted, ${refused} refused`)
})

check('a name in both $defs and definitions goes through validate()', () => {
  const a = { $ref: '#/$defs/d0', $defs: { d0: { type: 'object' } }, definitions: { d0: {} } }
  assert.strictEqual(bufferNeedsSlowPath(a), true)
  assert.strictEqual(agrees(a, 1), false)
  const b = { type: 'object', properties: { a: { $ref: '#/$defs/id' } }, $defs: { id: { type: 'integer' } }, definitions: { id: { type: 'string' } } }
  assert.strictEqual(bufferNeedsSlowPath(b), true)
  assert.strictEqual(agrees(b, { a: 'x' }), false)
  assert.strictEqual(agrees(b, { a: 1 }), true)
  const c = { type: 'object', properties: { a: { $ref: '#/$defs/id' }, b: { $ref: '#/definitions/name' } }, $defs: { id: { type: 'integer' } }, definitions: { name: { type: 'string' } } }
  assert.strictEqual(bufferNeedsSlowPath(c), false)
  assert.strictEqual(agrees(c, { a: 1, b: 'x' }), true)
  assert.strictEqual(agrees(c, { a: 'x', b: 'x' }), false)
})

check('uniqueItems that is not a boolean and a required name that is not a string go through validate()', () => {
  // The byte calls then answer as validate() does. What validate() answers
  // for such a `uniqueItems` still depends on the engine it runs here (the
  // generated code reads any value that is not falsy, the interpreted one
  // only `true`), so only the route is held.
  for (const schema of [{ type: 'array', uniqueItems: 1 }, { type: 'array', uniqueItems: 'true' }, { type: 'object', required: [1] }]) assert.strictEqual(bufferNeedsSlowPath(schema), true)
  assert.strictEqual(bufferNeedsSlowPath({ type: 'array', uniqueItems: true }), false)
  assert.strictEqual(bufferNeedsSlowPath({ type: 'object', required: ['a'] }), false)
})

console.log(`\n${passed} passed`)
