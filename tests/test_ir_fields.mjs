// `fields` of ata-validator/ir: a module with plain errors keeps the fields it
// is asked for. `missingProperty` is one more, not part of the plain shape: the
// name of the property that is not there, on a `required` error alone. A
// caller that needs params for that name alone asks for it instead, and the
// other errors carry no params, a pattern's text and a list of values among them.
import assert from 'node:assert'
import { createRequire } from 'node:module'
import { specialize } from '../lib/ir/index.mjs'
const { Validator } = createRequire(import.meta.url)('..')
const kernels = new URL('../lib/kernels/index.mjs', import.meta.url).href
const load = (src) => import('data:text/javascript,' + encodeURIComponent(src.replace(/(['"])ata-validator\/kernels\1/g, `'${kernels}'`)))
const PLAIN = { richErrors: false, useDefaults: false }
const FORM = { type: 'object', properties: { a: { type: 'string', minLength: 2, pattern: '^x' }, plan: { enum: ['free', 'team'] }, '': { type: 'integer' }, 'q"\u2028~/': { type: 'object', properties: { b: { type: 'null' } }, required: ['b'] } }, required: ['a', 'plan', '', 'q"\u2028~/'] }
const TREE = { type: 'object', properties: { v: { type: 'string', maxLength: 1 }, next: { $ref: '#' } }, required: ['v'], dependentRequired: { v: ['w'] } }
const DOCS = [{}, { a: 'y', plan: 'x', '': 'x', 'q"\u2028~/': {} }, { a: 1, plan: 'free', '': 1, 'q"\u2028~/': { b: 1 } }, { a: 'xx', plan: 'free', '': 1, 'q"\u2028~/': { b: null } }, { v: 'vv', next: { next: {} } }, { v: 'v', w: 1, next: { v: 'v' } }, null, [], 'x']

let seen = 0
for (const schema of [FORM, TREE]) for (const fields of [['instancePath', 'schemaPath', 'missingProperty'], ['missingProperty', 'schemaPath'], ['keyword', 'instancePath', 'schemaPath', 'params', 'message', 'missingProperty']]) for (const how of [{ verdict: true }, { only: 'validate' }, {}]) {
  const src = specialize(schema, { ...PLAIN, ...how, fields })
  if (!fields.includes('params')) assert.ok(!/params:|allowedValues|keyword:/.test(src), src)
  const mod = await load(src); const want = new Validator(schema, PLAIN)
  for (const d of DOCS) {
    const w = want.validate(structuredClone(d)); const r = mod.validate(structuredClone(d))
    assert.strictEqual(r.valid, w.valid)
    assert.deepStrictEqual(r.errors, w.errors.map((e) => {
      const o = {}
      for (const f of ['keyword', 'instancePath', 'schemaPath', 'params', 'message']) if (fields.includes(f)) o[f] = e[f]
      if (e.keyword === 'required') { o.missingProperty = e.params.missingProperty; seen++ }
      return o
    }), JSON.stringify([how, fields, d]))
  }
}
assert.ok(seen > 50)
// The errors nobody asked it of are as they were.
assert.ok(!/missingProperty:/.test(specialize(FORM, { ...PLAIN, verdict: true }).replace(/"missingProperty":/g, '')))
assert.throws(() => specialize(FORM, { ...PLAIN, fields: ['missing'] }), /^Error: ir: fields lists/)
assert.throws(() => specialize(FORM, { fields: ['missingProperty'] }), /^Error: ir: fields lists/)
assert.throws(() => specialize({ anyOf: [FORM, TREE] }, { ...PLAIN, fields: ['schemaPath', 'missingProperty'] }), /^Error: ir: fields cannot leave out/)
console.log(`ok: fields keeps what it is asked for, ${seen} missing names`)
