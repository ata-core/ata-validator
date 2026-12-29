// A pattern's table, built when the module is written, against the linear
// engine it stands in for (lib/safe-regex.js compileSafe).
//
// Where a pattern needs the linear engine, a written module used to carry
// the engine and build the automaton when the page loads. The build now
// builds it (lib/ir/pattern-table.mjs) and the module carries the table and
// a small runner (an export of ata-validator/kernels). The one risk is a
// table that accepts a string the engine refuses, so:
//
// 1. Every pattern below is built, the parts are checked for shape and for
//    being minimal (no two classes with the same column, no two equivalent
//    states, every state reachable, a sink flag exactly where every class
//    keeps the state), and the table is held to the engine on the strings of
//    tests/_pattern_table_corpus.mjs: all short strings over an alphabet
//    taken from the engine's parse tree (each character and range edge with
//    its neighbours, the line terminators, the surrogate block's edges, the
//    ASCII edge, the ends of the BMP and of Unicode), a shortest string to
//    every state followed by every symbol and a word that tells the reached
//    state apart from the others of its row, completions both ways, line
//    terminators and lone and paired surrogates at the start, the middle and
//    the end, edits of all of those, and long strings. The runner the module
//    ships answers, and so does a reading of the parts written here, so a
//    difference says which of the two is wrong. The platform RegExp with the
//    flag ata gives the pattern is a third opinion on the strings of up to 16
//    code units (it backtracks): its differences from the engine are counted
//    and printed, not asserted.
//    The patterns: the official suite's patterns that take the linear engine
//    (six dialects), a named list (anchors in odd places, the empty
//    pattern, unanchored ones, negated classes, `.`, classes at the ASCII
//    edge, astral and surrogate classes in both reading modes, ambiguous and
//    bounded repeats, a wide range list), and SchemaStore's patterns that
//    take the linear engine where a checkout is found (ATA_SCHEMASTORE, or
//    ../schemastore beside the repository).
// 2. Five mutant families, each instance of which the strings must catch:
//    a range-list start moved by one either way, `$` read as "end or before
//    a final line feed", `.` admitting one of the four line terminators, a
//    sink flag on a state that is not a sink, and two different classes
//    merged into one. The first, fourth and fifth change the parts and go
//    through patternTableSource and the shipped runner; the second and third
//    build the table of the rewritten pattern. An instance the strings do not
//    catch fails the test unless it is shown equivalent: a sink flag on a
//    state no transition enters (the runner reads the flag after a step), or
//    a mutant whose automaton has the language of the original, decided on
//    the product of the two (`$^` rewritten is still `$^`).
//    The other reading of "dropped class merge", a merge not done, is the
//    minimality check of part 1.
// 3. Past the state limit the construction refuses, with a reason and
//    nothing else, never a truncated table.
// 4. Wrong tables of the kinds a builder makes, judged on their own strings
//    (the corpus a table of that shape would get, so a table that has lost a
//    distinction does not hide it): every pair of states merged, 300 seeded
//    transitions redirected, and the two one-state tables, each normalized
//    as a builder would (unreachable states dropped, minimized, classes
//    merged). Each must fail the checks of its parts or answer differently
//    from the engine somewhere, unless it has the engine's language. The
//    strings of a pattern also hold, from the parse tree alone, at least one
//    the engine accepts and one it refuses, where the language is neither
//    empty nor everything.
// 5. Tables near the limits without a SchemaStore checkout: counted repeats
//    and runs of distinct characters around the state and encoding limits,
//    and the largest SchemaStore tables, kept as literals in
//    tests/_pattern_table_store.mjs. Held when taken, allowed to be refused.
//
// Nothing here is timed.
import assert from 'node:assert'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { classOf, corpus, partsTest, rewrite, rng, unicodeMode, MAX_CP } from './_pattern_table_corpus.mjs'
import { STORE_LARGE } from './_pattern_table_store.mjs'
const require = createRequire(import.meta.url)
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const SR = require('../lib/safe-regex.js')
const choice = require('../lib/pattern-choice.js')
const suite = require('./suite-loader.js')
const KERNELS = pathToFileURL(path.join(ROOT, 'lib', 'kernels', 'index.mjs')).href
const { buildPatternTable, patternTableSource, PATTERN_TABLE_MAX_STATES } = await import('../lib/ir/pattern-table.mjs')
const KERNEL_NAMES = new Set(Object.keys(await import(KERNELS)))

assert.strictEqual(typeof buildPatternTable, 'function', 'lib/ir/pattern-table.mjs exports buildPatternTable')
assert.strictEqual(typeof patternTableSource, 'function', 'lib/ir/pattern-table.mjs exports patternTableSource')
assert.ok(Number.isInteger(PATTERN_TABLE_MAX_STATES) && PATTERN_TABLE_MAX_STATES > 0, 'PATTERN_TABLE_MAX_STATES is a positive integer')

// ---- loading tables through the shipped runner ----
let dir = null; let seq = 0
// Each expression as an element of a module that imports the runner from the
// kernels by the name the expression calls.
async function matchers (exprs) {
  if (exprs.length === 0) return []
  if (dir === null) dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ata-ptab-'))
  const names = new Set()
  for (const e of exprs) {
    const m = /^([A-Za-z_$][\w$]*)\(/.exec(e)
    assert.ok(m, `patternTableSource gave no call: ${e.slice(0, 80)}`)
    assert.ok(KERNEL_NAMES.has(m[1]), `the table calls ${m[1]}, which ata-validator/kernels does not export`)
    names.add(m[1])
  }
  const file = path.join(dir, 't' + (++seq) + '.mjs')
  fs.writeFileSync(file, `import {${[...names].join(',')}} from ${JSON.stringify(KERNELS)}\nexport default [\n${exprs.join(',\n')}\n]\n`)
  return (await import(pathToFileURL(file).href)).default
}

// ---- the parts: shape and minimality ----
function checkParts (src, p) {
  const where = JSON.stringify(src)
  const keys = ['uni', 'states', 'classes', 'ascii', 'high', 'next', 'accept', 'sink']
  for (const k of keys) assert.ok(k in p, `${where}: the parts have no ${k}`)
  assert.strictEqual(p.uni, unicodeMode(src), `${where}: read by code point exactly when the pattern is valid with the u flag`)
  const n = p.states; const k = p.classes; const max = p.uni ? MAX_CP : 0xffff
  assert.ok(Number.isInteger(n) && n >= 1 && n <= PATTERN_TABLE_MAX_STATES, `${where}: ${n} states`)
  assert.ok(Number.isInteger(k) && k >= 1, `${where}: ${k} classes`)
  const cls = (c) => Number.isInteger(c) && c >= 0 && c < k
  assert.strictEqual(p.ascii.length, 128, `${where}: the ASCII map has ${p.ascii.length} entries`)
  for (const c of p.ascii) assert.ok(cls(c), `${where}: ASCII class ${c}`)
  assert.ok(p.high.length >= 2 && p.high.length % 2 === 0, `${where}: the range list has ${p.high.length} numbers`)
  assert.strictEqual(p.high[0], 128, `${where}: the range list starts at 128`)
  for (let j = 0; j < p.high.length; j += 2) {
    assert.ok(Number.isInteger(p.high[j]) && p.high[j] <= max, `${where}: range start ${p.high[j]}`)
    assert.ok(cls(p.high[j + 1]), `${where}: range class ${p.high[j + 1]}`)
    if (j > 0) {
      assert.ok(p.high[j] > p.high[j - 2], `${where}: range starts do not rise at ${j / 2}`)
      assert.notStrictEqual(p.high[j + 1], p.high[j - 1], `${where}: ranges ${j / 2 - 1} and ${j / 2} have the same class and are not one range`)
    }
  }
  assert.strictEqual(p.next.length, n * k, `${where}: ${p.next.length} transitions for ${n} states and ${k} classes`)
  for (const t of p.next) assert.ok(Number.isInteger(t) && t >= 0 && t < n, `${where}: transition to ${t}`)
  assert.strictEqual(p.accept.length, n, `${where}: accept flags`)
  assert.strictEqual(p.sink.length, n, `${where}: sink flags`)
  for (let q = 0; q < n; q++) {
    assert.strictEqual(typeof p.accept[q], 'boolean', `${where}: accept flag of ${q}`)
    let stays = true
    for (let c = 0; c < k; c++) if (p.next[q * k + c] !== q) stays = false
    assert.strictEqual(p.sink[q], stays, `${where}: state ${q} is ${stays ? '' : 'not '}a sink and is flagged ${p.sink[q]}`)
  }
  // Every class names some code point.
  const used = new Set(p.ascii); for (let j = 1; j < p.high.length; j += 2) used.add(p.high[j])
  assert.strictEqual(used.size, k, `${where}: ${k - used.size} classes name no code point`)
  // No two classes with the same column (the class merge was done).
  const cols = new Set()
  for (let c = 0; c < k; c++) { let col = ''; for (let q = 0; q < n; q++) col += p.next[q * k + c] + ','; assert.ok(!cols.has(col), `${where}: class ${c} has the column of another class`); cols.add(col) }
  // Every state reachable from the start.
  const seen = new Set([0]); const stack = [0]
  while (stack.length) { const q = stack.pop(); for (let c = 0; c < k; c++) { const t = p.next[q * k + c]; if (!seen.has(t)) { seen.add(t); stack.push(t) } } }
  assert.strictEqual(seen.size, n, `${where}: ${n - seen.size} states cannot be reached`)
  // No two equivalent states (Moore): the refinement ends with n blocks.
  let part = p.accept.map((a) => a ? 1 : 0); let blocks = new Set(part).size
  for (;;) {
    const sig = new Map()
    const np = part.map((b, q) => { let s = b + '|'; for (let c = 0; c < k; c++) s += part[p.next[q * k + c]] + ','; if (!sig.has(s)) sig.set(s, sig.size); return sig.get(s) })
    const nb = sig.size; part = np
    if (nb === blocks) break
    blocks = nb
  }
  assert.strictEqual(blocks, n, `${where}: ${n} states where ${blocks} would do`)
}

// ---- mutants ----
// A table changed and put back in the shape a builder writes: states no
// longer reached dropped, equivalent states merged (Moore), classes with
// the same column merged.
function normalize (p, next, accept) {
  const k = p.classes
  const seen = [0]; const idx = new Map([[0, 0]])
  for (let i = 0; i < seen.length; i++) for (let c = 0; c < k; c++) { const x = next[seen[i] * k + c]; if (!idx.has(x)) { idx.set(x, seen.length); seen.push(x) } }
  const T = seen.map((q) => Array.from({ length: k }, (_, c) => idx.get(next[q * k + c]))); const A = seen.map((q) => accept[q])
  let part = A.map((a) => a ? 1 : 0)
  for (;;) { const sig = new Map(); const np = T.map((r, i) => { const key = part[i] + '|' + r.map((x) => part[x]).join(','); if (!sig.has(key)) sig.set(key, sig.size); return sig.get(key) }); const same = sig.size === new Set(part).size; part = np; if (same) break }
  const order = new Map(); order.set(part[0], 0); for (const b of part) if (!order.has(b)) order.set(b, order.size)
  const ns = order.size; const MT = new Array(ns); const MA = new Array(ns)
  part.forEach((b, i) => { const q = order.get(b); MT[q] = T[i].map((x) => order.get(part[x])); MA[q] = A[i] })
  const fk = new Map(); const fc = []; for (let c = 0; c < k; c++) { const key = MT.map((r) => r[c]).join(','); if (!fk.has(key)) fk.set(key, fk.size); fc.push(fk.get(key)) }
  const k2 = fk.size; const N = []; for (let q = 0; q < ns; q++) { const o = new Array(k2); MT[q].forEach((x, c) => { o[fc[c]] = x }); N.push(...o) }
  const high = []; for (let j = 0; j < p.high.length; j += 2) { const c = fc[p.high[j + 1]]; if (high.length && high[high.length - 1] === c) continue; high.push(p.high[j], c) }
  const sink = Array.from({ length: ns }, (_, q) => { for (let c = 0; c < k2; c++) if (N[q * k2 + c] !== q) return false; return true })
  return { uni: p.uni, states: ns, classes: k2, ascii: p.ascii.map((c) => fc[c]), high, next: N, accept: MA, sink }
}
// The builder's kinds of wrong table: two states merged, one transition
// redirected (seeded, at most `cap`), one state.
function builderMutants (p, { cap = 300, seed = 12345 } = {}) {
  const n = p.states; const k = p.classes; const out = []
  for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) out.push({ family: 'two states merged', label: `${b} into ${a}`, next: p.next.map((v) => v === b ? a : v), accept: p.accept })
  const r = rng(seed); const all = []
  for (let q = 0; q < n; q++) for (let c = 0; c < k; c++) for (let t = 0; t < n; t++) if (t !== p.next[q * k + c]) all.push([q, c, t])
  const pick = all.length <= cap ? all : Array.from({ length: cap }, () => all[(r() * all.length) | 0])
  for (const [q, c, t] of pick) { const next = p.next.slice(); next[q * k + c] = t; out.push({ family: 'one transition redirected', label: `${q},${c} to ${t}`, next, accept: p.accept }) }
  const seen = new Set(); const res = []
  for (const m of out) {
    const parts = normalize(p, m.next, m.accept)
    const id = m.family + JSON.stringify([parts.next, parts.accept, parts.ascii, parts.high])
    if (seen.has(id)) continue
    seen.add(id); res.push({ family: m.family, label: m.label, parts })
  }
  return res
}
function oneState (p, accept) {
  return { family: 'one state', label: accept ? 'accepts every string' : 'refuses every string', parts: { uni: p.uni, states: 1, classes: 1, ascii: new Array(128).fill(0), high: [128, 0], next: [0], accept: [accept], sink: [true] } }
}
// Whether a mutant has the language of the table it came from, decided on
// the two automata, so that a mutant the strings miss is either shown
// equivalent or fails the test. A sink flag stops the runner when a step
// enters the state, so such a state is entered as an absorbing copy.
function absorbing (p) {
  if (!p.sink.some(Boolean)) return p
  const n = p.states; const k = p.classes
  const copy = new Map(); let m = n
  for (let q = 0; q < n; q++) if (p.sink[q]) copy.set(q, m++)
  const next = new Array(m * k); const accept = p.accept.slice()
  for (let q = 0; q < n; q++) for (let c = 0; c < k; c++) { const t = p.next[q * k + c]; next[q * k + c] = copy.has(t) ? copy.get(t) : t }
  for (const [q, cq] of copy) { for (let c = 0; c < k; c++) next[cq * k + c] = cq; accept[cq] = p.accept[q] }
  return { ...p, states: m, next, accept }
}
function sameLanguage (a, b) {
  a = absorbing(a); b = absorbing(b)
  const max = a.uni ? MAX_CP : 0xffff
  const reps = new Set(); for (let c = 0; c < 128; c++) reps.add(c)
  for (const h of [a.high, b.high]) for (let j = 0; j < h.length; j += 2) if (h[j] <= max) reps.add(h[j])
  const cls = [...reps].map((c) => [classOf(a, c), classOf(b, c)])
  const seen = new Set(['0,0']); const queue = [[0, 0]]
  while (queue.length) {
    const [x, y] = queue.shift()
    if (a.accept[x] !== b.accept[y]) return false
    for (const [ca, cb] of cls) {
      const nx = a.next[x * a.classes + ca]; const ny = b.next[y * b.classes + cb]; const key = nx + ',' + ny
      if (!seen.has(key)) { seen.add(key); queue.push([nx, ny]) }
    }
  }
  return true
}
function partsMutants (src, p, light = false) {
  const out = []; const equivalent = []
  const n = p.states; const k = p.classes; const max = p.uni ? MAX_CP : 0xffff
  // A range-list start moved by one, where the list stays rising. The
  // first start is 128 by contract and is checked above.
  for (let j = 2; j < p.high.length; j += 2) {
    for (const d of [-1, 1]) {
      const e = p.high[j] + d
      if (e <= p.high[j - 2] || e > max || (j + 2 < p.high.length && e >= p.high[j + 2])) continue
      const high = p.high.slice(); high[j] = e
      out.push({ family: 'range edge off by one', label: `start ${j / 2}: ${p.high[j]} to ${e}`, parts: { ...p, high } })
    }
  }
  // A sink flag on a state that is not a sink. On a state no transition
  // enters the runner never reads the flag: shown equivalent, not run.
  const entered = new Array(n).fill(false)
  for (let q = 0; q < n; q++) for (let c = 0; c < k; c++) entered[p.next[q * k + c]] = true
  for (let q = 0; q < n; q++) {
    if (p.sink[q]) continue
    if (!entered[q]) { equivalent.push(`sink flag on state ${q}, which no transition enters`); continue }
    const sink = p.sink.slice(); sink[q] = true
    out.push({ family: 'sink flag on a non-sink state', label: `state ${q}`, parts: { ...p, sink } })
  }
  // Two different classes merged: class b read as class a.
  const pairs = []
  for (let a = 0; a < k; a++) for (let b = a + 1; b < k; b++) pairs.push([a, b])
  for (const [a, b] of pairs.slice(0, light ? 100 : 400)) {
    const re = (c) => c === b ? a : c > b ? c - 1 : c
    const next = []
    for (let q = 0; q < n; q++) for (let c = 0; c < k; c++) if (c !== b) next.push(p.next[q * k + c])
    const high = p.high.map((v, i) => i % 2 ? re(v) : v)
    out.push({ family: 'two classes merged', label: `class ${b} as ${a}`, parts: { ...p, classes: k - 1, ascii: p.ascii.map(re), high, next } })
  }
  // Two states merged and one transition redirected, on the correct table's
  // strings as the families above.
  if (!light || p.states <= 20) for (const m of builderMutants(p, { cap: light ? 50 : 300 })) out.push(m)
  return { out, equivalent }
}
function sourceMutants (src) {
  const out = []
  const dollar = rewrite(src, '$', '\\n?$')
  if (dollar !== src) out.push({ family: '$ before a final line feed', label: dollar, src: dollar })
  for (const t of ['\\n', '\\r', '\\u2028', '\\u2029']) {
    const dot = rewrite(src, '.', `(?:.|${t})`)
    if (dot !== src) out.push({ family: '. admits a line terminator', label: t, src: dot })
  }
  return out
}

// ---- the patterns ----
const NAMED = [
  // An overlapping restart at a wildcard, even without SchemaStore.
  'contact.form.*',
  // The prototype's set.
  "^(?:[A-Za-z0-9_'+\\-]+\\.)*[A-Za-z0-9_'+\\-]*[A-Za-z0-9_+-]@(?:[A-Za-z0-9][A-Za-z0-9\\-]*\\.)+[A-Za-z]{2,}$",
  "^[\\w%'+-]+(?:\\.[\\w%'+-]+)*@[\\dA-Za-z]+(?:(?:\\.|-+)[\\dA-Za-z]+)*\\.[A-Za-z]{2,}$",
  '^[A-Z]{3}-[0-9]{4}$', '^[A-Z0-9]{6,12}$', '^[\\da-z]+(?:-[\\da-z]+)*$', 'ab+c', '^a.c$', '^[^a-c]+$', '^(?:foo|ba[rz])+$|^$', '\\S',
  '^[\\u00e0-\\u00ff😀]+x?$', '^(a+)+$', '^(a|a)*b$', '^a{2,5}(bc)?d*$',
  // Anchors in odd places, the empty pattern, unanchored ones.
  '$^', '^$', '^', '$', '', 'x*', '(?:a|$)^b', 'a|^b', 'a$b', '^a$|b', '(?:^|,)a(?:,|$)', 'a$|^b', '(^a|b$)+', '^(?:$|a)',
  // `.` and line terminators, `$` and a final line feed.
  '^.$', '^.*$', '^a.*b$', '.', '^[^a]$', '^a\\n?$', '^\\s*$', '^\\S+$', '\\s',
  // Classes at the ASCII edge and above it.
  '^[\\x7e-\\x80]+$', '^[\\x00-\\x7f]+$', '^[^\\x00-\\x7f]$', '^[\\x80-\\uffff]*$', '^[\\u0100-\\u017f\\u0400-\\u04ff\\u3040-\\u30ff]+(?: [a-z]+)*$',
  // Astral and surrogate classes, by code point.
  '^[😀-\u{10ffff}]$', '^[^😀-\u{10ffff}]$', '^(?:😀|a)+$', '^[\\u0000-\\uffff]$', '^[^\\u0000-\\uffff]$', '^.{2}$', '^[a😀]{1,3}$',
  // Read by code unit: not valid with the u flag.
  '^[\\w-.]+$', '^(?:[\\w-.]|😀)+$', '^(?:.|[\\w-.])$', '^[\\w-.\\ud800-\\udbff]$', '^[\\w-.]{2}\\udc00?$',
  // Repeats.
  '^(?:a|ab)(?:c|bcd)(?:d*)$', '^(?:a{3}){2,3}$', '^(a?){3}a{3}$', '^(?:[0-9]{1,3}\\.){3}[0-9]{1,3}$', '^((ab)*|c)+d?$',
  // A lazy quantifier, and more patterns read by code unit.
  '^(a+?)+$', '^[^\\w-.]$', '^[^\\w-.]{2}$', '^.{2}[\\w-.]?$', '^[\\w-.😀]+$',
]
// Tables near the limits: counted repeats (k + 2 states, 2 classes) and runs
// of distinct characters (n + 2 states, n + 1 classes) around the state limit
// and the encodings a builder may choose. Held when taken, may be refused.
const chars = (n) => Array.from({ length: n }, (_, i) => String.fromCodePoint(0x100 + i)).join('')
const LIMITS = ['^a{43}$', '^a{44}$', '^a{76}$', '^a{77}$', '^a{120}$', '^a{254}$', '^a{255}$', '^a{300}$', '^a{397}$', '^a{398}$',
  '^' + chars(60) + '$', '^' + chars(100) + '$', '^' + chars(140) + '$', '^' + chars(300) + '$']
const MUST_TAKE_LIMITS = ['^a{43}$', '^' + chars(60) + '$']
// Patterns the named list holds that the construction must take.
const MUST_TAKE = new Set(NAMED)

function suitePatterns () {
  const found = new Set()
  const walk = (o) => {
    if (Array.isArray(o)) return o.forEach(walk)
    if (o === null || typeof o !== 'object') return
    if (typeof o.pattern === 'string') found.add(o.pattern)
    if (o.patternProperties && typeof o.patternProperties === 'object' && !Array.isArray(o.patternProperties)) Object.keys(o.patternProperties).forEach((p) => found.add(p))
    for (const k of Object.keys(o)) walk(o[k])
  }
  if (!suite.HAVE_SUITE) return []
  // The cases the gate reads (scripts/gate.js suite()).
  for (const d of Object.keys(suite.DIALECTS)) {
    for (const sel of [{ which: 'all' }, { dir: 'optional', which: 'assertion' }, { dir: 'optional', only: (f) => f === 'non-bmp-regex.json' }]) {
      for (const c of suite.cases(d, sel)) walk(c.schema)
    }
  }
  return [...found].filter((p) => { try { return choice.useSafeEngine(p) } catch { return false } })
}
function storePatterns () {
  const store = process.env.ATA_SCHEMASTORE || path.join(ROOT, '..', 'schemastore')
  const dirs = path.join(store, 'src', 'schemas', 'json')
  if (!fs.existsSync(dirs)) return null
  const found = new Set()
  const walk = (o) => {
    if (Array.isArray(o)) return o.forEach(walk)
    if (o === null || typeof o !== 'object') return
    if (typeof o.pattern === 'string') found.add(o.pattern)
    if (o.patternProperties && typeof o.patternProperties === 'object' && !Array.isArray(o.patternProperties)) Object.keys(o.patternProperties).forEach((p) => found.add(p))
    for (const k of Object.keys(o)) walk(o[k])
  }
  for (const f of fs.readdirSync(dirs)) if (f.endsWith('.json')) { try { walk(JSON.parse(fs.readFileSync(path.join(dirs, f), 'utf8'))) } catch {} }
  return [...found].filter((p) => { try { return choice.useSafeEngine(p) } catch { return false } })
}

const fromSuite = suitePatterns()
assert.ok(fromSuite.length > 0, 'the suite gave no pattern for the linear engine')
const fromStore = storePatterns()

// ---- 1 and 2: differential and mutants ----
const totals = { patterns: 0, taken: 0, refused: 0, strings: 0, engineVsRegExp: 0, tableVsRegExp: 0 }
const refusedWhy = new Map()
const families = new Map()
const survivors = []
// The first difference of each pattern; a pattern with one gets no mutants.
const wrong = []
// Parts that fail the shape or minimality checks: not run further.
const misshapen = []
const equivalents = []
// Wrong tables judged on their own strings (part 4), by family.
const own = new Map()
const ownSurvivors = []
// Patterns whose strings from the parse tree hold no accepted or no refused
// string (part 4), and the largest table held.
const thin = []
const largest = { states: 0, classes: 0 }
// The engine's answers, kept per pattern: the corpora of the wrong tables
// overlap with the table's.
function answers (engine) {
  const memo = new Map()
  return (s) => { let v = memo.get(s); if (v === undefined) { v = engine.test(s); memo.set(s, v) } return v }
}
async function judgeOwn (src, p, ask, list, budget) {
  const exprs = []
  for (const m of list) { try { exprs.push(patternTableSource(m.parts)) } catch { exprs.push(null) } }
  const ms = await matchers(exprs.filter((e) => e !== null))
  let j = 0
  for (let i = 0; i < list.length; i++) {
    const m = list[i]
    const f = own.get(m.family) || { run: 0, caught: 0, equivalent: 0 }
    own.set(m.family, f)
    if (m.parts.uni === p.uni && sameLanguage(p, m.parts)) { f.equivalent++; if (exprs[i] !== null) j++; continue }
    f.run++
    if (exprs[i] === null) { f.caught++; continue }
    const runner = ms[j++]
    let caught = false
    try { checkParts(src, m.parts) } catch (e) { if (!(e instanceof assert.AssertionError)) throw e; caught = true }
    if (!caught) {
      for (const x of corpus(src, m.parts, budget)) {
        const want = ask(x)
        let got; try { got = runner.test(x) } catch { got = 'threw' }
        if (partsTest(m.parts, x) !== want || got !== want) { caught = true; break }
      }
    }
    if (caught) f.caught++
    else ownSurvivors.push(`${m.family} ${JSON.stringify(src)} (${m.label})`)
  }
}
// `mutate`: 'full' runs every family; 'light' (large tables) runs the
// committed families with fewer pairs, the builder families only on tables
// of at most 20 states with 50 mutants each, and "one state" on every table;
// false runs none.
async function hold (src, { mutate, budget, named = false }) {
  // Patterns the engine refuses are not the table's (they take the RegExp).
  let engine
  try { engine = SR.compileSafe(src) } catch (e) {
    assert.ok(!named, `${JSON.stringify(src)}: a named pattern the engine does not compile (${e.message})`)
    return
  }
  totals.patterns++
  const p = buildPatternTable(src)
  if (p.refused !== undefined) {
    assert.deepStrictEqual(Object.keys(p), ['refused'], `${JSON.stringify(src)}: a refusal carries a reason and nothing else`)
    assert.ok(typeof p.refused === 'string' && p.refused.length > 0, `${JSON.stringify(src)}: a refusal names its reason`)
    assert.ok(!MUST_TAKE.has(src), `${JSON.stringify(src)} was refused: ${p.refused}`)
    totals.refused++; refusedWhy.set(p.refused, (refusedWhy.get(p.refused) || 0) + 1)
    return
  }
  totals.taken++
  try { checkParts(src, p) } catch (e) { if (!(e instanceof assert.AssertionError)) throw e; misshapen.push(e.message); return }
  largest.states = Math.max(largest.states, p.states); largest.classes = Math.max(largest.classes, p.classes)
  const ask = answers(engine)
  // The strings that do not come from the table: one accepted and one
  // refused, where the language has both.
  {
    const reach = new Set([0]); const st = [0]
    while (st.length) { const q = st.pop(); for (let c = 0; c < p.classes; c++) { const t = p.next[q * p.classes + c]; if (!reach.has(t)) { reach.add(t); st.push(t) } } }
    const some = [...reach].some((q) => p.accept[q]); const all = [...reach].every((q) => p.accept[q])
    if (some && !all) {
      const base = corpus(src, null, budget)
      if (!base.some((x) => ask(x))) thin.push(`${JSON.stringify(src)}: no accepted string`)
      if (!base.some((x) => !ask(x))) thin.push(`${JSON.stringify(src)}: no refused string`)
    }
  }
  const strings = corpus(src, p, budget)
  totals.strings += strings.length
  const want = strings.map(ask)
  const [table] = await matchers([patternTableSource(p)])
  let re = null; try { re = new RegExp(src, choice.reFlags(src) || '') } catch {}
  for (let i = 0; i < strings.length; i++) {
    const s = strings[i]
    const got = table.test(s)
    const ref = partsTest(p, s)
    if (got !== want[i] || ref !== want[i]) {
      wrong.push(`${JSON.stringify(src)} on ${JSON.stringify(s.length > 120 ? s.slice(0, 120) + '...' : s)}: engine ${want[i]}, shipped runner ${got}, the parts read here ${ref}`)
      return
    }
    // The RegExp backtracks: only short strings go to it.
    if (re !== null && s.length <= 16) {
      const r = re.test(s)
      if (r !== want[i]) { totals.engineVsRegExp++; if (regexpDiffs.length < 20) regexpDiffs.push(`${JSON.stringify(src)} on ${JSON.stringify(s)}: engine ${want[i]}, RegExp ${r}`) }
      if (r !== got) totals.tableVsRegExp++
    }
  }
  if (!mutate) return
  const light = mutate === 'light'
  // Part 4: wrong tables on their own strings.
  const ownList = [oneState(p, false), oneState(p, true)]
  if (!light || p.states <= 20) ownList.push(...builderMutants(p, { cap: light ? 50 : 300 }).filter((m, i, l) => !light || l.slice(0, i).filter((x) => x.family === m.family).length < 50))
  await judgeOwn(src, p, ask, ownList, budget)
  // Mutants on the short strings (the long ones only cost time here).
  const shortIdx = []; for (let i = 0; i < strings.length; i++) if (strings[i].length <= 200) shortIdx.push(i)
  const { out, equivalent } = partsMutants(src, p, light)
  for (const e of equivalent) equivalents.push(`${JSON.stringify(src)}: ${e}`)
  const built = []
  // A mutant the encoder will not write cannot ship: caught by it.
  for (const m of out) {
    let expr
    try { expr = patternTableSource(m.parts) } catch { const f = families.get(m.family) || { run: 0, killed: 0 }; families.set(m.family, f); f.run++; f.killed++; f.byEncoder = (f.byEncoder || 0) + 1; continue }
    built.push({ ...m, expr })
  }
  for (const m of sourceMutants(src)) {
    const mp = buildPatternTable(m.src)
    if (mp.refused !== undefined) { survivors.push(`${m.family} ${JSON.stringify(src)} (${m.label}): the rewritten pattern was refused (${mp.refused}), so the mutant was not run`); continue }
    built.push({ ...m, parts: mp, expr: patternTableSource(mp) })
  }
  const ms = await matchers(built.map((m) => m.expr))
  for (let j = 0; j < built.length; j++) {
    const m = built[j]; const f = families.get(m.family) || { run: 0, killed: 0 }
    families.set(m.family, f); f.run++
    let killed = false
    for (const i of shortIdx) { let got; try { got = ms[j].test(strings[i]) } catch { got = 'threw' } if (got !== want[i]) { killed = true; break } }
    if (killed) f.killed++
    else if (m.parts.uni === p.uni && sameLanguage(p, m.parts)) { f.equivalent = (f.equivalent || 0) + 1; equivalents.push(`${m.family} ${JSON.stringify(src)} (${m.label}): the same language`) }
    else survivors.push(`${m.family} ${JSON.stringify(src)} (${m.label})`)
  }
}
const regexpDiffs = []

const LARGE = { exhaustive: 4000, edits: 1500, long: false, distinguishBelow: 40 }
for (const src of NAMED) await hold(src, { mutate: 'full', budget: {}, named: true })
for (const src of fromSuite) await hold(src, { mutate: 'full', budget: {} })
const namedAndSuite = { ...totals }
// Near the limits, and the largest SchemaStore tables kept in the repository.
const limitTaken = []
for (const src of LIMITS) {
  const before = totals.taken
  await hold(src, { mutate: false, budget: LARGE })
  if (totals.taken > before) limitTaken.push(src)
}
for (const src of STORE_LARGE) await hold(src, { mutate: 'light', budget: LARGE })
const withoutStore = { ...totals, largest: { ...largest } }
if (fromStore !== null) for (const src of fromStore) await hold(src, { mutate: 'light', budget: { exhaustive: 4000, edits: 1500, long: false } })

// ---- 3: the state limit ----
{
  // Unanchored, so the subset construction has to remember the last 21
  // characters: 2^21 sets, past any limit a page could carry.
  const OVER = '(a|b)*a(a|b){20}'
  assert.ok(choice.useSafeEngine(OVER), 'the overflow pattern takes the linear engine')
  const r = buildPatternTable(OVER)
  assert.deepStrictEqual(Object.keys(r), ['refused'], 'past the limit: a refusal and nothing else, never a truncated table')
  assert.ok(typeof r.refused === 'string' && r.refused.length > 0)
  // The limit is the caller's to lower: a pattern of more states than the
  // limit is refused, the same pattern under the default is taken.
  const small = '^ab$'
  assert.ok(buildPatternTable(small).refused === undefined, '^ab$ is taken')
  const r2 = buildPatternTable(small, { maxStates: 2 })
  assert.deepStrictEqual(Object.keys(r2), ['refused'], '^ab$ under a limit of 2 states is refused')
  // One state over the limit is refused; so is a pattern no limit applied
  // after determinizing could pass, and the call returns.
  assert.deepStrictEqual(Object.keys(buildPatternTable('^a{' + (PATTERN_TABLE_MAX_STATES - 1) + '}$')), ['refused'], 'one state over the limit is refused')
  assert.deepStrictEqual(Object.keys(buildPatternTable('(a|b)*a(a|b){40}')), ['refused'], '(a|b)*a(a|b){40} is refused')
  const email = NAMED[0]
  const full = buildPatternTable(email)
  assert.ok(full.refused === undefined)
  assert.ok(buildPatternTable(email, { maxStates: full.states - 1 }).refused !== undefined, 'a limit under the minimal state count refuses')
}

if (dir !== null) fs.rmSync(dir, { recursive: true, force: true })
const fam = [...families].map(([k, f]) => `${k} ${f.killed}/${f.run}${f.equivalent ? ` (${f.equivalent} equivalent)` : ''}${f.byEncoder ? ` (${f.byEncoder} refused by the encoder)` : ''}`).join(', ')
console.log(`test_pattern_table: ${namedAndSuite.taken} tables of ${namedAndSuite.patterns} named and suite patterns (${fromSuite.length} from the suite)${fromStore === null ? ', SchemaStore not found' : `, ${totals.taken - withoutStore.taken} of ${totals.patterns - withoutStore.patterns} SchemaStore patterns (${fromStore.length} take the linear engine)`}; ${totals.strings} strings, ${wrong.length} patterns differ from the engine, ${misshapen.length} fail the checks of their parts; the RegExp differs from the engine on ${totals.engineVsRegExp}`)
console.log(`  refused: ${[...refusedWhy].map(([k, v]) => `${v} ${k}`).join('; ') || 'none'}`)
console.log(`  mutants killed: ${fam}; ${equivalents.length} shown equivalent`)
console.log(`  wrong tables on their own strings: ${[...own].map(([k, f]) => `${k} ${f.caught}/${f.run} (${f.equivalent} equivalent)`).join(', ')}`)
console.log(`  near the limits: ${limitTaken.length} of ${LIMITS.length} taken; ${STORE_LARGE.length} kept SchemaStore patterns; largest table held without SchemaStore ${withoutStore.largest.states} states, ${withoutStore.largest.classes} classes`)

for (const [what, list] of [['fail the checks of their parts', misshapen], ['differ from the engine', wrong], ['mutants survived', survivors], ['wrong tables passed on their own strings', ownSurvivors], ['patterns lack an accepted or refused string from the parse tree', thin], ['RegExp differences', regexpDiffs]]) if (list.length) console.error(`${list.length} ${what}:\n  ${list.slice(0, 40).join('\n  ')}`)
assert.strictEqual(misshapen.length, 0, `${misshapen.length} tables fail the checks of their parts:\n  ${misshapen.slice(0, 40).join('\n  ')}`)
assert.strictEqual(wrong.length, 0, `${wrong.length} patterns answer differently from the engine:\n  ${wrong.slice(0, 40).join('\n  ')}`)
for (const name of ['range edge off by one', '$ before a final line feed', '. admits a line terminator', 'sink flag on a non-sink state', 'two classes merged']) {
  const f = families.get(name)
  assert.ok(f && f.run > 0, `no mutant of the family "${name}" ran`)
}
assert.strictEqual(survivors.length, 0, `${survivors.length} mutants survived:\n  ${survivors.slice(0, 40).join('\n  ')}`)
assert.strictEqual(ownSurvivors.length, 0, `${ownSurvivors.length} wrong tables pass on their own strings:\n  ${ownSurvivors.slice(0, 40).join('\n  ')}`)
for (const name of ['two states merged', 'one transition redirected', 'one state']) assert.ok(own.get(name) && own.get(name).run > 0, `no wrong table of the family "${name}" ran`)
assert.strictEqual(thin.length, 0, `the strings from the parse tree are one-sided:\n  ${thin.join('\n  ')}`)
assert.strictEqual(totals.engineVsRegExp, 0, `the RegExp differs from the engine on ${totals.engineVsRegExp} strings:\n  ${regexpDiffs.join('\n  ')}`)
assert.strictEqual(totals.tableVsRegExp, 0, `the RegExp differs from the table on ${totals.tableVsRegExp} strings`)
assert.strictEqual(namedAndSuite.taken, NAMED.length + fromSuite.length, `${namedAndSuite.taken} tables of ${NAMED.length} named and ${fromSuite.length} suite patterns`)
for (const src of MUST_TAKE_LIMITS) assert.ok(limitTaken.includes(src), `${JSON.stringify(src.slice(0, 20))} near the limits was not taken`)
assert.ok(withoutStore.largest.states >= 45, `the largest table held without SchemaStore has ${withoutStore.largest.states} states`)
