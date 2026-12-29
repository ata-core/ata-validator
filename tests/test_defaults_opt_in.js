'use strict'

// A `default` is filled in only under `useDefaults: true`, on every entry
// (2.0). Without the option no entry changes the document it is given and
// every answer is the one on the document as sent; with it each entry fills
// the same values in the same order and answers as the 1.x Node Validator
// did. The expected documents are written out here; the official suite's
// schemas with a default are held to the Node Validator below.

const assert = require('assert')
const path = require('path')
const Module = require('module')
const { Validator } = require('..')
const aot = require('../lib/aot-impl.js')
const build = require('../build')
const { fromCompiled } = require('../lib/compiled')
const { fromCompiledVerdict } = require('../lib/compiled-verdict')
const { fromCompiledObject } = require('../lib/compiled-object')
const { bareVerdict, barePlain } = require('../lib/compiled-bare')
const { bareRich } = require('../lib/compiled-bare-rich')
const { bareStandard } = require('../lib/compiled-standard')
const { streamValidator } = require('../stream')
const Full = require('../index.v2.full.js').Validator
const Small = require('../lib/validator-small.js').Validator
// The plugin's core needs the defaults piece only when asked to fill: before
// it is registered, a schema with a default is answered without the option
// and refused with it.
{
  const s = { type: 'object', properties: { a: { type: 'string', default: 'x' } }, required: ['a'] }
  const d = {}
  assert.strictEqual(new Small(s).validate(d).valid, false, 'the core without the defaults piece answers a schema with a default')
  assert.deepStrictEqual(d, {})
  assert.throws(() => new Small(s, { useDefaults: true }).validate({}), /^Error: ata2: defaults/, 'and refuses useDefaults: true by name')
}
Small.use(require('../lib/features/defaults.js').defaults)

const load = (src) => { const m = new Module('opt-in'); m.filename = path.join(__dirname, '..', 'opt-in.cjs'); m.paths = Module._nodeModulePaths(path.join(__dirname, '..')); m._compile(src, m.filename); return m.exports }

// `a` has a default and is required, so the answer depends on the fill; `o`
// fills an object whose own default fills below it, in that order.
const schema = {
  type: 'object',
  properties: {
    a: { type: 'string', default: 'x' },
    n: { type: 'integer' },
    o: { type: 'object', default: {}, properties: { k: { type: 'number', default: 1 } } },
  },
  required: ['a'],
}
const sent = () => ({ n: 1 })
const FILLED = '{"n":1,"a":"x","o":{"k":1}}'
const SENT = '{"n":1}'

let checked = 0
// read(v, doc) -> { valid, doc } for one method of one entry.
function holds(label, make, read) {
  const off = make(undefined); const on = make(true)
  for (const [v, want, filled] of [[off, false, SENT], [on, true, FILLED]]) {
    const d = sent()
    const r = read(v, d)
    assert.strictEqual(r.valid, want, `${label}, useDefaults ${want ? 'true' : 'left out'}: verdict`)
    if (r.doc !== undefined) assert.strictEqual(JSON.stringify(r.doc), filled, `${label}, useDefaults ${want ? 'true' : 'left out'}: the document afterwards`)
    checked++
  }
  // `useDefaults: false` answers as the option left out.
  const d = sent(); const r = read(make(false), d)
  assert.strictEqual(r.valid, false, `${label}, useDefaults false`)
  if (r.doc !== undefined) assert.strictEqual(JSON.stringify(r.doc), SENT, `${label}, useDefaults false: the document afterwards`)
  checked++
}
const opt = (u) => (u === undefined ? {} : { useDefaults: u })

// The Node entry, every method that takes a document.
holds('validate', (u) => new Validator(schema, opt(u)), (v, d) => ({ valid: v.validate(d).valid, doc: d }))
holds('isValidObject', (u) => new Validator(schema, opt(u)), (v, d) => ({ valid: v.isValidObject(d), doc: d }))
holds('interpreter', (u) => new Validator(schema, { ...opt(u), engine: 'interpreter' }), (v, d) => ({ valid: v.validate(d).valid, doc: d }))
holds('validateJSON', (u) => new Validator(schema, opt(u)), (v, d) => ({ valid: v.validateJSON(JSON.stringify(d)).valid }))
holds('isValidJSON', (u) => new Validator(schema, opt(u)), (v, d) => ({ valid: v.isValidJSON(JSON.stringify(d)) }))
holds('validateAndParse', (u) => new Validator(schema, opt(u)), (v, d) => { const r = v.validateAndParse(JSON.stringify(d)); return { valid: r.valid, doc: r.value } })
holds('the buffer path', (u) => new Validator(schema, opt(u)), (v, d) => ({ valid: v.isValid(Buffer.from(JSON.stringify(d))) }))
holds('~standard', (u) => new Validator(schema, opt(u)), (v, d) => { const r = v['~standard'].validate(d); return { valid: !r.issues, doc: d } })
holds('stream', (u) => new Validator(schema, opt(u)), (v, d) => { const s = streamValidator(v, { format: 'ndjson' }); s.push(JSON.stringify(d) + '\n'); return { valid: s.end().valid } })
holds('fromStandalone', (u) => Validator.fromStandalone(load(aot.toStandalone(new Validator(schema, opt(u)))), schema, opt(u)), (v, d) => ({ valid: v.validate(d).valid, doc: d }))

// parse() hands back a copy and leaves the input alone either way; the copy
// is filled only under the option. Without it `{ n: 1 }` lacks `a` and throws.
const flat = { type: 'object', properties: { a: { type: 'string', default: 'x' }, n: { type: 'integer' } } }
// The copy keeps the schema's key order, as it did in 1.x.
for (const [u, want] of [[undefined, { n: 1 }], [false, { n: 1 }], [true, { a: 'x', n: 1 }]]) {
  const v = new Validator(flat, opt(u))
  const d = sent()
  assert.deepStrictEqual(v.parse(d), want, `runtime parse(), useDefaults ${u}`)
  assert.strictEqual(JSON.stringify(d), SENT, `runtime parse() leaves its input, useDefaults ${u}`)
  const m = load(aot.toStandaloneModule(new Validator(flat, opt(u)), { format: 'cjs', parse: true }))
  assert.deepStrictEqual(m.parse(sent()), want, `module parse(), useDefaults ${u}`)
  checked += 2
}

// The 2.0 Validator: the full entries' class and the plugin's core.
holds('v2 full', (u) => new Full(schema, opt(u)), (v, d) => ({ valid: v.validate(d).valid, doc: d }))
holds('v2 full isValidObject', (u) => new Full(schema, opt(u)), (v, d) => ({ valid: v.isValidObject(d), doc: d }))
holds('v2 plugin core', (u) => new Small(schema, opt(u)), (v, d) => ({ valid: v.validate(d).valid, doc: d }))

// The compiled-module wrappers, and the module's own exports.
const src = build.compiledModuleFor(schema, { format: 'cjs' })
assert.ok(src, 'the schema compiles to a module')
const mod = load(src)
const cs = build.compiledSchemaFor(schema)
assert.strictEqual(typeof mod.applyDefaults, 'function', 'the module exports applyDefaults')
{ const d = sent(); assert.strictEqual(mod.isValid(d), false); assert.strictEqual(JSON.stringify(d), SENT, 'a module never fills by itself') }
const wrapOpt = (u) => (u === undefined ? undefined : { useDefaults: u })
holds('fromCompiled', (u) => fromCompiled(mod, cs, wrapOpt(u)), (v, d) => ({ valid: v.validate(d).valid, doc: d }))
holds('fromCompiled validateJSON', (u) => fromCompiled(mod, cs, wrapOpt(u)), (v, d) => ({ valid: v.validateJSON(JSON.stringify(d)).valid }))
holds('fromCompiledVerdict', (u) => fromCompiledVerdict(mod, cs, wrapOpt(u)), (v, d) => ({ valid: v.isValidObject(d), doc: d }))
holds('fromCompiledObject', (u) => fromCompiledObject(mod, cs, wrapOpt(u)), (v, d) => ({ valid: v.validate(d).valid, doc: d }))
holds('bareVerdict', (u) => bareVerdict(mod, u), (v, d) => ({ valid: v.isValidObject(d), doc: d }))
holds('barePlain', (u) => barePlain(mod, u), (v, d) => ({ valid: v.validate(d).valid, doc: d }))
holds('bareRich', (u) => bareRich(mod, cs, u), (v, d) => ({ valid: v.validate(d).valid, doc: d }))
holds('bareStandard', (u) => bareStandard(mod, cs, u), (v, d) => { const r = v['~standard'].validate(d); return { valid: !r.issues, doc: d } })

// The official suite's schemas that hold a default: under each option every
// entry above that builds answers the Node Validator, verdict and document,
// and without the option no document changes.
const suite = require('./suite-loader')
let groups = 0
if (suite.HAVE_SUITE) {
  for (const dialect of Object.keys(suite.DIALECTS)) {
    for (const g of suite.cases(dialect, { which: 'all' })) {
      if (!JSON.stringify(g.schema).includes('"default"')) continue
      groups++
      const reg = g.externalSchemas ? suite.registry(g) : undefined
      for (const u of [undefined, true]) {
        const o = reg ? { ...opt(u), schemas: reg } : opt(u)
        const ref = new Validator(g.schema, o)
        const paths = [
          ['v2 full', new Full(g.schema, o)],
          ['interpreter', new Validator(g.schema, { ...o, engine: 'interpreter' })],
        ]
        for (const t of g.tests.concat([{ data: {} }])) {
          const a = structuredClone(t.data); const want = ref.validate(a).valid
          if (u === undefined) assert.strictEqual(JSON.stringify(a), JSON.stringify(t.data), `${g.description}: the document changed without the option`)
          for (const [name, v] of paths) {
            const b = structuredClone(t.data)
            assert.strictEqual(v.validate(b).valid, want, `${name} ${g.description} ${u}`)
            assert.strictEqual(JSON.stringify(b), JSON.stringify(a), `${name} ${g.description} ${u}: the document afterwards`)
            checked++
          }
        }
      }
    }
  }
  assert.ok(groups >= 10, `the suite's default groups were read: ${groups}`)
}

console.log(`ok: defaults are filled only under useDefaults: true, on every entry (${checked} checks, ${groups} suite groups)`)
