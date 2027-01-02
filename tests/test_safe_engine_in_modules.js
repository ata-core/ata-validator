'use strict'

// A pattern the platform RegExp is not trusted with runs on ata's own pattern
// engine, and a written module has to carry it wherever the code calls it. One
// under unevaluatedItems beside items was declared and never carried: the
// module threw a ReferenceError as it loaded.
const assert = require('assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { Validator } = require('..')
const { toStandaloneModule } = require('../lib/aot.js')

const SCHEMAS = [
  { items: { type: 'integer' }, unevaluatedItems: { pattern: '(?:x)+' } },
  { prefixItems: [{}], unevaluatedItems: { pattern: '(?:x)+' } },
  { properties: { a: {} }, unevaluatedProperties: { pattern: '(?:x)+' } },
  { type: 'string', pattern: '(?:x)+' },
]
const DOCS = [[1], [1, 'x'], [1, 'y'], ['y', 'y'], { a: 1, b: 'x' }, { b: 'y' }, 'x', 'yy']
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ata-safe-engine-'))
let n = 0
try {
  for (const [i, schema] of SCHEMAS.entries()) {
    const v = new Validator(schema)
    const texts = {
      module: toStandaloneModule(v, { format: 'cjs' }),
      bundleStandalone: Validator.bundleStandalone([schema], { format: 'cjs' }),
      bundleCompact: Validator.bundleCompact([schema], { format: 'cjs' }),
    }
    for (const form in texts) {
      const file = path.join(dir, `${form}${i}.cjs`)
      fs.writeFileSync(file, texts[form])
      const m = require(file)
      const validate = form === 'module' ? m.validate : m[0]
      for (const d of DOCS) {
        assert.strictEqual(validate(d).valid, v.validate(d).valid, `${form}: ${JSON.stringify(schema)} on ${JSON.stringify(d)}`)
        n++
      }
    }
  }
  const plain = toStandaloneModule(new Validator({ type: 'string', minLength: 2 }), { format: 'cjs' })
  assert.ok(!plain.includes('__ataSafeRe'), 'a module with no such pattern does not carry the engine')
} finally {
  fs.rmSync(dir, { recursive: true, force: true })
}
console.log(`ok: written modules carry the pattern engine they call (${n} answers)`)
