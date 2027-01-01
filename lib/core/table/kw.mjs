// The keyword handlers of the table core, one export each, so that a table
// carries exactly the ones it names. A handler is called once while its node
// is built, with the keyword's value (never undefined):
//
//   (x, er, k, B, sub, kid) -> check, or nothing where there is nothing to check
//     er(X, keyword, params, message, step)   adds an error, returns false
//     k the keyword, B the node's context (B.n the node), sub(schema) its check
//     kid(check, v, A, X, schema step, instance step)   calls a subschema's check
//
// A check is (v, A, X) => boolean: A is what the node evaluated (made only
// under unevaluated*), X collects errors, and without it a check leaves at the
// first failure.
import { isArr, isObj, isStr, has, held, keys, esc, enumerable, bits, miss, no, isRef, fresh, D7, LAX } from './engine.mjs'

const TYPES = /* @__PURE__ */ 'string number integer boolean null object array'.split(' ')
export const type = (x, er, k, B) => {
  const ts = [].concat(x); const own = fresh(x); const msg = 'must be ' + ts.join(', '); let m = 0
  for (const t of ts) m |= 1 << TYPES.indexOf(t) & 127 || 127
  // `nullable: true` adds null to the type, by the rewrite.
  if (B.n.nullable === true && !ts.includes('null')) miss('nullable', D7)
  B.m = m
  return (v, A, X) => (bits(v) & m) != 0 || X && er(X, k, { type: own }, msg)
}

// const and enum compare values that are not objects as they are. One that is
// an object needs the comparison by contents, which the deepEqual piece brings.
const deep = (x, k, B) => (B.C.same || miss(k + ' of an object or an array', 'deepEqual'))(x)
const list = (x, k) => { if (!isArr(x ?? [])) throw new TypeError(`invalid schema: "${k}" must be an array`); return x }
export const enum_ = (x, er, k, B) => {
  if (!list(x, k)) return
  // A long enum is looked up in a Set, a short one along the array, which is
  // faster there. NaN is not in an enum.
  const S = x[8] && new Set(x); const own = fresh(x)
  const o = x.filter(isRef).map((y) => deep(y, k, B))
  const any = (v) => { for (let i = 0; i < o.length;) if (o[i++](v)) return true }
  return (v, A, X) => (isRef(v) ? any(v) : v == v && (S ? S.has(v) : x.includes(v))) || X && er(X, k, { allowedValues: own }, 'must be equal to one of the allowed values')
}
export const const_ = (x, er, k, B) => {
  const own = fresh(x); const q = isRef(x) ? deep(x, k, B) : (v) => v === x
  return (v, A, X) => q(v) || X && er(X, k, { allowedValue: own }, 'must be equal to constant')
}

// Every number, finite or not: NaN fails each test, and a value that is not
// finite is no multiple.
const num = (test, op) => (x, er, k) => {
  // A boolean exclusive bound is the older spelling, the rewrite's.
  if (x === true) miss(k + ': true', D7)
  const ok = test(x)
  if (typeof x == 'number') return (v, A, X) => typeof v != 'number' || ok(v) || X && er(X, k, op ? { comparison: op, limit: x } : { multipleOf: x }, 'must be ' + (op || 'multiple of') + ' ' + x)
}
export const minimum = /* @__PURE__ */ num((m) => (v) => v >= m, '>=')
export const maximum = /* @__PURE__ */ num((m) => (v) => v <= m, '<=')
export const exclusiveMinimum = /* @__PURE__ */ num((m) => (v) => v > m, '>')
export const exclusiveMaximum = /* @__PURE__ */ num((m) => (v) => v < m, '<')
// The check of lib/multiple-of.js in fewer bytes: the value's shortest decimal
// is a multiple of the divisor's. With M / P the divisor, P a power of ten,
// the test is a rounded quotient scaled back while v * P stays under 9e14 (P
// is NaN where it would not be exact), and else whole numbers over one power
// of ten.
const digits = (v) => { const [a, e = 0] = `${v}`.split('e'); const [i, f = ''] = a.split('.'); return [i + f, e - f.length] }
const pad = (a, n) => BigInt(a.padEnd(a.length + n, 0))
export const multipleOf = /* @__PURE__ */ num((m) => {
  const [M, e] = digits(m); const P = e > 0 || e < -22 ? NaN : +`1e${-e}`; const C = P / M
  return (v) => {
    if (Math.abs(v * P) < 9e14) return Math.round(v * C) * M / P == v
    const [a, x] = digits(v)
    return isFinite(v) && M != 0 && !(pad(a, x - e) % pad(M, e - x))
  }
})

// Code points, where they decide against m, a least (l) or a most: a string
// has at most as many as its length and at least half of it.
const points = (s, m, l) => { let n = s.length; if (l ? n < m || n >= 2 * m : n <= m || n > 2 * m) return n; for (let i = 0; i < s.length - 1; i++) if ((s.charCodeAt(i) & 0xfc00) == 0xd800 && (s.charCodeAt(i + 1) & 0xfc00) == 0xdc00) { n--; i++ } return n }
// A count against a bound: `min...` wants at least, `max...` at most.
const lim = (is, size, what) => (x, er, k) => {
  const own = fresh(x); const least = k[1] == 'i'; const msg = 'must NOT have ' + (least ? 'fewer' : 'more') + ' than ' + x + ' ' + what
  return (v, A, X) => !is(v) || (least ? size(v, x, least) >= x : size(v, x) <= x) || X && er(X, k, { limit: own }, msg)
}
export const length = /* @__PURE__ */ lim(isStr, points, 'characters')
export const count = /* @__PURE__ */ lim(isArr, (v) => v.length, 'items')
export const size = /* @__PURE__ */ lim(isObj, (v) => keys(v).length, 'properties')

// The built-in formats. A name that is none of them and that the caller
// brings no check for is an annotation.
const NAMES = /* @__PURE__ */ 'email date date-time time duration uuid ipv4 ipv6 hostname regex json-pointer relative-json-pointer uri-template idn-email idn-hostname uri uri-reference iri iri-reference url'.split(' ')
// A check is a function that is the table's own.
const check = (t, name) => t && has(t, name) && typeof t[name] == 'function' && t[name]
export const format = (x, er, k, B) => {
  if (!isStr(x)) return
  const f = check(B.C.formats, x) || check(B.C.checks, x) || NAMES.includes(x) && (x in (B.C.checks || {}) ? no('format ' + x + " needs 'ata-validator/idna'") : miss('format ' + x, /^[ui]ri(-r|$)/.test(x) ? 'uri' : 'formats'))
  const msg = 'must match format "' + x + '"'
  // `why`: a check may say more of a rejection than the name of the format
  // (the hostname check, where IDNA2008 is absent: lib/features/formatHostname.js).
  return f && ((v, A, X) => !isStr(v) || f(v) || X && er(X, k, { format: x }, f.why ? f.why(v, msg) : msg))
}

// items and prefixItems, in one walk.
export const items = (x, er, k, B, sub, kid) => {
  if (B.i++) return
  const { n } = B
  // A list as `items` is the older spelling of prefixItems.
  if (isArr(n.items) && B.res.d) miss('items as a list', D7)
  const pre = isArr(n.prefixItems) && n.prefixItems.map((x, i) => [sub(x), 'prefixItems/' + i]); const rest = n.items !== undefined && sub(n.items)
  // Items that are only a type, where nothing is collected: one loop.
  const im = !pre && rest.t
  return (pre || rest) && ((v, A, X) => {
    if (!isArr(v)) return true
    let ok = true
    if (im && !A && !X) { for (let i = 0; i < v.length; i++) if (!(bits(v[i]) & im)) return false; return ok }
    for (let i = 0; i < v.length; i++) {
      const p = pre && pre[i]; const f = p ? p[0] : rest
      if (f) {
        if ((!kid(f, v[i], undefined, X, p ? p[1] : 'items', i)) && (ok = false, !X)) return false
      }
    }
    if (A) { const m = rest ? v.length : Math.min(v.length, pre.length); if (m > A.n) A.n = m }
    return ok
  })
}

// Present with the value undefined is missing. Every loop a verdict can leave
// early goes by index, not for-of: a for-of left early made V8 drop the
// optimized code on the first rejection after a run of passes.
export const required = (x, er, k, B) => {
  const own = list(x, k) && fresh(x); const P = B.n.properties; const ks = isObj(P) && keys(P)
  // Where `properties` declares every required name, the object walk fails one
  // that is held undefined, and a verdict asks here only whose each name is.
  // Asked of the names `properties` lists, the ones the walk reads: asking each
  // name whether it is enumerable took 210 ns of an 11 microsecond build of seven.
  // Up to 64 names, so that the search stays short; past that `required` is as it was.
  return own && (ks && ks.length < 65 && x.every((k) => ks.includes(k))
    ? (v, A, X) => { if (!isObj(v)) return true; let ok = true; for (let i = 0, p; i < x.length;) if (!has(v, p = x[i++]) || X && v[p] === undefined) { if (!X) return; ok = er(X, k, { missingProperty: own[i - 1] }, `must have required property '${p}'`) } return ok }
    : (v, A, X) => { if (!isObj(v)) return true; let ok = true; for (let i = 0, p; i < x.length;) if (!held(v, p = x[i++])) { if (!X) return; ok = er(X, k, { missingProperty: own[i - 1] }, `must have required property '${p}'`) } return ok })
}

// properties, patternProperties and additionalProperties, in one walk over the
// document's own names. A name the document has but does not enumerate is
// checked where `properties` names it, and is not seen by the two that
// enumerate. The pattern piece compiles the patterns; without it
// `patternProperties` is refused.
export const props = (x, er, k, B, sub, kid) => {
  if (B.o++) return
  const { n } = B; const { mark, regex } = B.C
  let quick; const P = isObj(n.properties) && new Map(keys(n.properties).map((k, i) => [k, { f: i = sub(n.properties[k]), t: (quick ||= i.t, i.t), j: 'properties' + (i = esc(k)), i }]))
  const req = n.required
  const pats = regex && isObj(n.patternProperties) && keys(n.patternProperties).map((p, f) => [regex(B.C, p), f = sub(n.patternProperties[p]), 'patternProperties' + esc(p), (quick ||= f.t, f.t)])
  const ap = n.additionalProperties; const more = ap !== false && sub(ap); const mt = more.t
  const others = ap !== undefined; const asks = !!pats || others
  // A value whose schema is a type alone (t, that node's mask) is answered in
  // the walk, and its check is called only to make the error. A node with no
  // such member keeps the walk as it was, the second one below. V8 inlines a
  // check into the code every node shares while its bytecode is under 460
  // bytes: the second is, and the first is kept over, since `bits` would go
  // in with it (tests/test_web_object_walk_bytecode.mjs).
  return (P || asks) && (quick || mt ? (v, A, X) => {
    if (!isObj(v)) return true
    let ok = true; const ks = Object.getOwnPropertyNames(v); const all = !asks || ks.length == keys(v).length
    for (let i = 0, k; i < ks.length;) {
      k = ks[i++]; let done = false
      const p = P && P.get(k); const x = v[k]
      const seen = all || enumerable(v, k)
      if (p) {
        done = true
        if ((x === undefined ? req && req.includes(k) : !(p.t && bits(x) & p.t) && (p.t && !X || !kid(p.f, x, undefined, X, p.j, p))) && (ok = false, !X)) return false
      }
      if (pats && seen) for (let j = 0, q; j < pats.length;) if ((q = pats[j++])[0].test(k)) { done = true; if ((!(q[3] && bits(x) & q[3] || kid(q[1], x, undefined, X, q[2], k))) && (ok = false, !X)) return false }
      if (!done && seen && others) {
        done = true
        if ((!(more ? mt && bits(x) & mt || kid(more, x, undefined, X, 'additionalProperties', k) : X && er(X, 'additionalProperties', { additionalProperty: k }, 'must NOT have additional properties'))) && (ok = false, !X)) return false
      }
      A && mark(A, done, ks, i)
    }
    return ok
  } : (v, A, X) => {
    if (!isObj(v)) return true
    // Whether a name is enumerable matters only to those two, and when the
    // counts agree every name is.
    let ok = true; const ks = Object.getOwnPropertyNames(v); const all = !asks || ks.length == keys(v).length
    for (let i = 0, k; i < ks.length;) {
      k = ks[i++]; let done = false
      const p = P && P.get(k); const x = v[k]
      const seen = all || enumerable(v, k)
      if (p) {
        done = true
        if ((x === undefined ? req && req.includes(k) : !kid(p.f, x, undefined, X, p.j, p)) && (ok = false, !X)) return false
      }
      if (pats && seen) for (let j = 0, q; j < pats.length;) if ((q = pats[j++])[0].test(k)) { done = true; if ((!kid(q[1], x, undefined, X, q[2], k)) && (ok = false, !X)) return false }
      if (!done && seen && others) {
        done = true
        if ((!(more ? kid(more, x, undefined, X, 'additionalProperties', k) : X && er(X, 'additionalProperties', { additionalProperty: k }, 'must NOT have additional properties'))) && (ok = false, !X)) return false
      }
      A && mark(A, done, ks, i)
    }
    return ok
  })
}

export const ref = (x, er, k, B) => {
  if (!isStr(x)) return
  const { C, res } = B
  // In draft-07 a node with `$ref` is that reference and nothing else: where it has another keyword, the rewrite.
  if (res.d > 3 && !C.view) for (const y in B.n) y != k && C.K[y] && miss(k + ' beside ' + y, D7)
  let f; const msg = 'cannot resolve $ref ' + x
  B.t = 1
  C.later.push(() => {
    const t = C.find(x, res)
    // A reference that names nothing is refused, unless the piece that fails
    // it in place is registered, and then f stays undefined.
    if (t.n !== undefined) f = C.node(t.n, t.r)
    else if (!C.meta && /json-schema\.org\/draft/.test(x)) miss('$ref ' + x, 'metaschemas')
    else C.lax || no(msg + LAX)
  })
  return (v, A, X) => f ? f(v, A, X) : X && er(X, k, { ref: x }, msg)
}

export const allOf = (x, er, k, B, sub, kid) => {
  if (!isArr(x)) return
  const fs = x.map((y, i) => [sub(y), 'allOf/' + i])
  return (v, A, X) => { let ok = true; for (let i = 0, q; i < fs.length;) if ((!kid((q = fs[i++])[0], v, A, X, q[1])) && (ok = false, !X)) return false; return ok }
}
// anyOf and oneOf. A failure is one plain error, or what the branches piece
// makes of it: the error with a code, the closest branch and its errors.
export const anyOf = (x, er, k, B, sub) => {
  if (!isArr(x)) return
  const { mk, join, fail } = B.C
  const fs = x.map(sub); const one = k == 'oneOf'
  const bad = fail ? fail(x, k, fs, B) : (v, X) => er(X, k, {}, 'must match ' + (one ? 'exactly one schema in oneOf' : 'a schema in anyOf'))
  return (v, A, X) => {
    let m = 0; let won
    for (let i = 0, f; i < fs.length;) { f = fs[i++]; const a = A && one ? mk() : A; if (f(v, a)) { m++; won = a; if (!one && !A) return true } }
    if (one ? m == 1 : m) { if (one && A) join(A, won); return true }
    return X && bad(v, X)
  }
}
export const not = (x, er, k, B, sub) => { const f = sub(x); return (v, A, X) => !f(v) || X && er(X, k, {}, 'must NOT be valid') }
export const if_ = (x, er, k, { n }, sub, kid) => {
  const f = sub(x); const th = n.then !== undefined && sub(n.then); const el = n.else !== undefined && sub(n.else)
  return (v, A, X) => f(v, A) ? !th || kid(th, v, A, X, 'then') : !el || kid(el, v, A, X, 'else')
}
