// What the keyword-table core (lib/core/table) does not carry is refused by
// the name of its piece, never skipped. The keywords are read from the
// repository's own tables (the vendored meta-schemas, the keywords ata adds in
// lib/strict-check.js, the reserved names of lib/keywords.js), so a keyword
// added to one of them fails here until it has a case.
//
// A case is a schema with a document that tells the keyword apart. The core
// with the pieces of the case registered must refuse it by the piece named, or
// give every document the verdict the engine that ships gives
// (lib/core/web.mjs). The same cases are then run on cores with one refusal
// taken out, each table entry and each refusal written in a handler, and every
// one of those must be reported.
import assert from 'node:assert'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { compile as today } from '../lib/core/web.mjs'
import { compile } from '../lib/core/table/engine.mjs'
import { K } from '../lib/core/table/table.mjs'
import { registry, named, PIECE } from './_table_pieces.mjs'
import { attempt, show } from './_web_corpus.mjs'
const require = createRequire(import.meta.url)
const read = (f) => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8')

// ---- the keywords
const listIn = (file, re) => { const m = re.exec(read(file)); assert.ok(m, `${file} has changed shape`); return m[1].match(/'([^']+)'/g).map((x) => x.slice(1, -1)) }
const KEYWORDS = new Set([
  ...[...require('../lib/metaschemas.js').METASCHEMAS.values()].flatMap((m) => Object.keys(m.properties || {})),
  ...listIn('lib/strict-check.js', /const ATA_KEYWORDS = \[([^\]]*)\]/),
  ...listIn('lib/keywords.js', /const RESERVED = new Set\(\[([\s\S]*?)\]\)/),
])
assert.ok(KEYWORDS.size > 60, `${KEYWORDS.size} keywords read`)

// Keywords that check nothing: an annotation, or a place other keywords point into.
const ANNOTATION = '$schema $vocabulary $comment $defs definitions title description default deprecated readOnly writeOnly examples contentEncoding contentMediaType contentSchema discriminator'.split(' ')
const D = (n) => `http://json-schema.org/draft-0${n}/schema#`
const D2019 = 'https://json-schema.org/draft/2019-09/schema'; const V1 = 'https://json-schema.org/v1'
// keyword -> [schema, documents, the piece the core alone names, or null where the core carries it]
const CASES = {
  $ref: [{ $ref: '#/$defs/a', $defs: { a: { type: 'string' } } }, [1, 'x'], null],
  type: [{ type: 'string' }, [1, 'x'], null],
  enum: [{ enum: [1] }, [1, 2], null],
  const: [{ const: 1 }, [1, 2], null],
  minimum: [{ minimum: 2 }, [1, 2], null],
  maximum: [{ maximum: 2 }, [3, 2], null],
  exclusiveMinimum: [{ exclusiveMinimum: 2 }, [2, 3], null],
  exclusiveMaximum: [{ exclusiveMaximum: 2 }, [2, 1], null],
  multipleOf: [{ multipleOf: 2 }, [1, 2], null],
  minLength: [{ minLength: 2 }, ['a', 'ab'], null],
  maxLength: [{ maxLength: 1 }, ['a', 'ab'], null],
  minItems: [{ minItems: 1 }, [[], [1]], null],
  maxItems: [{ maxItems: 0 }, [[], [1]], null],
  minProperties: [{ minProperties: 1 }, [{}, { a: 1 }], null],
  maxProperties: [{ maxProperties: 0 }, [{}, { a: 1 }], null],
  required: [{ required: ['a'] }, [{}, { a: 1 }], null],
  items: [{ items: { type: 'string' } }, [[1], ['a']], null],
  prefixItems: [{ prefixItems: [{ type: 'string' }] }, [[1], ['a']], null],
  properties: [{ properties: { a: { type: 'string' } } }, [{ a: 1 }, { a: 'x' }], null],
  additionalProperties: [{ additionalProperties: false }, [{ a: 1 }, {}], null],
  allOf: [{ allOf: [{ type: 'string' }] }, [1, 'x'], null],
  anyOf: [{ anyOf: [{ type: 'string' }] }, [1, 'x'], null],
  oneOf: [{ oneOf: [{ type: 'string' }, { type: 'number' }, { minimum: 3 }] }, [4, 'x', 1], null],
  not: [{ not: { type: 'string' } }, [1, 'x'], null],
  if: [{ if: { type: 'string' }, then: { minLength: 2 } }, [1, 'x'], null],
  then: [{ if: true, then: { minLength: 2 } }, ['x', 'xy'], null],
  else: [{ if: false, else: { minLength: 2 } }, ['x', 'xy'], null],
  pattern: [{ pattern: '^a' }, ['a', 'b'], 'pattern'],
  patternProperties: [{ patternProperties: { '^a': { type: 'string' } } }, [{ a: 1 }, { a: 'x' }], 'pattern'],
  format: [{ format: 'email' }, ['x', 'a@b.co'], 'formats'],
  uniqueItems: [{ uniqueItems: true }, [[1, 1], [1]], 'uniqueItems'],
  contains: [{ contains: { type: 'string' } }, [[1], ['a']], 'more'],
  minContains: [{ contains: { type: 'string' }, minContains: 2 }, [['a'], ['a', 'b']], 'more'],
  maxContains: [{ contains: { type: 'string' }, maxContains: 1 }, [['a'], ['a', 'b']], 'more'],
  dependentRequired: [{ dependentRequired: { a: ['b'] } }, [{ a: 1 }, { b: 1 }], 'more'],
  dependentSchemas: [{ dependentSchemas: { a: { required: ['b'] } } }, [{ a: 1 }, { b: 1 }], 'more'],
  propertyNames: [{ propertyNames: { maxLength: 1 } }, [{ ab: 1 }, { a: 1 }], 'more'],
  propertyDependencies: [{ propertyDependencies: { a: { x: { required: ['b'] } } } }, [{ a: 'x' }, { a: 'y' }], 'more'],
  unevaluatedProperties: [{ unevaluatedProperties: false }, [{ a: 1 }, {}], 'unevaluated'],
  unevaluatedItems: [{ unevaluatedItems: false }, [[1], []], 'unevaluated'],
  $id: [{ properties: { a: { $id: 'http://x.test/a', properties: { b: { $ref: '#/$defs/n' } }, $defs: { n: { type: 'string' } } } }, $defs: { n: { type: 'number' } } }, [{ a: { b: 1 } }, { a: { b: 'x' } }], 'resources'],
  $anchor: [{ $ref: '#n', $defs: { n: { $anchor: 'n', type: 'string' } } }, [1, 'x'], 'resources'],
  $dynamicRef: [{ $dynamicRef: '#n', $defs: { n: { $dynamicAnchor: 'n', type: 'string' } } }, [1, 'x'], 'dynamic'],
  $dynamicAnchor: [{ $ref: '#/$defs/n', $defs: { n: { $dynamicAnchor: 'n', type: 'string' } } }, [1, 'x'], 'dynamic'],
  id: [{ $schema: D(4), id: 'http://x.test/a', properties: { a: { $ref: 'http://x.test/a#/definitions/n' } }, definitions: { n: { type: 'string' } } }, [{ a: 1 }, { a: 'x' }], 'draft7'],
  dependencies: [{ $schema: D(7), dependencies: { a: ['b'] } }, [{ a: 1 }, { b: 1 }], 'draft7'],
  additionalItems: [{ $schema: D(7), items: [{ type: 'string' }], additionalItems: false }, [['a', 1], ['a'], [1]], 'draft7'],
  $recursiveRef: [{ $schema: D2019, properties: { a: { $recursiveRef: '#' } }, additionalProperties: false }, [{ a: { b: 1 } }, { a: {} }], 'draft7'],
  $recursiveAnchor: [{ $schema: D2019, $recursiveAnchor: true, type: 'string' }, [1, 'x'], 'draft7'],
  nullable: [{ type: 'string', nullable: true }, [null, 'x', 1], 'draft7'],
  errorMessage: [{ type: 'string', errorMessage: 'no' }, [1], 'errorMessages'],
}
// Needs that are not a keyword: a value, a dialect, a place, an option.
// [name, schema, documents, the piece named, the pieces registered, the caller's documents]
const MORE = [
  ['const of an object', { const: { a: 1 } }, [{ a: 1 }, { a: 2 }], 'deepEqual'],
  ['const of an array', { const: [1] }, [[1], [2]], 'deepEqual'],
  ['enum with an object', { enum: [1, { a: 1 }] }, [{ a: 1 }, { a: 2 }], 'deepEqual'],
  ['enum with null is the core\'s', { enum: [1, null] }, [null, 1, 2], null],
  ['const null is the core\'s', { const: null }, [null, 1], null],
  ['exclusiveMinimum: true', { minimum: 2, exclusiveMinimum: true }, [2, 3], 'draft7'],
  ['exclusiveMaximum: true', { maximum: 2, exclusiveMaximum: true }, [2, 1], 'draft7'],
  ['items as a list in draft-07', { $schema: D(7), items: [{ type: 'string' }] }, [[1], ['a']], 'draft7'],
  ['items as a list in 2019-09', { $schema: D2019, items: [{ type: 'string' }] }, [[1], ['a']], 'draft7'],
  ['a keyword beside $ref in draft-07', { $schema: D(7), definitions: { a: { type: 'string' } }, properties: { p: { $ref: '#/definitions/a', minLength: 3 } } }, [{ p: 'x' }, { p: 'xyz' }, { p: 1 }], 'draft7'],
  ['draft-04', { $schema: D(4), const: 1 }, [2], 'draft7'],
  ['draft-06', { $schema: D(6), if: true, then: false }, [2], 'draft7'],
  ['v1', { $schema: V1, format: 'time' }, ['23:59:60Z', '23:59:59Z', 'x'], 'draft7', ['formats']],
  ['a pattern that backtracks', { pattern: '^(a+)+$' }, ['a', 'ab'], 'patterns', ['pattern']],
  ['a patternProperties name that backtracks', { patternProperties: { '^(a+)+$': false } }, [{ a: 1 }, { ab: 1 }], 'patterns', ['pattern']],
  ['a reference by address', { $id: 'http://x.test/r', $ref: 'http://x.test/r#/$defs/a', $defs: { a: { type: 'string' } } }, [1, 'x'], 'resources'],
  ['a pointer through a node with an $id', { $ref: '#/$defs/a/$defs/b', $defs: { b: { type: 'number' }, a: { $id: 'http://x.test/a', $defs: { b: { $ref: '#/$defs/c' }, c: { type: 'string' } } }, c: { type: 'number' } } }, [1, 'x'], 'resources'],
  ['a pointer through a node with an older id', { $schema: D(4), definitions: { a: { id: 'http://x.test/a', definitions: { b: { $ref: '#/definitions/c' }, c: { type: 'string' } } }, c: { type: 'number' } }, properties: { p: { $ref: '#/definitions/a/definitions/b' } } }, [{ p: 'x' }, { p: 1 }], 'resources', ['draft7']],
  ['a name as an $id', { $ref: '#n', $defs: { a: { $id: '#n', type: 'string' } } }, [1, 'x'], 'draft7', ['resources']],
  ['an $id beside $ref in draft-07', { $schema: D(7), definitions: { c: { type: 'number' }, a: { $id: 'http://x.test/a', $ref: '#/definitions/c', definitions: { c: { type: 'string' } } } }, properties: { p: { $ref: '#/definitions/a/definitions/c' } } }, [{ p: 1 }, { p: 'x' }], 'draft7', ['resources']],
  ['a document in an older dialect', { $ref: 'http://x.test/o' }, [1, 2], 'draft7', ['resources'], { 'http://x.test/o': { $schema: D(4), $id: 'http://x.test/o', const: 1 } }],
  ['an anchor only $dynamicAnchor declares', { $ref: '#n', $defs: { a: { $dynamicAnchor: 'n', type: 'string' } } }, [1, 'x'], 'dynamic', ['resources', 'lax']],
  ['the schemas option', { $ref: 'http://x.test/o' }, [1, 'x'], 'resources', [], { 'http://x.test/o': { type: 'string' } }],
  ['the schemas option with no reference to a document', { type: 'string' }, [1, 'x'], 'resources', [], { 'http://x.test/o': { type: 'string' } }],
  ['a reference to a meta-schema', { $ref: D(7) }, [{ type: 5 }, { type: 'string' }], 'metaschemas', ['resources', 'lax']],
  ['a reference that names nothing', { properties: { a: { $ref: '#/$defs/no' } } }, [{}, { a: 1 }], 'lax'],
  ['a $dynamicRef that names nothing', { properties: { a: { $dynamicRef: '#no' } } }, [{}, { a: 1 }], 'lax', ['dynamic']],
  // Read as a read of the node finds it, whoever holds the name.
  ['an inherited keyword the core carries', Object.create({ minimum: 2 }), [1, 2], null],
  ['an inherited keyword a piece brings', Object.create({ pattern: '^a' }), ['a', 'b'], 'pattern'],
  ['a keyword that is not enumerable, the core\'s', Object.defineProperty({}, 'minimum', { value: 2 }), [1, 2], null],
  ['a keyword that is not enumerable, a piece\'s', Object.defineProperty({}, 'pattern', { value: '^a' }), ['a', 'b'], 'pattern'],
  ['keywords of a class, the core\'s', new (class { get minimum () { return 2 } })(), [1, 2], null],
  ['keywords of a class, a piece\'s', { items: new (class { get unevaluatedProperties () { return false } })() }, [[{ a: 1 }], [{}]], 'unevaluated'],
  ['a schema whose prototype is null', Object.assign(Object.create(null), { pattern: '^a' }), ['a', 'b'], 'pattern'],
  ['errorMessage in a subschema no document has reached', { properties: { a: { items: { errorMessage: 'no' } } } }, [], 'errorMessages'],
  ['errorMessage behind a $ref', { properties: { a: { $ref: '#/$defs/m' } }, $defs: { m: { $ref: '#/$defs/n' }, n: { type: 'string', errorMessage: { type: 'no' } } } }, [], 'errorMessages'],
  ['errorMessage as the name of a property', { properties: { errorMessage: { type: 'string' } }, required: ['errorMessage'] }, [], null],
]
const meta = new Map(); require('../lib/features/metaschemas.js').metaschemas.add(meta)
const CHECKS = { ...PIECE.formats.checks, ...PIECE.uri.checks }
const FULL = { meta, em: true, checks: CHECKS, safe: require('../lib/safe-regex.js').compileSafe, dup: require('../lib/unique-dup.js').duplicatePair }
// The formats, as the suite names them, by the piece that has each check.
const FORMATS = Object.keys(CHECKS).map((f) => [`format ${f}`, { format: f }, ['\u0000 not one of these', 'x'], f in PIECE.uri.checks ? 'uri' : 'formats'])

// ---- one run of every case; what is not right is returned
const everyCase = [...Object.entries(CASES).map(([k, c]) => [k, ...c]), ...MORE, ...FORMATS]
// In the root, in a property and behind a reference: where a document reaches it.
const places = (s) => [[s, (d) => d], [{ properties: { zz: { items: s } } }, (d) => ({ zz: [d] })]]
const problems = (compile, table, cases = everyCase, all = PIECE) => {
  const out = []
  for (const k of KEYWORDS) if (!ANNOTATION.includes(k) && !Object.hasOwn(CASES, k)) out.push(`${k}: no case, and not listed as an annotation`)
  for (const [name, schema, docs, piece, pieces = [], schemas] of cases) {
    const rootOnly = name === '$id' || /\$ref|\$schema/.test(JSON.stringify(schema)) || schemas
    for (const [s, at] of rootOnly ? places(schema).slice(0, 1) : places(schema)) {
      const b = attempt(() => compile(s, { ...registry(pieces, table, all), schemas }))
      if (piece !== null) {
        if (!b.e) out.push(`${name}: built, not refused for ${piece}`)
        else if (!/^ata2:/.test(b.e.message) || named(b.e.message) !== piece) out.push(`${name}: ${b.e.message}, not the piece ${piece}`)
        if (b.e) continue
      } else if (b.e) { out.push(`${name}: ${b.e.message}`); continue }
      const full = today(s, { ...FULL, schemas })
      for (const d of docs) for (const [m, f] of [['isValid', (v) => v.isValid(at(d))], ['validate', (v) => v.validate(at(d)).valid]]) {
        const x = attempt(() => f(full)); const y = attempt(() => f(b.v))
        if (x.v !== y.v || y.e) out.push(`${name}: ${m} of ${show(at(d))} is ${y.e ? y.e.message : y.v}, not ${x.v}`)
      }
    }
  }
  return out
}
{
  const bad = problems(compile, K)
  for (const b of bad) console.log('  ' + b)
  assert.strictEqual(bad.length, 0, `${bad.length} cases are not refused, or not answered`)
  // Every document that tells a keyword apart does: an engine without it accepts what the full one rejects.
  for (const [name, schema, docs] of Object.entries(CASES).map(([k, c]) => [k, ...c])) if (!['$anchor', 'nullable', 'id', '$dynamicAnchor'].includes(name)) assert.ok(docs.some((d) => !today(schema, FULL).isValid(d)), `${name}: no document is rejected`)
  const carried = Object.values(CASES).filter((c) => c[2] === null).length
  console.log(`ok: ${KEYWORDS.size} keywords of the repository's tables: ${carried} answered by the core, ${Object.keys(CASES).length - carried} refused by the name of a piece, ${ANNOTATION.length} annotations; ${MORE.length} values, dialects and places; ${FORMATS.length} formats`)
}

// ---- a table with one entry taken out is reported, and so is a new keyword
{
  const refused = Object.keys(K).filter((k) => typeof K[k] === 'string')
  for (const k of refused) {
    const T = { __proto__: null, ...K }; delete T[k]
    assert.ok(problems(compile, T).some((p) => p.startsWith(k + ':')), `${k} taken out of the table is not reported`)
  }
  for (const k of Object.keys(K)) assert.ok(KEYWORDS.has(k), `${k} is in the table and not in the repository's keywords`)
  KEYWORDS.add('aNewKeyword')
  assert.ok(problems(compile, K, []).includes('aNewKeyword: no case, and not listed as an annotation'))
  KEYWORDS.delete('aNewKeyword')
  console.log(`ok: each of the ${refused.length} refused keywords is reported when its entry is taken out of the table`)
}

// ---- and so is each refusal written in the code of the core or of a piece:
// `miss` at one call site does nothing, and the schema builds
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ata-table-'))
  try {
    const PIECES = ['pattern', 'resources']
    const FILES = ['engine', 'kw', 'table', 'helpers/kind', ...PIECES.map((p) => 'pieces/' + p)].map((f) => `lib/core/table/${f}.mjs`).concat('lib/core/web-linear.mjs')
    const src = Object.fromEntries(FILES.map((f) => [f, read(f)]))
    const sites = FILES.flatMap((f) => [...src[f].matchAll(/\bmiss\(/g)].map((m) => [f, m.index]))
    assert.ok(sites.length >= 15, `${sites.length} refusals found`)
    let n = 0
    for (const [f, i] of sites) {
      const root = path.join(dir, String(n++))
      for (const g of FILES) {
        const to = path.join(root, g); fs.mkdirSync(path.dirname(to), { recursive: true })
        fs.writeFileSync(to, g !== f ? src[g] : src[g].slice(0, i) + 'skip(' + src[g].slice(i + 5) + '\nfunction skip () { return () => () => true }\n')
      }
      const load = (g) => import(pathToFileURL(path.join(root, 'lib/core/table', g + '.mjs')).href)
      const { compile } = await load('engine'); const { K } = await load('table')
      const all = { ...PIECE }
      for (const p of PIECES) all[p] = (await load('pieces/' + p))[p]
      assert.ok(problems(compile, K, everyCase, all).length > 0, `the refusal at ${f}:${src[f].slice(0, i).split('\n').length} can be taken out with no case failing`)
    }
    console.log(`ok: each of the ${sites.length} refusals written in the core, the pattern and the resources piece is reported when it is taken out`)
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
}
