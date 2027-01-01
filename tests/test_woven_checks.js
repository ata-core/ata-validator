'use strict'

// An extension (_extendChecks) may say where in the schema its checks belong,
// and the verdict generator writes them into its walk. Where it cannot show
// that every one was written, the extension's own check has to run instead.
const assert = require('assert')
const { Validator } = require('..')

const text = (v) => `if(${v}===13)return false`
const source = (v) => Function.prototype.toString.call(v.isValidObject)
// `pick` finds the places in the schema as the validator holds it.
function extended (schema, pick, other) {
  let walks = 0
  const check = (d) => { walks++; return !JSON.stringify(d).includes('13') }
  const v = new Validator(schema)
  v._extendChecks(() => {
    const root = v._schemaObj
    check.woven = { held: true, schema: other || root, root, names: ['_xt0'], values: [Date], nodes: new Map(pick(root).map((n) => [n, text])) }
    return { check, errors: (d) => check(d) ? null : [{ keyword: 'x', instancePath: '', schemaPath: '', params: {}, message: 'no 13' }] }
  })
  return { v, walks: () => walks }
}
const schemaOf = () => ({ type: 'object', properties: { n: { type: 'integer' }, l: { type: 'array', items: { type: 'integer', maximum: 99 } } }, required: ['n', 'l'] })
const both = (s) => [s.properties.n, s.properties.l.items]
const DOCS = [[{ n: 1, l: [2] }, true], [{ n: 13, l: [] }, false], [{ n: 1, l: [2, 13] }, false], [{ n: 'x', l: [] }, false], [{ l: [13] }, false]]
function answers (v, label) {
  for (let i = 0; i < 3; i++) {
    for (const [d, want] of DOCS) {
      assert.strictEqual(v.isValidObject(d), want, label)
      const r = v.validate(d)
      assert.strictEqual(r.valid, want, label)
      if (!want) assert.ok(r.errors.length > 0, label)
    }
  }
}

let blocked = false
try { new Function('return 1')() } catch { blocked = true }

// Written in: an accepted document is not walked again. A second validator of
// the same text has nodes of its own.
for (let i = 0; i < 2; i++) {
  const { v, walks } = extended(schemaOf(), both)
  answers(v, 'written in')
  if (!blocked) {
    assert.ok(source(v).includes('===13'), source(v))
    const before = walks()
    for (let k = 0; k < 5; k++) { v.isValidObject(DOCS[0][0]); v.validate(DOCS[0][0]) }
    assert.strictEqual(walks(), before)
  }
}
// A node the walk does not come to: one that is not in the schema, and one only
// an unused definition holds.
for (const label of ['foreign', 'unused definition']) {
  const s = { ...schemaOf(), $defs: { u: { type: 'string' } } }
  const { v, walks } = extended(s, (r) => [...both(r), label === 'foreign' ? { type: 'integer' } : r.$defs.u])
  answers(v, label)
  assert.ok(!source(v).includes('===13'), label)
  const before = walks()
  v.isValidObject(DOCS[0][0])
  assert.strictEqual(walks(), before + 1, label)
}
// One read for another schema object, and one beside a second extension.
{
  const { v } = extended(schemaOf(), both, { type: 'object' })
  answers(v, 'another schema')
  assert.ok(!source(v).includes('===13'))
  const two = extended(schemaOf(), both).v
  const more = (d) => d.n !== 14
  two._extendChecks(() => ({ check: more, errors: (d) => more(d) ? null : [{ keyword: 'y', instancePath: '/n', schemaPath: '', params: {}, message: 'no 14' }] }))
  answers(two, 'two extensions')
  assert.strictEqual(two.isValidObject({ n: 14, l: [] }), false)
  assert.strictEqual(two.validate({ n: 14, l: [] }).valid, false)
  assert.strictEqual(two.isValidObject({ n: 14, l: [13] }), false)
}
// The text an extension writes holds names of the schema. One that does not
// write them through the function it is given is not written in: its check
// walks the document by itself.
for (const held of [true, undefined]) {
  const name = [...'"];globalThis.ran=1;const _q=d["'].map((c) => String.fromCharCode(0x80 + ((c.charCodeAt(0) + 32) & 0x7f))).join('')
  const v = new Validator({ type: 'object', properties: { [name]: {}, '\u00e9': {} } })
  let walks = 0
  const check = (d) => { walks++; return d[name] !== 13 && d['\u00e9'] !== 13 }
  v._extendChecks(() => {
    const root = v._schemaObj
    const line = (d, text = JSON.stringify) => [name, '\u00e9'].map((k) => `if(${d}[${text(k)}]===13)return false`).join('\n')
    check.woven = { held, schema: root, root, names: [], values: [], nodes: new Map([[root, line]]) }
    return { check, errors: (d) => check(d) ? null : [{ keyword: 'x', instancePath: '', schemaPath: '', params: {}, message: 'no 13' }] }
  })
  for (const [d, want] of [[{}, true], [{ [name]: 13 }, false], [{ '\u00e9': 13 }, false], [{ [name]: 1 }, true]]) {
    assert.strictEqual(v.isValidObject(d), want)
    assert.strictEqual(v.validate(d).valid, want)
  }
  assert.strictEqual(globalThis.ran, undefined)
  if (!blocked) assert.strictEqual(walks === 0, held === true, `${walks} walks`)
}

console.log('ok: checks an extension places in the schema are written into the verdict, or run by themselves')
