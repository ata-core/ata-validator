'use strict'

// apRich (lib/enrich-site.js) puts an error in its place as it comes, where
// `ap` and `sr` (lib/combined-runtime.js) append it and sort the list after.
// The two have to give one list, whatever kinds of keys are mixed in it.
const assert = require('assert')
const { apRich, apRaw } = require('../lib/enrich-site')
const { ap, sr, apState } = require('../lib/combined-runtime')

let seed = 3
const rnd = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return (seed >>> 8) % n }
// Stands in for the reader: by the number in the path, then the path, then as
// they came.
const reader = (list) => list.map((x, i) => [+/\d+/.exec(x.schemaPath)[0], x.schemaPath, i, x])
  .sort((a, b) => a[0] - b[0] || (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0) || a[2] - b[2]).map((x) => x[3])

const EXACT = 0
const COARSE = 1
const UNKNOWN = 2
const DEFINITION = 3
let placed = 0
for (let round = 0; round < 150000; round++) {
  const n = 2 + rnd(rnd(4) ? 8 : 22)
  const keys = 2 + rnd(12)
  const kind = rnd(4)
  const A = apState()
  const B = apState()
  let a, b
  for (let i = 0; i < n; i++) {
    const k = rnd(keys)
    if (kind === DEFINITION && k % 3 === 0) {
      // A definition's function fills a list of its own, on the same state.
      let ownA, ownB
      for (let m = 1 + rnd(3); m > 0; m--) {
        const x = { schemaPath: 'd' + k + '/' + rnd(2), id: i + '.' + m }
        ownA = apRich(A, ownA, x, -(k + 2))
        ownB = ap(B, ownB, x, -(k + 2))
      }
      if (a === undefined) { a = ownA; b = ownB } else { a.push(...ownA); b.push(...ownB) }
      continue
    }
    const coarse = kind === COARSE && k % 3 === 0
    const o = coarse ? -(k + 2) : kind === UNKNOWN && !rnd(6) ? -1 : k
    const x = { schemaPath: (coarse ? 'c' + k + '/' + rnd(2) : 'p' + k), id: i }
    a = (rnd(5) ? apRich : apRaw)(A, a, x, o)
    b = ap(B, b, x, o)
  }
  if (A.mo && !B.mo) placed++
  const done = (S, e) => (S.mo ? e : sr(S, e, reader)).map((x) => x.schemaPath + '#' + x.id).join()
  assert.strictEqual(done(A, a), done(B, b), `kind ${kind}`)
}
assert.ok(placed > 10000, `too few lists put in order as they came: ${placed}`)
console.log(`ok: ${placed} lists put in order as they came, all as the sort gives them`)
