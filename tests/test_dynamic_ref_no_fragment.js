'use strict'

// A `$dynamicRef` with no fragment ("items") is, up to 2020-12, a relative
// reference to another document. Where that document is not registered,
// nothing resolves and a value that reaches the reference fails, on every
// entry point. The closure compiler, gone since 2.0, read the bare name as the
// anchor "#items" of the same document, so with a `$dynamicAnchor` of that
// name declared, isValidObject() as a validator's first call checked the
// value against the anchor's schema and accepted what validate() rejected.
// The generators decline such a schema. v1, where the bare name is the anchor, is
// held by tests/test_v1_dynamic_ref.js.

const assert = require('node:assert')
const { Validator } = require('..')
const { compileToJSCodegen } = require('../lib/js-compiler')

let checks = 0
const ENTRIES = [
  ['validate', (v, d) => v.validate(d).valid],
  ['isValidObject', (v, d) => v.isValidObject(d)],
  ['validateJSON', (v, d) => v.validateJSON(JSON.stringify(d)).valid],
  ['isValidJSON', (v, d) => v.isValidJSON(JSON.stringify(d))],
]
let uniq = 0
for (const $schema of ['https://json-schema.org/draft/2020-12/schema', undefined]) {
  const cases = [
    [{ type: 'array', items: { $dynamicRef: 'items' }, $defs: { foo: { $dynamicAnchor: 'items', type: 'string' } } }, [[[], true], [['a'], false], [[1], false]]],
    [{ $dynamicRef: 'node', $defs: { foo: { $dynamicAnchor: 'node', type: 'string' } } }, [['a', false], [1, false]]],
    [{ properties: { a: { $dynamicRef: 'node' } }, $defs: { foo: { $dynamicAnchor: 'node' } } }, [[{}, true], [{ a: 1 }, false]]],
    // The same reading has two more sites in lib/js-compiler.js
    // (canResolveDynamicRefs and genDynamicRefNode), reached through a $ref
    // target and through an applicator; the generators bail before them.
    [{ $ref: '#/$defs/list', $defs: { list: { type: 'array', items: { $dynamicRef: 'items' } }, foo: { $dynamicAnchor: 'items', type: 'string' } } }, [[[], true], [['a'], false], [[1], false]]],
    [{ $dynamicAnchor: 'node', properties: { c: { $ref: '#/$defs/n' } }, $defs: { n: { properties: { next: { $dynamicRef: 'node' } } } } }, [[{}, true], [{ c: { next: {} } }, false]]],
    [{ allOf: [{ $dynamicRef: 'items' }], $defs: { foo: { $dynamicAnchor: 'items', type: 'string' } } }, [['x', false], [1, false]]],
    // With the fragment the anchor is the target, as before.
    [{ type: 'array', items: { $dynamicRef: '#items' }, $defs: { foo: { $dynamicAnchor: 'items', type: 'string' } } }, [[['a'], true], [[1], false]]],
  ]
  for (const [body, docs] of cases) {
    const schema = $schema ? { $schema, ...body } : body
    const want = new Validator({ ...schema, title: 'n' + uniq++ }, { engine: 'interpreter' })
    for (const [doc, valid] of docs) {
      assert.strictEqual(want.validate(doc).valid, valid, `the interpreted engine: ${JSON.stringify(schema)} ${JSON.stringify(doc)}`)
      for (const [entry, call] of ENTRIES) {
        for (const warm of [0, 70, 1200]) {
          // A title of its own, so the compile cache hands over no validator
          // another entry point built.
          const v = new Validator({ ...schema, title: 'n' + uniq++ })
          for (let i = 0; i < warm; i++) call(v, doc)
          assert.strictEqual(call(v, doc), valid, `${entry} as the first call, after ${warm} of its own: ${JSON.stringify(schema)} ${JSON.stringify(doc)}`)
          checks++
        }
      }
    }
  }
}
assert.strictEqual(compileToJSCodegen({ items: { $dynamicRef: 'items' }, $defs: { foo: { $dynamicAnchor: 'items', type: 'string' } } }), null, 'compileToJSCodegen declines the bare name')
assert.strictEqual(typeof compileToJSCodegen({ items: { $dynamicRef: '#items' }, $defs: { foo: { $dynamicAnchor: 'items', type: 'string' } } }), 'function', 'and still takes the fragment')
console.log(`ok: a $dynamicRef with no fragment is not read as an anchor name, ${checks} checks`)
