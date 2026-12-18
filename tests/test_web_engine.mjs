// The web run-time engine (lib/core/web.mjs) against the 2.0 browser entry's
// class (lib/validator-full.js, plain errors, no default filling), which it
// promises to answer as:
//
// - the official suite, six dialects, every case the gate reads and those
//   with external documents: the same verdict from isValid and validate, the
//   same errors in every field and in the same order, and the same schemas
//   refused;
// - documents JSON cannot hold, hostile schemas and documents, names from
//   Object.prototype: the same answer or the same kind of throw, never an
//   acceptance where the entry rejects;
// - a piece the schema needs and the caller did not hand over is refused
//   ("ata2: ..."), never skipped;
// - the engine alone, minified and gzipped, stays within its 8,114 B budget.
//
// scripts/gate.js runs the same comparison on SchemaStore (`web engine`).
import assert from 'node:assert'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import { compile } from '../lib/core/web.mjs'
import { compile as compileTable } from '../lib/core/table/engine.mjs'
import { ALL, registry, named } from './_table_pieces.mjs'
const require = createRequire(import.meta.url)
const suite = require('./suite-loader.js')
// IDNA2008 registered, as scripts/gate.js does for the files it loads by path:
// without it the entry refuses idn-hostname and idn-email
// (tests/test_v2_idna_refusal.js), and the checks handed to the engine here
// would be the stand-in's.
require('../idna.js')
const { Validator } = require('../index.v2.full.js')
const { metaschemas } = require('../lib/features/metaschemas.js')
Validator.use(metaschemas)
const meta = new Map(); metaschemas.add(meta)
const checks = { ...require('../lib/features/formats.js').formats.checks, ...require('../lib/features/uri.js').uri.checks }
const PIECES = { meta, checks, safe: require('../lib/safe-regex.js').compileSafe, dup: require('../lib/unique-dup.js').duplicatePair }

const refusal = (e) => (e && /^ata2:/.test(String(e.message)) ? String(e.message) : null)
const entry = (schema, schemas) => { const v = new Validator(schema, { schemas, richErrors: false, useDefaults: false }); v.isValidObject(null); return { validate: (d) => v.validate(d), isValid: (d) => v.isValidObject(d) } }
const engine = (schema, schemas, pieces = PIECES) => { const e = compile(schema, { ...pieces, schemas }); e.isValid(null); return e }
// The keyword-table core (lib/core/table), every piece registered, held to the named cases below too. Its own run of the
// suite is tests/test_table_core.mjs.
const table = (schema, schemas, pieces) => { const e = compileTable(schema, { ...registry(ALL), ...pieces, schemas }); e.isValid(null); return e }
const ENGINES = [['web', engine], ['table', table]]
const attempt = (f) => { try { return { v: f() } } catch (e) { return { e } } }
const show = (d) => { try { return String(JSON.stringify(d)).slice(0, 80) } catch { return String(typeof d) } }
const clone = (d) => { try { return structuredClone(d) } catch { return d } }
const answer = (v, d) => { try { const r = v.validate(clone(d)); return JSON.stringify([r.valid, r.valid ? [] : r.errors, v.isValid(clone(d))]) } catch (e) { return 'threw ' + e.constructor.name } }
function extraDocs (schema) {
  const out = [[], [{}], [[1], { x: 1 }], {}, null, 0, 'x', true, NaN, Infinity, undefined]
  if (schema && typeof schema === 'object' && schema.properties && typeof schema.properties === 'object') {
    const ks = Object.keys(schema.properties)
    if (ks.length) out.push(Object.create({ [ks[0]]: 1 }), { [ks[0]]: undefined }, Object.defineProperty({}, ks[0], { value: [], enumerable: false }), Object.assign([1], { [ks[0]]: {} }))
  }
  return out
}

// ---- the official suite
if (suite.HAVE_SUITE) {
  const st = { schemas: 0, refused: 0, docs: 0, rejected: 0 }
  for (const dialect of Object.keys(suite.DIALECTS)) {
    for (const sel of [{ which: 'all' }, { dir: 'optional', which: 'assertion' }, { dir: 'optional', only: (f) => f === 'non-bmp-regex.json' }]) {
      for (const g of suite.cases(dialect, sel)) {
        const label = `${dialect}/${g.file}: ${g.description}`
        const reg = g.externalSchemas ? suite.registry(g) : undefined
        const a = attempt(() => entry(g.schema, reg)); const b = attempt(() => engine(g.schema, reg))
        st.schemas++
        if (a.e || b.e) {
          assert.ok(a.e && b.e && refusal(a.e) && refusal(b.e), `${label}: entry ${a.e ? a.e.message : 'built'}, engine ${b.e ? b.e.message : 'built'}`)
          st.refused++
          continue
        }
        for (const d of g.tests.map((t) => t.data).concat(extraDocs(g.schema))) {
          const x = answer(a.v, d); const y = answer(b.v, d)
          assert.strictEqual(y, x, `${label} on ${show(d)}`)
          st.docs++; if (x.startsWith('[false')) st.rejected++
        }
      }
    }
  }
  // Floors under what the run reaches, so that nothing passes by being left out.
  assert.ok(st.schemas > 2000 && st.refused < 10 && st.rejected > 10000, JSON.stringify(st))
  console.log(`ok: official suite, ${st.schemas} schemas (${st.refused} refused by both), ${st.docs} documents, ${st.rejected} rejections identical in every field and in order`)
} else console.log('skip: tests/suite is not checked out')

// ---- named cases: the same answer as the entry
const same = (label, schema, docs, schemas) => {
  const a = attempt(() => entry(schema, schemas))
  for (const [which, make] of ENGINES) {
  const b = attempt(() => make(schema, schemas))
  if (a.e || b.e) { assert.ok(a.e && b.e && a.e.constructor === b.e.constructor && refusal(a.e) === null === (refusal(b.e) === null), `${label}, ${which}: entry ${a.e ? a.e.message : 'built'}, engine ${b.e ? b.e.message : 'built'}`); continue }
  for (const d of docs) assert.strictEqual(answer(b.v, d), answer(a.v, d), `${label}, ${which}, on ${show(d)}`)
  }
}
const deep = (n, leaf = 1) => { let d = leaf; for (let i = 0; i < n; i++) d = [d]; return d }
const cyc = { name: 'x', subs: [] }; cyc.subs.push(cyc)
const P = JSON.parse('{"__proto__": {"x": 1}, "constructor": 1, "toString": "s"}')
const ODD = [NaN, Infinity, undefined, () => 1, Symbol('x'), 10n, new Date(0), new Map([[1, 2]]), new String('x'), [1, , 1], { get a () { return 2 } }, 'abc', [1, 1], { a: 1, b: 'x' }, 3, null, P, {}]
same('a document that holds itself', { type: 'object', required: ['name'], properties: { name: { type: 'string' }, subs: { type: 'array', items: { $ref: '#' } } } }, [cyc])
same('a reference to its own node', { $ref: '#' }, [1, {}])
same('two references in a circle', { $defs: { a: { $ref: '#/$defs/b' }, b: { $ref: '#/$defs/a' } }, $ref: '#/$defs/a' }, [1])
same('a very deep document', { type: ['array', 'integer'], items: { $ref: '#' } }, [deep(50), deep(200000), deep(200000, 'x')])
same('a very deep constant', { const: deep(50) }, [deep(50), deep(100000)])
same('names of Object.prototype in the document', { type: 'object', properties: { __proto__: { type: 'string' }, constructor: { type: 'string' } }, required: ['__proto__', 'hasOwnProperty'], additionalProperties: false }, [P, {}, Object.assign(Object.create(null), { a: 1 })])
same('names of Object.prototype as anchors and definitions', JSON.parse('{"$defs": {"__proto__": {"$anchor": "__proto__", "type": "string"}, "constructor": {"$dynamicAnchor": "constructor", "type": "number"}}, "properties": {"a": {"$ref": "#__proto__"}, "b": {"$ref": "#/$defs/__proto__"}, "c": {"$dynamicRef": "#constructor"}, "d": {"$ref": "#/$defs/toString"}}}'), [{ a: 1, b: 2, c: 'x', d: 1 }])
same('names of Object.prototype as type and format', { type: 'toString', properties: { a: { format: 'constructor' }, b: { format: '__proto__' } } }, [1, NaN, undefined, { a: 'x', b: 'y' }])
same('names of Object.prototype as dependencies', JSON.parse('{"dependentRequired": {"__proto__": ["a"], "constructor": ["b"]}, "dependentSchemas": {"__proto__": false, "toString": false}, "patternProperties": {"^__proto__$": {"type": "number"}}}'), [P, {}])
same('the same under draft-07', JSON.parse('{"$schema": "http://json-schema.org/draft-07/schema#", "dependencies": {"__proto__": ["a"], "constructor": {"required": ["zz"]}}}'), [P, {}])
same('values JSON cannot hold', { type: ['object', 'number'], properties: { a: { enum: [1, null] } }, minimum: 1, uniqueItems: true, minLength: 1 }, ODD)
same('keywords with values of the wrong type', { type: 5, minLength: '3', maxLength: null, minItems: 'x', pattern: 5, properties: [], items: 5, required: null, enum: null, minimum: '1', multipleOf: 0, format: 7, uniqueItems: 1, contains: 3, minContains: 'q', additionalProperties: 0, not: 0, if: 1, then: 0, allOf: {}, anyOf: 'x', dependentRequired: [], dependentSchemas: [], $ref: 5, $dynamicRef: {}, unevaluatedItems: 0, propertyNames: 0, patternProperties: [] }, ODD)
for (const [k, v] of [['required', 'a'], ['enum', {}], ['type', []], ['type', [[]]], ['patternProperties', { '(': {} }], ['pattern', '('], ['maxContains', 'x'], ['minProperties', {}], ['propertyDependencies', { a: 5, b: { x: false } }], ['$ref', ''], ['$ref', '%'], ['$ref', '#/%'], ['$ref', 'http://[bad'], ['$id', 'http://[bad'], ['$id', 5], ['$anchor', 5], ['$schema', 5], ['items', [false]], ['prefixItems', {}], ['dependencies', 5], ['nullable', true], ['exclusiveMinimum', true]]) same(`{ ${k}: ${JSON.stringify(v)} }`, { [k]: v }, ODD)
let nest = { type: 'integer' }; for (let i = 0; i < 20000; i++) nest = { items: nest }
same('a very deep schema', nest, [[[1]], 1])
// The named cases of tests/test_no_throw_on_any_document.js.
for (const s of [{ unevaluatedItems: false, anyOf: [{ items: { type: 'string' } }, true] }, { unevaluatedItems: { type: 'boolean' }, anyOf: [{ items: { type: 'string' } }, true] }, { unevaluatedItems: false, oneOf: [{ items: { type: 'string' } }, { type: 'object' }] }, { properties: { foo: { type: 'string' } }, dependentSchemas: { foo: { properties: { bar: { const: 'bar' } }, required: ['bar'] } }, unevaluatedProperties: false }, { dependentSchemas: { toString: { properties: { a: true } } }, unevaluatedProperties: false }]) same('a schema that names no type', s, [null, 1, 'x', 'foo', {}, { length: 3 }, [], ['a', 'b'], [1], [true], { foo: 'a', bar: 'bar' }, { foo: 'a' }, { bar: 'bar' }, { a: 1 }, { toString: 1, a: 1 }])
// tests/test_v2_unresolved_ref.mjs and tests/test_dynamic_ref_unresolved.js: failing in place, or refused where that could accept.
for (const s of [{ $ref: 'missing.json' }, { properties: { a: { $ref: '#/nowhere' } } }, { not: { $ref: '#/nowhere' } }, { if: { $ref: 'x.json' }, then: false }, { oneOf: [{ $ref: 'x.json' }, { type: 'string' }] }, { contains: { $ref: 'x.json' }, maxContains: 1 }, { unevaluatedProperties: false, allOf: [{ $ref: 'x.json' }] }, { $dynamicRef: '#nowhere' }, { not: { $dynamicRef: '#nowhere' } }, { $schema: 'https://json-schema.org/v1', $dynamicRef: 'nowhere' }, { $schema: 'https://json-schema.org/v1', not: { $dynamicRef: 'nowhere' } }, { anyOf: [{ $ref: 'x.json' }, { type: 'string' }] }]) same('a reference that resolves to nothing: ' + JSON.stringify(s), s, [1, 'x', {}, { a: 1 }, [1]])
// The refusal walk below maps, lists and names that look like keywords: refused where the entry refuses, built where it builds.
for (const s of [{ not: { properties: { a: { $ref: 'x.json' } } } }, { not: { propertyDependencies: { k: { v: { $ref: 'x.json' } } } } }, { oneOf: [{ prefixItems: [{ $ref: 'x.json' }] }, true] }, { properties: { not: { $ref: 'x.json' } } }, { properties: { oneOf: { $ref: 'x.json' } } }, { patternProperties: { if: { $ref: 'x.json' } } }, { $defs: { a: true }, properties: { b: { $ref: '#/$defs/a' } }, oneOf: { $ref: 'x.json' } }, { $defs: { a: true }, properties: { b: { $ref: '#/$defs/a' } }, anyOf: { $ref: 'x.json' } }, { not: { dependentSchemas: { a: { properties: { b: { $ref: 'x.json' } } } } } }, { contains: { allOf: [{ $ref: 'x.json' }] } }]) same('a reference that resolves to nothing, below a map or a list: ' + JSON.stringify(s), s, [1, {}, { a: 1, b: 2, k: 'v' }, [1]])
// Lone surrogates in names and lengths (tests/test_lone_surrogate_pointer.mjs, tests/test_code_point_pairs_v2.js).
same('lone surrogates', { properties: { '\ud83d': { type: 'string', minLength: 2, maxLength: 3 } }, additionalProperties: { maxLength: 1 }, propertyNames: { maxLength: 2 } }, [{ '\ud83d': '\ud83d' }, { '\ud83d': '\ud83d\ude00\ud83d\ude00' }, { '\ud83d': 'a\ud83d\ude00b\udc00' }, { '\ude00/~': '\ud83d\ude00\ud83d' }, { abc: '\ud83d\ude00' }])
same('patterns that backtrack on the platform RegExp', { pattern: '^(a+)+$', patternProperties: { '^(b|bb)+$': false } }, ['a'.repeat(40) + '!', { ['b'.repeat(40) + '!']: 1 }])
same('duplicates among many items', { uniqueItems: true }, [Array.from({ length: 50000 }, (_, i) => ({ i })), [{ a: 1 }, 2, { a: 1 }]])
same('nullable, boolean bounds and a fragment-only $id', { $id: '#top', type: 'integer', nullable: true, minimum: 3, exclusiveMinimum: true, properties: { a: { $ref: '#top' } } }, [null, 3, 4, 'x', { a: 3 }])
same('a registered document under two names', { $ref: 'https://x.test/a.json#/$defs/n' }, [1, 'x'], { 'other-name': { $id: 'https://x.test/a.json', $defs: { n: { type: 'string', minLength: 2 } } } })
// One node reached by several schema paths, in turn and by recursion: the errors' paths and order are those of the path walked each time.
const SHARED = { $defs: { n: { type: 'object', properties: { v: { type: 'integer', maximum: 3 }, kids: { type: 'array', items: { $ref: '#/$defs/n' } } }, required: ['v'] } }, type: 'object', properties: { a: { $ref: '#/$defs/n' }, b: { $ref: '#/$defs/n' }, c: { allOf: [{ $ref: '#/$defs/n' }, { $ref: '#/$defs/n' }] } } }
same('one definition under several paths', SHARED, [{ a: { v: 9 }, b: { v: 9 }, c: { v: 9 } }, { b: {}, a: { v: 'x', kids: [{ v: 9 }, {}, { v: 1, kids: [{ v: 7 }] }] }, c: { kids: [1] } }, { c: { v: 4 }, a: { v: 4 } }])
// Code points against a bound around the length and twice it.
same('lengths near their bounds', { properties: { a: { minLength: 2, maxLength: 2 }, b: { minLength: 3 }, c: { maxLength: 1 } } }, ['\ud83d\ude00', 'a\ud83d\ude00', '\ud83d\ude00\ud83d\ude00', 'ab', 'abcde', '\ud83d\ude00\ud83d\ude00\ud83d\ude00'].flatMap((x) => [{ a: x }, { b: x }, { c: x }]))
// Errors that come out against schema order, in lists from 2 to 14 long: a short list is sorted in place, a long one
// by its places looked up once. Ties keep the order the walk found them in.
const twice = (n) => Array.from({ length: n }, (_, i) => (i % 3 ? 'b' : 'bb'))
same('errors out of schema order, short and long lists', { type: 'array', items: { pattern: '^a', minLength: 3 } }, [1, 2, 3, 4, 5, 6, 7].map(twice))
same('a draft-07 tuple with additionalItems', { $schema: 'http://json-schema.org/draft-07/schema#', items: [{ type: 'string' }, { type: 'integer' }], additionalItems: false }, [['a', 1], ['a', 'b', 3], [1, 'x', 2, 3], ['a', 'b', 3, 4, 5, 6, 7, 8, 9, 10]])
same('properties before required, and the reverse', { properties: { a: { type: 'string' }, b: { anyOf: [{ type: 'integer', minimum: 3 }, { type: 'string', pattern: '^x', minLength: 4 }] } }, required: ['c', 'd'], multipleOf: 2, minimum: 10 }, [{ a: 1, b: 'y' }, { b: 1 }, {}, 3])
// A long enum is looked up in a Set; a value that is an object is still compared by its contents.
same('enum of mixed values', { enum: [1, 'a', null, 0, { a: [1] }, [1, { b: 2 }], ...Array.from({ length: 40 }, (_, i) => 'v' + i)] }, [-0, 0, NaN, 1, '1', 'a', 'v39', 'v40', null, undefined, { a: [1] }, { a: [2] }, [1, { b: 2 }], [1], {}, []])
// An enum that holds NaN does not take NaN, short or long: the entry leaves it out of what it looks up.
same('NaN in an enum', { enum: [NaN, 1] }, [NaN, 1, 0, null, undefined])
// A const or enum value that is an object or an array is compared member by member, whatever the order of the names:
// one name more, one fewer, a name that is not enumerable or not its own, a hole, a member of another type.
const WHOLE = { a: [1, { b: null, c: 'x' }], d: false, e: {} }
const hidden = (o, k, v) => Object.defineProperty({ ...o }, k, { value: v, enumerable: false })
same('const and enum values by their members', { properties: { c: { const: WHOLE }, e: { enum: [[], { a: undefined }, [[]], [1, , 3], { length: 0 }, [WHOLE, 2]] } } },
  [WHOLE, { e: {}, d: false, a: [1, { c: 'x', b: null }] }, { ...WHOLE, d: 0 }, { ...WHOLE, e: [] }, { ...WHOLE, a: [1, { b: null }] }, { ...WHOLE, a: [1, { b: null, c: 'x', z: 1 }] }, { ...WHOLE, a: [{ b: null, c: 'x' }, 1] }, { a: WHOLE.a, d: false }, { ...WHOLE, f: 1 }, hidden({ a: WHOLE.a, e: {} }, 'd', false), hidden(WHOLE, 'f', 1), Object.assign(Object.create({ d: false }), { a: WHOLE.a, e: {} }), [WHOLE], null, 'x']
    .flatMap((x) => [{ c: x }, { e: [x, 2] }]).concat([[], {}, [[]], [{}], { a: undefined }, { a: 1 }, { b: undefined }, [1, undefined, 3], [1, , 3], [1, 2, 3], { length: 0 }, [0], Object.assign([], { a: undefined }), 'x', null].map((x) => ({ e: x }))))
// One definition reached by many schema paths: by recursion (a list 40 deep, an error at every level) and side by
// side (70 names under 70 names, more paths than the engine keeps strings for at once). Each error has the path it
// was reached by, in the entry's order.
same('one definition under a path for every level', { $defs: { n: { type: 'array', maxItems: 0, items: { $ref: '#/$defs/n' } } }, $ref: '#/$defs/n' }, [deep(40, []), deep(40, 'x'), deep(3, [])])
const WIDE = Object.fromEntries(Array.from({ length: 70 }, (_, i) => ['p' + i, { $ref: '#/$defs/n' }]))
const wide = (leaf) => Object.fromEntries(Object.keys(WIDE).map((k) => [k, Object.fromEntries(Object.keys(WIDE).map((q) => [q, leaf]))]))
same('one definition under more paths than are kept', { $defs: { n: { type: 'object', properties: WIDE } }, $ref: '#/$defs/n' }, [wide(1), wide({}), wide(1), { p3: { p5: 1 }, p1: 2 }])
same('NaN in a long enum', { enum: [1, 2, 3, 4, 5, 6, 7, 8, NaN, 10, { a: NaN }] }, [NaN, 10, 11, { a: NaN }, { a: 1 }])
// Equality by contents: key order, a name that is not enumerable or not the document's own, holes, lengths, nesting.
const HID = Object.defineProperty({ a: 1 }, 'b', { value: 2, enumerable: false })
const EQ_DOCS = [{ a: 1, b: 2 }, { b: 2, a: 1 }, { a: 1 }, { a: 1, b: 2, c: 3 }, { a: 1, c: 2 }, HID, Object.defineProperty({ a: 1, c: 2 }, 'b', { value: 2, enumerable: false }), Object.defineProperty({ c: 2, a: 1 }, 'b', { value: 2, enumerable: false }), Object.defineProperty({ b: 2 }, 'a', { value: 1, enumerable: false }), Object.assign(Object.create({ b: 2 }), { a: 1, c: 2 }), Object.assign(Object.create({ b: 2 }), { a: 1 }), { a: 1, b: undefined }, [1, 2], [1, , 2], [1, undefined, 2], [undefined, 1], [, 1], [[1], { b: [2, { c: null }] }], [[1], { b: [2, { c: 0 }] }], [[1], { b: [2, {}] }], [], {}, null, 0, false, '']
same('const and enum by contents', { properties: { a: { const: { a: 1, b: 2 } }, b: { enum: [[1, undefined, 2], { a: 1, b: 2 }, [[1], { b: [2, { c: null }] }], [], {}, null] }, c: { const: [1, , 2] }, d: { const: [undefined, 1] }, e: { enum: [{ a: 1, c: 2 }, 0, false] } } }, EQ_DOCS.flatMap((d) => [{ a: d }, { b: d }, { c: d }, { d }, { e: d }]))
// The same on the documents as they are handed over: `same` answers on a structured clone, which drops a name that
// is not enumerable and what a prototype holds.
{
  const S = { properties: { a: { const: { a: 1, b: 2 } }, e: { enum: [{ a: 1, c: 2 }, { a: 1, b: 2 }] } } }
  for (const [, make] of ENGINES) {
  const a = entry(S); const b = make(S)
  for (const d of EQ_DOCS) for (const k of ['a', 'e']) { const doc = { [k]: d }; const raw = (v) => { const r = v.validate(doc); return JSON.stringify([r.valid, r.valid ? [] : r.errors, v.isValid(doc)]) }; assert.strictEqual(raw(b), raw(a), 'equality by contents, as handed over, on ' + show(d)) }
  assert.strictEqual(b.isValid({ a: Object.defineProperty({ a: 1, c: 2 }, 'b', { value: 2, enumerable: false }) }), false)
  }
}
// The instance path is put together only for an error: names that need escaping, the empty name, names that look
// like indexes, under each keyword that walks the document's own names, and the steps that add nothing.
const NAMES_DOC = { '': 1, 'a/b~c': 1, '~': 1, '/': 1, '~1': 1, 0: 1, '01': 1, p: { '': 'x', 'q/r': ['x', { '~0': 1 }] } }
for (const kw of ['additionalProperties', 'unevaluatedProperties']) same('names in instance paths, ' + kw, { [kw]: { type: 'string', [kw]: { items: { type: 'integer', [kw]: false } } } }, [NAMES_DOC, { p: NAMES_DOC }])
same('names in instance paths, patternProperties', { patternProperties: { '': { type: 'string', patternProperties: { '/': { items: { type: 'integer', patternProperties: { '~': false } } } } }, '^$': { minimum: 2 } } }, [NAMES_DOC, { p: NAMES_DOC }])
same('names in instance paths, properties', { properties: { '': { type: 'string' }, 'a/b~c': false, '~1': { minimum: 2 }, 0: { type: 'null' }, p: { properties: { '': { maxLength: 0 }, 'q/r': { prefixItems: [{ const: 1 }], items: { required: ['z'], properties: { '~0': { type: 'string' } } } } } } }, propertyNames: { maxLength: 2 }, allOf: [{ dependentSchemas: { '': { required: ['x/y'], properties: { '~': false } } } }], if: { required: ['/'] }, then: { properties: { '/': { type: 'string' } } } }, [NAMES_DOC, { p: NAMES_DOC }])
// A failed anyOf or oneOf of many branches: the steps of the tenth and later, and the closest branch's errors.
const MANY = Array.from({ length: 12 }, (_, i) => ({ type: 'object', required: ['k' + i], properties: { v: { minimum: i } } }))
for (const kw of ['anyOf', 'oneOf']) same(kw + ' of twelve branches', { [kw]: MANY, properties: { n: { [kw]: [true, { type: 'string' }, false, true] } } }, [1, {}, { v: -1 }, { k11: 1, v: 3 }, { k0: 1, k1: 1 }, { k3: 1, n: 1 }, { k3: 1, n: 'x' }])
// Numbers at the ends: an integer too large to hold a fraction, a quotient that is not finite.
same('large and odd numbers', { properties: { a: { type: 'integer' }, b: { type: 'number' }, c: { multipleOf: 0.123456789 }, d: { type: 'integer', multipleOf: 1e-8 } } }, [1e308, -1e308, 2 ** 53, 2 ** 53 + 2, 1e21, 0.5, -0, 1.0000000001, 1e-7, Infinity, -Infinity, NaN, 12345678.9].flatMap((x) => [{ a: x }, { b: x }, { c: x }, { d: x }]))
// What a branch that failed evaluated is not counted: the names are still unevaluated above it.
same('a failed branch above unevaluatedProperties', { anyOf: [{ properties: { a: { type: 'string' }, b: { type: 'integer' } }, required: ['b'] }, { properties: { c: true } }], oneOf: [{ properties: { a: true }, minProperties: 3 }, { properties: { d: true } }], allOf: [{ if: { properties: { e: { const: 1 } }, required: ['e'] }, then: { properties: { f: true } } }], unevaluatedProperties: false }, [{ a: 'x' }, { a: 'x', b: 1 }, { a: 1, b: 1 }, { c: 1, a: 'x' }, { d: 1 }, { a: 1, x: 1, y: 2 }, { e: 1, f: 1 }, { e: 2, f: 1 }])
// Items that are only a type, inside oneOf and under unevaluatedItems, with holes and values JSON cannot hold.
const TYPED = [[1, 2], [1, 'x'], [], ['x', 'y'], [1, , 2], [1, undefined], [NaN], [1, [2]], [[1, 2], [3]], [[1, 'x']], [[1], [, 2]], 'x', { 0: 1 }]
same('typed items inside oneOf', { oneOf: [{ type: 'array', items: { type: 'number' } }, { type: 'array', items: { type: 'array', items: { type: 'number' } } }, { items: { type: ['string', 'null'] }, minItems: 1 }] }, TYPED)
same('typed items under unevaluatedItems', { anyOf: [{ prefixItems: [{ type: 'number' }] }, { items: { type: 'string' } }], oneOf: [{ items: { type: 'number' } }, { type: 'array', minItems: 3 }, { items: { type: 'string' } }], unevaluatedItems: false }, TYPED)
same('typed items by reference to themselves', { $defs: { n: { type: ['number', 'array'], items: { $ref: '#/$defs/n' } }, s: { type: 'string' } }, not: { items: { $ref: '#/$defs/s' }, minItems: 1 }, contains: { items: { type: 'integer' }, type: 'array' }, items: { $ref: '#/$defs/n' } }, TYPED)
// What unevaluated* reads: items kept as a count, items past it and names in a Set made on first need, an object whose
// names were all checked kept as that alone. Lists and objects with no member, every member checked, some, and none;
// through allOf, anyOf, oneOf, if, a reference and a nested unevaluated*.
{
  const LISTS = [[], [1], [1, 'a'], [1, 2], [1, 'a', 2, 'b'], [1, 2, 'a'], ['a', 'b', 'c'], [9], [1, 9, null], [null], [1, , 'a'], Object.assign([1], { a: 1 })]
  const hide = (o, k) => Object.defineProperty({ ...o }, k, { value: 1, enumerable: false })
  const OBJECTS = [{}, { a: 1 }, { a: 1, b1: 1 }, { a: 1, c: 1 }, { c: 1, a: 1 }, { b1: 1, b2: 1 }, { a: 'x', z: 2 }, { z: 'x' }, { k: 1, t: 1 }, { k: 1, e: 1 }, { k: 2, e: 1 }, { k: 2, t: 1 }, hide({ a: 1 }, 'c'), hide({ c: 1 }, 'a'), Object.assign(Object.create({ c: 1 }), { a: 1 })]
  for (const s of [
    { unevaluatedItems: false }, { prefixItems: [true], contains: { type: 'string' }, unevaluatedItems: false }, { contains: { const: 9 }, unevaluatedItems: { type: 'null' } },
    { oneOf: [{ prefixItems: [true, true] }, { items: { type: 'string' }, minItems: 3 }], anyOf: [{ prefixItems: [{ type: 'integer' }] }, { contains: { const: 9 } }], unevaluatedItems: { type: 'null' } },
    { allOf: [{ prefixItems: [true], unevaluatedItems: { type: 'string' } }], unevaluatedItems: false }, { $defs: { p: { prefixItems: [true, { type: 'integer' }] } }, $ref: '#/$defs/p', if: { contains: { type: 'string' } }, then: { items: true }, unevaluatedItems: false },
  ]) same('unevaluatedItems over what was evaluated', s, LISTS.concat(OBJECTS.slice(0, 3)))
  for (const s of [
    { unevaluatedProperties: false }, { allOf: [{ properties: { a: true } }, { patternProperties: { '^b': true } }], unevaluatedProperties: false },
    { allOf: [{ properties: { a: true }, unevaluatedProperties: { type: 'integer' } }], unevaluatedProperties: false }, { anyOf: [{ properties: { a: { type: 'string' } }, additionalProperties: { type: 'integer' } }, { required: ['c'] }], unevaluatedProperties: false },
    { oneOf: [{ properties: { a: { type: 'integer' } }, required: ['a'] }, { patternProperties: { '^[bc]': true }, minProperties: 2 }], unevaluatedProperties: { const: 2 } },
    { if: { properties: { k: { const: 1 } }, required: ['k'] }, then: { properties: { t: true } }, else: { properties: { e: true } }, unevaluatedProperties: false },
    { $defs: { p: { properties: { a: true }, additionalProperties: false } }, anyOf: [{ $ref: '#/$defs/p' }, { dependentSchemas: { z: { properties: { z: true, a: true } } } }], unevaluatedProperties: false },
  ]) same('unevaluatedProperties over what was evaluated', s, OBJECTS.concat(LISTS.slice(0, 3)))
}
console.log('ok: hostile schemas and documents answer as the entry does')

// ---- a walk that threw leaves nothing behind: the next document is answered
// as a new engine answers it.
for (const [which, make] of ENGINES) {
  let n = 0
  const S = { $defs: { t: { type: 'object', properties: { s: { format: 'flaky' }, t: { $ref: '#/$defs/t' } } } }, $ref: '#/$defs/t', $dynamicAnchor: 'x' }
  const pieces = { ...(which === 'web' && PIECES), formats: { flaky: (v) => { if (n++ == 0) throw new Error('flaky'); return v == 'ok' } } }
  const doc = { t: { t: { s: 'no' } } }
  const e = make(S, undefined, pieces)
  assert.throws(() => e.isValid(doc), /flaky/)
  const fresh = make(S, undefined, pieces)
  for (const d of [doc, { t: doc }, { s: 'ok', t: doc }]) {
    assert.strictEqual(e.isValid(d), fresh.isValid(d), 'isValid after a throw on ' + show(d))
    assert.deepStrictEqual(e.validate(d), fresh.validate(d), 'validate after a throw on ' + show(d))
  }
  assert.strictEqual(e.isValid(doc), false)
  n = 0
  assert.throws(() => e.validate(doc), /flaky/)
  assert.deepStrictEqual(e.validate(doc), fresh.validate(doc))
  console.log('ok: a walk that threw leaves nothing for the next document')
}

// ---- refusals
const refused = (label, schema, pieces, want, schemas) => assert.throws(() => engine(schema, schemas, { ...PIECES, ...pieces }), (e) => refusal(e) !== null && e.message.includes(want), label)
refused('a pattern the platform RegExp does not run in linear time, with no linear engine', { pattern: '^(a+)+$' }, { safe: undefined }, 'patterns')
refused('the same as a patternProperties name', { patternProperties: { '^(a|aa)+$': {} } }, { safe: undefined }, 'patterns')
refused('uniqueItems with no duplicate search', { uniqueItems: true }, { dup: undefined }, 'uniqueItems')
refused('a built-in format with no check', { properties: { a: { format: 'email' } } }, { checks: {} }, 'format email')
refused('idn-hostname where IDNA2008 is absent', { format: 'idn-hostname' }, { checks: {} }, 'format idn-hostname')
refused('idn-email in a place no reference reaches', { $defs: { unused: { format: 'idn-email' } } }, { checks: { ...checks, 'idn-email': undefined } }, 'format idn-email')
refused('a reference to a meta-schema with none handed over', { $ref: 'https://json-schema.org/draft/2020-12/schema' }, { meta: undefined }, 'metaschemas')
refused('a format with no check behind a reference, before any document', { properties: { a: { $ref: '#/$defs/e' } }, $defs: { e: { format: 'email' } } }, { checks: {} }, 'format email')
refused('a pattern with no linear engine behind two references', { items: { $ref: '#/$defs/a' }, $defs: { a: { anyOf: [{ $ref: '#/$defs/b' }] }, b: { pattern: '^(a+)+$' } } }, { safe: undefined }, 'patterns')
refused('uniqueItems with no duplicate search behind a $dynamicRef', { $dynamicRef: '#n', $defs: { x: { $dynamicAnchor: 'n', uniqueItems: true } } }, { dup: undefined }, 'uniqueItems')
refused('errorMessage', { type: 'string', errorMessage: 'no' }, {}, 'errorMessage')
refused('a registered meta-schema with $vocabulary', { $schema: 'https://x.test/meta' }, {}, 'vocabularies', { 'https://x.test/meta': { $vocabulary: {} } })
refused('an unresolved reference under not', { not: { $ref: 'missing.json' } }, {}, 'cannot resolve $ref missing.json')
// The table core, with every piece but the one withheld.
const without = (label, schema, piece, schemas) => assert.throws(() => compileTable(schema, { ...registry(ALL.filter((n) => n !== piece)), schemas }), (e) => named(e.message) === piece, label)
without('a pattern that backtracks behind two references', { items: { $ref: '#/$defs/a' }, $defs: { a: { anyOf: [{ $ref: '#/$defs/b' }] }, b: { pattern: '^(a+)+$' } } }, 'patterns')
without('a patternProperties name that backtracks', { patternProperties: { '^(a|aa)+$': {} } }, 'patterns')
without('uniqueItems behind a $dynamicRef', { $dynamicRef: '#n', $defs: { x: { $dynamicAnchor: 'n', uniqueItems: true } } }, 'uniqueItems')
without('a format behind a reference, before any document', { properties: { a: { $ref: '#/$defs/e' } }, $defs: { e: { format: 'email' } } }, 'formats')
without('a reference to a meta-schema', { $ref: 'https://json-schema.org/draft/2020-12/schema' }, 'metaschemas')
assert.throws(() => table({ type: 'string', errorMessage: 'no' }), (e) => named(e.message) === 'errorMessages')
assert.throws(() => table({ $schema: 'https://x.test/meta' }, { 'https://x.test/meta': { $vocabulary: {} } }), /^Error: ata2: vocabularies$/)
assert.throws(() => table({ not: { $ref: 'missing.json' } }), /^Error: ata2: cannot resolve \$ref missing\.json: add its schema by addSchema\(\) or the schemas option, with 'ata-validator\/features\/resources'$/)
// A node nothing reaches is not read, so what it names is not asked for: the one refusal of the web engine the table core does not make.
assert.strictEqual(compileTable({ $defs: { unused: { format: 'idn-email' } } }, registry([])).isValid(1), true)
// A format the caller gives is the check, and nothing is refused.
assert.strictEqual(compile({ format: 'idn-hostname' }, { formats: { 'idn-hostname': (s) => s === 'ok' } }).isValid('no'), false)
assert.strictEqual(compile({ format: 'not-a-built-in' }, {}).isValid('anything'), true)
// With a linear engine handed over the pattern runs, and answers.
assert.strictEqual(engine({ pattern: '^(a+)+$' }).isValid('a'.repeat(60) + '!'), false)
console.log('ok: a missing piece is refused, never skipped')

// ---- bytes
let esbuild = null
try { esbuild = require('esbuild') } catch {}
if (esbuild) {
  const r = esbuild.buildSync({ stdin: { contents: "export { compile } from './lib/core/web.mjs'", resolveDir: fileURLToPath(new URL('..', import.meta.url)), sourcefile: 'in.mjs' }, bundle: true, format: 'esm', minify: true, write: false, logLevel: 'silent', platform: 'browser' })
  const gz = gzipSync(r.outputFiles[0].contents, { level: 9 }).length
  // 8,110 measured on perf/v2-web-shapes-2, 8,115 with `em` merged in, by
  // which the web entry (lib/core/entry.mjs) hands a schema with the
  // errorMessage keyword to the engine where the errorMessages feature
  // rewrites the messages.
  // 8,114 measured on the 2.0.0-rc.1 tree, with the numeric keywords applied
  // to every number, finite or not.
  // 8,116 with the name of the url format in the list a missing piece is
  // refused from.
  assert.ok(gz <= 8116, `the engine is ${gz} B minified and gzipped, over its 8,116 B budget`)
  console.log(`ok: the engine alone is ${gz} B minified and gzipped (budget 8,116)`)
} else console.log('skip: esbuild is not installed, bytes not measured')
