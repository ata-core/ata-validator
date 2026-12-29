// unevaluatedProperties and unevaluatedItems, and what a node evaluated: of a
// list the items below n and, in s, any past them; of an object every name
// when n is set or h is 1, else the names in s. The Set is made by the first
// name that needs it.
import { isArr, isObj, keys } from '../engine.mjs'
const note = (A, k) => (A.s ||= new Set()).add(k)
// One name, checked or not (h: 0 none yet, 1 all so far, 2 not all): kept from the first that is not.
const mark = (A, done, ks, i) => { if (A.h > 1) done && note(A, ks[i - 1]); else if (done) A.h = 1; else { A.h = 2; for (let j = 0; j < i - 1;) note(A, ks[j++]) } }
const join = (S, A) => { const n = A.h == 1 ? 1 : A.n; if (n > S.n) S.n = n; if (A.s) { if (S.s) for (const x of A.s) S.s.add(x); else S.s = A.s } }
const mk = () => ({ n: 0, s: undefined, h: 0 })
// Both run last, against what the node's other keywords evaluated.
const late = (make) => (x, er, k, B, sub, kid) => { (B.own ||= []).push(make(x !== false && sub(x), er, k, kid)) }
const unevaluatedProperties = late((f, er, k, kid) => (v, A, X) => {
  if (!isObj(v) || A.n || A.h == 1) return true
  let ok = true
  for (let i = 0, ks = keys(v), p; i < ks.length;) {
    p = ks[i++]
    if (A.s?.has(p)) continue
    if ((!(f ? kid(f, v[p], undefined, X, k, p) : X && er(X, k, { unevaluatedProperty: p }, 'must NOT have unevaluated properties'))) && (ok = false, !X)) return false
  }
  A.n = 1
  return ok
})
const unevaluatedItems = late((f, er, k, kid) => (v, A, X) => {
  if (!isArr(v)) return true
  let ok = true
  for (let i = A.n; i < v.length; i++) {
    if (A.s?.has(i)) continue
    if (!f) return X && er(X, k, { limit: i }, `must NOT have more than ${i} items`)
    if ((!kid(f, v[i], undefined, X, k, i)) && (ok = false, !X)) return false
  }
  A.n = v.length
  return ok
})
export const unevaluated = { name: 'unevaluated', e: { K: { unevaluatedProperties, unevaluatedItems }, mk, mark, note, join } }
