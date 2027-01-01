'use strict'
// The error generators name what they hold by a prefix and a running number
// (`_iq3`, `_c12`), beside helpers with fixed names in the same function
// (`_ip4`, the IPv4 check) and inline format checks that declare locals of
// their own (`_h1`, `_h2`, `_i2`). Two of those met:
//
//   { "items": { "type": "array", "items": { "type": "array", "items": { "type": "string", "format": "ipv4" } } } }
//     on [[["256.1.1.1"]]]: the path of a refused item was kept in `_ip<n>`,
//     and the fourth one was `_ip4`. validate() and validateJSON() threw
//     "_ip4.test is not a function".
//   { "properties": { "k4": { "properties": { "k2": { "properties": { "k2": { "format": "time" } } } } } }, "required": ["k4"] }
//     on {"k4":{"k2":{"k2":"a"}}}: the string was read as `_h2["k2"]["k2"]`
//     inside a check that declares `_h2` for the second digit of the hour.
//     "Cannot access '_h2' before initialization".
//
// The path now has a prefix no helper uses, and a check whose locals are
// named by the value it reads, or by the statement that records its error,
// is given that value under another name and records the error outside its
// own scope. The sweep below puts every built-in format under every nesting
// of objects and arrays up to six deep, alone and inside an anyOf, with
// siblings before it so the running numbers move, and asks every method for
// a valid and an invalid string: none may throw, and the error names the
// place.
const assert = require('node:assert')
const { Validator } = require('..')

// The two reports.
{
  const v = new Validator({ items: { type: 'array', items: { type: 'array', items: { type: 'string', format: 'ipv4' } } } })
  const r = v.validate([[['256.1.1.1']]])
  assert.strictEqual(r.valid, false)
  assert.strictEqual(r.errors.length, 1)
  assert.strictEqual(r.errors[0].instancePath, '/0/0/0')
  assert.strictEqual(v.validateJSON('[[["256.1.1.1"]]]').errors[0].keyword, 'format')
  assert.strictEqual(v.validate([[['1.2.3.4']]]).valid, true)
}
{
  const v = new Validator({ type: 'object', properties: { k4: { properties: { k2: { properties: { k2: { format: 'time' } } } } } }, required: ['k4'] })
  const r = v.validate({ k4: { k2: { k2: 'a' } } })
  assert.strictEqual(r.valid, false)
  assert.strictEqual(r.errors[0].instancePath, '/k4/k2/k2')
  assert.strictEqual(v.validateJSON('{"k4":{"k2":{"k2":"12:00:00Z"}}}').valid, true)
}

const FORMATS = {
  email: ['a@b.co', 'x'], 'idn-email': ['a@b.co', 'x'], date: ['2024-01-01', '2024-13-01'], 'date-time': ['2024-01-01T00:00:00Z', 'soon'], time: ['12:00:00Z', 'a'],
  duration: ['P1D', 'x'], uri: ['http://a.b/c', 'a b'], 'uri-reference': ['a/b', 'a b'], iri: ['http://a.b/c', 'a b'], 'iri-reference': ['a/b', 'a b'],
  'uri-template': ['a{b}', 'a{'], uuid: ['123e4567-e89b-12d3-a456-426614174000', 'x'], ipv4: ['1.2.3.4', '256.1.1.1'], ipv6: ['::1', 'zz'],
  hostname: ['a.b', '-a'], 'idn-hostname': ['a.b', '-a'], 'json-pointer': ['/a', 'a'], 'relative-json-pointer': ['0/a', 'x'], regex: ['a+', '('],
}
// Property names an inline check also uses for a local, so the name is in the path.
const NAMES = ['_h2', '_i2', '_n', '_c', 'k2', '_e']
const shapes = []
for (let depth = 1; depth <= 6; depth++) for (let bits = 0; bits < 1 << depth; bits++) shapes.push(Array.from({ length: depth }, (_, i) => (bits >> i & 1 ? 'a' : 'o')).join(''))

function build (shape, leaf, siblings) {
  let schema = leaf; let path = ''
  const wrap = []
  for (let i = shape.length - 1; i >= 0; i--) {
    if (shape[i] === 'a') { schema = { type: 'array', items: schema }; wrap.unshift((d) => [d]); path = '/0' + path }
    else {
      const name = NAMES[i % NAMES.length]
      const properties = {}
      for (let s = 0; s < siblings; s++) properties['s' + s] = { type: 'string', minLength: 1 }
      properties[name] = schema
      schema = { type: 'object', properties, required: [name] }
      wrap.unshift((d) => { const o = {}; for (let s = 0; s < siblings; s++) o['s' + s] = 'x'; o[name] = d; return o })
      path = '/' + name + path
    }
  }
  return { schema, path, doc: (value) => wrap.reduceRight((d, f) => f(d), value) }
}

let asked = 0; let schemas = 0
for (const [format, [good, bad]] of Object.entries(FORMATS)) {
  for (const shape of shapes) {
    const siblings = shape.length % 3
    const b = build(shape, { type: 'string', format }, siblings)
    for (const inBranch of [false, true]) {
      const schema = inBranch ? { anyOf: [b.schema, { type: 'null' }] } : b.schema
      const label = `format ${format} under ${shape}${inBranch ? ' in anyOf' : ''}`
      const v = new Validator(schema)
      schemas++
      for (const [value, want] of [[good, true], [bad, false]]) {
        const d = b.doc(value)
        const r = v.validate(d)
        assert.strictEqual(r.valid, want, `validate, ${label}, ${value}`)
        if (!want) {
          assert.ok(r.errors.length >= 1, `errors, ${label}`)
          if (!inBranch) { assert.strictEqual(r.errors[0].keyword, 'format', label); assert.strictEqual(r.errors[0].instancePath, b.path, label) }
        }
        const t = v.validateJSON(JSON.stringify(d))
        assert.strictEqual(t.valid, want, `validateJSON, ${label}, ${value}`)
        if (!want) assert.ok(t.errors.length >= 1, `validateJSON errors, ${label}`)
        assert.strictEqual(v.isValidObject(d), want, `isValidObject, ${label}, ${value}`)
        assert.strictEqual(v.isValidJSON(JSON.stringify(d)), want, `isValidJSON, ${label}, ${value}`)
        asked += 4
      }
    }
  }
}
console.log(`ok: ${asked} answers, none thrown, for ${Object.keys(FORMATS).length} formats under ${shapes.length} nestings of objects and arrays up to six deep, alone and in an anyOf (${schemas} schemas)`)
