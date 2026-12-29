'use strict';
// Pattern tables: a pattern the Validator gives its linear engine
// (lib/safe-regex.js), built into its automaton when a module is written,
// so the module carries the automaton as data and a small runner
// (lib/pattern-table-runner.js) in place of the engine, which parses the
// pattern and builds the automaton in the page.
//
// The language is read from the engine's own parse tree, with the engine's
// semantics: a search unless anchored by ^ and $, `.` without the line
// terminators, read by code point where the pattern compiles with the u
// flag and by code unit otherwise. Thompson NFA, subset construction over the
// classes the tree's ranges cut the code points into, classes with the same
// column merged, states minimized (Moore), classes merged again, every state
// reachable from the start. A pattern past the state limit, or one the
// engine does not parse, is refused: the caller keeps the engine for every
// pattern of its module. Never a truncated table.
//
// Held by tests/test_pattern_table.mjs to the engine on every string a
// construction from the parse tree gives, and to a family of wrong tables.
const SR = require('./safe-regex.js');
const { runnerSource } = require('./pattern-table-runner.js');

const MAX_CP = 0x10ffff;
const LINE_TERMINATORS = [[10, 10], [13, 13], [0x2028, 0x2029]];
// One printable ASCII character per entry, the value plus 48: at most 78
// states and 78 classes. A larger table is refused and its module keeps the
// engine.
const MAX_ENTRY = 78;
const PATTERN_TABLE_MAX_STATES = MAX_ENTRY;
const MAX_NFA = 20000;

const complement = (rs, max) => {
  const s = [...rs].sort((a, b) => a[0] - b[0]);
  const o = [];
  let p = 0;
  for (const [a, b] of s) { if (a > p) o.push([p, a - 1]); p = Math.max(p, b + 1); }
  if (p <= max) o.push([p, max]);
  return o;
};

function construct(src, maxStates) {
  let uni = true;
  try { new RegExp(src, 'u'); } catch { uni = false; }
  const max = uni ? MAX_CP : 0xffff;
  const ast = SR.parse(src, uni);
  // Thompson NFA: for each state its empty moves, its moves on a set of
  // ranges, and its moves on an assertion (^ or $).
  let n = 0;
  const eps = []; const sym = []; const asrt = [];
  // Copies of a counted repeat inside another: refused before they fill memory.
  const st = () => { if (n >= MAX_NFA) throw new Error('too many states'); eps.push([]); sym.push([]); asrt.push([]); return n++; };
  const frag = (a) => {
    switch (a.t) {
      case 'empty': { const s = st(); return [s, s]; }
      case 'char': { const s = st(); const e = st(); sym[s].push([[[a.c, a.c]], e]); return [s, e]; }
      case 'any': { const s = st(); const e = st(); sym[s].push([complement(LINE_TERMINATORS, max), e]); return [s, e]; }
      case 'class': { const s = st(); const e = st(); sym[s].push([a.neg ? complement(a.ranges, max) : a.ranges, e]); return [s, e]; }
      case 'bol': case 'eol': { const s = st(); const e = st(); asrt[s].push([a.t, e]); return [s, e]; }
      case 'group': return frag(a.child);
      case 'concat': {
        let f = null;
        for (const p of a.parts) { const g = frag(p); if (f) { eps[f[1]].push(g[0]); f = [f[0], g[1]]; } else f = g; }
        return f || frag({ t: 'empty' });
      }
      case 'alt': { const s = st(); const e = st(); for (const o of a.opts) { const g = frag(o); eps[s].push(g[0]); eps[g[1]].push(e); } return [s, e]; }
      case 'star': { const s = st(); const e = st(); const g = frag(a.child); eps[s].push(g[0], e); eps[g[1]].push(g[0], e); return [s, e]; }
      case 'plus': { const g = frag(a.child); const e = st(); eps[g[1]].push(g[0], e); return [g[0], e]; }
      case 'quest': { const s = st(); const e = st(); const g = frag(a.child); eps[s].push(g[0], e); eps[g[1]].push(e); return [s, e]; }
      case 'repeat': {
        // A count past the state limit: refused before its copies are made.
        if (a.min > 4 * MAX_ENTRY || (a.max !== Infinity && a.max > 4 * MAX_ENTRY)) throw new Error('too many states');
        const parts = [];
        for (let k = 0; k < a.min; k++) parts.push(a.child);
        if (a.max === Infinity) parts.push({ t: 'star', child: a.child });
        else for (let k = a.min; k < a.max; k++) parts.push({ t: 'quest', child: a.child });
        return frag(parts.length ? { t: 'concat', parts } : { t: 'empty' });
      }
      default: throw new Error('node ' + a.t);
    }
  };
  // A search: anything before and after the match, line terminators too.
  const pre = st(); sym[pre].push([[[0, max]], pre]);
  const body = frag(ast); eps[pre].push(body[0]);
  const fin = st(); eps[body[1]].push(fin); sym[fin].push([[[0, max]], fin]);
  // Classes: the code points between two range boundaries.
  const cuts = new Set([0, max + 1]);
  for (const es of sym) for (const [rs] of es) for (const [a, b] of rs) { cuts.add(a); cuts.add(b + 1); }
  const bounds = [...cuts].sort((a, b) => a - b);
  const reps = bounds.slice(0, -1);
  const closure = (set, atStart, atEnd) => {
    const seen = new Set(set); const stack = [...set];
    while (stack.length) {
      const s = stack.pop();
      for (const t of eps[s]) if (!seen.has(t)) { seen.add(t); stack.push(t); }
      for (const [k, t] of asrt[s]) if ((k === 'bol' ? atStart : atEnd) && !seen.has(t)) { seen.add(t); stack.push(t); }
    }
    return [...seen].sort((a, b) => a - b);
  };
  const inRanges = (rs, c) => { for (const [a, b] of rs) if (c >= a && c <= b) return true; return false; };
  // The subset construction may pass the limit by some way before
  // minimizing brings it under.
  const work = Math.max(8 * maxStates, 400);
  // The start state is the only one where ^ holds: its key is its own.
  const start = closure([pre], true, false);
  const states = [start];
  const index = new Map([['S' + start.join(','), 0]]);
  const trans = [];
  for (let i = 0; i < states.length; i++) {
    const row = [];
    for (const c of reps) {
      const nx = new Set();
      for (const s of states[i]) for (const [rs, t] of sym[s]) if (inRanges(rs, c)) nx.add(t);
      const cl = closure([...nx], false, false);
      const k = cl.join(',');
      let j = index.get(k);
      if (j === undefined) {
        j = states.length;
        if (j >= work) throw new Error('too many states');
        index.set(k, j); states.push(cl);
      }
      row.push(j);
    }
    trans.push(row);
  }
  // Accepting at the end of the input: $ holds there, and ^ where nothing was read.
  const acc = states.map((s, i) => closure(s, i === 0, true).includes(fin));
  // Classes with the same column merged, then states minimized.
  const cid = new Map();
  const classOf = reps.map((_, c) => { const k = trans.map((r) => r[c]).join(','); if (!cid.has(k)) cid.set(k, cid.size); return cid.get(k); });
  const nc = cid.size;
  const T = trans.map((r) => { const o = new Array(nc); r.forEach((t, c) => { o[classOf[c]] = t; }); return o; });
  let part = acc.map((a) => a ? 1 : 0);
  for (;;) {
    const sig = new Map();
    const np = T.map((r, i) => { const k = part[i] + '|' + r.map((t) => part[t]).join(','); if (!sig.has(k)) sig.set(k, sig.size); return sig.get(k); });
    const same = sig.size === new Set(part).size;
    part = np;
    if (same) break;
  }
  const order = new Map(); order.set(part[0], 0);
  for (const p of part) if (!order.has(p)) order.set(p, order.size);
  const ns = order.size;
  const MT = new Array(ns); const MA = new Array(ns);
  part.forEach((p, i) => { const q = order.get(p); MT[q] = T[i].map((t) => order.get(part[t])); MA[q] = acc[i]; });
  // Minimizing can make two columns equal: classes merged again.
  const fk = new Map(); const fc = [];
  for (let c = 0; c < nc; c++) { const k = MT.map((r) => r[c]).join(','); if (!fk.has(k)) fk.set(k, fk.size); fc.push(fk.get(k)); }
  const classes = fk.size;
  for (let q = 0; q < ns; q++) { const o = new Array(classes); MT[q].forEach((t, c) => { o[fc[c]] = t; }); MT[q] = o; }
  // A sink: a state no class leaves, where the runner stops.
  const sink = MT.map((r, q) => r.every((t) => t === q));
  const classAt = (c) => { let lo = 0; let hi = bounds.length - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (bounds[m] <= c) lo = m; else hi = m; } return fc[classOf[lo]]; };
  const ascii = [];
  for (let c = 0; c < 128; c++) ascii.push(classAt(c));
  const high = [];
  for (let b = 0; b < reps.length; b++) {
    if (bounds[b + 1] - 1 < 128) continue;
    const k = fc[classOf[b]];
    if (high.length && high[high.length - 1] === k) continue;
    high.push(Math.max(reps[b], 128), k);
  }
  if (ns > maxStates) throw new Error('too many states');
  if (classes > MAX_ENTRY) throw new Error('too many classes');
  return { uni, states: ns, classes, ascii, high, next: MT.flat(), accept: MA, sink };
}

// The table of `src` as its parts, or { refused } with the reason.
function buildPatternTable(src, opts) {
  const maxStates = opts && opts.maxStates !== undefined ? opts.maxStates : PATTERN_TABLE_MAX_STATES;
  try { return construct(src, maxStates); } catch (e) { return { refused: 'pattern table: ' + String(e && e.message) }; }
}

const ch = (v) => String.fromCharCode(48 + v);
// The runner's call for a table, as module text.
function patternTableSource(p) {
  if (p.states > MAX_ENTRY || p.classes > MAX_ENTRY) throw new Error('pattern table: over the encoding');
  const A = p.ascii.map(ch).join('');
  const T = p.next.map(ch).join('');
  const F = p.accept.map((a, q) => ch((a ? 1 : 0) + (p.sink[q] ? 2 : 0))).join('');
  return `patternTable(${JSON.stringify(A)},${JSON.stringify(T)},${JSON.stringify(F)},${p.classes},${JSON.stringify(p.high)},${p.uni ? 1 : 0})`;
}

// The tables for a set of patterns, the runner's call for each, or null
// where any one is refused: all or none.
function tablesFor(srcs) {
  const out = new Map();
  for (const src of srcs) {
    if (out.has(src)) continue;
    const p = buildPatternTable(src);
    if (p.refused !== undefined) return null;
    out.set(src, patternTableSource(p));
  }
  return out;
}

// The patternTables option: 'auto' (the default), 'always' or 'never'.
const MODES = ['auto', 'always', 'never'];
function patternTablesMode(v) {
  if (v === undefined) return 'auto';
  if (typeof v === 'string' && MODES.includes(v)) return v;
  throw new TypeError(`patternTables must be 'auto', 'always' or 'never' (got ${typeof v === 'string' ? JSON.stringify(v) : String(v)})`);
}

// Minified bytes, measured with esbuild and held by
// tests/test_pattern_table_sync.mjs: `runner` and `engine` the runner's
// declaration and the engine as a module `ata build` writes carries them,
// `runnerKernel` and `engineKernel` what patternTable and compileSafe from
// ata-validator/kernels add to a bundled page.
const SIZES = { runner: 495, engine: 8078, runnerKernel: 481, engineKernel: 7959 };
// What `auto` must save before it writes tables: the estimate below leaves
// the rest of the module as written, which a minifier shortens a little
// differently in the two forms.
const AUTO_MARGIN = 160;
// The bytes a minifier writes for text: a character outside ASCII as an
// escape.
function minifiedLength(s) {
  let n = s.length;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); if (c > 127) n += c > 255 ? 5 : 3; }
  return n;
}

module.exports = {
  buildPatternTable, patternTableSource, tablesFor, patternTablesMode, minifiedLength, runnerSource,
  PATTERN_TABLE_MAX_STATES, SIZES, AUTO_MARGIN,
};
