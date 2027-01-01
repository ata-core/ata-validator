'use strict'

// Two rules of the 2.0 browser and worker entries, on bundles built the ways
// users build them.
//
// 1. One engine. `workerd` and `edge-light` resolve to the browser entry's
//    Validator, and a bundle holds the same files whether it is built with
//    esbuild's browser platform (wrangler leaves the platform unset, which is
//    this), with the neutral platform and the `browser` field read, or with
//    the neutral platform and no `browser` field at all. Before this the
//    worker conditions named an entry with a second engine, and a neutral
//    build carried nine files the `browser` field kept out of the other, one
//    of which (IDNA2008) changed answers.
//
// 2. `idn-hostname` and `idn-email` are refused where IDNA2008 is absent.
//    None of these bundles carries it unless the page imports
//    `ata-validator/idna`. The root import has one piece per format in use
//    and none for these two: alone, and with the idna import alone, it
//    refuses them for the formats group ('ata-validator/features/formats');
//    with the group it is held to the same rules as `ata-validator/v2`,
//    without the import and with it. Without the import a schema that asserts one of
//    the two formats is refused by name on the validator's first call, where
//    it was accepted unchecked; with it the format is checked as Node checks
//    it. `assertFormat: false` makes a format an annotation, so nothing is
//    refused, and a function the caller gives for the name is the check, as
//    for every other format.
//
// A refusal comes where every `ata2:` refusal comes: the first call builds
// the validator (the constructor reads nothing). A format reached only
// through a reference into a registered document is refused by the call that
// first reaches it. Never is a document answered without the check.
//
// `hostname` is not refused: without the import it is held to letters,
// digits and hyphens, and a name with an `xn--` label, which only IDNA2008
// can tell from an invalid one, is rejected whether or not it is valid
// (lib/idna.browser.js). It was accepted before. With the import it is
// checked as Node checks it.

const assert = require('assert')
const path = require('path')
const fs = require('fs')
const os = require('os')
const vm = require('vm')
const suite = require('./suite-loader')
const { Validator: NodeValidator } = require('..')

let esbuild
try { esbuild = require('esbuild') } catch { console.log('skip: esbuild is not installed'); process.exit(0) }

const root = path.join(__dirname, '..')
const pkg = require(path.join(root, 'package.json'))
const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ata-idna-refusal-')))
fs.mkdirSync(path.join(dir, 'node_modules'))
fs.symlinkSync(root, path.join(dir, 'node_modules', 'ata-validator'), 'junction')

// The export map: the worker conditions name the files the browser condition
// names, and no condition of the root names the entry with the verdict core.
{
  const dot = pkg.exports['.']
  for (const c of ['workerd', 'edge-light', 'browser']) assert.deepStrictEqual([dot[c].import, dot[c].module || dot[c].require], ['./index.v2.browser.mjs', './index.v2.browser.js'], c)
  assert.ok(!JSON.stringify(dot).includes('index.v2.edge'), 'no condition of the root names the two-engine entry')
  console.log('ok: workerd and edge-light name the browser entry in the export map')
}

// How a bundle is built. `wrangler` is what wrangler 4 hands esbuild: the
// platform unset (esbuild's default, browser) and its three conditions.
const BUILDS = {
  'browser': { platform: 'browser' },
  'workerd, platform unset (wrangler)': { conditions: ['workerd', 'worker', 'browser'] },
  'workerd, neutral': { platform: 'neutral', conditions: ['workerd', 'worker', 'browser'], mainFields: ['browser', 'module', 'main'] },
  'workerd, neutral, no browser field': { platform: 'neutral', conditions: ['workerd', 'worker'], mainFields: ['module', 'main'] },
  'edge-light, platform unset': { conditions: ['edge-light', 'worker', 'browser'] },
  'edge-light, neutral': { platform: 'neutral', conditions: ['edge-light', 'worker', 'browser'], mainFields: ['browser', 'module', 'main'] },
  'edge-light, neutral, no browser field': { platform: 'neutral', conditions: ['edge-light'], mainFields: ['module', 'main'] },
}

const IDNA = "import 'ata-validator/idna'\n"
// ata-validator/v2 is the Validator on the table core, which holds no format
// check: a page registers them (the formats piece), and here every piece the
// other shapes can need (ata-validator/features/groups). With them
// registered and IDNA2008 not imported, the two idn formats are refused by name.
const FULL = "import { Validator } from 'ata-validator/v2'\nimport { formats } from 'ata-validator/features/formats'\nimport { formatsOff } from 'ata-validator/features/formatsOff'\nimport { all } from 'ata-validator/features/groups'\nValidator.use(...all, formats, formatsOff)\n"
const BARE = "import { Validator } from 'ata-validator'\n"
const ROOT_GROUP = "import { formats } from 'ata-validator/features/formats'\nValidator.use(formats)\n"
// By require() alone, with the pieces the shapes below need beside the formats.
const FULL_CJS = "const { Validator } = require('ata-validator/v2')\nValidator.use(require('ata-validator/features/formats').formats, require('ata-validator/features/formatsOff').formatsOff" + ['resources', 'more', 'deepEqual', 'unevaluated', 'dynamic', 'pattern', 'uniqueItems', 'branchCollapse', 'defaults', 'draft7'].map((n) => `, require('ata-validator/features/${n}').${n}`).join('') + ")\n"
// The plugin's core with what featuresFor() names for the schemas below, as
// the build plugin writes it, and the entry that keeps the verdict core.
const CORE = "import { Validator } from 'ata-validator/v2/plugin-core'\n" + ['formatIdnHostname', 'formatIdnEmail', 'formatHostname', 'branchCollapse', 'defaults', 'formatsOff', 'resources', 'more', 'deepEqual', 'unevaluated', 'dynamic', 'pattern', 'uniqueItems'].map((n) => `import { ${n} } from 'ata-validator/features/${n}'\n`).join('') + 'Validator.use(formatIdnHostname, formatIdnEmail, formatHostname, branchCollapse, defaults, formatsOff, resources, more, deepEqual, unevaluated, dynamic, pattern, uniqueItems)\n'
const CORE_GROUP = "import { Validator } from 'ata-validator/v2/plugin-core'\nimport { formats } from 'ata-validator/features/formats'\nimport { branchCollapse } from 'ata-validator/features/branchCollapse'\nimport { defaults } from 'ata-validator/features/defaults'\nimport { formatsOff } from 'ata-validator/features/formatsOff'\nimport { resources } from 'ata-validator/features/resources'\nimport { more } from 'ata-validator/features/more'\nimport { deepEqual } from 'ata-validator/features/deepEqual'\nimport { unevaluated } from 'ata-validator/features/unevaluated'\nimport { dynamic } from 'ata-validator/features/dynamic'\nimport { pattern } from 'ata-validator/features/pattern'\nimport { uniqueItems } from 'ata-validator/features/uniqueItems'\nValidator.use(formats, branchCollapse, defaults, formatsOff, resources, more, deepEqual, unevaluated, dynamic, pattern, uniqueItems)\n"
const VERDICT = "import { Validator } from 'ata-validator/v2/verdict-core'\nimport { formatsOff } from 'ata-validator/features/formatsOff'\nValidator.use(formatsOff)\n"
const TIERED = "import { Validator } from 'ata-validator/v2'\nimport { formats } from 'ata-validator/features/formats'\nimport { codegen } from 'ata-validator/features/codegen'\nimport { all } from 'ata-validator/features/groups'\nimport { lax } from 'ata-validator/features/lax'\nValidator.use(...all, lax, formats, codegen)\n"
// (lax: a reference that names nothing fails in place, as the Node root has it, where the table core refuses it.)
// Every feature a page can register on the entry but codegen, which loads
// the code generator and is not for a worker.
const EVERY = ['richErrors', 'verbose', 'coerceTypes', 'removeAdditional', 'errorMessages', 'metaschemas', 'formatsOff', 'formats', 'uri', 'patterns', 'uniqueItems', 'defaults', 'draft7', 'patternFallback']
const FEATURED = "import { Validator } from 'ata-validator/v2'\n" + EVERY.map((n) => `import { ${n} } from 'ata-validator/features/${n}'\n`).join('') + `Validator.use(${EVERY.join(', ')})\n`
const TAIL = 'globalThis.__ata = { Validator }\n'

function bundle (src, opts, cjs) {
  const r = esbuild.buildSync({
    stdin: { contents: src + TAIL, resolveDir: dir, sourcefile: cjs ? 'entry.cjs' : 'entry.mjs' },
    bundle: true, format: 'iife', write: false, metafile: true, logLevel: 'silent', ...opts,
  })
  assert.deepStrictEqual(r.warnings.filter((w) => /side effects|ignor|resolve/i.test(w.text)).map((w) => w.text), [], 'no import dropped or left unresolved')
  // Files with bytes in the output, by their path in the package.
  const files = Object.entries(Object.values(r.metafile.outputs)[0].inputs).filter(([, v]) => v.bytesInOutput > 0).map(([k]) => k.replace(/^.*node_modules\/ata-validator\//, '')).filter((k) => k !== '<stdin>').sort()
  // `named`: every file the bundle read, with or without bytes of its own.
  return { text: r.outputFiles[0].text, files, named: Object.keys(r.metafile.inputs).map((k) => k.replace(/^.*node_modules\/ata-validator\//, '')) }
}

function load (text) {
  const thrown = []
  const g = {
    console, queueMicrotask, structuredClone, TextEncoder, TextDecoder, URL, WeakRef,
    setTimeout: (fn, ms) => setTimeout(() => { try { fn() } catch (e) { thrown.push(e) } }, ms),
    clearTimeout,
  }
  g.self = g
  const ctx = vm.createContext(g)
  vm.runInContext(text, ctx)
  // run(schema, opts, doc, method, extra): what `method` answers for `doc`
  // on a fresh validator, or the message it throws. `extra`: a document
  // registered with addSchema.
  vm.runInContext(`globalThis.__run = function (schemaJ, optsF, docJ, method, extraJ) {
    try {
      const v = new __ata.Validator(JSON.parse(schemaJ), optsF ? optsF() : undefined)
      if (extraJ) v.addSchema(JSON.parse(extraJ))
      const d = JSON.parse(docJ)
      const r = method === 'validate' ? v.validate(d).valid : method === 'isValidObject' ? v.isValidObject(d) : method === 'validateJSON' ? v.validateJSON(docJ).valid : v.isValidJSON(docJ)
      return JSON.stringify(r)
    } catch (e) { return 'threw ' + (e && e.message) }
  }`, ctx)
  ctx.__thrown = thrown
  return ctx
}
const METHODS = ['validate', 'isValidObject', 'validateJSON', 'isValidJSON']
const run = (ctx, schema, doc, method, opts, extra) => ctx.__run(JSON.stringify(schema), opts ? vm.runInContext('(' + opts + ')', ctx) : null, JSON.stringify(doc), method, extra ? JSON.stringify(extra) : null)
const refusal = (name) => `threw ata2: format ${name}, import 'ata-validator/idna'`
const IDNA_REFUSAL = refusal
// The browser and worker Validator (the table core) words it in the form of
// its other refusals; the verdict core as above. tests/refusal-format.lock.json
// holds both forms, so the answers here are compared in one.
const N = (s) => typeof s === 'string' ? s.replace(/format (idn-\w+) needs 'ata-validator\/idna'/g, "format $1, import 'ata-validator/idna'") : s

// The suite's own documents for the two formats, and what Node answers.
const SUITE = {}
for (const name of ['idn-hostname', 'idn-email']) SUITE[name] = suite.formatCases('draft2020-12', name).flatMap((g) => g.tests.map((x) => x.data))
assert.ok(SUITE['idn-hostname'].length > 50 && SUITE['idn-email'].length > 5, 'the suite has documents for both formats')
const inNode = (schema, doc, opts) => new NodeValidator(schema, opts).validate(structuredClone(doc)).valid

// Where the format can sit. `reach`: a document that reaches it.
const SHAPES = (name) => [
  { label: 'at the root', schema: { format: name }, reach: 'a' },
  { label: 'in a property', schema: { type: 'object', properties: { h: { type: 'string', format: name } } }, reach: { h: 'a' } },
  { label: 'behind a $ref into $defs', schema: { type: 'object', properties: { h: { $ref: '#/$defs/host' } }, $defs: { host: { format: name } } }, reach: { h: 'a' } },
  { label: 'under anyOf in items', schema: { type: 'array', items: { anyOf: [{ type: 'number' }, { format: name }] } }, reach: ['a'] },
]

// o.group: the entry has no piece for the two names at all (the root import,
// which registers one piece per format in use), so it asks for the group that
// holds them, with or without IDNA2008; registered, the group asks for IDNA2008.
const GROUP = (name) => `threw ata2: format ${name} needs 'ata-validator/features/formats'`
function without (label, ctx, o) {
  let n = 0
  const refusal = o.group ? GROUP : IDNA_REFUSAL
  for (const name of ['idn-hostname', 'idn-email']) {
    for (const s of SHAPES(name)) {
      // Refused on the first call, whatever the document: one that does not
      // reach the format is not answered either.
      for (const m of METHODS) for (const doc of [s.reach, 1]) {
        const got = run(ctx, s.schema, doc, m)
        // The entry with the verdict core asks its questions of the core's scan,
        // which holds no format name: behind a reference it refuses when a
        // value reaches the format, and answers a value that does not.
        if (o.lazyRefs && doc === 1 && /\$ref/.test(s.label) && N(got) !== refusal(name)) { assert.strictEqual(N(got), 'false', `${label}: ${name} ${s.label}, ${m}, a value that does not reach it`); continue }
        assert.strictEqual(N(got), refusal(name), `${label}: ${name} ${s.label}, ${m}`); n++
      }
      // An annotation with assertFormat: false: every string passes.
      for (const m of METHODS) { assert.strictEqual(run(ctx, s.schema, s.reach, m, '() => ({ assertFormat: false })'), 'true', `${label}: ${name} ${s.label}, assertFormat: false, ${m}`); n++ }
      // The caller's own function for the name is the check.
      for (const m of METHODS) {
        assert.strictEqual(run(ctx, s.schema, s.reach, m, `() => ({ formats: { ${JSON.stringify(name)}: (s) => s === 'a' } })`), 'true', `${label}: ${name} ${s.label}, the caller's format, ${m}`)
        const bad = JSON.parse(JSON.stringify(s.reach).replace('"a"', '"b"'))
        assert.strictEqual(run(ctx, s.schema, bad, m, `() => ({ formats: { ${JSON.stringify(name)}: (s) => s === 'a' } })`), 'false', `${label}: ${name} ${s.label}, the caller's format rejects, ${m}`)
        n += 2
      }
    }
    // In a registered document, through `schemas` and through addSchema():
    // refused by the call that reaches it, at the latest.
    const doc = { $id: 'https://example.com/host.json', format: name }
    const root = { type: 'object', properties: { h: { $ref: 'https://example.com/host.json' } } }
    for (const m of METHODS) {
      assert.strictEqual(N(run(ctx, root, { h: 'a' }, m, `() => ({ schemas: [${JSON.stringify(doc)}] })`)), refusal(name), `${label}: ${name} in a schemas document, ${m}`)
      assert.strictEqual(N(run(ctx, root, { h: 'a' }, m, null, doc)), refusal(name), `${label}: ${name} in an addSchema document, ${m}`)
      n += 2
    }
    // The same document reached under a keyword that turns a failure into a
    // pass, or tries a branch and goes on: the refusal is thrown out of the
    // walk, never read as that branch failing.
    const R = { $ref: 'https://example.com/host.json' }
    for (const [where, s, d] of [['not', { not: R }, 'a'], ['oneOf', { oneOf: [R, { type: 'number' }] }, 'a'], ['anyOf', { anyOf: [{ type: 'number' }, R] }, 'a'], ['if', { if: R, then: false }, 'a'], ['else', { if: { type: 'number' }, else: R }, 'a'],
      ['contains', { contains: R }, ['a']], ['contains with maxContains', { contains: R, maxContains: 0 }, ['a']], ['unevaluatedProperties', { unevaluatedProperties: R }, { h: 'a' }], ['propertyNames', { propertyNames: R }, { h: 1 }], ['dependentSchemas', { dependentSchemas: { h: { properties: { h: R } } } }, { h: 'a' }]]) {
      for (const m of METHODS) { assert.strictEqual(N(run(ctx, s, d, m, `() => ({ schemas: [${JSON.stringify(doc)}] })`)), refusal(name), `${label}: ${name} in a schemas document under ${where}, ${m}`); n++ }
    }
    // A keyword the schema's JSON text does not show is refused where the
    // engine builds it.
    assert.strictEqual(N(vm.runInContext(`(() => { try { const s = { type: 'string' }; Object.defineProperty(s, 'format', { value: ${JSON.stringify(name)} }); return String(new __ata.Validator(s).validate('a').valid) } catch (e) { return 'threw ' + e.message } })()`, ctx)), refusal(name), `${label}: ${name} not enumerable`)
    // The same validator refuses again on every later call.
    assert.strictEqual(N(vm.runInContext(`(() => { const v = new __ata.Validator({ format: ${JSON.stringify(name)} }); const out = []; for (let i = 0; i < 3; i++) { try { out.push(v.isValidObject('a')) } catch (e) { out.push(e.message) } } return out.join('|') })()`, ctx)), Array(3).fill(refusal(name).slice(6)).join('|'), `${label}: ${name} refuses on every call`)
    n += 2
  }
  // Data that only looks like the keyword is no assertion, and refuses
  // nothing once formats are annotations.
  assert.strictEqual(run(ctx, { const: { format: 'idn-hostname' } }, { format: 'idn-hostname' }, 'validate', '() => ({ assertFormat: false })'), 'true', label + ': a const holding the word, formats off')
  // Every other schema answers, `hostname` by letters, digits and hyphens.
  if (!o.noHostname) {
    assert.strictEqual(run(ctx, { format: 'hostname' }, 'example.com', 'validate'), 'true', label + ': hostname')
    assert.strictEqual(run(ctx, { format: 'hostname' }, '-a.example', 'validate'), 'false', label + ': hostname')
    // Never accepted unchecked: an invalid A-label is rejected, and so is a
    // valid one, which Node accepts.
    for (const m of METHODS) for (const h of ['xn--X', 'xn--a', 'a.xn--X.example', 'xn--mnchen-3ya.de', 'ab--cd.example']) assert.strictEqual(run(ctx, { format: 'hostname' }, h, m), 'false', `${label}: hostname ${h} without the import, ${m}`)
    assert.deepStrictEqual(['xn--X', 'xn--a', 'xn--mnchen-3ya.de'].map((h) => inNode({ format: 'hostname' }, h)), [false, false, true])
  }
  assert.strictEqual(run(ctx, { type: 'object', required: ['a'] }, {}, 'validate'), 'false', label)
  assert.deepStrictEqual(ctx.__thrown, [], label + ': no timer threw')
  return n
}

function withIdna (label, ctx, o) {
  let n = 0
  for (const name of ['idn-hostname', 'idn-email']) {
    for (const doc of SUITE[name]) for (const m of METHODS) { assert.strictEqual(run(ctx, { format: name }, doc, m), String(inNode({ format: name }, doc)), `${label}: ${name} ${JSON.stringify(doc)}, ${m}`); n++ }
    for (const s of SHAPES(name)) { assert.strictEqual(run(ctx, s.schema, s.reach, 'validate'), String(inNode(s.schema, s.reach)), `${label}: ${name} ${s.label}`); n++ }
    const doc = { $id: 'https://example.com/host.json', format: name }
    const root = { type: 'object', properties: { h: { $ref: 'https://example.com/host.json' } } }
    for (const d of SUITE[name].slice(0, 12)) { assert.strictEqual(run(ctx, root, { h: d }, 'validate', `() => ({ schemas: [${JSON.stringify(doc)}] })`), String(inNode(root, { h: d }, { schemas: [doc] })), `${label}: ${name} in a schemas document`); n++ }
  }
  if (!o.noHostname) for (const h of ['xn--X', 'xn--a', 'a.xn--X.example', 'xn--mnchen-3ya.de', 'ab--cd.example', 'example.com']) assert.strictEqual(run(ctx, { format: 'hostname' }, h, 'validate'), String(inNode({ format: 'hostname' }, h)), `${label}: hostname ${h} as Node`)
  assert.deepStrictEqual(ctx.__thrown, [], label + ': no timer threw')
  return n
}

;(async () => {
  try {
    // The root import and ata-validator/v2, every way of building them: one
    // list of files each, and one more file set with the idna import.
    let base = null; let baseIdna = null; let baseFeatured = null; let baseRootIdna = null
    for (const [name, opts] of Object.entries(BUILDS)) {
      const plain = bundle(FULL, opts)
      const bare = bundle(BARE, opts)
      assert.ok(plain.named.includes('index.v2.small.mjs'), name + ': ata-validator/v2')
      assert.ok(bare.named.includes('index.v2.browser.mjs'), `${name}: resolves to the browser entry (${bare.named.filter((f) => /^index\./.test(f)).join(', ')})`)
      // ata-validator/v2 alone is the web engine and the Validator over it.
      // The root import registers what most pages need and, like
      // ata-validator/v2, carries no IDNA2008 until the page imports it.
      const alone = bundle(BARE.replace("'ata-validator'", "'ata-validator/v2'"), opts)
      assert.deepStrictEqual(alone.files.filter((f) => /^lib\//.test(f)), ['lib/core/table/engine.mjs', 'lib/core/table/entry.mjs', 'lib/core/table/kw.mjs', 'lib/core/table/table.mjs'], `${name}: the engine alone`)
      // lib/formats.js and lib/idna.js are the 1.x files: the first requires
      // the second, which is IDNA2008 itself in a build that does not read the
      // `browser` field. The formats feature names the stand-in.
      for (const f of plain.files) assert.ok(f !== 'lib/formats.js' && f !== 'lib/idna.js', `${name}: ${f} is not in a bundle of ata-validator/v2`)
      // An import takes the ES module twins of both (scripts/gen-group-copies.js).
      assert.ok(plain.files.includes('lib/twins/formats.mjs') && plain.files.includes('lib/idna.browser.mjs'), `${name}: the format checks and the stand-in`)
      for (const f of plain.files) assert.ok(!/^lib\/core\/(verdict|feature|engine)|regex-linear|idna-impl|native-message|native-codes|enrich-error|error-codes|suggestions|levenshtein|interpreter|js-compiler|codegen-engine|validator-core|validator-full|engine-full/.test(f), `${name}: ${f} is not in a bundle of ata-validator/v2`)
      for (const f of bare.files) assert.ok(!/^lib\/core\/(verdict|feature|engine)|native-message|native-codes|interpreter|js-compiler|codegen-engine|validator-core|validator-full|engine-full/.test(f), `${name}: ${f} is not in a bundle of the root import`)
      for (const f of bare.files) assert.ok(!/idna-impl|enrich-error|lib\/error-codes|suggestions|levenshtein/.test(f) && f !== 'lib/formats.js' && f !== 'lib/idna.js', `${name}: ${f} is not in a bundle of the root import`)
      // One piece per format in use, not the group module that holds all of
      // them; `hostname` reads IDNA2008 through the stand-in.
      assert.ok(!bare.files.includes('lib/twins/formats.mjs') && bare.files.includes('lib/features/formatHostname.mjs') && bare.files.includes('lib/features/formatEmail.mjs') && bare.files.includes('lib/idna.browser.mjs'), `${name}: the root import has its format pieces and the stand-in, not the group`)
      if (base === null) base = bare.files
      assert.deepStrictEqual(bare.files, base, `${name}: the same files as the browser build`)
      const idna = bundle(IDNA + FULL, opts)
      if (baseIdna === null) baseIdna = idna.files
      assert.deepStrictEqual(idna.files, baseIdna, `${name}: with the idna import, the same files as the browser build`)
      assert.deepStrictEqual(idna.files.filter((f) => !plain.files.includes(f)), ['idna.js', 'idna.mjs', 'lib/idna-impl.js'], `${name}: the import adds IDNA2008 and nothing else`)
      // With every feature registered too: richErrors reached the native
      // engine's code table through a file only the `browser` field mapped.
      const featured = bundle(FEATURED, opts)
      if (baseFeatured === null) baseFeatured = featured.files
      assert.deepStrictEqual(featured.files, baseFeatured, `${name}: with every feature, the same files as the browser build`)
      assert.ok(!featured.files.some((f) => /native-codes|native-message|idna-impl|lib\/core\/(verdict|feature|engine)|validator-full|engine-full/.test(f)), `${name}: no file of the native engine and no second engine with every feature`)
      const a = without(name, load(plain.text), {})
      const b = withIdna(name + ', with the idna import', load(idna.text), {})
      const rootIdna = bundle(IDNA + BARE, opts)
      if (baseRootIdna === null) baseRootIdna = rootIdna.files
      assert.deepStrictEqual(rootIdna.files, baseRootIdna, `${name}: the root import with the idna import, the same files as the browser build`)
      assert.deepStrictEqual(rootIdna.files.filter((f) => !bare.files.includes(f)), ['idna.js', 'idna.mjs', 'lib/idna-impl.js'], `${name}: on the root import the import adds IDNA2008 and nothing else`)
      // The root import alone asks for the formats group for the two names.
      const c = without(name + ', the root import', load(bare.text), { group: true })
      // With the idna import and no group it still does, and `hostname`
      // checks its xn-- labels as Node from then on.
      const onlyIdna = load(rootIdna.text)
      const c2 = without(name + ', the root import with the idna import and no formats group', onlyIdna, { group: true, noHostname: true })
      for (const m of METHODS) for (const h of ['xn--X', 'xn--a', 'a.xn--X.example', 'xn--mnchen-3ya.de', 'ab--cd.example', 'example.com', '-a.example']) assert.strictEqual(run(onlyIdna, { format: 'hostname' }, h, m), String(inNode({ format: 'hostname' }, h)), `${name}, the root import with the idna import: hostname ${h} as Node, ${m}`)
      // With the group registered and no idna import: refused for IDNA2008, as ata-validator/v2.
      const rootGroup = bundle(BARE + ROOT_GROUP, opts)
      assert.ok(!rootGroup.files.includes('lib/idna-impl.js'), `${name}: the formats group brings no IDNA2008 to the root import`)
      const c3 = without(name + ', the root import with the formats group', load(rootGroup.text), {})
      // With both: as Node.
      const rootBoth = bundle(IDNA + BARE + ROOT_GROUP, opts)
      assert.deepStrictEqual(rootBoth.files.filter((f) => !rootGroup.files.includes(f)), ['idna.js', 'idna.mjs', 'lib/idna-impl.js'], `${name}: on the root import with the formats group the import adds IDNA2008 and nothing else`)
      const d = withIdna(name + ', the root import with the formats group and the idna import', load(rootBoth.text), {})
      console.log(`ok: ${name}: ${bare.files.length} files, the browser entry's, ${c} answers alone and ${c2} with the idna import alone (refused for the formats group, annotation or the caller's format), ${c3} with the group and no idna import (refused for IDNA2008), ${d} with both as Node; ata-validator/v2: ${a} answers without the idna import (refused, annotation or the caller's format), ${b} with it as Node`)
    }

    // require('ata-validator') under the worker conditions is the same class.
    // Under these conditions the require() form of a feature is the piece
    // import gives (package.json "exports"), so the page is built, and with
    // no IDNA2008 the two idn formats are refused by name.
    {
      const opts = BUILDS['workerd, neutral, no browser field']
      const plain = bundle(FULL_CJS, opts, true)
      assert.ok(plain.files.includes('index.v2.small.js') && !plain.files.some((f) => /^lib\/core\/(verdict|feature|engine)|validator-full|engine-full|idna-impl|native-message/.test(f)), 'require under workerd: ata-validator/v2, one engine, no IDNA')
      assert.ok(plain.files.includes('lib/core/table/pieces/formats.mjs') && plain.files.includes('lib/core/table/pieces/formatsOff.mjs'), 'require under workerd: the formats group and formatsOff by require() are the pieces')
      const c = without('require under workerd', load(plain.text), {})
      console.log(`ok: workerd, require of ata-validator/v2 with the require() form of the formats group: ${c} answers, the idn formats refused for IDNA2008`)
    }

    // The plugin's core, with the per-name features and with the group, and
    // the entry that keeps the verdict core (ata-validator/v2/verdict-core).
    for (const [label, src, o] of [['plugin core, per-name features', CORE, {}], ['plugin core, formats group', CORE_GROUP, {}], ['verdict core entry', VERDICT, { lazyRefs: true }]]) {
      for (const b of ['browser', 'workerd, neutral, no browser field']) {
        const plain = bundle(src, BUILDS[b])
        assert.ok(!plain.files.includes('lib/idna-impl.js'), `${label}, ${b}: no IDNA without the import`)
        const idna = bundle(IDNA + src, BUILDS[b])
        const x = without(`${label}, ${b}`, load(plain.text), o)
        const y = withIdna(`${label}, ${b}, with the idna import`, load(idna.text), o)
        console.log(`ok: ${label}, ${b}: ${x} answers without the idna import, ${y} with it`)
      }
    }
    // Outside a browser or worker bundle the two entries are files that
    // register IDNA2008 first (index.v2.node.js, index.v2.core.node.js), so
    // Node checks both formats with no import, as it did when the files
    // reached lib/idna.js through package.json `imports`. The checks are read
    // with the first name that needs them, not when the entry loads. The same
    // files loaded by path, with nothing registered, refuse.
    {
      const node = (src, type) => {
        const r = require('child_process').spawnSync(process.execPath, ['--input-type=' + type, '-e', src], { cwd: dir, encoding: 'utf8' })
        assert.strictEqual(r.status, 0, r.stderr)
        return JSON.parse(r.stdout)
      }
      const ANSWERS = `(V) => { const out = []; for (const [f, d] of [['idn-hostname', 'm\u00fcnchen.de'], ['idn-hostname', 'a..b'], ['idn-email', 'a@m\u00fcnchen.de'], ['hostname', 'xn--mnchen-3ya.de'], ['hostname', 'xn--X']]) { try { out.push(new V({ format: f }).validate(d).valid) } catch (e) { out.push(e.message) } } return out }`
      const loaded = "Object.keys(require.cache).some((k) => /idna-impl/.test(k))"
      const want = ['idn-hostname', 'idn-hostname', 'idn-email', 'hostname', 'hostname'].map((f, i) => inNode({ format: f }, ['m\u00fcnchen.de', 'a..b', 'a@m\u00fcnchen.de', 'xn--mnchen-3ya.de', 'xn--X'][i]))
      assert.deepStrictEqual(want, [true, false, true, true, false])
      assert.deepStrictEqual(node(`const { Validator } = require('ata-validator/v2/verdict-core'); const before = ${loaded}; console.log(JSON.stringify([before, (${ANSWERS})(Validator), ${loaded}]))`, 'commonjs'), [false, want, true], 'require of ata-validator/v2/verdict-core in Node')
      assert.deepStrictEqual(node(`import { Validator } from 'ata-validator/v2/verdict-core'; console.log(JSON.stringify((${ANSWERS})(Validator)))`, 'module'), want, 'import of ata-validator/v2/verdict-core in Node')
      const CORE_USE = "Validator.use(formats)"
      assert.deepStrictEqual(node(`import { Validator } from 'ata-validator/v2/plugin-core'; import { formats } from 'ata-validator/features/formats'; ${CORE_USE}; console.log(JSON.stringify((${ANSWERS})(Validator)))`, 'module'), want, 'the plugin core with the formats group in Node')
      assert.deepStrictEqual(node(`import { Validator } from 'ata-validator/v2/plugin-core'; import { formatIdnHostname } from 'ata-validator/features/formatIdnHostname'; import { formatIdnEmail } from 'ata-validator/features/formatIdnEmail'; import { formatHostname } from 'ata-validator/features/formatHostname'; Validator.use(formatIdnHostname, formatIdnEmail, formatHostname); console.log(JSON.stringify((${ANSWERS})(Validator)))`, 'module'), want, 'the plugin core with the per-name features in Node')
      const refused = [refusal('idn-hostname').slice(6), refusal('idn-hostname').slice(6), refusal('idn-email').slice(6), false, false]
      // index.v2.small.js holds no format check: the formats piece is
      // registered on it here, by path as well.
      const USE = `Validator.use(require(${JSON.stringify(path.join(root, 'lib/core/table/pieces/formats.mjs'))}).formats); `
      // index.v2.small.js requires an ES module, which Node does from 20.19
      // and 22.12; on a Node that cannot, its rows are skipped with a message.
      let requireEsm = true
      try { require(path.join(root, 'lib', 'core', 'table', 'entry.mjs')) } catch (e) { if (e && (e.code === 'ERR_REQUIRE_ESM' || e.code === 'ERR_REQUIRE_ASYNC_MODULE')) requireEsm = false; else throw e }
      if (!requireEsm) console.log(`skip: node ${process.version} cannot require() an ES module; index.v2.small.js by require is not run`)
      for (const f of ['index.v2.edge.js', 'index.v2.full.js', ...(requireEsm ? ['index.v2.small.js'] : [])]) assert.deepStrictEqual(node(`const { Validator } = require(${JSON.stringify(path.join(root, f))}); ${f === 'index.v2.small.js' ? USE : ''}console.log(JSON.stringify((${ANSWERS})(Validator)))`, 'commonjs'), f === 'index.v2.small.js' ? JSON.parse(N(JSON.stringify(refused)).replace(/format (idn-\w+), import 'ata-validator\/idna'/g, "format $1 needs 'ata-validator/idna'")) : refused, f + ' by path, nothing registered')
      if (requireEsm) assert.deepStrictEqual(node(`require('ata-validator/idna'); const { Validator } = require(${JSON.stringify(path.join(root, 'index.v2.small.js'))}); ${USE}console.log(JSON.stringify((${ANSWERS})(Validator)))`, 'commonjs'), want, 'index.v2.small.js by path after ata-validator/idna')
      console.log('ok: in Node, ata-validator/v2/verdict-core and ata-validator/v2/plugin-core check idn-hostname, idn-email and xn-- hostnames with no import and read IDNA2008 on first use; the same files by path, with nothing registered, refuse')
    }

    // The import may come after the first validator. A module that checks a
    // hostname while it loads, ahead of another module's
    // `import 'ata-validator/idna'`, used to fix the answer for the page:
    // idna() kept the stand-in it first got, so later validators stayed
    // refused and `xn--` names stayed rejected. The stand-in now looks for
    // the registration again until it is there (lib/idna.browser.js).
    {
      const SPECS = [
        ['ata-validator/v2', "import { Validator } from 'ata-validator/v2'\nimport { formats } from 'ata-validator/features/formats'\nValidator.use(formats)\n", false],
        ['the verdict core entry', "import { Validator } from 'ata-validator/v2/verdict-core'\n", false],
        ['the plugin core, formats group', "import { Validator } from 'ata-validator/v2/plugin-core'\nimport { formats } from 'ata-validator/features/formats'\nValidator.use(formats)\n", false],
        ['the plugin core, per-name features', "import { Validator } from 'ata-validator/v2/plugin-core'\nimport { formatIdnHostname } from 'ata-validator/features/formatIdnHostname'\nimport { formatHostname } from 'ata-validator/features/formatHostname'\nValidator.use(formatIdnHostname, formatHostname)\n", false],
        ['ata-validator/v1 in a browser bundle', "import { Validator } from 'ata-validator/v1'\n", true],
      ]
      const T = "const t = (f) => { try { return f() } catch (e) { return 'threw ' + e.message } }\n"
      const ASK = "(host, idn) => [t(() => host.validate('xn--mnchen-3ya.de').valid), t(() => host.validate('xn--X').valid), t(() => host.isValidObject('example.com')), t(() => idn.validate('m\\u00fcnchen.de').valid), t(() => idn.isValidObject('a..b'))]"
      for (const [label, head, v1] of SPECS) {
        fs.writeFileSync(path.join(dir, 'early.mjs'), head + T + `const host = new Validator({ format: 'hostname' }), idn = new Validator({ format: 'idn-hostname' })\nglobalThis.__early = { Validator, host, idn, t, before: (${ASK})(host, idn) }\n`)
        fs.writeFileSync(path.join(dir, 'late.mjs'), `const { Validator, host, idn, t } = globalThis.__early\nglobalThis.__late = { same: (${ASK})(host, idn), fresh: (${ASK})(new Validator({ format: 'hostname' }), new Validator({ format: 'idn-hostname' })) }\n`)
        for (const b of ['browser', 'workerd, neutral, no browser field']) {
          if (v1 && b !== 'browser') continue
          const r = bundle("import './early.mjs'\nimport 'ata-validator/idna'\nimport './late.mjs'\nconst { Validator } = globalThis.__early\n", BUILDS[b])
          const ctx = load(r.text)
          const got = JSON.parse(N(JSON.stringify({ before: ctx.__early.before, ...ctx.__late })))
          // The 1.x Validator does not refuse: without IDNA2008 it rejects.
          const R = v1 ? false : refusal('idn-hostname')
          const node = [true, false, true, true, false]
          assert.deepStrictEqual(got, { before: [false, false, true, R, R], same: node, fresh: node }, `${label}, ${b}: validators built before the idna import`)
        }
      }
      for (const f of ['early.mjs', 'late.mjs']) fs.rmSync(path.join(dir, f), { force: true })
      console.log(`ok: validators built and asked before 'ata-validator/idna' was imported answer as Node once it is, on ${SPECS.length} entries, and so do those built after`)
    }

    // A core that was not given the feature refuses for the feature, as before.
    {
      const ctx = load(bundle("import { Validator } from 'ata-validator/v2/plugin-core'\n", BUILDS.browser).text)
      assert.strictEqual(run(ctx, { format: 'idn-hostname' }, 'a', 'validate'), "threw ata2: format idn-hostname needs 'ata-validator/features/formats'")
    }

    // Generated code for a hot validator (Validator.use(codegen)) is the 1.x
    // Validator in a chunk of its own, which does not refuse. A validator
    // that was refused never hands over to it, however often it is called.
    {
      const ctx = load(bundle(TIERED, BUILDS.browser).text)
      const got = await vm.runInContext(`(async () => {
        const v = new __ata.Validator({ format: 'idn-hostname' })
        const seen = new Set()
        for (let i = 0; i < 1500; i++) { try { seen.add(String(v.validate('a').valid)) } catch (e) { seen.add(e.message) } }
        let direct; try { direct = String(await v._tierUp()) } catch (e) { direct = e.message }
        await new Promise((r) => setTimeout(r, 50))
        for (let i = 0; i < 3; i++) { try { seen.add(String(v.isValidObject('a'))) } catch (e) { seen.add(e.message) } }
        const ok = new __ata.Validator({ type: 'string' })
        const up = await ok._tierUp()
        return JSON.stringify([[...seen], direct, up, ok.validate(1).valid])
      })()`, ctx)
      assert.strictEqual(N(got), JSON.stringify([[refusal('idn-hostname').slice(6)], refusal('idn-hostname').slice(6), true, false]), 'a refused validator does not tier up')
      // The chunk that feature loads holds the 1.x core, which takes its
      // platform files from whatever loaded it (core._internals.host). The
      // chunk gave it none, so a schema the generator declines, which the
      // core hands to the interpreted engine, threw after the hand-over.
      const declined = await vm.runInContext(`(async () => {
        const out = []
        for (const [s, d] of [[{ type: 'array', items: { $dynamicRef: 'items' }, $defs: { foo: { $dynamicAnchor: 'items', type: 'string' } } }, ['a']], [{ type: 'array', items: { $dynamicRef: '#items' }, $defs: { foo: { $dynamicAnchor: 'items', type: 'string' } } }, ['a']]]) {
          try { const v = new __ata.Validator(s); const before = v.validate(d).valid; const up = await v._tierUp(); out.push([before, up, v.validate(d).valid, v.isValidObject(d), v.validateJSON(JSON.stringify(d)).valid, v.isValidJSON(JSON.stringify(d))]) } catch (e) { out.push('threw ' + e.message) }
        }
        return JSON.stringify(out)
      })()`, ctx)
      assert.strictEqual(declined, JSON.stringify([[false, true, false, false, false, false], [true, true, true, true, true, true]]), 'a schema the generator declines answers the same after the hand-over')
      assert.deepStrictEqual([inNode({ type: 'array', items: { $dynamicRef: 'items' }, $defs: { foo: { $dynamicAnchor: 'items', type: 'string' } } }, ['a']), inNode({ type: 'array', items: { $dynamicRef: '#items' }, $defs: { foo: { $dynamicAnchor: 'items', type: 'string' } } }, ['a'])], [false, true])
      assert.deepStrictEqual(ctx.__thrown, [], 'no timer threw after the hand-over')
      console.log('ok: with the codegen feature, a refused validator stays refused after 1,500 calls and a direct hand-over, and a schema the generator declines answers the same on both sides of it')
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})().catch((e) => { console.error(e); process.exit(1) })
