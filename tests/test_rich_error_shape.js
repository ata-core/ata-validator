'use strict'

// An error built where it fails (makeRich in lib/enrich-site.js) is the error
// enrich() builds from the plain one: the same keys in the same order, those
// holding undefined included, and the same values. The JSON comparison of
// test_rich_errors_generated.js does not see a key that holds undefined.
// `received` of a short string is quoted without JSON.stringify there, so
// every UTF-16 unit is held to what JSON.stringify writes.

const assert = require('node:assert')
const { errorSite, makeRich } = require('../lib/enrich-site')
const { enrich } = require('../lib/enrich-error')

let n = 0
function same (keyword, params, value, message = 'm') {
  const root = { a: value }
  const site = errorSite(keyword, '#/properties/a/' + keyword, params, params && params.format)
  const got = makeRich(site, '/a', params, message, value, root)
  const want = enrich({ keyword, instancePath: '/a', schemaPath: '#/properties/a/' + keyword, params, message }, { data: root })
  assert.deepStrictEqual(Object.entries(got), Object.entries(want), `${keyword} on ${JSON.stringify(value)}`)
  n++
}

// Every unit, alone and inside text, on each side of the length limit.
for (let c = 0; c < 0x10000; c++) {
  const u = String.fromCharCode(c)
  for (const v of c < 0x100 || (c >= 0xd700 && c < 0xe100) || (c >= 0x2020 && c < 0x2030) ? [u, 'a' + u + 'b', u.repeat(3)] : [u]) {
    const root = { a: v }
    const site = errorSite('minLength', '#/x', { limit: 100 })
    const e = makeRich(site, '/a', { limit: 100 }, 'm', v, root)
    assert.strictEqual(e.received, JSON.stringify(v), 'unit ' + c.toString(16))
  }
}
for (let len = 0; len < 80; len++) for (const s of ['a'.repeat(len), 'é'.repeat(len), 'a'.repeat(len) + '"', '\u{1f600}'.repeat(len)]) same('minLength', { limit: 100 }, s)

const VALUES = ['x', '', 'line\nbreak', '\ud800', '12', 'true', 'not-an-email', 5, -0, 1.5, NaN, true, null, [], [1, 2], {}, { b: 1 }]
const KEYWORDS = [
  ['type', { type: 'string' }], ['type', { type: 'integer' }], ['type', { type: 'number' }], ['type', { type: 'boolean' }], ['type', { type: ['string', 'null'] }],
  ['minLength', { limit: 8 }], ['maxLength', { limit: 8 }], ['minimum', { limit: 8 }], ['exclusiveMaximum', { limit: 8 }], ['multipleOf', { multipleOf: 2 }],
  ['pattern', { pattern: '^a$' }], ['format', { format: 'email' }], ['format', { format: 'date' }], ['format', { format: 'uuid' }], ['format', { format: 'uri' }],
  ['enum', { allowedValues: ['xy', 'z'] }], ['const', { allowedValue: 1 }], ['required', { missingProperty: 'c' }], ['additionalProperties', { additionalProperty: 'b' }],
  ['uniqueItems', { i: 1, j: 0 }], ['minItems', { limit: 3 }], ['not', {}], ['oneOf', { passingSchemas: null }], ['contains', { minContains: 1 }], ['someKeyword', {}],
]
for (const [k, p] of KEYWORDS) for (const v of VALUES) same(k, p, v)
same('minLength', { limit: 8 }, 'x', '')
console.log(`ok: ${n} errors built where they fail hold the keys and values enrich() gives, and 65,536 units are quoted as JSON.stringify does`)
