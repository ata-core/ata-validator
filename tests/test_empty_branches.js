'use strict'
// An `anyOf` or `oneOf` with no members matches nothing. JSON Schema asks for
// at least one member, but the Validator takes such a schema, and it threw
// while writing the error ("Cannot read properties of undefined").

const assert = require('node:assert/strict')
const { Validator } = require('..')
const { toStandaloneModule } = require('../build.js')

let n = 0
for (const kw of ['anyOf', 'oneOf']) {
  for (const [schema, doc, at] of [
    [{ [kw]: [] }, 1, ''],
    [{ type: 'object', properties: { a: { [kw]: [] } } }, { a: 1 }, '/a'],
    [{ type: 'array', items: { [kw]: [] } }, [1], '/0'],
  ]) {
    for (const opts of [{}, { engine: 'interpreter' }, { richErrors: false }, { abortEarly: true }]) {
      const v = new Validator(schema, opts)
      for (let i = 0; i < 80; i++) {
        assert.equal(v.isValidObject(doc), false)
        const r = v.validate(doc)
        assert.equal(r.valid, false)
        const e = r.errors[0]
        if (opts.abortEarly) continue
        assert.equal(e.keyword, kw)
        assert.equal(e.instancePath, at)
        assert.deepEqual(e.params, { variants: 0 })
        n++
      }
    }
    const src = toStandaloneModule(schema, { format: 'cjs' })
    if (src) {
      const m = { exports: {} }
      new Function('module', 'exports', 'require', src)(m, m.exports, require)
      assert.equal(m.exports.validate(doc).valid, false)
      assert.equal(m.exports.validate(doc).errors[0].keyword, kw)
    }
  }
}
console.log(`test_empty_branches: ok, ${n} answers`)
