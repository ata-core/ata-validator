// The keyword-table core without the three pieces that change what a
// rejection says and no verdict: lax (a reference that names nothing fails
// where it stands), branches (the closest branch under an anyOf or oneOf
// error) and order (errors in the order of the schema). Every other piece is
// registered. Against the same core with all three, each left out alone and
// all together, on the official suite and on SchemaStore where a checkout is
// given:
//
//   node tests/test_table_without.mjs [--schemastore <dir>]
//
// Without lax a schema is refused where, and only where, a reference in it
// names nothing, and any other answers the same. Without branches the error is
// one, with the keyword and both paths, and every other error is the same.
// Without order the errors are the same ones.
import assert from 'node:assert'
import { compile } from '../lib/core/table/engine.mjs'
import { registered, Validator } from '../lib/core/table/entry.mjs'
import { ALL, OPTIONS, PIECE, registry } from './_table_pieces.mjs'
import { attempt, clone, show, extraDocs, suiteCases, schemaStoreCases, schemaStoreDir } from './_web_corpus.mjs'

const THREE = ['lax', 'branches', 'order']
const P = { full: registry(ALL) }
for (const n of THREE) P[n] = registry(ALL.filter((x) => x !== n))
P.all = registry(ALL.filter((x) => !THREE.includes(x)))
const answer = (v, d) => { try { const r = v.validate(clone(d)); return { ok: r.valid, also: v.isValid(clone(d)), e: r.valid ? [] : r.errors } } catch (e) { return { threw: e.constructor.name } } }
const ONE_OF = (e) => e.keyword === 'anyOf' || e.keyword === 'oneOf'
// One string for an error: what the piece left out decides is left out of it.
const plain = (e) => JSON.stringify([e.keyword, e.instancePath, e.schemaPath])
const sorted = (e) => JSON.stringify(e.branchErrors ? { ...e, branchErrors: e.branchErrors.map(sorted).sort() } : e)
const SAME = {
  lax: (es) => es.map((e) => JSON.stringify(e)),
  branches: (es) => es.map((e) => ONE_OF(e) ? plain(e) : JSON.stringify(e)),
  order: (es) => es.map(sorted).sort(),
  all: (es) => es.map((e) => ONE_OF(e) ? plain(e) : JSON.stringify(e)).sort(),
}
const UNRESOLVED = /^ata2: cannot resolve \$(ref|dynamicRef) /
const run = (label, cases, extra, floor) => {
  const st = { schemas: 0, docs: 0, rejected: 0, refused: 0, inPlace: 0, branchErrors: 0, reordered: 0 }; const wrong = []
  for (const c of cases) {
    const make = (p) => attempt(() => compile(c.schema, { ...p, schemas: c.schemas }))
    const full = make(P.full); st.schemas++
    if (full.e) { for (const n of [...THREE, 'all']) if (!make(P[n]).e) wrong.push(`${c.label}: built without ${n}, refused with it`); continue }
    const docs = c.docs.concat(extra ? extraDocs(c.schema) : []); const want = docs.map((d) => answer(full.v, d))
    const inPlace = want.some((w) => w.e && w.e.some((e) => /^cannot resolve \$/.test(e.message))); if (inPlace) st.inPlace++
    for (const n of [...THREE, 'all']) {
      const b = make(P[n])
      if (b.e) {
        if (!UNRESOLVED.test(b.e.message) || (n !== 'lax' && n !== 'all')) wrong.push(`${c.label}: without ${n}: ${b.e.message}`)
        else if (n === 'lax') {
          st.refused++
          // The reference the refusal names is in the schema, and the core with lax has nothing behind it.
          const ref = b.e.message.replace(UNRESOLVED, '').replace(/: add its schema by [^]*$/, ''); if (!JSON.stringify([c.schema, c.schemas]).includes(JSON.stringify(ref))) wrong.push(`${c.label}: refused for ${ref}, which is not in it`)
          const probe = attempt(() => compile({ ...(Object(c.schema) === c.schema ? c.schema : {}), $ref: undefined, not: { $ref: ref } }, { ...P.full, schemas: c.schemas }))
          if (!probe.e) wrong.push(`${c.label}: refused for ${ref}, which the core with lax resolves`)
        }
        continue
      }
      if (inPlace && (n === 'lax' || n === 'all')) wrong.push(`${c.label}: built without ${n}, and a reference in it fails in place`)
      docs.forEach((d, i) => {
        const w = want[i]; const g = answer(b.v, d); st.docs++
        if (g.threw || w.threw) { if (g.threw !== w.threw) wrong.push(`${c.label}: without ${n}, ${show(d)}: ${g.threw} for ${w.threw}`); return }
        if (g.ok !== w.ok || g.also !== w.also || g.ok !== g.also) { wrong.push(`${c.label}: without ${n}, verdict of ${show(d)}`); return }
        if (g.ok) return
        st.rejected++
        if (!g.e.length) wrong.push(`${c.label}: without ${n}, ${show(d)} is rejected with no error`)
        const x = SAME[n](w.e); const y = SAME[n](g.e)
        if (JSON.stringify(x) !== JSON.stringify(y)) wrong.push(`${c.label}: without ${n}, errors of ${show(d)}\n    with    ${x.join(' ').slice(0, 400)}\n    without ${y.join(' ').slice(0, 400)}`)
        if (n === 'branches') for (const e of g.e) if (ONE_OF(e)) { st.branchErrors++; if (Object.keys(e).join() !== 'keyword,instancePath,schemaPath,params,message') wrong.push(`${c.label}: without branches: ${JSON.stringify(e)}`) }
        if (n === 'order' && JSON.stringify(g.e) !== JSON.stringify(w.e)) st.reordered++
      })
    }
  }
  for (const w of wrong.slice(0, 15)) console.log('  ' + w)
  assert.strictEqual(wrong.length, 0, `${label}: ${wrong.length} differences`)
  assert.ok(floor(st), JSON.stringify(st))
  console.log(`ok: ${label}, ${st.schemas} schemas, ${st.docs} answers with a piece left out, ${st.rejected} rejections: the same verdicts and the same places. ${st.refused} schemas refused without lax (${st.inPlace} seen failing in place with it), ${st.branchErrors} anyOf or oneOf errors, ${st.reordered} lists in another order`)
}
run('official suite', suiteCases(), true, (st) => st.docs > 50000 && st.rejected > 20000 && st.branchErrors > 1000 && st.reordered > 20)
// No suite schema builds with a reference that names nothing, so each one with
// a reference is also run with one of them broken.
const broken = function * () {
  for (const c of suiteCases()) {
    const text = JSON.stringify(c.schema); const at = [...text.matchAll(/"\$ref":"(?:[^"\\]|\\.)*"/g)]
    for (const m of at) yield { ...c, label: c.label + ', broken at ' + m.index, schema: JSON.parse(text.slice(0, m.index) + '"$ref":"#/$defs/names nothing"' + text.slice(m.index + m[0].length)) }
  }
}
run('official suite with a broken reference', broken(), true, (st) => st.refused > 100 && st.inPlace > 100)
const dir = schemaStoreDir()
if (dir) run('SchemaStore', schemaStoreCases(dir), false, (st) => st.schemas > 900 && st.branchErrors > 1000)

// What the entry itself has registered, and what it says without the others.
{
  assert.deepStrictEqual(Object.keys(registered), [])
  const v = new Validator({ properties: { a: { $ref: '#/$defs/no' } } })
  for (const d of [{}, { a: 1 }, {}]) { assert.throws(() => v.validate(d), /^Error: ata2: cannot resolve \$ref #\/\$defs\/no: add its schema by addSchema\(\) or the schemas option, with 'ata-validator\/features\/resources', or 'ata-validator\/features\/lax' beside it$/); assert.throws(() => v.isValidObject(d), /^Error: ata2: cannot resolve/) }
  console.log('ok: the entry registers none of the three, and refuses a reference that names nothing')
}

// The options and Standard Schema on an entry without the three: the verdicts
// and the places they report are those with the three registered.
{
  Validator.use(...ALL.filter((n) => !THREE.includes(n)).map((n) => PIECE[n]), ...Object.values(OPTIONS))
  const S = { type: 'object', properties: { b: { type: 'string', minLength: 3 }, a: { anyOf: [{ type: 'string' }, { type: 'object', required: ['k'] }] }, o: { oneOf: [{ type: 'number' }, { minimum: 1 }] }, m: { type: 'string', errorMessage: 'text' } }, required: ['b', 'z'], additionalProperties: false }
  const OLD = { ...S, $schema: 'http://json-schema.org/draft-07/schema#', properties: { ...S.properties, t: { items: [{ type: 'number' }], additionalItems: false } } }
  const docs = () => [{}, { b: 1, a: 1, o: 5, m: 2, q: 1 }, { a: {}, b: 'x', z: 1 }, { a: [], o: 'x', t: [1, 2] }, 5, { b: 'abc', a: 'x' }]
  const answers = () => [S, OLD].flatMap((s) => [{}, { richErrors: false }, { verbose: true }, { abortEarly: true }, { coerceTypes: true }, { useDefaults: true, removeAdditional: true, verbose: true }].flatMap((o) => docs().map((d, i) => {
    const v = new Validator(s, o); const r = v.validate(d); const std = v['~standard'].validate(docs()[i])
    return [r.valid, v.isValidObject(docs()[i]), r.errors.map((e) => `${e.keyword} ${e.instancePath} ${e.schemaPath}`).sort(), std.issues && std.issues.map((x) => x.path.map((p) => p.key).join('/')).sort(), d]
  })))
  const without = answers(); Validator.use(...THREE.map((n) => PIECE[n])); const full = answers()
  assert.deepStrictEqual(without, full)
  assert.ok(new Set(full.map((x) => JSON.stringify(x))).size > 10)
  console.log(`ok: the options report the same places without the three, ${full.length} answers`)
}
