// ata-validator/v2/web on the table core (lib/core/table/web.mjs) against the
// web engine of 2.0.0-rc.1 (lib/core/web.mjs), which it is to replace:
// - handed what rc.1's callers hand (schemas, meta, formats, checks, safe,
//   dup, em) and the pieces, it answers every document of the official suite
//   and of SchemaStore (where a checkout is given) with the same verdict and
//   the same errors, every field, in order;
// - each call has its own registry: a piece handed to one is not in another,
//   and the page's Validator is not touched;
// - a keyword or a property named like a method of Object is read as any other;
// - what a schema needs and was not handed is refused by name.
//
//   node tests/test_table_web.mjs [--schemastore <dir>]
import assert from 'node:assert'
import { createRequire } from 'node:module'
import { compile as today } from '../lib/core/web.mjs'
import { compile } from '../lib/core/table/web.mjs'
import { Validator } from '../lib/core/table/entry.mjs'
import { PIECE } from './_table_pieces.mjs'
import { attempt, answer, show, suiteCases, schemaStoreCases, schemaStoreDir } from './_web_corpus.mjs'
const require = createRequire(import.meta.url)
const meta = new Map(); require('../lib/features/metaschemas.js').metaschemas.add(meta)
const { formats } = require('../lib/features/formats.js'); const { uri } = require('../lib/features/uri.js')
const RC1 = { meta: [...meta], em: true, checks: { ...formats.checks, ...uri.checks }, safe: require('../lib/safe-regex.js').compileSafe, dup: require('../lib/unique-dup.js').duplicatePair }
const PIECES = ['pattern', 'deepEqual', 'more', 'unevaluated', 'dynamic', 'resources', 'draft7', 'lax', 'branches', 'order'].map((n) => PIECE[n])

const run = (label, cases, floor) => {
  const st = { schemas: 0, refused: 0, docs: 0, rejected: 0 }; const wrong = []
  for (const c of cases) {
    st.schemas++
    const a = attempt(() => today(c.schema, { ...RC1, schemas: c.schemas })); const b = attempt(() => compile(c.schema, { ...RC1, schemas: c.schemas, pieces: PIECES }))
    if (a.e || b.e) {
      if (a.e && b.e && /^ata2:/.test(a.e.message) && /^ata2:/.test(b.e.message)) st.refused++
      else wrong.push(`${c.label}: rc.1 ${a.e ? a.e.message : 'built'}, now ${b.e ? b.e.message : 'built'}`)
      continue
    }
    for (const d of c.docs) {
      const x = answer(a.v, d); const y = answer(b.v, d)
      st.docs++; if (x.startsWith('[false')) st.rejected++
      if (x !== y) wrong.push(`${c.label} on ${show(d)}\n    rc.1 ${x.slice(0, 300)}\n    now  ${y.slice(0, 300)}`)
    }
  }
  for (const w of wrong.slice(0, 20)) console.log('  ' + w)
  assert.strictEqual(wrong.length, 0, `${label}: ${wrong.length} differences`)
  assert.ok(floor(st), JSON.stringify(st))
  console.log(`ok: ${label}, ${st.schemas} schemas (${st.refused} refused by both), ${st.docs} documents, ${st.rejected} rejections, 0 differ in verdict or errors`)
}
run('official suite', suiteCases(), (st) => st.schemas > 2000 && st.refused < 10 && st.rejected > 5000)
const dir = schemaStoreDir(); if (dir) run('SchemaStore', schemaStoreCases(dir), (st) => st.schemas > 900)

// Each call its own registry, and the page's Validator untouched.
const P = { pattern: '^a' }
for (let i = 0; i < 3; i++) {
  assert.throws(() => compile(P), { message: "ata2: pattern needs 'ata-validator/features/pattern'" })
  const v = compile(P, { pieces: [PIECE.pattern] }); assert.deepStrictEqual([v.isValid('a'), v.isValid('b')], [true, false])
}
assert.throws(() => new Validator(P).isValidObject('a'), { message: "ata2: pattern needs 'ata-validator/features/pattern'" })
assert.throws(() => compile({ uniqueItems: true }), { message: "ata2: uniqueItems needs 'ata-validator/features/uniqueItems'" })
assert.strictEqual(compile({ uniqueItems: true }, { dup: RC1.dup }).isValid([1, 1]), false)
assert.throws(() => compile({ $ref: 'http://json-schema.org/draft-07/schema#' }), { message: "ata2: $ref http://json-schema.org/draft-07/schema# needs 'ata-validator/features/resources'" })
assert.throws(() => compile({ $ref: 'http://json-schema.org/draft-07/schema#' }, { meta: RC1.meta }), { message: "ata2: $ref http://json-schema.org/draft-07/schema# needs 'ata-validator/features/resources'" })
assert.strictEqual(compile({ $ref: 'http://json-schema.org/draft-07/schema#' }, { ...RC1, pieces: PIECES }).isValid({ type: 1 }), false)
assert.throws(() => compile({ type: 'string', errorMessage: 'x' }), { message: "ata2: errorMessage needs 'ata-validator/features/errorMessages'" })
assert.throws(() => compile({ format: 'email' }), { message: "ata2: format email needs 'ata-validator/features/formats'" })
assert.strictEqual(compile({ format: 'email' }, { formats: { email: () => false } }).isValid('a@b.co'), false)
console.log('ok: each call has its own registry, refuses what it was not handed by name, and leaves the Validator as it was')

// Names of Object's methods, as keywords and as properties.
for (const s of [{}, { constructor: 1, toString: {}, hasOwnProperty: 'x', type: 'object' }, { properties: { constructor: { type: 'string' }, __proto__: { type: 'string' }, toString: { type: 'number' } }, required: ['constructor', 'toString'] }, JSON.parse('{"properties":{"__proto__":{"type":"string"}},"required":["__proto__"]}')]) {
  const a = today(s, RC1); const b = compile(s, { ...RC1, pieces: PIECES })
  for (const d of [{}, { constructor: 'a', toString: 1 }, { constructor: 1 }, JSON.parse('{"__proto__":"a","constructor":"b","toString":2}'), JSON.parse('{"__proto__":1}')]) assert.strictEqual(answer(b, d), answer(a, d), `${JSON.stringify(s)} on ${JSON.stringify(d)}`)
}
for (const format of ['hasOwnProperty', 'isPrototypeOf', 'toString', 'constructor', '__proto__', 'valueOf']) {
  for (const d of ['x', 1]) assert.strictEqual(answer(compile({ format }, { ...RC1, pieces: PIECES }), d), answer(today({ format }, RC1), d), format)
}
console.log('ok: keywords, properties and formats named like the methods of Object are read as any other')
