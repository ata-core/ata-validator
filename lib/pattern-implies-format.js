'use strict';
// Whether every string a `pattern` accepts is one a built-in `format` check
// accepts, decided on the two languages. When it is, the verdict's format
// check after a passing pattern can only say yes, and the verdict generator
// leaves it out. The answer is "proved" or "declined": any pattern outside the
// small grammar below, and any format other than those listed, is declined,
// and a declined pair keeps both checks. A wrong "proved" would accept a
// string the format refuses, so the grammar is narrow on purpose.
//
// Patterns read: `^` and `$` around the whole of it, an optional group around
// an alternation, and in each alternative a sequence of single characters,
// each a literal, `\d`, an escaped punctuation character or a class of
// literals and ranges (not negated), each optionally repeated an exact `{n}`
// times. Every character such a pattern can match is ASCII, so the `u` flag
// does not change its language. Each alternative is then a fixed-length
// sequence of character sets.
//
// Formats read: those whose language is a fixed length and an independent set
// of characters at each position (uuid: 36 characters, "-" at 8, 13, 18 and
// 23, a hexadecimal digit elsewhere). For such a format, an alternative is
// contained exactly when it has that length and each of its sets is inside the
// format's set at the same position.

const range = (a, b) => { const s = new Set(); for (let c = a.charCodeAt(0); c <= b.charCodeAt(0); c++) s.add(c); return s; };
const union = (...xs) => { const s = new Set(); for (const x of xs) for (const c of x) s.add(c); return s; };
const HEX = union(range('0', '9'), range('a', 'f'), range('A', 'F'));
const DASH = new Set([45]);
const POSITIONAL = {
  uuid: Array.from({ length: 36 }, (_, i) => (i === 8 || i === 13 || i === 18 || i === 23 ? DASH : HEX)),
};

const DIGIT = range('0', '9');
// Punctuation that may follow a backslash and then means itself.
const ESCAPABLE = new Set('-./\\^$*+?()[]{}|:@#!%&,;=_~ '.split('').map((c) => c.charCodeAt(0)));
// Literal characters outside a class: letters, digits and a few marks that
// are not metacharacters.
const LITERAL = union(range('a', 'z'), range('A', 'Z'), DIGIT, new Set('-_:@#!%&,;=~ /'.split('').map((c) => c.charCodeAt(0))));

// The alternatives of `src` as arrays of character sets, or null.
function parse (src) {
  if (typeof src !== 'string' || src.length < 2 || src[0] !== '^' || src[src.length - 1] !== '$') return null;
  // A "$" escaped by an odd run of backslashes is a literal, not the anchor.
  let bs = 0; for (let i = src.length - 2; i >= 0 && src[i] === '\\'; i--) bs++;
  if (bs % 2 === 1) return null;
  let body = src.slice(1, -1);
  const close = matchingParen(body, 0);
  if (close === body.length - 1) body = body.startsWith('(?:') ? body.slice(3, -1) : body.startsWith('(?') ? null : body.slice(1, -1);
  else if (topLevelBar(body)) return null; // ^a|b$ anchors each side alone
  if (body === null) return null;
  const alts = split(body);
  if (alts === null) return null;
  const out = [];
  for (const a of alts) { const seq = sequence(a); if (seq === null) return null; out.push(seq); }
  return out;
}

// The index of the ")" closing the "(" at `at`, or -1.
function matchingParen (s, at) {
  if (s[at] !== '(') return -1;
  let depth = 0, cls = false;
  for (let i = at; i < s.length; i++) {
    const c = s[i];
    if (c === '\\') { i++; continue; }
    if (cls) { if (c === ']') cls = false; continue; }
    if (c === '[') cls = true;
    else if (c === '(') depth++;
    else if (c === ')') { depth--; if (depth === 0) return i; }
  }
  return -1;
}
function topLevelBar (s) {
  let depth = 0, cls = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '\\') { i++; continue; }
    if (cls) { if (c === ']') cls = false; continue; }
    if (c === '[') cls = true; else if (c === '(') depth++; else if (c === ')') depth--; else if (c === '|' && depth === 0) return true;
  }
  return false;
}
// Top-level alternatives; a group or an unclosed class inside one declines.
function split (s) {
  const out = []; let from = 0, cls = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '\\') { i++; continue; }
    if (cls) { if (c === ']') cls = false; continue; }
    if (c === '[') cls = true;
    else if (c === '(' || c === ')') return null;
    else if (c === '|') { out.push(s.slice(from, i)); from = i + 1; }
  }
  if (cls) return null;
  out.push(s.slice(from));
  return out;
}
// One alternative as a sequence of character sets, or null.
function sequence (s) {
  const seq = [];
  let i = 0;
  while (i < s.length) {
    let set;
    const c = s[i];
    if (c === '\\') {
      const e = s[i + 1];
      if (e === 'd') set = DIGIT;
      else if (e !== undefined && ESCAPABLE.has(e.charCodeAt(0))) set = new Set([e.charCodeAt(0)]);
      else return null;
      i += 2;
    } else if (c === '[') {
      const end = classEnd(s, i);
      if (end < 0) return null;
      set = charClass(s.slice(i + 1, end));
      if (set === null) return null;
      i = end + 1;
    } else if (LITERAL.has(c.charCodeAt(0))) { set = new Set([c.charCodeAt(0)]); i++; }
    else return null;
    let n = 1;
    if (s[i] === '{') {
      const m = /^\{(\d{1,2})\}/.exec(s.slice(i));
      if (m === null) return null;
      n = +m[1]; i += m[0].length;
    } else if (s[i] === '*' || s[i] === '+' || s[i] === '?') return null;
    for (let k = 0; k < n; k++) seq.push(set);
  }
  return seq;
}
function classEnd (s, at) {
  for (let i = at + 1; i < s.length; i++) { if (s[i] === '\\') { i++; continue; } if (s[i] === ']') return i; }
  return -1;
}
// The inside of a class: literals, ranges of literals, \d; no negation.
function charClass (s) {
  if (s.length === 0 || s[0] === '^') return null;
  const set = new Set();
  const atom = (i) => {
    const c = s[i];
    if (c === '\\') { const e = s[i + 1]; if (e === 'd') return { digit: true, next: i + 2 }; if (e !== undefined && ESCAPABLE.has(e.charCodeAt(0))) return { code: e.charCodeAt(0), next: i + 2 }; return null; }
    const k = c.charCodeAt(0);
    if (k < 32 || k > 126 || c === '[') return null;
    return { code: k, next: i + 1 };
  };
  let i = 0;
  while (i < s.length) {
    const a = atom(i); if (a === null) return null;
    if (a.digit) { for (const d of DIGIT) set.add(d); i = a.next; continue; }
    if (s[a.next] === '-' && a.next + 1 < s.length) {
      const b = atom(a.next + 1); if (b === null || b.digit || b.code < a.code) return null;
      for (let k = a.code; k <= b.code; k++) set.add(k);
      i = b.next;
    } else { set.add(a.code); i = a.next; }
  }
  return set;
}

const proved = new Map();
function patternImpliesFormat (format, pattern) {
  if (typeof format !== 'string' || !Object.prototype.hasOwnProperty.call(POSITIONAL, format) || typeof pattern !== 'string') return false;
  const key = format + '\u0000' + pattern;
  let r = proved.get(key);
  if (r === undefined) {
    const want = POSITIONAL[format], alts = parse(pattern);
    r = alts !== null && alts.length > 0 && alts.every((a) => a.length === want.length && a.every((set, j) => { for (const c of set) if (!want[j].has(c)) return false; return true; }));
    if (proved.size < 256) proved.set(key, r);
  }
  return r;
}

module.exports = { patternImpliesFormat, _parse: parse };
