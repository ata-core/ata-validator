'use strict'
// The IPv4 and duration readers of functions compiled in this process answer
// as the expressions modules are written with (lib/js-compiler.js).
process.env.ATA_NO_SMALL_TWIN = '1'
const assert = require('node:assert')
const { _internal } = require('../lib/js-compiler.js')
const F = require('../lib/formats.js')
const { Validator } = require('..')
const make = (text, name) => { const f = new Function(text + ';return ' + name)(); return (s) => f.test(s) }

let seed = 11
const r = (m) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % m
const pick = (a) => a[r(a.length)]
const FORMATS = {
  ipv4: {
    expression: F.IPV4, reader: make(_internal.ip4Reader(), '_ip4'),
    seeds: ['192.168.0.1', '0.0.0.0', '255.255.255.255', '1.2.3.4', '256.1.1.1', '01.2.3.4', '1.2.3', '1.2.3.4.5', '1.2.3.4\n', ''],
    parts: ['.', '.', '0', '1', '25', '255', '256', '99', '00', '-', ' ', 'a', '\u0663', '\uff11', '/']
  },
  duration: {
    expression: F.DURATION_RE, reader: make(_internal.DURATION_READER, '_dur'),
    seeds: ['P1Y2M3DT4H5M6S', 'P1D', 'PT1S', 'P2W', 'PT36H', 'P', 'PT', 'P1YT', 'P1Y3D', 'P1W2D', 'P1D2W', 'PT1W', 'P1DT2M1H', 'P1D\n', 'P0000000000000001D', ''],
    parts: [...'PTYMWDHS0123456789.- p', '1Y', '2M', '3D', '4H', '5M', '6S', 'T', '\u0663']
  }
}
let n = 0
for (const [format, { expression, reader, seeds, parts }] of Object.entries(FORMATS)) {
  let accepted = 0
  const held = (s) => { n++; const want = expression.test(s); if (want) accepted++; if (reader(s) !== want) assert.fail(`${format} on ${JSON.stringify(s)}: the expression says ${want}`) }
  seeds.forEach(held)
  // Every address part and its neighbours, at each of the four places.
  if (format === 'ipv4') for (let v = 0; v < 1100; v++) for (let at = 0; at < 4; at++) { const p = [1, 20, 255, 0]; p[at] = v; held(p.join('.')); p[at] = '0' + v; held(p.join('.')) }
  for (let i = 0; i < 400000; i++) {
    let s = r(3) ? pick(seeds) : ''
    for (let k = r(5); k >= 0; k--) { const at = r(s.length + 1); s = s.slice(0, at) + pick(parts) + s.slice(at + r(3)) }
    held(s)
  }
  assert.ok(accepted > 3000, `${format}: ${accepted} accepted`)
  // And what a validator answers, in the compiled form and the interpreted one.
  const schema = { type: 'object', properties: { a: { format }, b: { type: 'string', format } } }
  const [a, b] = [new Validator(schema), new Validator(schema, { engine: 'interpreter' })]
  for (const s of [...seeds, 1, null]) for (const d of [{ a: s }, { b: s }]) for (let k = 0; k < 3; k++) { n++; assert.strictEqual(a.validate(d).valid, b.validate(d).valid, JSON.stringify(d)) }
}
// The error generators write these checks inline, next to their own names: a
// local of the reader called `_e` hid the error list there.
for (const format of ['ipv4', 'ipv6', 'duration']) for (const schema of [{ type: 'string', format }, { type: 'object', properties: { a: { format }, b: { format } } }, { anyOf: [{ format }, { type: 'number' }] }]) {
  const bad = ['1.2.3.256', '::ffff:1.2.3.256', '1.2.3', 'P1', '::1.2.3.04']
  for (const s of bad) for (const d of [s, { a: s, b: s }]) {
    const [a, b] = [new Validator(schema, { allErrors: true }), new Validator(schema, { allErrors: true, engine: 'interpreter' })].map((v) => { const r = v.validate(d); return JSON.stringify([r.valid, (r.errors || []).map((e) => [e.keyword, e.instancePath, e.schemaPath, e.message])]) })
    n++; assert.strictEqual(a, b, JSON.stringify([schema, d]))
  }
}
console.log(`ok: ${n} answers of the ipv4 and duration readers are those of the expressions`)
