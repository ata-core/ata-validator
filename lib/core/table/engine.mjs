// The keyword-table core of the 2.0 web entry. Not shipped yet: nothing in
// the export map reaches this directory and the tarball leaves it out. The
// browser and worker entry is lib/core/entry.mjs until every unit of the
// table core has landed.
//
// It is the engine of lib/core/web.mjs taken apart: a core that reads a schema
// node key by key through a table of keyword handlers, and pieces
// (lib/core/table/pieces) that add handlers and hooks to the same table.
//
//   compile(schema, P) -> { isValid(value), validate(value) }
//     P.K        the table (lib/core/table/table.mjs, generated). Under each
//                keyword ata gives a meaning: its handler, or the name of the
//                piece that brings one. The order of its names is the order
//                the Node entry compiles a node's keywords in.
//     P.checks   format name -> check
//     P.formats  the caller's own format checks
//     P.schemas  the caller's documents (the resources piece reads them)
//   and the hooks a piece may set:
//     res            the index of every document and references by address
//     view           the older dialects: one node rewritten
//     lax, after     a reference that names nothing fails where it stands
//     wrap, walk     the dynamic scope around a node's checks, its anchors
//     mk mark note join   what a node evaluated, for unevaluated*
//     same           const and enum of an object or an array
//     regex, safe    a compiled pattern, the linear pattern engine
//     fail           the anyOf and oneOf error
//     path sort      the order of the errors
//     pre            a list, called before the root is built
//
// A key with a handler is compiled. A key whose handler is not in the table
// refuses the schema by the name of the piece. Any other key is an annotation.
// The refusal is made where the keyword would be compiled, for every node a
// document can reach, through references too, so a missing piece cannot turn
// into a check that is skipped.
//
// Without the resources piece a schema is one document: a reference is a JSON
// pointer into it ("#/$defs/a", "#"), any other is refused, and so is an `$id`
// below the root on the way to a node that is read.
export const isArr = Array.isArray
export const isObj = (v) => typeof v == 'object' && !!v && !isArr(v)
export const isStr = (v) => typeof v == 'string'
export const has = Object.hasOwn
export const keys = Object.keys
// An own name holding a value: what required, dependentRequired and
// dependentSchemas read as present.
export const held = (v, k) => has(v, k) && v[k] !== undefined
// A copy of a schema's value for the errors of a node to hold, made once when
// the node is built, so that an edit of an error is not an edit of the schema.
// The errors of one validator share it. The checks keep reading the schema's own.
export const isRef = (x) => typeof x == 'object' && x
export const fresh = (v) => isRef(v) ? isArr(v) ? v.map(fresh) : Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fresh(x)])) : v
export const enumerable = (o, k) => ({}).propertyIsEnumerable.call(o, k)
export const unesc = (k) => k.replace(/~1/g, '/').replace(/~0/g, '~')
// A step of a path, escaped where it needs it. An index is a number and needs nothing.
export const esc = (k) => '/' + (k.replace && /[~/]/.test(k) ? k.replace(/~/g, '~0').replace(/\//g, '~1') : k)
export const no = (what) => { throw new Error('ata2: ' + what) }
// The refusal of a schema that needs a piece: what needs it, and where the piece is.
export const how = (piece) => " needs 'ata-validator/features/" + piece + "'"
export const miss = (what, piece) => no(what + how(piece))
const T = () => true
// string 1, number 2, integer 4, boolean 8, null 16, object 32, array 64: an
// integer is a number too, and a number that is not finite is nothing.
export const bits = (v) => { const t = typeof v; return t == 'string' ? 1 : t == 'number' ? Number.isInteger(v) ? 6 : 2 * isFinite(v) : t == 'boolean' ? 8 : t == 'object' ? v === null ? 16 : isArr(v) ? 64 : 32 : 0 }
export const D7 = 'draft7'
export const RES = 'resources'
// The end of the refusal of a reference that names nothing: where its schema can come from.
export const SUPPLY = ": add its schema by addSchema() or the schemas option, with 'ata-validator/features/" + RES + "'"
// The same where the lax piece, registered beside resources, would answer it
// instead by failing a document where the reference stands. load() and
// featuresFor() never add lax.
export const LAX = SUPPLY + ", or 'ata-validator/features/lax' beside it"
// The dialect a `$schema` names: 4, 6, 7 the drafts, 3 2019-09, 2 v1, 0 2020-12
// and anything else. The core reads draft-07 and 2019-09 where no node needs
// the rewrite; the older drafts and v1 are the draft7 piece's.
const DRAFT = /^http:\/\/json-schema\.org\/draft-0([467])\/schema#?$|^https:\/\/json-schema\.org\/(?:draft\/(2)019-09\/schema|v1(?:\/schema|\/2026)?|draft\/next\/schema)#?$/
export const dialect = (s) => { const m = DRAFT.exec(s.$schema); return m ? m[2] ? 3 : +m[1] || 2 : 0 }
// The node a JSON pointer names. `on` is called with each node on the way.
export const pointer = (n, f, on) => {
  if (f != '/') {
    for (const raw of f.slice(1).split('/')) {
      const k = unesc(raw)
      if (n === null || typeof n != 'object') return
      on && on(n)
      n = isArr(n) ? n[+k] : k in n ? n[k] : n[k == 'definitions' ? '$defs' : k == '$defs' ? 'definitions' : k]
    }
  }
  return n
}

// X, while errors are collected: e the errors, and the instance and schema
// paths p and s, which a subschema's X puts together only for an error, from
// the X above it (u), its instance step r and its schema step j, by g.
export const ip = (X) => X.p ??= ip(X.u) + (X.r === undefined ? '' : X.r.i ?? esc(X.r))
export const sp = (X) => X.s ??= X.g(X.u, X.j)
const F = (v, A, X) => (X && X.e.push({ keyword: 'not', instancePath: ip(X), schemaPath: sp(X), params: {}, message: 'boolean schema is false' }), false)

export function compile (root, P) {
  const { K, view, mk, join } = P
  const built = new Map()
  const views = new Map()
  const open = []
  const later = []
  const rootRes = { b: '', d: root ? dialect(root) : 0, n: root }
  // What the handlers and the hooks are handed of this schema: P, and the
  // dialect of the root, the walk's stacks, and what the hooks add.
  const C = { ...P, p: 0, root, rootRes, d0: rootRes.d, views, open, later, scope: [rootRes] }
  // A node as it is read: the draft7 piece's rewrite of it, or the node itself.
  const see = C.see = view ? (s, res) => { let n = views.get(s); n || views.set(s, n = view(s, res)); return n } : (s) => s
  // Drafts 4 and 6 and v1 are read through the rewrite only.
  C.old = (d) => view || d & 1 || d && miss('this dialect', D7)
  C.old(C.d0)
  // { n: the node a reference names, or undefined; r: its resource; f: the fragment; t: the document it is in }
  C.find = (ref, res) => {
    if (ref[0] != '#' || ref[1] && ref[1] != '/') miss('$ref ' + ref, RES)
    const f = decodeURIComponent(ref.slice(1))
    // A node on the way is asked as it is read: the rewrite makes an `$id` of an older `id`.
    return { n: f ? pointer(root, f, (n) => n !== root && isStr((view ? view(n, res) : n).$id) && miss('$id', RES)) : root, r: res, f, t: root }
  }
  if (P.res) P.res(C)
  else if (P.schemas) miss('the schemas option', RES)
  const { resOf } = C

  const node = C.node = (s, res) => {
    if (s === false) return F
    if (!isObj(s)) return T
    let f = built.get(s)
    if (!f) {
      let g
      built.set(s, (v, A, X) => g(v, A, X))
      built.set(s, f = g = build(s, resOf && resOf.get(s) || res))
    }
    return f
  }

  const names = keys(K)
  const build = (s, res) => {
    const n = see(s, res)
    const c = []
    // A schema path below this node. The order piece keeps one string for each.
    const path = P.path ? P.path(C) : (X, j) => sp(X) + '/' + j
    // One shape for every node: C the schema's context, then what the handlers
    // set: m a type mask, t a reference, o and i the object and the items walk
    // made, own the checks that run last, of a node that reads what it evaluated.
    const B = { C, n, res, path, m: 0, t: 0, o: 0, i: 0, own: 0 }
    const sub = (x) => node(x, res)
    // An error is made only where errors are collected: every caller asks X first.
    const er = (X, keyword, params, message, j = keyword) => !X.e.push({ keyword, instancePath: ip(X), schemaPath: path(X, j), params, message })
    // A subschema at schema step j and instance step r.
    const kid = (f, v, A, X, j, r) => f(v, A, X && { e: X.e, u: X, r, j, g: path })
    // Every name a read of the node would find, its own or inherited, listed or
    // not, so that no spelling of a schema hides a keyword from the table.
    const ks = new Set()
    for (let o = n; o; o = Object.getPrototypeOf(o)) for (const k of Object.getOwnPropertyNames(o)) K[k] && n[k] !== undefined && ks.add(k)
    // In the table's order and not the schema's: what looks at the value alone
    // comes before the walks into its children. Measured on SchemaStore, the
    // schema's own order made isValidObject slower than the entry that ships
    // on three schemas of 94.
    for (const k of [...ks].sort((a, b) => names.indexOf(a) - names.indexOf(b))) {
      const h = K[k]
      if (isStr(h)) {
        // `dependencies` and `$recursive*` have a meaning in the older dialects
        // only, which the rewrite reads, and an `$id` below the root only.
        if (h == D7 ? !view && res.d : h != RES || s !== root) miss(k, h)
      } else {
        const f = h(n[k], er, k, B, sub, kid)
        f && c.push(f)
      }
    }
    if (B.own) c.push(...B.own)
    const len = c.length; const own = B.own
    if (!len) return T
    // The first two are read from this node's context and not through the list,
    // measured faster on a page that checks a hundred schemas in turn.
    const a = c[0]; const b = c[1]
    // A is what this node evaluated, kept only when it or a node above reads
    // it, and handed up only on success.
    let steps = (v, S, X) => {
      const A = S || own ? mk() : undefined
      let ok = true
      if ((!a(v, A, X)) && (ok = false, !X)) return false
      if (b && (!b(v, A, X)) && (ok = false, !X)) return false
      for (let i = 2; i < len; i++) if ((!c[i](v, A, X)) && (ok = false, !X)) return false
      if (ok && S) join(S, A)
      return ok
    }
    // A node that is a type alone hands its type up, for the items loop.
    steps.t = len < 2 && B.m
    if (P.wrap) steps = P.wrap(steps, res, C)
    if (!B.t) return steps
    // A value already being checked against this node is satisfied: a document
    // that holds itself, a reference that names its own node.
    return (v, S, X) => {
      for (let i = open.length; i; i -= 2) if (open[i - 2] === s && open[i - 1] === v) return true
      open.push(s, v)
      const ok = steps(v, S, X)
      open.pop(); open.pop()
      return ok
    }
  }

  const sort = P.sort && P.sort(C)
  C.sorted = sort
  for (const h of P.pre) h(C)
  const f = node(root, rootRes)
  // What the references reach is built now, so that a schema that needs a
  // piece, or names what cannot be found, is refused here and not at the first
  // document that gets there.
  for (const go of later) go()
  if (P.after) P.after(C)
  const { scope } = C
  // The stacks are as a walk leaves them, unless it threw.
  const run = (v, X) => { if (scope.length > 1 || open.length) scope.length = 1, open.length = 0; return f(v, undefined, X) }
  return {
    isValid: (v) => run(v),
    // One walk, collecting as it goes: a rejection is not walked again.
    validate: (v) => {
      const X = { e: [], p: '', s: '#' }
      return run(v, X) ? { valid: true, data: v, errors: [] } : { valid: false, errors: sort && X.e[1] ? sort(X.e) : X.e }
    },
  }
}
