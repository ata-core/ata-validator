// The table backend (lib/ir/table.mjs, run by lib/kernels/table.mjs) against
// the module writer (lib/ir/emit.mjs), which the IR's other tests hold to the
// current engine: on every group of the official suite the table takes, in
// every dialect, and on SchemaStore-like documents of a few form schemas,
// rich and plain, verdicts, every error field in order, and the document
// after defaults are filled. A schema the table refuses returns null and is
// counted, never guessed.
import assert from 'node:assert'
import { specialize, functionBody } from '../lib/ir/emit.mjs'
import { tableModule, tablePlan } from '../lib/ir/table.mjs'
import { fromPlan } from '../lib/kernels/plan-rich.mjs'
import { fromPlan as fromPlainPlan } from '../lib/kernels/plan.mjs'
import * as K from '../lib/kernels/index.mjs'
import choice from '../lib/pattern-choice.js'
import suite from './suite-loader.js'

const loadTable = (src) => { const m = /^import \{([^}]*)\} from "[^"\n]*"\n/.exec(src); return new Function('K', `const {${m[1]}}=K\n` + src.slice(m[0].length).replace(/^export const\{isValid,validate\}=/m, 'const{isValid,validate}=') + 'return{isValid,validate}')(K) }
const loadModule = (src) => new Function('K', functionBody(src))(K)
const FIELDS = ['code', 'keyword', 'instancePath', 'schemaPath', 'params', 'message', 'expected', 'received', 'detail', 'suggestion', 'related', 'rank', 'docUrl']
const shape = (r) => JSON.stringify([r.valid, (r.errors || []).map((e) => FIELDS.map((f) => e[f] === undefined ? '<undef>' : e[f]))])

let groups = 0; let taken = 0; let cases = 0; let unplanned = 0
// A plan sent as data cannot carry the linear pattern engine, so a schema
// with a pattern the Validator gives that engine has a module and no plan.
const enginePatterns = (n) => {
  if (Array.isArray(n)) return n.some(enginePatterns)
  if (n === null || typeof n !== 'object') return false
  if (typeof n.pattern === 'string' && choice.useSafeEngine(n.pattern)) return true
  if (n.patternProperties && typeof n.patternProperties === 'object' && Object.keys(n.patternProperties).some(choice.useSafeEngine)) return true
  return Object.keys(n).some((k) => enginePatterns(n[k]))
}
async function compare (schema, docs, label) {
  for (const rich of [true, false]) for (const useDefaults of [true, false]) {
    const t = tableModule(schema, { richErrors: rich, useDefaults })
    if (t === null) return false
    let m
    try { m = loadModule(specialize(schema, { verdict: true, richErrors: rich, useDefaults })) } catch { return false }
    const tb = loadTable(t)
    // The same plan as JSON, over the wire to ata-validator/plan.
    const plan = tablePlan(schema, { richErrors: rich, useDefaults })
    if (plan === null) { assert.ok(enginePatterns(schema), `${label}: a module and no plan`); unplanned++ }
    const wire = plan === null ? null : await fromPlan(JSON.parse(JSON.stringify(plan)))
    for (const d of docs) {
      const a = structuredClone(d); const b = structuredClone(d); const c = structuredClone(d); const g = structuredClone(d); const w = structuredClone(d)
      assert.strictEqual(shape(tb.validate(b)), shape(m.validate(a)), `${label} (${rich ? 'rich' : 'plain'}): ${JSON.stringify(d).slice(0, 120)}`)
      assert.strictEqual(tb.isValid(g), m.isValid(c), `${label}: verdict`)
      assert.strictEqual(JSON.stringify(b), JSON.stringify(a), `${label}: the filled document`)
      cases++
      if (wire === null) continue
      assert.strictEqual(shape(wire.validate(w)), shape(m.validate(structuredClone(d))), `${label} (${rich ? 'rich' : 'plain'}, plan over the wire): ${JSON.stringify(d).slice(0, 120)}`)
      assert.strictEqual(JSON.stringify(w), JSON.stringify(a), `${label}: the document a plan filled`)
      assert.strictEqual(wire.isValid(structuredClone(d)), m.isValid(structuredClone(d)), `${label}: the plan's verdict`)
    }
  }
  return true
}

// A case with external documents is left out: the table is given no registry.
for (const dialect of Object.keys(suite.DIALECTS)) {
  for (const { file, cases: groupsOf } of suite.files(dialect)) {
    for (const g of groupsOf) {
      groups++
      if (g.externalSchemas || JSON.stringify(g.schema).includes('localhost:1234')) continue
      if (await compare(g.schema, g.tests.map((t) => t.data), `${dialect}/${file}: ${g.description}`)) taken++
    }
  }
}

// Forms: the shapes the table is for, with defaults, nested objects, arrays.
const FORMS = [
  { type: 'object', properties: { email: { type: 'string', format: 'email' }, name: { type: 'string', minLength: 2, maxLength: 80 }, quantity: { type: 'integer', minimum: 1, maximum: 20 }, coupon: { type: ['string', 'null'], pattern: '^[A-Z0-9]{6}$' }, gift: { type: 'boolean', default: false }, note: { type: 'string', maxLength: 280 } }, required: ['email', 'name', 'quantity'], additionalProperties: false },
  { type: 'object', properties: { address: { type: 'object', properties: { street: { type: 'string', minLength: 1 }, zip: { type: 'string', pattern: '^[0-9]{5}$' }, country: { enum: ['TR', 'DE', 'US'], default: 'TR' } }, required: ['street', 'zip'] }, tags: { type: 'array', items: { type: 'string', maxLength: 10 }, maxItems: 3, uniqueItems: true } }, required: ['address'] },
  { $defs: { line: { type: 'string', minLength: 2 } }, type: 'object', properties: { a: { $ref: '#/$defs/line' }, b: { allOf: [{ $ref: '#/$defs/line' }, { maxLength: 5 }] }, c: { not: { const: 'x' } }, d: { if: { type: 'string' }, then: { minLength: 3 }, else: { type: 'number' } } }, dependentRequired: { a: ['b'] } },
]
const DOCS = [{}, { email: 'x@y.co', name: 'Ada', quantity: 3 }, { email: 'bad', name: 'A', quantity: 99, coupon: 'x', extra: 1 }, { address: { street: '', zip: '1', country: 'XX' }, tags: ['a', 'a', 'b', 'c'] }, { address: {} }, { a: 'x', b: 'toolong', c: 'x', d: 'ab' }, { a: 'xy', d: 5 }, { d: true }, null, [], 'str', 42, { address: { street: 's', zip: '12345' } }]
for (const [i, s] of FORMS.entries()) assert.ok(await compare(s, DOCS, 'form ' + i), `form ${i}: the table refused it`)

// ata-validator/plan alone reads plain plans and refuses a rich one by name.
{
  const plain = await fromPlainPlan(JSON.parse(JSON.stringify(tablePlan(FORMS[0], { richErrors: false }))))
  const m = loadModule(specialize(FORMS[0], { verdict: true, richErrors: false }))
  for (const d of DOCS) assert.strictEqual(shape(plain.validate(structuredClone(d))), shape(m.validate(structuredClone(d))), 'ata-validator/plan, plain: ' + JSON.stringify(d))
  await assert.rejects(fromPlainPlan(tablePlan(FORMS[0], {})), /ata-validator\/plan-rich/)
  await assert.rejects(fromPlainPlan({ ...tablePlan(FORMS[0], { richErrors: false }), uses: ['constructor'] }), /constructor/)
  // A plan that is not one the writer makes is refused at load, by what is wrong.
  const good = tablePlan(FORMS[0], { richErrors: false })
  const broken = {
    'a defaults index out of range': (q) => { q.F = [[[], ['x', 99], [], -1, [], []]] },
    'a properties step that is not one': (q) => { const st = q.P[0].find((t) => t[0] === 'tReq'); st[1] = 1; st[2] = 0 },
    'not a keyword descriptor': (q) => { q.P[0].push(['tLeaf', 'tProps', 1]) },
    'a step whose handler': (q) => { q.P[0].push(['typeP', 1]) },
    'at least its root node': (q) => { q.P = [] },
    'a node index out of range': (q) => { q.P[0].push(['tRef', 7]) },
  }
  // A plan from another ata-validator is read, with one warning naming both versions.
  const warns = []; const warn = console.warn; console.warn = (m) => warns.push(m)
  try { await fromPlainPlan({ ...good, ata: '0.0.1' }); await fromPlainPlan({ ...good, ata: '0.0.1' }) } finally { console.warn = warn }
  assert.strictEqual(warns.length, 1, 'one warning per version')
  assert.match(warns[0], /written by ata-validator 0\.0\.1 and is read by/)
  for (const [why, f] of Object.entries(broken)) { const q = JSON.parse(JSON.stringify(good)); f(q); await assert.rejects(fromPlainPlan(q), (e) => e.message.includes(why), why) }
}

// enum and const with primitive values only are written with the === check, so
// a bundle of them carries no deep equality; an object value keeps the deep
// one, and so does a plan sent as data (ata-validator/plan reads that one).
{
  const prims = { type: 'object', properties: { e: { enum: [0, 'a', null, false, 1.5] }, c: { const: 0 }, n: { const: null } } }
  const objs = { properties: { e: { enum: [{ a: 1 }, 'a'] }, c: { const: [0] } } }
  for (const rich of [true, false]) {
    const suffix = rich ? 'K' : 'P'
    const p = tableModule(prims, { richErrors: rich }); const o = tableModule(objs, { richErrors: rich })
    assert.ok(p.includes('enumPrim' + suffix) && p.includes('constPrim' + suffix) && !/\benum[PK]\b|\bconst[PK]\b/.test(p), `primitive enum and const take the === check (${suffix})`)
    assert.ok(/\benum[PK]\b/.test(o) && /\bconst[PK]\b/.test(o) && !o.includes('Prim'), `object values keep the deep check (${suffix})`)
    assert.ok(!tablePlan(prims, { richErrors: rich }).uses.some((u) => u.includes('Prim')), 'a plan sent as data names the general check')
  }
  const docs = [-0, 0, false, null, 'a', 'b', 1.5, 1, NaN, [0], { a: 1 }, {}, ''].flatMap((x) => [{ e: x }, { c: x }, { n: x }, { e: x, c: x, n: x }])
  assert.ok(await compare(prims, docs, 'primitive enum and const'))
  assert.ok(await compare(objs, docs.concat([{ e: { a: 1 } }, { c: [0] }, { e: { a: 2 } }, { c: [-0] }]), 'object enum and const'))
}

// dependentRequired and dependentSchemas are triggered by an own key only: an
// inherited one stays out even on an object whose own `__proto__` property
// makes it look plain to the prototype read.
{
  const spoof = Object.create({ a: 1 }); Object.defineProperty(spoof, '__proto__', { value: Object.prototype })
  const docs = [spoof, { a: 1 }, { a: undefined }, { a: 1, b: undefined }, { a: 1, b: 2 }]
  for (const schema of [{ dependentRequired: { a: ['b'] } }, { dependentSchemas: { a: false } }]) {
    assert.ok(await compare(schema, docs, 'an inherited trigger'))
    assert.ok(loadTable(tableModule(schema, {})).isValid(spoof), 'an inherited trigger applies nothing')
  }
}

// Coverage must not shrink unnoticed.
assert.ok(taken >= 1295, `the table took ${taken} suite groups`)
console.log(`ok: the table backend, as a module and as a plan over the wire, answers as the module writer on ${taken} of ${groups} suite groups and ${FORMS.length} forms (${cases} cases; ${unplanned} runs with a pattern for the linear engine have a module and no plan)`)
