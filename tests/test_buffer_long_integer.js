'use strict'

// An integer written with more digits than a double holds. JSON.parse reads
// `1` followed by 400 zeros as Infinity, which validate() does not take for a
// number or an integer. The native engine's parser keeps the digits and
// calls them an integer, so isValid(Buffer.from('1' + '0'.repeat(400)))
// was true under {"type": "number"} while the text call and validate()
// refused it, and so under anyOf, under minProperties, in an array and on
// the line calls. A number written `1e400` was already refused. The native
// readers that type a number by its token now leave a document with 309
// digits where a number can begin to the JS path (has_long_digit_run in
// src/ata.cpp), and the walk over the tokens reads the number itself.
//
// Every byte and text entry point is held to validate() here, for schemas
// that ask about the number and schemas that do not: under {} and under a
// schema that names another property the document stays accepted. Run with
// the native engine where one is built and again without it.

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

const zeros = (n) => '1' + '0'.repeat(n)
// Past the largest double, at it, under it, and forms that are finite however long.
const NUMBERS = [
  zeros(400), '-' + zeros(400), zeros(309), '2' + '0'.repeat(308), '-2' + '0'.repeat(308), '9'.repeat(309), '9'.repeat(5000),
  '17976931348623157' + '0'.repeat(292), '17976931348623159' + '0'.repeat(292), zeros(308), '9'.repeat(308), zeros(307), zeros(100),
  '1.' + '0'.repeat(400), '0.' + '0'.repeat(400) + '1', zeros(20) + '.5', '1e308', '184467440737095516150',
  // Not finite with fewer than 309 digits in a row, and their finite neighbours.
  zeros(300) + 'e10', '-' + zeros(300) + 'e10', '9'.repeat(200) + 'e200', '-' + '9'.repeat(200) + 'e200', '9'.repeat(200) + 'e100',
  '17976931348623159e292', '17976931348623157e292', '-17976931348623159e292', '1.8e308', '-1.8e308', '1.7e308', '1e400', '-1e400',
  '0.' + '9'.repeat(400) + 'e309', '0.' + '9'.repeat(400) + 'e308', zeros(308) + '.0', zeros(308) + '.5', zeros(307) + '.5e1', zeros(306) + '.5e3',
]
const pad = '"pad":"' + 'x'.repeat(40) + '"'
const SHAPES = [
  (n) => n,
  (n) => `[${n}]`,
  (n) => `[1,2,${n},3]`,
  (n) => `{"a":${n}}`,
  (n) => `{"a":${n},${pad}}`,
  (n) => `{${pad},"a":${n}}`,
  (n) => `{"o":{"a":${n}},${pad}}`,
  (n) => `{"b":1,"z":${n},${pad}}`,
  (n) => `{"a":1,"a":${n},${pad}}`,
  (n) => `{"a":${n},"a":1,${pad}}`,
  (n) => `{"a":"${n}",${pad}}`,
  (n) => `{"l":[${n},${n}],${pad}}`,
  (n) => `{"a":"id: ${n}",${pad}}`,
  (n) => `{"a":"${n},${n}","b":["x${n}"],${pad}}`,
  (n) => `{"o":{"a":1.${n.replace(/[^0-9]/g, '')}},${pad}}`,
]
const SCHEMAS = [
  {}, true, { type: 'number' }, { type: 'integer' }, { type: ['number', 'string'] }, { minimum: 0 }, { maximum: 0 }, { not: { type: 'number' } },
  { anyOf: [{ type: 'number' }, { type: 'string' }] }, { enum: [1, 'k'] }, { const: 1 },
  { type: 'array', items: { type: 'number' } }, { type: 'array', minItems: 1, items: { type: 'integer', minimum: 0 } }, { items: {} },
  { type: 'object', properties: { a: { type: 'number' } } }, { type: 'object', properties: { a: { type: 'integer' } } }, { type: 'object', properties: { a: {} } },
  { type: 'object', properties: { b: { type: 'number' } } }, { type: 'object', minProperties: 1, properties: { a: { type: 'number' } } },
  { type: 'object', minProperties: 1 }, { type: 'object', properties: { a: { anyOf: [{ type: 'number' }] } } }, { properties: { a: { type: ['integer', 'null'] } } },
  { type: 'object', properties: { o: { type: 'object', minProperties: 1, properties: { a: { type: 'number', minimum: 0 } } } } },
  { type: 'object', properties: { o: { type: 'object', properties: { a: { type: 'number' } } }, l: { type: 'array', items: { type: 'number' } } } },
  { type: 'object', properties: { a: { type: 'string' } } }, { type: 'object', additionalProperties: { type: 'number' } },
]

let checked = 0; let refused = 0; let accepted = 0
for (const schema of SCHEMAS) {
  const v = new Validator(schema)
  for (const number of NUMBERS) {
    for (const shape of SHAPES) {
      const t = shape(number)
      const want = v.validate(JSON.parse(t)).valid
      const b = Buffer.from(t)
      const many = Buffer.from(Array(8).fill(t).join('\n') + '\n')
      const padded = Buffer.alloc(b.length + 64); b.copy(padded)
      const got = {
        'isValid(buffer)': v.isValid(b),
        'isValid(Uint8Array)': v.isValid(new Uint8Array(b)),
        isValidPrepadded: v.isValidPrepadded(padded, b.length),
        'isValidJSON(text)': v.isValidJSON(t),
        'isValidJSON(buffer)': v.isValidJSON(b),
        'validateJSON(text)': v.validateJSON(t).valid,
        'validateJSON(buffer)': v.validateJSON(b).valid,
        'validateAndParse(text)': v.validateAndParse(t).valid,
        'validateAndParse(buffer)': v.validateAndParse(b).valid,
        batchIsValid: v.batchIsValid([b]) === 1,
        'isValidNDJSON, 8 lines': v.isValidNDJSON(many).every((x) => x === want) ? want : !want,
        'isValidParallel, 8 lines': v.isValidParallel(many).every((x) => x === want) ? want : !want,
        'countValid, 8 lines': v.countValid(many) === (want ? 8 : 0) ? want : !want,
      }
      for (const [call, g] of Object.entries(got)) {
        assert.strictEqual(g, want, `${call} under ${JSON.stringify(schema)} for ${t.length > 80 ? t.slice(0, 40) + '... (' + t.length + ' bytes)' : t}`)
        checked++
      }
      if (want) accepted++; else refused++
    }
  }
}

// The run of digits wherever it starts: the older readers look at one byte
// in 256, so every place from 0 to 700 is tried, at 309 digits and at 308.
let placed = 0
{
  const asks = [new Validator({ type: 'object', minProperties: 1, properties: { a: { type: 'number' } } }), new Validator({ anyOf: [{ type: 'array', items: { type: 'number' } }, { type: 'string' }] })]
  const not = [new Validator({}), new Validator({ type: 'object', minProperties: 1 })]
  for (let at = 0; at <= 700; at++) {
    for (const digits of ['9'.repeat(309), '9'.repeat(308), '1' + '0'.repeat(308), '-1' + '0'.repeat(400)]) {
      for (const t of [`{"p":"${'x'.repeat(at)}","a":${digits}}`, `[${' '.repeat(at)}${digits}]`, ' '.repeat(at) + digits, `{"p":"${'x'.repeat(at)}","a":${digits},"q":"${'y'.repeat(300)}"}`]) {
        const b = Buffer.from(t)
        const value = JSON.parse(t)
        for (const v of asks.concat(not)) {
          const want = v.validate(value).valid
          assert.strictEqual(v.isValid(b), want, `isValid, the digits ${at} bytes in`)
          assert.strictEqual(v.isValidJSON(t), want, `isValidJSON, the digits ${at} bytes in`)
          assert.strictEqual(v.countValid(Buffer.from(t + '\n' + t)), want ? 2 : 0, `countValid, the digits ${at} bytes in`)
          placed += 3
        }
      }
    }
  }
}

// Many lines, so the line calls use their threads, with the long integer on
// known lines only.
let lines = 0
{
  const v = new Validator({ type: 'object', properties: { id: { type: 'number' }, name: { type: 'string' } }, required: ['id'] })
  const any = new Validator({ type: 'object', properties: { name: { type: 'string' } } })
  const text = []; const want = []
  for (let i = 0; i < 6000; i++) {
    const kind = i % 97 === 5 ? 1 : i % 131 === 7 ? 2 : i % 211 === 3 ? 3 : 0
    text.push(`{"id":${kind === 1 ? zeros(400) : kind === 2 ? zeros(308) : kind === 3 ? '"x"' : i},"name":"line ${i}"}`)
    want.push(kind === 0 || kind === 2)
  }
  const b = Buffer.from(text.join('\n') + '\n')
  text.forEach((t, i) => assert.strictEqual(v.validate(JSON.parse(t)).valid, want[i]))
  const count = want.filter(Boolean).length
  assert.ok(count < 6000 - 60 && count > 5000)
  assert.deepStrictEqual(v.isValidNDJSON(b).map(Boolean), want, 'isValidNDJSON, 6,000 lines')
  assert.deepStrictEqual(v.isValidParallel(b).map(Boolean), want, 'isValidParallel, 6,000 lines')
  assert.strictEqual(v.countValid(b), count, 'countValid, 6,000 lines')
  assert.strictEqual(any.countValid(b), 6000, 'countValid under a schema that does not ask')
  assert.ok(any.isValidParallel(b).every(Boolean) && any.isValidNDJSON(b).every(Boolean))
  lines = 6000
}

// Bytes that are not JSON, or not UTF-8, beside such a number: leaving the
// document to the JS path must not turn a refusal into an answer.
let damaged = 0
{
  const big = zeros(400)
  const join = (...parts) => Buffer.concat(parts.map((x) => (typeof x === 'string' ? Buffer.from(x) : Buffer.from(x))))
  const docs = [
    join(`{"a":${big},"s":"`, [0xff], '"}'), join(`{"a":${big},"s":"x`, [0xc3], '"}'), join(`[${big},"`, [0xc0, 0xaf], '"]'), join(`[${big},"`, [0xed, 0xa0, 0x80], '"]'),
    join(big, [0xff]), join(`{"a":${big},"s":"x`), join(`[${big}]x`), join(`[${big},]`), join(`{"a":${big}x,${pad}}`), join(`{"a":-${big}.,${pad}}`), join(`[0${big}]`),
  ]
  for (const schema of [{}, { type: 'object', properties: { b: { type: 'number' } } }, { type: 'object', minProperties: 1 }, { anyOf: [{ type: 'object' }, { type: 'array' }] }, { type: ['object', 'array', 'number'] }]) {
    const v = new Validator(schema)
    for (const b of docs) {
      const many = Buffer.concat([b, Buffer.from('\n'), b, Buffer.from('\n')])
      const padded = Buffer.alloc(b.length + 64); b.copy(padded)
      const quiet = (f) => { try { return f().valid } catch { return false } }
      const got = {
        isValid: v.isValid(b), isValidPrepadded: v.isValidPrepadded(padded, b.length), isValidJSON: v.isValidJSON(b), batchIsValid: v.batchIsValid([b]) === 1,
        validateJSON: quiet(() => v.validateJSON(b)), validateAndParse: quiet(() => v.validateAndParse(b)),
        countValid: v.countValid(many) !== 0, isValidNDJSON: v.isValidNDJSON(many).some(Boolean), isValidParallel: v.isValidParallel(many).some(Boolean),
      }
      for (const [call, g] of Object.entries(got)) { assert.strictEqual(g, false, `${call} under ${JSON.stringify(schema)} for damaged document ${docs.indexOf(b)}`); damaged++ }
    }
  }
}

// The reproduction, and that a schema which does not ask stays an acceptance.
const long = Buffer.from(zeros(400))
assert.strictEqual(new Validator({ type: 'number' }).isValid(long), false)
assert.strictEqual(new Validator({ type: 'number' }).validate(JSON.parse(zeros(400))).valid, false)
assert.strictEqual(new Validator({}).isValid(long), true)
assert.strictEqual(new Validator({ type: 'object', properties: { b: { type: 'number' } } }).isValid(Buffer.from(`{"a":${zeros(400)},${pad}}`)), true)
assert.ok(refused > 500 && accepted > 500, `${refused} refused and ${accepted} accepted`)

console.log(`ok: ${checked} answers for numbers of up to 5,000 digits equal validate() on 13 byte and text calls, ${SCHEMAS.length} schemas, ${refused} documents refused and ${accepted} accepted; ${placed} more with the digits at each of 701 places, ${lines} lines on the line calls, ${damaged} refusals of such a number beside bytes that are not JSON, ${native ? 'with' : 'without'} the native engine`)
