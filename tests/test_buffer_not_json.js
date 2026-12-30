'use strict'

// No entry point that reads a document from bytes answers true for bytes that
// JSON.parse refuses, whatever their length and whatever the schema reads.
//
// From 32 bytes isValid(Buffer) and its siblings decided with a reader that
// looks only at what the schema asks about. A value the schema did not read
// was never checked, and one it read by its first character (a type test) was
// taken for what that character promised: {"a":"...","b":12x} was accepted
// under {}, {type:'object'} and {properties:{b:{type:'number'}}}, as were a
// misspelt literal, a trailing comma and a missing comma. Under 32 bytes the
// same text was refused, by the parse that reads all of it.
//
// Here valid documents of several shapes are written at lengths on both sides
// of 32 bytes and far past it, then broken in one place at a time: every
// scalar, name, comma, colon and closer in turn, text after the document, and
// bytes that are not UTF-8 inside a string or a name. Each broken document is
// held on every byte entry point (tests/_buffer_refusal.js) under schemas that
// read the broken place, read around it, or read nothing.

const assert = require('assert')
const { Validator } = require('..')
const { notRefused, nativeLoaded } = require('./_buffer_refusal')
const { bufferNeedsSlowPath } = require('../lib/buffer-gate.js')

const loaded = nativeLoaded(Validator)
if (loaded !== true) { console.log(`skipped: ${loaded}`); process.exit(0) }

// A value as JSON text, with the place of every part that can be broken.
function write (value) {
  const parts = []
  let text = ''
  const put = (s, kind) => { if (kind) parts.push({ kind, at: text.length, end: text.length + s.length }); text += s }
  const go = (v) => {
    if (Array.isArray(v)) {
      put('[', 'open')
      v.forEach((x, i) => { if (i) put(',', 'comma'); go(x) })
      put(']', 'close')
    } else if (v !== null && typeof v === 'object') {
      put('{', 'open')
      Object.keys(v).forEach((k, i) => { if (i) put(',', 'comma'); put(JSON.stringify(k), 'name'); put(':', 'colon'); go(v[k]) })
      put('}', 'close')
    } else put(JSON.stringify(v), typeof v === 'string' ? 'string' : typeof v === 'number' ? 'number' : 'literal')
  }
  go(value)
  return { text, parts }
}

const NUMBERS = ['12x', '01', '1.', '-', '1e', '.5', '+1', '0x10', '1e+', '--1', '1.e3', 'Infinity', 'NaN', '1_000', '12 34', '123456789123456789123x']
const LITERALS = ['tru', 'nul', 'fals', 'True', 'NULL', 'truee', 'nulll', 'undefined', 't', 'n', 'f', 'falsy', 'none']
const STRINGS = [(s) => s.slice(0, -1), (s) => s.slice(1), (s) => "'" + s.slice(1, -1) + "'", (s) => s.slice(0, -1) + '\\q"', (s) => s.slice(0, -1) + '\\u12"', (s) => s.slice(0, -1) + '\\"', (s) => s.slice(0, -1) + '\u0001"', (s) => s.slice(0, -1) + '\t"', (s) => s.slice(0, -1) + '\\uD83Dx"'.replace('x', '\\uZZZZ'), (s) => s.slice(1, -1)]
const NOT_UTF8 = [[0xff], [0xc0, 0x80], [0xed, 0xa0, 0x80], [0xe2, 0x82], [0x80], [0xf8, 0x88, 0x80, 0x80, 0x80], [0xf4, 0x90, 0x80, 0x80]]

// Every document one change away from `text`, as bytes, with what was changed.
function * broken ({ text, parts }) {
  const cut = (p, s) => text.slice(0, p.at) + s + text.slice(p.end)
  for (const p of parts) {
    const was = text.slice(p.at, p.end)
    if (p.kind === 'number') for (const n of NUMBERS) yield [cut(p, n), 'number ' + n]
    if (p.kind === 'literal') for (const l of LITERALS) yield [cut(p, l), 'literal ' + l]
    if (p.kind === 'number' || p.kind === 'literal') { yield [cut(p, ''), 'value missing']; yield [cut(p, was + ' ' + was), 'value twice'] }
    if (p.kind === 'string' || p.kind === 'name') {
      for (let i = 0; i < STRINGS.length; i++) yield [cut(p, STRINGS[i](was)), p.kind + ' form ' + i]
      for (const bytes of NOT_UTF8) {
        const head = Buffer.from(text.slice(0, p.end - 1)), tail = Buffer.from(text.slice(p.end - 1))
        yield [Buffer.concat([head, Buffer.from(bytes), tail]), p.kind + ' bytes ' + bytes.map((b) => b.toString(16)).join(' ')]
      }
    }
    if (p.kind === 'name') { yield [cut(p, was.slice(1, -1)), 'name bare']; yield [cut(p, '1'), 'name a number']; yield [cut(p, ''), 'name missing'] }
    if (p.kind === 'comma') { yield [cut(p, ''), 'comma missing']; yield [cut(p, ',,'), 'comma twice']; yield [cut(p, ';'), 'comma a semicolon']; yield [cut(p, ':'), 'comma a colon'] }
    if (p.kind === 'colon') { yield [cut(p, ''), 'colon missing']; yield [cut(p, '::'), 'colon twice']; yield [cut(p, ','), 'colon a comma']; yield [cut(p, '='), 'colon an equals'] }
    if (p.kind === 'open') { yield [cut(p, ''), 'opener missing']; yield [cut(p, was + ','), 'comma first']; yield [cut(p, was === '{' ? '[' : '{'), 'opener of the other kind'] }
    if (p.kind === 'close') { yield [cut(p, ''), 'closer missing']; yield [cut(p, ',' + was), 'comma last']; yield [cut(p, was === '}' ? ']' : '}'), 'closer of the other kind']; yield [cut(p, was + was), 'closer twice'] }
  }
  for (const tail of ['x', '1', '{}', ',', ']', '}', '"', 'null', ':', '\u0000', '//', '/**/']) yield [text + tail, 'after the document ' + JSON.stringify(tail)]
  for (const head of ['x', ',', ']', '}', ':', '//c ', '/**/', '\u0000']) yield [head + text, 'before the document ' + JSON.stringify(head)]
  yield [text.slice(0, -1), 'last byte missing']
  yield [text.slice(0, Math.ceil(text.length / 2)), 'second half missing']
}

const PAD = [0, 40, 600, 70000]
const pad = (n) => 'x'.repeat(n)
// The same document at up to four lengths: as it is, and with a string of 40,
// 600 and (when `far`) 70,000 characters put first or last, so the broken place comes after or
// before a long stretch the reader may pass over.
function sizes (value, far) {
  const out = [value]
  for (const n of PAD.slice(1, far ? 4 : 3)) {
    if (Array.isArray(value)) { out.push([pad(n), ...value]); out.push([...value, pad(n)]) } else if (value !== null && typeof value === 'object') { out.push({ pad: pad(n), ...value }); out.push({ ...value, pad: pad(n) }) }
  }
  return out
}

const ADDRESS = { $defs: { n: { type: 'number' }, s: { type: 'string' } } }
const CASES = [
  {
    docs: [{ a: 'one', b: 12, c: true, d: null, e: 1.5 }, { a: 'one', b: -0.5e3, c: false, d: null, e: 0 }],
    schemas: [{}, true, { type: 'object' }, { type: ['object', 'null'] },
      { type: 'object', properties: { a: { type: 'string' } }, required: ['a'] },
      { type: 'object', properties: { b: { type: 'number' } } },
      { type: 'object', properties: { b: { type: 'number', minimum: -1000 }, c: { type: 'boolean' }, d: { type: 'null' }, e: { type: 'number' } }, required: ['b', 'c'] },
      { type: 'object', properties: { a: { type: 'string', minLength: 1 }, b: {}, c: {}, d: {}, e: {}, pad: { type: 'string' } }, additionalProperties: false },
      { type: 'object', required: ['e'] }, { required: ['a', 'b'] }, { minProperties: 2 }, { propertyNames: { maxLength: 3 } },
      { properties: { z: { type: 'string' } } }, { additionalProperties: {} }, { patternProperties: { '^a$': { type: 'string' } } },
      { anyOf: [{ type: 'object' }, { type: 'array' }] }, { oneOf: [{ type: 'object' }, { type: 'array' }] }, { allOf: [{ type: 'object' }, { required: ['a'] }] },
      { not: { type: 'array' } }, { if: { type: 'object' }, then: { required: ['a'] } },
      { ...ADDRESS, type: 'object', properties: { b: { $ref: '#/$defs/n' }, a: { $ref: '#/$defs/s' } } },
      { properties: { b: { enum: [12, -500] }, c: { enum: [true, false] } } }, { properties: { a: { const: 'one' } } }],
  },
  {
    docs: [{ user: { name: 'ann', tags: ['x', 'y'], age: 30 }, list: [{ id: 1, ok: true }, { id: 2, ok: false }], n: null }],
    schemas: [{}, { type: 'object' },
      { type: 'object', properties: { user: { type: 'object' } } },
      { type: 'object', properties: { user: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] } }, required: ['user'] },
      { type: 'object', properties: { list: { type: 'array', items: { type: 'object', properties: { id: { type: 'integer' } }, required: ['id'] } } } },
      { type: 'object', properties: { list: { type: 'array', minItems: 1 }, user: { type: 'object', properties: { tags: { type: 'array', items: { type: 'string' } }, age: { type: 'integer', minimum: 0 } } } } },
      { properties: { n: { type: 'null' } } }, { properties: { list: { uniqueItems: true } } }, { properties: { list: { contains: { required: ['id'] } } } },
      { anyOf: [{ required: ['user'] }, { required: ['nobody'] }] }, { $defs: { u: { type: 'object' } }, properties: { user: { $ref: '#/$defs/u' } } }],
  },
  {
    docs: [[1, 2.5, -3, 4e2, 0, 123456789012], ['a', 'bc', 'def'], [true, false, null], [[1, 2], [3, [4, 5]], []], [{ a: 1 }, { a: 2 }]],
    schemas: [{}, { type: 'array' }, { type: 'array', minItems: 1 }, { type: 'array', maxItems: 10 }, { items: {} }, { items: true }, { type: 'array', uniqueItems: true },
      { prefixItems: [{}] }, { contains: {} }, { anyOf: [{ type: 'array' }, { type: 'object' }] }, { not: { type: 'object' } }, { type: ['array', 'string'] }],
  },
  { docs: [[1, 2.5, -3, 4e2, 0, 123456789012]], schemas: [{ type: 'array', items: { type: 'number' } }, { items: { type: 'number', minimum: -10 } }, { prefixItems: [{ type: 'number' }, { type: 'number' }] }, { items: { $ref: '#/$defs/n' }, ...ADDRESS }, { items: { enum: [1, 2.5, -3, 400, 0, 123456789012] } }] },
  { docs: [['a', 'bc', 'def']], schemas: [{ type: 'array', items: { type: 'string' } }, { items: { type: 'string', maxLength: 70001 } }, { items: { $ref: '#/$defs/s' }, ...ADDRESS }, { prefixItems: [{ type: 'string' }] }] },
  { docs: [[{ a: 1 }, { a: 2 }]], schemas: [{ items: { type: 'object', properties: { a: { type: 'integer' } }, required: ['a'] } }, { items: { type: 'object' } }, { items: { required: ['a'] } }] },
  { docs: [12, -0.5, 1e3, 'a string of some length, over thirty-two bytes', true, null, 'short'], schemas: [{}, true, { type: ['number', 'string', 'boolean', 'null'] }, { anyOf: [{ type: 'number' }, { type: 'string' }, { type: 'boolean' }, { type: 'null' }] }, { not: { type: 'array' } }] },
]

let held = 0, pairs = 0, skipped = 0
const wrong = new Map()
let lossy = 0
// Without the addon 1.x decodes the bytes for every schema.
const nativeReads = new Validator({}).isValid(Buffer.from([0x22, 0xff, 0x22])) === false
const started = Date.now()
for (const { docs, schemas } of CASES) {
  for (const schema of schemas) {
    const validator = new Validator(schema)
    // The 70,000 character form under the first three schemas of each group.
    for (const doc of docs) for (const value of sizes(doc, schemas.indexOf(schema) < 3)) {
      const written = write(value)
      assert.deepStrictEqual(JSON.parse(written.text), value)
      const good = Buffer.from(written.text)
      const decoded = !nativeReads || schema === true || schema === false || bufferNeedsSlowPath(schema)
      // The document itself must be one the schema accepts, or a refusal of
      // the broken one would say nothing.
      if (!validator.isValid(good)) { skipped++; continue }
      pairs++
      const seen = new Set()
      for (const [bad, what] of broken(written)) {
        const bytes = Buffer.isBuffer(bad) ? bad : Buffer.from(bad)
        // No bytes at all is a blank line to the entry points that read lines,
        // which has no answer (tests/test_ndjson_blank_lines.js); isValid refuses it.
        if (bytes.length === 0) { assert.strictEqual(validator.isValid(bytes), false, 'no bytes'); continue }
        const key = bytes.toString('latin1')
        if (seen.has(key)) continue
        seen.add(key)
        // Bytes that are not UTF-8 are held only where the native walker reads
        // them. A schema it does not take (`true`, propertyNames and the other
        // shapes of lib/buffer-gate.js) has its bytes decoded to text on 1.x,
        // where such a byte becomes U+FFFD and the document is validated with
        // it. 2.0 refuses them on every entry (its tests/test_strict_utf8.js).
        if (decoded && !Buffer.from(bytes.toString()).equals(bytes)) { lossy++; continue }
        // Only what JSON.parse refuses. Bytes that are not UTF-8 are refused
        // by the entry points that read bytes as bytes (tests/_buffer_refusal.js).
        if (bytes.toString() === bytes.toString('latin1') || Buffer.from(bytes.toString()).equals(bytes)) {
          let parses = true
          try { JSON.parse(bytes.toString()) } catch { parses = false }
          if (parses) continue
        }
        held++
        const got = notRefused(validator, good, bytes)
        if (got.length) {
          const k = what.split(' ').slice(0, 2).join(' ')
          const row = wrong.get(k) || { n: 0, first: '' }
          if (!row.n) row.first = `${JSON.stringify(schema)}: ${key.length > 120 ? key.slice(0, 50) + ' ... ' + key.slice(-60) : key} (${bytes.length} bytes): ${got.join('; ').slice(0, 300)}`
          row.n++
          wrong.set(k, row)
        }
      }
    }
  }
}

// The other side of the same rule: holding an acceptance to the full parse
// must not refuse a document that is JSON. simdjson stops at 1,024 levels of
// nesting and JSON.parse does not, so a deeper document goes to the JS path
// and answers as validate() does. Broken at that depth it is still refused.
let deep = 0
for (const schema of [{}, { type: 'array', minItems: 1 }, { type: 'object' }, { properties: { a: { type: 'object' } } }, { items: {} }]) {
  const validator = new Validator(schema)
  for (const depth of [1023, 1024, 1025, 3000, 50000]) {
    for (const text of ['['.repeat(depth) + ']'.repeat(depth), '{"a":'.repeat(depth) + '1' + '}'.repeat(depth), '[' + '{"a":'.repeat(depth) + '[]' + '}'.repeat(depth) + ']']) {
      const want = validator.validate(JSON.parse(text)).valid
      const where = `${JSON.stringify(schema)}, ${depth} levels of ${text.slice(0, 6)}`
      assert.strictEqual(validator.isValid(Buffer.from(text)), want, `isValid(Buffer): ${where}`)
      assert.strictEqual(validator.isValidJSON(Buffer.from(text)), want, `isValidJSON(bytes): ${where}`)
      assert.deepStrictEqual(Array.from(validator.isValidNDJSON(Buffer.from(text + '\n'))), [want], `isValidNDJSON: ${where}`)
      assert.deepStrictEqual(Array.from(validator.isValidParallel(Buffer.from(text + '\n'))), [want], `isValidParallel: ${where}`)
      assert.strictEqual(validator.isValid(Buffer.from(text.slice(0, -1))), false, `isValid(Buffer), last closer missing: ${where}`)
      assert.strictEqual(validator.isValid(Buffer.from(text + ']')), false, `isValid(Buffer), a closer too many: ${where}`)
      deep++
    }
  }
}
const seconds = ((Date.now() - started) / 1000).toFixed(1)
if (wrong.size) {
  const lines = [...wrong].sort((a, b) => b[1].n - a[1].n).map(([k, r]) => `  ${String(r.n).padStart(6)}  ${k}\n          ${r.first}`)
  assert.fail(`${[...wrong.values()].reduce((n, r) => n + r.n, 0)} of ${held} broken documents were not refused on every entry point, by what was broken:\n${lines.join('\n')}`)
}
assert.ok(pairs > 300 && held > 100000, `held ${held} documents over ${pairs} pairs`)
console.log(`note: ${lossy} documents with bytes that are not UTF-8 were not held, under schemas whose bytes 1.x decodes to text before validating`)
console.log(`ok: ${held} documents that JSON.parse refuses are refused on every byte and text entry point, ${pairs} pairs of a schema and a document it accepts (${skipped} pairs the schema does not accept were left out), ${seconds} s`)
console.log(`ok: ${deep} documents nested 1,023 to 50,000 levels answer as validate() on the byte entry points`)
