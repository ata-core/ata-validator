'use strict'

// A module that a build writes against the Validator it came from, on
// schemas that carry `errorMessage`: every writer that hands out errors must
// give each error the message the Validator gives it. `ata build` wrote
// modules that kept the default message ("must NOT have fewer than 3
// characters") where the Validator says "Please enter your email", and said
// nothing about it.
//
// Compared per writer, on the fields a module carries: code, keyword,
// instancePath, schemaPath, params, message. A writer that does not promise
// the runtime's order is compared with both lists sorted. The abort-early
// module is compared with a Validator under abortEarly, which hands out the
// same stub. The official suite is run too, with an errorMessage put on every
// subschema. A writer that cannot carry the messages must refuse the schema
// with an error that names errorMessage; that is checked at the end, and so
// is a schema without errorMessage getting no message code at all.

const assert = require('node:assert')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const Module = require('node:module')
const { pathToFileURL } = require('node:url')
const { Validator } = require('..')
const aot = require('../lib/aot')
const buildLib = require('../lib/aot-build')

const load = (src) => { const m = new Module('module'); m.paths = module.paths; m._compile(src, 'module.cjs'); return m.exports }

const LOGIN = { type: 'object', properties: { email: { type: 'string', allOf: [{ minLength: 1, errorMessage: 'Please enter your email.' }, { format: 'email', errorMessage: 'The email address is badly formatted.' }] }, password: { type: 'string', allOf: [{ minLength: 1, errorMessage: 'Please enter your password.' }, { minLength: 8, errorMessage: 'Your password must have 8 characters or more.' }] } }, required: ['email', 'password'] }

const SCHEMAS = {
  'the report': { type: 'object', properties: { email: { type: 'string', minLength: 3, errorMessage: 'Please enter your email' } }, required: ['email'] },
  login: LOGIN,
  'object form': { type: 'object', properties: { name: { type: 'string', minLength: 2, maxLength: 5, errorMessage: { minLength: 'Too short.', _: 'Bad name.' } }, age: { type: 'integer', minimum: 0, maximum: 150, errorMessage: { type: 'Age is a whole number.', maximum: 'Too old.' } }, kind: { enum: ['a', 'b'], errorMessage: 'Pick a or b.' } }, required: ['name', 'age'], additionalProperties: false, errorMessage: { required: { name: 'Name is needed.' }, additionalProperties: 'No extras.', type: 'An object, please.' } },
  'required as one string': { type: 'object', required: ['name', 'age'], properties: { name: { type: 'string' } }, errorMessage: { required: 'Fill every field.' } },
  'required per property': { type: 'object', required: ['email', 'name'], errorMessage: { required: { email: 'we need your email', name: 'name is required' } } },
  'fallback only': { type: 'object', required: ['name'], properties: { name: { type: 'string', pattern: '^[a-z]+$' } }, errorMessage: { _: 'Something is wrong.' } },
  'root string': { type: 'object', required: ['name'], properties: { name: { type: 'string' }, age: { minimum: 3 } }, errorMessage: 'The whole thing is wrong.' },
  branches: { type: 'object', properties: { any: { anyOf: [{ type: 'string', minLength: 2 }, { type: 'object', required: ['k'] }], errorMessage: 'A long string or an object with k.' }, pick: { oneOf: [{ const: 'foo' }, { const: 'bar' }], errorMessage: { oneOf: 'foo or bar.' } } } },
  'branches without a message of their own': { type: 'object', properties: { any: { anyOf: [{ type: 'string', minLength: 2, errorMessage: 'inner' }, { type: 'object', required: ['k'] }] } }, errorMessage: { type: 'obj' } },
  'not and const': { type: 'object', properties: { name: { not: { const: 'a' }, errorMessage: 'Not a.' }, kind: { const: 'c', errorMessage: { const: 'Only c.' } } } },
  'under a reference': { type: 'object', properties: { name: { $ref: '#/$defs/name' }, other: { $ref: '#/$defs/name', errorMessage: 'Other.' } }, $defs: { name: { type: 'string', minLength: 2, errorMessage: 'Bad name.' } } },
  'draft-07 definitions': { $schema: 'http://json-schema.org/draft-07/schema#', type: 'object', properties: { name: { $ref: '#/definitions/n' } }, required: ['name'], definitions: { n: { type: 'string', maxLength: 3, errorMessage: { maxLength: 'Three at most.' } } }, errorMessage: { required: 'Name is needed.' } },
  'if then else': { type: 'object', if: { properties: { kind: { const: 'c' } } }, then: { required: ['name'], errorMessage: 'A c needs a name.' }, else: { properties: { age: { maximum: 10 } }, errorMessage: { properties: 'Age too big.' } } },
  'array items': { type: 'object', properties: { tags: { type: 'array', items: { type: 'string', errorMessage: 'A tag is text.' }, maxItems: 2, errorMessage: { maxItems: 'Two tags at most.' } } } },
  'tuple items': { type: 'object', properties: { tags: { type: 'array', prefixItems: [{ type: 'integer', errorMessage: 'First is a number.' }, { type: 'string', errorMessage: { type: 'Second is text.' } }] } } },
  nested: { type: 'object', properties: { user: { type: 'object', properties: { address: { type: 'object', properties: { zip: { type: 'string', pattern: '^[0-9]{5}$', errorMessage: { pattern: 'Five digits.' } } }, required: ['zip'], errorMessage: { required: 'Zip is needed.' } } }, errorMessage: { type: 'User is an object.' } } } },
  'names that need escaping': { type: 'object', properties: { 'a/b': { type: 'string', errorMessage: 'slash' }, 'c~d': { type: 'integer', errorMessage: 'tilde' }, errorMessage: { type: 'number', errorMessage: 'named errorMessage' } } },
  'a proto name': JSON.parse('{"type":"object","properties":{"__proto__":{"type":"string","errorMessage":"proto"},"constructor":{"type":"integer","errorMessage":{"type":"ctor"}}}}'),
  'messages that are not strings': { type: 'object', properties: { a: { type: 'string', errorMessage: 5 }, b: { type: 'string', errorMessage: { type: 7, _: null } }, c: { type: 'string', errorMessage: { required: { x: 1 } } } }, required: ['x'], errorMessage: { required: { x: 1 } } },
  'every type keyword': { type: 'object', properties: { n: { type: 'number', multipleOf: 2, exclusiveMinimum: 0, errorMessage: { multipleOf: 'Even.', exclusiveMinimum: 'Positive.', type: 'Number.' } }, s: { type: 'string', format: 'date', errorMessage: { format: 'A date.' } }, o: { type: 'object', minProperties: 1, propertyNames: { maxLength: 2 }, errorMessage: { minProperties: 'Not empty.', propertyNames: 'Short names.' } }, u: { type: 'array', uniqueItems: true, contains: { const: 1 }, errorMessage: { uniqueItems: 'Unique.', contains: 'Needs a 1.' } } } },
  'properties and items as objects': { type: 'object', properties: { a: { type: 'integer' }, list: { type: 'array', items: { type: 'string' } } }, errorMessage: { properties: { a: 'A is a whole number.' }, items: ['not used'], _: 'Fallback for the rest.' } },
  'text that looks like a template': { type: 'object', properties: { n: { type: 'integer', minimum: 2, errorMessage: { minimum: '\${0} must be at least {{limit}} %s', type: '\${/n} is not \${1/type}' } } } },
  'an empty property name': { type: 'object', properties: { '': { type: 'string', errorMessage: 'empty name' } }, required: [''], errorMessage: { required: { '': 'the empty name is needed' } } },
  'text a page would trip on': { type: 'object', properties: { a: { type: 'string', errorMessage: '</script><script>alert(1)</script> <!-- "quoted" \'single\' `back` \\ \u2028 \n new line ${x}' } } },
  recursive: { $defs: { node: { type: 'object', properties: { v: { type: 'integer', errorMessage: 'v is a whole number.' }, kids: { type: 'array', items: { $ref: '#/$defs/node' } } }, errorMessage: { type: 'A node is an object.' } } }, $ref: '#/$defs/node' },
}

const VALUES = [
  undefined, null, 0, '', 'a', true, [], {},
  { email: '' }, { email: 'a' }, { email: 'abc' }, { email: 3 },
  { email: '', password: '' }, { email: 'ada', password: 'short' }, { email: 'ada@example.com', password: 'correct horse' }, { email: 1, password: null }, { email: 'a@localhost', password: '12345678' },
  { name: 1, age: -1, tags: [1, 'x', 2], more: 1 }, { name: 'a', age: 3 }, { name: '', kind: 'c', age: 1.5 }, { name: 'abcdef', kind: 3, age: 200, extra: 1 },
  { any: 5 }, { any: 'y' }, { any: { k: 1 } }, { pick: 'baz' }, { kind: 'c' }, { kind: 'c', name: 'x' }, { age: 20 }, { kind: 'c', age: 20 }, { name: 'a', other: 'b' },
  { tags: [1, 2] }, { tags: ['x', 3] }, { tags: 'x' },
  { user: 1 }, { user: { address: {} } }, { user: { address: { zip: 'abc' } } }, { user: { address: { zip: '12345' } } },
  { 'a/b': 1, 'c~d': 'x', errorMessage: 'y' }, JSON.parse('{"__proto__":1,"constructor":"x"}'),
  { a: 1, b: 2, c: 3 },
  { n: 3, s: 'nope', o: {}, u: [2, 2] }, { n: -2, s: '2024-01-01', o: { abc: 1 }, u: [1] }, { n: 'x', o: [], u: {} },
  { a: 1.5, list: [1, 'x'] }, { n: 1 }, { n: 'x' }, { '': 1 }, { a: 2 },
  { v: 1.5, kids: [{ v: 'x' }, 3, { kids: [{ v: 2.5 }] }] },
]

const FIELDS = ['code', 'keyword', 'instancePath', 'schemaPath', 'params', 'message']
const pick = (fields) => (e) => JSON.stringify(fields.map((f) => e[f]))
const shape = (r, fields, sorted) => {
  const list = (r.errors || []).map(pick(fields))
  if (sorted) list.sort()
  return JSON.stringify([r.valid, list])
}

let compared = 0
let custom = 0
const MESSAGES = new Set()
for (const s of Object.values(SCHEMAS)) {
  JSON.stringify(s, (k, v) => { if (k === 'errorMessage') JSON.stringify(v, (_, x) => { if (typeof x === 'string') MESSAGES.add(x); return x }); return v })
}

// One writer against the Validator: `validate` from the module, `want` the
// Validator, over every value.
function compare (label, name, validate, want, { fields = FIELDS, sorted = true } = {}) {
  for (const d of VALUES) {
    const w = want.validate(structuredClone(d))
    const r = validate(structuredClone(d))
    assert.strictEqual(r.valid, w.valid, `${label} ${name}: verdict on ${JSON.stringify(d)}`)
    assert.strictEqual(shape(r, fields, sorted), shape(w, fields, sorted), `${label} ${name}: errors on ${JSON.stringify(d)}`)
    compared++
    if ((w.errors || []).some((e) => MESSAGES.has(e.message))) custom++
  }
}

const failures = []
const check = (label, fn) => { try { fn() } catch (e) { e.message = label + ": " + e.message; failures.push(e) } }
const checkAsync = async (label, fn) => { try { await fn() } catch (e) { e.message = label + ": " + e.message; failures.push(e) } }

;(async () => {
  for (const [name, schema] of Object.entries(SCHEMAS)) {
    const want = new Validator(schema)
    // toStandaloneModule, every way it writes errors.
    for (const [label, opts, cmp] of [
      ['toStandaloneModule', {}, {}],
      ['toStandaloneModule order', { order: true }, { sorted: false }],
      ['toStandaloneModule onePass', { onePass: true }, {}],
      ['toStandaloneModule source', { source: true, sourceMap: require('../lib/source-positions').buildPositionMap(JSON.stringify(schema) || '{}'), schemaFile: 's.json' }, {}],
    ]) {
      check(label, () => {
        const src = aot.toStandaloneModule(new Validator(schema), { format: 'cjs', ...opts })
        assert.ok(src, `${label} ${name}: no module`)
        compare(label, name, load(src).validate, want, cmp)
      })
    }
    // plainErrors: the runtime's richErrors: false shape.
    check('toStandaloneModule plainErrors', () => {
      const src = aot.toStandaloneModule(new Validator(schema, {}), { format: 'cjs', plainErrors: true, source: false })
      assert.ok(src)
      compare('toStandaloneModule plainErrors', name, load(src).validate, new Validator(schema, { richErrors: false }), { fields: ['keyword', 'instancePath', 'schemaPath', 'params', 'message'] })
    })
    // Abort-early: the stub, as a Validator under abortEarly hands out.
    check('toStandaloneModule abortEarly', () => {
      const src = aot.toStandaloneModule(new Validator(schema), { format: 'cjs', abortEarly: true })
      compare('toStandaloneModule abortEarly', name, load(src).validate, new Validator(schema, { abortEarly: true }))
    })
    // The build API's own toStandaloneModule.
    check('build toStandaloneModule', () => {
      compare('build toStandaloneModule', name, load(buildLib.toStandaloneModule(schema, { format: 'cjs' })).validate, want)
    })
    // bundleStandalone and bundleCompact.
    for (const [label, write] of [
      ['bundleStandalone', () => aot.bundleStandalone(Validator, [schema], { format: 'cjs' })],
      ['bundleStandalone order', () => aot.bundleStandalone(Validator, [schema], { format: 'cjs', order: true })],
      ['bundleCompact', () => aot.bundleCompact(Validator, [schema], { format: 'cjs' })],
    ]) {
      check(label, () => {
        const fn = load(write())[0]
        assert.ok(fn, `${label} ${name}: no validator`)
        compare(label, name, fn, want, label.endsWith('order') ? { sorted: false } : {})
      })
    }
    // toStandalone, loaded back through fromStandalone, and the bundle through loadBundle.
    check('toStandalone', () => {
      const src = aot.toStandalone(new Validator(schema))
      if (src === null) return
      const v = Validator.fromStandalone(load(src), schema)
      compare('toStandalone', name, (d) => v.validate(d), want)
    })
    check('bundle', () => {
      const [v] = aot.loadBundle(Validator, load(aot.bundle(Validator, [schema])), [schema])
      compare('bundle', name, (d) => v.validate(d), want)
    })
  }

  // ata build, every mode, through the build API and the files it writes.
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ata-bem-'))
  try {
    const names = Object.keys(SCHEMAS)
    const files = names.map((n, i) => path.join(tmp, 'in', `s${i}.json`))
    fs.mkdirSync(path.join(tmp, 'in'))
    names.forEach((n, i) => fs.writeFileSync(files[i], JSON.stringify(SCHEMAS[n])))
    const modes = [
      ['ata build', { source: false }],
      ['ata build source', { source: true }],
      ['ata build errors shared', { source: false, errors: 'shared' }],
      ['ata build mode schema', { source: false, mode: 'schema' }],
      ['ata build abort-early', { source: false, abortEarly: true }],
      ['ata build one-pass', { source: false, onePass: true }],
      ['ata build order', { source: false, order: true }],
    ]
    for (const [label, opts] of modes) {
      await checkAsync(label, async () => {
        const out = path.join(tmp, label.replace(/ /g, '-'))
        const report = await buildLib.build({ globs: [path.join(tmp, 'in', '*.json')], outDir: out, format: 'cjs', types: false, ...opts })
        assert.deepStrictEqual(report.failed, [], `${label}: failed ${JSON.stringify(report.failed)}`)
        // The shared modes write the modules they name, or the comparison
        // below would be of self-contained modules only.
        if (opts.errors === 'shared' || opts.mode === 'schema') {
          const kind = opts.mode === 'schema' ? 'schema' : 'compact'
          const n = report.compiled.filter((c) => c.errors === kind).length
          assert.ok(n >= names.length - 4, `${label}: only ${n} of ${names.length} modules are ${kind} modules`)
        }
        for (let i = 0; i < names.length; i++) {
          check(label, () => {
            const file = path.join(out, `s${i}.compiled.cjs`)
            if (!fs.existsSync(file)) {
              const why = report.skipped.find((x) => x.input === files[i])
              assert.fail(`${label} ${names[i]}: no module (${why ? why.reason : 'not written'})`)
            }
            const mod = require(file)
            const want = new Validator(SCHEMAS[names[i]], opts.abortEarly ? { abortEarly: true } : undefined)
            compare(label, names[i], mod.validate, want, opts.order ? { sorted: false } : {})
          })
        }
      })
    }
    // --mode nodes: one ES module, errors with instancePath and message.
    await checkAsync('ata build mode nodes', async () => {
      const out = path.join(tmp, 'nodes.mjs')
      const r = await require('../lib/nodes-build').buildNodes({ globs: [path.join(tmp, 'in', '*.json')], output: out })
      const root = path.join(__dirname, '..')
      let text = fs.readFileSync(out, 'utf8')
      text = text.replace(/(["'])ata-validator\/kernels\1/g, JSON.stringify(pathToFileURL(path.join(root, 'lib/kernels/index.mjs')).href))
      text = text.replace(/(["'])ata-validator\1/g, JSON.stringify(pathToFileURL(path.join(root, 'index.mjs')).href))
      fs.writeFileSync(out, text)
      const mod = await import(pathToFileURL(out).href)
      for (let i = 0; i < names.length; i++) {
        check('ata build mode nodes', () => compare('ata build mode nodes', names[i], mod['s' + i].validate, new Validator(SCHEMAS[names[i]]), { fields: ['instancePath', 'message'] }))
      }
      // The nodes form takes fewer keywords than these schemas use: 8 of 25
      // are in it, and only those are compared with something other than the
      // Validator the module falls back to.
      assert.ok(r.nodes.length >= 8, `nodes: only ${r.nodes.length} of ${names.length} schemas in the nodes form`)
      // A schema with errorMessage and a reference stays on the Validator.
      for (const n of ['under a reference', 'draft-07 definitions', 'recursive']) {
        assert.ok(r.refused.some((x) => x.input === files[names.indexOf(n)] && x.reason === 'errorMessage with a reference'), `nodes: ${n} refused`)
      }
    })
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }

  // ata-validator/ir's specialize, which carries errorMessage itself and
  // refuses (with an `ir:` error) what it cannot carry.
  const irTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ata-bem-ir-'))
  let irRefused = 0
  try {
    const { specialize } = await import(pathToFileURL(path.join(__dirname, '../lib/ir/index.mjs')).href)
    const kernels = JSON.stringify(pathToFileURL(path.join(__dirname, '../lib/kernels/index.mjs')).href)
    let k = 0
    for (const [name, schema] of Object.entries(SCHEMAS)) {
      for (const richErrors of [true, false]) {
        await checkAsync('specialize', async () => {
          let src
          try { src = specialize(schema, { richErrors, smallFormats: true, useDefaults: false }) } catch (e) { if (!/^ir: /.test(e.message)) throw e; irRefused++; return }
          const file = path.join(irTmp, `m${k++}.mjs`)
          fs.writeFileSync(file, src.replace(/(['"])ata-validator\/kernels\1/g, kernels))
          const mod = await import(pathToFileURL(file).href)
          compare(`specialize richErrors ${richErrors}`, name, mod.validate, new Validator(schema, { richErrors, useDefaults: false }), { fields: richErrors ? FIELDS : ['keyword', 'instancePath', 'schemaPath', 'params', 'message'] })
        })
      }
    }
  } finally {
    fs.rmSync(irTmp, { recursive: true, force: true })
  }

  // The official suite, with an errorMessage put on every subschema: a
  // string on one, the object form on the next. Each module against the
  // Validator, generated error code and the one-pass function both.
  const suite = require('./suite-loader')
  const MAPS = new Set(['properties', 'patternProperties', '$defs', 'definitions', 'dependentSchemas', 'dependencies'])
  const DATA = new Set(['enum', 'const', 'default', 'examples'])
  const SCHEMA_KEYS = /^(type|properties|items|prefixItems|required|minimum|maximum|minLength|maxLength|pattern|format|enum|const|allOf|anyOf|oneOf|not|if|then|else|\$ref|additionalProperties|contains|minItems|maxItems|uniqueItems|multipleOf|exclusiveMinimum|exclusiveMaximum|minProperties|maxProperties|propertyNames|dependentRequired|dependentSchemas|unevaluatedProperties|unevaluatedItems|patternProperties|dependencies|additionalItems|minContains|maxContains)$/
  let n = 0
  const withMessages = (node) => {
    if (Array.isArray(node)) return node.map(withMessages)
    if (node === null || typeof node !== 'object') return node
    const out = {}
    let isSchema = false
    for (const key of Object.keys(node)) {
      const v = node[key]
      if (SCHEMA_KEYS.test(key)) isSchema = true
      let c
      if (DATA.has(key)) c = v
      else if (MAPS.has(key) && v !== null && typeof v === 'object' && !Array.isArray(v)) { c = {}; for (const m of Object.keys(v)) Object.defineProperty(c, m, { value: withMessages(v[m]), enumerable: true, writable: true, configurable: true }) }
      else c = withMessages(v)
      Object.defineProperty(out, key, { value: c, enumerable: true, writable: true, configurable: true })
    }
    if (isSchema && !('errorMessage' in out)) {
      n++
      out.errorMessage = n % 2 ? `m${n}` : { _: `f${n}`, type: `t${n}`, required: n % 4 ? `r${n}` : { foo: `rf${n}`, bar: `rb${n}` }, minimum: `min${n}` }
    }
    return out
  }
  let suiteModules = 0
  let suiteDocs = 0
  let suiteCustom = 0
  let suiteRefused = 0
  for (const dialect of Object.keys(suite.DIALECTS)) {
    if (!suite.HAVE_SUITE) break
    for (const { file: f, cases } of suite.files(dialect, { which: 'all' })) {
      for (const g of cases) {
        if (g.externalSchemas || JSON.stringify(g.schema).includes('localhost:1234')) continue
        if (g.schema === null || typeof g.schema !== 'object') continue
        const schema = withMessages(g.schema)
        let want
        try { want = new Validator(schema) } catch { continue }
        for (const opts of [{}, { onePass: true }]) {
          check('suite', () => {
            let src
            try { src = aot.toStandaloneModule(new Validator(schema), { format: 'cjs', source: false, ...opts }) } catch (e) {
              assert.match(e.message, /errorMessage/, `${dialect}/${f}: ${g.description}: threw without naming errorMessage`)
              suiteRefused++
              return
            }
            if (!src) return
            const mod = load(src)
            suiteModules++
            for (const t of g.tests) {
              let w
              try { w = want.validate(structuredClone(t.data)) } catch { continue }
              const r = mod.validate(structuredClone(t.data))
              const where = `${dialect}/${f}: ${g.description} ${opts.onePass ? 'one-pass' : 'generated'}: ${JSON.stringify(t.data).slice(0, 80)}`
              assert.strictEqual(r.valid, w.valid, where + ': verdict')
              assert.strictEqual(shape(r, FIELDS, true), shape(w, FIELDS, true), where)
              suiteDocs++
              if ((w.errors || []).some((e) => /^(m|f|t|r|rf|rb|min)\d+$/.test(e.message))) suiteCustom++
            }
          })
        }
      }
    }
  }

  // Refusals. A schema whose error code the generator declines would report
  // every failure as the one ATA9000 error, with none of its messages: every
  // writer refuses it by name. Without errorMessage the same schema still
  // ships, degraded and said so, as before.
  check('refusal', () => {
    const declined = { $defs: { base: { properties: { on: { type: 'boolean' }, id: { type: 'string', format: 'odd' } } } }, type: 'object', allOf: [{ $ref: '#/$defs/base' }], unevaluatedProperties: false }
    const withMessage = { ...declined, errorMessage: 'Something is wrong.' }
    const formats = { odd: (x) => x.length % 2 === 1 }
    let warned = 0
    assert.ok(aot.toStandaloneModule(new Validator(declined, { formats }), { format: 'cjs', onWarning: () => warned++ }), 'without errorMessage the module ships')
    assert.strictEqual(warned, 1, 'and says it has no error detail')
    assert.throws(() => aot.toStandaloneModule(new Validator(withMessage, { formats }), { format: 'cjs', onWarning: () => {} }), /^Error: toStandaloneModule: this schema has errorMessage/)
    // An abort-early module hands out the stub anyway: nothing to refuse.
    assert.ok(aot.toStandaloneModule(new Validator(withMessage, { formats }), { format: 'cjs', abortEarly: true }))
  })
  check('refusal bundles', () => {
    const declined = { $defs: { base: { properties: { on: { type: 'boolean' }, id: { type: 'string', format: 'odd' } } } }, type: 'object', allOf: [{ $ref: '#/$defs/base' }], unevaluatedProperties: false, errorMessage: 'Something is wrong.' }
    const formats = { odd: (x) => x.length % 2 === 1 }
    for (const [fn, re] of [['bundleStandalone', /^Error: bundleStandalone: a schema has errorMessage/], ['bundleCompact', /^Error: bundleCompact: a schema has errorMessage/]]) {
      assert.throws(() => aot[fn](Validator, [declined], { formats }), re)
    }
  })

  // Schema-source frames, which a development build writes, keep the older
  // collector. Where it declines a schema with errorMessage the module takes
  // the one-pass function instead, without the frames, and says so; it
  // neither refuses nor drops the messages.
  check('source frames', () => {
    const schema = { $defs: { base: { properties: { on: { type: 'boolean' }, id: { type: 'string' } } } }, type: 'object', allOf: [{ $ref: '#/$defs/base' }], unevaluatedProperties: false, errorMessage: 'Something is wrong.' }
    const text = JSON.stringify(schema)
    const warned = []
    const src = aot.toStandaloneModule(new Validator(schema), { format: 'cjs', source: true, sourceMap: require('../lib/source-positions').buildPositionMap(text), schemaFile: 's.json', onWarning: (w, i) => warned.push(i && i.kind) })
    assert.deepStrictEqual(warned, ['source-frames'])
    const mod = load(src)
    const want = new Validator(schema)
    for (const d of [{ on: 1, x: 2 }, { id: 3 }, { on: true }]) assert.strictEqual(shape(mod.validate(d), FIELDS, true), shape(want.validate(d), FIELDS, true))
  })

  // The writers that do not carry errorMessage decline the schema, and the
  // caller keeps it on the runtime: the compile-away of a bundler plugin
  // (every form it asks for), the defaults source it reads, and the table
  // and closure writers of ata-validator/ir.
  await checkAsync('declined', async () => {
    const schema = SCHEMAS['the report']
    for (const o of [{}, { verdictOnly: true }, { errorRuntime: 'ata-validator/error-runtime' }, { plainErrors: true }, { onePass: true }, { order: true }]) {
      assert.strictEqual(buildLib.compiledModuleFor(schema, { format: 'esm', ...o }), null, `compiledModuleFor ${JSON.stringify(o)}`)
    }
    assert.strictEqual(buildLib.defaultsSource({ type: 'object', properties: { a: { type: 'string', default: 'x', errorMessage: 'A.' } } }), null)
    const ir = await import(pathToFileURL(path.join(__dirname, '../lib/ir/index.mjs')).href)
    assert.strictEqual(ir.tableModule(schema, {}), null)
    assert.strictEqual(ir.tablePlan(schema, {}), null)
    assert.strictEqual(ir.closureModule(schema, { richErrors: false }), null)
  })

  // A schema without errorMessage gets the module it got before: none of the
  // message code is written.
  check('no errorMessage', () => {
    const plain = { type: 'object', properties: { email: { type: 'string', minLength: 3 } }, required: ['email'] }
    for (const src of [
      aot.toStandaloneModule(new Validator(plain), { format: 'cjs' }),
      aot.toStandaloneModule(new Validator(plain), { format: 'esm', onePass: true }),
      aot.toStandalone(new Validator(plain)),
      aot.bundleStandalone(Validator, [plain]),
      aot.bundleCompact(Validator, [plain]),
    ]) assert.ok(!src.includes('_ataMsg') && !src.includes('applyErrorMessages'), 'no message code in a module without errorMessage')
  })

  if (failures.length) {
    for (const e of failures) console.error('FAIL ' + e.message.split('\n')[0])
    console.error(`${failures.length} writer checks failed`)
    process.exit(1)
  }
  assert.ok(custom > 200, `only ${custom} comparisons had a custom message`)
  if (suite.HAVE_SUITE) assert.ok(suiteModules > 2000 && suiteCustom > 1000, `suite: ${suiteModules} modules, ${suiteCustom} documents with a custom message`)
  console.log(`build errorMessage: ${compared} comparisons, ${custom} with a custom message; suite with messages added: ${suiteModules} modules, ${suiteDocs} documents, ${suiteCustom} with a custom message, ${suiteRefused} refused by name; specialize refused ${irRefused}; every writer matches the Validator`)
})().catch((e) => { console.error(e); process.exit(1) })
