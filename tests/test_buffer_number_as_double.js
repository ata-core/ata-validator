'use strict'

// A number in a document is the double JSON.parse makes of it, and that is
// what validate() compares with an enum member, a const and a bound. The
// native plan kept an enum's whole members as 64-bit integers and compared a
// document's integer with them digit for digit, so under
// {"enum": [9007199254740992]} isValid(Buffer.from('9007199254740993')) was
// false where validate(9007199254740993) is true: the two are one double.
// The plan now keeps each member as its double and compares doubles on all
// three of its routes (the walk over the tokens, the reader of the plan and
// its integer read of a property).
//
// Held here to validate() on every byte and text entry: integers at and past
// 2^53, 2^63 and 2^64, their negatives and their written forms, against
// enum, const, the bounds, multipleOf and uniqueItems, as a document of
// their own, in an array and in a property, under 32 bytes and over. Run
// with the native engine where one is built and again without it.

const assert = require('node:assert')
const cp = require('node:child_process')

if (process.argv[2] !== 'run') {
  for (const env of [{}, { ATA_NO_NATIVE: '1' }]) {
    const r = cp.spawnSync(process.execPath, [__filename, 'run'], { encoding: 'utf8', timeout: 300000, env: { ...process.env, ...env } })
    assert.strictEqual(r.status, 0, `${env.ATA_NO_NATIVE ? 'without' : 'with'} the native engine:\n${r.stdout}${r.stderr}`)
    process.stdout.write(r.stdout)
  }
  return
}

const { Validator } = require('..')
const native = !!require('../lib/native-load')()

const WHOLE = ['9007199254740991', '9007199254740992', '9007199254740993', '9007199254740994', '9223372036854775807', '9223372036854775808', '18446744073709551615', '18446744073709551616', '18446744073709551617', '100000000000000001', '123456789012345678901234567', '1']
const VALUES = []
for (const w of WHOLE) VALUES.push(w, '-' + w)
VALUES.push('0', '-0', '9007199254740993.0', '9.007199254740993e15', '18446744073709551616.0', '1e21', '1.0', '1.5')
const MEMBERS = [9007199254740992, 9223372036854775807, 18446744073709551616, 1e17, -9007199254740992, -9223372036854775808, 123456789012345678901234567, 0, 1]
const LEAVES = []
for (const m of MEMBERS) {
  LEAVES.push({ enum: [m] }, { const: m }, { enum: [m, 'a', null, 1.5] }, { type: 'integer', enum: [m, 2] }, { minimum: m }, { maximum: m }, { exclusiveMinimum: m }, { exclusiveMaximum: m })
  if (m !== 0) LEAVES.push({ multipleOf: Math.abs(m) })
}
LEAVES.push({ type: 'integer' }, { multipleOf: 2 }, { enum: [9007199254740992, 9007199254740994] })
const PLACES = [
  [(s) => s, (n) => n],
  [(s) => ({ type: 'array', items: s }), (n) => `[1,${n}]`],
  [(s) => ({ type: 'object', properties: { n: s }, required: ['n'] }), (n) => `{"n":${n}}`],
  [(s) => ({ type: 'object', properties: { n: s }, minProperties: 1 }), (n) => `{"a":1,"n":${n}}`],
  [(s) => ({ anyOf: [s, { type: 'string' }] }), (n) => n],
]
const UNIQUE = [{ uniqueItems: true }, { type: 'array', items: { type: 'integer' }, uniqueItems: true }]

let checked = 0; let refused = 0; let accepted = 0
function hold(v, schema, t) {
  const want = v.validate(JSON.parse(t)).valid
  for (const text of [t, t + ' '.repeat(40)]) {
    const b = Buffer.from(text)
    const many = Buffer.from(Array(8).fill(text).join('\n') + '\n')
    const padded = Buffer.alloc(b.length + 64); b.copy(padded)
    const got = {
      'isValid(buffer)': v.isValid(b),
      'isValid(text)': v.isValid(text),
      isValidPrepadded: v.isValidPrepadded(padded, b.length),
      isValidJSON: v.isValidJSON(text),
      'isValidJSON, 8,192 characters': v.isValidJSON(text + ' '.repeat(8192 - text.length)),
      validateJSON: v.validateJSON(text).valid,
      batchIsValid: v.batchIsValid([b]) === 1,
      'isValidNDJSON, 8 lines': v.isValidNDJSON(many).every((x) => x === want) ? want : !want,
      'isValidParallel, 8 lines': v.isValidParallel(many).every((x) => x === want) ? want : !want,
      'countValid, 8 lines': v.countValid(many) === (want ? 8 : 0) ? want : !want,
    }
    for (const [call, g] of Object.entries(got)) {
      assert.strictEqual(g, want, `${call} under ${JSON.stringify(schema)} for ${text.trim()}${text === t ? '' : ' and 40 spaces'}`)
      checked++
    }
  }
  if (want) accepted++; else refused++
}
for (const leaf of LEAVES) {
  for (const [wrap, place] of PLACES) {
    const schema = wrap(leaf)
    const v = new Validator(schema)
    for (const value of VALUES) hold(v, schema, place(value))
  }
}
for (const schema of UNIQUE) {
  const v = new Validator(schema)
  for (const a of VALUES) for (const b of ['9007199254740992', '9007199254740993', '18446744073709551616', '9223372036854775807', '1', '1.0', '-0']) hold(v, schema, `[${a},${b}]`)
}

// The reproduction, and its neighbours by hand.
const at = new Validator({ enum: [9007199254740992] })
assert.strictEqual(at.validate(9007199254740993).valid, true)
assert.strictEqual(at.isValid(Buffer.from('9007199254740993')), true)
assert.strictEqual(at.isValid(Buffer.from('9007199254740995')), false)
assert.strictEqual(new Validator({ type: 'array', uniqueItems: true }).isValid(Buffer.from('[9007199254740992,9007199254740993]')), false)
assert.strictEqual(new Validator({ type: 'object', properties: { n: { enum: [9007199254740992] } } }).isValid(Buffer.from('{"n":9007199254740993,"pad":"' + 'x'.repeat(40) + '"}')), true)
assert.ok(refused > 500 && accepted > 500, `${refused} refused and ${accepted} accepted`)

console.log(`ok: ${checked} answers for integers at and past 2^53, 2^63 and 2^64 equal validate() on 10 byte and text calls, ${LEAVES.length * PLACES.length + UNIQUE.length} schemas, ${refused} documents refused and ${accepted} accepted, ${native ? 'with' : 'without'} the native engine`)
