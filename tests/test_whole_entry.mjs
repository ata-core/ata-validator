// The root import of a browser or worker bundle registers what most pages
// need (lib/core/table/whole.mjs). Left out, each refused by name until the
// page registers it: metaschemas, IDNA2008, coerceTypes, removeAdditional,
// verbose, errorMessages, richErrors, and the formats outside the thirteen the
// root has a piece for (the `formats` and `uri` groups: json-pointer,
// relative-json-pointer, uri-template, iri, iri-reference, and the two idn
// formats, which need IDNA2008 as well). Held here:
//   - with those imported from their public entries and registered, the
//     root answers every schema and takes the options (all but
//     patternFallback, refused by name) with the errors the Node entry gives;
//   - alone, it refuses by name what needs one of them and never answers in
//     its place, and answers the rest with Node's verdict, Node's document and
//     Node's errors in Node's order, each with keyword, instancePath,
//     schemaPath, params, message and code and no other field.
// ata-validator/v2 is the engine alone, and importing it, or defineSchema by
// itself, brings none of the rest.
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
// The left-out pieces, as a page takes them. `formats` and `uri` are the
// groups that hold the formats outside the root's thirteen.
const PIECES = ['richErrors', 'coerceTypes', 'removeAdditional', 'verbose', 'errorMessages', 'metaschemas', 'formats', 'uri']
const TAKE = PIECES.map((n) => `import { ${n} } from 'ata-validator/features/${n}'\n`).join('') + "import 'ata-validator/idna'\n"
const FULL = TAKE + `import { Validator } from 'ata-validator'\nglobalThis.V = Validator.use(${PIECES})`
// A file that reaches the Validator by require() and the pieces by import.
const FULL_REQUIRE = TAKE + `globalThis.V = require('ata-validator').Validator.use(${PIECES})`
// A page written with require() alone. Where the root resolves to this
// Validator by require (browser and edge-light bundlers that read the
// `module` condition, as esbuild and webpack do, and workerd), a left-out
// feature resolves to the piece it takes (package.json "exports").
const REQUIRE_ONLY = PIECES.map((n) => `const { ${n} } = require('ata-validator/features/${n}')\n`).join('') + `require('ata-validator/idna')\nglobalThis.V = require('ata-validator').Validator.use(${PIECES})`
const CJS = { stdin: { contents: REQUIRE_ONLY, resolveDir, sourcefile: 'page.cjs' } }
const WORKERD = { conditions: ['workerd', 'worker'], platform: 'neutral' }, EDGE = { conditions: ['edge-light'], platform: 'neutral' }
const EDGE_MODULE = { conditions: ['edge-light', 'module'], platform: 'neutral' }
const TARGETS = { browser: bundle(FULL), workerd: bundle(FULL, WORKERD), 'edge-light': bundle(FULL, EDGE), require: bundle(FULL_REQUIRE), 'require alone, browser': bundle('', CJS), 'require alone, workerd': bundle('', { ...WORKERD, ...CJS }), 'require alone, edge-light with module': bundle('', { ...EDGE_MODULE, ...CJS }) }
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
console.log(`ok: ${CASES.length} schemas answered as in Node with the left-out pieces registered: ${Object.keys(TARGETS).join(', ')}`)

// The root alone. What each case that needs a left-out piece is refused with,
// by its place in CASES; a case not named here is answered.
const REFUSED = new Map([
  [1, "ata2: format idn-hostname needs 'ata-validator/features/formats'"],
  [6, "ata2: $ref https://json-schema.org/draft/2020-12/schema needs 'ata-validator/features/metaschemas'"],
  [10, "ata2: errorMessage needs 'ata-validator/features/errorMessages'"],
  [14, "ata2: option coerceTypes needs 'ata-validator/features/coerceTypes'"],
  [15, "ata2: option removeAdditional needs 'ata-validator/features/removeAdditional'"],
  [17, "ata2: option verbose needs 'ata-validator/features/verbose'"],
])
const FIELDS = ['keyword', 'instancePath', 'schemaPath', 'params', 'message', 'code']
// A field the root gives is Node's, whatever else Node's error holds. A
// branch error also has `path` and the closest branch's errors, held the same way.
const ALLOWED = new Set([...FIELDS, 'path', 'branchErrors'])
const same = (e, n, what) => {
  for (const k of Object.keys(e)) {
    assert.ok(ALLOWED.has(k), `${what}: field ${k}`)
    if (k !== 'branchErrors') { assert.deepStrictEqual(e[k], n[k], `${what}: ${k}`); continue }
    assert.strictEqual(e[k].length, n[k].length, `${what}: branchErrors`)
    e[k].forEach((b, i) => same(b, n[k][i], `${what}: branch error ${i}`))
  }
}
const BARE = { browser: bundle(PAGE), workerd: bundle(PAGE, WORKERD), 'edge-light': bundle(PAGE, EDGE), require: bundle("globalThis.V = require('ata-validator').Validator") }
let answered = 0
for (const [name, bytes] of Object.entries(BARE)) {
  const page = run(bytes)
  const ask = vm.runInContext(ASK, page)
  CASES.forEach((c, i) => {
    const what = `${name}, alone: ${JSON.stringify(c[0]).slice(0, 90)} ${JSON.stringify(c[2] || '')}`
    let got
    try { got = ask(page.V, JSON.stringify(c)) } catch (e) { got = e.message }
    if (REFUSED.has(i)) return assert.strictEqual(got, REFUSED.get(i), what)
    assert.ok(got[0] === '[', `${what}: ${got}`)
    const rows = JSON.parse(got), node = JSON.parse(here(Node, JSON.stringify(c)))
    // richErrors: false gives the same list in Node and here, field for field.
    const off = c[2] && c[2].richErrors === false
    rows.forEach(([valid, errors, doc], j) => {
      assert.strictEqual(valid, node[j][0], `${what}: verdict of document ${j}`)
      assert.deepStrictEqual(doc, node[j][2], `${what}: document ${j} afterwards`)
      if (off) return void (assert.deepStrictEqual(errors, node[j][1], `${what}: errors of document ${j}`), answered++)
      assert.strictEqual(errors.length, node[j][1].length, `${what}: number of errors of document ${j}`)
      errors.forEach((e, k) => { for (const f of FIELDS) assert.ok(f in e, `${what}: an error without ${f}`); same(e, node[j][1][k], `${what}: error ${k} of document ${j}`) })
      answered++
    })
  })
  // The option that asks for the rich fields is refused too, and no error has them unasked.
  assert.throws(() => new page.V({ type: 'string' }, { richErrors: true }).validate(1), (e) => e.message === "ata2: option richErrors needs 'ata-validator/features/richErrors'", `${name}, alone: richErrors: true`)
}
console.log(`ok: alone, ${REFUSED.size} of ${CASES.length} schemas refused by name and ${answered / 4} documents answered with Node's verdict, order and code: ${Object.keys(BARE).join(', ')}`)

// In such a bundle require() and import of a left-out feature give one object,
// so a page that mixes the forms registers each piece once.
const forms = run(bundle(PIECES.map((n) => `import { ${n} as i_${n} } from 'ata-validator/features/${n}'\n`).join('') + `globalThis.same = [${PIECES.map((n) => `i_${n} === require('ata-validator/features/${n}').${n}`)}]`))
assert.deepStrictEqual([...forms.same], PIECES.map(() => true), 'require() and import of a piece give the same object')
// ata-validator/v2 by require() takes them the same way.
const OTHER = ['errorCode', 'draft7', 'defaults', 'uniqueItems', 'patterns', 'branchCollapse', 'formatsOff', 'pattern']
const small = run(bundle(`const { Validator } = require('ata-validator/v2')\nValidator.use(${[...PIECES, ...OTHER].map((n) => `require('ata-validator/features/${n}').${n}`)})\nglobalThis.r = [new Validator({ type: 'string' }).validate(1).errors[0].docUrl, new Validator({ uniqueItems: true, pattern: '(a+)+b' }).validate([1, 1]).valid, new Validator({ $schema: 'http://json-schema.org/draft-07/schema#', items: [{ type: 'string' }] }).validate([1]).valid, new Validator({ properties: { a: { default: 1 } } }, { useDefaults: true }).validate({}).valid, new Validator({ format: 'email' }, { assertFormat: false }).validate('x').valid]`))
assert.ok(/ATA1001$/.test(small.r[0]), 'ata-validator/v2 by require() with the richErrors piece: ' + small.r[0])
assert.deepStrictEqual([...small.r].slice(1), [false, false, true, true], 'ata-validator/v2 by require() with every piece that has a require() form')
// Without the `module` condition a require() of the root in a browser or
// edge-light bundle is the 1.x entry (index.js, index.edge.js), which carries
// everything, and a feature resolves to the Node form as before.

// Both forms and ata-validator/v2 in one bundle hold one Validator.
const one = run(bundle("import { Validator } from 'ata-validator'\nimport { Validator as W } from 'ata-validator/v2'\nglobalThis.one = Validator === W && Validator === require('ata-validator').Validator"))
assert.strictEqual(one.one, true, 'one Validator however it is reached')

for (const b of [TARGETS.browser, BARE.browser]) assert.throws(() => new (run(b).V)({}, { patternFallback: 'reject' }), /ata2: option patternFallback/)

// The engine alone: refuses by name, and holds no piece.
const alone = bundle("import { Validator } from 'ata-validator/v2'\nglobalThis.V = Validator")
assert.throws(() => new (run(alone).V)({ format: 'email' }).validate('x'), /ata2: format email needs 'ata-validator\/features\/formats'/)
// Budgets are the sizes measured when they were set.
// 28012 and 45520 (27947 and 45441 before): the pattern engine's bounds, see
// tests/test_pattern_engine_bounds.js.
// 43853 and 6147 (43447 and 6002 before): the object walk's shortcuts
// (tests/test_table_walk_shortcuts.mjs), and in the root the uniqueItems
// verdict that stops at the first duplicate and the paths `verbose` walks once
// for a schema.
// 43911 and 6159: one reading of a `$ref` fragment (tests/test_ref_fragment.js),
// the closure tree that asks whether it comes back to a node on the same value
// (tests/test_same_value_cycle.js), and the typo hint that reads the object its
// error is about (tests/test_suggestion_own_object.js).
// 28467 and 46031: the two with the changes listed above.
const ROOT_MAX = 28467, FULL_MAX = 46031
const gz = (b) => gzipSync(b, { level: 9 }).length
const sizes = { root: gz(bundle(PAGE, { format: 'esm', target: 'esnext' })), full: gz(bundle(FULL, { format: 'esm', target: 'esnext' })), alone: gz(bundle("import { Validator } from 'ata-validator/v2'\nglobalThis.V = Validator", { format: 'esm', target: 'esnext' })) }
assert.ok(!/keyLength|schemaSource/.test(Buffer.from(bundle(PAGE)).toString()), "the root entry carries source frame code")
assert.ok(sizes.root <= ROOT_MAX, `the root import is ${sizes.root} bytes gzipped, over ${ROOT_MAX}`)
assert.ok(sizes.full <= FULL_MAX, `the root import with the left-out pieces is ${sizes.full} bytes gzipped, over ${FULL_MAX}`)
assert.ok(sizes.alone <= 6170, `ata-validator/v2 is ${sizes.alone} bytes gzipped, over 6170`)
console.log('ok: bytes gzipped:', sizes)

// lib/branch-collapse.js is the Node Validators' code. The table core builds
// that error itself (pieces/branches.mjs), so the root registers the piece by
// name and holds none of it. A page that takes `all` or the piece keeps it.
{
  const text = 'const __ataCollapse='
  const has = (code) => Buffer.from(bundle(code)).includes(text)
  assert.ok(has("import { branchCollapse } from 'ata-validator/features/branchCollapse'\nglobalThis.f = branchCollapse"), 'the piece carries lib/branch-collapse.js')
  assert.ok(!has(PAGE), 'the root import does not carry lib/branch-collapse.js')
  // What the root registers, and what it leaves to the page, by name.
  const { all } = await import('../lib/core/table/pieces/groups.mjs')
  const { registered } = await import('../lib/core/table/entry.mjs')
  await import('../lib/core/table/whole.mjs')
  const OUT = ['metaschemas', 'coerceTypes', 'removeAdditional', 'verbose', 'errorMessage', 'richErrors']
  for (const f of all) assert.strictEqual(!!registered[f.name], f.name !== 'metaschemas', `the root import and ${f.name}`)
  for (const n of ['errorCode', 'formatsOff', 'abortEarly', 'order', 'branches', 'lax']) assert.ok(registered[n], `the root import registers ${n}`)
  for (const n of OUT) assert.ok(!registered[n], `the root import leaves ${n} to the page`)
  console.log(`ok: the root import registers ${all.length - 1} of the ${all.length} verdict pieces (not metaschemas), branchCollapse by name, and none of ${OUT.join(', ')}`)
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
