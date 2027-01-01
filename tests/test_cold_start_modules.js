'use strict'

// The modules a process loads to answer its first request on an ordinary
// schema: require, construct, accept, reject and read the errors. Every
// module on this path is parsed in every process, serverless starts
// included, so one that joins it should be a decision, not a side effect.
// lib/defaults.js joined it unnoticed and cost 0.07 ms of every start; it
// now loads only for a schema with defaults, which the second half checks.
// lib/error-messages.js loads only for a schema with `errorMessage`, which
// the third half checks; loading it to ask cost 0.1 ms of a ten-route boot.
//
// lib/diagnostic-source.js left it with lib/json-rejections.js, which carries
// the only use: the rejection validateJSON returns loads both on first need.
//
// When this fails because a module was added on purpose, measure the cold
// start against the previous tag and update the list.

const assert = require('assert')
const path = require('path')
const { spawnSync } = require('child_process')

const root = path.resolve(__dirname, '..')
const EXPECTED = [
  'index.js',
  // The code generator's paths, split out of index.js so the edge entry
  // (index.edge.js) can leave them out.
  'lib/codegen-engine.js',
  'lib/combined-runtime.js',
  'lib/dialect.js',
  'lib/enrich-error.js',
  'lib/error-codes.js',
  'lib/compile-fn.js',
  'lib/env.js',
  'lib/js-compiler.js',
  'lib/js-compiler-errors.js',
  'lib/keywords.js',
  'lib/levenshtein.js',
  'lib/pointer.js',
  'lib/rejections.js',
  'lib/schema-order.js',
  'lib/schema-scan.js',
  // The alphabet the generators write a schema's own text in; they load it.
  'lib/schema-text.js',
  'lib/suggestions.js',
  // Written once, validate() is put into its caller: 2.8 against 7.1 ns.
  'lib/validate-once.js',
  'lib/validator-core.js',
]

// A fresh process each, so nothing this test file loaded counts.
function loadedBy (body) {
  const src = `
    const path = require('path')
    const { Validator } = require(${JSON.stringify(root)})
    ${body}
    console.log(JSON.stringify(Object.keys(require.cache).filter((f) => f.startsWith(${JSON.stringify(root + path.sep)})).map((f) => path.relative(${JSON.stringify(root)}, f).split(path.sep).join('/')).sort()))
  `
  const r = spawnSync(process.execPath, ['-e', src], { encoding: 'utf8' })
  assert.strictEqual(r.status, 0, r.stderr)
  return JSON.parse(r.stdout.trim().split('\n').pop())
}

const plain = loadedBy(`
  const v = new Validator({ type: 'object', properties: { id: { type: 'integer', minimum: 1 }, name: { type: 'string' } }, required: ['id'] })
  if (!v.validate({ id: 1 }).valid) throw new Error('accept')
  if (!v.validate({}).errors[0].message) throw new Error('errors')
  if (!v.isValidObject({ id: 2 })) throw new Error('verdict')
`)
assert.deepStrictEqual(plain.filter((f) => !EXPECTED.includes(f)), [], 'modules joined the cold path')
assert.deepStrictEqual(EXPECTED.filter((f) => !plain.includes(f)), [], 'modules left the cold path; update the list')

// A pattern the generator writes inline asks neither which engine runs a
// pattern nor whether it has a scanner: the modules that answer (pattern-choice,
// regex-linear, safe-regex, pattern-scanners) cost 1.2 ms of a first validate().
const withPattern = loadedBy(`
  const v = new Validator({ type: 'object', properties: { zip: { type: 'string', pattern: '^[0-9]{5}$' }, code: { type: 'string', pattern: '^[A-Z]+$' } }, required: ['zip'] })
  if (!v.validate({ zip: '34000', code: 'AB' }).valid) throw new Error('accept')
  if (v.validate({ zip: '3400' }).valid || v.validate({ zip: '34000', code: 'a' }).valid) throw new Error('refuse')
  if (!v.isValidObject({ zip: '34000' })) throw new Error('verdict')
`)
assert.deepStrictEqual(withPattern.filter((f) => !EXPECTED.includes(f)), [], 'modules joined the cold path of an inline pattern')

// One that runs as an expression asks for the engine, not for a scanner.
const withExpression = loadedBy(`
  const v = new Validator({ type: 'object', properties: { p: { type: 'string', pattern: '^(a|b)+c?$' } } })
  if (!v.validate({ p: 'abc' }).valid || v.validate({ p: 'x' }).valid) throw new Error('pattern')
`)
assert.ok(withExpression.includes('lib/pattern-choice.js') && !withExpression.includes('lib/pattern-scanners.js'), 'a pattern with no scanner does not load the scanners')

// With defaults filled (useDefaults: true) the closure pass loads, where the
// generated pass is not available, and still fills them in.
const withDefaults = loadedBy(`
  const v = new Validator({ type: 'object', properties: { page: { type: 'integer', default: 1 } } }, { engine: 'interpreter', useDefaults: true })
  const d = {}
  v.validate(d)
  if (d.page !== 1) throw new Error('default not applied: ' + JSON.stringify(d))
`)
assert.ok(withDefaults.includes('lib/defaults.js'), 'a schema with defaults on the interpreter loads the defaults pass')

const withMessages = loadedBy(`
  const v = new Validator({ type: 'object', properties: { n: { type: 'integer', errorMessage: 'n must be a whole number' } } })
  const r = v.validate({ n: 'x' })
  if (r.errors[0].message !== 'n must be a whole number') throw new Error('errorMessage not applied: ' + r.errors[0].message)
`)
assert.ok(withMessages.includes('lib/error-messages.js'), 'a schema with errorMessage loads its module and applies the message')

// ata-validator/lite answers a small schema on the closed tier-0 plan
// (lib/tier0.js). A string property without a `format` must not load
// lib/formats.js and lib/uri-core.js for it: that cost 0.42 ms of the
// import and first validate of lite.mjs (6.0 to 6.4 ms) from 5618184.
const liteLoaded = (schema) => {
  const src = `
    const path = require('path')
    const { Validator } = require(${JSON.stringify(path.join(root, 'lite.js'))})
    const v = new Validator(${JSON.stringify(schema)})
    if (!v.validate({ id: 1, name: 'a' }).valid || v.validate({ id: 0 }).valid) throw new Error('wrong verdict')
    console.log(JSON.stringify(Object.keys(require.cache).filter((f) => f.startsWith(${JSON.stringify(root + path.sep)})).map((f) => path.relative(${JSON.stringify(root)}, f).split(path.sep).join('/'))))
  `
  const r = spawnSync(process.execPath, ['-e', src], { encoding: 'utf8' })
  assert.strictEqual(r.status, 0, r.stderr)
  return JSON.parse(r.stdout.trim().split('\n').pop())
}
const liteNoFormat = liteLoaded({ type: 'object', properties: { id: { type: 'integer', minimum: 1 }, name: { type: 'string', minLength: 1 } }, required: ['id', 'name'] })
assert.ok(!liteNoFormat.includes('lib/formats.js'), 'lite on a schema without a format loads lib/formats.js')
const liteFormat = liteLoaded({ type: 'object', properties: { id: { type: 'integer', minimum: 1 }, name: { type: 'string', minLength: 1 }, mail: { type: 'string', format: 'email' } }, required: ['id', 'name'] })
assert.ok(liteFormat.includes('lib/formats.js'), 'lite on a schema with a format loads lib/formats.js')

// V8 reads an expression literal while it parses the file, and the table
// behind \p{...} costs more than the rest of the file: 0.15 ms of a process.
{
  const text = require('node:fs').readFileSync(require('node:path').join(__dirname, '../lib/formats.js'), 'utf8')
  assert.ok(!/= \/.*\\p\{/.test(text), 'lib/formats.js holds a \\p{...} expression as a literal; compile it at the first use')
}

console.log(`ok: an ordinary schema's first answers load the ${EXPECTED.length} expected modules and no others`)
