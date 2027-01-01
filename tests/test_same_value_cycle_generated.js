'use strict'
// A schema that refers back to itself on the same value (`a: { oneOf: [{
// $ref: '#/$defs/a' }] }`) has no end in generated code, so the generators
// decline it and the interpreted engine answers. The search for such a cycle
// missed two kinds, and validate(), isValidObject(), validateJSON(),
// isValidJSON() and isValid(buffer) threw `RangeError: Maximum call stack
// size exceeded`, on 1.66.5 as well:
//
//   - one below a property named default, enum, const or examples, which it
//     skipped as it skips the keywords of those names;
//   - one that goes through `$dynamicRef` or an anchor, which it did not read.
const assert = require('node:assert')
const { Validator } = require('..')
const { compileToJS, compileToJSCodegen, compileToJSCombined, compileToJSCodegenWithErrors } = require('../lib/js-compiler')
const { toStandaloneModule } = require('../build')

const D2020 = 'https://json-schema.org/draft/2020-12/schema'
const a = { $ref: '#/$defs/a' }
const SCHEMAS = [
  { $schema: D2020, $id: 'https://e.com/d1', $dynamicAnchor: 'm', not: { $dynamicRef: '#m' }, type: 'object' },
  { $schema: D2020, $id: 'https://e.com/d2', $dynamicAnchor: 'm', allOf: [a], $defs: { a: { oneOf: [{ $dynamicRef: '#m' }, { type: 'string' }] } } },
  { $schema: D2020, $id: 'https://e.com/d3', $dynamicAnchor: 'm', $dynamicRef: '#m', $ref: '#n', $defs: { a: { type: 'integer', $dynamicAnchor: 'n' } } },
  { $schema: D2020, $id: 'https://e.com/d4', $ref: '#t', $defs: { a: { $anchor: 't', type: 'object', not: { $ref: '#t' } } } },
  { $schema: D2020, $ref: '#n', $defs: { a: { $dynamicAnchor: 'n', if: { $dynamicRef: '#n' }, then: { required: ['a'] } } } },
]
for (const name of ['default', 'enum', 'const', 'examples', 'plain']) {
  const self = { $ref: '#/properties/' + name }
  SCHEMAS.push(
    { properties: { [name]: { type: 'integer', allOf: [self] } } },
    { properties: { [name]: { type: 'integer', not: self } } },
    { patternProperties: { [name]: { type: 'integer', oneOf: [{ $ref: '#/patternProperties/' + name }] } } },
    { properties: { [name]: a }, $defs: { a: { type: 'integer', oneOf: [a] } } },
    { properties: { [name]: { $ref: '#/$defs/' + name } }, $defs: { [name]: { not: { $ref: '#/$defs/y' } }, y: { type: 'integer', allOf: [{ $ref: '#/$defs/' + name }] } } },
  )
}
const DOCS = [{}, { a: 1 }, { default: 1, enum: 1, const: 1, examples: 1, plain: 1 }, { default: 'x', enum: 'x', const: 'x', examples: 'x', plain: 'x' }, { default: {}, enum: [], const: null, examples: {}, plain: {} }, [], 1, 'x', null]
const copy = (x) => JSON.parse(JSON.stringify(x))
const load = (src) => { const m = { exports: {} }; new Function('module', 'exports', 'require', src)(m, m.exports, require); return m.exports }

let asked = 0
let declined = 0
for (const schema of SCHEMAS) {
  const interp = new Validator(copy(schema), { engine: 'interpreter' })
  const want = DOCS.map((d) => interp.validate(d).valid)
  const check = (name, call) => DOCS.forEach((d, i) => {
    assert.strictEqual(call(d), want[i], `${name}: ${JSON.stringify(schema)} on ${JSON.stringify(d)}`)
    asked++
  })
  const fresh = () => new Validator(copy(schema))
  check('validate', (d) => fresh().validate(d).valid)
  check('isValidObject', (d) => fresh().isValidObject(d))
  check('validateJSON', (d) => fresh().validateJSON(JSON.stringify(d)).valid)
  check('isValidJSON', (d) => fresh().isValidJSON(JSON.stringify(d)))
  check('isValid(buffer)', (d) => fresh().isValid(Buffer.from(JSON.stringify(d))))
  // Each generator declines, or answers as the interpreted engine does.
  const made = {
    compileToJS: compileToJS(copy(schema), null, null),
    compileToJSCodegen: compileToJSCodegen(copy(schema), null),
    compileToJSCombined: compileToJSCombined(copy(schema), { valid: true, errors: [] }, null),
    compileToJSCodegenWithErrors: compileToJSCodegenWithErrors(copy(schema), null),
  }
  const src = toStandaloneModule(copy(schema), { format: 'cjs' })
  made.module = src ? load(src).validate : null
  for (const [name, fn] of Object.entries(made)) {
    if (!fn) { declined++; continue }
    check(name, (d) => { const r = fn(d, true); return typeof r === 'boolean' ? r : r.valid })
  }
}

// Ordinary recursion is still generated, below a property with such a name too.
for (const name of ['default', 'next']) {
  const list = { type: 'object', properties: { v: { type: 'integer' }, [name]: { $ref: '#' } } }
  const fn = compileToJSCodegen(list, null)
  assert.ok(fn, 'a linked list through ' + name + ' is generated')
  assert.strictEqual(fn({ v: 1, [name]: { v: 2 } }), true)
  assert.strictEqual(fn({ v: 1, [name]: { v: 'x' } }), false)
}
console.log(`ok: a schema that refers back to itself on one value does not run out of stack, ${SCHEMAS.length} schemas, ${asked} answers, ${declined} declines`)
