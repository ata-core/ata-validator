// An error's params are not the schema's. Every value of the schema an error of
// the table core names (the allowed values, the constant, the type, a limit, a
// missing name) is a copy made once when its node is built, which the errors of
// one validator share. An edit of an error, in strict or sloppy code, changes
// neither the schema, nor the verdict of the document it rejected, nor what
// another validator of an equal schema answers.
import assert from 'node:assert'
import { Validator } from '../lib/core/table/entry.mjs'
import { compile } from '../lib/core/table/engine.mjs'
import { PIECE, OPTIONS, ALL, registry } from './_table_pieces.mjs'
import { createRequire } from 'node:module'
const sloppy = createRequire(import.meta.url)('./_sloppy_edit.cjs')

const proto = JSON.parse('{"__proto__":{"a":1},"k":[1,{"z":null}],"n":-0,"e":[],"o":{}}')
const leaf = { p: { enum: ['a', 'b'] }, l: { enum: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] }, q: { enum: ['a', { k: [1] }, null] }, r: { const: { k: 1, z: [{ y: 1 }] } }, s: { const: [1, { q: 1 }] }, t: { type: ['string', 'null'] }, u: { const: proto } }
const doc = { p: 50, l: 50, q: 50, r: 50, s: 50, t: 50, u: 50 }
const CASES = {
  properties: [{ type: 'object', properties: leaf }, doc],
  root: [{ enum: ['a', 'b'] }, 50],
  items: [{ items: { enum: ['a', { k: 1 }] } }, [50, 51]],
  $ref: [{ $defs: { n: { properties: leaf } }, $ref: '#/$defs/n' }, doc],
  branches: [{ anyOf: [{ enum: ['a', 'b'] }, { const: { k: 1 } }, { type: ['string', 'null'] }] }, 50],
  'draft-07': [{ $schema: 'http://json-schema.org/draft-07/schema#', definitions: { n: { enum: ['a', { k: 1 }] } }, properties: { p: { $ref: '#/definitions/n' }, t: { type: ['string', 'null'] }, x: { type: ['string'], nullable: true }, y: { items: [{ enum: [1, 2] }] } } }, { p: 50, t: 50, x: 50, y: [50] }],
  // Malformed, and read as JavaScript compares them: the bounds too are the caller's objects.
  bounds: [{ properties: { a: { minLength: [5] }, b: { maxItems: [0] }, c: { minProperties: [2] }, d: { required: [['z']] }, e: { contains: { type: 'string' }, minContains: [2] }, f: { contains: { type: 'number' }, maxContains: [1] }, g: { dependentRequired: { h: [['z']] } } } }, { a: 'x', b: [1], c: {}, d: {}, e: [], f: [1, 2], g: { h: 1 } }],
}
const objects = (x, into = new Set()) => { if (x !== null && typeof x === 'object' && !into.has(x)) { into.add(x); for (const k of Object.keys(x)) objects(x[k], into) } return into }
const paramsOf = (errors) => errors.flatMap((e) => [e.params, ...paramsOf(e.branchErrors || [])])
const strict = (x) => { if (Array.isArray(x)) x.push('number', 50); else { x.edited = 50; for (const k in x) x[k] = 50 } }
const answers = (v, bad) => { const r = v.validate(structuredClone(bad)); return JSON.stringify([r.valid, r.errors]) }
let shared = 0; let checked = 0
// make(s) builds a validator of schema s (and its documents).
const check = (label, schemas, bad, make) => {
  const before = structuredClone(schemas); const v = make(schemas); const other = make(structuredClone(before)); const told = answers(other, bad)
  const first = v.validate(structuredClone(bad)); const theirs = objects(schemas); const given = new Set()
  assert.strictEqual(first.valid, false, label); assert.ok(first.errors.length, label)
  for (const p of paramsOf(first.errors)) objects(p, given)
  for (const o of given) assert.ok(!theirs.has(o), `${label}: an error hands out the schema's own ${JSON.stringify(o)}`)
  for (const edit of [strict, sloppy]) for (const o of given) try { edit(o) } catch {}
  shared += given.size
  assert.deepStrictEqual(schemas, before, `${label}: an edit of an error changed the schema`)
  assert.strictEqual(v.validate(structuredClone(bad)).valid, false, `${label}: an edit of an error changed the verdict`)
  assert.strictEqual((v.isValidObject || v.isValid).call(v, structuredClone(bad)), false, `${label}: an edit of an error changed the verdict`)
  assert.strictEqual(answers(other, bad), told, `${label}: an edit of an error changed another validator of an equal schema`)
  assert.strictEqual(answers(make(structuredClone(before)), bad), told, `${label}: an edit of an error changed a validator built after it`)
  checked++
}
// The values are the schema's, to the sign of a zero and an own key named __proto__.
for (const names of [['deepEqual'], ALL]) {
  const e = compile(CASES.properties[0], registry(names)).validate(doc).errors
  assert.deepStrictEqual(e.map((x) => Object.values(x.params)[0]), [leaf.p.enum, leaf.l.enum, leaf.q.enum, leaf.r.const, leaf.s.const, leaf.t.type, proto])
  for (const [k, [s0, bad]] of Object.entries(CASES)) if (names.length > 1 || k !== 'draft-07' && k !== 'bounds') { const s = structuredClone(s0); check(`engine with ${names.length} pieces, ${k}`, s, bad, (x) => compile(x, registry(names))) }
}
// The rich fields compare a missing name as a string: with them, no name is an array.
const named = (c) => { const { d, g, ...properties } = c[0].properties; return [{ properties }, c[1]] }
const all = (label, options, rich) => {
  for (const o of options) {
    for (const [k, [s0, bad]] of Object.entries(rich ? { ...CASES, bounds: named(CASES.bounds) } : CASES)) { const s = structuredClone(s0); check(`${label} ${JSON.stringify(o)}, ${k}`, s, bad, (x) => new Validator(x, o)) }
    const set = structuredClone([{ $ref: 'http://x.test/e' }, { $id: 'http://x.test/e', properties: leaf }])
    check(`${label} ${JSON.stringify(o)}, the schemas option`, set, doc, (x) => new Validator(x[0], { ...o, schemas: [x[1]] }))
    const added = structuredClone([{ $ref: 'http://x.test/e' }, { $id: 'http://x.test/e', properties: leaf }])
    check(`${label} ${JSON.stringify(o)}, addSchema()`, added, doc, (x) => { const v = new Validator(x[0], o); v.addSchema(x[1]); return v })
  }
}
Validator.use(...ALL.filter((n) => !['lax', 'branches', 'order'].includes(n)).map((n) => PIECE[n]))
all('plain errors', [{}])
Validator.use(PIECE.lax, PIECE.branches, PIECE.order)
all('with the branches', [{}])
// `verbose` hands out the schema's own objects in schema and parentSchema, on purpose; its params are copies.
Validator.use(...Object.values(OPTIONS))
all('the options', [{}, { richErrors: false }, { verbose: true }, { coerceTypes: true, useDefaults: true }], true)
assert.ok(shared > 300, `${shared} objects`)
console.log(`ok: an error's params are copies of the schema's values, ${checked} validators, ${shared} objects edited in strict and sloppy code`)
