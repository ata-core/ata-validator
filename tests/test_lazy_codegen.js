'use strict'

// Requiring the package does not load the code generator (index.js registers
// it to load on first need). A validator still compiles at its first call,
// loading it then, and without a validator it loads once the event loop is
// free, so a server's first request does not wait for it.

const assert = require('node:assert')
const path = require('node:path')
const { spawnSync } = require('node:child_process')

const root = path.join(__dirname, '..')
const generator = path.join(root, 'lib', 'js-compiler.js')

function probe (body) {
  const code = `const loaded = () => require.cache[${JSON.stringify(generator)}] !== undefined
const { Validator } = require(${JSON.stringify(root)})
${body}`
  const r = spawnSync(process.execPath, ['-e', code], { encoding: 'utf8' })
  assert.strictEqual(r.status, 0, r.stderr)
  return JSON.parse(r.stdout)
}

// Not loaded by the require, loaded and used by the first call.
{
  const r = probe(`const atImport = loaded()
const v = new Validator({ type: 'object', required: ['n'], properties: { n: { type: 'integer', minimum: 2 } } })
const afterNew = loaded()
const a = v.validate({ n: 3 }).valid, b = v.validate({ n: 1 }).errors[0].keyword
console.log(JSON.stringify({ atImport, afterNew, afterCall: loaded(), compiled: typeof v._jsFn === 'function', a, b }))`)
  assert.deepStrictEqual(r, { atImport: false, afterNew: false, afterCall: true, compiled: true, a: true, b: 'minimum' })
}

// A flat schema's first isValidObject() is answered by its tier-0 plan and
// loads no generator; the second loads it and the third compiles. The verdicts are the same before
// and after, and what has to run before or after the schema still does.
{
  const r = probe(`const S = { type: 'object', required: ['e'], properties: { e: { type: 'string', format: 'email' }, n: { type: 'integer', default: 3 } } }
const v = new Validator(S)
const good = v.isValidObject({ e: 'a@b.co' }), first = loaded()
const bad = v.isValidObject({ e: 'nope' }), second = loaded()
const third = v.isValidObject({ e: 'a@b.co' })
const held = new Validator(S).isValidObject
console.log(JSON.stringify({ good, first, bad, second, compiled: typeof v._jsFn === 'function', third, held: [held({ e: 'a@b.co' }), held({}), held({ e: 'a@b.co' })] }))`)
  assert.deepStrictEqual(r, { good: true, first: false, bad: false, second: true, compiled: true, third: true, held: [true, false, true] })
}
for (const [what, make, doc, want] of [
  ['a rejected first call', 'new Validator({ type: "object", properties: { a: { type: "string" } } })', '{ a: 1 }', false],
  ['a check beside the schema', '(() => { const v = new Validator({ type: "object", properties: { a: { type: "string" } } }); v._extendVerdict(() => () => false); return v })()', '{ a: "x" }', false],
  ['coercion', 'new Validator({ type: "object", properties: { a: { type: "integer" } } }, { coerceTypes: true })', '{ a: "1" }', true],
  ['a nested schema', 'new Validator({ type: "object", properties: { a: { type: "object", required: ["b"] } } })', '{ a: {} }', false],
  ['a format of the caller', 'new Validator({ type: "object", properties: { a: { type: "string", format: "x" } } }, { formats: { x: (s) => s === "y" } })', '{ a: "z" }', false],
]) {
  const r = probe(`const v = ${make}; console.log(JSON.stringify([v.isValidObject(${doc}), v.isValidObject(${doc}), v.isValidObject(${doc})]))`)
  assert.deepStrictEqual(r, [want, want, want], what)
}

// Loaded once the event loop is free, with no validator in sight.
{
  const r = probe(`const atImport = loaded()
setTimeout(() => console.log(JSON.stringify({ atImport, later: loaded() })), 10)`)
  assert.deepStrictEqual(r, { atImport: false, later: true })
}

// The lite entry never loads it.
{
  const code = `const { Validator } = require(${JSON.stringify(path.join(root, 'lite.js'))})
new Validator({ type: 'integer' }).validate(1)
setTimeout(() => console.log(require.cache[${JSON.stringify(generator)}] !== undefined), 10)`
  const r = spawnSync(process.execPath, ['-e', code], { encoding: 'utf8' })
  assert.strictEqual(r.status, 0, r.stderr)
  assert.strictEqual(r.stdout.trim(), 'false')
}

console.log('lazy codegen: ok')
