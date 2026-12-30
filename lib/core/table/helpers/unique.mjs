// The uniqueItems keyword over a duplicate search: the indexes of two equal
// items, or nothing. The uniqueItems piece hands the one the build path
// ships; ata-validator/v2/web hands the caller's.
import { isArr } from '../engine.mjs'
// `all`, where one is handed, answers a verdict: it stops at the first
// duplicate and does not look for the pair an error names.
export const unique = (dup, all) => (x, er, k) => x && ((v, A, X) => { if (all && !X) return !isArr(v) || all(v); const p = isArr(v) && dup(v); return !p || X && er(X, k, { i: p[0], j: p[1] }, `must NOT have duplicate items (items ## ${p[1]} and ${p[0]} are identical)`) })
