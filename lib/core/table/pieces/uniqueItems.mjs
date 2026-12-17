// The uniqueItems keyword over the duplicate search, the ES module the build
// path already ships (lib/kernels/unique.mjs, generated from lib/unique-items.js).
import { isArr } from '../engine.mjs'
import { duplicatePair } from '../../../kernels/unique.mjs'
const unique = (x, er, k) => x === true && ((v, A, X) => { const p = isArr(v) && duplicatePair(v); return !p || X && er(X, k, { i: p[0], j: p[1] }, `must NOT have duplicate items (items ## ${p[1]} and ${p[0]} are identical)`) })
export const uniqueItems = { name: 'uniqueItems', e: { K: { uniqueItems: unique } } }
