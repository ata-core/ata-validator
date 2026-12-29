// The format pieces a page imports are ES module twins of the CommonJS files
// (scripts/gen-group-copies.js esm()). test_group_copies_sync.js holds each
// twin to the text the generator writes. This holds what the generator wrote
// to the file it was written from: the same statements once imports, exports
// and comments are set aside, every function and expression a twin exports
// the same text as its file's, and the same answers on the suite's format
// documents and on copies of them changed in one to three places, for every
// per-name piece and both groups.
import assert from 'node:assert'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
const require = createRequire(import.meta.url)
// IDNA2008 registered, as the Node entries have it: both sides find it the
// same way, through the stand-in, so the xn-- answers are compared too.
require('../idna.js')
const LIB = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'lib')
const suite = require('./suite-loader.js')

const twins = []
// The twins no export names sit in lib/twins, their files in lib/features.
const jsOf = (t) => t.replace(/^twins\//, 'features/').replace(/\.mjs$/, '.js')
for (const dir of ['fmt', 'features', 'twins', '.']) for (const f of fs.readdirSync(path.join(LIB, dir))) if (f.endsWith('.mjs') && fs.existsSync(path.join(LIB, jsOf(path.posix.join(dir, f)))) && (dir !== '.' || f === 'uri-core.mjs' || f === 'idna.browser.mjs')) twins.push(path.posix.join(dir, f))
// 32 since isDigit is read by the IPv6 check alone and sits in its module.
assert.ok(twins.length >= 32, `only ${twins.length} twins found`)

// The statements: no comment, no blank line, no line that only imports or exports.
const body = (text) => text.replace(/require\('[^']+'\)\./g, '').split('\n').map((l) => l.replace(/\s+$/, ''))
  .filter((l) => l !== '' && !/^\s*\/\//.test(l) && !/^(?:'use strict';|import |export |module\.exports = |const \{ [\w$, ]+ \} = require\(|const feature = )/.test(l)).join('\n')
// A function's text, with a name its file reads through require() written as
// the twin writes it, imported.
const text = (f) => String(f).replace(/require\('[^']+'\)\./g, '')
const same = (a, b, what) => {
  if (typeof b === 'function') assert.strictEqual(text(a), text(b), what)
  else if (b instanceof RegExp) assert.strictEqual(String(a), String(b), what)
  else if (b && typeof b === 'object' && b.checks) {
    assert.strictEqual(a.name, b.name, what + ': name'); assert.ok(Object.isFrozen(a), what + ': frozen')
    // A format or uri twin is also the piece the table core takes: it adds
    // the piece's marks, `e` and `shared`, and nothing else.
    assert.deepStrictEqual(Object.keys(a).filter((k) => k !== 'e' && k !== 'shared'), Object.keys(b), what + ': members')
    if ('e' in a) assert.ok(a.shared === 1 && !b.idna, what + ': the marks of a piece, on a check that needs no IDNA')
    assert.deepStrictEqual(Object.keys(a.checks), Object.keys(b.checks), what + ': checks')
    for (const k of Object.keys(b.checks)) assert.strictEqual(String(a.checks[k]), String(b.checks[k]), what + ': the check of ' + k)
    if (b.idna) assert.strictEqual(String(a.idna), String(b.idna), what + ': idna')
  } else assert.fail(what + ': an export of a kind this test does not compare')
}
const mods = new Map()
for (const t of twins) {
  const js = jsOf(t)
  assert.strictEqual(body(fs.readFileSync(path.join(LIB, t), 'utf8')), body(fs.readFileSync(path.join(LIB, js), 'utf8')), `lib/${t} holds the statements of lib/${js}`)
  const a = await import(pathToFileURL(path.join(LIB, t)).href); const b = require(path.join(LIB, js))
  assert.deepStrictEqual(Object.keys(a).sort(), Object.keys(b).sort(), `lib/${t} exports what lib/${js} exports`)
  for (const k of Object.keys(b)) same(a[k], b[k], `lib/${t} ${k}`)
  mods.set(t, [a, b])
}
// formatsOff has no twin: its import form is the table piece (lib/core/table/pieces/formatsOff.mjs).
assert.ok(!fs.existsSync(path.join(LIB, 'features/formatsOff.mjs')))

// The answers: each twin's checks against its file's, name by name.
let seed = 5; const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >>> 12) % n }
const CH = '0123456789abcdefABCDEFxzZtT:-+.@/[]%"\\ _~!#?=&nNpPvVI6ä\n'
const mutate = (s) => { const r = rnd(5); const i = rnd(s.length + 1); const c = CH[rnd(CH.length)]; return r === 0 ? s.slice(0, i) + c + s.slice(i) : r === 1 ? s.slice(0, i) + s.slice(i + 1) : r === 2 ? s.slice(0, i) + c + s.slice(i + 1) : r === 3 ? s.slice(0, i) + s.slice(i, i + 3) + s.slice(i) : s + c }
const strings = new Set(['', 'a@b.co', '"q u"@x.y', 'a@[IPv6:::1]', 'a@[1.2.3.4]', 'http://[fe80::1%25en0]:80/x?y#z', 'http://[v1.x]/', 'xn--nxasmq6b.com', 'ab--cd.com', '2024-02-29T23:59:60Z', '23:59:60+00:00', '2eb8aa08-aa98-11ea-b4aa-73b441d16380', '/a~0b/~1', '1/a', 'P1Y2M3DT4H', '{a}/b{?c*}', '::ffff:1.2.3.4', 'ä@ü.de', 'http://ä.com/é'])
for (const dialect of ['draft2020-12', 'draft2019-09', 'draft7']) for (const f of fs.readdirSync(suite.ROOT)) {
  const m = /^format-(.+)\.json$/.exec(f)
  if (m) for (const g of suite.formatCases(dialect, m[1])) for (const t of g.tests) if (typeof t.data === 'string') strings.add(t.data)
}
const seeds = [...strings]
assert.ok(seeds.length > 300, `only ${seeds.length} format strings read; is tests/suite checked out?`)
const all = seeds.slice()
for (let i = 0; i < 40000; i++) { let s = seeds[rnd(seeds.length)]; for (let k = 1 + rnd(3); k > 0; k--) s = mutate(s); all.push(s) }
let asked = 0; let accepted = 0; let pieces = 0
for (const [t, [a, b]] of mods) {
  for (const k of Object.keys(b)) {
    if (!b[k] || typeof b[k] !== 'object' || !b[k].checks) continue
    pieces++
    for (const name of Object.keys(b[k].checks)) {
      const f = a[k].checks[name]; const g = b[k].checks[name]
      for (const s of all) { const w = g(s); if (f(s) !== w) assert.fail(`lib/${t} ${name} on ${JSON.stringify(s)}: the twin ${!w}, the file ${w}`); asked++; if (w) accepted++ }
    }
  }
}
assert.ok(pieces >= 21, `only ${pieces} pieces compared`)
assert.ok(accepted > asked / 200, `only ${accepted} of ${asked} answers were an acceptance`)
console.log(`ok: ${twins.length} ES module twins hold their files' statements and exports; ${pieces} pieces answer alike on ${all.length} strings each check, ${asked} answers, ${accepted} accepting`)
