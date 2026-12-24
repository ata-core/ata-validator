'use strict'

// The first reads of a validator's errors and the later ones come from
// different builders. The order of the list may not change between them: with
// a reference beside other keywords it did, where two errors carry one path.
const assert = require('assert')
const { Validator } = require('..')

let seed = 7
const rnd = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return (seed >>> 8) % n }
const pick = (a) => a[rnd(a.length)]
const TYPES = ['string', 'integer', 'array', 'object', 'boolean']
const NAMES = ['a', 'b', 'c']

// The keywords in a random order, since the order of the list follows it.
function schemaOf (depth, refs) {
  const e = []
  if (rnd(4)) e.push(['type', pick(TYPES)])
  if (rnd(2)) e.push(['minLength', 2 + rnd(4)])
  if (rnd(2)) e.push(['minimum', rnd(9)])
  if (rnd(2)) e.push(['minProperties', 2 + rnd(2)])
  if (rnd(2)) e.push(['minItems', 1 + rnd(3)])
  if (rnd(2)) e.push(['required', [pick(NAMES), 'zz']])
  if (!rnd(3)) e.push(['enum', ['x', 1]])
  if (depth > 0 && rnd(2)) e.push(['properties', Object.fromEntries(NAMES.slice(0, 1 + rnd(3)).map((k) => [k, schemaOf(depth - 1, refs)]))])
  if (!rnd(4)) e.push(['additionalProperties', false])
  if (depth > 0 && !rnd(3)) e.push(['items', schemaOf(depth - 1, refs)])
  if (refs && !rnd(3)) e.push(['$ref', '#/$defs/' + pick(['n', 'm'])])
  for (let i = e.length - 1; i > 0; i--) { const j = rnd(i + 1); [e[i], e[j]] = [e[j], e[i]] }
  return Object.fromEntries(e)
}
const value = (d) => d > 0 && rnd(3)
  ? rnd(3) ? Object.fromEntries(NAMES.filter(() => rnd(3)).concat(rnd(3) ? [] : ['q']).map((k) => [k, value(d - 1)])) : [value(d - 1), value(d - 1)]
  : pick(['s', 'longer', 0, 5, 1.5, null, true, {}, []])
const list = (errors) => JSON.stringify(errors.map((e) => [e.keyword, e.schemaPath, e.instancePath, e.params]))

let compared = 0
for (const richErrors of [true, false]) {
  for (let i = 0; i < 1500; i++) {
    const schema = {
      ...schemaOf(2, true),
      $defs: {
        // Long enough to become a function of its own.
        n: { ...schemaOf(1, false), description: 'd'.repeat(170) },
        m: { type: 'object', minProperties: 3, properties: { a: { type: 'string', minLength: 3 }, b: { type: 'integer', minimum: 4 } }, required: ['c', 'a'], maxProperties: 1 },
      },
    }
    const v = new Validator(schema, { richErrors })
    for (let k = 0; k < 6; k++) {
      const doc = value(3)
      const first = new Validator(schema, { richErrors }).validate(doc)
      if (first.valid) { assert.strictEqual(v.validate(doc).valid, true); continue }
      const want = list(first.errors)
      if (first.errors.length > 1) compared++
      for (let r = 0; r < 3; r++) assert.strictEqual(list(v.validate(doc).errors), want, JSON.stringify([schema, doc]))
    }
  }
}
assert.ok(compared > 8000, `too few lists of more than one error: ${compared}`)
console.log(`ok: ${compared} lists of errors in one order at every read`)
