'use strict'

// An object whose prototype carries enumerable keys, a class instance or one
// made with Object.create, is validated on its own keys by both engines. The
// generated code walks keys with for...in, which visits inherited ones too;
// it used to reject such objects where additionalProperties is false and,
// under `not`, accept what the interpreter rejects. Every object datum of the
// official suite (2020-12 and draft-07) is rebuilt with such a prototype: an
// unknown inherited key, and each property name the schema uses, as 1, 'x'
// and {}. Verdicts and error lists must match the interpreter.
//
// Not covered: a polluted Object.prototype. An ordinary object's prototype is
// taken as clean by the generated code, as it is by the default validator;
// the interpreter reads own keys only and answers differently there.

const assert = require('assert')
const { Validator } = require('..')
const suite = require('./suite-loader')
const names = (s, out) => { if (s && typeof s === 'object') { for (const k of ['properties', 'patternProperties', 'dependentRequired', 'dependentSchemas', 'dependencies']) if (s[k] && typeof s[k] === 'object') for (const n of Object.keys(s[k])) if (!n.startsWith('^')) out.add(n); if (Array.isArray(s.required)) for (const n of s.required) out.add(n); for (const v of Object.values(s)) names(v, out) } return out }
const variants = (d, keys) => {
  if (!d || typeof d !== 'object' || Array.isArray(d)) return []
  const mk = (proto) => Object.assign(Object.create(proto), d)
  const out = [mk({ zzInherited: 1 })]
  for (const k of keys) if (!Object.hasOwn(d, k)) { out.push(mk({ [k]: 1 }), mk({ [k]: 'x' }), mk({ [k]: {} })) }
  class C { constructor () { Object.assign(this, d) } }
  C.prototype.zzProto = 2
  out.push(new C())
  return out
}
let n = 0; const bad = []
for (const dia of ['draft2020-12', 'draft7']) {
  for (const { file: f, cases } of suite.files(dia)) {
    for (const g of cases) {
      const schema = g.schema
      let code, interp
      try { code = new Validator(schema); interp = new Validator(schema, { engine: 'interpreter' }); code.isValidObject({}) } catch { continue }
      if (code.engine() !== 'codegen') continue
      const keys = [...names(schema, new Set())].slice(0, 6)
      for (const t of g.tests) for (const d of variants(t.data, keys)) {
        n++
        const want = interp.validate(d)
        const a = code.isValidObject(d), b = code.validate(d)
        const tag = `${dia}/${f} | ${g.description} | ${JSON.stringify(d)} over ${JSON.stringify(Object.getPrototypeOf(d))}`
        if (a !== want.valid || b.valid !== want.valid) { bad.push(`verdict ${a}/${b.valid}, interpreter ${want.valid}: ${tag}`); continue }
        if (!want.valid && JSON.stringify(b.errors.map((e) => [e.keyword, e.instancePath, e.schemaPath])) !== JSON.stringify(want.errors.map((e) => [e.keyword, e.instancePath, e.schemaPath]))) bad.push(`errors: ${tag}`)
      }
    }
  }
}
assert.ok(n > 2500, `too few variants: ${n}`)
assert.deepStrictEqual(bad.slice(0, 5), [], `${bad.length} of ${n} differ`)
// The checks of a name run before it is asked whether the name is inherited.
// What the document holds must still count: a name a getter takes off as it is
// read, a refused own name after refused inherited ones, and the errors of a
// name before an inherited one.
{
  const aot = require('../build')
  const load = (t) => { const m = { exports: {} }; new Function('module', 'exports', t)(m, m.exports); return m.exports }
  const leaf = { type: 'integer' }
  const deep = { type: 'object', properties: { n: leaf }, required: ['n'], additionalProperties: leaf }
  const schemas = {
    additional: [{ type: 'object', additionalProperties: leaf }, 1, 'x'],
    declared: [{ type: 'object', properties: { q: {} }, additionalProperties: leaf }, 1, 'x'],
    deep: [{ type: 'object', additionalProperties: deep }, { n: 1, m: 2 }, { m: 'x' }],
    patterns: [{ type: 'object', patternProperties: { '^k': leaf, 1: { minimum: 0 } } }, 1, 'x'],
    'patterns and names': [{ type: 'object', propertyNames: { maxLength: 3 }, patternProperties: { '^k': leaf }, additionalProperties: false }, 1, 'x'],
    'patterns and rest': [{ type: 'object', properties: Object.fromEntries(Array.from({ length: 10 }, (_, i) => ['k' + i, {}])), patternProperties: { '^k': leaf }, additionalProperties: leaf }, 1, 'x'],
    array: [{ type: 'object', additionalProperties: { type: 'array', items: { type: 'object', additionalProperties: leaf } } }, [{ a: 1 }], [{ a: 1 }, { b: 'x' }]]
  }
  const own = (o, k, get) => Object.defineProperty(o, k, { enumerable: true, configurable: true, get })
  for (const [name, [schema, good, bad]] of Object.entries(schemas)) {
    const docs = {
      good: [() => ({ k1: good, k2: good }), true],
      bad: [() => ({ k1: good, k2: bad }), false],
      'inherited bad': [() => Object.assign(Object.create({ k3: bad, k4: bad }), { k1: good }), true],
      'own bad, inherited bad': [() => Object.assign(Object.create({ k3: bad }), { k1: bad, k2: good }), false],
      'own bad under an inherited good': [() => Object.assign(Object.create({ k1: good }), { k1: bad }), false],
      'taken off as it is read': [() => own({ k2: good }, 'k1', function () { delete this.k1; return bad }), false],
      'no prototype': [() => Object.assign(Object.create(null), { k1: bad }), false]
    }
    const v = new Validator(schema)
    const m = load(aot.toStandaloneModule(v, { format: 'cjs' }))
    for (const [what, [make, want]] of Object.entries(docs)) {
      const got = [v.isValidObject(make()), v.validate(make()).valid, m.isValid(make()), m.validate(make()).valid]
      assert.deepStrictEqual(got, [want, want, want, want], `${name}: ${what}`)
      const paths = (r) => r.errors.map((e) => e.keyword + e.instancePath)
      // The Validator reads a document the getter has changed a second time.
      if (!want && !what.startsWith('taken off')) assert.deepStrictEqual(paths(m.validate(make())), paths(v.validate(make())), `${name}: ${what}`)
    }
  }
}

// A name put on Object.prototype after the validators are built, enumerable
// and refused by every schema here: no document holds it, so no path counts it.
{
  const aot = require('../build')
  const load = (t) => { const m = { exports: {} }; new Function('module', 'exports', t)(m, m.exports); return m.exports }
  const leaf = { type: 'integer' }
  const map = { type: 'object', additionalProperties: leaf }
  const schemas = [
    [map], [{ ...map, properties: { a: leaf } }], [{ type: 'object', patternProperties: { '^z': leaf } }],
    [{ type: 'object', propertyNames: { maxLength: 2 } }], [{ type: 'object', propertyNames: { not: { const: 'zzz' } } }],
    [{ type: 'object', additionalProperties: map }, { a: { b: 1 } }],
    [{ type: 'object', properties: { a: leaf }, additionalProperties: false }],
    [{ type: 'object', patternProperties: { '^a': leaf }, additionalProperties: false }],
    [{ not: map }, undefined, false], [{ oneOf: [map, { type: 'object', required: ['q'] }] }]
  ].map(([schema, doc = { a: 1 }, want = true]) => {
    const rich = new Validator(schema); const plain = new Validator(schema, { richErrors: false }); const m = load(aot.toStandaloneModule(rich, { format: 'cjs' }))
    const paths = [(d) => rich.isValidObject(d), (d) => rich.validate(d).valid, (d) => plain.validate(d).valid, (d) => m.isValid(d), (d) => m.validate(d).valid]
    for (let i = 0; i < 20; i++) for (const v of [rich, plain]) for (const d of [doc, { a: 'x' }, 1]) { const r = v.validate(d); if (!r.valid) void r.errors }
    return [schema, JSON.stringify(doc), want, paths]
  })
  const got = []
  Object.defineProperty(Object.prototype, 'zzz', { value: 'bad', enumerable: true, configurable: true, writable: true })
  try { for (const [, doc, , paths] of schemas) got.push(paths.map((f) => f(JSON.parse(doc)))) } finally { delete Object.prototype.zzz }
  schemas.forEach(([schema, , want], i) => assert.deepStrictEqual(got[i], [want, want, want, want, want], JSON.stringify(schema)))
}

console.log(`ok: ${n} objects with enumerable prototype keys answer as the interpreter, verdicts and errors`)
