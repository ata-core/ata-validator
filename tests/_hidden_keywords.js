'use strict'

// The rows tests/test_hidden_keywords.mjs and tests/test_one_answer.js share:
// each keyword with documents, the ways a schema can hold a keyword that
// listing its names does not give, and the places a node can sit.

const S = { type: 'string' }
// keyword: [its value, documents, the plain keywords beside it]
const CASES = {
  $ref: ['#/$defs/x', ['a', 1], { $defs: { x: S } }],
  $dynamicRef: ['#x', ['a', 1], { $defs: { x: { $dynamicAnchor: 'x', type: 'string' } } }],
  unevaluatedProperties: [false, [{}, { a: 1 }]],
  unevaluatedItems: [false, [[], [1]]],
  enum: [[1], [1, 2]],
  required: [['a'], [{ a: 1 }, {}]],
  type: ['string', ['a', 1]],
  const: [1, [1, 2]],
  minimum: [2, [2, 1]],
  maximum: [2, [2, 3]],
  exclusiveMinimum: [2, [3, 2]],
  exclusiveMaximum: [2, [1, 2]],
  multipleOf: [2, [4, 3]],
  minLength: [2, ['ab', 'a']],
  maxLength: [1, ['a', 'ab']],
  pattern: ['^b$', ['b', 'a']],
  format: ['ipv4', ['127.0.0.1', 'x']],
  minItems: [1, [[1], []]],
  maxItems: [0, [[], [1]]],
  uniqueItems: [true, [[1, 2], [1, 1]]],
  prefixItems: [[S], [['a'], [1]]],
  items: [S, [['a'], [1]]],
  contains: [S, [['a'], [1]]],
  properties: [{ a: S }, [{ a: 'a' }, { a: 1 }]],
  minProperties: [1, [{ a: 1 }, {}]],
  maxProperties: [0, [{}, { a: 1 }]],
  dependentRequired: [{ a: ['b'] }, [{ a: 1, b: 1 }, { a: 1 }]],
  propertyNames: [{ maxLength: 1 }, [{ a: 1 }, { aa: 1 }]],
  patternProperties: [{ a: S }, [{ a: 'a' }, { a: 1 }]],
  additionalProperties: [false, [{}, { a: 1 }]],
  dependentSchemas: [{ a: { required: ['b'] } }, [{ a: 1, b: 1 }, { a: 1 }]],
  propertyDependencies: [{ a: { x: { required: ['b'] } } }, [{ a: 'x', b: 1 }, { a: 'x' }]],
  allOf: [[S], ['a', 1]],
  anyOf: [[S], ['a', 1]],
  oneOf: [[S], ['a', 1]],
  not: [S, [1, 'a']],
  if: [S, [1, 'a'], { then: false }],
  then: [false, [1, 'a'], { if: S }],
  else: [false, ['a', 1], { if: S }],
  minContains: [2, [['a', 'b'], ['a']], { contains: S }],
  maxContains: [1, [['a'], ['a', 'b']], { contains: S }],
  $defs: [{ x: S }, ['a', 1], { $ref: '#/$defs/x' }],
}

const SHAPES = {
  'not enumerable': (k, v, o) => Object.defineProperty(o, k, { value: v }),
  'a class getter': (k, v, o) => { class A {} Object.defineProperty(A.prototype, k, { get: () => v, configurable: true }); return Object.assign(new A(), o) },
  'a getter two classes up': (k, v, o) => { class A {} Object.defineProperty(A.prototype, k, { get: () => v }); class B extends A {} return Object.assign(new B(), o) },
  inherited: (k, v, o) => Object.assign(Object.create({ [k]: v }), o),
  'not enumerable, no prototype': (k, v, o) => Object.defineProperty(Object.assign(Object.create(null), o), k, { value: v }),
}
// Where the node sits: [the schema around it, the document around the value].
const PLACES = {
  root: [(s) => s, (d) => d],
  property: [(s) => ({ properties: { p: s } }), (d) => ({ p: d })],
  item: [(s) => ({ items: s }), (d) => [d]],
  definition: [(s) => ({ $ref: '#/$defs/h', $defs: { h: s } }), (d) => d],
  branch: [(s) => ({ anyOf: [s, false] }), (d) => d],
  'not not': [(s) => ({ not: { not: s } }), (d) => d],
}

module.exports = { S, CASES, SHAPES, PLACES }
