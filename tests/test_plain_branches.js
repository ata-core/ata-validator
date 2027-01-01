'use strict'

// A branch of a union that is a null, a boolean or a number is written as an
// expression in the verdict, and a oneOf whose branches name types apart as an
// anyOf (plainBranch and typesApart in lib/js-compiler.js). Held to the
// interpreted engine, which has neither, and to validate().
const assert = require('assert')
const { Validator } = require('..')

const obj = { type: 'object', properties: { x: { type: 'string' } }, required: ['x'] }
const loop = { type: 'object', properties: { next: { $ref: '#' } }, required: ['next'] }
const unions = [
  { anyOf: [{ type: 'number', minimum: 1, maximum: 100 }, { type: 'null' }] },
  { anyOf: [{ type: 'integer', exclusiveMinimum: -1, exclusiveMaximum: 3, title: 'small' }, { type: 'boolean' }] },
  { anyOf: [obj, { type: 'null' }] },
  { anyOf: [{ type: 'null' }, { type: 'string', maxLength: 2 }, obj] },
  // Not plain: another keyword beside the type, no type, a branch that is not an object.
  { anyOf: [{ type: 'number', multipleOf: 2 }, { type: 'number', enum: [1, 5] }, { type: 'null' }] },
  { anyOf: [{ minimum: 3 }, { type: 'boolean' }] },
  { anyOf: [{ type: 'null' }, false] },
  // A plain branch before one that comes back to the schema: the verdict then
  // writes every branch in another form.
  { anyOf: [{ type: 'null' }, loop] },
  { anyOf: [{ type: 'number', minimum: 5 }, loop, { type: 'boolean' }] },
  { oneOf: [obj, { type: 'number' }, { type: 'null' }] },
  { oneOf: [{ type: 'integer', minimum: 2 }, { type: 'string' }] },
  // The same type twice, where a value may pass both.
  { oneOf: [{ type: 'integer' }, { type: 'number' }] },
  { oneOf: [{ type: 'number', minimum: 2 }, { type: 'number', maximum: 5 }, { type: 'null' }] },
  { oneOf: [{ type: 'null' }, loop] },
]
const values = [null, true, false, 0, -0, 1, 2, 2.5, 3, 5, 100, 101, -1, 1e21, NaN, Infinity, '', 'ab', 'abc', [], [1], {}, { x: 'a' }, { x: 1 }, { next: null }, { next: 7 }, { next: 1 }, { next: { next: null } }, { next: { next: 1 } }]

let compared = 0
for (const union of unions) {
  const refers = JSON.stringify(union).includes('$ref')
  for (const schema of refers ? [union] : [union, { type: 'object', properties: { u: union }, required: ['u'] }, { $schema: 'http://json-schema.org/draft-07/schema#', properties: { u: union } }]) {
    const v = new Validator(schema)
    const plain = new Validator(schema, { engine: 'interpreter' })
    for (const value of values) {
      const doc = schema === union ? value : { u: value }
      const want = plain.isValidObject(doc)
      const where = `${JSON.stringify(schema)} on ${require('util').inspect(doc)}`
      assert.strictEqual(v.isValidObject(doc), want, where)
      assert.strictEqual(v.validate(doc).valid, want, where)
      compared++
    }
  }
}
// Draft 4 writes an exclusive bound as true.
const four = new Validator({ $schema: 'http://json-schema.org/draft-04/schema#', anyOf: [{ type: 'number', minimum: 1, exclusiveMinimum: true }, { type: 'null' }] })
assert.deepStrictEqual([null, 1, 2, 'a'].map((x) => four.isValidObject(x)), [true, false, true, false])
console.log(`ok: ${compared} values answered by unions of plain branches as the interpreted engine answers them`)
