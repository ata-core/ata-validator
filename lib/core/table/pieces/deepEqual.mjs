// const and enum of a value that is an object or an array, compared by its
// contents: arrays item by item, objects by their enumerable own names,
// whatever the order. The schema value's names are read once, here, and a name
// at the same place in the document is not looked up again. A member is handed
// on only where it is not the same value, to a comparison made the first time
// one is needed.
import { isArr, isObj, keys, enumerable } from '../engine.mjs'
const same = (a) => {
  if (!a || typeof a != 'object') return (b) => a === b
  const m = isArr(a); const k = m ? a : keys(a); const n = k.length; const f = Array(n)
  return m
    ? (b) => { if (!isArr(b) || b.length != n) return false; for (let i = n; i--;) if (a[i] !== b[i] && !(f[i] ||= same(a[i]))(b[i])) return false; return true }
    : (b) => {
        if (!isObj(b)) return false
        const kb = keys(b)
        if (kb.length != n) return false
        for (let i = n, x; i--;) if ((x = k[i]) !== kb[i] && !enumerable(b, x) || a[x] !== b[x] && !(f[i] ||= same(a[x]))(b[x])) return false
        return true
      }
}
export const deepEqual = { name: 'deepEqual', e: { same } }
