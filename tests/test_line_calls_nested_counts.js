'use strict'

// An object or array with two or more checks of its own (a count, required,
// properties, minItems and maxItems), at the top of the document or nested,
// read by the calls that take lines or long text.
//
// The native text entry (ata::validate) tried a reader of its own before the
// parse. That reader opened the same object once for each check of it (a
// count, required, properties), which the parser it is built on does not
// allow. Built on simdjson 4.5.0 these calls still answered right (the
// tree one commit before the change of parser refuses the document below,
// the tree at it accepts). 5.6.0, which 1.66.4 and 2.0.0-rc.9 are built
// on, starts the second opening where the first stopped, so the checks
// after the first read the wrong place: a nested object reads as empty at
// its parent's closing brace and its properties are never checked, and an
// array with minItems and maxItems can keep the call from returning ([]
// followed by 40 spaces under { minItems: 0, maxItems: 2 }). So
//
//   {"pad":"some long padding text","n":{"x":"notint"}}
//
// was accepted under { properties: { n: { minProperties: 1, properties: { x:
// { type: 'integer' } } } } } by isValidNDJSON, isValidParallel (a batch too
// small to share out) and countValid, and by the addon's own text entries.
// 1.66.3 and 2.0.0-rc.8 refused it. The reader is removed.
//
// The same run found a second, older wrong answer on the other reader, the
// one behind isValid(bytes), isValidPrepadded, batchIsValid, a batch that
// isValidParallel shares out, and isValidJSON and validateJSON given 8,192
// characters or more: a name `required` lists and `properties` does not was
// taken as declared, so { required: ['n'], additionalProperties: false }
// accepted {"n":"<40 characters>"} (a document of 32 bytes or more; countValid
// always reads lines and was right). Present in 1.66.3 and
// 2.0.0-rc.8 as well. A member is now declared only if `properties` names it.
//
// Every entry that reaches that function is held to validate() on JSON.parse
// of the same text: documents under and over 32 bytes and over 8,192
// characters, the nested object first, in the middle and last, one line,
// a few lines and enough lines to be shared out between threads.

const assert = require('assert')
const { Validator } = require('..')
const { nativeLoaded } = require('./_buffer_refusal')

const loaded = nativeLoaded(Validator)
if (loaded !== true) { console.log(`skipped: ${loaded}`); process.exit(0) }

let native = null
try { native = require('../lib/native-load')(); if (typeof native === 'function') native = native() } catch (e) { native = null }
if (native && typeof native.rawBatchValidate !== 'function') native = null

const INNER = [
  { type: 'object', minProperties: 1, properties: { x: { type: 'integer' } } },
  { type: 'object', maxProperties: 5, properties: { x: { type: 'integer' } } },
  { type: 'object', maxProperties: 5, properties: { x: { type: 'integer' } }, additionalProperties: false },
  { type: 'object', minProperties: 1, maxProperties: 3, required: ['x'], properties: { x: { type: 'integer' }, y: { type: 'string', minLength: 2 } } },
  { type: 'object', required: ['x'], properties: { x: { type: 'integer' } } },
  { type: 'object', required: ['x', 'y'], properties: { x: { type: 'integer', minimum: 0 }, y: { type: 'string' } }, additionalProperties: false },
  { type: 'object', minProperties: 2, properties: { x: { type: 'integer' }, y: { type: 'array', minItems: 1, items: { type: 'integer' } } } },
  { type: 'object', properties: { x: { type: 'integer' } } },
  { type: 'object', required: ['x'], additionalProperties: false },
  { type: 'object', minProperties: 1, required: ['o'], additionalProperties: false },
  { type: 'object', required: ['x', 'y'], properties: { y: { type: 'string' } }, additionalProperties: false },
]
const SCHEMAS = []
for (const inner of INNER) {
  SCHEMAS.push({ type: 'object', properties: { n: inner } })
  SCHEMAS.push({ type: 'object', required: ['n'], properties: { pad: { type: 'string' }, n: inner } })
  SCHEMAS.push({ type: 'object', minProperties: 1, properties: { n: inner, z: { type: 'integer' } } })
  SCHEMAS.push({ type: 'array', items: { type: 'object', properties: { n: inner } } })
  SCHEMAS.push({ type: 'object', properties: { o: { type: 'object', maxProperties: 4, properties: { n: inner } } } })
  SCHEMAS.push(inner)
}

const INNER_DOCS = [
  '{"x":"notint"}', '{"x":1}', '{}', '{"x":1,"y":"ab"}', '{"x":1,"y":"a"}', '{"y":"ab"}', '{"evil":1,"x":"notint"}', '{"evil":1,"x":2}',
  '{"x":-1,"y":"s"}', '{"x":1,"y":[]}', '{"x":1,"y":[1,2]}', '{"x":1,"y":["a"]}', '{"a":1,"b":2,"c":3,"d":4,"e":5,"f":6}', '{"x":1.5}', '7', '"text"', 'null', '[]', '{"o":"a"}', '{"o":{"a":"ab","pad":[],"x":[1],"z":1}}', '{"y":"s"}',
]
const PADS = ['', 'p', 'some long padding text', 'x'.repeat(9000)]
const docs = []
for (const d of INNER_DOCS) {
  docs.push(d)
  for (const pad of PADS) {
    docs.push(`{"pad":"${pad}","n":${d}}`)
    docs.push(`{"n":${d},"pad":"${pad}"}`)
    docs.push(`{"pad":"${pad}","n":${d},"z":1}`)
    docs.push(`{"pad":"${pad}","z":"s","n":${d}}`)
    docs.push(`[{"pad":"${pad}","n":${d}}]`)
    docs.push(`[{"n":{"x":1}},{"pad":"${pad}","n":${d}}]`)
    docs.push(`{"pad":"${pad}","o":{"n":${d}}}`)
    docs.push(`{"o":{"q":1,"n":${d}},"pad":"${pad}"}`)
  }
}

let answers = 0, refused = 0, accepted = 0
const wrong = []
const note = (schema, doc, name, got, want) => {
  answers++
  if (got !== want && wrong.length < 12) wrong.push(`${name} gave ${JSON.stringify(got)}, not ${want}, for ${doc.length > 120 ? doc.slice(0, 60) + ' ... ' + doc.slice(-50) : doc} under ${JSON.stringify(schema)}`)
}

for (const schema of SCHEMAS) {
  const v = new Validator(schema)
  const want = docs.map((d) => v.validate(JSON.parse(d)).valid)
  const bufs = docs.map((d) => Buffer.from(d))
  let slot = -1, compiled = null
  if (native) { try { v._ensureNative(); slot = v._fastSlot; compiled = v._compiled } catch (e) { slot = -1 } }

  for (let i = 0; i < docs.length; i++) {
    const d = docs[i], b = bufs[i], w = want[i]
    if (w) accepted++; else refused++
    note(schema, d, 'isValid(Buffer)', v.isValid(b), w)
    { const p = Buffer.alloc(b.length + 64); b.copy(p); note(schema, d, 'isValidPrepadded', v.isValidPrepadded(p, b.length), w) }
    note(schema, d, 'isValidJSON(text)', v.isValidJSON(d), w)
    note(schema, d, 'validateJSON(text)', v.validateJSON(d).valid, w)
    note(schema, d, 'validateJSON(bytes)', v.validateJSON(b).valid, w)
    note(schema, d, 'isValidNDJSON, one line', v.isValidNDJSON(b)[0], w)
    note(schema, d, 'isValidParallel, one line', v.isValidParallel(b)[0], w)
    note(schema, d, 'countValid, one line', v.countValid(b) === 1, w)
    note(schema, d, 'batchIsValid', v.batchIsValid([b]) === 1, w)
    if (d.length < 200) {
      // Enough lines that the parallel calls share them out between threads.
      const many = Buffer.from((d + '\n').repeat(96))
      const par = v.isValidParallel(many)
      note(schema, d, 'isValidParallel, 96 lines', par.length === 96 && par.every((x) => x === w), true)
      note(schema, d, 'countValid, 96 lines', v.countValid(many), w ? 96 : 0)
      const nd = v.isValidNDJSON(many)
      note(schema, d, 'isValidNDJSON, 96 lines', nd.length === 96 && nd.every((x) => x === w), true)
    }
    if (slot >= 0) {
      // The addon's own entries, as a caller of the native module meets them.
      // None of these documents repeats a name, so none is left to the JS path.
      note(schema, d, 'rawBatchValidate(bytes)', native.rawBatchValidate(slot, [b])[0], w)
      note(schema, d, 'rawBatchValidate(text)', native.rawBatchValidate(slot, [d])[0], w)
      note(schema, d, 'rawParallelCount, one line', native.rawParallelCount(slot, b) === 1, w)
      note(schema, d, 'rawNDJSONValidate, one line', native.rawNDJSONValidate(slot, b)[0], w)
      note(schema, d, 'rawParallelValidate, one line', native.rawParallelValidate(slot, b)[0], w)
      if (compiled) {
        note(schema, d, 'CompiledSchema.validateJSON(text)', compiled.validateJSON(d).valid, w)
        note(schema, d, 'CompiledSchema.validateJSON(bytes)', compiled.validateJSON(b).valid, w)
        note(schema, d, 'CompiledSchema.isValidJSON(text)', compiled.isValidJSON(d), w)
        note(schema, d, 'CompiledSchema.isValidJSON(bytes)', compiled.isValidJSON(b), w)
      }
    }
  }
  // A few lines, one of them refused, where the batch is too small to share out.
  const good = docs[want.indexOf(true)], bad = docs[want.indexOf(false)]
  if (good !== undefined && bad !== undefined) {
    const three = Buffer.from(`${good}\n${bad}\n${good}\n`)
    assert.deepStrictEqual(v.isValidNDJSON(three), [true, false, true], JSON.stringify(schema))
    assert.deepStrictEqual(v.isValidParallel(three), [true, false, true], JSON.stringify(schema))
    assert.strictEqual(v.countValid(three), 2, JSON.stringify(schema))
    answers += 3
  }
}

assert.strictEqual(wrong.length, 0, '\n' + wrong.join('\n'))

// The document of the report, by hand.
{
  const schema = { type: 'object', properties: { n: { type: 'object', minProperties: 1, properties: { x: { type: 'integer' } } } } }
  const doc = '{"pad":"some long padding text","n":{"x":"notint"}}'
  const v = new Validator(schema)
  assert.strictEqual(v.validate(JSON.parse(doc)).valid, false)
  assert.deepStrictEqual(v.isValidNDJSON(Buffer.from(doc + '\n' + doc + '\n')), [false, false])
  assert.deepStrictEqual(v.isValidParallel(Buffer.from(doc + '\n' + doc + '\n')), [false, false])
  assert.strictEqual(v.countValid(Buffer.from(doc + '\n' + doc + '\n')), 0)
  const long = `{"pad":"${'x'.repeat(9000)}","n":{"x":"notint"}}`
  assert.strictEqual(v.validateJSON(long).valid, false)
  assert.strictEqual(v.isValidJSON(long), false)
}

// The second report, by hand.
{
  const v = new Validator({ type: 'object', required: ['n'], additionalProperties: false })
  const doc = '{"n":{"o":{"a":"ab","pad":[],"x":[1],"z":1}}}'
  assert.strictEqual(v.validate(JSON.parse(doc)).valid, false)
  assert.strictEqual(v.isValid(Buffer.from(doc)), false)
  assert.strictEqual(v.batchIsValid([Buffer.from(doc)]), 0)
  assert.strictEqual(v.countValid(Buffer.from((doc + '\n').repeat(96))), 0)
  assert.ok(v.isValidParallel(Buffer.from((doc + '\n').repeat(96))).every((x) => x === false))
  assert.strictEqual(new Validator({ type: 'object', required: ['n'], properties: { n: {} }, additionalProperties: false }).isValid(Buffer.from(doc)), true)
}

// The object at the top of the document, and an array with two bounds. On
// 1.66.4 and 2.0.0-rc.9 the first was accepted and the second never returned.
{
  const v = new Validator({ type: 'object', properties: { id: { type: 'number' } }, required: ['id'], maxProperties: 4 })
  const doc = Buffer.from('{"id":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","z":1}')
  assert.deepStrictEqual(v.isValidNDJSON(doc), [false])
  assert.deepStrictEqual(v.isValidParallel(doc), [false])
  assert.strictEqual(v.countValid(doc), 0)
  for (const [schema, text] of [
    [{ type: 'array', minItems: 0, maxItems: 2 }, '[]'],
    [{ type: 'array', minItems: 1, maxItems: 2, items: { type: 'integer' } }, '[1,2]'],
  ]) {
    const a = new Validator(schema)
    const line = Buffer.from(text + ' '.repeat(40))
    assert.deepStrictEqual(a.isValidNDJSON(line), [true])
    assert.deepStrictEqual(a.isValidParallel(line), [true])
    assert.strictEqual(a.countValid(line), 1)
  }
}

console.log(`ok: ${answers} answers of the byte, line, batch and text calls equal validate() for a nested object with a count, required names and properties, ${SCHEMAS.length} schemas, ${docs.length} documents (${refused} refusals, ${accepted} acceptances)${native ? ', the addon\'s own entries among them' : ''}`)
