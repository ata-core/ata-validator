'use strict'

// A bound of the linear-time pattern engine (lib/safe-regex.js and its
// copy lib/kernels/safe-re.mjs).
//
// 1. Compiling a pattern takes work bounded by the instruction budget and the
//    pattern's length, never by a number written inside `{}`. A counted repeat
//    of a group that emits nothing, `(){99999999999999999999}`, ran every pass
//    and the first call on the schema never returned. Each case runs in a
//    child process with a time limit, so a stall fails here instead of hanging
//    the suite, on every path a pattern takes: the engine, its kernel copy,
//    the Validator with and without code generation, a module of `ata build`,
//    and the browser entry.

const assert = require('node:assert')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { pathToFileURL } = require('node:url')

const root = path.join(__dirname, '..')
const BIG = '1' + '0'.repeat(400)
// [pattern, a pattern that means the same without the empty repeat]
const SAME = [
  ['^(a|a)*(){99999999999999999999}$', '^(a|a)*$'],
  ['(a|a)*(){4000000000}b', '(a|a)*b'],
  ['^(a|a)*((){100000}){100000}$', '^(a|a)*$'],
  ['^(a|a)*(){' + BIG + '}$', '^(a|a)*$'],
  ['^(a|a)*(b{0}){9999999999}c$', '^(a|a)*c$'],
  ['^(a|a)*((){5}){99999999999,}$', '^(a|a)*$'],
  ['^(a|a)*(?:(?:){7}){99999999999}(a|a)*$', '^(a|a)*(a|a)*$'],
  ['^((a|a)*(){99999999999}){3}$', '^((a|a)*){3}$'],
]
// Refused by the engine, at once.
const REFUSED = [
  ['^(a|a)*(){3,99999999999999}$', 'pattern expands past the instruction budget'],
  ['^(a|a)*(|){9999999999}$', 'pattern expands past the instruction budget'],
  ['^(a|a)*(^){9999999999}b$', 'pattern expands past the instruction budget'],
  ['^(a|a)*b{' + BIG + '}$', 'pattern expands past the instruction budget'],
]
// Nested past the stack: the engine throws at once (the stack's RangeError),
// which every caller that asks patternIsSafe reads as a refusal.
const DEEP = [5000, 20000].map((n) => '^' + '('.repeat(n) + '(a|a)*' + ')'.repeat(n) + '$')
const DOCS = ['', 'a', 'aa', 'aab', 'c', 'aac', 'a'.repeat(40) + '!', 'a'.repeat(3000) + '!']
const LIMIT = 30000

if (process.argv[2] === '--child') {
  const mode = process.argv[3]
  const say = (label, answer) => fs.writeSync(1, JSON.stringify([label, answer]) + '\n')
  ;(async () => {
    if (mode === 'engine' || mode === 'kernel') {
      const { compileSafe } = mode === 'engine' ? require('../lib/safe-regex') : await import(pathToFileURL(path.join(root, 'lib', 'kernels', 'safe-re.mjs')))
      SAME.forEach(([p], k) => { const m = compileSafe(p); say('same ' + k, DOCS.map((d) => m.test(d))) })
      REFUSED.forEach(([p], k) => { let got; try { compileSafe(p); got = 'compiled' } catch (e) { got = e.constructor.name + ': ' + e.message } say('refused ' + k, got) })
      DEEP.forEach((p, k) => { let got; try { compileSafe(p); got = 'compiled' } catch (e) { got = e.constructor.name } say('deep ' + k, got) })
      return
    }
    let make
    if (mode === 'validator' || mode === 'validator-noeval') {
      process.env.ATA_NO_SMALL_TWIN = '1'
      if (mode === 'validator-noeval') {
        process.env.ATA_NO_NATIVE = '1'
        const Real = Function
        globalThis.eval = () => { throw new EvalError('eval is blocked') }
        globalThis.Function = new Proxy(Real, { construct () { throw new EvalError('new Function is blocked') }, apply () { throw new EvalError('Function() is blocked') } })
      }
      const { Validator } = require('../index.js')
      make = (p) => { const v = new Validator({ type: 'string', pattern: p }); return (d) => [v.validate(d).valid, v.isValidObject(d)] }
    } else if (mode === 'module') {
      const { toStandaloneModule } = require('../build')
      make = (p) => {
        const src = toStandaloneModule({ type: 'string', pattern: p }, { format: 'cjs', patternTables: 'never' })
        const m = { exports: {} }
        new Function('module', 'exports', src)(m, m.exports)
        return (d) => [m.exports.isValid(d), src.includes('__ataSafeRe')]
      }
    } else if (mode === 'browser') {
      const { Validator } = await import(pathToFileURL(path.join(root, 'index.v2.browser.mjs')))
      make = (p) => { const v = new Validator({ type: 'string', pattern: p }); return (d) => [v.validate(d).valid, v.isValidObject(d)] }
    }
    SAME.forEach(([p], k) => { const f = make(p); say('same ' + k, DOCS.map((d) => f(d))) })
  })().catch((e) => { say('threw', String(e && e.stack || e)); process.exit(1) })
  return
}

// 1. Every path answers every pattern within the limit, as the engine answers
// the pattern without its empty repeat. The platform RegExp is asked only
// about the short documents: on the long ones these patterns are the ones it
// backtracks on without end.
const want = SAME.map(([, same]) => { const m = require('../lib/safe-regex').compileSafe(same); return DOCS.map((d) => { const a = m.test(d); if (d.length < 8) assert.strictEqual(a, new RegExp(same, 'u').test(d), same + ' on ' + JSON.stringify(d)); return a }) })
const counts = {}
for (const mode of ['engine', 'kernel', 'validator', 'validator-noeval', 'module', 'browser']) {
  const t = Date.now()
  const r = spawnSync(process.execPath, [__filename, '--child', mode], { encoding: 'utf8', timeout: LIMIT, cwd: root })
  const lines = (r.stdout || '').split('\n').filter(Boolean).map((l) => JSON.parse(l))
  const got = new Map(lines)
  const next = SAME.findIndex((x, k) => !got.has('same ' + k))
  assert.ok(!(r.error && r.error.code === 'ETIMEDOUT'), `${mode}: no answer in ${LIMIT} ms${next >= 0 ? ' for ' + JSON.stringify(SAME[next][0].slice(0, 60)) : ''}`)
  assert.strictEqual(r.status, 0, `${mode}: ${r.stderr || (got.get('threw') || '')}`)
  SAME.forEach(([p], k) => {
    const a = got.get('same ' + k)
    assert.ok(a, `${mode}: no answer for ${p.slice(0, 60)}`)
    DOCS.forEach((d, j) => {
      const verdicts = Array.isArray(a[j]) ? (mode === 'module' ? [a[j][0]] : a[j]) : [a[j]]
      for (const v of verdicts) assert.strictEqual(v, want[k][j], `${mode}: ${p.slice(0, 60)} on ${JSON.stringify(d.slice(0, 20))} (${d.length} characters)`)
    })
    // The module carries the engine for these patterns: the answer is the embed's.
    if (mode === 'module') assert.ok(a.every((x) => x[1] === true), `module: ${p.slice(0, 60)} was not written for the engine`)
  })
  if (mode === 'engine' || mode === 'kernel') {
    REFUSED.forEach(([p, message], k) => assert.strictEqual(got.get('refused ' + k), 'Error: ' + message, `${mode}: ${p.slice(0, 40)} (${p.length} characters)`))
    DEEP.forEach((p, k) => assert.strictEqual(got.get('deep ' + k), 'RangeError', `${mode}: ${p.length} characters of nesting`))
  }
  counts[mode] = Date.now() - t
}

console.log(`ok: ${SAME.length} patterns with an empty counted repeat answer on 6 paths within ${LIMIT} ms each (${Object.entries(counts).map(([k, v]) => k + ' ' + v + ' ms').join(', ')}), ${REFUSED.length + DEEP.length} refused at once`)
