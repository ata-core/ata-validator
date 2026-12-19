// A reference that names nothing fails where it stands, which can only
// reject, unless it stands where a failure can turn into an acceptance: under
// not, an if, a oneOf branch, contains with maxContains, a node with
// unevaluated*, or anything beneath one, through references too. Such a
// schema is refused. Every object under a node is taken for a subschema, so it
// errs towards refusing. Below a map of subschemas the names are skipped.
import { isObj, isStr, no, SUPPLY } from '../engine.mjs'
import { KIND } from '../helpers/kind.mjs'
const after = (C) => {
  const { resOf, see, find, root, rootRes } = C; const v1 = C.d0 == 2; const named = [...(C.dynamic || new Map()).values()]
  const seen = [new Set(), new Set()]
  const inverted = (s, res, u, m) => {
    if (Object(s) !== s || seen[u].has(s)) return
    seen[u].add(s)
    if (!m) {
      res = resOf && resOf.get(s) || res
      if (isObj(s)) s = see(s, res)
      if (s.unevaluatedProperties !== undefined || s.unevaluatedItems !== undefined) u = 1
      for (const k of ['$ref', '$dynamicRef']) {
        const x = s[k]
        if (!isStr(x)) continue
        const t = find(v1 && k != '$ref' && x && !x.includes('#') ? '#' + x : x, res)
        if (t.n !== undefined) inverted(t.n, t.r, u, 0)
        else if (u && (k == '$ref' || !v1 || !named.some((a) => a.has(t.f)))) no(`cannot resolve ${k} ${x}` + SUPPLY)
      }
      if (s.$dynamicRef !== undefined) for (const a of named) for (const x of a.values()) inverted(x, res, u, 0)
    }
    for (const k in s) if (m || (k[0] != '$' && k != 'definitions')) inverted(s[k], res, !m && (k == 'not' || k == 'if' || k == 'oneOf' || (k == 'contains' && s.maxContains !== undefined)) ? 1 : u, m ? m - 1 : KIND[k] & 1 ? 0 : KIND[k] >> 1)
  }
  if (C.later[0]) inverted(root, rootRes, 0, 0)
}
export const lax = { name: 'lax', e: { lax: 1, after } }
