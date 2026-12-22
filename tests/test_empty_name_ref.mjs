// `#/` is the pointer to the property named "", not to the document. The
// interpreted engine and the code generator read it as the document, so a
// reference to a schema kept under "" accepted what that schema refuses.
import assert from 'node:assert'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { Validator } = require('..')
const gate = require('../scripts/gate.js')
const compiler = require('../lib/js-compiler')
const v2 = await import('../index.v2.browser.mjs')
const lite = await import('../lite.mjs')
await gate.loadIr()

const S = { type: 'string' }
const CASES = [
  { properties: { a: { $ref: '#/' } }, '': S },
  { properties: { a: { $ref: '#/$defs/' } }, $defs: { '': S } },
  { properties: { a: { $ref: '#//b' } }, '': { b: S } },
  { properties: { a: { $ref: '#/$defs//b' } }, $defs: { '': { b: S } } },
  { properties: { a: { $ref: '#/properties/' }, '': S } },
  { $id: 'https://example.com/s', properties: { a: { $ref: 'https://example.com/s#/' } }, '': S },
]
const DOCS = [[{ a: 'x' }, true], [{ a: 1 }, false], [{ a: {} }, false], [{ a: null }, false], [{}, true]]
let n = 0; const ran = new Set()
for (const schema of CASES) {
  const engines = {
    text: (d) => new Validator(schema).validateJSON(JSON.stringify(d)),
    bytes: (d) => new Validator(schema).isValid(Buffer.from(JSON.stringify(d))),
    'abort early': (d) => new Validator(schema, { abortEarly: true }).validate(d),
    lite: (d) => new lite.Validator(schema).validate(d),
    'ata-validator/v2': (d) => new v2.Validator(schema).validate(d),
  }
  for (const [name, make] of Object.entries({ compileToJSCodegen: () => compiler.compileToJSCodegen(schema), compileToJSCombined: () => compiler.compileToJSCombined(schema, { valid: true, errors: [] }), compileToJSCodegenWithErrors: () => compiler.compileToJSCodegenWithErrors(schema) })) { const f = make(); if (f) engines[name] = f }
  for (const name of Object.keys(gate.PATHS)) { const e = await gate.PATHS[name].build(schema, undefined, name); if (e) engines[name] = (d) => e.validate(d) }
  for (const [name, run] of Object.entries(engines)) for (const [doc, want] of DOCS) {
    const r = run(structuredClone(doc)); n++; ran.add(name)
    assert.strictEqual(typeof r === 'boolean' ? r : r.valid, want, `${name}: ${JSON.stringify(schema)} ${JSON.stringify(doc)}`)
  }
}
gate.cleanup()
assert.ok(ran.size > 30, String(ran.size))

// A schema kept under a name of the author's own. The native walker does not
// look there: it refused { a: 'x' } and, under `not`, accepted { b: 'x' }.
{
  const Foo = { type: 'string' }
  for (const [at, where] of [['#/components/schemas/Foo', { components: { schemas: { Foo } } }], ['#/$defs/x/Foo', { $defs: { x: { Foo } } }], ['#/Foo', { Foo }], ['#/', { '': Foo }]]) {
    const v = new Validator({ properties: { a: { $ref: at }, b: { not: { $ref: at } } }, ...where })
    for (const [doc, want] of [[{ a: 'x' }, true], [{ a: 1 }, false], [{ b: 1 }, true], [{ b: 'x' }, false]]) {
      const bytes = Buffer.from(JSON.stringify(doc)); n++
      assert.deepStrictEqual([v.isValid(bytes), v.isValidObject(doc), v.validateJSON(String(bytes)).valid], [want, want, want], at + ' ' + bytes)
    }
  }
}
// Coercion follows a reference into another document through the same name.
{
  const other = { $id: 'https://example.com/o', '': { properties: { n: { type: 'integer' } } } }
  const v = new Validator({ $ref: 'https://example.com/o#/' }, { coerceTypes: true, schemas: [other] })
  assert.strictEqual(v.validate({ n: '5' }).valid, true); assert.strictEqual(v.validate({ n: 'x' }).valid, false)
}
// The schema an error's path names is found through "": its errorMessage and,
// with verbose, its parentSchema.
{
  const own = { type: 'integer', errorMessage: 'a whole number' }
  const schema = { type: 'object', properties: { '': own } }
  assert.strictEqual(new Validator(schema).validate({ '': 'x' }).errors[0].message, 'a whole number')
  assert.deepStrictEqual(new Validator(schema, { verbose: true }).validate({ '': 'x' }).errors[0].parentSchema, own)
}
console.log(`ok: "#/" is the property named "", ${n} answers on ${ran.size} paths`)
