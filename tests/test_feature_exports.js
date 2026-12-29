'use strict'

// The per-feature exports of the 2.0 Validator (package.json "exports",
// ./features/<name> for each name): ata-validator/features/<name> for each
// feature and featuresFor() from ata-validator/features. Each resolves through
// the package's own exports: the import form to the piece the table core takes
// (lib/core/table/pieces/<name>.mjs, or for a format and uri the ES module
// twin under lib/features that carries the piece's marks), the require() form
// to lib/features/<name>.js, or for the names 2.0.0-rc.1 did not have to
// lib/core/table/pieces/require.js. Each piece registers on the plugin's core
// (lib/core/table/entry.mjs, an instance of its own per feature, since a
// registration is the module's) and turns a refusal naming it into an answer.
// A bundle of one export carries that feature's module and no other's.

const assert = require('node:assert')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const esbuild = require('esbuild')
// The 2.0 files are loaded here by path, where no entry has registered
// IDNA2008 for them: ata-validator/idna does, as the Node entries do.
require('../idna.js')
const { execFileSync } = require('node:child_process')
const { TSC_JS } = require('./_tsc.js')

const ROOT = path.join(__dirname, '..')
// A table core with nothing registered, a module instance of its own.
let made = 0
const fresh = async () => (await import(pathToFileURL(path.join(ROOT, 'lib/core/table/entry.mjs')).href + '?fresh=' + made++)).Validator
// A format is refused by the name of its group, which featuresFor() turns
// into the per-name feature.
// patternFallback is refused as an option the constructor does not know.
const refusal = (name) => (e) => e instanceof Error && e.message.startsWith('ata2: ') && (name === 'patternFallback' && e.message === 'ata2: option patternFallback' || e.message.endsWith(` needs 'ata-validator/features/${name}'`) || /^format[A-Z]/.test(name) && /^ata2: format \S+ needs 'ata-validator\/features\/(formats|uri)'$/.test(e.message))

// For each export name: the file under lib/features/, a schema and options
// that need it, and a document to check.
const { NAMES, featureOf } = require('../lib/gates.js')
const URI = ['uri', 'uri-reference', 'iri', 'iri-reference']
// The formats and uri groups, which featuresFor() no longer names: each
// stands for every per-name feature it holds.
const GROUPS = { formats: NAMES.filter((n) => !URI.includes(n)), uri: URI }
const CASES = {
  ...Object.fromEntries(NAMES.map((n) => [featureOf(n), [featureOf(n) + '.js', { format: n }, {}, 'x y']])),
  draft7: ['draft7.js', { $schema: 'http://json-schema.org/draft-07/schema#', items: [{ type: 'string' }] }, {}, [1]],
  defaults: ['defaults.js', { properties: { a: { default: 1 } } }, { useDefaults: true }, {}],
  uniqueItems: ['uniqueItems.js', { uniqueItems: true }, {}, [1, 1]],
  branchCollapse: ['branchCollapse.js', { anyOf: [{ type: 'string' }] }, {}, 1],
  patterns: ['patterns.js', { pattern: '(a+)+b' }, {}, 'aab'],
  patternFallback: ['patternFallback.js', { pattern: '^(a)\\1$' }, { patternFallback: () => ({ test: (s) => s === 'magic' }) }, 'magic'],
  richErrors: ['richErrors.js', { type: 'string' }, { richErrors: true }, 1],
  verbose: ['verbose.js', { type: 'string' }, { verbose: true }, 1],
  metaschemas: ['metaschemas.js', { $ref: 'https://json-schema.org/draft/2020-12/schema' }, {}, { type: 1 }],
  errorMessages: ['errorMessages.js', { type: 'string', errorMessage: 'a string' }, {}, 1],
  coerceTypes: ['coerceTypes.js', { type: 'number' }, { coerceTypes: true }, '1'],
  formatsOff: ['formatsOff.js', { type: 'string' }, { assertFormat: false }, 'x'],
  removeAdditional: ['removeAdditional.js', { type: 'object', additionalProperties: false }, { removeAdditional: true }, { a: 1 }],
  codegen: ['codegen.js', null, null, null],
  standardSchema: ['standardSchema.js', null, null, null],
  pattern: ['pattern', { pattern: '^a' }, {}, 'b'],
  deepEqual: ['deepEqual', { const: [1] }, {}, [2]],
  more: ['more', { dependentRequired: { a: ['b'] } }, {}, { a: 1 }],
  unevaluated: ['unevaluated', { unevaluatedProperties: false }, {}, { a: 1 }],
  dynamic: ['dynamic', { $dynamicAnchor: 'a', $dynamicRef: '#a' }, {}, 1],
  resources: ['resources', { $ref: 'b.json' }, { schemas: [{ $id: 'b.json', type: 'string' }] }, 1],
  abortEarly: ['abortEarly', { type: 'string' }, { abortEarly: true }, 1],
}
// The names 2.0.0-rc.1 did not have, which lax, branches and order join:
// their require() form is lib/core/table/pieces/require.js.
const NEW = ['pattern', 'deepEqual', 'more', 'unevaluated', 'dynamic', 'resources', 'lax', 'branches', 'order', 'abortEarly']
const requireFile = (n) => NEW.includes(n) ? path.join(ROOT, 'lib/core/table/pieces/require.js') : path.join(ROOT, 'lib/features', n + '.js')
const pieceFile = (n) => /^format[A-Z]/.test(n) && !/^formatIdn/.test(n) || n === 'uri' ? 'lib/features/' + n + '.mjs' : 'lib/core/table/pieces/' + n + '.mjs'

// A format piece imported is the ES module twin of the CommonJS file
// (scripts/gen-group-copies.js) with the piece's marks (e, shared): the same
// name, the same check names, and each check the same text. Frozen, as the
// CommonJS file is.
const twin = (name, a, b) => {
  assert.notStrictEqual(a, b, name + ': the import is the ES module twin')
  assert.ok(Object.isFrozen(a), name + ': frozen')
  assert.strictEqual(a.name, b.name, name + ': registers under the same name')
  assert.deepStrictEqual(Object.keys(a).filter((k) => k !== 'e' && k !== 'shared'), Object.keys(b), name + ': the same members, and the marks of a piece')
  assert.ok(Object.hasOwn(a, 'e') && a.shared === 1, name + ': a piece the verdict core also takes')
  assert.deepStrictEqual(Object.keys(a.checks), Object.keys(b.checks), name + ': the same checks')
  for (const k of Object.keys(a.checks)) assert.strictEqual(String(a.checks[k]), String(b.checks[k]), name + ': the check of ' + k + ' is the same text')
  if (b.idna) assert.strictEqual(String(a.idna), String(b.idna), name + ': the same idna question')
}

;(async () => {
  const index = await import('ata-validator/features')
  // The groups register every name they hold, for a caller that has not
  // moved to the per-name features.
  for (const [g, names] of Object.entries(GROUPS)) {
    const m = await import('ata-validator/features/' + g)
    assert.strictEqual(require.resolve('ata-validator/features/' + g), path.join(ROOT, 'lib/features', g + '.js'), g + ': the require() form is lib/features/' + g + '.js')
    assert.ok(Object.hasOwn(m[g], 'e'), g + ': the import form is a piece')
    for (const n of names) {
      assert.deepStrictEqual(index.featuresFor({ format: n }), [featureOf(n)], n + ': featuresFor() names ' + featureOf(n))
      const V = await fresh()
      assert.throws(() => new V({ format: n }).validate('x'), (e) => /^ata2: format \S+ needs 'ata-validator\/(features\/formats|features\/uri|idna)'$/.test(e.message), n + ': refused without ' + g)
      V.use(m[g])
      assert.strictEqual(typeof new V({ format: n }).validate('x y').valid, 'boolean', n + ': answered with ' + g)
    }
  }
  assert.strictEqual(typeof index.featuresFor, 'function', 'ata-validator/features exports featuresFor')
  assert.strictEqual(typeof index.joinFeatures, 'function', 'ata-validator/features exports joinFeatures')
  assert.deepStrictEqual(index.joinFeatures(['formatDate', 'draft7'], ['formats']), ['draft7', 'formats'], 'joinFeatures drops what a group holds')
  for (const [name, [, schema, opts, doc]] of Object.entries(CASES)) {
    const m = await import('ata-validator/features/' + name)
    assert.ok(m[name] && typeof m[name] === 'object', name + ': exported by name')
    assert.strictEqual(require.resolve('ata-validator/features/' + name), requireFile(name), name + ': the require() form')
    const req = require(requireFile(name))[name]
    assert.ok(req && typeof req.name === 'string', name + ': the require() form exports it by name')
    assert.strictEqual(m[name], (await import(pathToFileURL(path.join(ROOT, pieceFile(name))).href))[name], name + ': the import form is ' + pieceFile(name))
    if (/^format[A-Z]/.test(name) && !/^formatIdn/.test(name)) twin(name, m[name], req)
    const V = await fresh()
    if (name === 'standardSchema') {
      assert.ok(!index.featuresFor({ type: 'string' }).includes('standardSchema'))
      V.use(m.standardSchema)
      assert.deepStrictEqual(new V({ type: 'string' })['~standard'].validate(1).issues.map((i) => i.path), [[]], 'standardSchema: answered once registered')
      continue
    }
    // Neither is named by featuresFor(): the engine needs neither for a
    // verdict. Registered, a validator answers.
    if (name === 'codegen' || name === 'branchCollapse') {
      assert.ok(!index.featuresFor(schema || { type: 'string' }).includes(name), name + ': not named by featuresFor')
      V.use(m[name])
      assert.strictEqual(new V(schema || { type: 'string' }).validate(doc === null ? 1 : doc).valid, false, name + ': registered, a validator answers')
      continue
    }
    // A default is an annotation unless the caller asks for filling, so
    // featuresFor() names defaults only under useDefaults: true.
    if (name === 'defaults') assert.ok(!index.featuresFor(schema).includes(name), name + ': not named without useDefaults: true')
    if (name === 'resources') assert.deepStrictEqual(index.featuresFor(schema, opts), ['resources'])
    const names = index.featuresFor(schema, opts)
    assert.ok(names.includes(name), name + ': named by featuresFor: ' + names)
    const others = await Promise.all(names.filter((n) => n !== name).map(async (n) => (await import('ata-validator/features/' + n))[n]))
    if (others.length) V.use(...others)
    assert.throws(() => { const v = new V(schema, opts); v.validate(structuredClone(doc)) }, refusal(name), name + ': refused without it')
    V.use(m[name])
    const r = new V(schema, opts).validate(structuredClone(doc))
    assert.strictEqual(typeof r.valid, 'boolean', name + ': answered once registered')
  }

  // patternFallback on the table core: the function of the case answered, and
  // 'reject' refuses the schema.
  {
    const V = await fresh()
    for (const n of ['pattern', 'patterns', 'patternFallback']) V.use((await import('ata-validator/features/' + n))[n])
    const [, schema, opts] = CASES.patternFallback
    assert.deepStrictEqual(['magic', 'aa'].map((d) => new V(schema, opts).validate(d).valid), [true, false])
    assert.throws(() => new V(schema, { patternFallback: 'reject' }).validate('aa'), /at #\/pattern is outside the linear-time engine/)
  }

  // What a bundle of each export carries, from the package's exports as a page's bundler reads them.
  const carried = async (spec) => {
    const r = await esbuild.build({ stdin: { contents: `export * from ${JSON.stringify(spec)}`, resolveDir: ROOT }, bundle: true, write: false, format: 'esm', platform: 'browser', metafile: true, logLevel: 'silent' })
    return Object.keys(r.metafile.inputs).map((f) => f.replace(/^.*?lib\//, 'lib/'))
  }
  // An import takes the piece's file.
  const own = Object.fromEntries(Object.keys(CASES).concat(Object.keys(GROUPS)).map((n) => [n, pieceFile(n)]))
  for (const name of Object.keys(own)) {
    const files = await carried('ata-validator/features/' + name)
    // The uri group reads the formats group's module; dynamic and the
    // meta-schemas carry resources (featuresFor() does not name it beside them).
    const with_ = { uri: 'formats', dynamic: 'resources', metaschemas: 'resources' }
    for (const [other, f] of Object.entries(own)) if (other !== name && with_[name] !== other) assert.ok(!files.includes(f), `ata-validator/features/${name} leaves out ${f}`)
    assert.ok(files.includes(own[name]), `ata-validator/features/${name} carries ${own[name]}`)
  }
  // A per-name feature carries the shared parts its check reads, and no other.
  const parts = (files) => files.filter((f) => f.startsWith('lib/fmt/')).sort()
  assert.deepStrictEqual(parts(await carried('ata-validator/features/formatDate')), ['lib/fmt/pair.mjs'])
  for (const name of ['formatTime', 'formatDateTime']) {
    assert.deepStrictEqual(parts(await carried('ata-validator/features/' + name)), ['lib/fmt/dateTime.mjs', 'lib/fmt/pair.mjs'])
  }
  assert.ok(!(await carried('ata-validator/features/formatUriReference')).includes('lib/fmt/URI_FAST.mjs'), 'formatUriReference leaves out URI_FAST')
  // featuresFor() builds as the first call does, so it carries the pieces.
  const files = await carried('ata-validator/features')
  for (const f of ['lib/validator-small.js', 'lib/engine-small.js', 'lib/validator-full.js']) assert.ok(!files.includes(f), 'ata-validator/features leaves out ' + f)
  // The declarations.
  execFileSync(process.execPath, [TSC_JS, '--noEmit', '--strict', '--module', 'nodenext', '--moduleResolution', 'nodenext', path.join(__dirname, 'feature_exports_types.ts')], { cwd: ROOT, stdio: 'inherit' })
  console.log(`ok: ${Object.keys(CASES).length} feature exports resolve and register on the table core; the declarations type-check`)
})().catch((e) => { console.error(e); process.exit(1) })
