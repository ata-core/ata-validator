// The root import of a browser or worker bundle answers every schema and takes
// the options with nothing registered (all but patternFallback, refused by name), with the errors the Node entry gives,
// so a page that moves from 1.x keeps working. ata-validator/v2 is the engine
// alone, and importing it, or defineSchema by itself, brings none of the rest.
import assert from 'node:assert'
import fs from 'node:fs'
import vm from 'node:vm'
import { createRequire } from 'node:module'
import { gzipSync } from 'node:zlib'
import { fileURLToPath } from 'node:url'
import { Validator as Node } from '../index.mjs'
const { buildSync } = createRequire(import.meta.url)('esbuild')

const resolveDir = fileURLToPath(new URL('..', import.meta.url))
const bundle = (contents, o) => buildSync({ stdin: { contents, resolveDir, sourcefile: 'page.mjs' }, bundle: true, minify: true, format: 'iife', platform: 'browser', write: false, logLevel: 'silent', ...o }).outputFiles[0].contents
const run = (bytes) => { const c = vm.createContext({ TextDecoder, URL, console }, { codeGeneration: { strings: false } }); vm.runInContext(Buffer.from(bytes).toString(), c); return c }

const PLAN = { type: 'object', properties: { plan: { type: 'string', default: 'free' } }, required: ['plan'] }
const CASES = [
  [{ type: 'object', properties: { email: { type: 'string', format: 'email' } }, required: ['email'] }, [{ email: 'a@b.co' }, { email: 'x' }, {}]],
  [{ type: 'string', format: 'idn-hostname' }, ['\u4f8b\u3048.jp', 'a..b', 'xn--a']],
  [{ type: 'string', format: 'uri' }, ['https://a.b/', 'no']],
  [{ type: 'string', pattern: '^(a+)+$' }, ['aaa', 'aab']],
  [{ type: 'array', uniqueItems: true, contains: { const: { a: 1 } } }, [[{ a: 1 }], [{ a: 1 }, { a: 1 }], []]],
  [{ $schema: 'http://json-schema.org/draft-07/schema#', definitions: { n: { type: 'number' } }, items: [{ $ref: '#/definitions/n' }], dependencies: { a: ['b'] } }, [[1], ['x'], { a: 1 }]],
  [{ $ref: 'https://json-schema.org/draft/2020-12/schema' }, [{ type: 'object' }, { type: 1 }]],
  [{ properties: { a: true }, unevaluatedProperties: false }, [{ a: 1 }, { b: 1 }]],
  [{ anyOf: [{ type: 'string' }, { type: 'number', minimum: 3 }] }, ['x', 1, {}]],
  [{ properties: { b: { type: 'string' }, a: { type: 'string' } }, required: ['c'], additionalProperties: false }, [{ a: 1, b: 1, z: 1 }]],
  [{ type: 'object', required: ['a'], errorMessage: { required: { a: 'fill in a' } } }, [{}]],
  [{ properties: { a: { $ref: 'urn:none' } } }, [{}, { a: 1 }]],
  [PLAN, [{}, { plan: 'pro' }]],
  [PLAN, [{}, { plan: 'pro' }], { useDefaults: true }],
  [{ properties: { n: { type: 'integer' } } }, [{ n: '7' }, { n: 'x' }], { coerceTypes: true }],
  [{ properties: { n: {} }, additionalProperties: false }, [{ n: 1, x: 1 }], { removeAdditional: true }],
  [{ type: 'string', format: 'email' }, ['x'], { assertFormat: false }],
  [{ type: 'string' }, [1], { verbose: true }],
  [{ type: 'string' }, [1], { richErrors: false }],
  [{ $ref: 'urn:a' }, [1, 'x'], { schemas: [{ $id: 'urn:a', type: 'string' }] }],
]
// Written as text and run where the Validator is, so that schema and documents
// are that page's own objects.
const ASK = '(V, c) => { const [schema, docs, opts] = JSON.parse(c); return JSON.stringify(docs.map((doc) => { const r = new V(schema, opts).validate(doc); return [r.valid, r.errors, doc] })) }'
const PAGE = "import { Validator } from 'ata-validator'\nglobalThis.V = Validator"
const TARGETS = {
  browser: bundle(PAGE),
  workerd: bundle(PAGE, { conditions: ['workerd', 'worker'], platform: 'neutral' }),
  'edge-light': bundle(PAGE, { conditions: ['edge-light'], platform: 'neutral' }),
  require: bundle("globalThis.V = require('ata-validator').Validator"),
}
const here = vm.runInThisContext(ASK)
for (const [name, bytes] of Object.entries(TARGETS)) {
  const page = run(bytes)
  const ask = vm.runInContext(ASK, page)
  for (const c of CASES) {
    let got
    try { got = ask(page.V, JSON.stringify(c)) } catch (e) { got = e.message }
    assert.strictEqual(got, here(Node, JSON.stringify(c)), `${name}: ${JSON.stringify(c[0]).slice(0, 90)} ${JSON.stringify(c[2] || '')}`)
  }
}
console.log(`ok: ${CASES.length} schemas answered as in Node, nothing registered: ${Object.keys(TARGETS).join(', ')}`)

// Both forms and ata-validator/v2 in one bundle hold one Validator.
const one = run(bundle("import { Validator } from 'ata-validator'\nimport { Validator as W } from 'ata-validator/v2'\nglobalThis.one = Validator === W && Validator === require('ata-validator').Validator"))
assert.strictEqual(one.one, true, 'one Validator however it is reached')

assert.throws(() => new (run(TARGETS.browser).V)({}, { patternFallback: 'reject' }), /ata2: option patternFallback/)

// The engine alone: refuses by name, and holds no piece.
const alone = bundle("import { Validator } from 'ata-validator/v2'\nglobalThis.V = Validator")
assert.throws(() => new (run(alone).V)({ format: 'email' }).validate('x'), /ata2: format email needs 'ata-validator\/features\/formats'/)
// Budgets are the sizes measured when they were set.
const gz = (b) => gzipSync(b, { level: 9 }).length
const sizes = { whole: gz(bundle(PAGE, { format: 'esm', target: 'esnext' })), alone: gz(bundle("import { Validator } from 'ata-validator/v2'\nglobalThis.V = Validator", { format: 'esm', target: 'esnext' })) }
assert.ok(!/keyLength|schemaSource/.test(Buffer.from(bundle(PAGE)).toString()), "the root entry carries source frame code")
// 43447 (43383 before): the pattern engine's bounds, see
// tests/test_pattern_engine_bounds.js.
// 43853 and 6147 (43447 and 6002 before): the object walk's shortcuts
// (tests/test_table_walk_shortcuts.mjs), and in the root the uniqueItems
// verdict that stops at the first duplicate and the paths `verbose` walks once
// for a schema.
// 43919 and 6159: one reading of a `$ref` fragment (tests/test_ref_fragment.js),
// the closure tree that asks whether it comes back to a node on the same value
// (tests/test_same_value_cycle.js), and the typo hint that reads the object its
// error is about (tests/test_suggestion_own_object.js).
assert.ok(sizes.whole <= 43919, `the root import is ${sizes.whole} bytes gzipped, over 43919`)
assert.ok(sizes.alone <= 6159, `ata-validator/v2 is ${sizes.alone} bytes gzipped, over 6159`)
console.log('ok: bytes gzipped:', sizes)

// lib/branch-collapse.js is the Node Validators' code. The table core builds
// that error itself (pieces/branches.mjs), so the root registers the piece by
// name and holds none of it. A page that takes `all` or the piece keeps it.
{
  const text = 'const __ataCollapse='
  const has = (code) => Buffer.from(bundle(code)).includes(text)
  assert.ok(has("import { branchCollapse } from 'ata-validator/features/branchCollapse'\nglobalThis.f = branchCollapse"), 'the piece carries lib/branch-collapse.js')
  assert.ok(!has(PAGE), 'the root import does not carry lib/branch-collapse.js')
  // One list of verdict pieces: what `all` names is what the root registers.
  const { all } = await import('../lib/core/table/pieces/groups.mjs')
  const { registered } = await import('../lib/core/table/entry.mjs')
  await import('../lib/core/table/whole.mjs')
  for (const f of all) assert.ok(registered[f.name], `the root import registers ${f.name}`)
  console.log(`ok: the root import registers all ${all.length} verdict pieces, branchCollapse by name`)
}

// Rspack's minifier puts the table's own literal in place of a spread of it,
// and `{ __proto__: null, ...K }` became a literal with two `__proto__`, which
// does not parse: no page built with it ran. The build itself is in the
// plugin's tests, which have the bundler.
const dirs = ['lib/core', 'lib/core/table', 'lib/core/table/pieces', 'lib/core/table/helpers', 'lib/kernels', 'lib/twins']
for (const d of dirs) for (const f of fs.readdirSync(resolveDir + d)) if (/\.m?js$/.test(f)) assert.doesNotMatch(fs.readFileSync(`${resolveDir}${d}/${f}`, 'utf8').replace(/^\s*\/\/.*$/gm, ''), /__proto__: null, \.\.\./, `${d}/${f}`)

// An engine reads the sets of a literal's `\p{...}` when it parses the file:
// 2 ms of a page's load for checks most pages never make.
{
  const code = fs.readFileSync(new URL('../lib/idna-impl.js', import.meta.url), 'utf8').split('\n').filter((l) => !/^\s*\/\//.test(l))
  assert.deepStrictEqual(code.filter((l) => /\\p\{/.test(l) && !/= RegExp\('/.test(l)), [], 'no literal of lib/idna-impl.js holds a \\p{...}')
  console.log('ok: the IDNA2008 checks compile their \\p{...} expressions when they are first asked')
}
