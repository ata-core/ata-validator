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
//    `ata-validator/idna`. Without the import a schema that asserts one of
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
  for (const c of ['workerd', 'edge-light']) assert.deepStrictEqual(dot[c], dot.browser, `exports["."].${c} is exports["."].browser`)
  assert.deepStrictEqual([dot.browser.import, dot.browser.require], ['./index.v2.browser.mjs', './index.v2.browser.js'])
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
const FULL = "import { Validator } from 'ata-validator'\nimport { formatsOff } from 'ata-validator/features/formatsOff'\nValidator.use(formatsOff)\n"
const BARE = "import { Validator } from 'ata-validator'\n"
const FULL_CJS = "const { Validator } = require('ata-validator')\nValidator.use(require('ata-validator/features/formatsOff').formatsOff)\n"
// The plugin's core with what featuresFor() names for the schemas below, as
// the build plugin writes it, and the entry that keeps the verdict core.
const CORE = "import { Validator } from 'ata-validator/v2/plugin-core'\n" + ['formatIdnHostname', 'formatIdnEmail', 'formatHostname', 'branchCollapse', 'defaults', 'formatsOff'].map((n) => `import { ${n} } from 'ata-validator/features/${n}'\n`).join('') + 'Validator.use(formatIdnHostname, formatIdnEmail, formatHostname, branchCollapse, defaults, formatsOff)\n'
const CORE_GROUP = "import { Validator } from 'ata-validator/v2/plugin-core'\nimport { formats } from 'ata-validator/features/formats'\nimport { branchCollapse } from 'ata-validator/features/branchCollapse'\nimport { defaults } from 'ata-validator/features/defaults'\nimport { formatsOff } from 'ata-validator/features/formatsOff'\nValidator.use(formats, branchCollapse, defaults, formatsOff)\n"
const VERDICT = "import { Validator } from 'ata-validator/v2/verdict-core'\nimport { formatsOff } from 'ata-validator/features/formatsOff'\nValidator.use(formatsOff)\n"
const TIERED = "import { Validator } from 'ata-validator'\nimport { codegen } from 'ata-validator/features/codegen'\nValidator.use(codegen)\n"
// Every feature a page can register on the entry but codegen, which loads
// the code generator and is not for a worker.
const EVERY = ['richErrors', 'verbose', 'coerceTypes', 'removeAdditional', 'errorMessages', 'metaschemas', 'formatsOff', 'patternFallback']
const FEATURED = "import { Validator } from 'ata-validator'\n" + EVERY.map((n) => `import { ${n} } from 'ata-validator/features/${n}'\n`).join('') + `Validator.use(${EVERY.join(', ')})\n`
const TAIL = 'globalThis.__ata = { Validator }\n'

function bundle (src, opts, cjs) {
  const r = esbuild.buildSync({
    stdin: { contents: src + TAIL, resolveDir: dir, sourcefile: cjs ? 'entry.cjs' : 'entry.mjs' },
    bundle: true, format: 'iife', write: false, metafile: true, logLevel: 'silent', ...opts,
  })
  assert.deepStrictEqual(r.warnings.filter((w) => /side effects|ignor|resolve/i.test(w.text)).map((w) => w.text), [], 'no import dropped or left unresolved')
  // Files with bytes in the output, by their path in the package.
  const files = Object.entries(Object.values(r.metafile.outputs)[0].inputs).filter(([, v]) => v.bytesInOutput > 0).map(([k]) => k.replace(/^.*node_modules\/ata-validator\//, '')).filter((k) => k !== '<stdin>').sort()
  return { text: r.outputFiles[0].text, files }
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

function without (label, ctx, o) {
  let n = 0
  for (const name of ['idn-hostname', 'idn-email']) {
    for (const s of SHAPES(name)) {
      // Refused on the first call, whatever the document: one that does not
      // reach the format is not answered either.
      for (const m of METHODS) for (const doc of [s.reach, 1]) {
        const got = run(ctx, s.schema, doc, m)
        // The entry with the verdict core asks its questions of the core's scan,
        // which holds no format name: behind a reference it refuses when a
        // value reaches the format, and answers a value that does not.
        if (o.lazyRefs && doc === 1 && /\$ref/.test(s.label) && got !== refusal(name)) { assert.strictEqual(got, 'false', `${label}: ${name} ${s.label}, ${m}, a value that does not reach it`); continue }
        assert.strictEqual(got, refusal(name), `${label}: ${name} ${s.label}, ${m}`); n++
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
      assert.strictEqual(run(ctx, root, { h: 'a' }, m, `() => ({ schemas: [${JSON.stringify(doc)}] })`), refusal(name), `${label}: ${name} in a schemas document, ${m}`)
      assert.strictEqual(run(ctx, root, { h: 'a' }, m, null, doc), refusal(name), `${label}: ${name} in an addSchema document, ${m}`)
      n += 2
    }
    // The same document reached under a keyword that turns a failure into a
    // pass, or tries a branch and goes on: the refusal is thrown out of the
    // walk, never read as that branch failing.
    const R = { $ref: 'https://example.com/host.json' }
    for (const [where, s, d] of [['not', { not: R }, 'a'], ['oneOf', { oneOf: [R, { type: 'number' }] }, 'a'], ['anyOf', { anyOf: [{ type: 'number' }, R] }, 'a'], ['if', { if: R, then: false }, 'a'], ['else', { if: { type: 'number' }, else: R }, 'a'],
      ['contains', { contains: R }, ['a']], ['contains with maxContains', { contains: R, maxContains: 0 }, ['a']], ['unevaluatedProperties', { unevaluatedProperties: R }, { h: 'a' }], ['propertyNames', { propertyNames: R }, { h: 1 }], ['dependentSchemas', { dependentSchemas: { h: { properties: { h: R } } } }, { h: 'a' }]]) {
      for (const m of METHODS) { assert.strictEqual(run(ctx, s, d, m, `() => ({ schemas: [${JSON.stringify(doc)}] })`), refusal(name), `${label}: ${name} in a schemas document under ${where}, ${m}`); n++ }
    }
    // A keyword the schema's JSON text does not show is refused where the
    // engine builds it.
    assert.strictEqual(vm.runInContext(`(() => { try { const s = { type: 'string' }; Object.defineProperty(s, 'format', { value: ${JSON.stringify(name)} }); return String(new __ata.Validator(s).validate('a').valid) } catch (e) { return 'threw ' + e.message } })()`, ctx), refusal(name), `${label}: ${name} not enumerable`)
    // The same validator refuses again on every later call.
    assert.strictEqual(vm.runInContext(`(() => { const v = new __ata.Validator({ format: ${JSON.stringify(name)} }); const out = []; for (let i = 0; i < 3; i++) { try { out.push(v.isValidObject('a')) } catch (e) { out.push(e.message) } } return out.join('|') })()`, ctx), Array(3).fill(refusal(name).slice(6)).join('|'), `${label}: ${name} refuses on every call`)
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
    // The root import, every way of building it: one list of files, the
    // browser entry's, and one more file set with the idna import.
    let base = null; let baseIdna = null; let baseFeatured = null
    for (const [name, opts] of Object.entries(BUILDS)) {
      const plain = bundle(FULL, opts)
      const bare = bundle(BARE, opts)
      assert.ok(bare.files.includes('index.v2.browser.mjs'), `${name}: resolves to the browser entry (${bare.files.filter((f) => /^index\./.test(f)).join(', ')})`)
      for (const f of bare.files) assert.ok(!/^lib\/core\/|regex-linear|idna-impl|native-message|native-codes|enrich-error|error-codes|suggestions|levenshtein|interpreter|js-compiler|codegen-engine|validator-core/.test(f), `${name}: ${f} is not in a bundle of the root import`)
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
      assert.ok(!featured.files.some((f) => /native-codes|native-message|idna-impl|lib\/core\//.test(f)), `${name}: no file of the native engine with every feature`)
      const a = without(name, load(plain.text), {})
      const b = withIdna(name + ', with the idna import', load(idna.text), {})
      console.log(`ok: ${name}: ${bare.files.length} files, the browser entry's; ${a} answers without the idna import (refused, annotation or the caller's format), ${b} with it as Node`)
    }

    // require('ata-validator') under the worker conditions is the same class.
    {
      const opts = BUILDS['workerd, neutral, no browser field']
      const plain = bundle(FULL_CJS, opts, true)
      assert.ok(plain.files.includes('index.v2.browser.js') && !plain.files.some((f) => /^lib\/core\/|idna-impl|native-message/.test(f)), 'require under workerd: the browser entry, one engine, no IDNA')
      const a = without('workerd, require', load(plain.text), {})
      const b = withIdna('workerd, require, with idna', load(bundle("require('ata-validator/idna')\n" + FULL_CJS, opts, true).text), {})
      console.log(`ok: workerd, require: ${a} answers without the idna import, ${b} with it`)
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
    // A core that was not given the feature refuses for the feature, as before.
    {
      const ctx = load(bundle("import { Validator } from 'ata-validator/v2/plugin-core'\n", BUILDS.browser).text)
      assert.strictEqual(run(ctx, { format: 'idn-hostname' }, 'a', 'validate'), 'threw ata2: formatIdnHostname, Validator.use(formatIdnHostname)')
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
      assert.strictEqual(got, JSON.stringify([[refusal('idn-hostname').slice(6)], refusal('idn-hostname').slice(6), true, false]), 'a refused validator does not tier up')
      console.log('ok: with the codegen feature, a refused validator stays refused after 1,500 calls and a direct hand-over')
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})().catch((e) => { console.error(e); process.exit(1) })
