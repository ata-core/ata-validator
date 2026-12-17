// Whether the refusals of the keyword-table core (lib/core/table) are exact.
// For every schema, pieces are registered as the refusals name them until it
// builds; then every document has the verdict the engine that ships gives with
// every piece (lib/core/web.mjs), and with any one piece of the set withheld
// the schema is refused again. Once from the core alone, and once with `lax`
// registered before any other piece: it turns a reference that cannot be
// resolved into a failure in place, so it is the piece most able to hide that
// another would have resolved it. On the official suite, and on SchemaStore
// where a checkout is given:
//
//   node tests/test_table_pieces.mjs [--schemastore <dir>]
import assert from 'node:assert'
import { createRequire } from 'node:module'
import { compile as today } from '../lib/core/web.mjs'
import { compile } from '../lib/core/table/engine.mjs'
import { K } from '../lib/core/table/table.mjs'
import { PIECE, CARRIES, registry, named } from './_table_pieces.mjs'
import { account, answer, attempt, show, suiteCases, schemaStoreCases, schemaStoreDir } from './_web_corpus.mjs'
const require = createRequire(import.meta.url)
const meta = new Map(); require('../lib/features/metaschemas.js').metaschemas.add(meta)
// `em` and the piece below stand in for the caller that rewrites the messages of a schema with the errorMessage keyword.
const FULL = { meta, em: true, checks: { ...PIECE.formats.checks, ...PIECE.uri.checks }, safe: require('../lib/safe-regex.js').compileSafe, dup: require('../lib/unique-dup.js').duplicatePair }
const pieces = { ...PIECE, errorMessages: { e: { K: { errorMessage: () => {} } } } }
const full = (c) => today(c.schema, { ...FULL, schemas: c.schemas })
const build = (c, names) => compile(c.schema, { ...registry(names, K, pieces), schemas: c.schemas })
// Named and not needed: an `$id` beside a `$ref` in draft-07 is refused for
// the resources before the `$ref` is refused for the rewrite, which drops the
// `$id`. It costs an import, not an answer.
const KNOWN = ['schemastore/catalog-info: builds without resources of [pattern,resources,draft7]']
const run = (label, cases, floor, first) => {
  const r = account(cases, { full, build, named, first, carries: CARRIES })
  const st = r.st; const wrong = r.wrong.filter((w) => !KNOWN.includes(w.replace('[lax,', '[')))
  for (const w of wrong.slice(0, 20)) console.log('  ' + w)
  assert.strictEqual(wrong.length, 0, `${label}: ${wrong.length} refusals or verdicts are not exact`)
  assert.ok(floor(st), JSON.stringify(st))
  console.log(`ok: ${label}, ${st.schemas} schemas: ${st.alone} build on ${first ? 'the core and lax' : 'the core alone'}, ${st.refused} refused by the name of a piece, ${st.still} refused with every piece; ${st.docs} documents; schemas by piece ${JSON.stringify(st.pieces)}`)
}
const dir = schemaStoreDir()
for (const first of [undefined, ['lax']]) {
  run('official suite' + (first ? ', lax first' : ''), suiteCases(), (st) => st.schemas > 2000 && st.docs > 9000 && st.still < 10 && ['pattern', 'patterns', 'deepEqual', 'uniqueItems', 'unevaluated', 'more', 'draft7', 'resources', 'dynamic', 'formats', 'uri'].every((n) => st.pieces[n] > 10), first)
  if (dir) run('SchemaStore' + (first ? ', lax first' : ''), schemaStoreCases(dir), (st) => st.schemas > 900, first)
}

// The order the pieces are registered in changes nothing: last to first
// against first to last, errors included, on one suite schema in five.
{
  const names = Object.keys(PIECE); const a = registry(names); const b = registry([...names].reverse()); let n = 0; let i = 0
  for (const c of suiteCases()) {
    if (i++ % 5 && !/dynamic|recursive|ref/i.test(c.label)) continue
    const x = attempt(() => compile(c.schema, { ...a, schemas: c.schemas })); const y = attempt(() => compile(c.schema, { ...b, schemas: c.schemas }))
    assert.strictEqual(y.e && y.e.message, x.e && x.e.message, c.label)
    if (!x.e) for (const d of c.docs) { n++; assert.strictEqual(answer(y.v, d), answer(x.v, d), `${c.label} on ${show(d)}`) }
  }
  assert.ok(n > 2000)
  console.log(`ok: the order the pieces are registered in changes no answer on ${n} documents`)
}
