'use strict'

// The two steps that make the release tarball smaller (scripts/pack-release.js):
// the order of its files and the gzip that takes longer. Neither may change
// what is unpacked, and a tarball the first cannot read in full stops the
// pack.

const assert = require('node:assert')
const crypto = require('node:crypto')
const zlib = require('node:zlib')
const { denseGzip } = require('../scripts/dense-gzip')
const { reorder, members } = require('../scripts/tar-order')

// Bytes from a fixed seed, the same in every run.
let seed = 7
const byte = () => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return seed >>> 16 & 255 }
const bytes = (n, f = byte) => Buffer.from(Array.from({ length: n }, f))
const far = bytes(300)
const INPUTS = {
  empty: Buffer.alloc(0),
  'one byte': Buffer.from('a'),
  'two bytes': Buffer.from('ab'),
  'every byte': bytes(256, (_, i) => i),
  'one byte repeated': Buffer.alloc(100000, 97),
  'a run of 258, 259 and 260': Buffer.concat([Buffer.alloc(258, 1), Buffer.from([2]), Buffer.alloc(259, 1), Buffer.from([3]), Buffer.alloc(260, 1)]),
  'nothing repeats': bytes(70000),
  'few letters': bytes(60000, () => 97 + (byte() & 3)),
  'a match 32,768 back': Buffer.concat([far, bytes(32768 - 300), far]),
  'a match 32,769 back': Buffer.concat([far, bytes(32769 - 300), far]),
  'text, then noise, then text': Buffer.concat([Buffer.from('const a = require("./a");\n'.repeat(900)), bytes(9000), Buffer.from('module.exports = { a };\n'.repeat(900))]),
  'this file': require('node:fs').readFileSync(__filename),
}
for (const [name, data] of Object.entries(INPUTS)) {
  const packed = denseGzip(data)
  assert.ok(zlib.gunzipSync(packed).equals(data), `${name}: unpacks to what was given`)
  assert.ok(packed.equals(denseGzip(data)), `${name}: the same bytes twice`)
}
for (const name of ['few letters', 'text, then noise, then text', 'this file']) {
  assert.ok(denseGzip(INPUTS[name]).length < zlib.gzipSync(INPUTS[name], { level: 9 }).length, `${name}: smaller than zlib's`)
}

// ---- the order
const header = (name, size, type = '0', prefix = '') => {
  const h = Buffer.alloc(512)
  h.write(name, 0); h.write('000644 \0', 100); h.write(size.toString(8).padStart(11, '0') + ' ', 124); h.write('        ', 148); h.write(type, 156); h.write('ustar\0' + '00', 257); h.write(prefix, 345)
  h.write(h.reduce((a, b) => a + b, 0).toString(8).padStart(6, '0') + '\0 ', 148)
  return h
}
const file = (name, text, type, prefix) => { const b = Buffer.from(text); return Buffer.concat([header(name, b.length, type, prefix), b, Buffer.alloc((512 - b.length % 512) % 512)]) }
const end = Buffer.alloc(1024)
const words = (s) => Array.from({ length: 200 }, (_, i) => `${s}Name${i}`).join(' ')
const tar = Buffer.concat([file('p/a.js', words('first')), file('p/b.js', words('second')), file('p/c.js', words('first') + ' more'), file('p/empty.js', ''), file('long.js', words('second'), '0', 'p/deep'), end])
const list = (t) => members(t).files.map((f) => f.name + ' ' + crypto.createHash('sha256').update(f.bytes).digest('hex')).sort()
const ordered = reorder(tar)
assert.deepStrictEqual(list(ordered), list(tar), 'the same members, headers included')
assert.strictEqual(ordered.length, tar.length)
assert.ok(ordered.equals(reorder(tar)), 'the same order twice')
assert.ok(reorder(ordered).equals(ordered), 'whatever order they came in')
const names = members(ordered).files.map((f) => f.name)
assert.strictEqual(Math.abs(names.indexOf('p/a.js') - names.indexOf('p/c.js')), 1, 'files that share their text are neighbors')
assert.ok(names.includes('p/deep/long.js'), 'a name in two parts')

// The kept order: the files it names in that order, one it does not name put
// somewhere, one that is gone passed over.
const kept = Buffer.concat([file('package/a.js', words('first')), file('package/new.js', words('second')), file('package/b.js', words('third')), file('package/c.js', words('second')), end])
const byList = reorder(kept, ['c.js', 'gone.js', 'a.js', 'b.js'])
assert.deepStrictEqual(list(byList), list(kept), 'the same members by the list')
assert.deepStrictEqual(members(byList).files.map((f) => f.name).filter((n) => n !== 'package/new.js'), ['package/c.js', 'package/a.js', 'package/b.js'])

const one = file('p/a.js', 'a')
for (const [what, bad, message] of [
  ['a link', [file('p/l', '', '2'), end], /"p\/l" is not a regular file/],
  ['a directory', [file('p/d', '', '5'), end], /not a regular file/],
  ['an extended header', [file('p/x', '18 path=p/other.js\n', 'x'), one, end], /not a regular file/],
  ['a global header', [file('p/g', '', 'g'), one, end], /not a regular file/],
  ['a name twice', [one, one, end], /p\/a\.js is there twice/],
  ['a file cut short', [header('p/a.js', 5000), Buffer.alloc(512, 1)], /cut short/],
  ['no end', [one], /no plain end/],
  ['text after the end', [one, end, Buffer.from('x'.repeat(512))], /no plain end/],
  ['a header of another kind', [Buffer.alloc(512, 65), end], /not a regular file/],
]) assert.throws(() => reorder(Buffer.concat(bad)), message, what)

console.log(`ok: ${Object.keys(INPUTS).length} inputs unpack to what was given, a tarball keeps its members in another order, 9 it cannot read are refused`)
