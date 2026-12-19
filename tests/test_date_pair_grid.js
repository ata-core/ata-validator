'use strict'
// The single check for a date or date-time format beside the pattern a schema
// converter writes for it (lib/js-compiler.js, datePair; the claim is proved
// in tests/test_date_pair_proof.js). Here the generated code is held to it:
//
// - the verdict generator takes the single check where it should, and only
//   there: the exact pattern text, the built-in format, no format of the
//   caller's under that name, format assertion on, a function this process
//   runs (the text written into modules keeps both checks);
// - on a widened grid (fraction lengths, offsets, non-ASCII digits, trailing
//   newlines, leap seconds and leap years, fields out of range) the verdict
//   equals the format's check and the pattern's RegExp together;
// - every verdict equals "the error list is empty", through the verdict, the
//   combined and the error generator, the Validator, and a built module.
//
// node tests/test_date_pair_grid.js
const assert = require('node:assert')
const { compileToJSCodegen, compileToJSCombined, compileToJSCodegenWithErrors } = require('../lib/js-compiler.js')
const { Validator } = require('..')
const { toStandaloneModule } = require('../build')

const DATE_BODY = '^(?:(?:\\d\\d[2468][048]|\\d\\d[13579][26]|\\d\\d0[48]|[02468][048]00|[13579][26]00)-02-29|\\d{4}-(?:(?:0[13578]|1[02])-(?:0[1-9]|[12]\\d|3[01])|(?:0[469]|11)-(?:0[1-9]|[12]\\d|30)|(?:02)-(?:0[1-9]|1\\d|2[0-8])))'
const PATTERN = {
  date: DATE_BODY + '$',
  'date-time': DATE_BODY + 'T(?:(?:[01]\\d|2[0-3]):[0-5]\\d(?::[0-5]\\d(?:\\.\\d+)?)?(?:Z))$',
}
const RE = { date: new RegExp(PATTERN.date, 'u'), 'date-time': new RegExp(PATTERN['date-time'], 'u') }
const FORMAT = { date: compileToJSCodegen({ type: 'string', format: 'date' }), 'date-time': compileToJSCodegen({ type: 'string', format: 'date-time' }) }
const want = (f, s) => FORMAT[f](s) && RE[f].test(s)

// ---- where the single check is taken -----------------------------------------
// The pattern's expression is gone from the verdict when it is taken, and is
// there in every other case.
const usesExpression = (fn) => /_re\d+\.test\(/.test(String(fn))
// The text a module is written from (the full compile) keeps both checks.
const writesExpression = (fn) => /_re\d+\.test\(/.test(fn._source)
const pairOf = (f, extra) => ({ type: 'string', format: f, pattern: PATTERN[f], ...extra })
for (const f of ['date', 'date-time']) {
  assert.ok(!usesExpression(compileToJSCodegen(pairOf(f))), f + ': single check taken')
  assert.ok(writesExpression(compileToJSCodegen(pairOf(f))), f + ': written text keeps both')
  assert.ok(writesExpression(compileToJSCodegen(pairOf(f), null, null, { cheapFirst: true })), f + ': written text keeps both (cheap-first)')
  assert.ok(!usesExpression(compileToJSCodegen({ format: f, pattern: PATTERN[f] })), f + ': single check taken without a type')
  assert.ok(!usesExpression(compileToJSCodegen({ type: 'object', properties: { a: pairOf(f), b: { type: ['string', 'null'], format: f, pattern: PATTERN[f] } } })), f + ': single check taken in properties')
  // A format of the caller's under that name, a function or not.
  assert.ok(usesExpression(compileToJSCodegen(pairOf(f), null, { [f]: () => true })), f + ': user format keeps both')
  assert.ok(usesExpression(compileToJSCodegen(pairOf(f), null, { [f]: 123 })), f + ': user format that is not a function keeps both')
  // Any other pattern text.
  const other = f === 'date' ? 'date-time' : 'date'
  const near = [
    PATTERN[other],
    PATTERN[f].slice(1),
    PATTERN[f].replace('2[0-8]', '2[0-9]'),
    PATTERN[f].replace('$', '$ '),
    PATTERN[f] + '|x',
    PATTERN[f].replace('\\d{4}', '\\d{4,}'),
    PATTERN[f].replace('(?:Z)', '(?:Z|z)'),
    ' ' + PATTERN[f],
  ]
  for (const p of near) {
    if (p === PATTERN[f]) continue
    const fn = compileToJSCodegen({ type: 'string', format: f, pattern: p })
    assert.ok(typeof fn === 'function' && usesExpression(fn), `${f}: other pattern keeps both: ${JSON.stringify(p)}`)
  }
  // The pattern without the format, the format without the pattern.
  assert.ok(usesExpression(compileToJSCodegen({ type: 'string', pattern: PATTERN[f] })), f + ': pattern alone')
}
// The error generator keeps both checks: a pattern failure and a format
// failure are different errors.
{
  const e = compileToJSCodegenWithErrors(pairOf('date-time'), null, null, { runtimeShape: true, local: true })
  const r = e('2024-01-01t12:34:56+01:00', true)
  assert.deepStrictEqual(r.errors.map((x) => x.keyword), ['pattern'], 'pattern error alone')
  const r2 = e('2024-01-01T12:34Z', true)
  assert.deepStrictEqual(r2.errors.map((x) => x.keyword), ['format'], 'format error alone')
  const r3 = e('x', true)
  assert.deepStrictEqual(r3.errors.map((x) => x.keyword), ['pattern', 'format'])
}
// Format assertion off: the pattern is the only check, and the single check
// must not stand in for it.
{
  const v = new Validator(pairOf('date-time'), { assertFormat: false })
  assert.strictEqual(v.isValidObject('2024-01-01T12:34Z'), true, 'pattern alone accepts a time without seconds')
  assert.strictEqual(v.isValidObject('2024-01-01t12:34:56Z'), false, 'pattern alone refuses a lower-case t')
  assert.strictEqual(v.validate('2024-01-01T12:34Z').valid, true)
  const d = new Validator(pairOf('date'), { assertFormat: false })
  assert.strictEqual(d.isValidObject('2024-01-01'), true)
  // A user format that accepts everything: only the pattern decides.
  const u = new Validator(pairOf('date-time'), { formats: { 'date-time': () => true } })
  assert.strictEqual(u.isValidObject('2024-01-01T12:34Z'), true)
  assert.strictEqual(u.isValidObject('2024-01-01t12:34:56Z'), false)
  assert.strictEqual(u.isValidObject('2024-01-01T23:59:60Z'), false)
}

// ---- the widened grid --------------------------------------------------------
const p2 = (n) => String(n).padStart(2, '0')
const p4 = (n) => String(n).padStart(4, '0')
const YEARS = [0, 100, 400, 1900, 2000, 2023, 2024, 9999]
const DAYS = [0, 1, 28, 29, 30, 31, 32]
const SEPS = ['T', 't', ' ', '', 'TT', '_']
const TIMES = ['00:00:00', '23:59:59', '12:34:56', '23:59:60', '00:59:60', '22:59:60', '12:34:60', '24:00:00', '12:60:00', '12:34:61',
  '12:34', '1:02:03', '12:34:5', '09:08:07', '00:00:0٣', '２３:00:00']
const FRACS = ['', '.0', '.5', '.12', '.123', '.123456', '.123456789', '.0000000000000', '.', '.a', '.٣', ',5']
const ZONES = ['Z', 'z', '+00:00', '-00:00', '+01:00', '-01:00', '+01:30', '-23:59', '+23:59', '+24:00', '+00:60', '+0100', '+01',
  '', 'Z ', 'ZZ', 'Z\n', '\n', '+01:00\n', 'Ｚ']
function * dateTimes (years, months, days) {
  for (const y of years) for (const m of months) for (const d of days) {
    const date = p4(y) + '-' + p2(m) + '-' + p2(d)
    for (const sep of SEPS) for (const t of TIMES) for (const f of FRACS) for (const z of ZONES) yield date + sep + t + f + z
  }
}
const MONTHS = Array.from({ length: 14 }, (_, i) => i)
const MUTATIONS = ['2024-1-01', '2024-01-1', '2024/01/01', ' 2024-01-01', '2024-01-01 ', '2024-01-01\n', '\n2024-01-01', '2024-01-01\r\n',
  '٢٠٢٤-٠١-٠١', '２０２４-01-01', '2024-01-01T', '+2024-01-01', '02024-01-01', '',
  '2024-02-30', '2023-02-29', '1900-02-29', '2000-02-29', '0000-02-29', '2024-00-10', '2024-13-10', '2024-12-00', '2024-12-32']
function * dates () {
  for (let y = 0; y <= 9999; y++) for (let m = 0; m <= 13; m++) for (let d = 0; d <= 32; d++) yield p4(y) + '-' + p2(m) + '-' + p2(d)
  yield * MUTATIONS
}

// The verdict with the single check, on the whole grid.
let verdicts = 0, accepted = 0
for (const [f, gen] of [['date-time', dateTimes(YEARS, MONTHS, DAYS)], ['date', dates()]]) {
  const v = compileToJSCodegen(pairOf(f))
  const loose = compileToJSCodegen({ format: f, pattern: PATTERN[f] })
  for (const s of gen) {
    const w = want(f, s)
    assert.strictEqual(v(s), w, `${f} ${JSON.stringify(s)}`)
    assert.strictEqual(loose(s), w, `${f} ${JSON.stringify(s)}`)
    verdicts++
    if (w) accepted++
  }
}

// Every entry point, and the verdict against the error list, on part of the
// grid (every year kind and month kind, every time, fraction and zone) and on
// values that are not strings. The shapes put the pair at the root, in a
// property, in an anyOf, and under not, if and contains, where the combined
// generator writes its verdict text (and takes the single check) and the error
// generator does not.
const VALID = { valid: true, errors: null }
const NON_STRINGS = [null, 0, 20240101, true, {}, [], ['2024-01-01']]
// The text each generator compiles, caught at the Function call
// (lib/compile-fn.js looks Function up at the call).
const RealFunction = Function
function textOf (make) {
  const caught = []
  globalThis.Function = function (...a) { caught.push(String(a[a.length - 1])); return RealFunction(...a) }
  try { return [make(), caught.join('\n')] } finally { globalThis.Function = RealFunction }
}
const RESIDUAL = /if\(_sep!==84\|\|_tz!==90\|\|_se0>5\)return false/
let lists = 0
for (const f of ['date', 'date-time']) {
  const shapes = [
    // [schema, wrap, verdict for a string given format and pattern, verdict for a non-string]
    [pairOf(f), (s) => s, (w) => w, () => false],
    [{ format: f, pattern: PATTERN[f] }, (s) => s, (w) => w, () => true],
    [{ type: ['string', 'null'], format: f, pattern: PATTERN[f] }, (s) => s, (w) => w, (x) => x === null],
    [{ type: 'object', properties: { a: pairOf(f) }, required: ['a'] }, (s) => ({ a: s }), (w) => w, () => false],
    [{ anyOf: [pairOf(f), { type: 'null' }] }, (s) => s, (w) => w, (x) => x === null],
    [{ not: pairOf(f) }, (s) => s, (w) => !w, () => true],
    [{ if: pairOf(f), then: { type: 'null' } }, (s) => s, (w) => !w, () => true],
    [{ type: 'array', contains: pairOf(f) }, (s) => [s], (w) => w, () => false],
  ]
  const docs = f === 'date'
    ? [...MUTATIONS, ...[0, 1900, 2000, 2023, 2024].flatMap((y) => MONTHS.flatMap((m) => [0, 1, 28, 29, 30, 31, 32].map((d) => p4(y) + '-' + p2(m) + '-' + p2(d))))]
    : [...dateTimes([1900, 2000, 2023, 2024], [0, 2, 12, 13], [0, 1, 29, 31])].filter((_, i) => i % 7 === 0)
  for (const [schema, wrap, forString, forOther] of shapes) {
    const [verdict, vText] = textOf(() => compileToJSCodegen(schema))
    const [combined, cText] = textOf(() => compileToJSCombined(schema, VALID, null, null, { runtimeShape: true, local: true }))
    const [errors, eText] = textOf(() => compileToJSCodegenWithErrors(schema, null, null, { runtimeShape: true, local: true }))
    const label = f + ' ' + JSON.stringify(Object.keys(schema))
    assert.ok(typeof verdict === 'function' && typeof combined === 'function' && typeof errors === 'function', label + ': every generator compiles')
    assert.ok(!/_re\d+\.test\(/.test(vText), label + ': the verdict takes the single check')
    if (f === 'date-time') assert.ok(RESIDUAL.test(vText), label + ': the verdict carries the residual')
    assert.ok(!RESIDUAL.test(eText) && /_re\d+\.test\(/.test(eText), label + ': the error generator keeps both checks')
    if (f === 'date-time' && (schema.not || schema.if || schema.contains || schema.anyOf)) assert.ok(RESIDUAL.test(cText), label + ': the combined verdict text takes the single check')
    const val = new Validator(schema)
    const m = { exports: {} }
    // eslint-disable-next-line no-new-func
    new Function('module', 'exports', 'require', toStandaloneModule(new Validator(schema), { format: 'cjs' }))(m, m.exports, require)
    const mod = m.exports
    assert.ok(typeof mod.isValid === 'function')
    const one = (d, w) => {
      assert.strictEqual(verdict(d), w, 'verdict ' + JSON.stringify(d))
      const r = combined(d)
      assert.strictEqual(r === VALID, w, 'combined ' + JSON.stringify(d))
      if (!w) assert.ok(r.errors.length > 0)
      const e = errors(d, true)
      assert.strictEqual(e.valid, w, 'error generator ' + JSON.stringify(d))
      assert.strictEqual(e.errors.length === 0, w, 'error generator list ' + JSON.stringify(d))
      assert.strictEqual(val.isValidObject(d), w, 'Validator ' + JSON.stringify(d))
      const vr = val.validate(d)
      assert.strictEqual(vr.valid, w, 'validate ' + JSON.stringify(d))
      assert.strictEqual(vr.errors.length === 0, w, 'validate list ' + JSON.stringify(d))
      assert.strictEqual(mod.isValid(d), w, 'module ' + JSON.stringify(d))
      const mr = mod.validate(d)
      assert.strictEqual(mr.valid, w, 'module validate ' + JSON.stringify(d))
      assert.strictEqual(mr.errors.length === 0, w, 'module list ' + JSON.stringify(d))
      lists++
    }
    for (const s of docs) one(wrap(s), forString(want(f, s)))
    for (const x of NON_STRINGS) one(wrap(x), forOther(x))
  }
}

console.log(`ok: ${verdicts} grid strings through the single check (${accepted} accepted), ${lists} documents through every entry point, verdict equal to an empty error list`)
