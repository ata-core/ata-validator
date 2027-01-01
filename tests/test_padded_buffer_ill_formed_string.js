'use strict'
// A string with a surrogate outside a pair is not well-formed UTF-16 and has
// no UTF-8 form. The calls that take a string and hand its bytes to the
// native engine leave such a string to the JS path. createPaddedBuffer did
// not ask: Buffer.from wrote U+FFFD for the surrogate, and the buffer held
// another document.
//
//   new Validator({ enum: ['\ufffd'] })
//   const p = createPaddedBuffer('"\ud800"')
//   v.isValidPrepadded(p.buffer, p.length)   // true
//   v.validate(JSON.parse('"\ud800"')).valid // false
//
// The bytes are the result of that call, so there is nothing right to
// return: it now throws a TypeError for such a string. A well-formed string,
// pairs included, and bytes are taken as before.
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

const ILL = ['"\ud800"', '"\udc00"', '["\ud800","\udc00"]', '{"a\udfff":1}', '"x\ud83d"', '"\ude00\ud83d"', '{"k":"\ud800\ud800"}']
for (const text of ILL) {
  assert.throws(() => createPaddedBuffer(text), TypeError, JSON.stringify(text))
}
// What the JS path says of the same text is what every other entry says.
{
  const v = new Validator({ enum: ['\ufffd'] })
  assert.strictEqual(v.validate(JSON.parse('"\ud800"')).valid, false)
  assert.strictEqual(v.isValidJSON('"\ud800"'), false)
  assert.strictEqual(v.isValid('"\ud800"'), false)
  const u = new Validator({ uniqueItems: true })
  assert.strictEqual(u.isValidJSON('["\ud800","\udc00"]'), true)
  assert.strictEqual(u.isValid('["\ud800","\udc00"]'), true)
}

const WELL = ['"\ud83d\ude00"', '"\ufffd"', '{"a":"\u00e9\u4e2d"}', '["\ud83d\ude00","\ud83d\ude01"]', '"plain"', '1']
const SCHEMAS = [{ enum: ['\ufffd'] }, { uniqueItems: true }, { type: ['string', 'object', 'array'] }, { type: 'string', maxLength: 1 }, { properties: { a: { type: 'string', minLength: 2 } } }]
let asked = 0
for (const text of WELL) {
  const fromString = createPaddedBuffer(text)
  const fromBytes = createPaddedBuffer(Buffer.from(text))
  assert.strictEqual(fromString.length, Buffer.byteLength(text))
  assert.strictEqual(Buffer.compare(fromString.buffer.subarray(0, fromString.length), fromBytes.buffer.subarray(0, fromBytes.length)), 0)
  for (const schema of SCHEMAS) {
    const v = new Validator(schema)
    const want = v.validate(JSON.parse(text)).valid
    assert.strictEqual(v.isValidPrepadded(fromString.buffer, fromString.length), want, JSON.stringify(schema) + ' on ' + text)
    assert.strictEqual(v.isValidPrepadded(fromBytes.buffer, fromBytes.length), want, JSON.stringify(schema) + ' on the bytes of ' + text)
    asked += 2
  }
}
console.log(`ok: createPaddedBuffer refuses ${ILL.length} strings that are not well formed, ${asked} answers on well-formed text agree with validate(), ${native ? 'with' : 'without'} the native engine`)
