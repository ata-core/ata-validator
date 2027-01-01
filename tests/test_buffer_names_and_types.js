'use strict'

// Shapes the native byte path answered differently from validate(), held on
// every call that takes bytes, lines or long text.
//
// Most are refusals of documents validate() accepts, by the reader of the
// plan (od_fields and od_exec_plan in src/ata.cpp), which reads a document
// of 32 bytes or more:
//
//  - null under "type": ["object", "null"] with `properties`, or
//    ["array", "null"] with `items`;
//  - 1.5 under "type": ["integer", "number"];
//  - a value that is not an object or an array under a schema with
//    `properties`, `items` or `maxItems` and no `type`;
//  - a name that comes twice, the first value failing and the last passing
//    (JSON.parse keeps the last);
//  - a name `required` lists twice.
//
// The first rows hold an acceptance that was already right here: `required`
// lists a name and `properties` does not, under additionalProperties: false,
// so the member is an additional one and is refused, with the name written
// plainly and with an escape, at the top and nested.
//
// The pattern rows are an acceptance: a pattern with `[]`, `[^]` or
// `[:name:]` in it, which the `u` flag takes and RE2 reads as other classes.
// lib/buffer-gate.js sends such a schema to validate().
//
// Each row is a document of 32 bytes or more, and the text calls get it at
// 8,192 characters or more, which is where they ask the native engine.

const assert = require('assert')
const os = require('os')
const { Validator } = require('..')
const { nativeLoaded } = require('./_buffer_refusal')

const loaded = nativeLoaded(Validator)
if (loaded !== true) { console.log(`skipped: ${loaded}`); process.exit(0) }

let native = null
try { native = require('../lib/native-load')(); if (typeof native === 'function') native = native() } catch (e) { native = null }

const X40 = 'x'.repeat(40)
const SP = ' '.repeat(40)
const closed = { type: 'object', required: ['n'], additionalProperties: false }
const objNull = { type: 'object', properties: { a: { type: ['object', 'null'], properties: { x: { type: 'integer' } } } } }
const arrNull = { type: 'object', properties: { a: { type: ['array', 'null'], items: { type: 'integer' } } } }
const intNum = { type: 'object', properties: { a: { type: ['integer', 'number'] } } }
const pad = { properties: { pad: { type: 'string' } } }

const ROWS = [
  // required alone does not declare a name
  [closed, `{"n":"${X40}"}`],
  [closed, `{"\\u006e":"${X40}"}`],
  [closed, `{"n":1,"n":"${X40}"}`],
  [closed, `{}${SP}`],
  [{ type: 'object', properties: { o: closed } }, `{"o":{"n":"${X40}"}}`],
  [{ type: 'array', items: closed }, `[{"n":"${X40}"}]`],
  [{ type: 'object', required: ['a', 'n'], properties: { a: { type: 'string' } }, additionalProperties: false }, `{"a":"${X40}","n":1}`],
  [{ type: 'object', required: ['a', 'n'], properties: { a: { type: 'string' } }, additionalProperties: false }, `{"n":1,"a":"${X40}"}`],
  [{ type: 'object', required: ['a', 'n'], properties: { a: { type: 'string' }, n: {} }, additionalProperties: false }, `{"a":"${X40}","n":1}`],
  [{ type: 'object', required: ['a_name_longer_than_sixteen_bytes'], additionalProperties: false }, `{"a_name_longer_than_sixteen_bytes":"${X40}"}`],
  // null beside object or array
  [objNull, `{"a":null}${SP}`], [objNull, `{"a":{"x":1}}${SP}`], [objNull, `{"a":{"x":"s"}}${SP}`], [objNull, `{"a":"text"}${SP}`], [objNull, `{"a":[]}${SP}`],
  [arrNull, `{"a":null}${SP}`], [arrNull, `{"a":[1,2]}${SP}`], [arrNull, `{"a":[1,"s"]}${SP}`], [arrNull, `{"a":{}}${SP}`],
  // integer beside number
  [intNum, `{"a":1.5}${SP}`], [intNum, `{"a":2}${SP}`], [intNum, `{"a":"s"}${SP}`], [intNum, `{"a":null}${SP}`],
  [{ type: ['integer', 'number'] }, `${SP}1.5`], [{ type: 'array', items: { type: ['integer', 'number'] } }, `[1,1.5,2e0]${SP}`],
  // an object or array keyword without a type
  [{ properties: { b: { maxItems: 1 } } }, `{"b":null}${SP}`], [{ properties: { b: { maxItems: 1 } } }, `{"b":[1,2]}${SP}`], [{ properties: { b: { maxItems: 1 } } }, `{"b":"s"}${SP}`],
  [{ properties: { b: { properties: { x: { type: 'integer' } } } } }, `{"b":"text"}${SP}`], [{ properties: { b: { properties: { x: { type: 'integer' } } } } }, `{"b":{"x":"s"}}${SP}`],
  [{ properties: { b: { items: { type: 'integer' } } } }, `{"b":7}${SP}`], [{ properties: { b: { items: { type: 'integer' } } } }, `{"b":["s"]}${SP}`],
  [{ properties: { b: { type: 'integer' } } }, `${SP}"text"`], [{ items: { type: 'integer' } }, `${SP}{"a":"s"}`],
  // a name twice
  [pad, `{"pad":{},"pad":"a"}${SP}`], [pad, `{"pad":"a","pad":{}}${SP}`], [pad, `{"pad":1,"x":2,"pad":"a"}${SP}`], [pad, `{"pad":1,"pad":2,"pad":"a"}${SP}`], [pad, `{"pad":1,"pad":"a","pad":2}${SP}`],
  [{ type: 'object', properties: { pad: { type: 'string' } } }, `{"pad":1,"pad":"a"}${SP}`],
  [{ type: 'object', properties: { o: { type: 'object', properties: { pad: { type: 'string' } } } } }, `{"o":{"pad":1,"pad":"a"}}${SP}`],
  [{ type: 'object', properties: { o: { type: 'object', properties: { pad: { type: 'string' } } } } }, `{"o":{"pad":1},"o":{"pad":"a"}}${SP}`],
  [{ type: 'object', properties: { o: { type: 'object', properties: { pad: { type: 'string' } } } } }, `{"o":{"pad":"a"},"o":{"pad":1}}${SP}`],
  [{ type: 'object', properties: { pad: { type: 'string' } } }, `{"\\u0070ad":1,"pad":"a"}${SP}`],
  [{ type: 'object', properties: { pad: { type: 'string' } } }, `{"pad":"a","\\u0070ad":1}${SP}`],
  // a class RE2 reads differently from ECMA-262 goes through validate()
  [{ type: 'string', pattern: '^[[:digit:][]$' }, `"8"${SP}`], [{ type: 'string', pattern: '^[[:digit:][]$' }, `"["${SP}`],
  [{ type: 'object', properties: { a: { type: 'string', pattern: '[^]z[^a-z0-91]' } } }, `{"a":"{"}${SP}`], [{ type: 'object', properties: { a: { type: 'string', pattern: '[^]z[^a-z0-91]' } } }, `{"a":"1z!"}${SP}`],
  [{ type: 'array', items: { type: 'string', pattern: '[^a[:alpha:][]' } }, `["\\t"]${SP}`], [{ type: 'array', items: { type: 'string', pattern: '^a[]$' } }, `["a"]${SP}`],
  // a name twice in required
  [{ type: 'object', required: ['a', 'a'] }, `{"a":1}${SP}`], [{ type: 'object', required: ['a', 'a'] }, `{"b":1}${SP}`],
  [{ type: 'object', required: ['a', 'b', 'a'], properties: { a: { type: 'integer' } } }, `{"a":1,"b":2}${SP}`],
  [{ type: 'object', required: ['a', 'b', 'a'], properties: { a: { type: 'integer' } } }, `{"a":1}${SP}`],
  [{ type: 'object', required: ['a', 'b', 'a', 'b'], properties: { a: { type: 'integer' } } }, `{"b":2,"a":1}${SP}`],
  [{ type: 'object', required: ['a', 'a'], additionalProperties: false }, `{"a":1}${SP}`],
]

const SHARED = Math.max(64, os.availableParallelism() * 4)
let answers = 0; let accepted = 0; let refused = 0
for (const [schema, doc] of ROWS) {
  const routed = JSON.stringify(schema).includes('"pattern"')
  const want = new Validator(JSON.parse(JSON.stringify(schema))).validate(JSON.parse(doc)).valid
  want ? accepted++ : refused++
  const v = new Validator(schema)
  const b = Buffer.from(doc)
  const where = `${JSON.stringify(schema)} with ${doc.trim()}`
  const is = (name, got) => { answers++; assert.strictEqual(got, want, `${name}: ${where}`) }
  is('isValid(buffer)', v.isValid(b))
  is('isValid(Uint8Array)', v.isValid(new Uint8Array(b)))
  is('isValidPrepadded', v.isValidPrepadded(Buffer.concat([b, Buffer.alloc(64)]), b.length))
  is('batchIsValid', v.batchIsValid([b, b, b]) === 3 ? true : v.batchIsValid([b, b, b]) === 0 ? false : 'mixed')
  const two = Buffer.from(doc + '\n' + doc)
  for (const x of v.isValidNDJSON(two)) is('isValidNDJSON', x)
  is('countValid', v.countValid(two) === 2 ? true : v.countValid(two) === 0 ? false : 'mixed')
  for (const x of v.isValidParallel(two)) is('isValidParallel, two lines', x)
  const shared = v.isValidParallel(Buffer.from(Array(SHARED).fill(doc).join('\n')))
  assert.strictEqual(shared.length, SHARED)
  for (const x of shared) is('isValidParallel, shared out', x)
  const big = doc + ' '.repeat(8200)
  is('isValidJSON, 8,192 characters or more', v.isValidJSON(big))
  is('validateJSON, 8,192 characters or more', v.validateJSON(big).valid)
  is('isValidJSON', v.isValidJSON(doc))
  is('validateJSON', v.validateJSON(doc).valid)
  // The addon's own text entry (ata::validate) has no JS path behind it and
  // answers a repeated name itself, from the last value of each name. The
  // pattern rows are not asked of it: it is the engine those are kept from.
  if (!routed && native && typeof native.CompiledSchema === 'function') {
    is('CompiledSchema.validateJSON', new native.CompiledSchema(JSON.stringify(schema)).validateJSON(doc).valid)
  }
}

// A mark no caller read. The native engine marks a document it leaves to the
// JS path, and the calls above read the mark. The addon's own text methods
// do not, so the mark stayed set on the thread, and the older reader (the one
// a count keyword selects) took a set mark to mean this document was already
// left to JS and returned its refusal without counting it. Every later
// document with a name twice, first failing and last passing, was then
// refused by isValid(buffer) and batchIsValid() until the process ended.
if (native && typeof native.CompiledSchema === 'function') {
  const schema = { type: 'object', minProperties: 0, properties: { x: { type: 'integer', maximum: 5 } }, required: ['x'] }
  const doc = Buffer.from('{"x":6,"y":"some long padding text","x":1}')
  const v = new Validator(schema)
  assert.strictEqual(v.isValid(doc), true)
  for (let round = 0; round < 3; round++) {
    new native.CompiledSchema(JSON.stringify(schema)).validateJSON(doc.toString())
    assert.strictEqual(v.isValid(doc), true, 'isValid(buffer) after a text call of the addon that marked')
    assert.strictEqual(v.batchIsValid([doc, doc]), 2, 'batchIsValid after a text call of the addon that marked')
    assert.strictEqual(v.isValidJSON(doc.toString() + ' '.repeat(8200)), true)
    assert.strictEqual(v.isValid(Buffer.from('{"x":1,"y":"some long padding text","x":6}')), false)
    answers += 4
  }
}

// Lines of several kinds in one batch that isValidParallel() shares out over
// threads. Each line is answered as validate() answers its own document,
// whatever its neighbours were: a line left to the JS path, a line refused
// outright and a line that is not JSON sit next to lines the reader accepts.
{
  const schema = {
    type: 'object',
    properties: {
      a: { type: 'string' },
      b: { type: ['integer', 'number'] },
      n: { type: ['object', 'null'], properties: { x: { type: 'integer' } } },
      k: { enum: [9007199254740992] },
      m: { type: 'number' },
    },
    required: ['a', 'a'],
  }
  const kinds = [
    `{"a":"s","b":1.5,"n":null,"pad":"${X40}"}`,
    `{"a":1,"a":"s","pad":"${X40}"}`,
    `{"a":"s","a":1,"pad":"${X40}"}`,
    `{"a":"s","k":9007199254740993,"pad":"${X40}"}`,
    `{"a":"s","m":1${'0'.repeat(400)}}`,
    `{"a":"s","b":"no","pad":"${X40}"}`,
    `{"a":"s","n":{"x":1.5},"pad":"${X40}"}`,
    `{"a":"s","pad":"${X40}"`,
    `{"b":2,"n":{"x":1},"pad":"${X40}"}`,
    `{"a":"s","m":1${'0'.repeat(308)}}`,
  ]
  const oracle = new Validator(JSON.parse(JSON.stringify(schema)))
  const wants = kinds.map((t) => { let d; try { d = JSON.parse(t) } catch (e) { return false } return oracle.validate(d).valid })
  assert.strictEqual(wants.filter(Boolean).length, 4)
  const v = new Validator(schema)
  const n = SHARED * 4
  // 7 is coprime with the number of kinds, so every kind meets every other.
  const order = Array.from({ length: n }, (_, i) => (i * 7 + (i >> 3)) % kinds.length)
  const nd = Buffer.from(order.map((k) => kinds[k]).join('\n'))
  for (const [name, got] of [['isValidParallel', v.isValidParallel(nd)], ['isValidNDJSON', v.isValidNDJSON(nd)]]) {
    assert.strictEqual(got.length, n, name)
    for (let i = 0; i < n; i++) { answers++; assert.strictEqual(got[i], wants[order[i]], `${name}, mixed lines, line ${i}: ${kinds[order[i]].slice(0, 60)}`) }
  }
  assert.strictEqual(v.countValid(nd), order.filter((k) => wants[k]).length, 'countValid, mixed lines')
  answers++
}
assert.ok(accepted >= 20 && refused >= 20)
console.log(`ok: ${answers} answers of the byte, line, batch and text calls equal validate() on ${ROWS.length} rows (${accepted} accepted, ${refused} refused)`)
