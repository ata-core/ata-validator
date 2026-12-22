'use strict'

// A reference that resolves to nothing has an unknown verdict. Failing it in
// place can only reject, unless it stands under a keyword that can invert a
// failure: not, an if condition, a oneOf branch, contains with maxContains,
// a node with unevaluated*, or anything beneath one, through references too.
// There failing it could accept (`{not: {$ref: 'missing.json'}}`), and the
// schema is refused when an engine is built for it: inverted() throws
// "ata2: cannot resolve $ref X", naming the first such reference. Every
// object under a node is taken for a subschema but those under $defs and
// definitions, which are reached by reference, and the names of a map are
// names, not keywords (a property called `not` is no negation); a
// $dynamicRef is followed to every anchor it could land on. So it errs
// towards refusing. References resolve as in the walk. The verdict core and
// ata-validator/ir ask it too. Each engine supplies its own resolver.
// KIND, by name: -1 a keyword that can invert a failure, n > 0 a map whose
// values are subschemas n levels down.
const KIND = { not: -1, if: -1, oneOf: -1, properties: 1, patternProperties: 1, dependentSchemas: 1, propertyDependencies: 2 }
module.exports = (resolveRef) => function inverted (root, state, v1) {
  const seen = [new Set(), new Set()]
  // The first such reference: its keyword and text.
  const go = (s, b, u, m) => {
    if (Object(s) !== s || seen[u].has(s)) return
    seen[u].add(s)
    let r
    if (!m) {
      b = state.nodeBase.get(s) || b
      if (s.unevaluatedProperties !== undefined || s.unevaluatedItems !== undefined) u = 1
      for (const k of ['$ref', '$dynamicRef']) {
        const x = s[k]
        if (typeof x !== 'string') continue
        // v1 writes `$dynamicRef` as the bare name of a `$dynamicAnchor`
        // ("items"), read as that fragment ("#items"): dynamicRefUri of
        // lib/interpreter-core.js, held to it by tests/test_v2_v1_rules.js.
        const t = resolveRef(v1 && k !== '$ref' && x && !x.includes('#') ? '#' + x : x, b, state)
        // Under v1 a $dynamicRef with no first target is looked up on the
        // dynamic scope: it names nothing only where no resource declares the
        // anchor (the name as written: one that is not found refuses). Read
        // as a URI, a bare v1 name that some resource has as its `$id`
        // resolved here and failed in place where it ran.
        if (t.node === undefined) { if (u && (k === '$ref' || !v1 || ![...state.dynamicAnchors.values()].some((a) => a.has(x.slice(x.indexOf('#') + 1))))) return [k, x] } else if ((r = go(t.node, t.base, u, 0))) return r
      }
      if (s.$dynamicRef !== undefined) for (const a of state.dynamicAnchors.values()) for (const x of a.values()) if ((r = go(x, b, u, 0))) return r
    }
    for (const k in s) {
      const c = m ? 0 : KIND[k] | 0
      if ((m || (k[0] !== '$' && k !== 'definitions')) && (r = go(s[k], b, c < 0 || (!m && k === 'contains' && s.maxContains !== undefined) ? 1 : u, m ? m - 1 : c > 0 ? c : 0))) return r
    }
  }
  const r = go(root, state.rootBase, 0, 0)
  if (r) throw new Error(`ata2: cannot resolve ${r[0]} ${r[1]}`)
}
