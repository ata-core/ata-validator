// Errors in the order of their schema paths in the schema, as the Node entry
// reports them. Where a schema path stands is the index of each step among its
// node's keys, as far as the path exists. A path that leaves the schema where
// a node has a `$ref` stands at that key and, when the reference is a pointer
// the entry follows (into this document, or a registered document by its
// name), goes on inside the target.
// Errors at one place (behind a reference the entry does not follow) keep the
// order they were found in, so a node's keywords are compiled in the table's
// order, which is the Node entry's, not the schema's.
import { isArr, isObj, isStr, keys, unesc, sp } from '../engine.mjs'
import { KIND } from './kind.mjs'
export const order = {
  name: 'order',
  e: {
    keys: (ks, K) => { if (ks[1]) { const all = keys(K); ks.sort((a, b) => all.indexOf(a) - all.indexOf(b)) } return ks },
    // A schema path below a node, one string each time, so that its place is
    // looked up by a string already hashed: kept by the node for the first
    // path it is reached by, and for any other in `far` (4096 paths above,
    // then it starts again). Not while branches are walked for their errors.
    path: (C) => {
      const far = C.far ||= ((paths) => (s, j) => { let t = paths.get(s); t || (paths.size > 4095 && paths.clear(), paths.set(s, t = {})); return t[j] ??= s + '/' + j })(new Map())
      let at; let memo
      return (X, j, s = sp(X)) => (at ??= s) === s ? (memo ||= {})[j] ??= at + '/' + j : C.p ? s + '/' + j : far(s, j)
    },
    sort: ({ root, rootRes, resOf, see, find, registered }) => {
      const places = new Map()
      const place = ({ schemaPath: path }) => {
        let r = places.get(path)
        if (r !== undefined) return r
        const segs = path.split('/')
        let s = root; let res = rootRes; let m = 0; let hops = 0
        r = ''
        for (let i = 1; i < segs.length;) {
          if (s === null || typeof s != 'object') break
          const k = unesc(segs[i])
          let n = s
          if (!m && isObj(s)) { res = resOf && resOf.get(s) || res; n = see(s, res) }
          const ks = keys(n)
          const j = isArr(n) ? (k == +k && k in n ? +k : -1) : ks.indexOf(k)
          if (j < 0) {
            const at = ks.indexOf('$ref'); const t = isStr(n.$ref) && hops < 64 && find(n.$ref, res)
            const follows = t && t.n !== null && typeof t.n == 'object' && t.n !== s && (t.f == '' || t.f[0] == '/') && (n.$ref[0] == '#' || registered && registered.has(t.t))
            if (at >= 0 && (follows || !hops)) r += String.fromCharCode(at)
            if (!follows) break
            s = t.n; res = t.r; m = 0; hops++
            continue
          }
          r += String.fromCharCode(j); s = n[k]; i++
          m = m ? m - 1 : KIND[k] ? KIND[k] >> 1 : 99
        }
        if (places.size < 4096) places.set(path, r)
        return r
      }
      // A list in order is returned as it is. Out of order, a short list is
      // sorted in place by insertion, and a long one with each error's place
      // looked up once.
      return (e) => {
        for (let i = 1, j, x; i < e.length; e[j] = x, i++) for (x = e[j = i]; j && place(e[j - 1]) > place(x);) { if (e[9]) return e.map((x) => [place(x), x]).sort((a, b) => (a[0] > b[0]) - (a[0] < b[0])).map((x) => x[1]); e[j] = e[--j] }
        return e
      }
    },
  },
}
