'use strict'
// isValidPrepadded(buffer, length) takes a Buffer or a Uint8Array. What it
// did with anything else depended on the engine and on the length:
//
//   a DataView over the same bytes, length 7: true with the addon, false
//     without it
//   null, an object, an array, an ArrayBuffer: a TypeError with the addon
//     when the length was in range, false when it was not, false without
//     the addon
//
// One rule now, asked in JS before the addon: a string or a view that is not
// a Uint8Array answers false whatever the length, and a value that is not
// bytes at all throws a TypeError whatever the length. Run with the native
// engine where one is built and again without it; the answers are the same.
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

const { Validator, createPaddedBuffer } = require('..')
const native = !!require('../lib/native-load')()

const LENGTHS = [7, 0, -1, 7.5, 1e9, NaN, undefined, '7', null]
const SCHEMAS = [
  { type: 'object', properties: { a: { type: 'integer' } }, required: ['a'] },
  { type: 'object', minProperties: 1 },
  { anyOf: [{ type: 'object', required: ['a'] }, { type: 'null' }] },
  { type: 'object', properties: { a: { type: 'integer', default: 1 } }, unevaluatedProperties: false },
]
let asked = 0
for (const schema of SCHEMAS) {
  const v = new Validator(schema)
  const p = createPaddedBuffer('{"a":1}')
  const bytes = p.buffer.buffer.slice(p.buffer.byteOffset, p.buffer.byteOffset + p.buffer.length)
  assert.strictEqual(v.isValidPrepadded(p.buffer, p.length), true)
  assert.strictEqual(v.isValidPrepadded(new Uint8Array(bytes), 7), true, 'a Uint8Array')
  const FALSE = { 'a DataView': new DataView(bytes), 'a Uint16Array': new Uint16Array(bytes.slice(0, 8)), 'a Float64Array': new Float64Array(bytes.slice(0, 8)), 'a string': '{"a":1}', 'an empty string': '' }
  const THROWS = { null: null, undefined, 'an object': { length: 7 }, 'an array': [123, 125], 'an ArrayBuffer': bytes, 'a number': 7, 'a function': () => 1, true: true }
  for (const length of LENGTHS) {
    for (const [name, value] of Object.entries(FALSE)) {
      assert.strictEqual(v.isValidPrepadded(value, length), false, `${name} with length ${String(length)}`)
      asked++
    }
    for (const [name, value] of Object.entries(THROWS)) {
      assert.throws(() => v.isValidPrepadded(value, length), TypeError, `${name} with length ${String(length)}`)
      asked++
    }
  }
}
console.log(`ok: ${asked} answers of isValidPrepadded for a first argument that is not a buffer, ${LENGTHS.length} lengths, ${SCHEMAS.length} schemas, ${native ? 'with' : 'without'} the native engine`)
