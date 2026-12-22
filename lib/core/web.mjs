import { publishedLeap } from '../published-leap.mjs'
// The web run-time engine: a schema as closures built once per node, written
// for bytes. It answers as the 2.0 browser entry does (lib/validator-full.js
// over lib/engine-full.js): the same verdicts, and for a rejection the same
// plain errors, every field, in the same order. scripts/gate.js holds it to
// that on the official suite and SchemaStore (the `web engine` paths).
//
// Not an entry for applications. The integrations' wrappers import
// `compile` from `ata-validator/v2/web` (declared in web.d.ts) and hand it
// what the schema needs:
//
//   compile(schema, { schemas, meta, formats, checks, safe, dup })
//     schemas  the caller's documents: an array (each with an `$id`) or an
//              object of id to document
//     meta     the official meta-schemas as [id, document] pairs, for a schema
//              that references one
//     formats  the caller's own format functions
//     checks   the built-in format checks registered, by format name
//     safe     the linear pattern engine's compile, for a pattern the platform
//              RegExp does not run in linear time
//     dup      the uniqueItems duplicate search
//     em       true where the caller rewrites the messages of a schema with
//              the errorMessage keyword
//   -> { isValid(value), validate(value) }
//
// A schema that needs a piece it was not handed is refused with an Error whose
// message starts with "ata2:", never answered without it. It fills no
// defaults, coerces nothing and removes nothing.
//
// How it reads a schema. The entry rewrites the older dialects, `nullable`,
// boolean exclusive bounds and a fragment-only `$id` into the 2020-12
// spelling and runs one engine on the copy (lib/draft7.js). `view` below is
// that rewrite for one node, made when the node is first read, and the key
// order of the view is the copy's, which is what the errors are ordered by.
//
// Order. The entry sorts errors by the place of their schema path in the
// schema (lib/schema-order.js). `place` below gives that place as a string,
// one character per step of the path (the index of each key among its node's
// keys), so comparing two strings is comparing two places.
import { onPlatform } from './web-linear.mjs'
import { multipleOfCheck } from '../kernels/multiple-of.mjs'

// Shared with the entry over it (lib/core/entry.mjs), once in a page's bundle.
export const isArr = Array.isArray
export const isStr = (v) => typeof v == 'string'
const prim = (v) => v === null || typeof v != 'object'
const isObj = (v) => !prim(v) && !isArr(v)
const has = Object.hasOwn
// An own name holding a value: what required, dependentRequired and
// dependentSchemas read as present.
const held = (v, k) => has(v, k) && v[k] !== undefined
const keys = Object.keys
const each = (m, fn) => keys(m).map((k) => fn(k, m[k]))
const enumerable = (o, k) => ({}).propertyIsEnumerable.call(o, k)
const unesc = (k) => k.replace(/~1/g, '/').replace(/~0/g, '~')
// A step of a path, escaped where it needs it. An index is a number and needs nothing.
const esc = (k) => '/' + (k.replace && /[~/]/.test(k) ? k.replace(/~/g, '~0').replace(/\//g, '~1') : k)
const no = (what) => { throw new Error('ata2: ' + what) }
const T = () => true
// What a node evaluated, for unevaluated*: of a list the items below n and, in s, any past them; of an object
// every name when n is set or h is 1, else the names in s. The Set is made by the first name that needs it.
const note = (A, k) => (A.s ||= new Set()).add(k)
// One name, checked or not (h: 0 none yet, 1 all so far, 2 not all): kept from the first that is not.
const mark = (A, done, ks, i) => { if (A.h > 1) done && note(A, ks[i - 1]); else if (done) A.h = 1; else { A.h = 2; for (let j = 0; j < i - 1;) note(A, ks[j++]) } }
const join = (S, A) => { const n = A.h == 1 ? 1 : A.n; if (n > S.n) S.n = n; if (A.s) { if (S.s) for (const x of A.s) S.s.add(x); else S.s = A.s } }
// Whether a value has the same contents as `a`, a value of the schema:
// arrays item by item, objects by their enumerable own names, whatever the
// order. `a`'s names are read once, here, and a name at the same place in the
// document is not looked up again. A member is handed on only where it is
// not the same value, to a comparison made the first time one is needed.
const same = (a) => {
  if (prim(a)) return (b) => a === b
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
// string 1, number 2, integer 4, boolean 8, null 16, object 32, array 64: an
// integer is a number too, and a number that is not finite is nothing. Asked
// with Number.isInteger: a remainder is slow on a number near the largest.
const TYPES = 'string number integer boolean null object array'.split(' ')
const bits = (v) => { const t = typeof v; return t == 'string' ? 1 : t == 'number' ? Number.isInteger(v) ? 6 : 2 * isFinite(v) : t == 'boolean' ? 8 : t == 'object' ? v === null ? 16 : isArr(v) ? 64 : 32 : 0 }
// Code points, where they decide against m, a least (l) or a most: a string
// has at most as many as its length and at least half of it.
const points = (s, m, l) => { let n = s.length; if (l ? n < m || n >= 2 * m : n <= m || n > 2 * m) return n; for (let i = 0; i < s.length - 1; i++) if ((s.charCodeAt(i) & 0xfc00) == 0xd800 && (s.charCodeAt(i + 1) & 0xfc00) == 0xdc00) { n--; i++ } return n }
const NAMES = 'time date date-time ipv6 email url idn-email uri ipv4 uri-reference uri-template duration hostname regex idn-hostname relative-json-pointer iri-reference uuid json-pointer iri'.split(' ')
const SEVERITY = { format: 3, maxLength: 3, minimum: 3, minLength: 3, const: 8, pattern: 3, maximum: 3, additionalProperties: 2, unevaluatedProperties: 2, unevaluatedItems: 2, required: 5, enum: 8, type: 10 }
// Where a schema's subschemas are: 1 a schema, 2 a map of them, 3 a list, 4 a map of maps.
const KIND = { __proto__: null }
;['else if unevaluatedProperties not contains propertyNames unevaluatedItems then items additionalProperties', 'properties definitions patternProperties $defs dependentSchemas', 'prefixItems oneOf allOf anyOf', 'propertyDependencies'].forEach((l, i) => l.split(' ').forEach((k) => { KIND[k] = i + 1 }))
// A schema value as its node's errors share it: a copy, so that an edit of an
// error reaches neither the schema nor the answer.
const fresh = (v, o) => prim(v) ? v : (each(o = isArr(v) ? v.slice() : { ...v }, (k, x) => { o[k] = fresh(x) }), o)
const FALLBACK = 'ata://root'
const RECURSIVE = '__ata_recursive_anchor'
const PLAIN_NAME = /^#[A-Za-z][\w.:-]*$/
const DRAFT = /^http:\/\/json-schema\.org\/draft-0([467])\/schema#?$|^https:\/\/json-schema\.org\/draft\/(2)019-09\/schema#?$/
const V1 = /^https:\/\/json-schema\.org\/(v1(\/schema|\/2026)?|draft\/next\/schema)#?$/
const META = /"\$(?:ref|dynamicRef|recursiveRef)":"https?:\/\/json-schema\.org\/draft(?:-0[3467]\/schema|\/20(?:19-09|20-12)\/(?:schema|meta\/[\w-]+))["#]/
// 4, 6, 7 the drafts, 3 2019-09, 0 2020-12 and anything else.
const draft = (u) => { const m = DRAFT.exec(u); return m ? m[2] ? 3 : +m[1] : 0 }
const abs = (ref, base) => { try { return new URL(ref, base).href } catch { return ref } }
const split = (u) => { const i = u.indexOf('#'); return i < 0 ? [u, ''] : [u.slice(0, i), decodeURIComponent(u.slice(i + 1))] }

// X, while errors are collected: e the errors, and the instance and schema
// paths p and s, which a subschema's X puts together only for an error, from
// the X above it (u), its instance step r and its schema step j, by g. The
// instance step is kept as it was found and escaped only here: an item's
// index, a name of the document, or for `properties` the entry that holds
// the name already escaped (i). No step is the same instance.
const ip = (X) => X.p ??= ip(X.u) + (X.r === undefined ? '' : X.r.i ?? esc(X.r))
const sp = (X) => X.s ??= X.g(X.u, X.j)
const F = (v, A, X) => (X && X.e.push({ keyword: 'not', instancePath: ip(X), schemaPath: sp(X), params: {}, message: 'boolean schema is false' }), false)

// One node as the entry's rewritten copy has it. `res` is the node's
// resource: its base b, its document's draft d, its root n.
const view = (s, res) => {
  let n = s
  const d = res.d
  const w = () => n === s ? (n = { ...s }) : n
  const drop = (...ks) => { for (const k of ks) if (has(n, k)) delete w()[k] }
  if (d > 3) {
    if (d < 7) drop('if', 'then', 'else')
    if (d < 6) {
      drop('const', 'contains', 'propertyNames')
      if (isStr(s.id) && s.$id === undefined && !isStr(s.$ref)) w().$id = s.id
      drop('id')
    }
    // A node with `$ref` is that reference and nothing else.
    if (isStr(s.$ref)) n = { $ref: s.$ref, $defs: s.$defs, definitions: s.definitions, title: s.title }
    if (n.dependencies) {
      for (const [k, v] of Object.entries(n.dependencies)) { const t = isArr(v) ? 'dependentRequired' : 'dependentSchemas'; w()[t] = { ...n[t], [k]: v } }
      drop('dependencies')
    }
  }
  if (d == 3) {
    if (s.$recursiveAnchor === true && s === res.n) w().$dynamicAnchor = RECURSIVE
    if (isStr(s.$recursiveRef)) {
      if (s.$recursiveRef == '#' && res.n.$recursiveAnchor === true) w().$dynamicRef = '#' + RECURSIVE
      else if (s.$ref === undefined) w().$ref = s.$recursiveRef
    }
  }
  if (d > 2 && isArr(n.items)) {
    w().prefixItems = n.items
    if (n.additionalItems !== undefined) n.items = n.additionalItems
    else delete n.items
  }
  if (s.nullable === true && n.type !== undefined && !(isArr(n.type) && n.type.includes('null'))) w().type = [].concat(n.type, 'null')
  for (const m of ['minimum', 'maximum']) {
    const x = 'exclusiveM' + m.slice(1)
    if (typeof n[x] == 'boolean') {
      if (n[x] && typeof n[m] == 'number') { w()[x] = n[m]; delete n[m] } else delete w()[x]
    }
  }
  if (isStr(n.$id) && PLAIN_NAME.test(n.$id)) {
    if (n.$anchor === undefined) w().$anchor = n.$id.slice(1)
    delete w().$id
  }
  return n
}

export function compile (root, opt = {}) {
  const resources = new Map() // base -> the resource's root node
  const anchors = new Map() // base#name -> node
  const dynamic = new Map() // base -> name -> node
  const resOf = new Map() // node -> its resource
  const built = new Map()
  const views = new Map()
  const patterns = new Map()
  const open = []
  const user = opt.formats; const checks = opt.checks
  // A check is a function that is the table's own.
  const check = (t, name) => t && has(t, name) && typeof t[name] == 'function' && t[name]
  const d0 = draft(root && root.$schema)
  const v1 = isObj(root) && V1.test(root.$schema)
  let dyn = false
  const later = []

  const walk = (s, res, top) => {
    if (prim(s) || resOf.has(s)) return
    let n = view(s, res)
    if (!top && isStr(n.$id)) {
      const b = split(abs(n.$id, res.b))[0]
      if (!resources.has(b)) resources.set(b, s)
      n = view(s, res = { b, d: res.d, n: s })
    }
    resOf.set(s, res); views.set(s, n)
    if (isStr(n.$anchor)) anchors.set(res.b + '#' + n.$anchor, s)
    if (isStr(n.$dynamicAnchor)) {
      anchors.set(res.b + '#' + n.$dynamicAnchor, s)
      dynamic.set(res.b, (dynamic.get(res.b) || new Map()).set(n.$dynamicAnchor, s))
    }
    if (n.$dynamicRef !== undefined) dyn = true
    for (const k in n) {
      const c = KIND[k]; const x = n[k]
      if (c == 1) walk(x, res)
      else if (c == 3 ? isArr(x) : c && isObj(x)) for (const y of Object.values(x)) c < 4 ? walk(y, res) : isObj(y) && Object.values(y).forEach((z) => walk(z, res))
    }
  }
  const index = (s, b, d) => {
    if (prim(s)) return
    if (!resources.has(b)) resources.set(b, s)
    walk(s, { b, d, n: s }, 1)
  }
  const idOf = (s, d) => { const x = isObj(s) && (view(s, { d, n: s }).$id || s.$id); return isStr(x) && x[0] != '#' ? x : '' }

  const rootId = idOf(root, d0)
  const rootBase = rootId ? abs(split(rootId)[0], FALLBACK) : FALLBACK
  const rootRes = { b: rootBase, d: d0, n: root }
  const scope = [rootRes]
  index(root, rootBase, d0)
  // The caller's documents, then the meta-schemas, under each name once.
  const docs = new Map()
  const given = opt.schemas || []
  for (const [k, s] of isArr(given) ? given.map((s) => [0, s]) : Object.entries(given)) {
    const id = idOf(s, isObj(s) && s.$schema !== undefined ? draft(s.$schema) : d0)
    if (k === 0 && !id) throw new Error('Schema in schemas option must have $id')
    if (k !== 0) docs.set(k, s)
    if (id) docs.set(id, s)
  }
  const meta = isObj(root) && docs.get(root.$schema)
  if (meta && isObj(meta.$vocabulary)) no('vocabularies')
  const text = JSON.stringify(root) || ''
  // ajv-errors' keyword rewrites the messages, which this engine does not do:
  // refused unless the caller does it (`em`).
  if (!opt.em && text.includes('"errorMessage"')) no('errorMessage')
  if (META.test(text)) for (const [k, s] of opt.meta || no('metaschemas')) docs.has(k) || docs.set(k, s)
  for (const n of ['idn-hostname', 'idn-email']) if (text.includes('"format":"' + n + '"') && !check(user, n) && !check(checks, n)) no('format ' + n)
  const registered = new Set(docs.values())
  for (const [id, s] of docs) {
    const b = abs(split(id)[0], FALLBACK)
    if (!resources.has(b)) index(s, b, isObj(s) && s.$schema !== undefined ? draft(s.$schema) : d0)
    if (!resources.has(id)) resources.set(id, s)
  }

  const pointer = (n, f) => {
    if (f != '/') {
      for (const raw of f.slice(1).split('/')) {
        const k = unesc(raw)
        if (prim(n)) return
        n = isArr(n) ? n[+k] : k in n ? n[k] : n[k == 'definitions' ? '$defs' : k == '$defs' ? 'definitions' : k]
      }
    }
    return n
  }
  // { n: the node a reference names, or undefined; r: its resource; f: the fragment; t: the document or resource it is in }
  const find = (ref, res) => {
    const [raw, f] = split(ref)
    let b = split(abs(ref, res.b))[0]
    let t = resources.get(b)
    if (t === undefined && b == FALLBACK) t = resources.get(b = rootBase)
    if (t === undefined) t = resources.get(b = raw)
    if (t === undefined) return { f }
    const n = !f ? t : f[0] == '/' ? pointer(t, f) : anchors.get(b + '#' + f)
    return { n, r: resOf.get(n) || resOf.get(t) || res, f, t }
  }
  const regex = (src) => {
    let re = patterns.get(src)
    if (!re) {
      const plain = () => { try { return new RegExp(src, 'u') } catch { return new RegExp(src) } }
      if (onPlatform(src)) re = plain()
      else { const safe = opt.safe || no('patterns'); try { re = safe(src) } catch { re = plain() } }
      patterns.set(src, re)
    }
    return re
  }

  // Where a schema path stands in the root schema as the entry reads it: the
  // index of each step among its node's keys, as far as the path exists. A
  // path that leaves the schema where a node has a `$ref` stands at that key
  // and, when the reference is a pointer the entry follows (into this
  // document, or a registered document by its name), goes on inside the target.
  const places = new Map()
  // The schema paths of a node reached by more than one (a node under a
  // reference has one for each place that refers to it), by the path above
  // and the step: 4096 paths above, then it starts again. Not while the
  // branches of a failed anyOf or oneOf are walked for their errors
  // (`probing`): most of those are dropped, and their paths never looked up.
  const paths = new Map()
  let probing = 0
  const far = (s, j) => { let t = paths.get(s); t || (paths.size > 4095 && paths.clear(), paths.set(s, t = {})); return t[j] ??= s + '/' + j }
  const place = ({ schemaPath: path }) => {
    let r = places.get(path)
    if (r !== undefined) return r
    const segs = path.split('/')
    let s = root; let res = rootRes; let m = 0; let hops = 0
    r = ''
    for (let i = 1; i < segs.length;) {
      if (prim(s)) break
      const k = unesc(segs[i])
      let n = s
      if (!m && isObj(s)) { res = resOf.get(s) || res; n = views.get(s) || view(s, res) }
      const ks = keys(n)
      const j = isArr(n) ? (k == +k && k in n ? +k : -1) : ks.indexOf(k)
      if (j < 0) {
        const at = ks.indexOf('$ref'); const t = hops < 64 && isStr(n.$ref) && find(n.$ref, res)
        const follows = t && !prim(t.n) && t.n !== s && (t.f == '' || t.f[0] == '/') && (n.$ref[0] == '#' || registered.has(t.t))
        if (at >= 0 && (follows || !hops)) r += String.fromCharCode(at)
        if (!follows) break
        s = t.n; res = t.r; m = 0; hops++
        continue
      }
      r += String.fromCharCode(j); s = n[k]; i++
      m = m ? m - 1 : KIND[k] ? KIND[k] >> 1 : 99
    }
    places.size > 4095 || places.set(path, r)
    return r
  }
  // A list in order is returned as it is. Out of order, a short list is
  // sorted in place by insertion, and a long one with each error's place
  // looked up once. A list of one error is not handed here (validate below),
  // which keeps that path as short as it was.
  const sorted = (e) => {
    for (let i = 1, j, x; i < e.length; e[j] = x, i++) for (x = e[j = i]; j && place(e[j - 1]) > place(x);) { if (e[9]) return e.map((x) => [place(x), x]).sort((a, b) => (a[0] > b[0]) - (a[0] < b[0])).map((x) => x[1]); e[j] = e[--j] }
    return e
  }

  const node = (s, res) => {
    if (s === false) return F
    if (!isObj(s)) return T
    let f = built.get(s)
    if (!f) {
      let g
      built.set(s, (v, A, X) => g(v, A, X))
      built.set(s, f = g = build(s, resOf.get(s) || res))
    }
    return f
  }

  const build = (s, res) => {
    const n = views.get(s) || view(s, res)
    const c = []
    const sub = (x) => node(x, res)
    let m = 0
    // A schema path below this node, one string each time, so that its
    // place is looked up by a string already hashed: kept here for the first
    // path the node is reached by, and for any other in `far`.
    let at; let memo
    const path = (X, j, s = sp(X)) => (at ??= s) === s ? (memo ||= {})[j] ??= at + '/' + j : probing ? s + '/' + j : far(s, j)
    // An error is made only where errors are collected: every caller asks X first,
    // so a check that fails for a verdict alone builds no params and no message.
    const er = (X, keyword, params, message, j = keyword) => !X.e.push({ keyword, instancePath: ip(X), schemaPath: path(X, j), params, message })
    // A subschema at schema step j and instance step k.
    const kid = (f, v, A, X, j, r) => f(v, A, X && { e: X.e, u: X, r, j, g: path })

    for (const k of ['enum', 'required']) if (!isArr(n[k] ?? [])) throw new TypeError(`invalid schema: "${k}" must be an array`)

    if (isStr(n.$ref)) {
      const ref = n.$ref; let t; let f
      const go = () => { const x = find(ref, res); if (x.n !== undefined) f = node(x.n, x.r); t = x }
      later.push(go)
      c.push((v, A, X) => {
        t || go()
        return f ? f(v, A, X) : X && er(X, '$ref', { ref }, 'cannot resolve $ref ' + ref)
      })
    }
    if (isStr(n.$dynamicRef)) {
      // Under v1 a bare name is that anchor.
      const ref = n.$dynamicRef; const uri = v1 && ref && !ref.includes('#') ? '#' + ref : ref; let t
      later.push(() => { for (const m of dynamic.values()) for (const x of m.values()) node(x, resOf.get(x)) })
      c.push((v, A, X) => {
        t ||= find(uri, res)
        let x = t.n; let r = t.r
        // 2020-12 looks along the dynamic scope only when the first target
        // carries the anchor itself; v1 always does.
        if (t.f && t.f[0] != '/' && (v1 || (x !== undefined && dynamic.get(r.b)?.get(t.f) === x))) {
          for (const q of scope) { const y = dynamic.get(q.b)?.get(t.f); if (y) { x = y; r = q; break } }
        }
        return x === undefined ? X && er(X, '$dynamicRef', { ref }, 'cannot resolve $dynamicRef ' + ref) : node(x, r)(v, A, X)
      })
    }

    if (n.type !== undefined) {
      const raw = fresh(n.type); const ts = [].concat(raw); const msg = `must be ${ts.join(', ')}`
      for (const t of ts) m |= 1 << TYPES.indexOf(t) & 127 || 127
      c.push((v, A, X) => (bits(v) & m) != 0 || X && er(X, 'type', { type: raw }, msg))
    }
    // A long enum is looked up in a Set, a short one along the array, which is
    // faster there; a value that is an object is compared by its contents, with
    // the enum's objects only. NaN is not in an enum, as in the entry.
    if (n.enum) { const e = n.enum; let own; const S = e[8] && new Set(e); const o = e.filter((x) => typeof x == 'object').map(same); const any = (v) => { for (let i = 0; i < o.length;) if (o[i++](v)) return true }; c.push((v, A, X) => (typeof v == 'object' ? any(v) : v == v && (S ? S.has(v) : e.includes(v))) || X && er(X, 'enum', { allowedValues: own ??= fresh(e) }, 'must be equal to one of the allowed values')) }
    if (n.const !== undefined) { const k = n.const; let own; const q = same(k); c.push((v, A, X) => q(v) || X && er(X, 'const', { allowedValue: own ??= fresh(k) }, 'must be equal to constant')) }

    // Every number, finite or not: NaN
    // fails each test, and a value that is not finite is no multiple.
    const num = (k, test, op) => {
      const m = n[k]
      if (typeof m == 'number') c.push((v, A, X) => typeof v != 'number' || test(v, m) || X && er(X, k, op ? { comparison: op, limit: m } : { multipleOf: m }, 'must be ' + (op || 'multiple of') + ' ' + m))
    }
    num('minimum', (v, m) => v >= m, '>=')
    num('maximum', (v, m) => v <= m, '<=')
    num('exclusiveMinimum', (v, m) => v > m, '>')
    num('exclusiveMaximum', (v, m) => v < m, '<')
    num('multipleOf', typeof n.multipleOf == 'number' && multipleOfCheck(n.multipleOf))
    // A count against a bound: `min...` wants at least, `max...` at most.
    const lim = (k, is, size, what) => {
      const m = n[k]; const least = k[1] == 'i'; const msg = 'must NOT have ' + (least ? 'fewer' : 'more') + ' than ' + m + ' ' + what
      if (m !== undefined) c.push((v, A, X) => !is(v) || (least ? size(v, m, least) >= m : size(v, m) <= m) || X && er(X, k, { limit: m }, msg))
    }
    lim('minLength', isStr, points, 'characters')
    lim('maxLength', isStr, points, 'characters')
    if (n.pattern !== undefined) { const p = n.pattern; const re = regex(p); const msg = `must match pattern "${p}"`; c.push((v, A, X) => !isStr(v) || re.test(v) || X && er(X, 'pattern', { pattern: p }, msg)) }
    if (isStr(n.format)) {
      // The caller's own, else the built-in check; a built-in name whose
      // check was not handed over is refused. v1 `time` takes no leap second.
      const name = n.format
      let f = check(user, name)
      if (!f && (f = check(checks, name) || (NAMES.includes(name) && no('format ' + name))) && v1 && (name == 'time' || name == 'date-time')) { const t = f; f = (v) => t(v) && (name == 'time' ? v[6] != '6' : publishedLeap(v)) }
      const msg = `must match format "${name}"`
      if (f) c.push((v, A, X) => !isStr(v) || f(v) || X && er(X, 'format', { format: name }, msg))
    }
    lim('minItems', isArr, (v) => v.length, 'items')
    lim('maxItems', isArr, (v) => v.length, 'items')
    if (n.uniqueItems === true) {
      const dup = opt.dup || no('uniqueItems')
      c.push((v, A, X) => { const p = isArr(v) && dup(v); return !p || X && er(X, 'uniqueItems', { i: p[0], j: p[1] }, `must NOT have duplicate items (items ## ${p[1]} and ${p[0]} are identical)`) })
    }
    const pre = isArr(n.prefixItems) && n.prefixItems.map((x, i) => [sub(x), 'prefixItems/' + i]); const rest = n.items !== undefined && sub(n.items)
    if (pre || rest) {
      // Items that are only a type, where nothing is collected: one loop.
      const im = !pre && rest.t
      c.push((v, A, X) => {
        if (!isArr(v)) return true
        let ok = true
        if (im && !A && !X) { for (let i = 0; i < v.length; i++) if (!(bits(v[i]) & im)) return false; return ok }
        for (let i = 0; i < v.length; i++) {
          const p = pre && pre[i]; const f = p ? p[0] : rest
          if (f) {
            if ((!kid(f, v[i], undefined, X, p ? p[1] : 'items', i)) && (ok = false, !X)) return false
          }
        }
        if (A) { const m = rest ? v.length : Math.min(v.length, pre.length); if (m > A.n) A.n = m }
        return ok
      })
    }
    if (n.contains !== undefined) {
      const f = sub(n.contains); const { minContains: lo = 1, maxContains: hi } = n
      c.push((v, A, X) => {
        if (!isArr(v)) return true
        let m = 0; let ok = true
        for (let i = 0; i < v.length; i++) if (f(v[i])) { m++; A && note(A, i) }
        if (m < lo) ok = X && er(X, 'contains', { minContains: lo }, `must contain at least ${lo} valid item(s)`)
        return m > hi ? X && er(X, 'contains', { minContains: lo, maxContains: hi }, `must NOT contain more than ${hi} valid item(s)`) : ok
      })
    }

    const props = isObj(n.properties) && new Map(each(n.properties, (k, x, i) => [k, { f: sub(x), j: 'properties' + (i = esc(k)), i }]))
    const req = n.required
    // Present with the value undefined is missing. Every loop below that a
    // verdict can leave early goes by index, not for-of: a for-of left early
    // made V8 drop the optimized code on the first rejection after a run of
    // passes (the iterator's `return` had never been read).
    if (req) c.push((v, A, X) => { if (!isObj(v)) return true; let ok = true; for (let i = 0, k; i < req.length;) if (!held(v, k = req[i++])) { if (!X) return; ok = er(X, 'required', { missingProperty: k }, `must have required property '${k}'`) } return ok })
    lim('minProperties', isObj, (v) => keys(v).length, 'properties')
    lim('maxProperties', isObj, (v) => keys(v).length, 'properties')
    if (isObj(n.dependentRequired)) {
      const deps = Object.entries(n.dependentRequired)
      c.push((v, A, X) => {
        if (!isObj(v)) return true
        let ok = true
        for (let i = 0, d; i < deps.length;) if (held(v, (d = deps[i++])[0])) for (let j = 0, x; j < d[1].length;) if (!held(v, x = d[1][j++])) { if (!X) return; ok = er(X, 'required', { missingProperty: x }, `must have required property '${x}'`, 'dependentRequired') }
        return ok
      })
    }
    if (n.propertyNames !== undefined) {
      const f = sub(n.propertyNames)
      c.push((v, A, X) => { if (!isObj(v)) return true; let ok = true; for (let i = 0, ks = keys(v); i < ks.length;) if ((!kid(f, ks[i++], undefined, X, 'propertyNames')) && (ok = false, !X)) return false; return ok })
    }
    const pats = isObj(n.patternProperties) && each(n.patternProperties, (p, x) => [regex(p), sub(x), 'patternProperties' + esc(p)])
    const ap = n.additionalProperties; const more = ap !== false && sub(ap)
    // V8 inlines the check below into a node that has nothing else only while its bytecode is under 460 bytes.
    // It is 455 (node --print-bytecode, Node 25.2.1): measure after any edit to it. These two are kept out of it.
    const others = ap !== undefined; const asks = !!pats || others
    if (props || pats || ap !== undefined) {
      // A name the document has but does not enumerate is checked where
      // `properties` names it, and is not seen by the two that enumerate.
      c.push((v, A, X) => {
        if (!isObj(v)) return true
        // Whether a name is enumerable matters only to those two, and when the
        // counts agree every name is.
        let ok = true; const ks = Object.getOwnPropertyNames(v); const all = !asks || ks.length == keys(v).length
        for (let i = 0, k; i < ks.length;) {
          k = ks[i++]; let done = false
          const p = props && props.get(k); const x = v[k]
          const seen = all || enumerable(v, k)
          if (p) {
            done = true
            if ((x === undefined ? req && req.includes(k) : !kid(p.f, x, undefined, X, p.j, p)) && (ok = false, !X)) return false
          }
          if (pats && seen) for (let j = 0, q; j < pats.length;) if ((q = pats[j++])[0].test(k)) { done = true; if ((!kid(q[1], x, undefined, X, q[2], k)) && (ok = false, !X)) return false }
          if (!done && seen && others) {
            done = true
            if ((!(more ? kid(more, x, undefined, X, 'additionalProperties', k) : X && er(X, 'additionalProperties', { additionalProperty: k }, 'must NOT have additional properties'))) && (ok = false, !X)) return false
          }
          A && mark(A, done, ks, i)
        }
        return ok
      })
    }
    if (isObj(n.dependentSchemas)) {
      const deps = each(n.dependentSchemas, (k, x) => [k, sub(x), 'dependentSchemas' + esc(k)])
      c.push((v, A, X) => { if (!isObj(v)) return true; let ok = true; for (let i = 0, d; i < deps.length;) if ((held(v, (d = deps[i++])[0]) && !kid(d[1], v, A, X, d[2])) && (ok = false, !X)) return false; return ok })
    }
    if (isObj(n.propertyDependencies)) {
      const deps = each(n.propertyDependencies, (k, m) => [k, isObj(m) && new Map(each(m, (x, y) => [x, [sub(y), 'propertyDependencies' + esc(k) + esc(x)]]))])
      c.push((v, A, X) => {
        if (!isObj(v)) return true
        let ok = true
        for (let i = 0, k, m, q; i < deps.length;) { [k, m] = deps[i++]; q = m && has(v, k) && isStr(v[k]) && m.get(v[k]); if ((q && !kid(q[0], v, A, X, q[1])) && (ok = false, !X)) return false }
        return ok
      })
    }

    if (isArr(n.allOf)) n.allOf.forEach((x, i) => { const f = sub(x); const j = 'allOf/' + i; c.push((v, A, X) => kid(f, v, A, X, j)) })
    for (const kw of ['anyOf', 'oneOf']) {
      if (!isArr(n[kw])) continue
      // Each branch's schema step, made once: it is the key its path is kept under.
      const list = n[kw]; const fs = list.map(sub); const one = kw == 'oneOf'; const js = list.map((x, i) => kw + '/' + i)
      c.push((v, A, X) => {
        let m = 0; let won
        for (let i = 0, f; i < fs.length;) { f = fs[i++]; const a = A && one ? { n: 0, s: undefined, h: 0 } : A; if (f(v, a)) { m++; won = a; if (!one && !A) return true } }
        if (one ? m == 1 : m) { if (one && A) join(A, won); return true }
        if (!X) return false
        // The one error a failed anyOf or oneOf reports: the closest branch's
        // errors under it, or the branches that passed where one had to.
        const hit = []
        let br
        probing++
        try { br = fs.map((f, i) => { const x = { e: [], p: ip(X), s: path(X, js[i]) }; if (f(v, undefined, x)) hit.push(i); return x }) } finally { probing-- }
        const e = { code: 'ATA4002', keyword: kw, instancePath: ip(X), path: ip(X), schemaPath: path(X, kw), message: `value matched ${hit.length} of ${fs.length} ${kw} variants`, params: { passingSchemas: hit } }
        if (hit.length) e.message += ', expected exactly one'
        else {
          let at = 0; let low = 1 / 0
          br.forEach((x, i) => { let sc = x.e.length * 100; for (const y of x.e) sc += SEVERITY[y.keyword] || 4; if (sc < low) { low = sc; at = i } })
          e.code = one ? 'ATA4001' : 'ATA4003'
          e.params = { variants: fs.length, closest: at, closestName: isStr(list[at]?.title) && list[at].title || 'variant ' + (at + 1) }
          e.branchErrors = sorted(br[at].e)
        }
        X.e.push(e)
        return false
      })
    }
    if (n.not !== undefined) { const f = sub(n.not); c.push((v, A, X) => !f(v) || X && er(X, 'not', {}, 'must NOT be valid')) }
    if (n.if !== undefined) {
      const f = sub(n.if); const th = n.then !== undefined && sub(n.then); const el = n.else !== undefined && sub(n.else)
      c.push((v, A, X) => f(v, A) ? !th || kid(th, v, A, X, 'then') : !el || kid(el, v, A, X, 'else'))
    }

    // unevaluated*, last, against what everything above evaluated.
    const up = n.unevaluatedProperties; const ui = n.unevaluatedItems
    if (up !== undefined) {
      const f = up !== false && sub(up)
      c.push((v, A, X) => {
        if (!isObj(v) || A.n || A.h == 1) return true
        let ok = true
        for (let i = 0, ks = keys(v), k; i < ks.length;) {
          k = ks[i++]
          if (A.s?.has(k)) continue
          if ((!(f ? kid(f, v[k], undefined, X, 'unevaluatedProperties', k) : X && er(X, 'unevaluatedProperties', { unevaluatedProperty: k }, 'must NOT have unevaluated properties'))) && (ok = false, !X)) return false
        }
        A.n = 1
        return ok
      })
    }
    if (ui !== undefined) {
      const f = ui !== false && sub(ui)
      c.push((v, A, X) => {
        if (!isArr(v)) return true
        let ok = true
        for (let i = A.n; i < v.length; i++) {
          if (A.s?.has(i)) continue
          if (!f) return X && er(X, 'unevaluatedItems', { limit: i }, `must NOT have more than ${i} items`)
          if ((!kid(f, v[i], undefined, X, 'unevaluatedItems', i)) && (ok = false, !X)) return false
        }
        A.n = v.length
        return ok
      })
    }

    const len = c.length
    if (!len) return T
    const own = up !== undefined || ui !== undefined
    const tracked = isStr(n.$ref) || isStr(n.$dynamicRef)
    // A is what this node evaluated (see `note` above), kept only when it
    // or a node above reads it, and handed up only on success.
    const steps = (v, S, X) => {
      const A = S || own ? { n: 0, s: undefined, h: 0 } : undefined
      let ok = true
      for (let i = 0; i < len; i++) if ((!c[i](v, A, X)) && (ok = false, !X)) return false
      if (ok && S) join(S, A)
      return ok
    }
    // A node that is a type alone hands its type up, for the items loop above.
    steps.t = len < 2 && m
    if (!tracked && !dyn) return steps
    return (v, S, X) => {
      // A value already being checked against this node is satisfied: a
      // document that holds itself, a reference that names its own node.
      if (tracked) {
        for (let i = open.length; i; i -= 2) if (open[i - 2] === s && open[i - 1] === v) return true
        open.push(s, v)
      }
      const enter = dyn && scope[scope.length - 1] !== res
      if (enter) scope.push(res)
      const ok = steps(v, S, X)
      if (enter) scope.pop()
      if (tracked) open.pop(), open.pop()
      return ok
    }
  }

  // A reference that resolves to nothing fails in place, which can only
  // reject, unless it stands where a failure can turn into an acceptance:
  // under not, an if, a oneOf branch, contains with maxContains, a node with
  // unevaluated*, or anything beneath one, through references too. Such a
  // schema is refused. Every object under a node is taken for a subschema,
  // so it errs towards refusing. Below a map of subschemas (KIND 2 and 4)
  // the names are skipped, one level or two. A list (3) is walked as it
  // stands, so an object where a list belongs is taken for a subschema.
  const seen = [new Set(), new Set()]
  const inverted = (s, res, u, m) => {
    if (Object(s) !== s || seen[u].has(s)) return
    seen[u].add(s)
    if (!m) {
      res = resOf.get(s) || res
      if (isObj(s)) s = views.get(s) || view(s, res)
      if (s.unevaluatedProperties !== undefined || s.unevaluatedItems !== undefined) u = 1
      for (const k of ['$ref', '$dynamicRef']) {
        const x = s[k]
        if (!isStr(x)) continue
        const t = find(v1 && k != '$ref' && x && !x.includes('#') ? '#' + x : x, res)
        if (t.n !== undefined) inverted(t.n, t.r, u, 0)
        else if (u && (k == '$ref' || !v1 || ![...dynamic.values()].some((a) => a.has(x.slice(x.indexOf('#') + 1))))) no(`cannot resolve ${k} ${x}`)
      }
      if (s.$dynamicRef !== undefined) for (const a of dynamic.values()) for (const x of a.values()) inverted(x, res, u, 0)
    }
    for (const k in s) if (m || (k[0] != '$' && k != 'definitions')) inverted(s[k], res, !m && (k == 'not' || k == 'if' || k == 'oneOf' || (k == 'contains' && s.maxContains !== undefined)) ? 1 : u, m ? m - 1 : KIND[k] & 1 ? 0 : KIND[k] >> 1)
  }

  const f = node(root, rootRes)
  // What the references reach is built now, so that a piece the schema needs
  // and was not handed is refused here and not at the first document that
  // gets there. Any other throw is left to that document, as in the entry.
  for (const go of later) { try { go() } catch (e) { if (/^ata2:/.test(e.message)) throw e } }
  if (later[0]) inverted(root, rootRes, 0, 0)
  // The stacks are as a walk leaves them, unless it threw.
  const run = (v, X) => { if (scope.length > 1 || open.length) scope.length = 1, open.length = 0; return f(v, undefined, X) }
  return {
    isValid: (v) => run(v),
    // One walk, collecting as it goes: a rejection is not walked again.
    validate: (v) => {
      const X = { e: [], p: '', s: '#' }
      return run(v, X) ? { valid: true, data: v, errors: [] } : { valid: false, errors: X.e[1] ? sorted(X.e) : X.e }
    },
  }
}
