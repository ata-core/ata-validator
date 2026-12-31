'use strict'

// isValidPrepadded(buffer, length) reads the first `length` bytes of the
// buffer. The length is the caller's. Without the native engine it must be a
// whole number from 0 to the buffer's length, and anything else answers
// false. The addon read it as a 32-bit unsigned integer instead, so 7.5 was
// 7 and 2**32 + 7 was 7: with seven bytes of JSON at the start of the buffer
// both calls answered true where the JS path answers false. The addon now
// holds the length to the same rule, and a string given with a length
// answers false on both.
//
// Run with the native engine where one is built and again without it; the
// answers are the same list.

const assert = require('node:assert')
const cp = require('node:child_process')

if (process.argv[2] !== 'run') {
  for (const env of [{}, { ATA_NO_NATIVE: '1' }]) {
    const r = cp.spawnSync(process.execPath, [__filename, 'run'], { encoding: 'utf8', timeout: 120000, env: { ...process.env, ...env } })
    assert.strictEqual(r.status, 0, `${env.ATA_NO_NATIVE ? 'without' : 'with'} the native engine:\n${r.stdout}${r.stderr}`)
    process.stdout.write(r.stdout)
  }
  return
}

const { Validator } = require('..')
const native = !!require('../lib/native-load')()

// Seven bytes of JSON, then spaces to 100 bytes.
const buf = Buffer.alloc(100, 0x20)
buf.write('{"a":1}')
// The same seven bytes, then bytes that are not JSON.
const dirty = Buffer.alloc(100, 0x78)
dirty.write('{"a":1}')

const ROWS = [
  // [length, answer for `buf`, answer for `dirty`]
  [7, true, true], [0, false, false], [8, true, false], [36, true, false], [100, true, false],
  [7.5, false, false], [7.000001, false, false], [6.999999, false, false], [2 ** 32 + 7, false, false], [2 ** 32, false, false], [2 ** 53, false, false],
  [101, false, false], [1e9, false, false], [-1, false, false], [-7, false, false], [-0.5, false, false],
  [NaN, false, false], [Infinity, false, false], [-Infinity, false, false],
  ['7', false, false], [undefined, false, false], [null, false, false], [true, false, false], [7n, false, false], [[7], false, false], [{ valueOf: () => 7 }, false, false],
]
// One schema the native walk answers, one that the plan's older reader does,
// one left to the tree walker, and one lib/buffer-gate.js keeps on validate().
const SCHEMAS = [
  { type: 'object', properties: { a: { type: 'integer' } } },
  { type: 'object', minProperties: 1 },
  { anyOf: [{ type: 'object', required: ['a'] }, { type: 'null' }] },
  { type: 'object', properties: { a: { type: 'integer', default: 1 } }, unevaluatedProperties: false },
]
let asked = 0
for (const schema of SCHEMAS) {
  const v = new Validator(schema)
  assert.strictEqual(v.validate({ a: 1 }).valid, true)
  for (const [length, clean, afterDirty] of ROWS) {
    const label = `isValidPrepadded(buffer, ${typeof length === 'bigint' ? length + 'n' : typeof length === 'object' && length !== null ? 'an object' : String(length)}) under ${JSON.stringify(schema)}`
    assert.strictEqual(v.isValidPrepadded(buf, length), clean, label)
    assert.strictEqual(v.isValidPrepadded(dirty, length), afterDirty, label + ', bytes that are not JSON after the document')
    asked += 2
  }
  assert.strictEqual(v.isValidPrepadded(buf), false, 'no length')
  assert.strictEqual(v.isValidPrepadded('{"a":1}', 7), false, 'a string with a length')
  assert.strictEqual(v.isValidPrepadded(new Uint8Array(buf), 7), true, 'a Uint8Array')
  asked += 3
}
console.log(`ok: ${asked} answers of isValidPrepadded for ${ROWS.length} lengths, whole and not, in range and out of it, ${SCHEMAS.length} schemas, ${native ? 'with' : 'without'} the native engine`)
