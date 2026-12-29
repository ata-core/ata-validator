'use strict'
// `richErrors: false` on the Node entry gives each error exactly five fields,
// and the list holds the errors of the rich run in the same order with the
// same values in those five fields. An anyOf or oneOf error reported as one
// error for the whole branch keeps `code` and `path`, and `branchErrors` where
// it has them, under both settings, as 1.x did; each branch error follows the
// same rule. Checked on every rejected document of the
// suite's 2020-12 and draft-07 cases through validate() on the default engine
// at its first calls and after 1,200 calls (the generated error and result
// forms), validate() on the interpreter, validateJSON() on the text path, and
// a module written with `plainErrors: true` behind fromCompiledPlain().
process.env.ATA_NO_SMALL_TWIN = '1' // the generated code answers from the first call

const assert = require('assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { Validator } = require('..')
const { compiledModuleFor, compiledSchemaFor, compiledEligible } = require('../build')
const { fromCompiledPlain } = require('../lib/compiled-plain')
const suite = require('./suite-loader')

const FIVE = ['keyword', 'instancePath', 'schemaPath', 'params', 'message']
const five = (errors) => JSON.stringify(errors.map((e) => FIVE.map((k) => e[k])))
const BRANCH = new Set(['anyOf', 'oneOf'])
const BRANCH_KEYS = new Set(['code', 'path', 'branchErrors'])
const extraKeys = (e) => Object.keys(e).filter((k) => !FIVE.includes(k) && !(BRANCH.has(e.keyword) && BRANCH_KEYS.has(k)))
const badKeys = (errors) => errors.flatMap((e) => [...FIVE.filter((k) => !(k in e)).map((k) => 'missing ' + k), ...extraKeys(e), ...badKeys(e.branchErrors || [])])

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ata-five-'))
let n = 0
const load = (src) => { const f = path.join(dir, `m${n++}.cjs`); fs.writeFileSync(f, src); return require(f) }

const diffs = []
const counts = { default: 0, warm: 0, interpreter: 0, text: 0, module: 0 }
function check (where, path, rich, plain) {
  if (rich.valid || plain.valid) {
    if (rich.valid !== plain.valid) diffs.push(`${where} [${path}]: verdict ${rich.valid} rich, ${plain.valid} plain`)
    return
  }
  counts[path]++
  const bad = badKeys(plain.errors)
  if (bad.length) diffs.push(`${where} [${path}]: plain keys ${bad.join(',')}`)
  if (five(plain.errors) !== five(rich.errors)) diffs.push(`${where} [${path}]:\n    rich  ${five(rich.errors).slice(0, 300)}\n    plain ${five(plain.errors).slice(0, 300)}`)
}

for (const dialect of ['draft2020-12', 'draft7']) {
  for (const { file, cases } of suite.files(dialect)) {
    for (const group of cases) {
      const schema = group.schema
      const schemas = group.externalSchemas ? suite.registry(group) : undefined
      const o = schemas ? { schemas } : {}
      let rich, plain, richI, plainI
      try {
        rich = new Validator(schema, o)
        plain = new Validator(schema, { ...o, richErrors: false })
        richI = new Validator(schema, { ...o, engine: 'interpreter' })
        plainI = new Validator(schema, { ...o, engine: 'interpreter', richErrors: false })
      } catch { continue }
      let mod = null
      if (!schemas && compiledEligible(schema)) {
        const src = compiledModuleFor(schema, { format: 'cjs', plainErrors: true })
        if (src) mod = fromCompiledPlain(load(src), compiledSchemaFor(schema), { richErrors: false })
      }
      const bad = group.tests.filter((t) => !t.valid).map((t) => JSON.stringify(t.data))
      if (bad.length === 0) continue
      let richW, plainW
      try {
        richW = new Validator(schema, o)
        plainW = new Validator(schema, { ...o, richErrors: false })
        for (let i = 0; i < 1200; i++) { const d = bad[i % bad.length]; richW.validate(d === undefined ? d : JSON.parse(d)); plainW.validate(d === undefined ? d : JSON.parse(d)) }
      } catch { richW = null }
      for (const t of group.tests) {
        if (t.valid) continue
        const text = JSON.stringify(t.data)
        const where = `${dialect}/${file} :: ${group.description} :: ${t.description}`
        const doc = () => JSON.parse(text)
        check(where, 'default', rich.validate(doc()), plain.validate(doc()))
        if (richW) check(where, 'warm', richW.validate(doc()), plainW.validate(doc()))
        check(where, 'interpreter', richI.validate(doc()), plainI.validate(doc()))
        if (text !== undefined) check(where, 'text', rich.validateJSON(text), plain.validateJSON(text))
        if (mod) check(where, 'module', rich.validate(doc()), mod.validate(doc()))
      }
    }
  }
}
fs.rmSync(dir, { recursive: true, force: true })

if (diffs.length) { console.error(diffs.slice(0, 10).join('\n')); assert.fail(`${diffs.length} differences`) }
for (const [k, c] of Object.entries(counts)) assert.ok(c > 500, `${k}: ${c} rejected documents compared`)
console.log(`ok: richErrors false gives the five fields of the rich list, in order (${Object.entries(counts).map(([k, c]) => `${k} ${c}`).join(', ')})`)
