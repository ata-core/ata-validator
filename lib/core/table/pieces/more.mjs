// The keywords of objects and arrays the core leaves out: contains with its
// bounds, propertyNames, dependentRequired, dependentSchemas and
// propertyDependencies.
import { isArr, isObj, isStr, has, held, keys, esc, fresh } from '../engine.mjs'
const contains = (x, er, k, B, sub) => {
  const { note } = B.C
  const f = sub(x); const { minContains: lo = 1, maxContains: hi } = B.n; const L = fresh(lo); const H = fresh(hi)
  return (v, A, X) => {
    if (!isArr(v)) return true
    let m = 0; let ok = true
    for (let i = 0; i < v.length; i++) if (f(v[i])) { m++; A && note(A, i) }
    if (m < lo) ok = X && er(X, k, { minContains: L }, `must contain at least ${lo} valid item(s)`)
    return m > hi ? X && er(X, k, { minContains: L, maxContains: H }, `must NOT contain more than ${hi} valid item(s)`) : ok
  }
}
const dependentRequired = (x, er, k) => {
  if (!isObj(x)) return
  const deps = Object.entries(x).map(([a, b]) => [a, b, fresh(b)])
  return (v, A, X) => {
    if (!isObj(v)) return true
    let ok = true
    for (let i = 0, d; i < deps.length;) if (held(v, (d = deps[i++])[0])) for (let j = 0, p; j < d[1].length;) if (!held(v, p = d[1][j++])) { if (!X) return; ok = er(X, 'required', { missingProperty: d[2][j - 1] }, `must have required property '${p}'`, k) }
    return ok
  }
}
const propertyNames = (x, er, k, B, sub, kid) => {
  const f = sub(x)
  return (v, A, X) => { if (!isObj(v)) return true; let ok = true; for (let i = 0, ks = keys(v); i < ks.length;) if ((!kid(f, ks[i++], undefined, X, k)) && (ok = false, !X)) return false; return ok }
}
const dependentSchemas = (x, er, k, B, sub, kid) => {
  if (!isObj(x)) return
  const deps = keys(x).map((p) => [p, sub(x[p]), k + esc(p)])
  return (v, A, X) => { if (!isObj(v)) return true; let ok = true; for (let i = 0, d; i < deps.length;) if ((held(v, (d = deps[i++])[0]) && !kid(d[1], v, A, X, d[2])) && (ok = false, !X)) return false; return ok }
}
const propertyDependencies = (x, er, k, B, sub, kid) => {
  if (!isObj(x)) return
  const deps = keys(x).map((p) => [p, isObj(x[p]) && new Map(keys(x[p]).map((y) => [y, [sub(x[p][y]), k + esc(p) + esc(y)]]))])
  return (v, A, X) => {
    if (!isObj(v)) return true
    let ok = true
    for (let i = 0, p, m, q; i < deps.length;) { [p, m] = deps[i++]; q = m && has(v, p) && isStr(v[p]) && m.get(v[p]); if ((q && !kid(q[0], v, A, X, q[1])) && (ok = false, !X)) return false }
    return ok
  }
}
export const more = { name: 'more', e: { K: { contains, dependentRequired, propertyNames, dependentSchemas, propertyDependencies } } }
