'use strict'

// A document that starts with the UTF-8 byte order mark is not JSON (RFC 8259,
// 8.1) and JSON.parse refuses it. The native engine's parser skips the mark and
// reads what follows, so isValid(Buffer.from([0xEF, 0xBB, 0xBF, 0x31])) was true
// under {} and {type: 'integer'} while validateJSON and validate(JSON.parse())
// refused the same bytes. The native entry now refuses the mark before it
// parses (src/ata.cpp starts_with_bom), so every entry point that reads bytes
// answers alike. validateAndParse and the stream drop a leading mark on
// purpose and are not held here (tests/test_strict_utf8.js).

const assert = require('assert')
const { Validator } = require('..')
const { notRefused, nativeLoaded } = require('./_buffer_refusal')

const loaded = nativeLoaded(Validator)
if (loaded !== true) { console.log(`skipped: ${loaded}`); process.exit(0) }

const BOM = Buffer.from([0xEF, 0xBB, 0xBF])
const withBom = (text) => Buffer.concat([BOM, Buffer.from(text)])
const long = 'x'.repeat(80)

// Each schema with a document it accepts, short and past the length where the
// engine reads without building a tree.
const ROWS = [
  [{}, ['1', '{}', JSON.stringify({ a: long })]],
  [true, ['1', JSON.stringify([long])]],
  [{ type: 'integer' }, ['1', '123456789012345678']],
  [{ type: 'number' }, ['1.5', '0.' + '1'.repeat(40)]],
  [{ type: 'string' }, ['"a"', JSON.stringify(long)]],
  [{ type: 'array' }, ['[]', JSON.stringify([long, long])]],
  [{ type: 'object' }, ['{}', JSON.stringify({ a: long })]],
  [{ type: 'object', properties: { a: { type: 'string' } }, required: ['a'] }, ['{"a":"b"}', JSON.stringify({ a: long })]],
  [{ anyOf: [{ type: 'integer' }, { type: 'object' }] }, ['1', JSON.stringify({ a: long })]],
  // A bound from 2^64 up to 10^20: these two took the JS answer on simdjson 4
  // and take the native one from 5.0.0.
  [{ type: 'integer', maximum: 18446744073709551615 }, ['1', '18446744073709551615']],
  [{ type: 'integer', minimum: 0, maximum: 99999999999999999999 }, ['1', '18446744073709551616']],
]

let held = 0
for (const [schema, goods] of ROWS) {
  const v = new Validator(schema)
  for (const good of goods) {
    assert.strictEqual(v.isValid(Buffer.from(good)), true, `${JSON.stringify(schema)} accepts ${good.slice(0, 40)}`)
    for (const bad of [withBom(good), withBom(' ' + good), withBom(''), withBom(' '), Buffer.concat([BOM, BOM, Buffer.from(good)])]) {
      assert.deepStrictEqual(notRefused(v, Buffer.from(good), bad), [], `${JSON.stringify(schema)}: ${bad.toString('hex').slice(0, 40)}`)
      held++
    }
  }
  // The mark anywhere else is an ordinary character: inside a string it stays.
  if (schema === true || (schema && schema.type === undefined && !schema.anyOf) || (schema && schema.type === 'string')) {
    assert.strictEqual(v.isValid(Buffer.from(JSON.stringify('\uFEFF' + long))), true, 'a mark inside a string is a character')
  }
}
// A later line of NDJSON that starts with the mark is refused as any line that is not JSON.
{
  const v = new Validator({ type: 'integer' })
  assert.deepStrictEqual(v.isValidNDJSON(Buffer.concat([Buffer.from('1\n'), withBom('2'), Buffer.from('\n3\n')])), [true, false, true])
  assert.deepStrictEqual(v.isValidNDJSON(Buffer.concat([withBom('1'), Buffer.from('\n2\n')])), [false, true])
}
console.log(`ok: ${held} documents that start with a byte order mark refused on every byte and text entry point, ${ROWS.length} schemas`)
