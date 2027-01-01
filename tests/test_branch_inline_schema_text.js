'use strict'
// A branch of anyOf or oneOf that calls the recursive entry is written in
// place: its `return false` becomes a break out of a labelled block and its
// parameter (`_av`, `_ov`) becomes a local of that block. The rewrite ran over
// the whole text of the branch, the property names and values of the schema
// in its literals included:
//
//   { "anyOf": [ { "type": "array" },
//                { "type": "object", "properties": { "a": { "$ref": "#" }, "_av": { "type": "string" } } } ] }
//     on {"_av":1}: the read of `_av` became a read of the local's name, so
//     the property was never asked about and the document was accepted by
//     validate(), isValidObject() and isValidJSON(). The same with oneOf and
//     `_ov`, and with a property called `return false`.
//   The same schema with "required": ["return false"], with an enum member
//     "_av" or a const "return false" refused a document that holds.
//
// The names and values of the schema are not in the code the rewrite reads:
// they are written in an alphabet of their own and turned back after it
// (lib/schema-text.js). Every case is asked of every method,
// cold and past the tier switch, and compared with the interpreted engine.
const assert = require('node:assert')
const { Validator } = require('..')

const rec = (of, extra) => ({ [of]: [{ type: 'array' }, { type: 'object', properties: { a: { $ref: '#' } }, ...extra }] })
const withProps = (of, props, more) => { const s = rec(of, more); Object.assign(s[of][1].properties, props); return s }

const CASES = []
const WORDS = ['_av', '_ov', 'return false', 'return true', 'break _al1_1', '_ai1_1', '_oj1_1', 'x return false y', 'function', 'this', 'arguments', '=>', 'return 1']
for (const of of ['anyOf', 'oneOf']) {
  for (const w of WORDS) {
    CASES.push([withProps(of, { [w]: { type: 'string' } }), [{ [w]: 1 }, { [w]: 's' }, { a: { [w]: 1 } }, { a: { a: { [w]: 's' } } }, []]])
    CASES.push([rec(of, { required: [w] }), [{ [w]: 1 }, {}, { a: {} }, { a: { [w]: 0 }, [w]: 0 }]])
    CASES.push([withProps(of, { k: { enum: [w] } }), [{ k: w }, { k: 'no' }, { a: { k: w } }, { a: { k: 1 } }]])
    CASES.push([withProps(of, { k: { const: w } }), [{ k: w }, { k: 'no' }, { a: { k: w } }]])
    CASES.push([withProps(of, { k: { type: 'string', pattern: '^' + w.replace(/[=>]/g, '.') + '$' } }), [{ k: w }, { k: 'no' }]])
    CASES.push([rec(of, { patternProperties: { ['^' + w.replace(/[=>]/g, '.')]: { type: 'integer' } } }), [{ [w]: 1 }, { [w]: 's' }]])
    CASES.push([rec(of, { dependentRequired: { [w]: ['a'] } }), [{ [w]: 1 }, { [w]: 1, a: [] }]])
  }
}

// The reports, by their verdicts.
{
  const s = { anyOf: [{ type: 'array' }, { type: 'object', properties: { a: { $ref: '#' }, _av: { type: 'string' } } }] }
  const v = new Validator(s)
  assert.strictEqual(v.validate({ _av: 1 }).valid, false)
  assert.strictEqual(v.isValidObject({ _av: 1 }), false)
  assert.strictEqual(v.isValidJSON('{"_av":1}'), false)
  assert.strictEqual(v.validate({ _av: 's' }).valid, true)
  const o = new Validator({ oneOf: [{ type: 'array' }, { type: 'object', properties: { a: { $ref: '#' }, _ov: { type: 'string' } } }] })
  assert.strictEqual(o.validate({ _ov: 1 }).valid, false)
  const r = new Validator({ anyOf: [{ type: 'array' }, { type: 'object', properties: { a: { $ref: '#' } }, required: ['return false'] }] })
  assert.strictEqual(r.validate({ 'return false': 1 }).valid, true)
  assert.strictEqual(r.validateJSON('{"return false":1}').valid, true)
}

const shape = (r) => JSON.stringify({ valid: r.valid, errors: Array.from(r.errors || [], (e) => [e.keyword, e.instancePath, e.schemaPath, e.message]) })
let asked = 0
for (const [schema, docs] of CASES) {
  const interp = new Validator(schema, { engine: 'interpreter' })
  const cold = new Validator(schema)
  const warm = new Validator(schema)
  const warmVerdict = new Validator(schema)
  const text = new Validator(schema)
  for (let k = 0; k < 70; k++) for (const d of docs) { warm.validate(d); warmVerdict.isValidObject(d) }
  for (const d of docs) {
    const want = interp.validate(d)
    const t = JSON.stringify(d)
    const where = JSON.stringify(schema) + ' on ' + t
    assert.strictEqual(shape(cold.validate(d)), shape(want), 'validate ' + where)
    assert.strictEqual(shape(warm.validate(d)), shape(want), 'validate past the tier switch ' + where)
    assert.strictEqual(shape(text.validateJSON(t)), shape(want), 'validateJSON ' + where)
    assert.strictEqual(new Validator(schema).isValidObject(d), want.valid, 'isValidObject ' + where)
    assert.strictEqual(warmVerdict.isValidObject(d), want.valid, 'isValidObject past the tier switch ' + where)
    assert.strictEqual(new Validator(schema).isValidJSON(t), want.valid, 'isValidJSON ' + where)
    asked += 6
  }
}
console.log(`test_branch_inline_schema_text: ${CASES.length} schemas, ${asked} answers agree with the interpreted engine`)
