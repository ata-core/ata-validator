// The one error a failed anyOf or oneOf reports, with its code and the closest
// branch's errors under it, or the branches that passed where one had to.
import { isStr, ip } from '../engine.mjs'
const SEVERITY = { type: 10, const: 8, enum: 8, required: 5, format: 3, minLength: 3, maxLength: 3, minimum: 3, maximum: 3, pattern: 3, additionalProperties: 2, unevaluatedProperties: 2, unevaluatedItems: 2 }
const fail = (list, kw, fs, { path, C }) => {
  // Each branch's schema step, made once: it is the key its path is kept under.
  const js = list.map((x, i) => kw + '/' + i)
  return (v, X) => {
    const hit = []
    let br
    // C.p: the branches are walked for their errors, most of which are dropped.
    C.p++
    try { br = fs.map((f, i) => { const x = { e: [], p: ip(X), s: path(X, js[i]) }; if (f(v, undefined, x)) hit.push(i); return x }) } finally { C.p-- }
    const e = { code: 'ATA4002', keyword: kw, instancePath: ip(X), path: ip(X), schemaPath: path(X, kw), message: `value matched ${hit.length} of ${fs.length} ${kw} variants`, params: { passingSchemas: hit } }
    if (hit.length) e.message += ', expected exactly one'
    else {
      let at = 0; let low = 1 / 0
      br.forEach((x, i) => { let sc = x.e.length * 100; for (const y of x.e) sc += SEVERITY[y.keyword] || 4; if (sc < low) { low = sc; at = i } })
      e.code = kw == 'oneOf' ? 'ATA4001' : 'ATA4003'
      e.params = { variants: fs.length, closest: at, closestName: isStr(list[at]?.title) && list[at].title || 'variant ' + (at + 1) }
      e.branchErrors = C.sorted ? C.sorted(br[at].e) : br[at].e
    }
    X.e.push(e)
    return false
  }
}
export const branches = { name: 'branches', e: { fail } }
