// An error's params cannot change an answer or the caller's schema. With code
// generation blocked, on the 2.0 entries and in the first calls of a large
// schema, `allowedValues`, `allowedValue` and a list `type` were the schema's
// own array or object, so a caller who edited an error edited the schema, and
// on the web engine an edit of an `enum` or `const` object made the rejected
// document valid. Each node now hands its errors one copy of its own. The
// errors of one validator still share that copy, and generated code shares its
// params values between validators with an equal schema; both are documented
// and neither reaches a check. Each error is edited, down to its nested values,
// in strict and in sloppy code, and the schema and the answer for the rejected
// document have to stay as they were, as do the errors of another validator
// with an equal schema where no generated code answers.
import assert from 'node:assert'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
const require = createRequire(import.meta.url)
const sloppyEdit = require('./_sloppy_edit_strict_pair.cjs')
const FLAG = '--disallow-code-generation-from-strings'
const blocked = process.execArgv.includes(FLAG)

const proto = JSON.parse('{"__proto__":{"a":1},"k":[1,{"z":null}],"n":-0,"e":[],"o":{}}')
const leaf = { p: { enum: ['a', 'b'] }, q: { enum: ['a', { k: [1] }, null] }, r: { const: { k: 1, z: [{ y: 1 }] } }, s: { const: [1, { q: 1 }] }, t: { type: ['string', 'null'] }, u: { const: proto } }
const doc = { p: 5, q: 5, r: 5, s: 5, t: 5, u: 5 }
// An edit adds one to every number and 'number' and 5 to every list, so a
// validator that compared against an edited value would take these.
const CASES = {
  properties: [{ type: 'object', properties: leaf }, doc],
  root: [{ enum: ['a', 'b'] }, 5],
  'root enum object': [{ enum: ['a', { k: 1 }] }, { k: 2 }],
  'root const': [{ const: { k: 1 } }, { k: 2 }],
  'nested const': [{ const: { k: { j: [1] } } }, { k: { j: [2] } }],
  'type list': [{ type: ['string', 'null'] }, 5],
  items: [{ type: 'array', items: { enum: ['a', { k: 1 }] } }, [{ k: 2 }]],
  $ref: [{ $defs: { n: { type: 'object', properties: leaf } }, $ref: '#/$defs/n' }, doc],
  branches: [{ anyOf: [{ enum: ['a', 'b'] }, { const: { k: 1 } }, { type: ['string', 'null'] }] }, 5],
  'draft-07': [{ $schema: 'http://json-schema.org/draft-07/schema#', definitions: { n: { enum: ['a', { k: 1 }] } }, properties: { p: { $ref: '#/definitions/n' }, t: { type: ['string', 'null'] } } }, { p: { k: 2 }, t: 5 }],
}
const external = { $id: 'https://example.com/ext', type: 'object', properties: leaf }

const objects = (x, into = new Set()) => { if (x !== null && typeof x === 'object' && !into.has(x)) { into.add(x); for (const k of Object.keys(x)) objects(x[k], into) } return into }
const paramsOf = (errors) => errors.flatMap((e) => [e.params, ...paramsOf(e.branchErrors || [])])
// The edit in strict code: on a frozen value (a generated params object) it
// throws.
const strictEdit = (x) => {
  try {
    for (const k of Object.keys(x)) if (typeof x[k] === 'number') x[k] = x[k] + 1
    if (Array.isArray(x)) x.push('number', 5); else x.edited = 5
  } catch (e) {
    assert.ok(e instanceof TypeError, e)
  }
}
const editAll = (errors) => {
  const given = new Set(); for (const p of paramsOf(errors)) objects(p, given)
  for (const o of given) strictEdit(o)
  for (const o of given) sloppyEdit(o)
  return given
}
// The errors without what `verbose` adds on purpose, the schema's own objects.
const said = (errors) => errors.map(({ schema, parentSchema, branchErrors, ...e }) => structuredClone({ ...e, branches: said(branchErrors || []) }))

let checked = 0
// `make(schemas)` builds a validator over `schemas` and returns a function
// that answers a document with { valid, errors }.
// `shared`: the errors may come from generated code, whose params values are
// the generator's own constants and may be shared between validators with an
// equal schema (documented). Its checks never read them, so the verdict and
// the schema are still held; the other validator's errors are not.
function check (label, make, schemas0, bad, shared = false) {
  const schemas = structuredClone(schemas0)
  const validate = make(schemas)
  // Another validator with an equal schema, built and read before the edits,
  // and one built after.
  const other = make(structuredClone(schemas0))
  const want = said(other(structuredClone(bad)).errors)
  // Generated code went from a value per error to a shared one after the first.
  for (let i = 0; i < 4; i++) {
    const r = validate(structuredClone(bad))
    assert.strictEqual(r.valid, false, `${label}: the document is rejected`)
    const theirs = objects(schemas)
    for (const o of editAll(r.errors)) assert.ok(!theirs.has(o), `${label}: an error hands out the schema's own ${JSON.stringify(o)}`)
    assert.deepStrictEqual(schemas, schemas0, `${label}: an edit of an error changed the schema`)
    assert.strictEqual(validate(structuredClone(bad)).valid, false, `${label}: an edit of an error made the rejected document valid`)
  }
  for (const [when, v] of [['before', other], ['after', make(structuredClone(schemas0))]]) {
    const r = v(structuredClone(bad))
    assert.strictEqual(r.valid, false, `${label}: an edit of an error made another validator, built ${when}, take the document`)
    if (!shared) assert.deepStrictEqual(said(r.errors), want, `${label}: an edit of an error changed the errors of another validator, built ${when}`)
  }
  checked++
}

const OPTIONS = [{}, { richErrors: false }, { verbose: true }, { verbose: true, richErrors: false }]
function all (name, Validator, options, { schemas = true, generated = false } = {}) {
  const shared = generated && !blocked
  for (const o of options) {
    const label = `${name} ${JSON.stringify(o)}`
    // At the first call and once the engine has moved to its closure tree.
    for (const calls of [0, 1100]) {
      const run = (v, bad) => { for (let i = 0; i < calls; i++) v.validate(bad).valid; return (d) => v.validate(d) }
      for (const [k, [s, bad]] of Object.entries(CASES)) check(`${label}, ${k}, after ${calls}`, ([x]) => run(new Validator(x, o), bad), [s], bad, shared)
      if (!schemas) continue
      check(`${label}, the schemas option, after ${calls}`, ([x, y]) => run(new Validator(x, { ...o, schemas: [y] }), doc), [{ $ref: external.$id }, external], doc, shared)
      check(`${label}, addSchema(), after ${calls}`, ([x, y]) => { const v = new Validator(x, o); v.addSchema(y); return run(v, doc) }, [{ $ref: external.$id }, external], doc, shared)
    }
    check(`${label}, validateJSON()`, ([x]) => { const v = new Validator(x, o); return (d) => v.validateJSON(JSON.stringify(d)) }, [CASES.properties[0]], doc, shared)
  }
}

const { Validator } = require('../index.js')
// Many validators, their params edited after the first calls, then answered
// many times over, so that an engine that moves to another tier later meets
// the edited value. With code generation blocked, 926fe5a5 accepted { k: 2 }
// under { const: { k: 1 } } from the first call after params.const was edited.
function flips (name, V, options = {}) {
  const shapes = [
    [{ enum: ['a', 'b'] }, 5, (p) => p.push(5)],
    [{ type: ['string', 'null'] }, 5, (p) => p.push('number')],
    [{ const: { k: 1 } }, { k: 2 }, (p) => { p.k = 2 }],
    [{ type: 'object', properties: { x: { enum: ['a'] } }, required: ['x'] }, { x: 5 }, (p) => p.push(5)],
  ]
  const vs = []
  for (let i = 0; i < 40; i++) for (const [s, bad, edit] of shapes) vs.push([new V(structuredClone(s), options), bad, edit, JSON.stringify(s)])
  for (const [v, bad, edit, s] of vs) {
    for (let i = 0; i < 3; i++) {
      for (const p of paramsOf(v.validate(bad).errors)) for (const x of Object.values(p || {})) if (x !== null && typeof x === 'object') { try { edit(x) } catch (e) { assert.ok(e instanceof TypeError, e) } }
      assert.strictEqual(v.validate(bad).valid, false, `${name}: ${s} took ${JSON.stringify(bad)} at once after an edit of its params`)
    }
  }
  for (let round = 0; round < 3000; round++) {
    for (const [v, bad, , s] of vs) {
      if (v.validate(bad).valid) assert.fail(`${name}: ${s} took ${JSON.stringify(bad)} at call ${round} after an edit of its params`)
      if (typeof v.isValidObject === 'function' && v.isValidObject(bad)) assert.fail(`${name}: ${s} isValidObject took ${JSON.stringify(bad)} at call ${round} after an edit of its params`)
    }
  }
  checked += vs.length
}
flips('Node root', Validator)
flips('interpreted', Validator, { engine: 'interpreter' })
flips('index.browser.mjs', (await import('../index.browser.mjs')).Validator)
// The values of an error are the schema's, to the sign of a zero and an own
// key named __proto__.
{
  const e = new Validator(CASES.properties[0], { engine: 'interpreter' }).validate(doc).errors
  assert.deepStrictEqual(e.map((x) => Object.values(x.params)[0]), [leaf.p.enum, leaf.q.enum, leaf.r.const, leaf.s.const, leaf.t.type, proto])
}
all('interpreted', Validator, OPTIONS.map((o) => ({ ...o, engine: 'interpreter' })))
all('interpreted, coercing', Validator, [{ engine: 'interpreter', useDefaults: true }])
all('Node root', Validator, OPTIONS, { generated: true })
all('lite', require('../lite.js').Validator, OPTIONS, { generated: true })
for (const f of ['index.browser.mjs', 'index.edge.mjs']) all(f, (await import('../' + f)).Validator, OPTIONS, { generated: true })
// The 2.0 entries on the interpreted engine. The option features are
// registered by name. The browser, worker and plugin core entries run on the
// table core, which tests/test_table_error_params.mjs covers.
const { richErrors } = require('../lib/features/richErrors.js')
const { verbose } = require('../lib/features/verbose.js')
for (const [name, V] of [['verdict core', (await import('../index.v2.edge.mjs')).Validator], ['verdict core for Node', require('../index.v2.node.js').Validator], ['full', (await import('../index.v2.full.mjs')).Validator]]) {
  flips(`2.0 ${name}`, V)
  all(`2.0 ${name}, plain errors`, V, [{}])
  V.use(verbose)
  all(`2.0 ${name}, verbose`, V, [{ verbose: true }])
  V.use(richErrors)
  all(`2.0 ${name}, rich errors`, V, [{}, { verbose: true }])
}
{
  const { createEngine } = require('../lib/core/engine.js')
  for (const [k, [s, bad]] of Object.entries(CASES)) check(`lib/core/engine.js, ${k}`, ([x]) => { const v = createEngine(x, {}); return (d) => v.validate(d) }, [s], bad)
}
// A large schema's first calls, which the interpreted engine answers where
// code can be generated too.
{
  const s = structuredClone(CASES.properties[0])
  for (let i = 0; i < 500; i++) s.properties['x' + i] = { type: 'string', minLength: 1, maxLength: 50, pattern: '^[a-z]+$' }
  check('a large schema', ([x]) => { const v = new Validator(x); return (d) => v.validate(d) }, [s], doc, !blocked)
}
// The compat entry names a type as the schema writes it.
const Compat = require('../compat.js')
for (const allErrors of [true, false]) {
  const make = ([x]) => { const v = new Compat({ allErrors, strict: false }).compile(x); return (d) => ({ valid: v(d), errors: v.errors }) }
  assert.deepStrictEqual(make([{ type: ['string', 'null'] }])(5).errors[0].params, { type: ['string', 'null'] })
  check(`compat, allErrors ${allErrors}`, make, [{ type: ['string', 'null'] }], 5)
}
console.log(`ok: an edit of an error's params changes no answer and no schema, ${checked} validators${blocked ? ' with code generation blocked' : ''}`)
if (!blocked) {
  const r = spawnSync(process.execPath, [FLAG, fileURLToPath(import.meta.url)], { stdio: 'inherit' })
  assert.strictEqual(r.status, 0, 'with code generation blocked')
}
