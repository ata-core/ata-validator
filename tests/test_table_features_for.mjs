// featuresFor() of the table core (lib/core/table/features.mjs) against the
// refusals of the first call. For every schema of the official suite, and of
// SchemaStore where a checkout is given:
// - where it names pieces, the schema builds with those and answers every
//   document as with every piece, and is refused with any one of them withheld;
// - where it throws, it throws what the first call throws with every piece.
// It never names lax, branches or order.
//
//   node tests/test_table_features_for.mjs [--schemastore <dir>]
import assert from 'node:assert'
import { compile } from '../lib/core/table/engine.mjs'
import { K } from '../lib/core/table/table.mjs'
import { featuresFor, PIECES } from '../lib/core/table/features.mjs'
import { Validator } from '../lib/core/table/entry.mjs'
import { suiteCases, schemaStoreCases, schemaStoreDir, attempt, verdict } from './_web_corpus.mjs'

const registry = (names) => {
  const P = { K: { __proto__: null, ...K }, checks: {}, pre: [] }
  for (const n of names) {
    const p = PIECES[n]; if (!p) continue
    Object.defineProperties(P.checks, Object.getOwnPropertyDescriptors(p.checks || {}))
    for (const k in p.e) k == 'K' ? Object.assign(P.K, p.e.K) : k == 'pre' ? P.pre.push(p.e.pre) : P[k] = p.e[k]
  }
  return P
}
const EVERY = Object.keys(PIECES).filter((n) => !n.startsWith('format') || n == 'formats')
const PIECE = /^ata2: [^]+ needs 'ata-validator\/features\/\w+'$/
const run = (label, cases) => {
  const st = { schemas: 0, none: 0, named: 0, thrown: 0, docs: 0, withheld: 0 }; const wrong = []; const by = {}
  for (const c of cases) {
    st.schemas++
    const opts = c.schemas === undefined ? undefined : { schemas: c.schemas }
    const got = attempt(() => featuresFor(c.schema, opts))
    const all = attempt(() => compile(c.schema, { ...registry([...EVERY, 'uri']), schemas: c.schemas }))
    if (got.e) {
      st.thrown++
      if (!all.e || all.e.message !== got.e.message) wrong.push(`${c.label}: featuresFor() threw ${got.e.message}, the first call with every piece ${all.e ? all.e.message : 'builds'}`)
      continue
    }
    const names = got.v
    // Named and not needed, as tests/test_table_pieces.mjs says: an `$id` beside a `$ref` in draft-07.
    const known = c.label == 'schemastore/catalog-info' ? ['resources'] : []
    for (const n of names) by[n] = (by[n] || 0) + 1
    if (names.some((n) => ['lax', 'branches', 'order'].includes(n))) wrong.push(`${c.label}: named ${names}`)
    names.length ? st.named++ : st.none++
    const b = attempt(() => compile(c.schema, { ...registry(names), schemas: c.schemas }))
    if (b.e) { wrong.push(`${c.label}: refused with ${names}: ${b.e.message}`); continue }
    if (all.e) { wrong.push(`${c.label}: builds with ${names}, refused with every piece: ${all.e.message}`); continue }
    for (const d of c.docs) { st.docs++; if (verdict(b.v, d) !== verdict(all.v, d)) wrong.push(`${c.label}: with ${names}, another verdict`) }
    for (const n of names.filter((x) => !known.includes(x))) {
      st.withheld++
      const w = attempt(() => compile(c.schema, { ...registry(names.filter((x) => x !== n)), schemas: c.schemas }))
      if (!w.e || !PIECE.test(w.e.message)) wrong.push(`${c.label}: without ${n} of ${names}: ${w.e ? w.e.message : 'builds'}`)
    }
  }
  for (const w of wrong.slice(0, 20)) console.log('  ' + w)
  assert.strictEqual(wrong.length, 0, `${label}: ${wrong.length} differences`)
  console.log(`ok: ${label}, ${st.schemas} schemas: ${st.none} need no piece, ${st.named} need ${Object.keys(by).length} names (${Object.entries(by).sort((a, b) => b[1] - a[1]).map(([n, k]) => `${n} ${k}`).join(', ')}), ${st.thrown} thrown as the first call throws; ${st.docs} documents, ${st.withheld} pieces withheld and each refused`)
}
run('official suite', suiteCases())
const dir = schemaStoreDir(); if (dir) run('SchemaStore', schemaStoreCases(dir))

// The options, and documents given by addSchema(): each names its piece, and the class refuses the option without it.
const CASES = [[{}, { useDefaults: true }, ['defaults']], [{}, { coerceTypes: true }, ['coerceTypes']], [{}, { removeAdditional: true }, ['removeAdditional']], [{}, { richErrors: true }, ['richErrors']], [{}, { verbose: true }, ['verbose']], [{}, { abortEarly: true }, ['abortEarly']], [{}, { assertFormat: false }, ['formatsOff']], [{}, { baseURI: 'http://x.test/' }, ['resources']], [{ $ref: 'http://x.test/a' }, { schemas: [{ $id: 'http://x.test/a', type: 'string' }] }, ['resources']], [{}, { formats: { x: () => true } }, []], [{}, { useDefaults: false, richErrors: false }, []]]
for (const [s, o, want] of CASES) {
  assert.deepStrictEqual(featuresFor(s, o), want, JSON.stringify(o))
  if (want.length) assert.throws(() => new Validator(s, o).isValidObject(1), { message: new RegExp(`^ata2: option \\w+ needs 'ata-validator/features/${want[0]}'$`) }, JSON.stringify(o))
}
assert.deepStrictEqual(featuresFor({ $ref: 'http://x.test/a' }, undefined, [{ $id: 'http://x.test/a' }]), ['resources'])
assert.throws(() => featuresFor({}, { zzz: 1 }), { message: 'ata2: option zzz' })
assert.throws(() => featuresFor({ $ref: '#/$defs/no' }), /^Error: ata2: cannot resolve \$ref #\/\$defs\/no: /)
console.log(`ok: ${CASES.length + 3} options and documents answered as the constructor refuses them`)
