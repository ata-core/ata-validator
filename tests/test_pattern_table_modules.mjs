// Written modules with pattern tables, against the Validator.
//
// A pattern the Validator gives its linear engine used to bring the engine
// into the module. With tables (lib/ir/pattern-table.mjs) the build writes
// the pattern's automaton as data and a small runner reads it. This holds
// every writer to that, and to the rules that keep a page from getting
// worse or answering wrong:
//
// - Every writer: the IR writer (specialize: rich and plain errors, the
//   verdict procedure, `only`, the page build options), the nodes form
//   (nodeModule, which refused these patterns), and the modules `ata build`
//   writes (toStandaloneModule with its error modes, the build API's
//   toStandaloneModule, bundleStandalone, bundleCompact). Each module for a
//   schema whose patterns all have a table carries tables and no engine,
//   and answers as the Validator on verdict and errors.
// - All or none: a module never carries a table and the engine together.
//   One pattern without a table (the construction refused it) keeps the
//   engine for every pattern of the module.
// - By size: `patternTables` is 'auto' by default, 'always' or 'never'.
//   'auto' writes whichever of the two the page is smaller with, measured
//   on minified text: the IR module bundled with what it imports from
//   ata-validator/kernels, the `ata build` module as it is. One and three
//   patterns take tables; three hundred distinct ones keep the engine.
// - Patterns without a table keep what they had: a pattern past the state
//   limit keeps the engine (and the nodes form refuses it, by the reason it
//   gave before), and a pattern the engine cannot run (a backreference, a
//   lookahead, a property escape) stays on the platform RegExp, as today.
// - The pages of the build plan: the login form with each of two email
//   expressions carried as `pattern`, and the six-field signup form, as the
//   bundler plugin hands them to the IR writer. The table module, the
//   engine module ('never') and the Validator agree on 200,000 documents
//   each, verdict and errors.
//
// A table is recognised by the call of the runner, a name holding
// `patternTable`; the engine by `compileSafe`, `__ataSafeRe` or its text.
// Nothing here is timed.
import { gzipSync } from 'node:zlib'
import assert from 'node:assert'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import Module, { createRequire } from 'node:module'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { build as esbuild } from 'esbuild'
import { alphabetOf, rng, LINE_TERMINATORS } from './_pattern_table_corpus.mjs'
import { loadNodes, kernelFor, EVERY } from './nodes-load.mjs'
const require = createRequire(import.meta.url)
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const KERNELS_FILE = path.join(ROOT, 'lib', 'kernels', 'index.mjs')
const KERNELS = pathToFileURL(KERNELS_FILE).href
const { Validator } = require('../index.js')
const aot = require('../lib/aot')
const buildLib = require('../lib/aot-build')
const choice = require('../lib/pattern-choice.js')
const SR = require('../lib/safe-regex.js')
const { specialize, nodeModule } = await import('../lib/ir/index.mjs')

const hasTable = (src) => /[\w$]*patternTable[\w$]*\(/.test(src)
const hasEngine = (src) => /compileSafe|__ataSafeRe|__ataSafeRegex|instruction budget/.test(src)

// ---- patterns and schemas ----
// Two email expressions: the one the bundler plugin meets in compiled
// schema-library forms, and one a form library writes for its email check.
const EMAIL_B = "^(?:[A-Za-z0-9_'+\\-]+\\.)*[A-Za-z0-9_'+\\-]*[A-Za-z0-9_+-]@(?:[A-Za-z0-9][A-Za-z0-9\\-]*\\.)+[A-Za-z]{2,}$"
const EMAIL_A = "^[\\w%'+-]+(?:\\.[\\w%'+-]+)*@[\\dA-Za-z]+(?:(?:\\.|-+)[\\dA-Za-z]+)*\\.[A-Za-z]{2,}$"
const NESTED = '^(a+)+$'
const SLUG = '^(?:[a-z0-9]+-?)+[a-z0-9]$'
const ASTRAL = '^(?:[😀-🙏]|[a-z])+(?:-[a-z]+)*$'
// Unanchored, so a table would need 2^21 states: refused by the construction.
const OVER = '(a|b)*a(a|b){20}'
for (const p of [EMAIL_A, EMAIL_B, NESTED, SLUG, ASTRAL, OVER]) assert.ok(choice.useSafeEngine(p), `${p} takes the linear engine`)

const s = (o = {}) => ({ type: 'string', ...o })
const LOGIN_A = { type: 'object', properties: { email: s({ minLength: 1, pattern: EMAIL_A }), password: s({ minLength: 8 }) }, required: ['email', 'password'] }
const LOGIN_B = { type: 'object', properties: { email: s({ pattern: EMAIL_B, minLength: 1 }), password: s({ minLength: 8 }) }, required: ['email', 'password'] }
const SIGNUP_B = { type: 'object', properties: { name: s({ minLength: 2, maxLength: 60 }), email: s({ pattern: EMAIL_B }), password: s({ minLength: 8, maxLength: 72 }), age: { type: 'integer', minimum: -9007199254740991, maximum: 9007199254740991, allOf: [{ minimum: 13 }, { maximum: 120 }] }, terms: { enum: [true] }, newsletter: { type: 'boolean' } }, required: ['name', 'email', 'password', 'age', 'terms'] }
const SCHEMAS = {
  pattern: s({ pattern: NESTED }),
  'astral pattern': s({ pattern: ASTRAL }),
  patternProperties: { type: 'object', patternProperties: { [NESTED]: { type: 'number' } } },
  'additionalProperties false': { type: 'object', properties: { x: true }, patternProperties: { [NESTED]: true, '^y': true }, additionalProperties: false },
  propertyNames: { type: 'object', propertyNames: { pattern: SLUG } },
  'three patterns': { type: 'object', properties: { a: s({ pattern: NESTED }), b: s({ pattern: SLUG }), c: s({ pattern: EMAIL_B }) } },
  'login A': LOGIN_A,
  'login B': LOGIN_B,
  'signup B': SIGNUP_B,
  'fill under a key': { type: 'object', patternProperties: { [NESTED]: { type: 'object', properties: { k: { type: 'string', default: 'd' } } } } },
  'two keys': { type: 'object', patternProperties: { [NESTED]: { type: 'number' }, [SLUG]: { type: 'string' } } },
  'additionalProperties schema': { type: 'object', patternProperties: { [NESTED]: true }, additionalProperties: { type: 'number' } },
  unevaluatedProperties: { type: 'object', patternProperties: { [NESTED]: true }, unevaluatedProperties: false },
  items: { type: 'array', items: s({ pattern: SLUG }) },
  anyOf: { anyOf: [s({ pattern: NESTED }), s({ pattern: SLUG }), { type: 'number' }] },
  'ref twice': { type: 'object', properties: { a: { $ref: '#/$defs/e' }, b: { $ref: '#/$defs/e' } }, $defs: { e: s({ pattern: EMAIL_B }) } },
}
// Schemas the nodes form takes apart from the pattern (it refuses
// unevaluatedProperties for the keyword).
const NODES_TAKE = new Set(['pattern', 'astral pattern', 'three patterns', 'login A', 'login B', 'signup B', 'patternProperties', 'additionalProperties false', 'propertyNames', 'fill under a key', 'two keys', 'additionalProperties schema', 'items', 'anyOf', 'ref twice'])
// Schemas a module with `fields` takes (the others order their errors).
const FIELDS_TAKE = new Set(['pattern', 'astral pattern', 'three patterns', 'login A', 'login B', 'signup B', 'ref twice'])

// Strings for a pattern: the alphabet of its parse tree, edits of seeds.
function strings (src, n, seed) {
  const r = rng(seed)
  const alpha = alphabetOf(src).codePoints.slice(0, 40).map((c) => String.fromCodePoint(c)).concat(LINE_TERMINATORS, ['\ud83d', '\ude00'])
  const seeds = ['joe.bloggs@example.com', 'a@b.co', "o'neil+tag@mail.example.org", 'a@b--c.de', 'aaaa', 'ab-cd-9', 'ab😀-cd', 'a', '', 'abc-def', 'x9', 'aa']
  const out = []
  for (let i = 0; i < n; i++) {
    let t
    if (i % 2) { t = ''; const len = (r() * 14) | 0; for (let j = 0; j < len; j++) t += alpha[(r() * alpha.length) | 0] } else {
      t = [...seeds[(r() * seeds.length) | 0]]
      const k = 1 + ((r() * 3) | 0)
      for (let j = 0; j < k; j++) { const at = (r() * (t.length + 1)) | 0; const x = r(); if (x < 0.34) t.splice(at, 1); else if (x < 0.67) t.splice(at, 0, alpha[(r() * alpha.length) | 0]); else t[at] = alpha[(r() * alpha.length) | 0] }
      t = t.join('')
    }
    out.push(t)
  }
  return out
}
function documents (name, n) {
  const schema = SCHEMAS[name]
  const pat = JSON.stringify(schema).match(/"pattern":"((?:[^"\\]|\\.)*)"/)
  const src = pat ? JSON.parse('"' + pat[1] + '"') : NESTED
  const xs = strings(src, n, 11)
  // Where several values must each match for a document to pass, most come
  // from strings the pattern accepts, so the documents are not all refused.
  const r = rng(5)
  const good = (xs, ok) => xs.map((x) => r() < 0.75 ? ok[(r() * ok.length) | 0] : x)
  const nested = good(strings(NESTED, n, 12), ['a', 'aaaa']); const slug = good(strings(SLUG, n, 13), ['ab-cd', 'x9', 'abc-def'])
  const email = good(strings(EMAIL_B, n, 14), ['joe.bloggs@example.com', 'a@b.co', "o'neil+tag@mail.example.org"])
  return xs.map((x, i) => {
    switch (name) {
      case 'fill under a key': return i % 3 === 0 ? { [nested[i]]: {} } : i % 3 === 1 ? { [nested[i]]: { k: 'set' } } : { [nested[i]]: 1 }
      // Keys that match the first pattern, the second, both or neither, each
      // with a number or a string, so a table bound to the wrong key shows.
      case 'two keys': return { [nested[i]]: i % 2 ? 1 : 'one', [slug[i]]: i % 3 ? 'two' : 2 }
      case 'additionalProperties schema': return { [nested[i]]: i % 2 ? 1 : 'one' }
      case 'unevaluatedProperties': return { [nested[i]]: 1 }
      case 'items': return i % 7 === 0 ? 'x' : [slug[i], slug[(i * 7) % n]]
      case 'anyOf': return i % 3 === 0 ? nested[i] : i % 3 === 1 ? slug[i] : i % 11 === 0 ? 5 : null
      case 'ref twice': return { a: email[i], b: email[(i * 13) % n] }
      case 'pattern': case 'astral pattern': return i % 17 === 0 ? 7 : x
      case 'patternProperties': return { [x]: i % 3 ? 1 : 'one' }
      case 'additionalProperties false': return { [x]: 1, ...(i % 5 === 0 ? { x: 1 } : {}) }
      case 'propertyNames': return { [x]: 1 }
      case 'three patterns': return { a: nested[i], b: slug[i], c: email[i] }
      case 'login A': case 'login B': return i % 23 === 0 ? { email: x } : { email: x, password: r() < 0.8 ? 'correct horse' : 'short' }
      case 'signup B': return { name: r() < 0.9 ? 'Ada' : 'A', email: x, password: 'correct horse', age: r() < 0.9 ? 30 : 7, terms: r() < 0.95 ? true : false, ...(i % 2 ? { newsletter: true } : {}) }
      default: throw new Error(name)
    }
  })
}

// ---- loading ----
let dir = null; let seq = 0
const tmpFile = (ext) => { if (dir === null) dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ata-ptabm-')); return path.join(dir, 'm' + (++seq) + ext) }
async function loadIr (src) {
  const file = tmpFile('.mjs')
  fs.writeFileSync(file, src.replace(/(['"])ata-validator\/kernels\1/g, () => JSON.stringify(KERNELS)))
  return import(pathToFileURL(file).href)
}
const loadCjs = (src) => { const m = new Module('ptab'); m.paths = Module._nodeModulePaths(ROOT); m._compile(src, path.join(ROOT, 'ptab-module.cjs')); return m.exports }
// The minified size of a page that imports the IR module: the module and
// what it takes from ata-validator/kernels, bundled.
async function pageBytes (src, gzip = false) {
  const file = tmpFile('.mjs')
  fs.writeFileSync(file, src.replace(/(['"])ata-validator\/kernels\1/g, () => JSON.stringify(KERNELS_FILE)))
  const r = await esbuild({ entryPoints: [file], bundle: true, minify: true, format: 'esm', platform: 'neutral', write: false, logLevel: 'error' })
  if (gzip) return gzipSync(r.outputFiles[0].contents).length
  return r.outputFiles[0].contents.length
}
async function minBytes (src) {
  const r = await esbuild({ stdin: { contents: src, loader: 'js' }, minify: true, format: 'cjs', write: false, logLevel: 'error' })
  return r.outputFiles[0].contents.length
}

// ---- comparing ----
const PLAIN = ['keyword', 'instancePath', 'schemaPath', 'params', 'message']
// Sorted where the writer does not promise the Validator's order.
const shape = (r, fields, sorted = false) => { const l = (r.errors || []).map((e) => JSON.stringify(fields.map((f) => e[f]))); if (sorted) l.sort(); return JSON.stringify([r.valid, l]) }
let compared = 0
function agree (label, docs, fn, want, fields, sorted = false) {
  for (const d of docs) {
    const w = want(structuredClone(d))
    const g = fn(structuredClone(d))
    if (fields === null) assert.strictEqual(g, w.valid, `${label}: verdict on ${JSON.stringify(d)}`)
    else {
      assert.strictEqual(g.valid, w.valid, `${label}: verdict on ${JSON.stringify(d)}`)
      assert.strictEqual(shape(g, fields, sorted), shape(w, fields, sorted), `${label}: errors on ${JSON.stringify(d)}`)
    }
    compared++
  }
}
const failures = []
const check = async (label, fn) => { try { await fn() } catch (e) { e.message = label + ': ' + e.message; failures.push(e) } }

// ---- every writer, tables ----
const DOCS = Object.fromEntries(Object.keys(SCHEMAS).map((n) => [n, documents(n, 3000)]))
const IR_MODES = [
  ['rich errors', {}, null],
  ['plain errors', { richErrors: false }, PLAIN],
  ['verdict procedure', { verdict: true }, null],
  ['only isValid', { only: 'isValid' }, 'verdict'],
  ['only validate, plain', { only: 'validate', richErrors: false }, PLAIN],
  ['page build', { richErrors: false, smallFormats: true }, PLAIN],
  ['two fields', { richErrors: false, fields: ['instancePath', 'message'] }, ['instancePath', 'message']],
]
for (const [name, schema] of Object.entries(SCHEMAS)) {
  const rich = new Validator(schema); const plain = new Validator(schema, { richErrors: false })
  await check(`documents ${name}`, () => {
    let yes = 0; for (const d of DOCS[name]) if (plain.validate(structuredClone(d)).valid) yes++
    assert.ok(yes >= 20 && DOCS[name].length - yes >= 20, `${yes} of ${DOCS[name].length} documents accepted`)
  })
  for (const pt of [undefined, 'always']) {
    for (const [mode, opts, f] of IR_MODES) {
      if (opts.fields && !FIELDS_TAKE.has(name)) continue
      await check(`specialize ${mode}${pt ? ' ' + pt : ''} ${name}`, async () => {
        const src = specialize(schema, { ...opts, ...(pt ? { patternTables: pt } : {}) })
        assert.ok(hasTable(src), 'no table in the module')
        assert.ok(!hasEngine(src), 'the module carries the engine')
        const m = await loadIr(src)
        const want = opts.richErrors === false ? plain : rich
        const fields = f === null ? PLAIN : f
        if (typeof m.isValid === 'function') agree('isValid', DOCS[name], (d) => m.isValid(d), (d) => want.validate(d), null)
        if (fields !== 'verdict') agree('validate', DOCS[name], (d) => m.validate(d), (d) => want.validate(d), fields)
      })
    }
  }
  // 'never' is the module of before: the engine, no table.
  await check(`specialize never ${name}`, async () => {
    const src = specialize(schema, { richErrors: false, patternTables: 'never' })
    assert.ok(hasEngine(src) && !hasTable(src), 'never: the engine and no table')
    const m = await loadIr(src)
    agree('validate', DOCS[name], (d) => m.validate(d), (d) => plain.validate(d), PLAIN)
  })
  // The nodes form: taken now, with a table.
  if (NODES_TAKE.has(name)) {
    await check(`nodeModule ${name}`, () => {
      const r = nodeModule(schema)
      assert.ok(r.source !== null, `refused: ${r.refused}`)
      assert.ok(hasTable(r.source) && !hasEngine(r.source), 'a table and no engine')
      for (const N of [EVERY, kernelFor(r.flags)]) {
        const m = loadNodes(r.source, N)
        agree('isValid', DOCS[name], (d) => m.isValid(d), (d) => plain.validate(d), null)
        agree('validate', DOCS[name], (d) => m.validate(d), (d) => plain.validate(d), ['instancePath', 'message'])
      }
    })
  }
  // What `ata build` writes: tables inlined, nothing imported.
  const STANDALONE = [
    ['toStandaloneModule order', { order: true }, ['code', 'keyword', 'instancePath', 'schemaPath', 'params', 'message'], rich],
    ['toStandaloneModule plainErrors', { plainErrors: true, source: false }, PLAIN, plain],
    ['toStandaloneModule onePass', { onePass: true }, null, rich],
    ['toStandaloneModule abortEarly', { abortEarly: true }, 'verdict', rich],
  ]
  for (const pt of [undefined, 'always']) {
    for (const [label, opts, fields, want] of STANDALONE) {
      await check(`${label}${pt ? ' ' + pt : ''} ${name}`, () => {
        const src = aot.toStandaloneModule(new Validator(schema), { format: 'cjs', onWarning () {}, ...opts, ...(pt ? { patternTables: pt } : {}) })
        assert.ok(hasTable(src), 'no table in the module')
        assert.ok(!hasEngine(src), 'the module carries the engine')
        assert.ok(!/require\(|\bimport /.test(src), 'the module imports something')
        const m = loadCjs(src)
        agree('isValid', DOCS[name], (d) => m.isValid(d), (d) => want.validate(d), null)
        const sorted = opts.order !== true
        if (fields === null) agree('validate', DOCS[name], (d) => m.validate(d), (d) => want.validate(d), ['keyword', 'instancePath', 'schemaPath', 'params'], sorted)
        else if (fields !== 'verdict') agree('validate', DOCS[name], (d) => m.validate(d), (d) => want.validate(d), fields, sorted)
      })
    }
  }
  await check(`build toStandaloneModule ${name}`, () => {
    const src = buildLib.toStandaloneModule(schema, { format: 'cjs' })
    assert.ok(hasTable(src) && !hasEngine(src), 'a table and no engine')
    const m = loadCjs(src)
    agree('validate', DOCS[name], (d) => m.validate(d), (d) => rich.validate(d), ['keyword', 'instancePath', 'schemaPath', 'params', 'message'], true)
  })
  for (const [label, write] of [
    ['bundleStandalone', () => aot.bundleStandalone(Validator, [schema], { format: 'cjs' })],
    ['bundleCompact', () => aot.bundleCompact(Validator, [schema], { format: 'cjs' })],
  ]) {
    await check(`${label} ${name}`, () => {
      const src = write()
      assert.ok(hasTable(src) && !hasEngine(src), 'a table and no engine')
      const fn = loadCjs(src)[0]
      // The verdict is the Validator's; the errors are the bundle's of
      // before, written with the engine (a bundle gives no detail for some
      // keywords, unevaluatedProperties among them, tables or not).
      const before = loadCjs(label === 'bundleStandalone' ? aot.bundleStandalone(Validator, [schema], { format: 'cjs', patternTables: 'never' }) : aot.bundleCompact(Validator, [schema], { format: 'cjs', patternTables: 'never' }))[0]
      agree('verdict', DOCS[name], (d) => fn(d).valid, (d) => rich.validate(d), null)
      agree('validate', DOCS[name], (d) => fn(d), (d) => before(d), ['keyword', 'instancePath', 'schemaPath', 'params', 'message', 'code', 'path'], true)
    })
  }
}

// ---- all or none ----
{
  const mixed = { type: 'object', properties: { a: s({ pattern: NESTED }), b: s({ pattern: OVER }), c: s({ pattern: EMAIL_B }) } }
  const want = new Validator(mixed, { richErrors: false })
  // b gets strings OVER accepts (an a 21 characters from the end) as well.
  const docs = strings(OVER, 2000, 3).map((x, i) => ({ a: i % 3 ? 'aaa' : x, b: i % 2 ? 'ab'.repeat(5) + 'a' + (i % 4 === 1 ? 'b' : 'a').repeat(20) : x, c: i % 5 ? 'joe@example.com' : x }))
  await check('all or none, documents', () => {
    let yes = 0; for (const d of docs) if (want.validate(d).valid) yes++
    assert.ok(yes >= 20 && docs.length - yes >= 20, `${yes} of ${docs.length} documents accepted`)
  })
  for (const pt of [undefined, 'always']) {
    await check(`all or none, specialize ${pt || 'auto'}`, async () => {
      const src = specialize(mixed, { richErrors: false, ...(pt ? { patternTables: pt } : {}) })
      assert.ok(hasEngine(src) && !hasTable(src), 'one pattern without a table keeps the engine for all, and no table')
      agree('validate', docs, (await loadIr(src)).validate, (d) => want.validate(d), PLAIN)
    })
    await check(`all or none, toStandaloneModule ${pt || 'auto'}`, () => {
      const src = aot.toStandaloneModule(new Validator(mixed), { format: 'cjs', plainErrors: true, source: false, onWarning () {}, ...(pt ? { patternTables: pt } : {}) })
      assert.ok(hasEngine(src) && !hasTable(src), 'one pattern without a table keeps the engine for all, and no table')
      agree('validate', docs, loadCjs(src).validate, (d) => want.validate(d), PLAIN, true)
    })
  }
  // The same across a bundle of schemas: one refused pattern in any of them.
  await check('all or none, bundleStandalone', () => {
    const src = aot.bundleStandalone(Validator, [LOGIN_B, s({ pattern: OVER })], { format: 'cjs' })
    assert.ok(hasEngine(src) && !hasTable(src), 'one pattern without a table keeps the engine for the bundle')
  })
  // The pattern alone, and the nodes form.
  await check('past the state limit', async () => {
    const leaf = s({ pattern: OVER })
    for (const pt of [undefined, 'always']) {
      const src = specialize(leaf, { ...(pt ? { patternTables: pt } : {}) })
      assert.ok(hasEngine(src) && !hasTable(src), `specialize ${pt || 'auto'}: the engine`)
      const a = aot.toStandaloneModule(new Validator(leaf), { format: 'cjs', ...(pt ? { patternTables: pt } : {}) })
      assert.ok(hasEngine(a) && !hasTable(a), `toStandaloneModule ${pt || 'auto'}: the engine`)
    }
    const r = nodeModule(leaf)
    assert.strictEqual(r.source, null, 'the nodes form refuses a pattern without a table')
    assert.ok(r.refused.includes('a pattern that needs the linear engine'), r.refused)
  })
}

// ---- patterns the engine cannot run stay on the RegExp ----
for (const p of ['^(a)\\1$', '^(?=a)a+$', '^\\p{L}+$']) {
  await check(`RegExp ${p}`, async () => {
    const leaf = s({ pattern: p })
    for (const pt of [undefined, 'always']) {
      const src = specialize(leaf, { ...(pt ? { patternTables: pt } : {}) })
      assert.ok(!hasTable(src) && !hasEngine(src), `specialize ${pt || 'auto'}: neither a table nor the engine`)
      assert.ok(src.includes('new RegExp('), `specialize ${pt || 'auto'}: the RegExp`)
    }
  })
}

// ---- by size ----
{
  // Far past the point where the engine is the smaller page, so the outcome
  // does not hang on how compact a table's encoding is.
  const many = Array.from({ length: 300 }, (_, i) => `^(?:[a-z]+\\.)*[a-z]+@k${i}(?:-[0-9]+)*$`)
  for (const p of many) assert.ok(choice.useSafeEngine(p), `${p} takes the linear engine`)
  const cases = [
    ['one pattern', s({ pattern: EMAIL_B }), 'tables'],
    ['three patterns', SCHEMAS['three patterns'], 'tables'],
    ['three hundred patterns', { type: 'object', properties: Object.fromEntries(many.map((p, i) => ['f' + i, s({ pattern: p })])) }, 'engine'],
  ]
  for (const [label, schema, expect] of cases) {
    await check(`by size, specialize, ${label}`, async () => {
      const auto = specialize(schema, { richErrors: false })
      const always = specialize(schema, { richErrors: false, patternTables: 'always' })
      const never = specialize(schema, { richErrors: false, patternTables: 'never' })
      assert.ok(hasTable(always) && !hasEngine(always), 'always: tables')
      assert.ok(hasEngine(never) && !hasTable(never), 'never: the engine')
      const [a, t, e] = [await pageBytes(auto), await pageBytes(always), await pageBytes(never)]
      assert.strictEqual(auto, t <= e ? always : never, `auto wrote the larger page: auto ${a}, tables ${t}, engine ${e} bytes minified`)
      assert.strictEqual(t <= e ? 'tables' : 'engine', expect, `tables ${t}, engine ${e} bytes minified`)
    })
    await check(`by size, toStandaloneModule, ${label}`, async () => {
      const w = (pt) => aot.toStandaloneModule(new Validator(schema), { format: 'cjs', plainErrors: true, source: false, onWarning () {}, ...(pt ? { patternTables: pt } : {}) })
      const [auto, always, never] = [w(undefined), w('always'), w('never')]
      assert.ok(hasTable(always) && !hasEngine(always), 'always: tables')
      assert.ok(hasEngine(never) && !hasTable(never), 'never: the engine')
      const [t, e] = [await minBytes(always), await minBytes(never)]
      assert.strictEqual(auto, t <= e ? always : never, `auto wrote the larger module: tables ${t}, engine ${e} bytes minified`)
      assert.strictEqual(t <= e ? 'tables' : 'engine', expect, `tables ${t}, engine ${e} bytes minified`)
    })
  }
}

// ---- the pages of the build plan ----
for (const [name, schema] of [['login A', LOGIN_A], ['login B', LOGIN_B], ['signup B', SIGNUP_B]]) {
  for (const [mode, opts, fields] of [['page build', { richErrors: false, smallFormats: true }, PLAIN], ['verdict only', { only: 'isValid' }, null]]) {
    await check(`page ${name}, ${mode}`, async () => {
      const tablesSrc = specialize(schema, { ...opts, patternTables: 'always' })
      const engineSrc = specialize(schema, { ...opts, patternTables: 'never' })
      assert.ok(hasTable(tablesSrc) && !hasEngine(tablesSrc), 'always: tables and no engine')
      assert.ok(hasEngine(engineSrc) && !hasTable(engineSrc), 'never: the engine and no table')
      const shipped = await pageBytes(specialize(schema, opts), true)
      const baseline = await pageBytes(engineSrc, true)
      console.log(`page ${name}, ${mode}: engine ${baseline}, auto ${shipped} bytes gzip`)
      assert.ok(shipped < baseline, `${name} grew with automatic pattern tables`)
      const tables = await loadIr(tablesSrc)
      const engine = await loadIr(engineSrc)
      const want = new Validator(schema, { richErrors: false })
      const docs = documents(name, 200000)
      let accepted = 0
      for (const d of docs) {
        const w = want.validate(d)
        if (w.valid) accepted++
        if (fields === null) {
          assert.strictEqual(tables.isValid(d), w.valid, `tables: verdict on ${JSON.stringify(d)}`)
          assert.strictEqual(engine.isValid(d), w.valid, `engine: verdict on ${JSON.stringify(d)}`)
        } else {
          const want1 = shape(w, fields)
          assert.strictEqual(shape(tables.validate(d), fields), want1, `tables: on ${JSON.stringify(d)}`)
          assert.strictEqual(shape(engine.validate(d), fields), want1, `engine: on ${JSON.stringify(d)}`)
        }
        compared++
      }
      assert.ok(accepted > 1000 && accepted < docs.length - 1000, `${accepted} of ${docs.length} documents accepted`)
    })
  }
}


// ---- the defaults fill pass ----
// The fill reads a patternProperties key by the same pattern: inside "all".
{
  const name = 'fill under a key'
  const schema = SCHEMAS[name]
  const docs = DOCS[name]
  const want = new Validator(schema, { useDefaults: true })
  const wantPlain = new Validator(schema, { useDefaults: true, richErrors: false })
  // The verdict and the document after the call, as the Validator's.
  const fills = (label, fn, v = want) => {
    for (const d of docs) {
      const a = structuredClone(d); const b = structuredClone(d)
      const w = v.validate(a).valid
      const g = fn(b)
      assert.strictEqual(typeof g === 'boolean' ? g : g.valid, w, `${label}: verdict on ${JSON.stringify(d)}`)
      assert.deepStrictEqual(b, a, `${label}: the document after the call, from ${JSON.stringify(d)}`)
      compared++
    }
  }
  // The engine's text in the bundled page, not only its name in the source.
  const bundleHasEngine = async (src) => {
    const file = tmpFile('.mjs')
    fs.writeFileSync(file, src.replace(/(['"])ata-validator\/kernels\1/g, () => JSON.stringify(KERNELS_FILE)))
    const r = await esbuild({ entryPoints: [file], bundle: true, format: 'esm', platform: 'neutral', write: false, logLevel: 'error' })
    return /instruction budget/.test(r.outputFiles[0].text)
  }
  const IR_FILL = [
    ['rich', { useDefaults: true }, want],
    ['plain', { useDefaults: true, richErrors: false }, wantPlain],
    ['verdict', { useDefaults: true, verdict: true }, want],
    ['fillSource', { useDefaults: true, richErrors: false, fillSource: buildLib.defaultsSource }, wantPlain],
  ]
  for (const pt of [undefined, 'always', 'never']) {
    const tables = pt !== 'never'
    for (const [mode, opts, v] of IR_FILL) {
      await check(`fill, specialize ${mode} ${pt || 'auto'}`, async () => {
        const src = specialize(schema, { ...opts, ...(pt ? { patternTables: pt } : {}) })
        assert.strictEqual(hasTable(src), tables, tables ? 'no table in the module' : 'never: a table in the module')
        assert.strictEqual(hasEngine(src), !tables, tables ? 'the module carries the engine' : 'never: no engine')
        if (tables) assert.ok(!(await bundleHasEngine(src)), 'the bundled page holds the engine')
        const m = await loadIr(src)
        fills('validate', (d) => m.validate(d), v)
      })
    }
    const ptOpt = pt ? { patternTables: pt } : {}
    for (const [label, write] of [
      ['toStandaloneModule', () => { const src = aot.toStandaloneModule(new Validator(schema, { useDefaults: true }), { format: 'cjs', onWarning () {}, ...ptOpt }); const m = loadCjs(src); return [src, (d) => m.validate(d)] }],
      ['bundleStandalone', () => { const src = aot.bundleStandalone(Validator, [schema], { format: 'cjs', useDefaults: true, ...ptOpt }); return [src, loadCjs(src)[0]] }],
      ['bundleCompact', () => { const src = aot.bundleCompact(Validator, [schema], { format: 'cjs', useDefaults: true, ...ptOpt }); return [src, loadCjs(src)[0]] }],
    ]) {
      await check(`fill, ${label} ${pt || 'auto'}`, () => {
        const [src, fn] = write()
        assert.strictEqual(hasTable(src), tables, tables ? 'no table in the module' : 'never: a table in the module')
        assert.strictEqual(hasEngine(src), !tables, tables ? 'the module carries the engine' : 'never: no engine')
        fills(label, fn)
      })
    }
  }
}

// ---- 'never' at every door, and the option's values ----
for (const [name, schema] of [['login B', LOGIN_B], ['three patterns', SCHEMAS['three patterns']]]) {
  for (const [label, write] of [
    ['bundleStandalone', (o) => aot.bundleStandalone(Validator, [schema], { format: 'cjs', ...o })],
    ['bundleCompact', (o) => aot.bundleCompact(Validator, [schema], { format: 'cjs', ...o })],
    ['build toStandaloneModule', (o) => buildLib.toStandaloneModule(schema, { format: 'cjs', ...o })],
  ]) {
    await check(`never, ${label} ${name}`, () => {
      const src = write({ patternTables: 'never' })
      assert.ok(hasEngine(src) && !hasTable(src), 'never: the engine and no table')
      const want = new Validator(schema)
      const out = loadCjs(src); const fn = Array.isArray(out) ? out[0] : out.validate
      agree('validate', DOCS[name], (d) => fn(d), (d) => want.validate(d), ['keyword', 'instancePath', 'schemaPath', 'params', 'message'], true)
    })
  }
}
await check('the option takes auto, always and never only', () => {
  const leaf = s({ pattern: EMAIL_B })
  for (const bad of ['yes', true, false, 'Always', null, 1]) {
    for (const [label, write] of [
      ['specialize', () => specialize(leaf, { patternTables: bad })],
      ['toStandaloneModule', () => aot.toStandaloneModule(new Validator(leaf), { format: 'cjs', patternTables: bad })],
      ['build toStandaloneModule', () => buildLib.toStandaloneModule(leaf, { format: 'cjs', patternTables: bad })],
      ['bundleStandalone', () => aot.bundleStandalone(Validator, [leaf], { format: 'cjs', patternTables: bad })],
      ['bundleCompact', () => aot.bundleCompact(Validator, [leaf], { format: 'cjs', patternTables: bad })],
    ]) {
      assert.throws(write, (e) => e instanceof TypeError && /patternTables/.test(e.message), `${label} with patternTables ${JSON.stringify(bad)}`)
    }
  }
  // undefined is the default.
  assert.ok(hasTable(specialize(leaf, { patternTables: undefined })))
})

// ---- more by size ----
const chars = (n) => Array.from({ length: n }, (_, i) => String.fromCodePoint(0x100 + i)).join('')
{
  const many = Array.from({ length: 300 }, (_, i) => `^(?:[a-z]+\\.)*[a-z]+@k${i}(?:-[0-9]+)*$`)
  const withN = (n) => ({ type: 'object', properties: Object.fromEntries(many.slice(0, n).map((p, i) => ['f' + i, s({ pattern: p })])) })
  // A ladder: at each rung `auto` is never larger than `never` and at most
  // 256 bytes larger than `always`, minified. An estimate may miss a small
  // saving; it may not make a page larger than the page of before.
  const turns = { specialize: null, toStandaloneModule: null }
  for (const n of [1, 2, 5, 10, 20, 30, 40, 60, 100]) {
    const schema = withN(n)
    await check(`ladder, specialize, ${n} patterns`, async () => {
      const w = (pt) => specialize(schema, { richErrors: false, ...(pt ? { patternTables: pt } : {}) })
      const [a, t, e] = [await pageBytes(w()), await pageBytes(w('always')), await pageBytes(w('never'))]
      assert.ok(a <= e, `auto ${a} bytes, larger than never ${e}`)
      assert.ok(a <= t + 256, `auto ${a} bytes, more than 256 over always ${t}`)
      if (turns.specialize === null && hasEngine(w())) turns.specialize = `${n} (tables ${t}, engine ${e})`
    })
    await check(`ladder, toStandaloneModule, ${n} patterns`, async () => {
      const w = (pt) => aot.toStandaloneModule(new Validator(schema), { format: 'cjs', plainErrors: true, source: false, onWarning () {}, ...(pt ? { patternTables: pt } : {}) })
      const [a, t, e] = [await minBytes(w()), await minBytes(w('always')), await minBytes(w('never'))]
      assert.ok(a <= e, `auto ${a} bytes, larger than never ${e}`)
      assert.ok(a <= t + 256, `auto ${a} bytes, more than 256 over always ${t}`)
      if (turns.toStandaloneModule === null && hasEngine(w())) turns.toStandaloneModule = `${n} (tables ${t}, engine ${e})`
    })
  }
  console.log(`test_pattern_table_modules: auto turns to the engine at ${turns.specialize || 'no rung'} patterns for specialize, ${turns.toStandaloneModule || 'no rung'} for toStandaloneModule`)
  // Bundles by size: 300 schemas of one pattern each keep the engine, 3 take tables.
  for (const [label, write] of [
    ['bundleStandalone', (xs) => aot.bundleStandalone(Validator, xs, { format: 'cjs' })],
    ['bundleCompact', (xs) => aot.bundleCompact(Validator, xs, { format: 'cjs' })],
  ]) {
    await check(`by size, ${label}`, () => {
      const big = write(many.map((p) => s({ pattern: p })))
      assert.ok(hasEngine(big) && !hasTable(big), '300 schemas: the engine and no table')
      const small = write(many.slice(0, 3).map((p) => s({ pattern: p })))
      assert.ok(hasTable(small) && !hasEngine(small), '3 schemas: tables and no engine')
      const fns = loadCjs(small)
      for (let i = 0; i < 3; i++) for (const x of ['ab@k' + i, 'a.b@k' + i + '-12', 'ab@k' + (i + 1), 'a..b@k' + i]) assert.strictEqual(fns[i](x).valid, new Validator(s({ pattern: many[i] })).validate(x).valid, `${label} schema ${i} on ${x}`)
    })
  }
  // One pattern used five times is one table.
  await check('one pattern, five uses', async () => {
    const five = { type: 'object', properties: Object.fromEntries(['a', 'b', 'c', 'd', 'e'].map((k) => [k, s({ pattern: EMAIL_B })])) }
    const docs = strings(EMAIL_B, 500, 21).map((x, i) => ({ a: x, b: i % 2 ? x : 'a@b.co', c: 'joe@example.com', d: x, e: i % 3 ? 'a@b.co' : x }))
    const want = new Validator(five, { richErrors: false })
    const ir = specialize(five, { richErrors: false, patternTables: 'always' })
    const st = aot.toStandaloneModule(new Validator(five), { format: 'cjs', plainErrors: true, source: false, onWarning () {}, patternTables: 'always' })
    for (const [label, src] of [['specialize', ir], ['toStandaloneModule', st]]) {
      const calls = src.match(/[\w$]*patternTable[\w$]*\(/g) || []
      assert.strictEqual(calls.length, 1, `${label}: the runner is called ${calls.length} times`)
    }
    agree('specialize', docs, (await loadIr(ir)).validate, (d) => want.validate(d), PLAIN)
    agree('toStandaloneModule', docs, loadCjs(st).validate, (d) => want.validate(d), PLAIN, true)
  })
  // One table larger than the engine, if the construction takes it.
  await check('a table larger than the engine', async () => {
    const leaf = s({ pattern: '^' + chars(300) + '$' })
    const auto = specialize(leaf, { richErrors: false })
    const always = specialize(leaf, { richErrors: false, patternTables: 'always' })
    const never = specialize(leaf, { richErrors: false, patternTables: 'never' })
    if (!hasTable(always)) { assert.strictEqual(auto, never, 'refused: auto is the engine'); return }
    const [t, e] = [await pageBytes(always), await pageBytes(never)]
    assert.strictEqual(auto, t <= e ? always : never, `tables ${t}, engine ${e}`)
  })
  // Patterns the RegExp runs in linear time stay on it under 'always'.
  for (const p of ['^[a-z]+$', '^[0-9]{5}$']) {
    await check(`always leaves ${p} on the RegExp`, () => {
      assert.ok(!choice.useSafeEngine(p))
      const leaf = s({ pattern: p })
      for (const src of [specialize(leaf, { patternTables: 'always' }), aot.toStandaloneModule(new Validator(leaf), { format: 'cjs', patternTables: 'always' })]) assert.ok(!hasTable(src) && !hasEngine(src), 'neither a table nor the engine')
    })
  }
}

// ---- a page of two IR modules ----
// Per module, not per page: one module keeps the engine (its pattern has no
// table) beside one with a table. Both answer as the Validator; the page's
// bytes are printed beside the page of both on 'never'.
await check('a page of two modules', async () => {
  const over = s({ pattern: OVER })
  const a = specialize(over, { richErrors: false }); const b = specialize(LOGIN_B, { richErrors: false })
  assert.ok(hasEngine(a) && !hasTable(a) && hasTable(b) && !hasEngine(b), 'one module with the engine, one with a table')
  const ma = await loadIr(a); const mb = await loadIr(b)
  const vo = new Validator(over, { richErrors: false }); const vl = new Validator(LOGIN_B, { richErrors: false })
  agree('engine module', strings(OVER, 500, 4).concat(['ab'.repeat(5) + 'a' + 'b'.repeat(20)]), ma.validate, (d) => vo.validate(d), PLAIN)
  agree('table module', DOCS['login B'], mb.validate, (d) => vl.validate(d), PLAIN)
  const page = async (x, y) => {
    const fa = tmpFile('.mjs'); const fb = tmpFile('.mjs'); const k = (t) => t.replace(/(['"])ata-validator\/kernels\1/g, () => JSON.stringify(KERNELS_FILE))
    fs.writeFileSync(fa, k(x)); fs.writeFileSync(fb, k(y))
    const r = await esbuild({ stdin: { contents: `import * as A from ${JSON.stringify(fa)}\nimport * as B from ${JSON.stringify(fb)}\nglobalThis.P = [A, B]`, loader: 'js', resolveDir: ROOT }, bundle: true, minify: true, format: 'esm', platform: 'neutral', write: false, logLevel: 'error' })
    return r.outputFiles[0].contents.length
  }
  const both = await page(a, b)
  const never = await page(specialize(over, { richErrors: false, patternTables: 'never' }), specialize(LOGIN_B, { richErrors: false, patternTables: 'never' }))
  console.log(`test_pattern_table_modules: a page of two modules, one with the engine and one with a table, ${both} bytes minified; both on never ${never}`)
})

if (dir !== null) fs.rmSync(dir, { recursive: true, force: true })
if (failures.length) {
  for (const e of failures) console.error(String(e.message).split('\n')[0].slice(0, 300))
  console.error(`test_pattern_table_modules: ${failures.length} failed`)
  process.exit(1)
}
console.log(`test_pattern_table_modules: ${compared} answers, every writer with tables against the Validator, all or none, by size, and three pages at 200,000 documents`)
