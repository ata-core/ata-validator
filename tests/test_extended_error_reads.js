'use strict'

// A validator with a check added from outside (_extendChecks, which
// withKeywords from @ata-project/keywords uses) reads its errors through the
// generated rich function like any other. Two things differ and are held here:
// the check can refuse what the schema accepts, and then the list is the
// check's errors alone, and otherwise the check's errors follow the schema's,
// which are the ones the same validator gives without the check. Read four
// times, since the third read is the one that changes builder.

const assert = require('node:assert')
const { Validator } = require('..')
const suite = require('./suite-loader')

const json = (x) => JSON.stringify(x)
const mine = Object.freeze({ keyword: 'mine', instancePath: '', schemaPath: '#/mine', params: {}, message: 'refused by the check' })
const isObj = (d) => typeof d === 'object' && d !== null
const extend = (v) => v._extendChecks(() => ({ check: (d) => !isObj(d), errors: (d) => (isObj(d) ? [{ ...mine }] : null) }))

let answers = 0
let generated = 0
let checkOnly = 0
for (const dialect of ['draft2020-12', 'draft7']) {
  for (const { file, cases } of suite.files(dialect)) {
    for (const { schema, tests } of cases) {
      for (const options of [{}, { richErrors: false }, { coerceTypes: true, useDefaults: true }]) {
        let plain, extended
        try {
          plain = new Validator(structuredClone(schema), options)
          extended = extend(new Validator(structuredClone(schema), options))
        } catch { continue }
        for (let read = 0; read < 4; read++) {
          for (const { data } of tests) {
            let own, got
            try { own = plain.validate(structuredClone(data)) } catch { continue }
            got = extended.validate(structuredClone(data))
            const want = isObj(data) ? [...(own.valid ? [] : own.errors), mine] : own.errors
            const where = `${dialect}/${file} read ${read} ${json(options)}: ${json(schema)} on ${json(data)}`
            assert.strictEqual(got.valid, own.valid && !isObj(data), where)
            assert.strictEqual(json(got.errors), json(want), where)
            answers++
            if (own.valid && isObj(data)) checkOnly++
            if (!got.valid && got._build && got._build.final === true) generated++
          }
        }
      }
    }
  }
}
assert(generated > 5000, `only ${generated} lists came from the generated function`)
assert(checkOnly > 1000, `only ${checkOnly} documents were refused by the check alone`)
console.log(`extended validators: ${answers} answers the same, ${generated} lists from the generated function, ${checkOnly} refused by the check alone`)
