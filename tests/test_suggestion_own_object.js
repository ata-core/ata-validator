'use strict'

// The typo hint of a `required` error comes from the names of the object the
// property is missing from. An error path that ended in the missing name was
// read as the name's own place, and the hint taken one level up: under
// {"additionalProperties": {"required": ["function"]}} the error at /function
// said "did you mean `function` instead of `functionx`?", and `functionx` is
// a key of the root, which has its `function`.

const assert = require('node:assert')
const { Validator } = require('..')

const ROWS = [
  // schema, document, [the error's path, its hint]
  [{ type: 'object', additionalProperties: { type: 'object', properties: { function: { type: 'string' } }, required: ['function'], additionalProperties: false } }, { functionx: 'string', function: {} }, '/function', null],
  [{ type: 'object', properties: { name: { type: 'object', required: ['name'] } } }, { namee: 1, name: {} }, '/name', null],
  [{ type: 'object', properties: { name: { type: 'object', required: ['name'] } } }, { namee: 1, name: { nam: 2 } }, '/name', 'did you mean `name` instead of `nam`?'],
  [{ type: 'object', properties: { 'a/b': { type: 'object', required: ['b'] } } }, { b1: 1, 'a/b': {} }, '/a~1b', null],
  [{ type: 'object', required: ['email'] }, { emial: 1 }, '', 'did you mean `email` instead of `emial`?'],
  [{ $ref: '#/$defs/n', $defs: { n: { type: 'object', required: ['next'], properties: { next: { $ref: '#/$defs/n' } } } } }, { nexd: 1, next: {} }, '/next', null],
]
const copy = (x) => JSON.parse(JSON.stringify(x))
let held = 0
for (const [schema, doc, at, hint] of ROWS) {
  for (const opts of [{}, { engine: 'interpreter' }]) {
    for (const calls of [0, 130, 1200]) {
      const v = new Validator(copy(schema), opts)
      for (let i = 0; i < calls; i++) { const r = v.validate(i % 2 ? copy(doc) : null); if (!r.valid) void r.errors.length }
      const entries = {
        validate: () => v.validate(copy(doc)),
        validateJSON: () => v.validateJSON(JSON.stringify(doc)),
        'validateJSON(Buffer)': () => v.validateJSON(Buffer.from(JSON.stringify(doc))),
        validateAndParse: () => v.validateAndParse(JSON.stringify(doc)),
      }
      for (const [name, f] of Object.entries(entries)) {
        const e = f().errors.find((x) => x.keyword === 'required' && x.instancePath === at)
        assert.ok(e, `${name}: no required error at ${at} for ${JSON.stringify(schema)}`)
        assert.strictEqual(e.suggestion ? e.suggestion.text : null, hint, `${name}${opts.engine ? ', interpreted' : ''} after ${calls} calls: ${JSON.stringify(schema)} on ${JSON.stringify(doc)}`)
        held++
      }
    }
  }
}
console.log(`ok: a required error's hint names a key of its own object, ${held} errors`)
