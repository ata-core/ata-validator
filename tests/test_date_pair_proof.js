'use strict'
// Where a schema has `format: "date"` or `format: "date-time"` and, beside it,
// the exact pattern a schema converter writes for the same thing, the
// verdict generator checks the format and a short residual in place of the
// regular expression (lib/js-compiler.js, datePair). The claim it rests on, for every string s:
//
//   date:       format(s) && pattern(s)  ===  format(s)
//   date-time:  format(s) && pattern(s)  ===  format(s) && residual(s)
//
// where residual(s) is: s[10] is an upper-case T, the last character is an
// upper-case Z, and s[17] is not "6" (no leap second, which the format takes
// and the pattern does not). The emitted residual reads the same three things
// from the format check's own locals (`_sep`, `_tz`, `_se0`), which hold them
// once the format has accepted; tests/test_date_pair_grid.js holds the
// emitted code to format and pattern together.
//
// This file proves it as a product of two automata over a finite alphabet:
//
// 1. The alphabet. Every character that either side treats in its own way is
//    a symbol of its own (the ten digits, - : . T t Z z +). Every other code
//    unit is one symbol, "other". For the pattern this is checked against the
//    platform: each character set the pattern names is tested with RegExp (the
//    u flag, as ata compiles it) on every BMP code unit and on astral code
//    points, and none of them matches a character outside the named ones. For
//    the format it is checked on the emitted check: every other code unit put
//    at every position of accepted strings is refused.
// 2. The pattern's automaton, built from the exact pattern text by Brzozowski
//    derivatives. Nothing about the pattern is written by hand here: the
//    parser takes the text and asks RegExp what each character set matches.
// 3. The format's automaton, written from lib/formats-source.js (fixed
//    positions, the calendar with the year kept modulo 400, the fraction loop,
//    the offset, the leap second rule in UTC). It is held to the emitted
//    checks (both forms of the date, and the interpreted engine's) on a grid
//    of 1,935,360 date-times and 810,000 dates below; that part is a check,
//    not a proof.
// 4. Every reachable state of the product is visited. Wherever the format's
//    automaton accepts, the pattern's must accept exactly when the residual
//    holds (date: always). The fraction's unbounded run of digits is a loop in
//    both automata, so the finite product covers every length.
//
// node tests/test_date_pair_proof.js
const assert = require('node:assert')

const DATE_BODY = '^(?:(?:\\d\\d[2468][048]|\\d\\d[13579][26]|\\d\\d0[48]|[02468][048]00|[13579][26]00)-02-29|\\d{4}-(?:(?:0[13578]|1[02])-(?:0[1-9]|[12]\\d|3[01])|(?:0[469]|11)-(?:0[1-9]|[12]\\d|30)|(?:02)-(?:0[1-9]|1\\d|2[0-8])))'
const PATTERN = {
  date: DATE_BODY + '$',
  'date-time': DATE_BODY + 'T(?:(?:[01]\\d|2[0-3]):[0-5]\\d(?::[0-5]\\d(?:\\.\\d+)?)?(?:Z))$',
}

// The alphabet: one representative per symbol. 'other' stands for every code
// unit not listed before it; step 1 below shows that both sides treat all of
// them alike.
const SIGNIFICANT = '0123456789-:.TtZz+'
const SYMBOLS = SIGNIFICANT.split('').concat(['other'])
const REP = { other: '٣' }
const repOf = (sym) => (sym === 'other' ? REP.other : sym)

// ---- the pattern's automaton ------------------------------------------------
// A parser for the regular-expression text the two patterns use, and nothing
// more: alternation, (?:) and () groups, classes, escapes, literals, and the
// quantifiers ? * + {n} {n,} {n,m}, anchored by ^ and $ around the whole. Any
// other syntax throws. Each character set is kept as its text and its members
// among the symbols are asked of RegExp.
const atoms = new Set()
function parsePattern (src) {
  assert.ok(src[0] === '^' && src[src.length - 1] === '$' && src[src.length - 2] !== '\\', 'anchored')
  let i = 1
  const end = src.length - 1
  function alt () {
    const xs = [seq()]
    while (i < end && src[i] === '|') { i++; xs.push(seq()) }
    return xs.reduce((a, b) => mkAlt([a, b]))
  }
  function seq () {
    let r = EPS
    while (i < end && src[i] !== '|' && src[i] !== ')') r = mkCat(r, quant(atom()))
    return r
  }
  function atom () {
    const c = src[i]
    if (c === '(') {
      i++
      if (src[i] === '?') { assert.strictEqual(src[i + 1], ':', 'only (?: groups'); i += 2 }
      const r = alt()
      assert.strictEqual(src[i], ')', 'group closed'); i++
      return r
    }
    let text
    if (c === '[') {
      let j = i + 1
      assert.notStrictEqual(src[j], '^', 'no negated class')
      while (src[j] !== ']') { if (src[j] === '\\') j++; j++ }
      text = src.slice(i, j + 1); i = j + 1
    } else if (c === '\\') {
      assert.ok(/[d.\-]/.test(src[i + 1]), 'escape ' + src[i + 1])
      text = src.slice(i, i + 2); i += 2
    } else {
      assert.ok(/[A-Za-z0-9\-:]/.test(c), 'literal ' + c)
      text = c; i++
    }
    atoms.add(text)
    const re = new RegExp('^' + text + '$', 'u')
    let mask = 0
    SYMBOLS.forEach((sym, k) => { if (re.test(repOf(sym))) mask |= 1 << k })
    return mkChr(mask)
  }
  function quant (r) {
    const c = src[i]
    if (c === '?') { i++; return mkAlt([EPS, r]) }
    if (c === '*') { i++; return mkStar(r) }
    if (c === '+') { i++; return mkCat(r, mkStar(r)) }
    if (c === '{') {
      const m = /^\{(\d+)(,(\d*))?\}/.exec(src.slice(i))
      assert.ok(m, 'quantifier')
      i += m[0].length
      const lo = +m[1]
      let out = EPS
      for (let k = 0; k < lo; k++) out = mkCat(out, r)
      if (m[2] === undefined) return out
      if (m[3] === '') return mkCat(out, mkStar(r))
      for (let k = lo; k < +m[3]; k++) out = mkCat(out, mkAlt([EPS, r]))
      return out
    }
    return r
  }
  const r = alt()
  assert.strictEqual(i, end, 'whole text read')
  return r
}

// Terms, interned by a key, with the simplifications that keep the set of
// derivatives finite (alternation flattened, sorted and deduplicated).
const terms = new Map()
const intern = (t) => { const old = terms.get(t.k); if (old) return old; terms.set(t.k, t); return t }
const NUL = intern({ t: 'nul', k: '0' })
const EPS = intern({ t: 'eps', k: '1' })
function mkChr (mask) { return mask === 0 ? NUL : intern({ t: 'chr', m: mask, k: 'c' + mask }) }
function mkCat (a, b) {
  if (a === NUL || b === NUL) return NUL
  if (a === EPS) return b
  if (b === EPS) return a
  if (a.t === 'cat') return mkCat(a.a, mkCat(a.b, b))
  return intern({ t: 'cat', a, b, k: '(' + a.k + '.' + b.k + ')' })
}
function mkAlt (xs) {
  const flat = new Map()
  for (const x of xs) {
    if (x === NUL) continue
    if (x.t === 'alt') for (const y of x.xs) flat.set(y.k, y)
    else flat.set(x.k, x)
  }
  if (flat.size === 0) return NUL
  if (flat.size === 1) return [...flat.values()][0]
  const list = [...flat.values()].sort((p, q) => (p.k < q.k ? -1 : p.k > q.k ? 1 : 0))
  return intern({ t: 'alt', xs: list, k: '{' + list.map((x) => x.k).join('|') + '}' })
}
function mkStar (a) { if (a === NUL || a === EPS) return EPS; if (a.t === 'star') return a; return intern({ t: 'star', a, k: a.k + '*' }) }
function nullable (r) {
  switch (r.t) {
    case 'nul': case 'chr': return false
    case 'eps': case 'star': return true
    case 'cat': return nullable(r.a) && nullable(r.b)
    case 'alt': return r.xs.some(nullable)
  }
}
const derivCache = new Map()
function deriv (r, k) {
  const key = r.k + '/' + k
  let d = derivCache.get(key)
  if (d) return d
  switch (r.t) {
    case 'nul': case 'eps': d = NUL; break
    case 'chr': d = (r.m >> k) & 1 ? EPS : NUL; break
    case 'cat': d = mkAlt([mkCat(deriv(r.a, k), r.b), nullable(r.a) ? deriv(r.b, k) : NUL]); break
    case 'alt': d = mkAlt(r.xs.map((x) => deriv(x, k))); break
    case 'star': d = mkCat(deriv(r.a, k), r); break
  }
  derivCache.set(key, d)
  return d
}
// Whether a string over the symbols matches, through the automaton.
function dfaMatch (r, s) {
  for (const ch of s) { r = deriv(r, symbolIndex(ch)); if (r === NUL) return false }
  return nullable(r)
}
function symbolIndex (ch) { const k = SIGNIFICANT.indexOf(ch); return k === -1 || ch.length !== 1 ? SYMBOLS.length - 1 : k }

// ---- the format's automata ----------------------------------------------------
// States are plain objects; a state's key is its JSON, and fields no longer
// needed are dropped so that equal futures share a key. null is the dead state.
const SYM_CH = SYMBOLS.map((s) => (s === 'other' ? null : s))
const digit = (k) => (k < 10 ? k : -1)
const daysIn = (mo, y400) => (mo === 2 ? (y400 % 4 === 0 && (y400 % 100 !== 0 || y400 === 0) ? 29 : 28) : mo === 4 || mo === 6 || mo === 9 || mo === 11 ? 30 : 31)
// The date: four year digits (kept modulo 400, which fixes the leap rule), "-",
// a month 01 to 12, "-", a day within the month.
function dateStep (q, k) {
  const g = digit(k), ch = SYM_CH[k], p = q.p, n = { ...q, p: p + 1 }
  if (p <= 3) { if (g < 0) return null; n.y = (q.y * 10 + g) % 400; return n }
  if (p === 4 || p === 7) return ch === '-' ? n : null
  if (p === 5) { if (g < 0) return null; n.mo = g; return n }
  if (p === 6) { if (g < 0) return null; n.mo = q.mo * 10 + g; return n.mo >= 1 && n.mo <= 12 ? n : null }
  if (p === 8) { if (g < 0) return null; n.d = g; return n }
  if (p === 9) {
    if (g < 0) return null
    const d = q.d * 10 + g
    if (d < 1 || d > daysIn(q.mo, q.y)) return null
    return { p: 10 }
  }
  return null
}
const DATE0 = { p: 0, y: 0 }
const dateAccepts = (q) => q.p === 10
// The date-time: the date, then T or t at 10 (r10 remembers which), hh 00-23,
// mm 00-59, ss 00-60, an optional fraction of one or more digits, then Z or z
// (lz remembers which) or an offset +hh:mm or -hh:mm with hh 00-23, mm 00-59.
// A second of 60 is taken only when the time in UTC is 23:59: `need` is the
// offset in minutes, modulo 1440, that makes it so, and the offset digits are
// taken off it as they are read.
function dtStep (q, k) {
  const g = digit(k), ch = SYM_CH[k], p = q.p
  if (typeof p === 'number' && p < 10) { const n = dateStep(q, k); return n && n.p === 10 ? { p: 10 } : n }
  const n = { ...q }
  switch (p) {
    case 10: if (ch !== 'T' && ch !== 't') return null; n.r10 = ch === 'T'; n.p = 11; return n
    case 11: if (g < 0) return null; n.h = g; n.p = 12; return n
    case 12: if (g < 0) return null; n.h = q.h * 10 + g; if (n.h > 23) return null; n.p = 13; return n
    case 13: case 16: if (ch !== ':') return null; n.p = p + 1; return n
    case 14: if (g < 0 || g > 5) return null; n.mi = g; n.p = 15; return n
    case 15: if (g < 0) return null; n.mi = q.mi * 10 + g; n.p = 16; return n
    case 17: if (g < 0 || g > 6) return null; n.se = g; n.r17 = g === 6; n.p = 18; return n
    case 18: {
      if (g < 0) return null
      const se = q.se * 10 + g
      if (se > 60) return null
      const out = { p: 'sec', r10: q.r10, r17: q.r17 }
      // Seconds 60: the offset must be t - 1439 modulo 1440, t the local minute.
      if (se === 60) out.need = ((q.h * 60 + q.mi - 1439) % 1440 + 1440) % 1440
      return out
    }
    case 'sec': if (ch === '.') { n.p = 'f0'; return n } return zone(q, ch)
    case 'f0': if (g < 0) return null; n.p = 'f'; return n
    case 'f': if (g >= 0) return q; return zone(q, ch)
    case 'o0': if (g < 0 || g > 2) return null; n.oh = g; n.p = 'o1'; return n
    case 'o1': {
      if (g < 0 || q.oh * 10 + g > 23) return null
      const out = { ...q, p: 'o2' }; delete out.oh
      if ('need' in q) out.need = mod(q.need - q.sg * (q.oh * 10 + g) * 60)
      return out
    }
    case 'o2': if (ch !== ':') return null; n.p = 'o3'; return n
    case 'o3': {
      if (g < 0 || g > 5) return null
      n.p = 'o4'
      if ('need' in q) n.need = mod(q.need - q.sg * g * 10)
      return n
    }
    case 'o4': {
      if (g < 0) return null
      const out = { p: 'end', r10: q.r10, r17: q.r17, lz: false }
      if ('need' in q) out.need = mod(q.need - q.sg * g)
      return out
    }
    case 'end': return null
  }
  throw new Error('state ' + p)
}
const mod = (x) => ((x % 1440) + 1440) % 1440
function zone (q, ch) {
  const out = { r10: q.r10, r17: q.r17 }
  if ('need' in q) out.need = q.need
  if (ch === 'Z' || ch === 'z') { out.p = 'end'; out.lz = ch === 'Z'; return out }
  if (ch === '+' || ch === '-') { out.p = 'o0'; out.sg = ch === '+' ? 1 : -1; return out }
  return null
}
const DT0 = { p: 0, y: 0 }
const dtAccepts = (q) => q.p === 'end' && (!('need' in q) || q.need === 0)
const residual = (q) => q.r10 && q.lz && !q.r17

// ---- 1. the alphabet ---------------------------------------------------------
const reDT = new RegExp(PATTERN['date-time'], 'u')
const reD = new RegExp(PATTERN.date, 'u')
const rootDT = parsePattern(PATTERN['date-time'])
const rootD = parsePattern(PATTERN.date)
{
  const named = new Set(SIGNIFICANT)
  const res = [...atoms].map((a) => new RegExp('^' + a + '$', 'u'))
  let tested = 0
  for (let u = 0; u < 0x10000; u++) {
    const ch = String.fromCharCode(u)
    if (named.has(ch)) continue
    for (const re of res) { assert.ok(!re.test(ch), `${re} matches ${u.toString(16)}`); tested++ }
  }
  for (let cp = 0x10000; cp <= 0x10ffff; cp += 0x101) {
    const ch = String.fromCodePoint(cp)
    for (const re of res) { assert.ok(!re.test(ch), `${re} matches ${cp.toString(16)}`); tested++ }
  }
  assert.ok(tested > 1000000)
}

// The emitted checks: the generator's own text for the format alone, the
// same as a schema with only the format gets.
const { compileToJSCodegen } = require('../lib/js-compiler.js')
const fDT = compileToJSCodegen({ type: 'string', format: 'date-time' })
const fD = compileToJSCodegen({ type: 'string', format: 'date' })
// The other forms of the date: the source without a context, and the check
// the interpreted engine calls.
const { dateSource } = require('../lib/formats-source.js')
// eslint-disable-next-line no-new-func
const fD2 = new Function('s', dateSource('s', true) + ';return true')
const fD3 = require('../lib/formats.js').date
assert.strictEqual(typeof fDT, 'function')
assert.strictEqual(typeof fD, 'function')

// Every other code unit at every position of accepted strings is refused, by
// every form, and the strings themselves are accepted by all of them.
{
  const SIG = new Set(SIGNIFICANT)
  const others = []
  for (let u = 0; u < 0x10000; u++) if (!SIG.has(String.fromCharCode(u))) others.push(String.fromCharCode(u))
  others.push('😀')
  const dtBases = ['2024-02-29T23:59:60Z', '2023-12-31T12:34:56.789+01:30', '0000-01-01t00:00:00.5z', '1999-12-31T22:59:60-01:00']
  for (const b of dtBases) {
    assert.ok(fDT(b), b)
    for (let i = 0; i < b.length; i++) for (const o of others) assert.ok(!fDT(b.slice(0, i) + o + b.slice(i + 1)), `${JSON.stringify(b)} @${i}`)
  }
  for (const b of ['2024-02-29', '1900-02-28', '2000-02-29']) {
    for (const f of [fD, fD2, fD3]) assert.ok(f(b), b)
    for (let i = 0; i < b.length; i++) for (const o of others) {
      const s = b.slice(0, i) + o + b.slice(i + 1)
      assert.ok(!fD(s) && !fD2(s) && !fD3(s), `${JSON.stringify(b)} @${i}`)
    }
  }
}

// ---- 3. the format's automata against the emitted checks, and the pattern's
// automaton against RegExp, on the grid -------------------------------------
function runModel (step, q0, accepts, s) {
  let q = q0
  for (const ch of s) { q = step(q, symbolIndex(ch)); if (q === null) return false }
  return accepts(q)
}
const p2 = (n) => String(n).padStart(2, '0')
const p4 = (n) => String(n).padStart(4, '0')
let gridDates = 0, gridDT = 0
const GRID_MONTHS = [0, 1, 2, 3, 4, 9, 11, 12, 13]
const GRID_DAYS = [0, 1, 9, 10, 28, 29, 30, 31, 32]
for (let y = 0; y <= 9999; y++) {
  for (const m of GRID_MONTHS) {
    for (const d of GRID_DAYS) {
      const s = p4(y) + '-' + p2(m) + '-' + p2(d)
      const want = fD(s)
      assert.strictEqual(fD2(s), want, s)
      assert.strictEqual(fD3(s), want, s)
      assert.strictEqual(runModel(dateStep, DATE0, dateAccepts, s), want, s)
      assert.strictEqual(dfaMatch(rootD, s), reD.test(s), s)
      gridDates++
    }
  }
}
const YEARS = [0, 100, 400, 1900, 2000, 2023, 2024, 9999]
const MONTHS = [0, 1, 2, 4, 12, 13]
const DAYS = [0, 1, 28, 29, 30, 31, 32]
const SEPS = ['T', 't', ' ', '']
const TIMES = ['00:00:00', '23:59:59', '23:59:60', '00:59:60', '22:59:60', '12:34:60', '24:00:00', '12:60:00', '12:34:61', '12:34', '09:08:0٧', '1:02:03']
const FRACS = ['', '.0', '.12', '.123456789', '.0000000000000', '.', '.٣', ',5']
const ZONES = ['Z', 'z', '+00:00', '-00:00', '+01:00', '-01:00', '+01:30', '-23:59', '+24:00', '+00:60', '+0100', '', 'Z\n', '\n', 'ZZ']
for (const y of YEARS) for (const m of MONTHS) for (const d of DAYS) {
  const date = p4(y) + '-' + p2(m) + '-' + p2(d)
  for (const sep of SEPS) for (const t of TIMES) for (const f of FRACS) for (const z of ZONES) {
    const s = date + sep + t + f + z
    assert.strictEqual(runModel(dtStep, DT0, dtAccepts, s), fDT(s), s)
    assert.strictEqual(dfaMatch(rootDT, s), reDT.test(s), s)
    gridDT++
  }
}

// ---- 4. the product ---------------------------------------------------------
function product (step, q0, accepts, root, claim) {
  const seen = new Set()
  const queue = [[q0, root]]
  seen.add(JSON.stringify(q0) + '#' + root.k)
  let states = 0, accepting = 0, both = 0
  while (queue.length) {
    const [q, r] = queue.pop()
    states++
    if (accepts(q)) {
      accepting++
      const pat = nullable(r)
      if (pat) both++
      assert.strictEqual(pat, claim(q), `format and pattern differ from the claim in state ${JSON.stringify(q)}`)
    }
    for (let k = 0; k < SYMBOLS.length; k++) {
      const q2 = step(q, k)
      if (q2 === null) continue // the format refuses every extension: both sides are false
      const r2 = deriv(r, k)
      const key = JSON.stringify(q2) + '#' + r2.k
      if (seen.has(key)) continue
      seen.add(key)
      queue.push([q2, r2])
    }
  }
  return { states, accepting, both }
}
const pd = product(dateStep, DATE0, dateAccepts, rootD, () => true)
const pt = product(dtStep, DT0, dtAccepts, rootDT, residual)
assert.ok(pd.accepting > 0 && pt.both > 0 && pt.accepting > pt.both, 'the product reached accepting states on both sides')

console.log(`ok: ${SYMBOLS.length} symbols; date product ${pd.states} states (${pd.accepting} accepting), date-time product ${pt.states} states (${pt.accepting} accepting, ${pt.both} where the pattern accepts too); automata held to the emitted checks on ${gridDates} dates and ${gridDT} date-times`)
