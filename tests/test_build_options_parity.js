'use strict'

// The Validator options that change a result, against every writer of
// modules that takes them: the module answers as `new Validator(schema,
// options)` does (the verdict, the data as the check leaves it, and the
// errors), or the writer refuses the option by name. Found accepted and not
// applied before this test:
//   - bundleCompact ran no coerceTypes, removeAdditional or useDefaults pass,
//     so it rejected what the Validator accepts;
//   - toStandaloneModule did not fill defaults under useDefaults: true, so a
//     default that fails its own schema was accepted where the Validator
//     rejects;
//   - abortEarly, richErrors: false and verbose on the validator were
//     ignored by every writer, and by Validator.fromStandalone at load.

const assert = require('node:assert')
const Module = require('node:module')
const { Validator } = require('..')
const aot = require('../lib/aot')
const buildLib = require('../lib/aot-build')

const load = (src) => { const m = new Module('module'); m.paths = module.paths; m._compile(src, 'module.cjs'); return m.exports }

const SCHEMAS = {
  form: { type: 'object', properties: { n: { type: 'integer', default: 1 }, s: { type: 'string' }, t: { type: 'array', items: { type: 'number' } }, f: { type: 'string', format: 'email' } }, required: ['n'], additionalProperties: false },
  'a default that fails its schema': { type: 'object', properties: { a: { type: 'string', default: 1 }, b: { type: 'integer' } } },
  nested: { type: 'object', properties: { o: { type: 'object', properties: { x: { type: 'boolean', default: false }, y: { type: 'number' } }, additionalProperties: false, default: {} }, list: { type: 'array', items: { anyOf: [{ type: 'integer' }, { type: 'string', minLength: 2 }] } } } },
  'with errorMessage': { type: 'object', properties: { n: { type: 'integer', minimum: 2, default: 0, errorMessage: 'n is a whole number, 2 or more.' } }, additionalProperties: false, errorMessage: { additionalProperties: 'No extras.' } },
}
const VALUES = [undefined, null, 1, 'x', {}, { n: '3', s: 4, t: '5' }, { n: 2, extra: 1 }, { n: 1, s: 'x', f: 'nope' }, { n: 'x', s: null }, { n: 1, t: ['1', 2] }, { a: 'x' }, { b: '2' }, { o: { y: '1', z: 1 } }, { o: {}, list: [1, 'a', 'ab', 2.5] }, { list: '3' }]
const OPTIONS = {
  useDefaults: { useDefaults: true },
  coerceTypes: { coerceTypes: true },
  'coerceTypes array': { coerceTypes: 'array' },
  'removeAdditional all': { removeAdditional: 'all' },
  'removeAdditional true': { removeAdditional: true },
  'removeAdditional failing': { removeAdditional: 'failing' },
  'useDefaults and coerceTypes': { useDefaults: true, coerceTypes: true },
  'richErrors false': { richErrors: false },
  verbose: { verbose: true },
  abortEarly: { abortEarly: true },
  'assertFormat false': { assertFormat: false },
}
const FIELDS = ['code', 'keyword', 'instancePath', 'schemaPath', 'params', 'message', 'parentSchema']
const shape = (r, d) => JSON.stringify([r.valid, d, (r.errors || []).map((e) => JSON.stringify(FIELDS.map((f) => e[f]))).sort()])

const WRITERS = {
  toStandaloneModule: (s, o) => load(aot.toStandaloneModule(new Validator(s, o), { format: 'cjs', source: false })).validate,
  'toStandaloneModule one-pass': (s, o) => load(aot.toStandaloneModule(new Validator(s, o), { format: 'cjs', onePass: true })).validate,
  'build toStandaloneModule': (s, o) => load(buildLib.toStandaloneModule(s, { ...o, format: 'cjs', source: false })).validate,
  bundleStandalone: (s, o) => load(aot.bundleStandalone(Validator, [s], { ...o, format: 'cjs' }))[0],
  bundleCompact: (s, o) => load(aot.bundleCompact(Validator, [s], { ...o, format: 'cjs' }))[0],
  fromStandalone: (s, o) => { const v = Validator.fromStandalone(load(aot.toStandalone(new Validator(s, o))), s, o); return (d) => v.validate(d) },
  bundle: (s, o) => { const [v] = aot.loadBundle(Validator, load(aot.bundle(Validator, [s], o)), [s], o); return (d) => v.validate(d) },
}
// What a writer may refuse, and the words it must use.
const REFUSALS = {
  verbose: /verbose/,
  'richErrors false': /richErrors: false/,
}

let compared = 0
let refused = 0
const failures = []
for (const [sn, schema] of Object.entries(SCHEMAS)) {
  for (const [on, o] of Object.entries(OPTIONS)) {
    for (const [wn, write] of Object.entries(WRITERS)) {
      const label = `${wn}, ${on}, ${sn}`
      try {
        let fn
        try { fn = write(schema, o) } catch (e) {
          if (REFUSALS[on] && REFUSALS[on].test(e.message)) { refused++; continue }
          throw e
        }
        for (const d of VALUES) {
          const a = structuredClone(d)
          const b = structuredClone(d)
          const want = new Validator(schema, o).validate(a)
          const got = fn(b)
          assert.strictEqual(shape(got, b), shape(want, a), `${label}: on ${JSON.stringify(d)}`)
          compared++
        }
      } catch (e) {
        failures.push(`${label}: ${e.message.split('\n')[0]}`)
      }
    }
  }
}

// The writers that take errors or the verdict from the shared runtime
// decline a validator with these options, and the build writes the module
// self-contained instead.
for (const [on, o] of Object.entries(OPTIONS)) {
  const v = new Validator(SCHEMAS.form, o)
  const errorsChange = o.abortEarly === true || o.richErrors === false || !!o.verbose
  const verdictChanges = !!o.coerceTypes || !!o.removeAdditional || o.useDefaults === true
  try {
    if (errorsChange) assert.strictEqual(aot.toCompactModule(v, { format: 'cjs', errorRuntime: 'ata-validator/error-runtime' }), null, `toCompactModule declines ${on}`)
    if (errorsChange || verdictChanges) assert.strictEqual(aot.toSchemaModule(v, { format: 'cjs', runtime: 'ata-validator/error-runtime' }), null, `toSchemaModule declines ${on}`)
  } catch (e) {
    failures.push(e.message.split('\n')[0])
  }
}

if (failures.length) {
  for (const f of failures) console.error('FAIL ' + f)
  console.error(`${failures.length} writer and option checks failed`)
  process.exit(1)
}
console.log(`build options: ${compared} comparisons against the Validator, ${refused} refusals by name`)
