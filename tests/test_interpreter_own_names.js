'use strict'

// `engine: 'interpreter'` takes only a document's own names, whatever the
// schema's shape and however many calls the validator had. A Proxy that
// answers for a name it does not own was accepted where the shared walk for
// flat schemas (lib/tier0.js) answered, and refused by the same engine one
// level down. The default engine is not held to this: see docs/API.md,
// "Required names and code that runs during a check".
const assert = require('node:assert')
const { spawnSync } = require('node:child_process')

if (process.argv[2] !== 'blocked') {
  const r = spawnSync(process.execPath, ['--disallow-code-generation-from-strings', __filename, 'blocked'], { encoding: 'utf8' })
  assert.strictEqual(r.status, 0, r.stdout + r.stderr)
}
const { Validator } = require('..')
for (let i = 0; i < 20; i++) new Validator({ type: 'object', properties: { ['z' + i]: { type: 'string' } } }).validate({})

const n = { type: 'object', properties: { n: { type: 'number' } }, required: ['n'] }
const SHAPES = {
  'required alone': [{ type: 'object', required: ['n'] }, (d) => d],
  flat: [n, (d) => d],
  'flat, bounds': [{ ...n, properties: { n: { type: 'number', minimum: 1 } } }, (d) => d],
  'flat, enum': [{ ...n, properties: { n: { enum: [3] } } }, (d) => d],
  'flat, closed': [{ ...n, additionalProperties: false }, (d) => d],
  nested: [{ type: 'object', properties: { o: n } }, (d) => ({ o: d })],
  item: [{ type: 'array', items: n }, (d) => [d]],
}
const get = (t, k) => k === 'n' ? 3 : Reflect.get(t, k)
const DOCS = {
  'an answering proxy': [() => new Proxy({}, { get }), false],
  'an answering proxy with has': [() => new Proxy({}, { get, has: (t, k) => k === 'n' || k in t }), false],
  'an inherited value': [() => Object.create({ n: 3 }), false],
  'a proxy over the value': [() => new Proxy({ n: 3 }, {}), true],
  'a plain object': [() => ({ n: 3 }), true],
  'a class instance': [() => new (class { constructor () { this.n = 3 } })(), true],
  'a getter': [() => ({ get n () { return 3 } }), true],
}
let answers = 0; const wrong = []
for (const [sn, [schema, wrap]] of Object.entries(SHAPES)) {
  for (const [dn, [doc, want]] of Object.entries(DOCS)) {
    for (const m of ['validate', 'isValidObject', '~standard']) {
      const v = new Validator(schema, { engine: 'interpreter' })
      const ask = m === 'validate' ? (d) => { const r = v.validate(d); if (!r.valid) assert.ok(r.errors.length > 0, `${sn} | ${dn}: refused without an error`); return r.valid } : m === '~standard' ? (d) => !v['~standard'].validate(d).issues : (d) => v.isValidObject(d)
      const got = new Set()
      for (let i = 0; i < 100; i++) { got.add(ask(wrap(doc()))); answers++ }
      if (got.size !== 1 || !got.has(want)) wrong.push(`${sn} | ${dn} | ${m}: ${[...got].join(' then ')}, expected ${want}`)
    }
  }
}
assert.deepStrictEqual(wrong, [])
if (process.argv[2] !== 'blocked') console.log(`ok: ${answers} answers of engine: 'interpreter' take a document's own names alone, code generation on and blocked`)
