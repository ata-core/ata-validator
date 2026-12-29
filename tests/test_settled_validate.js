'use strict'

// validate() past its 64th call is another function than the one the first
// calls ran: the generated checks returning the result themselves, written on
// the instance once (lib/validate-once.js). A suite runner calls a schema a
// few times and never reaches it. This warms every suite schema past the
// exchange and compares it with a validator on its first calls: the verdict,
// the errors and the shape they come in. What settled is counted, so it cannot
// pass with nothing exchanged.

const assert = require('node:assert')
const suite = require('./suite-loader')
const { Validator } = require('..')

const own = (v) => Object.prototype.hasOwnProperty.call(v, 'validate')
const view = (r) => JSON.stringify([r.valid, r.valid ? [] : r.errors])
let settled = 0, left = 0, compared = 0
for (const dialect of Object.keys(suite.DIALECTS)) {
  for (const { file, cases } of suite.files(dialect)) {
    for (const g of cases) {
      for (const options of [{}, { richErrors: false }, { abortEarly: true }]) {
        const make = () => new Validator(typeof g.schema === 'object' ? JSON.parse(JSON.stringify(g.schema)) : g.schema, { ...options, schemas: suite.registry(g) })
        const where = `${dialect}/${file} "${g.description}" ${JSON.stringify(options)}`
        let v, first
        try {
          first = g.tests.map((t) => view(make().validate(t.data)))
          v = make()
          for (let i = 0; i < 66; i++) void v.validate(g.tests[i % g.tests.length].data).valid
        } catch { continue }
        if (own(v)) settled++; else { left++ }
        g.tests.forEach((t, i) => {
          assert.strictEqual(view(v.validate(t.data)), first[i], `${where} / ${t.description}`)
          compared++
        })
      }
    }
  }
}
assert.strictEqual(left, 0, `${left} validators never took their last form`)
assert.ok(settled >= 3000 && compared >= 10000, `too few: ${settled} settled, ${compared} compared`)
console.log(`ok: ${compared} answers after the 64th call are those of the first, over ${settled} validators`)
