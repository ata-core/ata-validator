'use strict'

// A written module of a schema with a `$ref` to another registered schema
// reports the errors the Validator reports. The error generators were not given
// the other schemas: such a module refused the right documents, and every
// refusal was the one "validation failed" stub. With `order: true` the order is
// the Validator's too, behind the reference as well, in modules and bundles.

const assert = require('node:assert')
const { Validator } = require('..')
const B = require('../build')

const load = (c) => { const m = { exports:{} }; new Function('module','exports','require',c)(m, m.exports, require); return m.exports }
const shared = [
 { $id:'user', type:'object', properties:{ name:{ type:'string', minLength:2, pattern:'^[a-z]' }, mail:{ type:'string', format:'email' }, role:{ enum:['a','b'], default:'a' }, home:{ $ref:'address' } }, required:['name', 'role'], additionalProperties:false },
 { $id:'address', type:'object', definitions:{ zip:{ type:'string', pattern:'^[0-9]{5}$' } }, properties:{ zip:{ $ref:'#/definitions/zip' }, city:{ type:'string', maxLength:4 } }, required:['zip'] },
 { $id:'tree', type:'object', properties:{ v:{ type:'integer' }, kids:{ type:'array', items:{ $ref:'#' } } }, required:['v'] },
 { $id:'pick', anyOf:[{ $ref:'user#' }, { type:'object', properties:{ id:{ type:'integer' } }, required:['id'] }] },
 { $id:'https://e.com/s/common.json', $defs:{ pos:{ type:'integer', minimum:1 }, tag:{ type:'string', pattern:'^t' } } } ]
const S = {
 user:{ type:'object', properties:{ u:{ $ref:'user#' }, n:{ type:'integer' } }, required:['u'] },
 list:{ type:'object', properties:{ us:{ type:'array', items:{ $ref:'user' }, minItems:1 }, zip:{ type:'string', pattern:'^x' } } },
 tree:{ $ref:'tree' }, pick:{ type:'object', properties:{ p:{ $ref:'pick' } } },
 part:{ $id:'https://e.com/s/root.json', type:'object', properties:{ a:{ $ref:'common.json#/$defs/pos' }, t:{ $ref:'common.json#/$defs/tag' } }, required:['a'] },
 deep:{ type:'object', properties:{ z:{ $ref:'address#/definitions/zip' }, h:{ $ref:'address' }, u:{ allOf:[{ $ref:'user' }, { required:['mail'] }] } } },
 message:{ type:'object', properties:{ u:{ $ref:'user' } }, required:['u'], errorMessage:{ required:{ u:'user please' } } } }
const docs = [{}, 5, { u:{} }, { u:{ name:'A', x:1 }, n:'q' }, { u:{ name:'ab', mail:'no', home:{} } }, { u:{ name:'ab', role:'z', home:{ zip:'12', city:'longer' } } }, { us:[] }, { us:[{ name:'x' }, 3, { name:'ok', home:{ zip:'12345' } }], zip:'y' }, { v:1, kids:[{ v:'s', kids:[{}] }] }, { p:{} }, { p:{ id:'x' } }, { p:{ name:'a' } }, { a:0, t:'x' }, { t:'t' }, { z:'1', h:{ city:'abcde' }, u:{ name:'abc' } }]
const key = (r, o) => { const k = r.errors.map((e)=>[e.instancePath, e.keyword, e.schemaPath, e.message, JSON.stringify(e.params), e.code].join('|')); return o ? k.join('\n') : k.sort().join('\n') }

let compared = 0; let refused = 0
for (const [k, s] of Object.entries(S)) for (const vo of [{}, { coerceTypes: 'array', removeAdditional: true }, { useDefaults: true }, { richErrors: false }, { coerceTypes: 'array', removeAdditional: true, useDefaults: true }]) {
  for (const o of [{}, { onePass: true }, { plainErrors: true }, { order: true }, { target: 'node' }]) {
    if (o.plainErrors && vo.richErrors !== false) continue
    const v = new Validator(s, { ...vo, schemas: shared })
    const m = load(B.toStandaloneModule(v, { format: 'cjs', ...o }))
    const inOrder = !!(o.order || o.plainErrors)
    for (const d of docs) {
      const mine = structuredClone(d); const theirs = structuredClone(d)
      const a = m.validate(mine); const b = v.validate(theirs)
      const where = `${k} ${JSON.stringify(vo)} ${JSON.stringify(o)} ${JSON.stringify(d)}`
      assert.strictEqual(a.valid, b.valid, where)
      assert.strictEqual(key(a, inOrder), key(b, inOrder), where)
      assert.deepStrictEqual(mine, theirs, where)
      compared++; if (!a.valid) refused++
    }
  }
}
// The same in a bundle, where the schemas are registered for each other.
{
  const a = { $id: 'a', type: 'object', properties: { u: { $ref: 'user' }, n: { type: 'string' } } }
  // Without the document that holds definitions only: it has no check to write.
  const checked = shared.filter((x) => !x.$defs)
  const v = new Validator(a, { schemas: shared })
  const f = load(B.bundleStandalone([a, ...checked], { format: 'cjs', order: true }))[0]
  for (const d of docs) assert.strictEqual(key(f(d), true), key(v.validate(d), true), 'bundle ' + JSON.stringify(d))
}
// A default in the other document fills a property that document requires.
{
  const v = new Validator(S.user, { schemas: shared, useDefaults: true })
  for (const o of [{}, { onePass: true }, { order: true }]) {
    const d = { u: { name: 'ab' } }
    assert.strictEqual(load(B.toStandaloneModule(v, { format: 'cjs', ...o })).validate(d).valid, v.validate({ u: { name: 'ab' } }).valid)
    assert.strictEqual(d.u.role, 'a')
  }
}
// Registered and not referred to: the module is the one without it.
{
  const s = { type: 'object', properties: { a: { anyOf: [{ type: 'string', minLength: 2 }, { type: 'integer' }] }, b: { type: 'array', items: { type: 'integer' } } } }
  for (const o of [{}, { onePass: true }, { plainErrors: true }, { order: true }]) {
    assert.strictEqual(B.toStandaloneModule(new Validator(s, { schemas: shared }), o), B.toStandaloneModule(new Validator(s), o), JSON.stringify(o))
  }
}
assert.ok(refused > compared / 3, 'too few refusals to tell')
console.log(`ok: ${compared} answers of modules whose schema names another are the Validator's, ${refused} of them refusals`)
