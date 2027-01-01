// `$id` below the root, `$anchor`, references by address, and the caller's
// documents (the schemas and baseURI options, addSchema): the index of every document, with its resources by base, its
// anchors and each node's resource.
import { isArr, isObj, isRef, isStr, miss, no, pointer, dialect, D7 } from '../engine.mjs'
import { KIND } from '../helpers/kind.mjs'
const FALLBACK = 'ata://root'
const abs = (ref, base) => { try { return new URL(ref, base).href } catch { return ref } }
// The fragment decoded whole, and as written where it does not decode (splitFragment in lib/interpreter-core.js).
const split = (u) => { const i = u.indexOf('#'); let f = i < 0 ? '' : u.slice(i + 1); try { f = decodeURIComponent(f) } catch {} return i < 0 ? [u, ''] : [u.slice(0, i), f] }
const res = (C) => {
  const { root, rootRes, view, views, old } = C; const d0 = rootRes.d
  const resources = new Map() // base -> the resource's root node
  const anchors = C.anchors = new Map() // base#name -> node
  const resOf = C.resOf = new Map() // node -> its resource
  const look = view || ((s) => s)
  const of = (s) => isObj(s) && s.$schema !== undefined ? dialect(s) : d0
  const walk = (s, res, top) => {
    if (!isRef(s) || resOf.has(s)) return
    let n = look(s, res)
    if (isStr(n.$id)) {
      // A name as an `$id` is an anchor, and in draft-07 an `$id` beside a `$ref` is not read: the rewrite's.
      if (!view && (/^#[^/]/.test(n.$id) || res.d > 3 && isStr(n.$ref))) miss('$id ' + n.$id, D7)
      if (!top) {
        const b = split(abs(n.$id, res.b))[0]
        if (!resources.has(b)) resources.set(b, s)
        n = look(s, res = { b, d: res.d, n: s })
      }
    }
    resOf.set(s, res); views.set(s, n)
    if (isStr(n.$anchor)) anchors.set(res.b + '#' + n.$anchor, s)
    // A dynamic anchor is a name references find: without the dynamic piece it is not read as one.
    C.walk ? C.walk(C, s, n, res) : isStr(n.$dynamicAnchor) && miss('$dynamicAnchor', 'dynamic')
    for (const k in n) {
      const c = KIND[k]; const x = n[k]
      if (c == 1) walk(x, res)
      else if (c == 3 ? isArr(x) : c && isObj(x)) for (const y of Object.values(x)) c < 4 ? walk(y, res) : isObj(y) && Object.values(y).forEach((z) => walk(z, res))
    }
  }
  const index = (s, b, d) => {
    if (!isRef(s)) return
    old(d)
    if (!resources.has(b)) resources.set(b, s)
    walk(s, { b, d, n: s }, 1)
  }
  const idOf = (s, d) => { const x = isObj(s) && (look(s, { d, n: s }).$id || s.$id); return isStr(x) && x[0] != '#' ? x : '' }
  const rootId = idOf(root, d0)
  const rootBase = rootRes.b = rootId ? abs(split(rootId)[0], FALLBACK) : FALLBACK
  index(root, rootBase, d0)
  // The caller's documents, under each name once.
  const docs = new Map()
  const given = C.schemas || []
  for (const [k, s] of isArr(given) ? given.map((s) => [0, s]) : Object.entries(given)) {
    const id = idOf(s, of(s))
    if (k === 0 && !id) throw new Error('Schema in schemas option must have $id')
    if (k !== 0) docs.set(k, s)
    if (id) docs.set(id, s)
  }
  const meta = isObj(root) && docs.get(root.$schema)
  if (meta && isObj(meta.$vocabulary)) no('vocabularies')
  C.registered = new Set(docs.values())
  const doc = C.doc = (s, id) => {
    const b = abs(split(id)[0], FALLBACK)
    if (!resources.has(b)) index(s, b, of(s))
    if (!resources.has(id)) resources.set(id, s)
  }
  docs.forEach(doc)
  C.find = (ref, res) => {
    const [raw, f] = split(ref)
    let b = split(abs(ref, res.b))[0]
    let t = resources.get(b)
    if (t === undefined && b == FALLBACK) t = resources.get(b = rootBase)
    if (t === undefined) t = resources.get(b = raw)
    if (t === undefined) return { f }
    const n = f == '' ? t : f[0] == '/' ? pointer(t, f) : anchors.get(b + '#' + f)
    return { n, r: resOf.get(n) || resOf.get(t) || res, f, t }
  }
}
// What addSchema was given, kept with the validator, and put among the
// caller's documents when the engine is built.
const PLAIN_NAME = /^#[A-Za-z][\w.:-]*$/
const OLD = /^http:\/\/json-schema\.org\/draft-04\/schema#?$/
const add = (v, schema) => {
  if (v._engine !== null) throw new Error('Cannot add schema after compilation')
  const id = schema && typeof schema == 'object' && schema.$id
  if (!isStr(id) || !id || PLAIN_NAME.test(id)) throw new Error('Schema must have $id')
  ;(v._added ||= []).push(schema)
}
const merge = (v, b) => {
  const s = b.schema; const o = v._options
  if (v._added !== null) {
    // By name, so that a document added under an id the engine reads no
    // name from (a pointer fragment) is registered under it all the same.
    const all = Object.create(null)
    if (isArr(b.schemas)) for (const d of b.schemas) { const id = d && (isStr(d.$id) ? d.$id : d.id); if (!isStr(id) || !id) throw new Error('Schema in schemas option must have $id'); all[id] = d } else Object.assign(all, b.schemas)
    for (const a of v._added) all[a.$id] = a
    b.schemas = all
  }
  // A schema that declares no id of its own takes the caller's.
  if (o.baseURI && isStr(o.baseURI) && isObj(s)) {
    const id = OLD.test(s.$schema) && s.$id === undefined && !isStr(s.$ref) ? s.id : s.$id
    if (!isStr(id)) b.schema = { ...s, $id: o.baseURI }
    else if (PLAIN_NAME.test(id)) b.schema = { ...s, $anchor: s.$anchor === undefined ? id.slice(1) : s.$anchor, $id: o.baseURI }
  }
}
export const resources = { name: 'resources', e: { K: { $id: () => {} }, res, add, merge } }
