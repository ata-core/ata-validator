'use strict'
// An optional name of `properties` that a document inherits is not the
// document's: every entry point answers as for the document without it, whether
// generated code asks before it checks the value or only where it refuses it.
const assert = require('assert')
try { new Function('return 1')() } catch { console.log('skip: code generation is blocked'); process.exit(0) }
const { Validator } = require('../index')
const { toStandaloneModule } = require('../build')

const LEAVES = [
  { type: 'integer' }, { type: 'string', minLength: 2 }, { enum: ['a', 1] }, { const: { a: 1 } }, { type: 'string', format: 'email' },
  { type: 'object', properties: { zz: { type: 'integer' } } }, { type: 'object', required: ['q'] }, { type: 'object', additionalProperties: { type: 'integer' } },
  { type: 'array', items: { type: 'integer' } }, { anyOf: [{ type: 'integer' }, { type: 'boolean' }] }, { not: { type: 'string' } },
  // More refusals than are asked about one by one.
  { type: 'object', properties: Object.fromEntries([...'abcdefgh'].map((k) => [k, { type: 'integer', minimum: 1 }])) }
]
const VALUES = [1, 'x', 'bad', {}, { zz: 's' }, { q: 1 }, [1], ['a'], null, true, { a: 1 }, { a: 'b' }]
const eleven = (l) => Object.fromEntries([['zz', l], ...[...'abcdefghij'].map((k) => [k, { type: 'integer' }])])
const WRAPS = [
  (l) => ({ type: 'object', properties: { zz: l } }),
  (l) => ({ properties: { zz: l } }),
  (l) => ({ type: 'object', properties: { zz: l }, additionalProperties: false }),
  (l) => ({ not: { type: 'object', properties: { zz: l } } }),
  (l) => ({ type: 'object', properties: { b: { type: 'object', properties: { zz: l } } } }),
  // Elements of an array or a map, where generated code asks late.
  (l) => ({ type: 'object', properties: { list: { type: 'array', items: { type: 'object', properties: { zz: l } } } } }),
  (l) => ({ type: 'object', properties: { list: { type: 'array', items: { properties: { zz: l, a: { type: 'integer' } } } } } }),
  (l) => ({ type: 'object', properties: { list: { type: 'array', items: { type: 'object', properties: { zz: l }, additionalProperties: false } } } }),
  (l) => ({ type: 'object', properties: { list: { type: 'array', items: { type: 'object', properties: eleven(l), additionalProperties: false } } } }),
  (l) => ({ type: 'object', properties: { list: { type: 'array', items: { type: 'object', properties: { zz: l, y: { type: 'string' } }, dependentRequired: { zz: ['a'] } } } } }),
  (l) => ({ type: 'object', properties: { list: { type: 'array', items: { type: 'object', properties: { zz: l }, dependentSchemas: { zz: { required: ['a'] } } } } } }),
  (l) => ({ $schema: 'http://json-schema.org/draft-07/schema#', type: 'object', properties: { list: { type: 'array', items: { type: 'object', properties: { zz: l }, dependencies: { zz: ['a'] } } } } }),
  (l) => ({ type: 'object', properties: { list: { type: 'array', items: { type: 'object', properties: { zz: l }, required: ['zz'] } } } }),
  (l) => ({ type: 'object', properties: { list: { not: { type: 'array', items: { type: 'object', properties: { zz: l } } } } } }),
  (l) => ({ type: 'object', properties: { map: { type: 'object', additionalProperties: { type: 'object', properties: { zz: l } } } } }),
  (l) => ({ type: 'object', properties: { map: { type: 'object', patternProperties: { '^x': { type: 'object', properties: { zz: l } } } } } }),
  (l) => ({ type: 'object', properties: { map: { type: 'object', patternProperties: { '^y': { type: 'integer' } }, additionalProperties: { type: 'object', properties: { zz: l } } } } }),
  (l) => ({ type: 'object', properties: { list: { type: 'array', items: { type: 'object', properties: { in: { type: 'object', properties: { zz: l } } } } } } }),
  (l) => ({ oneOf: [{ type: 'object', properties: { zz: l } }, { type: 'object', required: ['zz'] }] }),
  (l) => ({ type: 'object', properties: { zz: l }, unevaluatedProperties: false }),
  (l) => ({ type: 'object', properties: { zz: l }, minProperties: 1 }),
  (l) => ({ type: 'object', properties: eleven(l), additionalProperties: false })
]
const load = (text) => { const m = { exports: {} }; new Function('module', 'exports', text)(m, m.exports); return m.exports }

let cases = 0
for (const wrap of WRAPS) {
  for (const leaf of LEAVES) {
    const schema = wrap(leaf)
    const rich = new Validator(schema)
    const plain = new Validator(schema, { richErrors: false })
    const mod = load(toStandaloneModule(new Validator(schema), { format: 'cjs' }))
    const ordered = load(toStandaloneModule(new Validator(schema), { format: 'cjs', order: true }))
    const paths = [(d) => rich.isValidObject(d), (d) => rich.validate(d).valid, (d) => plain.validate(d).valid, (d) => mod.isValid(d), (d) => mod.validate(d).valid, (d) => ordered.validate(d).valid]
    // Past the first calls, so the generated functions answer.
    for (let i = 0; i < 3; i++) for (const v of VALUES) for (const d of [{ zz: v }, { b: { zz: v }, list: [{ zz: v }], map: { x: { zz: v } } }]) for (const x of [rich, plain]) { const r = x.validate(d); if (!r.valid) void r.errors }
    for (const value of VALUES) {
      for (const from of ['own', 'enumerable', 'hidden', 'class', 'Object.prototype', 'Object.prototype, hidden']) {
        const everywhere = from.startsWith('Object')
        const own = from === 'own'
        const proto = from === 'class' ? class {}.prototype : {}
        if (!everywhere) Object.defineProperty(proto, 'zz', { value, enumerable: from !== 'hidden' })
        // `held` makes the object the value is on, or is inherited by.
        const shape = (held) => ({ b: held(), list: [held(), { in: held() }], map: { x: held() } })
        const document = own || everywhere ? {} : Object.create(proto)
        if (own) document.zz = value
        Object.assign(document, shape(() => own ? { zz: value } : everywhere ? {} : Object.create(proto)))
        const same = own ? { zz: value, ...shape(() => ({ zz: value })) } : shape(() => ({}))
        const want = rich.validate(same).valid
        let got
        if (everywhere) Object.defineProperty(Object.prototype, 'zz', { value, enumerable: from === 'Object.prototype', configurable: true, writable: true })
        try { got = paths.map((f) => f(document)) } finally { if (everywhere) delete Object.prototype.zz }
        cases++
        assert.ok(got.every((g) => g === want), `${JSON.stringify(schema)} ${from} ${JSON.stringify(value)}: ${got}, want ${want}`)
      }
    }
  }
}
console.log(`ok: ${cases} documents with an optional name inherited or their own, six entry points, one answer`)
