// Strings for holding a pattern table (lib/ir/pattern-table.mjs) to the linear
// engine it replaces (lib/safe-regex.js). For tests only.
//
// The table a build writes is data: a class for each code point (a map for
// ASCII and a list of ranges from 128 up), a transition per state and class,
// and an accept and a sink flag per state. The contract the tests read:
//
//   buildPatternTable(src, { maxStates }) returns either { refused: string }
//   and nothing else, or the parts:
//     uni      read by code point (the pattern is valid with the u flag) or
//              by UTF-16 code unit
//     states   the number of states, the start state is 0
//     classes  the number of classes
//     ascii    128 class numbers, one per code point below 128
//     high     [start, class, start, class, ...], starts strictly rising,
//              the first 128: a code point from 128 up takes the class of
//              the last start at or below it
//     next     states * classes state numbers, next[q * classes + c]
//     accept   a boolean per state: the answer at the end of the input
//     sink     a boolean per state: every class keeps the state where it is,
//              so the runner may stop there
//   patternTableSource(parts) returns a JavaScript expression that calls one
//   export of ata-validator/kernels and gives an object with test(string).
//
// Everything here reads the engine's parse tree or the parts, never the
// runner, so a mistake in the runner shows as a difference.
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const SR = require('../lib/safe-regex.js')

export const MAX_CP = 0x10ffff
// Code points every alphabet gets: the line terminators and their
// neighbours, the edge between the ASCII map and the range list, the
// surrogate block's edges, the end of the BMP and of Unicode, and a few
// characters forms are made of.
const FIXED = [0, 8, 9, 10, 11, 12, 13, 14, 32, 0x2e, 0x2d, 0x40, 0x30, 0x39, 0x41, 0x5a, 0x61, 0x7a, 0x5f, 126, 127, 128, 129, 0x85, 0xa0, 0xe9, 0xff, 0x100,
  0x2027, 0x2028, 0x2029, 0x202a, 0xd7ff, 0xd800, 0xd83d, 0xdbff, 0xdc00, 0xde00, 0xdfff, 0xe000, 0xfffe, 0xffff, 0x10000, 0x1f600, 0x10fffe, 0x10ffff]
export const LINE_TERMINATORS = ['\n', '\r', ' ', ' ']

export const unicodeMode = (src) => { try { new RegExp(src, 'u'); return true } catch { return false } }
export const sym = (cp) => cp > 0xffff ? String.fromCodePoint(cp) : String.fromCharCode(cp)

// The code points the parse tree names, each with its neighbours: one below,
// at and above every character and every range edge.
export function alphabetOf (src) {
  const uni = unicodeMode(src)
  const ast = SR.parse(src, uni)
  const named = new Set()
  const near = (c) => { for (const d of [-1, 0, 1]) { const x = c + d; if (x >= 0 && x <= MAX_CP) named.add(x) } }
  const walk = (n) => {
    if (n === null || typeof n !== 'object') return
    if (n.t === 'char') near(n.c)
    if (n.t === 'class') for (const [a, b] of n.ranges) { near(a); near(b) }
    if (n.child) walk(n.child)
    if (n.parts) n.parts.forEach(walk)
    if (n.opts) n.opts.forEach(walk)
  }
  walk(ast)
  const all = new Set([...named, ...FIXED])
  // Named code points first, so a short prefix of the list is the
  // pattern's own characters.
  const order = [...named].sort((a, b) => a - b).concat([...FIXED].filter((c) => !named.has(c)))
  return { uni, ast, codePoints: [...new Set(order)], all }
}

// The parts read as a reference: by code point or code unit as the parts
// say, no early stop. Returns the state after the string.
export function classOf (p, c) {
  if (c < 128) return p.ascii[c]
  let k = p.high[1]
  for (let j = 0; j < p.high.length; j += 2) { if (p.high[j] <= c) k = p.high[j + 1]; else break }
  return k
}
export function units (p, s) {
  const out = []
  for (let i = 0; i < s.length; i++) {
    let c = s.charCodeAt(i)
    if (p.uni && c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
      const d = s.charCodeAt(i + 1)
      if (d >= 0xdc00 && d <= 0xdfff) { c = ((c - 0xd800) << 10) + (d - 0xdc00) + 0x10000; i++ }
    }
    out.push(c)
  }
  return out
}
export function stateAfter (p, s, from = 0) {
  let q = from
  for (const c of units(p, s)) q = p.next[q * p.classes + classOf(p, c)]
  return q
}
export const partsTest = (p, s) => p.accept[stateAfter(p, s)] === true

// Seeded random numbers, so a failure repeats.
export function rng (seed) {
  let x = seed >>> 0
  return () => { x = (x + 0x6d2b79f5) >>> 0; let t = x; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
}

// Shortest strings over `syms` from state q: to every state (access), to an
// accepting and to a refusing state (completions).
function bfs (p, from, syms) {
  const word = new Array(p.states).fill(null)
  word[from] = ''
  const queue = [from]
  while (queue.length) {
    const q = queue.shift()
    for (const s of syms) {
      const r = stateAfter(p, s, q)
      if (word[r] === null) { word[r] = word[q] + s; queue.push(r) }
    }
  }
  return word
}

// For each pair of states, a shortest word after which one accepts and the
// other does not (null where none exists: equivalent states). Refined pass
// by pass from the accept flags. Only for small tables.
export function distinguishing (p, syms) {
  const n = p.states
  const w = new Map()
  const key = (a, b) => a < b ? a * n + b : b * n + a
  for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) if (p.accept[a] !== p.accept[b]) w.set(key(a, b), '')
  const step = syms.map((s) => ({ s, to: Array.from({ length: n }, (_, q) => stateAfter(p, s, q)) }))
  for (let changed = true; changed;) {
    changed = false
    const found = []
    for (let a = 0; a < n; a++) {
      for (let b = a + 1; b < n; b++) {
        if (w.has(key(a, b))) continue
        for (const { s, to } of step) {
          const x = to[a]; const y = to[b]
          if (x === y) continue
          const v = w.get(key(x, y))
          if (v !== undefined) { found.push([key(a, b), s + v]); break }
        }
      }
    }
    for (const [k, v] of found) if (!w.has(k)) { w.set(k, v); changed = true }
  }
  return (a, b) => a === b ? null : (w.has(key(a, b)) ? w.get(key(a, b)) : null)
}

// The strings a pattern is held on. From the parse tree: every string up to
// a length over the alphabet, the strings of engineSide below, the empty
// string, line terminators and surrogates in every position. From the parts (the table under test, used
// only to find strings, never as the answer): a shortest string to every
// state, then every symbol of the alphabet, then a word that tells apart the
// state reached from every other state the same row reaches, an accepting
// and a refusing completion, and a word after which the state's answer
// flips. Then edits of all of these, and long strings.
export function corpus (src, p, { exhaustive = 30000, edits = 3000, long = true, seed = 7, distinguishBelow = 150 } = {}) {
  const { codePoints } = alphabetOf(src)
  const syms = codePoints.map(sym)
  const out = new Set([''])
  const add = (s) => { out.add(s) }
  // Every string up to length L over the whole alphabet, as far as the
  // budget goes; then up to length 4 over its first nine symbols.
  let level = ['']
  for (let len = 1; len <= 6; len++) {
    if (level.length * syms.length > exhaustive) break
    const nextLevel = []
    for (const w of level) for (const s of syms) { const v = w + s; nextLevel.push(v); add(v) }
    level = nextLevel
  }
  const small = syms.slice(0, 9)
  const rec = (w, k) => { add(w); if (k) for (const s of small) rec(w + s, k - 1) }
  rec('', 4)
  if (p && !p.refused) {
    // One symbol of every class, besides the alphabet: the first code point
    // the parts give the class, from the ASCII map or the range list.
    const reps = new Map()
    for (let c = 0; c < 128; c++) if (!reps.has(p.ascii[c])) reps.set(p.ascii[c], sym(c))
    for (let j = 0; j < p.high.length; j += 2) if (!reps.has(p.high[j + 1])) reps.set(p.high[j + 1], sym(p.high[j]))
    const steps = [...new Set(syms.concat([...reps.values()]))]
    const access = bfs(p, 0, steps)
    const accepting = []; const refusing = []
    // From each state: a shortest word to an accepting state and to a
    // refusing one.
    const toAccept = new Array(p.states).fill(null); const toRefuse = new Array(p.states).fill(null)
    for (let q = 0; q < p.states; q++) {
      const words = bfs(p, q, steps)
      let a = null; let r = null
      for (let t = 0; t < p.states; t++) {
        if (words[t] === null) continue
        if (p.accept[t] && (a === null || words[t].length < a.length)) a = words[t]
        if (!p.accept[t] && (r === null || words[t].length < r.length)) r = words[t]
      }
      toAccept[q] = a; toRefuse[q] = r
    }
    const dist = p.states <= distinguishBelow ? distinguishing(p, steps) : null
    for (let q = 0; q < p.states; q++) {
      const w = access[q]
      if (w === null) continue
      add(w)
      // The word after which this state's answer flips.
      const flip = p.accept[q] ? toRefuse[q] : toAccept[q]
      if (flip !== null) add(w + flip)
      for (const s of steps) {
        const v = w + s
        add(v)
        const r = stateAfter(p, s, q)
        if (toAccept[r] !== null) { add(v + toAccept[r]); accepting.push(v + toAccept[r]) }
        if (toRefuse[r] !== null) { add(v + toRefuse[r]); refusing.push(v + toRefuse[r]) }
        // A word that tells the reached state apart from every other state.
        if (dist !== null) for (let o = 0; o < p.states; o++) { const d = dist(r, o); if (d !== null) add(v + d) }
      }
    }
    // Line terminators and surrogates around and inside strings each side
    // answers both ways.
    const marks = LINE_TERMINATORS.concat(['\ud83d', '\ude00', '😀', '􏿿', '\ud800', '\udfff'])
    for (const s of accepting.slice(0, 400).concat(refusing.slice(0, 200), access.filter((x) => x !== null).slice(0, 200))) {
      for (const m of marks) { add(s + m); add(m + s); add(s.slice(0, s.length >> 1) + m + s.slice(s.length >> 1)) }
    }
  }
  for (const m of LINE_TERMINATORS) { add(m); add('a' + m); add(m + 'a') }
  // Edits: insert, delete and replace one to three symbols, from strings
  // already in the corpus.
  const r = rng(seed)
  const base = [...out]
  const alpha = syms.concat(LINE_TERMINATORS, ['\ud83d', '\ude00', '😀'])
  for (let i = 0; i < edits; i++) {
    let s = [...base[(r() * base.length) | 0]]
    const k = 1 + ((r() * 3) | 0)
    for (let j = 0; j < k; j++) {
      const at = (r() * (s.length + 1)) | 0; const x = r()
      if (x < 0.34) s.splice(at, 1)
      else if (x < 0.67) s.splice(at, 0, alpha[(r() * alpha.length) | 0])
      else s[at] = alpha[(r() * alpha.length) | 0]
    }
    s = s.join('')
    add(s)
  }
  // Strings read off the engine's parse tree, which never come from the
  // table under test.
  const es = engineSide(src, { long })
  for (const x of es) add(x)
  if (long) {
    // Long strings: the first forty strings of the corpus (short ones over
    // the lowest code points) repeated to 5,000 code units, with and without
    // a lone surrogate after; a long run of one symbol with a different
    // first or last one; a long run of astral characters (the range list
    // read on every step). The long accepted strings come from engineSide.
    const picks = [...out].filter((s) => s.length > 0).slice(0, 40)
    for (const s of picks) { add(s.repeat(Math.ceil(5000 / s.length))); add(s.repeat(Math.ceil(5000 / s.length)) + '\ud83d') }
    for (const s of syms.slice(0, 12)) { add(s.repeat(20000)); add(s.repeat(20000) + '!'); add('!' + s.repeat(20000)) }
    add('😀'.repeat(10000)); add('\ud83d'.repeat(10000)); add('é'.repeat(10000) + '\n')
  }
  return [...out]
}

// Patterns with `$` and `.` rewritten outside classes and escapes: the
// language a table would have with `$` read as "end or before a final
// line feed", and with `.` admitting one line terminator.
export function rewrite (src, what, by) {
  let out = ''; let inClass = false
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]
    if (ch === '\\') { out += ch + (src[i + 1] ?? ''); i++; continue }
    if (inClass) { if (ch === ']') inClass = false; out += ch; continue }
    if (ch === '[') { inClass = true; out += ch; continue }
    out += ch === what ? by : ch
  }
  return out
}

// Strings from the engine's parse tree alone, never from a table: one member
// of the language (each alternation its first option, each repeat its least
// nonzero count, a class its first code point), then every string that
// departs from it at one site (a character changed or removed, a class by
// each range edge and by a code point outside it, `.` by line terminators
// and an astral character, each other option, repeats at counts around
// their bounds, the departure in each copy of a repeat), then one-symbol
// inserts, deletes and replaces over one code point of each atom (the cells
// the tree's ranges cut the code points into, the surrogate halves and the
// astral range cut apart). With `long`, the member with its first `*` or `+`
// at 5,000 copies, alone and followed by a symbol outside every range.
const DOT_LT = [[10, 10], [13, 13], [0x2028, 0x2029]]
export function atoms (src) {
  const uni = unicodeMode(src); const max = uni ? MAX_CP : 0xffff
  const ast = SR.parse(src, uni)
  const leaves = []
  const walk = (n) => { if (n === null || typeof n !== 'object') return; if (n.t === 'char') leaves.push([[n.c, n.c]]); if (n.t === 'class') leaves.push(n.ranges); if (n.t === 'any') leaves.push(DOT_LT); if (n.child) walk(n.child); if (n.parts) n.parts.forEach(walk); if (n.opts) n.opts.forEach(walk) }
  walk(ast)
  const cuts = new Set([0, 0xd800, 0xdc00, 0xe000, 0x10000].filter((c) => c <= max))
  for (const rs of leaves) for (const [a, b] of rs) { cuts.add(a); if (b + 1 <= max) cuts.add(b + 1) }
  const starts = [...cuts].sort((a, b) => a - b)
  const sig = new Map()
  for (const c of starts) { const k = leaves.map((rs) => rs.some(([a, b]) => c >= a && c <= b) ? 1 : 0).join('') + (c >= 0xd800 && c < 0xdc00 ? 'h' : c >= 0xdc00 && c < 0xe000 ? 'l' : c > 0xffff ? 'A' : ''); if (!sig.has(k)) sig.set(k, c) }
  // A code point in no range of the tree, where there is one.
  let none = null
  for (const c of starts) if (!leaves.some((rs) => rs.some(([a, b]) => c >= a && c <= b))) { none = c; break }
  return { uni, ast, max, reps: [...sig.values()].sort((a, b) => a - b), none }
}
export function engineSide (src, { budget = 0, long = false } = {}) {
  const { ast, reps, max, none } = atoms(src)
  const R = reps.map(sym)
  const out = new Set([''])
  let level = ['']
  for (let len = 1; len <= 16; len++) { if (level.length * R.length > budget) break; const nx = []; for (const w of level) for (const s of R) { nx.push(w + s); out.add(w + s) } level = nx }
  const first = (rs) => sym(rs[0][0])
  const outside = (rs) => { for (const c of reps) if (!rs.some(([x, y]) => c >= x && c <= y)) return [sym(c)]; return [] }
  const inside = (rs) => { for (const c of reps) if (rs.some(([x, y]) => c >= x && c <= y)) return [sym(c)]; return [] }
  // `site`/`copies`: the node to write at a given count (the long strings).
  let site = null; let copies = 0
  const canon = (n) => {
    switch (n.t) {
      case 'empty': case 'bol': case 'eol': return ''
      case 'char': return sym(n.c)
      case 'any': return 'a'
      case 'class': return n.neg ? (outside(n.ranges)[0] ?? '') : first(n.ranges)
      case 'group': return canon(n.child)
      case 'alt': return canon(n.opts[0])
      case 'concat': return n.parts.map(canon).join('')
      case 'star': case 'plus': return n === site ? canon(n.child).repeat(copies) : canon(n.child)
      case 'quest': return canon(n.child)
      case 'repeat': return canon(n.child).repeat(Math.max(n.min, 1))
      default: throw new Error('node ' + n.t)
    }
  }
  const CAP = 4000
  const places = (k) => k <= 4 ? Array.from({ length: k }, (_, i) => i) : [0, k >> 1, k - 1]
  const reps2 = (n, c, counts, base) => { const o = []; for (const k of counts) if (k >= 0 && k <= 70) o.push(c.repeat(k)); const vs = variants(n.child); for (const i of places(base)) for (const v of vs) o.push(c.repeat(i) + v + c.repeat(base - 1 - i)); return o }
  const variants = (n) => {
    let o
    switch (n.t) {
      case 'empty': case 'bol': case 'eol': o = []; break
      case 'char': o = [sym(Math.min(max, n.c + 1)), '']; break
      case 'any': o = ['\n', ' ', max > 0xffff ? '\u{1f600}' : '\ud83d', '']; break
      case 'class': { o = ['']; if (n.neg) o.push(...inside(n.ranges)); else { for (const [x, y] of n.ranges) o.push(sym(x), sym(y)); o.push(...outside(n.ranges)) } break }
      case 'group': o = variants(n.child); break
      case 'alt': o = n.opts.slice(1).map(canon).concat(n.opts.flatMap(variants)); break
      case 'concat': { o = []; const cs = n.parts.map(canon); for (let i = 0; i < cs.length; i++) for (const v of variants(n.parts[i])) o.push(cs.slice(0, i).join('') + v + cs.slice(i + 1).join('')); break }
      case 'star': o = reps2(n, canon(n.child), [0, 2, 3], 2); break
      case 'plus': o = reps2(n, canon(n.child), [0, 2, 3], 2); break
      case 'quest': o = [''].concat(variants(n.child), [canon(n.child).repeat(2)]); break
      case 'repeat': { const c = canon(n.child); const ks = [n.min - 1, n.min, n.min + 1]; if (n.max !== Infinity) ks.push(n.max - 1, n.max, n.max + 1); else ks.push(n.min + 3); o = reps2(n, c, ks, Math.max(n.min, 1)); if (n.max !== Infinity && n.max <= 70) for (const v of variants(n.child).slice(0, 8)) o.push(c.repeat(n.max - 1) + v); break }
      default: throw new Error('node ' + n.t)
    }
    o = [...new Set(o)]
    return o.length > CAP ? o.slice(0, CAP) : o
  }
  // An unanchored search can start again inside a failed match. For
  // contact.form.*, the second c in contactcontactXform both consumes the
  // wildcard and starts the match that succeeds. A merged state can lose it.
  const word = canon(ast)
  const prefix = [...word].slice(0, 64)
  for (let i = 1; i <= prefix.length; i++) out.add(prefix.slice(0, i).join('') + word)
  const members = [word].concat(variants(ast))
  for (const m of members) {
    out.add(m)
    const cs = [...m]
    for (let i = 0; i <= cs.length; i++) {
      if (i < cs.length) { out.add(cs.slice(0, i).concat(cs.slice(i + 1)).join('')); out.add(cs.slice(0, i + 1).concat(cs.slice(i)).join('')) }
      if (cs.length <= 24) for (const s of R) { out.add(cs.slice(0, i).concat([s], cs.slice(i)).join('')); if (i < cs.length) out.add(cs.slice(0, i).concat([s], cs.slice(i + 1)).join('')) }
    }
  }
  if (long) {
    const find = (n) => { if (n === null || typeof n !== 'object') return null; if (n.t === 'star' || n.t === 'plus') return n; for (const c of [n.child, ...(n.parts || []), ...(n.opts || [])]) { const f = c ? find(c) : null; if (f) return f } return null }
    site = find(ast)
    if (site !== null) {
      copies = 5000
      const m = canon(ast)
      out.add(m)
      out.add(m + (none !== null ? sym(none) : '\u0000'))
      site = null; copies = 0
    }
  }
  return [...out]
}
