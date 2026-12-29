'use strict'

// The rule `bounds`: what a keyword does whose value the meta-schema refuses
// (`maxLength: '1'`, `uniqueItems: 'yes'`), on a schema that is compiled all
// the same. A count is compared with the value as JavaScript compares them, a
// numeric bound that is not a number is no bound, and `uniqueItems` asks for
// distinct items unless its value is falsy. An engine that read such a value
// as no keyword at all accepted what another call of the same Validator
// refused.
//
// `reference` is that written out, and calls nothing of the package.

const VALUES = ['1', 'x', '', null, true, false, 1.5, -1, {}, [], [1], 1]
const KEYWORDS = {
  string: ['minLength', 'maxLength'],
  array: ['minItems', 'maxItems', 'uniqueItems'],
  object: ['minProperties', 'maxProperties'],
  number: ['minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum'],
}
const DOCUMENTS = {
  string: ['', 'a', 'ab', 'abc', '\u{1F600}', '\u{1F600}\u{1F600}'],
  array: [[], [1], [1, 1], [1, 2, 3]],
  object: [{}, { a: 1 }, { a: 1, b: 2 }],
  number: [0, 1, 2, 1.5, -3],
}
const number = (check) => (d, b) => typeof b !== 'number' || check(d, b)
const HOLDS = {
  minLength: (d, b) => !([...d].length < b),
  maxLength: (d, b) => [...d].length <= b,
  minItems: (d, b) => !(d.length < b),
  maxItems: (d, b) => !(d.length > b),
  uniqueItems: (d, b) => !b || new Set(d).size === d.length,
  minProperties: (d, b) => !(Object.keys(d).length < b),
  maxProperties: (d, b) => !(Object.keys(d).length > b),
  minimum: number((d, b) => d >= b),
  maximum: number((d, b) => d <= b),
  exclusiveMinimum: number((d, b) => d > b),
  exclusiveMaximum: number((d, b) => d < b),
}
// Where the keyword stands: a schema of its own, with and without its type,
// and a property, which the first calls and the generated code read apart.
const PLACES = {
  'typed': { schema: (t, s) => ({ type: t, ...s }), wrap: (d) => d, read: (d) => d },
  'no type': { schema: (t, s) => s, wrap: (d) => d, read: (d) => d },
  'a property': { schema: (t, s) => ({ type: 'object', properties: { p: { type: t, ...s }, q: { type: 'integer' } }, required: ['p'] }), wrap: (d) => ({ p: d, q: 1 }), read: (d) => d.p },
  'an item': { schema: (t, s) => ({ type: 'array', items: { type: t, ...s } }), wrap: (d) => [d], read: (d) => d[0] },
}

const schemas = []
for (const [place, P] of Object.entries(PLACES)) {
  for (const [type, keywords] of Object.entries(KEYWORDS)) {
    for (const k of keywords) for (const value of VALUES) schemas.push({ label: `${place}, ${k}: ${JSON.stringify(value)}`, schema: P.schema(type, { [k]: value }), P, type, k, value })
  }
}

module.exports = {
  name: 'bounds',
  schemas,
  documents: (row) => DOCUMENTS[row.type].map((d) => [JSON.stringify(d), () => row.P.wrap(d)]),
  reference: (row, document) => HOLDS[row.k](row.P.read(document), row.value),
}
