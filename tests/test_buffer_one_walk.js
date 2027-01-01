'use strict'

// The byte calls answer a document in one walk over its tokens where the
// native engine's plan allows it (od_walk in src/ata.cpp): each value is
// checked against the schema as the walk meets it, and the walk itself reads
// every string, number and literal, so an accepted document has had every
// byte looked at. This file holds that walk to validate() on the parsed
// document:
//
//  - documents made for each schema and then damaged, 60,000 of them, with
//    names that come twice, names and strings written with escapes, integers
//    past 64 bits, numbers past a double, text that is not JSON, bytes that
//    are not UTF-8 and nesting past 48 levels, where the walk moves what it
//    keeps of each open container to other storage;
//  - the documents the older walk refused and validate() takes: a value of
//    the wrong type under a string, boolean, object or array property when
//    the name comes again with a good value, a number that is not whole
//    under "type": ["integer", "number"], and a value that is not an object
//    or an array under a property whose schema names no type;
//  - count bounds, lists of more than 64 properties and schemas nested past
//    48 levels, which an older reader of the plan answered up to 2.0.0-rc.11,
//    and the line calls, which parsed every line into a tree;
//  - documents under 32 bytes, which the walk now answers too, and integers
//    past 64 bits, which it reads as the double JSON.parse makes of them;
//  - names of each length around the 16 bytes the walk compares as two words,
//    and documents that do not end with the bracket they opened with;
//  - the y_ and n_ files of JSONTestSuite, where the submodule is checked out.
//
// Without the native engine the byte calls are JavaScript and the same
// comparison holds, so the file runs either way.

const assert = require('node:assert')
const fs = require('node:fs')
const path = require('node:path')
const { Validator } = require('..')
const loaded = !!require('../lib/native-load')()
console.log(loaded ? 'with the native engine' : 'without the native engine: the byte calls are answered in JavaScript')

let seed = 20261230
const rnd = () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
const ri = (n) => Math.floor(rnd() * n); const pick = (a) => a[ri(a.length)]
const user = { type: 'object', required: ['id', 'name', 'email'], properties: { id: { type: 'integer', minimum: 1 }, name: { type: 'string', minLength: 1 }, email: { type: 'string' }, tags: { type: 'array', items: { type: 'string' } }, score: { type: 'number' }, active: { type: 'boolean' } } }
const schemas = [
  user,
  { ...user, additionalProperties: false },
  { type: 'object', properties: { items: { type: 'array', minItems: 1, maxItems: 4, items: user } }, required: ['items'] },
  { type: 'array', items: { type: 'number' } },
  { type: 'array', items: { type: 'integer', minimum: -5, maximum: 100, multipleOf: 5 } },
  { type: 'array', items: { type: ['integer', 'number'] } },
  { type: 'array', items: { type: ['string', 'null', 'boolean'] } },
  { type: 'object', properties: { a: { enum: ['x', 'y', 1, 2.5, true, null] }, b: { enum: [1, 2, 3] }, c: { enum: ['p', 'q'] }, d: { enum: [true] }, e: { type: 'null' } } },
  { type: 'object', properties: { a: { type: 'string', maxLength: 3 }, b: { type: 'string', pattern: '^[0-9]{2,4}$' }, c: { type: 'string', format: 'date' }, d: { type: 'string', format: 'email' }, e: { type: 'string', pattern: '^a+b$' } } },
  { type: 'object', properties: { a: { properties: { b: { type: 'string' } } }, n: { type: 'object', required: ['k'], properties: { k: { type: 'object', required: ['z'], properties: { z: { type: 'integer' } } } } } } },
  { type: 'object', properties: { a: { type: 'number', exclusiveMinimum: 0, exclusiveMaximum: 10 }, b: { type: 'integer' }, c: { type: 'number', multipleOf: 0.5 }, d: { type: ['integer', 'string'] }, e: { type: 'array', items: { type: 'array', items: { type: 'integer' } } } } },
  { type: 'object', required: ['a'], properties: { a: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['x'], properties: { x: { type: 'integer' }, y: { type: 'string' } } } } } },
  { type: 'object', properties: { a: { type: ['integer', 'number'] }, b: { type: 'string' }, c: { type: 'boolean' }, d: { type: 'object', properties: { x: { type: 'integer' } } }, e: { type: 'array', items: { type: 'string' } } } },
  { type: 'object', minProperties: 1, properties: { a: { type: 'string' }, b: { type: ['integer', 'number'] }, c: { type: 'boolean' }, id: { type: 'integer' } } },
  { type: 'object', maxProperties: 4, required: ['a'], properties: { a: { type: 'string' }, n: { type: 'object', minProperties: 1 } } },
  { type: 'array', items: { type: 'object', minProperties: 2, properties: { x: { type: 'integer' }, y: { type: 'string' } } } },
  { type: 'object' }, { type: 'array' }, {}, { type: 'object', additionalProperties: false, properties: { 'a"b': { type: 'integer' }, 'c\\d': { type: 'string' }, 'é': { type: 'boolean' } } },
  { type: 'object', properties: { id: { type: 'integer' } }, required: ['id', 'id2'] },
]
const V = schemas.map((s) => ({ s, n: new Validator(s) }))
// Document trees: objects are lists of [key, value] so a name can come twice; {raw} is text put in as is.
const RAWNUM = ['0', '-0', '1', '42', '-7', '1.0', '1.5', '2.5', '5', '10', '100', '1e2', '1E-2', '3.25', '0.5', '18446744073709551615', '9223372036854775808', '-9223372036854775808', '184467440737095516150', '123456789012345678901234567890', '1e400', '-1e400', '1e-400', '0.0', '2e0', '12345678901234567890.5', '01', '1.', '.5', '-', '+1', '1e', '0x10', '1_0', 'NaN', 'Infinity']
const STR = ['', 'x', 'y', 'p', 'ab', 'abc', 'abcd', '12', '123', '12345', 'aab', '2024-02-29', 'a@b.co', 'é', '日本', '😀', 'a"b', 'c\\d', 'line\nbreak', 'tab\t']
const RAWSTR = ['"\\u0041"', '"\\ud83d\\ude00"', '"\\ud800"', '"\\udc00x"', '"\\x41"', '"a\\qb"', '"\\u12"', '"\\u00e9"', '"\\n\\t\\"\\\\\\/"']
const KEYS = ['id', 'name', 'email', 'tags', 'score', 'active', 'items', 'a', 'b', 'c', 'd', 'e', 'n', 'k', 'z', 'x', 'y', 'pad', 'id2', 'a"b', 'c\\d', 'é']
const RAWKEY = ['"\\u0069d"', '"\\u0061"', '"na\\u006de"', '"a\\"b"', '"c\\\\d"', '"x\\u0000"', '"\\ud800"']
function val (d) {
  const r = ri(d > 3 ? 8 : 12)
  if (r < 2) return { raw: pick(RAWNUM.slice(0, 26)) }
  if (r === 2) return { raw: pick(RAWNUM) }
  if (r < 5) return pick(STR)
  if (r === 5) return { raw: pick(RAWSTR) }
  if (r === 6) return pick([true, false, null])
  if (r === 7) return { raw: pick(['true', 'false', 'null', 'tru', 'nul', 'falsee', 'True', 'none']) }
  if (r < 10) return obj(d + 1)
  return Array.from({ length: ri(5) }, () => val(d + 1))
}
function obj (d) { const n = ri(7); const o = { fields: [] }; for (let i = 0; i < n; i++) { const k = ri(12) === 0 ? { raw: pick(RAWKEY) } : pick(KEYS); o.fields.push([k, val(d)]) } if (n && ri(4) === 0) o.fields.push([o.fields[ri(n)][0], val(d)]); return o }
const ws = () => pick(['', '', '', ' ', '\n', '\t ', '\r\n'])
function text (v) {
  if (v === null || typeof v === 'boolean' || typeof v === 'number') return String(v)
  if (typeof v === 'string') return JSON.stringify(v)
  if (Array.isArray(v)) return '[' + ws() + v.map(text).join(ws() + ',' + ws()) + ws() + ']'
  if (v.raw !== undefined) return v.raw
  return '{' + ws() + v.fields.map(([k, x]) => (typeof k === 'string' ? JSON.stringify(k) : k.raw) + ws() + ':' + ws() + text(x)).join(',' + ws()) + ws() + '}'
}
// A document shaped for the schema, more or less.
function shaped (s, d) {
  if (ri(9) === 0 || d > 5) return val(d)
  const t = Array.isArray(s.type) ? pick(s.type) : s.type
  if (s.enum && ri(5)) { const e = pick(s.enum); return e }
  if (t === 'object' || (!t && s.properties)) { const o = { fields: [] }; const props = s.properties || {}; for (const k of Object.keys(props)) { if (ri(6)) o.fields.push([ri(25) === 0 && k === 'id' ? { raw: '"\\u0069d"' } : k, shaped(props[k], d + 1)]) } for (const k of s.required || []) if (!props[k] && ri(5)) o.fields.push([k, val(d + 1)]); if (ri(5) === 0) o.fields.push([pick(KEYS), val(d + 1)]); if (o.fields.length && ri(5) === 0) { const f = pick(o.fields); o.fields.splice(ri(o.fields.length + 1), 0, [f[0], ri(2) ? f[1] : (props[f[0]] ? shaped(props[f[0]], d + 1) : val(d + 1))]) } if (o.fields.length && ri(4) === 0) { const j = ri(o.fields.length); o.fields.splice(ri(j + 1), 0, [o.fields[j][0], val(d + 1)]) } if (ri(8) === 0) o.fields.reverse(); return o }
  if (t === 'array') return Array.from({ length: ri(ri(6) === 0 ? 40 : 5) }, () => s.items ? shaped(s.items, d + 1) : val(d + 1))
  if (t === 'integer') return { raw: pick(['1', '5', '10', '42', '100', '-5', '0', '1.0', '15', '2.5', '1e2', '18446744073709551615', '184467440737095516150', '-0']) }
  if (t === 'number') return { raw: pick(['1', '3.25', '0.5', '5', '9.99', '1e400', '-7', '2.5', '10', '0']) }
  if (t === 'string') return ri(8) === 0 ? { raw: pick(RAWSTR) } : pick(STR)
  if (t === 'boolean') return pick([true, false])
  if (t === 'null') return null
  return val(d)
}
const enc = new TextEncoder(); const dec = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
function bytes (t) {
  let b = Buffer.from(t)
  const m = ri(10)
  if (m < 5) return b
  if (b.length === 0) return b
  const i = ri(b.length)
  if (m === 5) return Buffer.concat([b.subarray(0, i), b.subarray(i + 1)])
  if (m === 6) { b = Buffer.from(b); b[i] = pick([0x22, 0x5c, 0x7b, 0x7d, 0x5b, 0x5d, 0x2c, 0x3a, 0x20, 0x30, 0x78, 0x00, 0x0a, 0xff, 0xc3, 0x80, 0x65, 0x2e, 0x2d]); return b }
  if (m === 7) return Buffer.concat([b.subarray(0, i), Buffer.from(pick([',', '"', '\\', '{', '}', '[', ']', ':', 'x', '1', ' ', '\u0000', '\ufeff', 'e', '.'])), b.subarray(i)])
  if (m === 8) return b.subarray(0, i)
  return Buffer.concat([b, Buffer.from(pick(['x', '}', ']', ' 1', ',', '\n\n', '\u0000', '{}', '"']))])
}
function reference (v, b) { let t; try { t = dec.decode(b) } catch { return false } if (t.charCodeAt(0) === 0xfeff) return false; let d; try { d = JSON.parse(t) } catch { return false } return v.validate(d).valid }

// 1. Made and damaged documents.
const made = (N, label) => {
  let accepted = 0; let long = 0
  for (let i = 0; i < N; i++) {
    const v = pick(V)
    let t = text(ri(5) === 0 ? val(0) : shaped(v.s, 0))
    if (t.length < 32 && ri(8)) t = t + ' '.repeat(32 - t.length + ri(8))
    if (ri(40) === 0) t = t.replace(/\[/, '[' + ' '.repeat(100))
    if (ri(60) === 0) { const d = pick([10, 47, 48, 49, 60, 200]); t = '{"a":' + '['.repeat(d) + t + ']'.repeat(d) + '}' }
    const b = bytes(t)
    if (b.length >= 32) long++
    const want = reference(v.n, b)
    if (want) accepted++
    assert.strictEqual(v.n.isValid(b), want, `isValid(bytes) is not validate() under ${JSON.stringify(v.s)} for ${JSON.stringify(b.toString('latin1'))}`)
  }
  assert.ok(accepted > N / 10 && accepted < N / 2, `the documents are a mix: ${accepted} of ${N} accepted`)
  console.log(`ok: ${N} made and damaged documents answer as validate() on the byte path${label}, ${accepted} accepted, ${long} of 32 bytes or more, ${schemas.length} schemas`)
}
made(60000, '')

// 2. Documents the older walk refused.
{
  const pad = ',"pad":"xxxxxxxxxxxxxxxxxxxxxxxxxxxx"}'
  const again = '{"a":1,"pad":"xxxxxxxxxxxxxxxxxxxxxxxxxxxx","a":'
  const cases = []
  for (const extra of [{}, { minProperties: 1 }]) {
    cases.push(
      [{ type: 'object', ...extra, properties: { a: { type: 'string' } } }, again + '"x"}', true],
      [{ type: 'object', ...extra, properties: { a: { type: 'boolean' } } }, again + 'true}', true],
      [{ type: 'object', ...extra, properties: { a: { type: 'object', properties: { b: { type: 'string' } } } } }, again + '{}}', true],
      [{ type: 'object', ...extra, properties: { a: { type: 'array', items: { type: 'string' } } } }, again + '[]}', true],
      [{ type: 'object', ...extra, properties: { a: { type: 'string' } } }, again + '2}', false],
      [{ type: 'object', ...extra, properties: { a: { type: ['integer', 'number'] } } }, '{"a":1.5' + pad, true],
      [{ type: 'object', ...extra, properties: { a: { type: ['integer', 'number'] } } }, '{"a":"1.5"' + pad, false],
      [{ ...extra, properties: { a: { properties: { b: { type: 'string' } } } } }, '{"a":1' + pad, true],
      [{ ...extra, properties: { a: { items: { type: 'string' } } } }, '{"a":1' + pad, true],
      [{ ...extra, properties: { a: { properties: { b: { type: 'string' } } } } }, '{"a":{"b":1}' + pad, false],
    )
  }
  for (const [schema, doc, want] of cases) {
    const v = new Validator(schema)
    assert.strictEqual(v.validate(JSON.parse(doc)).valid, want, `validate() under ${JSON.stringify(schema)} for ${doc}`)
    assert.strictEqual(v.isValid(Buffer.from(doc)), want, `isValid(bytes) under ${JSON.stringify(schema)} for ${doc}`)
  }
  console.log(`ok: ${cases.length} documents with a repeated name, a type list or a sub-schema without a type answer as validate()`)
}

// 3. Short documents, nesting and long integers.
{
  const v = new Validator(user)
  const short = [['{"id":4,"name":"A","email":""}', true], ['{"id":4,"name":5,"email":""}', false], ['{"id":4,"name":"A"}', false], ['{"id":4,"name":"A","email":""', false], ['{"id":4,"name":"A","email":""}x', false], ['{"id":4x,"name":"A","email":""}', false], ['{}', false], ['[]', false], ['{"id":1,"name":"A","email":"","z":tru}', false]]
  for (const [doc, want] of short) {
    assert.ok(doc.length < 40)
    assert.strictEqual(v.isValid(Buffer.from(doc)), want, `isValid(bytes) for ${doc}`)
  }
  const open = new Validator({ type: 'object', properties: { a: { type: 'array' }, n: { type: 'integer' } } })
  for (const depth of [1, 46, 47, 48, 49, 50, 300, 1022, 1023, 1024, 1025, 3000]) {
    const good = '{"n":1,"a":' + '['.repeat(depth) + ']'.repeat(depth) + '}'
    const bad = '{"n":"x","a":' + '['.repeat(depth) + ']'.repeat(depth) + '}'
    const cut = '{"n":1,"a":' + '['.repeat(depth) + ']'.repeat(depth - 1) + '}'
    assert.strictEqual(open.isValid(Buffer.from(good)), open.validate(JSON.parse(good)).valid, `nesting of ${depth}`)
    assert.strictEqual(open.isValid(Buffer.from(bad)), false, `nesting of ${depth}, refused by the schema`)
    assert.strictEqual(open.isValid(Buffer.from(cut)), false, `nesting of ${depth}, one bracket short`)
  }
  const whole = new Validator({ type: 'object', properties: { n: { type: 'integer' }, m: { type: 'number', maximum: 10 } } })
  for (const doc of ['{"n":184467440737095516150,"pad":"xxxxxxxxxxxxxxxx"}', '{"n":184467440737095516150x,"pad":"xxxxxxxxxxxxxxx"}', '{"n":1,"m":184467440737095516150,"pad":"xxxxxxxxxx"}', '{"n":1.5,"q":184467440737095516150,"pad":"xxxxxxxx"}', '{"n":1,"q":[184467440737095516150],"pad":"xxxxxxxx"}', '{"n":1,"q":1e400,"pad":"xxxxxxxxxxxxxxxxxxxxxxxxxxx"}', '{"n":1e400,"pad":"xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"}']) {
    const b = Buffer.from(doc)
    assert.strictEqual(whole.isValid(b), reference(whole, b), `isValid(bytes) for ${doc}`)
  }
  console.log('ok: documents under 32 bytes, nesting of 1 to 3,000 levels and integers past 64 bits answer as validate()')
}

// 4. Names by their length, and a document that does not end as it opened.
{
  // A name of 16 bytes or fewer is compared as two 8-byte words, a longer one
  // byte by byte, and one written with an escape after it is unescaped.
  const base = 'abcdefghijklmnopqrstuvwxyz0123456789ABCD'
  const names = [1, 2, 7, 8, 9, 15, 16, 17, 24, 40].map((n) => base.slice(0, n))
  names.push(base.slice(0, 15) + 'X', base.slice(0, 16) + 'X', base.slice(0, 16) + 'Y', base.slice(0, 7) + 'X', 'é'.repeat(8), 'é'.repeat(9), '')
  const properties = {}
  for (const n of names) properties[n] = { type: 'integer' }
  const closed = new Validator({ type: 'object', properties, additionalProperties: false })
  const open = new Validator({ type: 'object', properties, required: names })
  let checked = 0
  const same = (v, doc) => {
    const b = Buffer.from(doc)
    assert.strictEqual(v.isValid(b), reference(v, b), `isValid(bytes) for ${doc}`)
    checked++
  }
  const all = (value) => '{' + names.map((n) => JSON.stringify(n) + ':' + value(n)).join(',') + '}'
  assert.strictEqual(closed.isValid(Buffer.from(all(() => 1))), true)
  assert.strictEqual(open.isValid(Buffer.from(all(() => 1))), true)
  for (const n of names) {
    same(closed, all((k) => (k === n ? '"x"' : 1)))
    same(open, all((k) => (k === n ? '1.5' : 1)))
    // The name alone, at the end of the document, with and without a wrong value.
    same(closed, `{${JSON.stringify(n)}:1}`)
    same(closed, `{${JSON.stringify(n)}:"x"}`)
    // One byte changed, one dropped and one added: not a listed name.
    for (const other of [n.slice(0, -1) + '#', n.slice(0, -1), n + '#', '#' + n.slice(1)]) {
      same(closed, `{${JSON.stringify(other)}:1,"padding":"xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"}`)
      same(closed, `{${JSON.stringify(other)}:1}`)
    }
    // Written with an escape.
    if (n.length) same(closed, `{"\\u00${n.charCodeAt(0).toString(16).padStart(2, '0')}${n.slice(1)}":"x"}`)
  }
  const v = new Validator(user)
  for (const [doc, want] of [
    ['[1,2}', false], ['{"a":1} ]', false], ['{"id":4,"name":"A","email":""} }', false], ['{"id":4,"name":"A","email":""}]', false],
    ['{"id":4,"name":"A","email":""} \n\t\r ', true], [' \n\t\r {"id":4,"name":"A","email":""}', true], ['{"id":4,"name":"A","email":""}\f', false],
    ['{"id":4,"name":"A","email":""}\u0000', false], ['{"id":4,"name":"A","email":"" ', false], ['{', false], ['[', false], [' { ', false], ['{}', false], ['[]', false], ['[ ]', false],
    ['{"id":4,"name":"A","email":""}' + ' '.repeat(100) + 'x', false], ['{"id":4,"name":"A","email":""}' + ' '.repeat(100), true],
  ]) {
    const b = Buffer.from(doc)
    assert.strictEqual(reference(v, b), want, `validate() for ${JSON.stringify(doc)}`)
    assert.strictEqual(v.isValid(b), want, `isValid(bytes) for ${JSON.stringify(doc)}`)
    checked++
  }
  const list = new Validator({ type: 'array', items: { type: 'integer' } })
  for (const [doc, want] of [['[1,2]', true], ['[1,2] ', true], ['[1,2}', false], ['[1,2]]', false], ['[1,2', false], ['[1,2],', false], ['[]', true], ['[ ]', true]]) {
    assert.strictEqual(list.isValid(Buffer.from(doc)), want, `isValid(bytes) for ${doc}`)
    checked++
  }
  console.log(`ok: ${checked} documents with names of 0 to 40 bytes, and with an end that does not close what the start opened, answer as validate()`)
}

// 5. JSONTestSuite.
{
  const dir = path.join(__dirname, 'json_test_suite', 'test_parsing')
  if (!fs.existsSync(dir)) {
    console.log('skipped: tests/json_test_suite is not checked out')
  } else {
    const vs = [new Validator({}), new Validator({ type: ['object', 'array', 'string', 'number', 'boolean', 'null'] }), new Validator({ type: 'array', items: {} }), new Validator({ properties: { a: { type: 'string' } } })]
    let y = 0; let n = 0; let i = 0
    for (const name of fs.readdirSync(dir).sort()) {
      if (!name.endsWith('.json')) continue
      const raw = fs.readFileSync(path.join(dir, name))
      for (const padded of [raw, Buffer.concat([raw, Buffer.alloc(40, 0x20)])]) {
        for (const v of vs) {
          const want = reference(v, padded)
          assert.strictEqual(v.isValid(padded), want, `${name}${padded === raw ? '' : ' with trailing spaces'}: isValid(bytes) is not validate()`)
          if (name.startsWith('y_')) assert.strictEqual(reference(vs[0], padded), true, `${name} is JSON`)
          if (name.startsWith('n_')) assert.strictEqual(v.isValid(padded), false, `${name} is not JSON`)
        }
      }
      if (name.startsWith('y_')) y++; else if (name.startsWith('n_')) n++; else i++
    }
    console.log(`ok: JSONTestSuite, ${y} y_ files accepted under the open schema, ${n} n_ files refused, ${i} i_ files as JSON.parse reads them, each as it is and with trailing spaces, 4 schemas`)
  }
}

// 6. Count bounds, long property lists and schemas nested past the 48
// containers the walk keeps in place: names that come twice, among the listed
// ones and the others, names written with an escape, objects inside the
// counted one, and every line call on the same documents.
{
  const many = (n, type) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`f${i}`, { type }]))
  const nest = (n, inner) => { let s = inner; for (let i = 0; i < n; i++) s = i % 3 === 2 ? { type: 'array', items: s } : { type: 'object', properties: { n: s }, ...(i % 7 === 0 ? { minProperties: 2 } : {}) }; return s }
  const counted = []
  for (const min of [undefined, 1, 2, 3, 5, 16, 17, 20]) {
    for (const max of [undefined, 0, 1, 3, 5, 16, 20]) {
      if (min === undefined && max === undefined) continue
      const c = { type: 'object', ...(min === undefined ? {} : { minProperties: min }), ...(max === undefined ? {} : { maxProperties: max }) }
      counted.push(c, { ...c, properties: many(4, 'integer') }, { ...c, properties: many(4, 'integer'), required: ['f0', 'g'] })
      if (min === 2 || max === 3) counted.push({ ...c, properties: many(6, 'integer'), additionalProperties: false }, { type: 'array', items: c }, { type: 'object', properties: { f0: c, f1: { ...c, properties: many(3, 'integer') } } })
    }
  }
  const wide = [
    { type: 'object', properties: many(65, 'integer') }, { type: 'object', properties: many(80, 'integer'), required: ['f0', 'f63', 'f64', 'f79'] },
    { type: 'object', properties: many(80, 'integer'), additionalProperties: false }, { type: 'object', properties: many(300, 'integer'), minProperties: 2 },
    { type: 'object', properties: many(80, 'integer'), minProperties: 3, maxProperties: 70 }, { type: 'object', properties: { f0: { type: 'object', properties: many(70, 'integer') }, f1: { type: 'integer' } } },
  ]
  const deep = [47, 48, 49, 60, 150].map((n) => nest(n, { type: 'integer', minimum: 2 }))
  const key = (n) => { const k = 'f' + ri(n); return ri(25) === 0 ? `"\\u0066${k.slice(1)}"` : ri(8) === 0 ? pick(['"g"', '"h"', '"\\u0067"', '"g "', '"gg"', '""', '"a name longer than sixteen bytes"']) : `"${k}"` }
  const member = (n, d) => `${key(n)}${ws()}:${ws()}${ri(7) === 0 ? pick(['"x"', 'null', '1.5', 'tru', '[1,{"f0":1,"f0":2}]', '{"g":{"g":1}}']) : d > 0 && ri(4) === 0 ? object(4, d - 1) : ri(5)}`
  const object = (n, d) => { const c = pick([0, 1, 2, 3, 4, 5, 6, 15, 17, 21]); return `{${Array.from({ length: c }, () => member(n, d)).join(',' + ws())}${ws()}}` }
  const inOrder = (n) => { const from = ri(3); const f = Array.from({ length: n - from }, (_, i) => `"f${i + from}":${ri(200) === 0 ? '"x"' : i}`); if (ri(3) === 0) f.splice(ri(f.length + 1), 0, `"f${ri(n)}":${pick(['"x"', '7'])}`); if (ri(6) === 0) f.reverse(); return `{${f.join(',')}}` }
  const nested = (s, d) => {
    if (ri(400) === 0) return pick(['1', '"x"', '[]', '{}', 'nul'])
    if (s.type === 'integer') return pick(['1', '2', '3', '5', '"x"', '2.0'])
    if (s.type === 'array') return `[${ri(20) === 0 ? '' : nested(s.items, d + 1)}]`
    const more = s.minProperties || ri(10) === 0 ? pick([',"o":1', ',"o":[{}]', ri(8) ? ',"o":1' : '', ri(40) ? ',"o":1' : ',"n":1']) : ''
    return `{${ri(300) === 0 ? '' : `"n":${nested(s.properties.n, d + 1)}`}${more}}`
  }
  const wrap = (s, t) => s.type === 'array' ? `[${Array.from({ length: ri(4) }, () => object(4, 1)).join(',')}]` : t
  const sets = [[counted, 40000, (s) => wrap(s, object(6, 2))], [wide, 6000, (s) => ri(2) ? inOrder(pick([65, 70, 80, 81])) : object(90, 1)], [deep, 6000, (s) => nested(s, 0)]]
  for (const [list, N, make] of sets) {
    const vs = list.map((s) => ({ s, n: new Validator(s), docs: [], wants: [] }))
    let accepted = 0
    for (let i = 0; i < N; i++) {
      const v = pick(vs)
      const t = make(v.s)
      const b = ri(6) ? Buffer.from(t) : bytes(t)
      const want = reference(v.n, b)
      if (want) accepted++
      assert.strictEqual(v.n.isValid(b), want, `isValid(bytes) is not validate() under ${JSON.stringify(v.s).slice(0, 400)} for ${JSON.stringify(b.toString('latin1'))}`)
      if (b.length > 0 && !b.includes(10)) { v.docs.push(b); v.wants.push(want) }
    }
    let lines = 0
    for (const v of vs) {
      for (const end of ['', '\n']) {
        const nd = Buffer.concat(v.docs.flatMap((b, i) => i === v.docs.length - 1 ? [b, Buffer.from(end)] : [b, Buffer.from(i % 5 ? '\n' : '\n\n')]))
        assert.deepStrictEqual(v.n.isValidNDJSON(nd), v.wants, 'isValidNDJSON')
        assert.deepStrictEqual(v.n.isValidParallel(nd), v.wants, 'isValidParallel')
        assert.strictEqual(v.n.countValid(nd), v.wants.filter(Boolean).length, 'countValid')
      }
      assert.strictEqual(v.n.batchIsValid(v.docs), v.wants.filter(Boolean).length, 'batchIsValid')
      // Few lines take another loop than many do.
      for (let i = 0; i + 2 < v.docs.length; i += 41) assert.deepStrictEqual(v.n.isValidParallel(Buffer.concat([v.docs[i], Buffer.from('\n'), v.docs[i + 1]])), v.wants.slice(i, i + 2))
      lines += v.docs.length
    }
    assert.ok(accepted > N / 20 && accepted < N * 0.95, `the documents are a mix: ${accepted} of ${N} accepted`)
    console.log(`ok: ${N} documents under ${list.length} schemas with ${list === counted ? 'a count bound' : list === wide ? 'more than 64 properties' : '47 to 150 levels'} answer as validate(), ${accepted} accepted, ${lines} of them on each line call too`)
  }
}
