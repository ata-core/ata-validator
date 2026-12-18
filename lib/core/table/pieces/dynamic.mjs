// $dynamicRef and $dynamicAnchor, and the scope of resources a walk has
// entered. The scope is one of resources, so this piece carries them.
import { isStr, no, SUPPLY } from '../engine.mjs'
import { resources } from './resources.mjs'
const dynamicRef = (x, er, k, B) => {
  if (!isStr(x)) return
  const { C, res } = B; const { node, resOf, scope, dynamic } = C; const v1 = C.d0 == 2
  // Under v1 a bare name is that anchor.
  const uri = v1 && x && !x.includes('#') ? '#' + x : x; const msg = 'cannot resolve $dynamicRef ' + x; let t
  B.t = 1
  C.later.push(() => {
    for (const m of dynamic.values()) for (const y of m.values()) node(y, resOf.get(y))
    t = C.find(uri, res)
    if (t.n !== undefined) node(t.n, t.r)
    // A name no document holds is refused, unless the piece that fails it in
    // place is registered. Under v1 the name is looked for along the scope of
    // each walk, so a missing first target is not the end of it.
    else C.lax || v1 && [...dynamic.values()].some((a) => a.has(t.f)) || no(msg + SUPPLY)
  })
  return (v, A, X) => {
    let y = t.n; let r = t.r
    // 2020-12 looks along the dynamic scope only when the first target carries the anchor itself; v1 always does.
    if (t.f && t.f[0] != '/' && (v1 || (y !== undefined && dynamic.get(r.b)?.get(t.f) === y))) {
      for (const q of scope) { const z = dynamic.get(q.b)?.get(t.f); if (z) { y = z; r = q; break } }
    }
    return y === undefined ? X && er(X, k, { ref: x }, msg) : node(y, r)(v, A, X)
  }
}
export const dynamic = /* @__PURE__ */ (() => ({
  ...resources,
  name: 'dynamic',
  e: {
    ...resources.e,
    K: { ...resources.e.K, $dynamicRef: dynamicRef, $dynamicAnchor: () => {} },
    // Every node as the index reaches it: its dynamic anchor, by its resource.
    walk: (C, s, n, res) => {
      const d = C.dynamic ||= new Map(); const a = n.$dynamicAnchor
      if (isStr(a)) {
        C.anchors.set(res.b + '#' + a, s)
        d.set(res.b, (d.get(res.b) || new Map()).set(a, s))
      }
      if (n.$dynamicRef !== undefined) C.dyn = 1
    },
    wrap: (f, res, { scope, dyn }) => dyn
      ? (v, S, X) => {
          const enter = scope[scope.length - 1] !== res
          if (enter) scope.push(res)
          const ok = f(v, S, X)
          if (enter) scope.pop()
          return ok
        }
      : f,
  },
}))()
