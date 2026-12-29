// The browser entry decides first and collects a rejection's errors when they
// are read, for a caller that has stopped reading them (lib/core/post.js). Whatever the caller read before, the answer
// and the errors are those of the walk that collects as it goes.
import assert from 'node:assert'
import { Validator } from '../index.v2.browser.mjs'
import { buildSync } from 'esbuild'
import { fileURLToPath } from 'node:url'

const schema = () => ({
  type: 'object',
  additionalProperties: false,
  required: ['name'],
  properties: { name: { type: 'string', minLength: 2 }, age: { type: 'integer', minimum: 0 }, n: { type: 'number', default: 3 } },
})
const good = () => ({ name: 'Ada', age: 3 })
const bad = () => ({ name: 'A', age: -1 })
const options = [{}, { richErrors: false }, { verbose: true }, { richErrors: false, verbose: true }, { abortEarly: true }, { coerceTypes: true, removeAdditional: true, useDefaults: true }]
let passed = 0
const test = (name, f) => { f(); passed++; console.log('  PASS  ' + name) }

console.log('\nErrors on read, browser entry\n')

test('the errors do not depend on what was read before', () => {
  for (const o of options) {
    const want = JSON.stringify(new Validator(schema(), o).validate(bad()).errors)
    const v = new Validator(schema(), o)
    for (const read of [1, 0, 0, 1, 1, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 0]) {
      const r = v.validate(bad())
      assert.strictEqual(r.valid, false)
      if (read) assert.strictEqual(JSON.stringify(r.errors), want, JSON.stringify(o))
      assert.strictEqual(v.validate(good()).valid, true)
    }
  }
})

test('two rejections held at once keep their own errors', () => {
  for (const o of options.slice(0, 4)) {
    const v = new Validator(schema(), o)
    for (let i = 0; i < 9; i++) v.validate(bad())
    const a = v.validate({ name: 'A' }), b = v.validate({ name: 'Ada', age: -1 })
    assert.strictEqual(b.errors[0].instancePath, '/age')
    assert.strictEqual(a.errors[0].instancePath, '/name')
    assert.strictEqual(a.errors, a.errors)
    assert.strictEqual(JSON.stringify(b), JSON.stringify({ valid: false, errors: b.errors }))
  }
})

test('a caller that reads only the verdict has no error built', () => {
  let built = 0
  const v = new Validator({ type: 'object', properties: { a: { type: 'string' }, b: { format: 'mine' } } }, { formats: { mine: () => { built++; return true } } })
  const reject = (n) => { let r; built = 0; for (let i = 0; i < n; i++) assert.strictEqual((r = v.validate({ a: 1, b: 'x' })).valid, false); return r }
  reject(8)
  assert.strictEqual(built, 8, 'the first ones are collected as they are decided')
  const r = reject(5)
  assert.strictEqual(built, 0, 'the walk stopped at the first failure')
  assert.strictEqual(r.errors.length, 1)
  assert.strictEqual(built, 1)
  reject(1).errors
  assert.strictEqual(built, 1, 'one that is read is not walked twice')
})

test('a document changed after its rejection stays rejected', () => {
  for (const o of options.slice(0, 4)) {
    const v = new Validator(schema(), o), d = bad()
    for (let i = 0; i < 9; i++) v.validate(bad())
    const r = v.validate(d)
    d.name = 'Ada'; d.age = 1
    assert.strictEqual(r.valid, false)
    assert.strictEqual(r.errors.length, 1)
    assert.strictEqual(r.errors[0].message, 'schema validation failed')
  }
})

test('the options that change a document run once, before the verdict', () => {
  const v = new Validator(schema(), { coerceTypes: true, removeAdditional: true, useDefaults: true })
  for (let i = 0; i < 9; i++) v.validate(bad())
  const d = { name: 'A', age: '4', x: 1 }
  const r = v.validate(d)
  assert.deepStrictEqual(d, { name: 'A', age: 4, n: 3 })
  d.age = '5'
  assert.deepStrictEqual(r.errors.map((e) => e.instancePath), ['/name', '/age'])
  assert.strictEqual(d.age, '5')
})

test('abortEarly keeps its one error in whatever order a page registers the pieces', () => {
  // Read from a bundle, evaluated anew for each order: registration is global.
  const code = buildSync({ stdin: { contents: "export { Validator } from 'ata-validator/v2'\nexport { abortEarly } from 'ata-validator/features/abortEarly'\nexport { coerceTypes } from 'ata-validator/features/coerceTypes'\nexport { verbose } from 'ata-validator/features/verbose'", resolveDir: fileURLToPath(new URL('..', import.meta.url)) }, bundle: true, write: false, format: 'cjs', platform: 'browser' }).outputFiles[0].text
  for (const names of ['abortEarly coerceTypes verbose', 'coerceTypes abortEarly verbose', 'coerceTypes verbose abortEarly', 'verbose coerceTypes abortEarly', 'verbose abortEarly coerceTypes', 'abortEarly verbose coerceTypes']) {
    const m = { exports: {} }
    new Function('module', 'exports', code)(m, m.exports)
    m.exports.Validator.use(...names.split(' ').map((n) => m.exports[n]))
    const v = new m.exports.Validator(schema(), { abortEarly: true, coerceTypes: true, verbose: true })
    for (let i = 0; i < 12; i++) assert.deepStrictEqual((i > 9 || i < 2 ? v.validate(bad()) : (v.validate(bad()), v.validate(bad()))).errors.map((e) => e.keyword), ['__abort_early__'], names)
  }
})

console.log(`\n${passed} passed\n`)
