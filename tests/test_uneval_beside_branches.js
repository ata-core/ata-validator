'use strict'

// Two shapes the verdict generator took and answered wrongly, in 1.66.3 too.
// A boolean subschema as the only branch under `unevaluatedProperties` threw
// "_anT is not defined": the program called a function it declares when it
// meets a branch that is an object. And the items a `$ref` evaluates were not
// counted under `unevaluatedItems` where an `anyOf` or `oneOf` stood beside
// the reference, so a valid array was refused.

const assert = require('assert')
const { Validator } = require('..')
const jc = require('../lib/js-compiler.js')

let checked = 0
let uniq = 0
function agree (schema, data, want) {
  const s = () => ({ ...schema, title: 'n' + uniq++ })
  const label = `${JSON.stringify(schema)} on ${JSON.stringify(data)}`
  assert.strictEqual(new Validator(s(), { engine: 'interpreter' }).validate(data).valid, want, `${label}: the interpreted engine`)
  const v = new Validator(s())
  const cg = jc.compileToJSCodegen(s(), null)
  const got = [new Validator(s()).isValidObject(data), v.validate(data).valid, v.isValidObject(data), v.isValidJSON(JSON.stringify(data)), v.validateJSON(JSON.stringify(data)).valid]
  if (cg !== null) got.push(cg(data))
  for (const x of got) { assert.strictEqual(x, want, label); checked++ }
  return cg !== null
}

const taken = []
for (const up of [{}, { type: 'string' }, false]) {
  for (const b of [true, false]) {
    taken.push(agree({ unevaluatedProperties: up, dependentSchemas: { a: b } }, { a: 1 }, up !== false && up.type === undefined && b))
    taken.push(agree({ unevaluatedProperties: up, dependentSchemas: { a: b } }, { b: 'x' }, up !== false))
  }
}
assert.ok(taken.includes(true), 'the generator takes one of them, so the row is asked of its code')
const PAIR = { $defs: { x: { prefixItems: [true] } }, $ref: '#/$defs/x' }
for (const k of ['oneOf', 'anyOf']) {
  assert.ok(agree({ ...PAIR, unevaluatedItems: false, [k]: [true] }, ['a'], true), 'generated')
  agree({ ...PAIR, unevaluatedItems: false, [k]: [true] }, ['a', 'b'], false)
  agree({ ...PAIR, unevaluatedItems: { type: 'null' }, [k]: [true] }, ['a', null], true)
  agree({ ...PAIR, unevaluatedItems: { type: 'null' }, [k]: [true] }, ['a', 1], false)
  agree({ ...PAIR, unevaluatedItems: false, [k]: [{ prefixItems: [true, true] }] }, ['a', 'b'], true)
  agree({ ...PAIR, unevaluatedItems: false, [k]: [{ prefixItems: [true, true] }] }, ['a', 'b', 'c'], false)
}
console.log(`ok: unevaluated* beside a boolean branch and beside a $ref with branches (${checked} answers)`)
