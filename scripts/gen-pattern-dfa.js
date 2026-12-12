'use strict';
// A JSON Schema pattern turned into its minimal deterministic automaton, for
// the patterns that have one in a small grammar, so that a generated check can
// walk a table instead of running the regular expression engine. Used by
// scripts/gen-pattern-scanners.js (which writes lib/pattern-scanners.js) and by
// tests/test_pattern_scanners.js (which builds every table again from the
// pattern text and fails when one differs from the copy that ships).
//
// Grammar: `^` at the start and `$` at the end; negative lookaheads `(?!R)`
// right after `^`; groups `(...)` and `(?:...)`; alternation; character
// classes of ASCII characters and ranges (not negated) with `\d`, `\w` and
// escaped punctuation inside; `\d`, `\w`, `.` and escaped punctuation outside;
// the quantifiers `*`, `+`, `?`, `{n}`, `{n,}` and `{n,m}`. Anything else
// throws, and the caller keeps the regular expression.
//
// Alphabet: the 128 ASCII code units, OTHER (any code point past ASCII that
// is not a line terminator, a lone surrogate included) and LT (U+2028,
// U+2029). No class in the grammar holds a character past ASCII, so a code
// point past ASCII is one symbol whether the pattern runs with the u flag
// (one code point) or without it (one or two code units, each OTHER): a
// string with one is refused by the body either way, and `.` in a lookahead
// accepts OTHER and refuses LT, \n and \r, as the engine does.
//
// A negative lookahead (?!R) right after `^` refuses the strings that have a
// prefix in R: the pattern's language is the body's language intersected with
// the complement of R followed by anything.
const NA = 128, OTHER = 128, LT = 129, NS = 130;

function parse (src) {
  let i = 0, inLook = false;
  const peek = () => src[i], eat = (c) => { if (src[i] !== c) throw new Error(`pattern-dfa: expected ${c} at ${i}`); i++; };
  const set = (codes) => ({ t: 'set', s: new Set(codes) });
  const range = (a, b) => { const r = []; for (let c = a; c <= b; c++) r.push(c); return r; };
  const DIGIT = range(48, 57), WORD = [...DIGIT, ...range(65, 90), ...range(97, 122), 95];
  const DOT = [...range(0, 127).filter((c) => c !== 10 && c !== 13), OTHER];
  const PUNCT = new Set('\\^$.|?*+()[]{}-/'.split('').map((c) => c.charCodeAt(0)));
  function escape (inClass) {
    eat('\\');
    const e = src[i++];
    if (e === 'd') return DIGIT;
    if (e === 'w') return WORD;
    if (e !== undefined && PUNCT.has(e.charCodeAt(0))) return [e.charCodeAt(0)];
    throw new Error(`pattern-dfa: escape \\${e}${inClass ? ' in a class' : ''}`);
  }
  function cls () {
    eat('[');
    if (peek() === '^') throw new Error('pattern-dfa: negated class');
    const out = [];
    let first = true;
    while (peek() !== ']' || first) {
      if (i >= src.length) throw new Error('pattern-dfa: unclosed class');
      first = false;
      let a;
      if (peek() === '\\') { const e = escape(true); if (e.length > 1) { out.push(...e); continue; } a = e[0]; } else { a = src.charCodeAt(i++); if (a > 126 || a < 32) throw new Error('pattern-dfa: class character past ASCII'); }
      if (peek() === '-' && src[i + 1] !== ']' && i + 1 < src.length) {
        i++;
        let b;
        if (peek() === '\\') { const e = escape(true); if (e.length > 1) throw new Error('pattern-dfa: range to a class'); b = e[0]; } else { b = src.charCodeAt(i++); if (b > 126 || b < 32) throw new Error('pattern-dfa: class character past ASCII'); }
        if (b < a) throw new Error('pattern-dfa: reversed range');
        out.push(...range(a, b));
      } else out.push(a);
    }
    eat(']');
    return out;
  }
  function atom () {
    const c = peek();
    if (c === '(') {
      i++;
      if (src.startsWith('?:', i)) i += 2; else if (peek() === '?') throw new Error('pattern-dfa: group kind');
      const r = alt(); eat(')'); return r;
    }
    if (c === '[') return set(cls());
    if (c === '\\') return set(escape(false));
    if (c === '.') { if (!inLook) throw new Error('pattern-dfa: . outside a lookahead (one code point under u, two code units in a walk)'); i++; return set(DOT); }
    if (c === undefined || '^$|)*+?{}]'.includes(c)) throw new Error(`pattern-dfa: unexpected ${c} at ${i}`);
    const k = src.charCodeAt(i++);
    if (k > 126 || k < 32) throw new Error('pattern-dfa: literal past ASCII');
    return set([k]);
  }
  function quant (a) {
    for (;;) {
      const c = peek();
      if (c === '*') { i++; a = { t: 'rep', a, min: 0, max: Infinity }; } else if (c === '+') { i++; a = { t: 'rep', a, min: 1, max: Infinity }; } else if (c === '?') { i++; a = { t: 'rep', a, min: 0, max: 1 }; } else if (c === '{') {
        const m = /^\{(\d{1,3})(,(\d{0,3}))?\}/.exec(src.slice(i));
        if (!m) throw new Error('pattern-dfa: brace');
        i += m[0].length;
        const min = +m[1], max = m[2] === undefined ? min : m[3] === '' ? Infinity : +m[3];
        if (max < min) throw new Error('pattern-dfa: reversed count');
        a = { t: 'rep', a, min, max };
      } else return a;
      if (peek() === '?') throw new Error('pattern-dfa: lazy quantifier');
    }
  }
  function seq () { const xs = []; while (i < src.length && peek() !== '|' && peek() !== ')' && !(peek() === '$' && i === src.length - 1)) xs.push(quant(atom())); return { t: 'seq', xs }; }
  function alt () { const xs = [seq()]; while (peek() === '|') { i++; xs.push(seq()); } return xs.length === 1 ? xs[0] : { t: 'alt', xs }; }
  eat('^');
  const negs = [];
  inLook = true;
  while (src.startsWith('(?!', i)) { i += 3; negs.push(alt()); eat(')'); }
  inLook = false;
  const body = alt();
  eat('$');
  if (i !== src.length) throw new Error('pattern-dfa: text after $');
  return { negs, body };
}

// Thompson construction. States are numbers; eps[q] the epsilon moves, on[q]
// a list of [set of symbols, target].
function nfa () {
  const eps = [], on = [];
  const node = () => { eps.push([]); on.push([]); return eps.length - 1; };
  function build (r) {
    if (r.t === 'set') { const a = node(), b = node(); on[a].push([r.s, b]); return [a, b]; }
    if (r.t === 'seq') { const a = node(); let cur = a; for (const x of r.xs) { const [s, e] = build(x); eps[cur].push(s); cur = e; } return [a, cur]; }
    if (r.t === 'alt') { const a = node(), b = node(); for (const x of r.xs) { const [s, e] = build(x); eps[a].push(s); eps[e].push(b); } return [a, b]; }
    if (r.t === 'rep') {
      const a = node(); let cur = a;
      for (let k = 0; k < r.min; k++) { const [s, e] = build(r.a); eps[cur].push(s); cur = e; }
      if (r.max === Infinity) { const [s, e] = build(r.a); eps[cur].push(s); eps[e].push(cur); }
      else for (let k = r.min; k < r.max; k++) { const [s, e] = build(r.a); const end = node(); eps[cur].push(s, end); eps[e].push(end); cur = end; }
      const b = node(); eps[cur].push(b); return [a, b];
    }
    throw new Error('pattern-dfa: node');
  }
  return { build, eps, on };
}

// The DFA of `r` (with `anyAfter`, of `r` followed by any string) over the
// NS symbols, by subset construction. Returns { trans: Int32Array(n*NS), acc }.
function dfa (r, anyAfter) {
  const N = nfa(); const [start, end] = N.build(r);
  const close = (qs) => { const st = [...qs], seen = new Set(qs); while (st.length) { const q = st.pop(); for (const p of N.eps[q]) if (!seen.has(p)) { seen.add(p); st.push(p); } } return seen; };
  const key = (s) => [...s].sort((a, b) => a - b).join(',');
  const s0 = close([start]);
  const states = [s0], index = new Map([[key(s0), 0]]), trans = [], acc = [];
  for (let k = 0; k < states.length; k++) {
    const S = states[k];
    const done = anyAfter && S.has(end);
    acc[k] = S.has(end);
    for (let c = 0; c < NS; c++) {
      let T;
      if (done) T = S; // once R has matched a prefix, any rest is in R·Σ*
      else { const next = []; for (const q of S) for (const [set, to] of N.on[q]) if (set.has(c)) next.push(to); T = close(next); }
      const kk = key(T);
      let j = index.get(kk);
      if (j === undefined) { j = states.length; states.push(T); index.set(kk, j); }
      trans[k * NS + c] = j;
    }
  }
  return { n: states.length, trans, acc };
}

// The product of the body with the complement of each lookahead's R·Σ*.
function product (body, negs) {
  const parts = [body, ...negs];
  const index = new Map(), states = [], trans = [], acc = [];
  const id = (tuple) => { const k = tuple.join(','); let j = index.get(k); if (j === undefined) { j = states.length; states.push(tuple); index.set(k, j); } return j; };
  id(parts.map(() => 0));
  for (let k = 0; k < states.length; k++) {
    const t = states[k];
    acc[k] = parts[0].acc[t[0]] && negs.every((d, i) => !d.acc[t[i + 1]]);
    for (let c = 0; c < NS; c++) trans[k * NS + c] = id(t.map((q, i) => parts[i].trans[q * NS + c]));
  }
  return { n: states.length, trans, acc };
}

// Moore's partition refinement; states numbered by first visit from 0, so the
// result is canonical: two equal languages give the same tables.
function minimal (d) {
  let cls = d.acc.map((a) => (a ? 1 : 0)), count = 0;
  for (;;) {
    const sig = new Map(), next = [];
    for (let q = 0; q < d.n; q++) {
      const parts = [cls[q]]; for (let c = 0; c < NS; c++) parts.push(cls[d.trans[q * NS + c]]);
      const k = parts.join(',');
      let j = sig.get(k); if (j === undefined) { j = sig.size; sig.set(k, j); }
      next.push(j);
    }
    const n2 = sig.size; cls = next;
    if (n2 === count) break;
    count = n2;
  }
  // renumber by breadth-first visit from the start
  const order = new Map([[cls[0], 0]]), queue = [0], rep = new Map([[cls[0], 0]]);
  for (let h = 0; h < queue.length; h++) {
    const q = queue[h];
    for (let c = 0; c < NS; c++) { const p = d.trans[q * NS + c], k = cls[p]; if (!order.has(k)) { order.set(k, order.size); rep.set(k, p); queue.push(p); } }
  }
  const n = order.size, trans = new Int32Array(n * NS), acc = new Uint8Array(n);
  for (const [k, j] of order) { const q = rep.get(k); acc[j] = d.acc[q] ? 1 : 0; for (let c = 0; c < NS; c++) trans[j * NS + c] = order.get(cls[d.trans[q * NS + c]]); }
  return { n, trans, acc };
}

// Symbols whose columns are equal share a class; the tables a scanner reads.
function tables (m) {
  const colKey = (c) => { const k = []; for (let q = 0; q < m.n; q++) k.push(m.trans[q * NS + c]); return k.join(','); };
  const classOf = new Map(), sym = new Uint8Array(NS);
  for (let c = 0; c < NS; c++) { const k = colKey(c); let j = classOf.get(k); if (j === undefined) { j = classOf.size; classOf.set(k, j); } sym[c] = j; }
  const K = classOf.size, rep = []; for (let c = 0; c < NS; c++) if (rep[sym[c]] === undefined) rep[sym[c]] = c;
  const tr = new Uint8Array(m.n * K);
  for (let q = 0; q < m.n; q++) for (let j = 0; j < K; j++) tr[q * K + j] = m.trans[q * NS + rep[j]];
  // the dead state: refusing, and every symbol leads back to it
  let dead = -1; for (let q = 0; q < m.n; q++) if (!m.acc[q] && [...Array(K).keys()].every((j) => tr[q * K + j] === q)) dead = q;
  return { states: m.n, classes: K, sym, tr, acc: m.acc, dead };
}

function patternTables (src) {
  const { negs, body } = parse(src);
  const m = minimal(product(dfa(body, false), negs.map((r) => dfa(r, true))));
  if (m.n > 250) throw new Error('pattern-dfa: too many states');
  return tables(m);
}

module.exports = { patternTables, OTHER, LT, NS, NA };
