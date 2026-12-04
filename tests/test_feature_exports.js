'use strict'

// The per-feature exports of the 2.0 Validator (package.json "exports", the
// pattern ./features/* over lib/features/*.js, imported by name):
// ata-validator/features/<name> for each feature and featuresFor() from
// ata-validator/features. Each resolves through the package's own exports,
// registers on the plugin's core (lib/validator-small.js, a copy of its own
// per feature, since a registration is the module's), and turns a refusal
// naming it into an answer. A bundle of one export carries that feature's
// module and no other's, and one of featuresFor() carries none but the two
// it reads (draft7, metaschemas).

const assert = require('node:assert')
const path = require('node:path')
const esbuild = require('esbuild')
// The 2.0 files are loaded here by path, where no entry has registered
// IDNA2008 for them: they name the stand-in (lib/idna.browser.js), which
// refuses idn-hostname and idn-email until something registers the checks.
// ata-validator/idna does, as the Node entries of the 2.0 Validator do
// (index.v2.node.js), so the answers below are Node's.
require('../idna.js')
const { execFileSync } = require('node:child_process')
const { TSC_JS } = require('./_tsc.js')

const ROOT = path.join(__dirname, '..')
const FRESH = ['validator-small.js', 'groups.js', 'engine-small.js'].map((f) => path.join(ROOT, 'lib', f))
const fresh = () => { for (const f of FRESH) delete require.cache[f]; const V = require(FRESH[0]).Validator; for (const f of FRESH) delete require.cache[f]; return V }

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
}

// A format piece imported is the ES module twin of the CommonJS file
// (scripts/gen-group-copies.js): the same name, the same check names, and
// each check the same text.
const twin = (name, a, b) => {
  assert.notStrictEqual(a, b, name + ': the import is the ES module twin')
  assert.ok(Object.isFrozen(a), name + ': frozen')
  assert.strictEqual(a.name, b.name, name + ': registers under the same name')
  assert.deepStrictEqual(Object.keys(a), Object.keys(b), name + ': the same members')
  assert.deepStrictEqual(Object.keys(a.checks), Object.keys(b.checks), name + ': the same checks')
  for (const k of Object.keys(a.checks)) assert.strictEqual(String(a.checks[k]), String(b.checks[k]), name + ': the check of ' + k + ' is the same text')
  if (b.idna) assert.strictEqual(String(a.idna), String(b.idna), name + ': the same idna question')
}

;(async () => {
  const index = await import('ata-validator/features')
  // The groups still register every name they hold, for a caller that has
  // not moved to the per-name features.
  for (const [g, names] of Object.entries(GROUPS)) {
    const m = await import('ata-validator/features/' + g)
    assert.strictEqual(require.resolve('ata-validator/features/' + g), path.join(ROOT, 'lib/features', g + '.js'), g + ': resolves to lib/features/' + g + '.js')
    twin(g, m[g], require(path.join(ROOT, 'lib/features', g + '.js'))[g])
    for (const n of names) {
      assert.deepStrictEqual(index.featuresFor({ format: n }), [featureOf(n)], n + ': featuresFor() names ' + featureOf(n))
      const V = fresh()
      assert.throws(() => new V({ format: n }).validate('x'), (e) => e.message === `ata2: ${featureOf(n)}, Validator.use(${featureOf(n)})`, n + ': refused without ' + g)
      V.use(m[g])
      assert.strictEqual(typeof new V({ format: n }).validate('x y').valid, 'boolean', n + ': answered with ' + g)
    }
  }
  assert.strictEqual(typeof index.featuresFor, 'function', 'ata-validator/features exports featuresFor')
  assert.strictEqual(typeof index.joinFeatures, 'function', 'ata-validator/features exports joinFeatures')
  assert.deepStrictEqual(index.joinFeatures(['formatDate', 'draft7'], ['formats']), ['draft7', 'formats'], 'joinFeatures drops what a group holds')
  for (const [name, [file, schema, opts, doc]] of Object.entries(CASES)) {
    const m = await import('ata-validator/features/' + name)
    assert.ok(m[name] && typeof m[name] === 'object', name + ': exported by name')
    // The export is the CommonJS module itself, no layer over it, or for a
    // format piece its ES module twin.
    assert.strictEqual(require.resolve('ata-validator/features/' + name), path.join(ROOT, 'lib/features', name + '.js'), name + ': resolves to lib/features/' + name + '.js')
    if (/^format[A-Z]/.test(name)) twin(name, m[name], require(path.join(ROOT, 'lib/features', file))[name])
    else assert.strictEqual(m[name], require(path.join(ROOT, 'lib/features', file))[name], name + ': the feature of lib/features/' + file)
    const V = fresh()
    if (name === 'standardSchema') {
      // Never named by featuresFor(): the plugin decides it from where a
      // validator goes. Withheld, reading `~standard` throws the refusal.
      assert.ok(!index.featuresFor({ type: 'string' }).includes('standardSchema'))
      const v = new V({ type: 'string' })
      assert.throws(() => v['~standard'], { message: 'ata2: standardSchema, Validator.use(standardSchema)' }, 'standardSchema: refused without it')
      V.use(m.standardSchema)
      assert.deepStrictEqual(v['~standard'].validate(1), { issues: [{ message: 'must be string', path: [] }] }, 'standardSchema: answered once registered')
      assert.strictEqual(v['~standard'], v['~standard'], 'standardSchema: one object per validator')
      continue
    }
    if (name === 'patternFallback') {
      // An option the Validator does not know until the feature is
      // registered: refused as any unknown option, and named by featuresFor().
      assert.ok(index.featuresFor(schema, opts).includes(name), name + ': named by featuresFor')
      assert.throws(() => new V(schema, opts), { message: 'ata2: option patternFallback' }, name + ': the option is unknown without it')
      V.use(...(await Promise.all(index.featuresFor(schema).map(async (n) => (await import('ata-validator/features/' + n))[n]))), m[name])
      assert.strictEqual(new V(schema, opts).validate(doc).valid, true, name + ': answered once registered')
      continue
    }
    if (name === 'codegen') {
      V.use(m.codegen)
      assert.strictEqual(await new V({ type: 'string' })._tierUp(), true, 'codegen: registered, a validator tiers up')
      continue
    }
    // A default is an annotation unless the caller asks for filling, so
    // featuresFor() names defaults only under useDefaults: true.
    if (name === 'defaults') assert.ok(!index.featuresFor(schema).includes(name), name + ': not named without useDefaults: true')
    // The others a schema needs come from their own exports too.
    const names = index.featuresFor(schema, opts)
    assert.ok(names.includes(name), name + ': named by featuresFor: ' + names)
    const others = await Promise.all(names.filter((n) => n !== name).map(async (n) => (await import('ata-validator/features/' + n))[n]))
    if (others.length) V.use(...others)
    assert.throws(() => new V(schema, opts).validate(structuredClone(doc)), (e) => e.message.startsWith('ata2: ') && e.message.includes('Validator.use(' + name + ')'), name + ': refused without it')
    V.use(m[name])
    const r = new V(schema, opts).validate(structuredClone(doc))
    assert.strictEqual(typeof r.valid, 'boolean', name + ': answered once registered')
  }

  // What a bundle of each export carries, from the package's exports as a page's bundler reads them.
  const carried = async (spec) => {
    const r = await esbuild.build({ stdin: { contents: `export * from ${JSON.stringify(spec)}`, resolveDir: ROOT }, bundle: true, write: false, format: 'esm', platform: 'browser', metafile: true, logLevel: 'silent' })
    return Object.keys(r.metafile.inputs).map((f) => f.replace(/^.*?lib\//, 'lib/'))
  }
  // An import of a format piece takes its ES module twin.
  const own = Object.fromEntries(Object.entries(CASES).map(([n, [f]]) => [n, 'lib/features/' + (/^format[A-Z]/.test(n) ? f.replace(/\.js$/, '.mjs') : f)]))
  for (const g of Object.keys(GROUPS)) own[g] = 'lib/features/' + g + '.mjs'
  for (const name of Object.keys(own)) {
    const files = await carried('ata-validator/features/' + name)
    // A group is one module; the uri group reads the formats group's.
    const mine = (other) => other === name || (name === 'uri' && other === 'formats')
    for (const [other, f] of Object.entries(own)) assert.strictEqual(files.includes(f), mine(other), `ata-validator/features/${name} ${mine(other) ? 'carries' : 'leaves out'} ${f}`)
  }
  // A per-name feature carries the shared parts its check reads, and no other.
  const parts = (files) => files.filter((f) => f.startsWith('lib/fmt/')).sort()
  assert.deepStrictEqual(parts(await carried('ata-validator/features/formatDate')), ['lib/fmt/pair.mjs'])
  assert.deepStrictEqual(parts(await carried('ata-validator/features/formatTime')), [])
  assert.ok(!(await carried('ata-validator/features/formatUriReference')).includes('lib/fmt/URI_FAST.mjs'), 'formatUriReference leaves out URI_FAST')
  const files = await carried('ata-validator/features')
  for (const [other, f] of Object.entries(own)) assert.strictEqual(files.includes(f), other === 'draft7' || other === 'metaschemas' || other === 'formatsOff', `ata-validator/features and ${f}`)
  for (const f of ['lib/enrich-error.js', 'lib/fmt/ipv6.js', 'lib/unique-dup.js', 'lib/branch-collapse.js', 'lib/defaults.js', 'lib/mutators.js', 'lib/safe-regex.js']) assert.ok(!files.includes(f), 'ata-validator/features leaves out ' + f)
  // The declarations.
  execFileSync(process.execPath, [TSC_JS, '--noEmit', '--strict', '--module', 'nodenext', '--moduleResolution', 'nodenext', path.join(__dirname, 'feature_exports_types.ts')], { cwd: ROOT, stdio: 'inherit' })
  console.log(`ok: ${Object.keys(CASES).length} feature exports resolve and register; featuresFor() carries draft7, the meta-schemas and formatsOff only; the declarations type-check`)
})().catch((e) => { console.error(e); process.exit(1) })
