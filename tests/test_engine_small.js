'use strict'

// The small engine (lib/engine-small.js) against the interpreter's walk: the
// same verdict and the same raw error list, every field in order, on every
// group of the official suite in every dialect, with the schema and the
// arguments exactly as the Validator hands them to the interpreter. A schema
// whose options the small engine does not take (custom keywords) returns
// null and is counted, never guessed.

const assert = require('node:assert')
const suite = require('./suite-loader')
// The 2.0 files are loaded here by path, where no entry has registered
// IDNA2008 for them: they name the stand-in (lib/idna.browser.js), which
// refuses idn-hostname and idn-email until something registers the checks.
// ata-validator/idna does, as the Node entries of the 2.0 Validator do
// (index.v2.node.js), so the answers below are Node's.
require('../idna.js')
const im = require('../lib/interpreter.js')
const { createSmall } = require('../lib/engine-small.js')
// Every schema-decided group (lib/groups.js), as the full 2.0 entries register them.
require('../lib/validator-small.js').Validator.use(...require('../lib/features/groups.js').all)

const real = im.createInterpreter
let cap = null
im.createInterpreter = (schema, args) => { cap = { schema, args }; return real(schema, args) }
const { Validator } = require('..')

let groups = 0; let docs = 0; let declined = 0; let uncaptured = 0; let refused = 0
function compare (schema, data, label, options) {
  // The Validator builds the interpreter when a call fails and needs errors:
  // isValidObject() answers a failure on its first-call shortcut without it.
  // So null and then each document go to validate() until it is built.
  // Offering null to isValidObject() alone skipped, silently, every schema
  // that accepts null or answers on the shortcut.
  cap = null
  let v
  try { v = new Validator(schema, { engine: 'interpreter', ...options }) } catch { return }
  for (const d of [null, ...data]) {
    try { v.validate(d) } catch {}
    if (cap !== null) break
  }
  if (cap === null) { uncaptured++; return }
  // A schema both engines refuse (a non-array enum or required, as in the
  // suite's draft-03 files) must be refused by both with the same error.
  let walk
  try { walk = real(cap.schema, { ...cap.args, tier: Infinity }) } catch (e) {
    assert.throws(() => createSmall(cap.schema, cap.args), { name: e.name, message: e.message }, label + ': both refuse the schema')
    refused++; return
  }
  const small = createSmall(cap.schema, cap.args)
  if (small === null) { declined++; return }
  groups++
  for (const d of data) {
    docs++
    const where = `${label}: ${JSON.stringify(d).slice(0, 100)}`
    let want; try { want = walk.validate(d) } catch (e) { want = e }
    if (want instanceof Error) { assert.throws(() => small.validate(d), where + ': both throw'); continue }
    assert.strictEqual(JSON.stringify(small.validate(d)), JSON.stringify(want), where)
    assert.strictEqual(small.isValid(d), want.valid, where + ': isValid')
  }
}

// Every case of every dialect, the format-assertion ones included, each under
// its dialect. A case with external documents is left out, as one that named
// a remote was before the suite's unified layout.
for (const dialect of Object.keys(suite.DIALECTS)) {
  for (const dir of ['', 'optional']) {
    for (const g of suite.cases(dialect, { dir, which: 'all' })) {
      if (g.externalSchemas !== null) continue
      const label = `${dialect}/${g.file}: ${g.description}`
      compare(g.schema, g.tests.map((t) => t.data), label, {})
      compare(g.schema, g.tests.map((t) => t.data), label + ' (assertFormat: false)', { assertFormat: false })
    }
  }
}

// Schemas registered beside the root, the caller's formats, and values JSON
// cannot hold.
const reg = { schemas: [{ $id: 'https://example.com/item', type: 'object', properties: { n: { type: 'integer' } }, required: ['n'] }] }
compare({ type: 'array', items: { $ref: 'https://example.com/item' } }, [[{ n: 1 }], [{ n: 'x' }, {}], 'no'], 'registered schema', reg)
compare({ type: 'string', format: 'even' }, ['ab', 'abc', 1], 'caller format', { formats: { even: (s) => s.length % 2 === 0 } })
compare({ type: 'string', format: 'hasOwnProperty' }, ['x'], 'a format named like an Object member', {})
// An enum or required that is not a list, as the suite's draft-03 files had
// them before its unified layout (the loader reads no draft-03): refused by
// both engines with the same error.
for (const s of [{ enum: 'a' }, { required: 'a' }, { required: true }, { properties: { a: { required: true } } }, { type: 'object', properties: { a: { enum: { x: 1 } } } }, { items: { required: 1 } }]) compare(s, [{ a: 1 }, [{}], 1], 'not a list: ' + JSON.stringify(s), {})
const hidden = Object.defineProperty({ a: 1 }, 'b', { value: 'x', enumerable: false })
compare({ properties: { a: { type: 'string' }, b: { type: 'integer' } }, additionalProperties: false }, [hidden, Object.create({ a: 1 }), { a: undefined }, { __proto__: null, c: 1 }, [undefined], NaN, Infinity, -0], 'values JSON cannot hold', {})
compare({ required: ['a', 'toString'], properties: { a: {} } }, [{ a: undefined }, {}, { toString: 1 }], 'required and undefined', {})
const typeDocs = [1, 'x', {}, [], null, true, 1.5]
for (const t of ['toString', 'constructor', 'hasOwnProperty', '__proto__', 'valueOf']) {
  compare({ type: t }, typeDocs, `a type named like an Object member (${t})`, {})
  compare({ type: ['string', t] }, typeDocs, `a type list holding an Object member's name (${t})`, {})
}

assert.ok(groups > 4000 && docs > 20000, `${groups} groups, ${docs} documents`)
assert.ok(refused >= 6, `${refused} schemas refused by both`)
console.log(`test_engine_small: ok, ${groups} schema builds, ${docs} documents as the interpreter's walk; ${declined} declined, ${refused} refused by both, ${uncaptured} where no document fails`)
