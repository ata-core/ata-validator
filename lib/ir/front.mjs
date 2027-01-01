// The IR. Statements: seq, if, let, bind (locals for the rest of a sequence),
// keys (each key: Object.keys, for-in with an own filter, or own __proto__
// last), range, count/incr, do (an expression for its effect), ret, require
// (an in-place call whose failure is this node's), fail (verdict: return
// false; errors: push), branches (anyOf/oneOf through the collapse),
// setDefault and fcall (the default fill). Expressions: var, lit, get,
// field, own, not, and, or, cmp, isObj, isObjAny, isArr, len, plainProto,
// type, guard, kernel, kfail, known, re, seg, cat, str, obj, pcall, and the
// annotation operations (annKey, annHasKey, annPrefix, annAll, annAllSet,
// annAt, annAtHas, annN, firstUneval). A procedure is a schema compiled once
// per mode (verdict, dual, ann, fill) with the parameters d, e, s, P, V, SP,
// A; both backends memoize procedures by schema object, which closes
// reference cycles.
//
// IR front end: the only place keyword semantics live. It turns a
// schema into procedures of IR (README.md) that the two backends read:
// emit.mjs writes JavaScript, run.mjs builds closures.
//
// Everything the schema fixes is decided here: messages, expected text,
// params, schema paths where they are static, which guards a known type makes
// redundant, whether a node collects annotations, which resources a
// $dynamicRef can land on.

import { LEAVES } from '../kernels/leaves.mjs'
import { type, required, additionalProperties, ANNOTATIONS, TYPES, falseSchema, contains, not as notK, branchRank, unevaluatedProperties as uPK, unevaluatedItems as uIK, collapse, makeHintSuggest, GUARD_NAME } from '../kernels/kernels.mjs'
import { isObj } from '../kernels/rt.mjs'
import { buildIndex } from './refs.mjs'
import draft7 from '../draft7.js'
import patternImplies from '../pattern-implies-format.js'

// Under ctx, where each keyword runs in the current engine's walk of one node
// (lib/interpreter-core.js eval): references, the value's own checks, the
// custom keywords, arrays, objects, the in-place applicators, then the
// unevaluated keywords and the custom keywords declared post.
const CTX_RANK = { $ref: 0, $dynamicRef: 1, type: 2, enum: 3, const: 4, multipleOf: 5, maximum: 5, exclusiveMaximum: 5, minimum: 5, exclusiveMinimum: 5, maxLength: 6, minLength: 6, pattern: 6, format: 6, minItems: 8, maxItems: 8.1, uniqueItems: 8.2, prefixItems: 8.3, items: 8.4, additionalItems: 8.45, contains: 8.5, required: 9, minProperties: 10, maxProperties: 10, dependentRequired: 11, propertyNames: 12, properties: 13, dependentSchemas: 14, allOf: 15, anyOf: 17, oneOf: 18, not: 19, if: 20, then: 20, else: 20 }
const CTX_CUSTOM = 7
const CTX_MACRO = 16
const CTX_LAST = 21

// Every keyword name some dialect or the current engine gives a meaning to.
// One of these the front end does not handle above is refused; a name
// outside the set is ignored, as the current engine ignores it.
// Whether a constant holds a number that is not finite; past 64 levels, as
// a cyclic one would, it counts as holding one.
const nonFinite = (v, depth) => {
  if (typeof v === 'number') return v - v !== 0
  if (v === null || typeof v !== 'object') return false
  if (depth > 64) return true
  for (const k in v) if (nonFinite(v[k], depth + 1)) return true
  return false
}
export const MEANINGFUL = new Set(['$schema', '$id', 'id', '$ref', '$defs', 'definitions', '$anchor', '$dynamicRef', '$dynamicAnchor', '$recursiveRef', '$recursiveAnchor', '$vocabulary', '$comment', 'type', 'enum', 'const', 'multipleOf', 'maximum', 'exclusiveMaximum', 'minimum', 'exclusiveMinimum', 'maxLength', 'minLength', 'pattern', 'maxItems', 'minItems', 'uniqueItems', 'maxContains', 'minContains', 'maxProperties', 'minProperties', 'required', 'dependentRequired', 'dependencies', 'items', 'prefixItems', 'additionalItems', 'contains', 'properties', 'patternProperties', 'additionalProperties', 'propertyNames', 'unevaluatedItems', 'unevaluatedProperties', 'allOf', 'anyOf', 'oneOf', 'not', 'if', 'then', 'else', 'dependentSchemas', 'format', 'contentEncoding', 'contentMediaType', 'contentSchema', 'title', 'description', 'default', 'deprecated', 'readOnly', 'writeOnly', 'examples',
  // The current engine's own: OpenAPI's nullable, custom error messages and
  // $data references. (The discriminator means something only to the compat
  // layer; the Validator ignores it, and so does the IR.)
  'nullable', 'errorMessage', '$data',
  // The engine honours it (lib/interpreter-core.js); no backend runs it yet,
  // so a schema with it is refused here rather than compiled without it.
  'propertyDependencies'])
import dialect from '../dialect.js'

// v1 writes `$dynamicRef` as the bare name of a `$dynamicAnchor` ("items"),
// 2020-12 as a URI reference with the name as its fragment ("#items"). The v1
// core specification requires the value to be a plain name, so under v1 a
// value without '#' is read as that fragment. The same rule as dynamicRefUri
// in lib/interpreter-core.js; tests/test_v1_dynamic_ref.js holds the two to
// the same answers.
export function dynamicRefUri (ref, v1) {
  return v1 && ref !== '' && ref.indexOf('#') === -1 ? '#' + ref : ref
}
import keywordsLib from '../keywords.js'
import vocabularies from '../vocabularies.js'
import { orderCustom } from '../kernels/custom.mjs'
import { resolveSchemaForPreprocess } from '../kernels/preprocess.mjs'
import { matcherFor, useSafeEngine } from './pattern-deps.mjs'
import makeInverted from '../inverted.js'
import defaults from '../defaults-core.js'
import negativeRefs from '../negative-refs.js'
import shared from '../engine-shared.js'
const checkInverted = makeInverted(shared.resolveRef)

// The pattern keyword's matcher. Unicode mode, as before: a pattern valid
// only without the u flag is refused here, and the caller falls back, except
// for the module writer (`units`), which writes it without the flag, as the
// Validator runs it, where the platform RegExp takes it. One
// matcher per pattern for each front() call (a node is read once per mode),
// so the choice is made once: a matcher has no state between calls.
const MATCHERS = new Map()
let UNITS = false
function patternOf (n) {
  if (typeof n !== 'string') throw new Error('ir: pattern is not a string')
  let m = MATCHERS.get(n)
  if (m === undefined) {
    try { new RegExp(n, 'u') } catch (e) { try { if (!UNITS || useSafeEngine(n)) throw e; new RegExp(n) } catch { throw new Error('ir: ' + e.message) } }
    MATCHERS.set(n, m = matcherFor(n))
  }
  return m
}

// A keyword that is not enumerable, or that a class or another prototype
// gives, is read by the Validator and left out of the copy below, so a module
// took every value the keyword refuses. The schema is refused.
// `maps`: how many levels of author's names stand before the next schema.
const VALUES = new Set(['enum', 'const', 'default', 'examples'])
function refuseHidden (s, seen, maps) {
  if (s === null || typeof s !== 'object') return
  if (maps > 0) { for (const k of Object.keys(s)) refuseHidden(s[k], seen, maps - 1); return }
  if (seen.has(s)) return
  seen.add(s)
  if (!Array.isArray(s)) {
    for (let p = s; p !== null && p !== Object.prototype; p = Object.getPrototypeOf(p)) {
      for (const k of Object.getOwnPropertyNames(p)) if (MEANINGFUL.has(k) && (p !== s || !Object.prototype.propertyIsEnumerable.call(s, k))) throw new Error(`ir: ${k} is not an enumerable property of the schema's own`)
    }
  }
  for (const k of Object.keys(s)) if (!VALUES.has(k)) refuseHidden(s[k], seen, MAPS.has(k) ? 1 : k === 'propertyDependencies' ? 2 : 0)
}
// Older dialects are read the way the current engine reads them: normalized
// into 2020-12 by its own lib/draft7.js (tuple items to prefixItems,
// dependencies split, definitions, exclusive bounds, nullable), so errors
// carry the same normalized schema paths. The decision is
// lib/validator-core.js _normalizeCallerSchemaUncached, without its
// nothing-to-do scan.
export function normalize (s, inherit = 0) {
  if (s === null || typeof s !== 'object') return s
  const code = s.$schema !== undefined ? dialect.draftCode(s.$schema) : inherit
  const needsDraft7 = code === 1 || code === 2 || code === 4
  refuseHidden(s, new Set(), 0)
  const copy = structuredClone(s)
  if (needsDraft7) draft7.normalizeDraft7(copy, true, code === 2 || code === 4, code === 4)
  if (code === 3) draft7.normalizeDraft2019(copy, true)
  draft7.normalizeNullable(copy)
  draft7.normalizeExclusiveBounds(copy)
  return copy
}

// ---- IR constructors -------------------------------------------------------
export const lit = (v) => ({ t: 'lit', v })
export const vr = (n) => ({ t: 'var', n })
const seq = (...body) => ({ t: 'seq', body: body.flat().filter(Boolean) })
const iff = (c, then, els = null) => ({ t: 'if', c, then, else: els })
const not = (e) => ({ t: 'not', e })
const and = (...a) => a.reduce((x, y) => ({ t: 'and', a: x, b: y }))
const or = (...a) => a.reduce((x, y) => ({ t: 'or', a: x, b: y }))
const get = (o, k) => ({ t: 'get', o, k })
const own = (o, k) => ({ t: 'own', o, k })
const cmp = (op, a, b) => ({ t: 'cmp', op, a, b })
const obj = (fields) => ({ t: 'obj', fields })
const isLit = (e) => e.t === 'lit'
// A statement that does nothing a caller can see: no failure, no return, no
// call, no write. Its expressions come from a list of reads without effects,
// so a loop or a read whose body is one can be left out.
const PURE = new Set(['and', 'or', 'not', 'cmp', 'get', 'own', 'lit', 'var', 'known', 're', 'isArr', 'isObj', 'isObjAny', 'len', 'type', 'plainProto', 'seg', 'cat', 'str'])
const pure = (e) => !e || e.t === 'lit' || (PURE.has(e.t) && Object.values(e).every((v) => v === null || typeof v !== 'object' || Array.isArray(v) || pure(v)))
const nop = (n) => !n || (n.t === 'seq' && n.body.every(nop)) || (n.t === 'let' && pure(n.value) && nop(n.body)) || (n.t === 'if' && pure(n.c) && nop(n.then) && nop(n.else))
// A path or schema path: literals fold now, the rest joins at run time.
export const cat = (a, suffix) => catE(a, lit(suffix))
const catE = (a, b) => {
  if (isLit(a) && isLit(b)) return lit(a.v + b.v)
  // x + "a" + "b" is x + "ab"
  if (a.t === 'cat' && isLit(a.b) && isLit(b)) return { t: 'cat', a: a.a, b: lit(a.b.v + b.v) }
  return { t: 'cat', a, b }
}

const seg = (k) => k.replace(/~/g, '~0').replace(/\//g, '~1')
const INHERITED = (k) => k in Object.prototype
const IMPLIED = { string: ['isStr'], integer: ['isNum'], number: ['isNum'], array: ['isArr'], object: ['isObjV'] }
// The guard that holds exactly when a single type holds: after that type's
// failure the keywords it guards cannot fail, so (lean) they go in its else.
const SAME_GUARD = { string: 'isStr', array: 'isArr', object: 'isObjV' }
// How many listed names an object needs before a module writer visits the
// object's own names instead of reading each (lib/ir/emit.mjs, where it is
// measured). Here it marks where a presence flag would not be set for every name.
export const WALK_MIN = 16

// `schemas`: the documents a reference may leave this one for, as the
// current engine's `schemas` option takes them (an object keyed by URI, or an
// array of schemas with $id); each is normalized in its own dialect, a
// document without $schema in the root's. `metaschemas`: a Map of the
// standard metaschemas, loaded when a reference names one.
export function front (schema, opts = {}) {
  MATCHERS.clear(); UNITS = opts.units === true
  // Whether the dynamic scope is needed is only known once every document a
  // reference reaches has been read: a $dynamicRef can sit in a registry
  // document or a metaschema. A build that met one without tracking the
  // scope is thrown away and done again with it (it never answers on its own).
  const first = build(schema, opts, false)
  return first.sawDynamic && !first.dynamic ? build(schema, opts, true) : first
}

function build (schema, { assertFormat = true, schemas = null, metaschemas = null, errorMessages = false, formats = null, keywords = null, baseURI = null, strictRefs = false, fast = false, lean = false } = {}, forceDynamic) {
  const rootCode = schema && typeof schema === 'object' && schema.$schema !== undefined ? dialect.draftCode(schema.$schema) : 0
  schema = normalize(schema)
  // The address the schema came from is its base when it declares no $id of
  // its own (lib/validator-core.js _materializeSchema).
  if (typeof baseURI === 'string' && baseURI !== '' && schema && typeof schema === 'object' && !Array.isArray(schema) && typeof schema.$id !== 'string') schema = { ...schema, $id: baseURI }
  // assertFormat: false skips every format where it is lowered (below), in
  // the root and in every registered document, which is what the Validator
  // answers: it removes them from each of those (lib/draft7.js
  // stripFormatAssertions, lib/format-off.js).
  let registry = null
  if (schemas) {
    registry = new Map()
    // The document is named by its $id as written: a draft-07 document whose
    // root is a $ref loses the $id beside it to normalization, and was then
    // registered under no name, so every reference to it failed.
    const add = (key, doc) => {
      const n = normalize(doc, rootCode)
      if (key) registry.set(key, n)
      const named = doc && typeof doc === 'object' && typeof doc.$id === 'string' ? doc.$id : null
      const id = named !== null ? named : n && typeof n === 'object' && typeof n.$id === 'string' ? n.$id : null
      if (id && id !== key) registry.set(id, n)
    }
    if (Array.isArray(schemas)) for (const d of schemas) add(null, d)
    else for (const [k, d] of Object.entries(schemas)) add(k, d)
  }
  // A root that names a registered meta-schema with a $vocabulary loses the
  // keywords of the vocabularies it leaves out, which then mean nothing, as
  // in the current engine (lib/validator-core.js _applyVocabularies).
  if (registry !== null && schema && typeof schema === 'object' && typeof schema.$schema === 'string') {
    const meta = registry.get(schema.$schema)
    if (meta && typeof meta === 'object' && meta.$vocabulary && typeof meta.$vocabulary === 'object') {
      const enabled = vocabularies.enabledKeywords(meta)
      if (enabled) schema = vocabularies.stripDisabledKeywords(schema, enabled)
    }
  }
  // A reference to a meta-schema resolves from the vendored copies when the
  // caller passes none, as the current engine resolves it; the reference was
  // left unresolved and every document was refused.
  if (metaschemas === null && /"\$(?:ref|dynamicRef|recursiveRef)":"[^"]*json-schema\.org\//.test(JSON.stringify(schema))) metaschemas = vocabularies.metaschemas()
  const external = metaschemas ? (uri) => { const d = metaschemas.get(uri) || metaschemas.get(uri + '#'); return d === undefined ? undefined : normalize(d) } : null
  const index = buildIndex(schema, registry, external)
  // A reference that names nothing where failing it could be inverted
  // (lib/negative-refs.js): the schema is refused, since a module cannot end
  // the validation there. Asked at the first such reference.
  let negative
  const refuseNegative = () => {
    if (negative === undefined) {
      const docs = new Map(registry || [])
      if (metaschemas) for (const [k, d] of metaschemas) docs.set(k, normalize(d))
      negative = negativeRefs.hasNegativeRef(schema, docs)
    }
    if (negative) throw new Error('ir: a $ref that resolves to nothing stands where failing it could accept')
  }
  // The documents a reference can leave this one for, as the error order
  // follows them (orderOf): the registered ones, and the meta-schemas under
  // the names the current engine gives them.
  const orderDocs = new Map()
  if (registry !== null) for (const [k, d] of registry) orderDocs.set(k, d)
  if (metaschemas) {
    for (const [id, d] of metaschemas) {
      const bare = id.replace(/#$/, ''); const n = normalize(d)
      for (const key of [id, bare, bare + '#', bare.replace(/^https:/, 'http:'), bare.replace(/^http:/, 'https:')]) if (!orderDocs.has(key)) orderDocs.set(key, n)
    }
  }
  // A reference that names nothing where failing it could accept (under not,
  // an if condition, a oneOf branch, contains with maxContains, a node with
  // unevaluated*, or beneath one): the 2.0 engines refuse such a schema
  // when they are built (lib/inverted.js, which throws the
  // refusal), and so does this, with the same reading and the runtime's
  // resolution. Asked at the first reference that names nothing.
  let inverted
  const refuseInverted = () => {
    if (inverted === undefined) {
      inverted = null
      try { checkInverted(schema, shared.indexSchemas(schema, orderDocs.size > 0 ? orderDocs : null, false), v1) } catch (e) { inverted = String(e.message).replace(/^ata2: /, 'ir: ') }
    }
    if (inverted !== null) throw new Error(inverted)
  }
  // The v1 dialect, declared at the root (lib/dialect.js isV1Dialect).
  const v1 = dialect.isV1Dialect(schema)
  // Custom keywords (the `keywords` option), normalized as the current engine
  // normalizes them, so a definition it refuses is refused here with the
  // same message. One that reads its data's context is not taken yet.
  const kw = keywords ? keywordsLib.normalizeKeywords(keywords) : null
  // A keyword that reads its data's context (dataContext) may change the
  // value where it sits. The current engine then answers from its collecting
  // walk alone, in its own order, every subschema walked with paths; the IR
  // follows that walk for such a schema (ctx).
  const contexts = kw === null ? [] : Object.entries(kw).filter(([, d]) => d.dataContext)
  const ctx = contexts.length > 0 && keywordsLib.schemaUsesKeywords(schema, Object.assign(Object.create(null), Object.fromEntries(contexts)))
  // What a node's custom keyword compiled to, or its macro expanded to: once
  // per node, as the interpreted engine builds them once per plan, though the
  // IR builds a node for each mode.
  const built = new WeakMap()
  const customOf = (s, k) => {
    let m = built.get(s); if (m === undefined) built.set(s, m = new Map())
    if (m.has(k)) return m.get(k)
    const def = kw[k]; const n = s[k]; let out
    if (def.macro !== null) out = { macro: def.macro(n, s) }
    else if (def.compile !== null) {
      const fn = def.compile(n, s)
      if (typeof fn !== 'function') throw new Error(`keyword "${k}": compile must return a function`)
      out = { keyword: k, fn, types: def.types, before: def.before || null, post: def.post === true, ctx: def.dataContext === true }
    } else {
      const validate = def.validate
      const fn = def.dataContext ? (data, c) => validate(n, data, s, c) : (data) => validate(n, data, s)
      // Errors the function writes land on itself, read from here.
      fn.source = validate
      out = { keyword: k, fn, types: def.types, before: def.before || null, post: def.post === true, ctx: def.dataContext === true }
    }
    m.set(k, out)
    return out
  }
  const usesDyn = (v) => v !== null && typeof v === 'object' && (Array.isArray(v) ? v.some(usesDyn) : ('$dynamicRef' in v || Object.values(v).some(usesDyn)))
  const dynamic = forceDynamic || usesDyn(schema)
  let sawDynamic = false
  const procs = new Map() // id -> { id, mode, base, body }
  const memo = new Map() // mode -> Map(schema -> id)
  let tmp = 0
  const fresh = (p) => p + (++tmp)
  let needsRelate = false

  // A procedure: one schema object compiled once per mode. `verdict` returns
  // at the first failure and builds no errors; `dual` takes the error list e
  // (null for a verdict); `ann` is dual plus the annotation collector A.
  // Named before its body so a reference cycle calls itself.
  // `entry`: the root as the entry point, whose path is "" and schema path
  // "#", so they fold into literals; a $ref back to the root uses the
  // general procedure.
  function proc (s, mode, entry = false) {
    const key = entry ? mode + ':entry' : mode
    let m = memo.get(key)
    if (!m) memo.set(key, m = new Map())
    if (m.has(s)) return m.get(s)
    const id = fresh(mode[0])
    m.set(s, id)
    const p = { id, mode, base: index.baseOf(s), body: null }
    procs.set(id, p)
    const saved = cur
    cur = { mode, lexBase: index.baseOf(s), ann: mode === 'ann' }
    p.body = entry ? node(s, vr('d'), lit(''), lit('#'), vr('d')) : node(s, vr('d'), vr('P'), vr('SP'), vr('V'))
    cur = saved
    return id
  }
  let cur = null

  // A failure: the backends turn it into `return false` in a verdict and a
  // pushed error otherwise.
  const fail = (err) => ({ t: 'fail', err })
  // detail and suggest are kernel functions; `src` is how generated code
  // names them (an import, or a construction such as a format's hint).
  const ref = (fn, src) => fn ? { fn, src: src || fn.name } : null
  const err = (code, kw, path, sp, params, msg, exp, rank, ev, detail, suggest) =>
    ({ code, kw, path, sp, params, msg, exp, rank, ev, detail: detail && detail.fn ? detail : ref(detail), suggest: suggest && suggest.fn ? suggest : ref(suggest) })
  const paramsOf = (o) => obj(Object.entries(o).map(([k, v]) => [k, lit(v)]))

  // Run a subschema in place (same value): call its procedure. Under
  // annotations the call gets a collector of its own, merged when valid.
  // `ann`: whether the calling node collects annotations (nodeBody's own
  // flag; cur.ann is already cleared for the node's children by then).
  const inPlace = (s, x, path, sp, ev, ann = cur.ann) => {
    if (cur.mode === 'verdict' && !ann) return { t: 'require', e: { t: 'pcall', proc: proc(s, 'verdict'), x, e: 'null' } }
    return { t: 'require', e: { t: 'pcall', proc: proc(s, ann ? 'ann' : 'dual'), x, path, sp, ev, e: 'inherit', ann: ann ? 'merge' : null } }
  }
  // A subschema's verdict. Under ctx the full walk with its paths, its errors
  // set aside, as the current engine walks it (every keyword runs).
  const verdictOf = (s, x, path, sp, ev) => ctx ? { t: 'pcall', proc: proc(s, 'dual'), x, path, sp, ev: ev || x, e: 'fresh' } : { t: 'pcall', proc: proc(s, 'verdict'), x, e: 'null' }

  function node (s, x, path, sp, ev) {
    if (s === true) return seq()
    if (s === false) return fail(err(falseSchema.code, falseSchema.keyword, path, sp, obj([]), lit(falseSchema.msg), undefined, falseSchema.rank, ev))
    if (!isObj(s)) throw new Error('ir: a schema must be an object or a boolean')
    // A subschema of another resource puts that resource on the dynamic
    // scope: it runs as a procedure, which does the push.
    if (dynamic && !cur.ann && index.baseOf(s) !== cur.lexBase) return inPlace(s, x, path, sp, ev)
    // A node that reads annotations runs as an `ann` procedure with a fresh
    // collector; inside one, the collector is A.
    if (!cur.ann && ('unevaluatedProperties' in s || 'unevaluatedItems' in s)) {
      // In a verdict the names a node evaluates can often be read off the
      // schema: properties and patternProperties here and behind $ref and
      // allOf, which must all pass anyway, so a failing subschema dropping
      // its annotations changes no verdict. Then unevaluatedProperties is a
      // check of names, with no collector (yamllint, 25 such nodes).
      if (cur.mode === 'verdict' && !dynamic && !('unevaluatedItems' in s)) {
        const st = staticNames(s, 0, true)
        if (st !== null) {
          const saved = cur.ann
          cur.ann = false
          try { return nodeBody(s, x, path, sp, ev, false, st) } finally { cur.ann = saved }
        }
      }
      if (cur.mode === 'verdict') return { t: 'require', e: { t: 'pcall', proc: proc(s, 'ann'), x, path, sp, ev, e: 'null', ann: 'none' } }
      return { t: 'require', e: { t: 'pcall', proc: proc(s, 'ann'), x, path, sp, ev, e: 'inherit', ann: 'none' } }
    }
    const ann = cur.ann
    // Children at other instance locations start without a collector.
    const saved = cur.ann
    cur.ann = false
    try { return nodeBody(s, x, path, sp, ev, ann) } finally { cur.ann = saved }
  }

  // Children at another instance location: no collector, same procedure mode.
  const child = (s, x, path, sp) => {
    const saved = cur.ann
    cur.ann = false
    try { return node(s, x, path, sp, x) } finally { cur.ann = saved }
  }

  // The property names and patterns a schema evaluates whenever it passes,
  // when the schema alone says so: null if a keyword makes them depend on the
  // value (anyOf, oneOf, if, dependentSchemas, a dynamic reference) or
  // evaluates every name (additionalProperties, unevaluatedProperties).
  const STATIC_STOP = new Set(['additionalProperties', 'unevaluatedProperties', 'unevaluatedItems', 'anyOf', 'oneOf', 'if', 'then', 'else', 'dependentSchemas', 'dependencies', 'propertyDependencies', '$dynamicRef', '$recursiveRef'])
  // A schema met again on the way down (a cycle through $ref) gives null;
  // answers are kept per schema, so shared subschemas are read once (a null
  // kept from a cycle only sends a node to the collector, which is exact).
  const staticActive = new Set()
  const staticMemo = new Map()
  function staticNames (s, depth, top = false) {
    if (s === true) return { names: [], pats: [] }
    if (!isObj(s) || depth > 100 || staticActive.has(s)) return null
    if (!top && staticMemo.has(s)) return staticMemo.get(s)
    staticActive.add(s)
    let r
    try { r = staticWalk(s, depth, top) } finally { staticActive.delete(s) }
    if (!top) staticMemo.set(s, r)
    return r
  }
  function staticWalk (s, depth, top) {
    const names = []; const pats = []
    const add = (r) => { if (r === null) return false; names.push(...r.names); pats.push(...r.pats); return true }
    for (const k in s) {
      if (top && k === 'unevaluatedProperties') continue
      if (STATIC_STOP.has(k)) return null
      if (k === 'properties' && isObj(s.properties)) names.push(...Object.keys(s.properties))
      else if (k === 'patternProperties' && isObj(s.patternProperties)) pats.push(...Object.keys(s.patternProperties))
      else if (k === '$ref') {
        let t; try { t = index.resolve(s.$ref, index.baseOf(s)) } catch { return null }
        if (!add(staticNames(t, depth + 1))) return null
      } else if (k === 'allOf') {
        if (!Array.isArray(s.allOf)) return null
        for (const b of s.allOf) if (!add(staticNames(b, depth + 1))) return null
      }
    }
    return { names: [...new Set(names)], pats: [...new Set(pats)] }
  }

  function nodeBody (s, x, path, sp, ev, ann, staticUP = null) {
    // `enum` and `required` must be arrays: the schema error the Validator's
    // engines give (lib/interpreter-core.js readKeywords). null reads as absent.
    for (const k of ['enum', 'required']) {
      if (s[k] != null && !Array.isArray(s[k])) throw new TypeError(`invalid schema: "${k}" must be an array`)
    }
    // A constant is written into the module as JSON, which has no spelling
    // for a number that is not finite: refused, as the code generator
    // declines it.
    if ((s.const !== undefined && nonFinite(s.const, 0)) || (Array.isArray(s.enum) && nonFinite(s.enum, 0))) throw new Error('ir: a constant holds a number that is not finite')
    const verdict = cur.mode === 'verdict'
    // lean (a module of one export, lib/ir/emit.mjs `only`): a smaller form of
    // the same statements in the errors procedure. Each keeps the errors and
    // their order: the type failure of an object reads the flag the node already
    // bound, the keywords a failed type guards go in its else, and a required
    // listed property reads the presence its property's block computed.
    const thin = lean && !verdict && !ann && !ctx && kw === null
    let typeAt = -1; let typeGuard = null
    const flags = []; const flagOf = new Map()
    // In a verdict the first failure returns, so a single type checked first
    // makes the type known to every later keyword: the guards it implies go.
    const known = verdict && typeof s.type === 'string' && TYPES[s.type] ? s.type : null
    const implied = (g) => known !== null && (IMPLIED[known] || []).includes(g)
    const objKw = ['properties', 'required', 'additionalProperties', 'patternProperties', 'propertyNames', 'dependentRequired', 'dependentSchemas', 'dependencies', 'propertyDependencies', 'unevaluatedProperties'].some((k) => k in s)
    const knownObj = known === 'object' && objKw
    const o = vr(fresh('o'))
    // Ownership is asked of the instance. With `fast` (a module written for
    // speed) the question carries `pl`, whether x is an ordinary object: a
    // defined value just read under a name Object.prototype does not hold is
    // then the object's own, and the writer asks Object.prototype for the name
    // in place of hasOwnProperty. It is asked after the read of that value and
    // for each name, as the modules of `ata build` ask it: code of the
    // caller's (a getter, a proxy's trap) can put a name there between any two
    // reads. A backend that does not know `pl` asks the instance.
    const plain = vr(fresh('p')); const pp = { t: 'plainProto', x }
    const has = (name, kExpr) => {
      if (!fast || ctx || name === null || INHERITED(name)) return own(x, kExpr)
      if (pp.first === undefined) pp.first = name
      return { ...own(x, kExpr), pl: plain }
    }
    const props = isObj(s.properties) ? s.properties : {}
    const req = knownObj && Array.isArray(s.required) ? s.required : []
    // A required property already proved own. A const or enum that
    // excludes undefined also rules out a missing value in the verdict.
    const typedReq = new Set(req.filter((r) => {
      const p = props[r]
      if (INHERITED(r) || !isObj(p)) return false
      if ('type' in p) return true
      if (!lean || kw !== null || formats !== null) return false
      const keys = Object.keys(p)
      return keys.length === 1 && ((keys[0] === 'const' && p.const !== undefined) ||
        (keys[0] === 'enum' && Array.isArray(p.enum) && !p.enum.includes(undefined)))
    }))
    let out = []
    const lets = []
    if (objKw && !knownObj) lets.push([o.n, { t: 'isObj', x }], [plain.n, and(o, pp)])
    const keys = known !== null ? ['type', ...Object.keys(s).filter((k) => k !== 'type')] : Object.keys(s)
    const customOps = []
    // A verdict with patternProperties beside additionalProperties: false
    // walks the object's names once: each pattern tested once per name, a
    // name no pattern matches and properties does not list fails. Two loops
    // tested every pattern twice per name (minecraft-custom-main-menu-mod,
    // 2.7x the compiled module). Errors keep the two loops: their order is
    // the current engine's.
    let patsFused = false
    const fusedPats = () => {
      const pats = s.patternProperties; const kv = vr(fresh('k')); const m = fresh('m')
      const inner = []
      for (const p in pats) {
        const y = vr(fresh('x'))
        const body = child(pats[p], y, catE(path, catE(lit('/'), { t: 'seg', k: kv })), cat(sp, '/patternProperties/' + seg(p)))
        inner.push(iff({ t: 're', src: p, k: kv }, seq({ t: 'incr', name: m }, nop(body) ? null : { t: 'let', name: y.n, value: get(x, kv), body })))
      }
      const names = Object.keys(props)
      inner.push(iff(and(cmp('===', vr(m), lit(0)), ...(names.length ? [not({ t: 'known', k: kv, names, pats: [] })] : []), has(null, kv)), { t: 'ret' }))
      patsFused = true
      return iff(o, { t: 'keys', obj: x, k: kv.n, order: 'keys', body: { t: 'count', name: m, body: seq(inner) } })
    }
    const canFuse = verdict && !ann && kw === null && s.additionalProperties === false && isObj(s.patternProperties)
    // Under ctx each keyword's statements go to its place in the current
    // engine's walk (lib/interpreter-core.js eval), not schema order.
    const buckets = ctx ? new Map() : null
    const bucket = (r) => { let b = buckets.get(r); if (b === undefined) buckets.set(r, b = []); return b }
    for (const k of keys) {
      const n = s[k]
      if (ctx) {
        out = bucket(kw[k] !== undefined && kw[k].macro !== null ? CTX_MACRO : CTX_RANK[k] !== undefined ? CTX_RANK[k] : CTX_LAST)
        // Folded into the one walk over the object's own keys, below.
        if (k === 'properties' || k === 'patternProperties' || k === 'additionalProperties') continue
        // Missing, read the current engine's way: an own key, and for a name
        // properties does not declare, a defined value.
        if (k === 'required' && Array.isArray(n)) {
          needsRelate = needsRelate || s.additionalProperties !== undefined
          out.push(iff(o, seq(n.map((r) => iff(r in props ? not(own(x, lit(r))) : or(not(own(x, lit(r))), cmp('===', get(x, lit(r)), lit(undefined))), fail(err(required.code, 'required', path, cat(sp, '/required'), paramsOf(required.params(r)), lit(required.msg(r)), required.exp(r), required.rank, ev, required.detail, required.suggest)))))))
          continue
        }
        if (k === 'dependentRequired' && isObj(n)) {
          const inner = []
          for (const a in n) inner.push(iff(and(own(x, lit(a)), cmp('!==', get(x, lit(a)), lit(undefined))), seq(n[a].map((r) => iff(or(not(own(x, lit(r))), cmp('===', get(x, lit(r)), lit(undefined))), fail(err('ATA7005', 'required', path, cat(sp, '/dependentRequired'), paramsOf(required.params(r)), lit(required.msg(r)), required.exp(r), required.rank, ev, required.detail, required.suggest)))))))
          out.push(iff(o, seq(inner)))
          continue
        }
      }
      if (kw !== null && kw[k] !== undefined) {
        const c = customOf(s, k)
        if (c.macro === undefined) { if (c.fn) customOps.push(c); continue }
        // A macro: the schema it returns runs in place, under the keyword's
        // path, and the keyword reports an error of its own when it fails.
        const m = c.macro
        if (m !== null && typeof m === 'object' && JSON.stringify(m).includes('"$ref"')) throw new Error(`ir: macro keyword "${k}" returns a $ref`)
        const msp = cat(sp, '/' + k)
        const own = fail(err('ATA9001', k, path, msp, paramsOf({ keyword: k }), lit(`must pass "${k}" keyword validation`), undefined, 2, ev))
        out.push(iff(not(verdict ? verdictOf(m, x, path, msp, ev) : { t: 'pcall', proc: proc(m, ann ? 'ann' : 'dual'), x, path, sp: msp, ev, e: 'inherit', ann: ann ? 'merge' : null }), own))
        continue
      }
      if (k === 'type') {
        const one = typeof n === 'string' ? n : Array.isArray(n) && n.length === 1 ? n[0] : null
        if (thin && one !== null && SAME_GUARD[one]) { typeAt = out.length; typeGuard = SAME_GUARD[one] }
        const tx = thin && one === 'object' && objKw && !knownObj ? o : { t: 'type', x, types: typeof n === 'string' ? [n] : n }
        out.push(iff(not(tx), fail(err(type.code, 'type', path, cat(sp, '/type'), obj([['type', lit(n)]]), lit(type.msg(n)), type.exp(n), type.rank, ev, type.detail, type.suggest))))
        if (knownObj) {
          out.push({ t: 'bind', names: [[o.n, lit(true)], [plain.n, pp]] })
          // fast: a listed name is asked about where its value is read
          // (`own` on the let below), any other one here, read and asked.
          if (fast) for (const r of req) { if (!typedReq.has(r)) out.push(iff(or(cmp('===', get(x, lit(r)), lit(undefined)), not(has(r, lit(r)))), { t: 'ret' })) }
          else if (req.length) {
            // lean: the names in one call over a list, which keeps a small
            // object's verdict inside what V8 inlines.
            out.push(iff(not(lean && req.length > 2 ? { t: 'ownAll', x, names: req } : and(...req.map((r) => own(x, lit(r))))), { t: 'ret' }))
            for (const r of req) if (!typedReq.has(r)) out.push(iff(INHERITED(r) ? or(cmp('===', get(x, lit(r)), lit(undefined)), not(own(x, lit(r)))) : cmp('===', get(x, lit(r)), lit(undefined)), { t: 'ret' }))
          }
        }
      } else if (k === 'properties') {
        const inner = []
        // The entries that check their own presence, by name, for a backend
        // that would rather visit the object's keys than look up every name
        // (a verdict on an object that names hundreds of properties). Not
        // with annotations or custom keywords, whose order is observable.
        const keyed = []
        for (const p in n) {
          const y = vr(fresh('x'))
          const body = child(n[p], y, isLit(path) && path.v === '' ? lit('/' + seg(p)) : cat(path, '/' + seg(p)), cat(sp, '/properties/' + seg(p)))
          // An own key is evaluated even when its value is undefined.
          if (ann) inner.push(iff(own(x, lit(p)), { t: 'do', e: { t: 'annKey', k: lit(p) } }))
          if (!ann && nop(body)) continue
          if (typedReq.has(p)) inner.push({ t: 'let', name: y.n, value: get(x, lit(p)), body, ...(fast && { own: has(p, lit(p)) }) })
          else { keyed.push([p, inner.length]); inner.push({ t: 'let', name: y.n, value: get(x, lit(p)), body: iff(and(cmp('!==', y, lit(undefined)), has(p, lit(p))), body) }) }
        }
        // closed: every name properties lists, where additionalProperties is
        // false with no patterns, for a verdict that tells the unknown names
        // apart in the same pass over the object's names (lib/ir/emit.mjs).
        const closed = s.additionalProperties === false && !isObj(s.patternProperties) && !ann && kw === null ? Object.keys(props) : null
        // thin: a name required below reads the presence this block tests, kept
        // in a flag. Not where a writer visits the object's names instead, which
        // does not reach a name the object lacks.
        if (thin && keyed.length < WALK_MIN && Array.isArray(s.required) && keys.indexOf('required') > keys.indexOf('properties')) {
          for (const [p, i] of keyed) {
            if (!s.required.includes(p) || flagOf.has(p)) continue
            const m = fresh('m'); flags.push(m); flagOf.set(p, m)
            const b = inner[i].body
            inner[i] = { ...inner[i], body: { ...b, c: { t: 'set', n: m, e: b.c } } }
          }
        }
        if (inner.length) out.push(iff(o, { t: 'props', x, body: inner, keyed: ann || kw !== null ? null : keyed, closed }))
      } else if (k === 'patternProperties') {
        if (patsFused) continue
        if (canFuse) { out.push(fusedPats()); continue }
        const kv = vr(fresh('k'))
        const inner = []
        for (const p in n) {
          const y = vr(fresh('x'))
          const body = child(n[p], y, catE(path, catE(lit('/'), { t: 'seg', k: kv })), cat(sp, '/patternProperties/' + seg(p)))
          if (!ann && nop(body)) continue
          inner.push(iff({ t: 're', src: p, k: kv }, seq(ann ? { t: 'do', e: { t: 'annKey', k: kv } } : null, { t: 'let', name: y.n, value: get(x, kv), body })))
        }
        if (inner.length) out.push(iff(o, { t: 'keys', obj: x, k: kv.n, order: 'keys', body: seq(inner) }))
      } else if (k === 'required') {
        needsRelate = needsRelate || s.additionalProperties !== undefined
        if (knownObj) continue
        out.push(iff(o, seq(n.map((r) => iff(flagOf.has(r) ? not(vr(flagOf.get(r))) : or(cmp('===', get(x, lit(r)), lit(undefined)), not(has(r, lit(r)))), fail(err(required.code, 'required', path, cat(sp, '/required'), paramsOf(required.params(r)), lit(required.msg(r)), required.exp(r), required.rank, ev, required.detail, required.suggest)))))))
      } else if (k === 'dependentRequired') {
        const inner = []
        for (const a in n) inner.push(iff(and(cmp('!==', get(x, lit(a)), lit(undefined)), has(a, lit(a))), seq(n[a].map((r) => iff(or(cmp('===', get(x, lit(r)), lit(undefined)), not(has(r, lit(r)))), fail(err('ATA7005', 'required', path, cat(sp, '/dependentRequired'), paramsOf(required.params(r)), lit(required.msg(r)), required.exp(r), required.rank, ev, required.detail, required.suggest)))))))
        out.push(iff(o, seq(inner)))
      } else if (k === 'additionalProperties') {
        if (patsFused) continue
        if (canFuse) { out.push(fusedPats()); continue }
        const known2 = Object.keys(s.properties || {})
        const pats = Object.keys(s.patternProperties || {})
        const kv = vr(fresh('k'))
        // Is the key named by properties or matched by patternProperties.
        const isKnown = { t: 'known', k: kv, names: known2, pats }
        if (n === false) {
          // for-in visits own enumerable keys in Object.keys order; the own
          // check drops inherited ones.
          out.push(iff(o, { t: 'keys', obj: x, k: kv.n, order: 'forin', apClosed: !pats.length && !ann && kw === null, body: iff(and(not(isKnown), has(null, kv)), seq(ann ? { t: 'do', e: { t: 'annKey', k: kv } } : null, fail(err(additionalProperties.code, 'additionalProperties', path, cat(sp, '/additionalProperties'), obj([['additionalProperty', kv]]), lit(additionalProperties.msg()), undefined, additionalProperties.rank, ev, additionalProperties.detail)))) }))
        } else {
          const y = vr(fresh('x'))
          const body = child(n, y, catE(path, catE(lit('/'), { t: 'seg', k: kv })), cat(sp, '/additionalProperties'))
          if (!ann && nop(body)) continue
          out.push(iff(o, { t: 'keys', obj: x, k: kv.n, order: 'protoLast', body: iff(not(isKnown), seq(ann ? { t: 'do', e: { t: 'annKey', k: kv } } : null, { t: 'let', name: y.n, value: get(x, kv), body })) }))
        }
      } else if (k === 'propertyNames') {
        // The name is checked; the errors report the object.
        const kv = vr(fresh('k'))
        const saved = cur.ann; cur.ann = false
        const body = node(n, kv, path, cat(sp, '/propertyNames'), x)
        cur.ann = saved
        out.push(iff(o, { t: 'keys', obj: x, k: kv.n, order: 'keys', body }))
      } else if (k === 'prefixItems') {
        const inner = []
        if (ann) inner.push({ t: 'do', e: { t: 'annPrefix', n: n.length, arr: x } })
        n.forEach((ps, i) => {
          const y = vr(fresh('x'))
          inner.push(iff(cmp('>', { t: 'len', x }, lit(i)), { t: 'let', name: y.n, value: get(x, lit(i)), body: child(ps, y, isLit(path) && path.v === '' ? lit('/' + i) : cat(path, '/' + i), cat(sp, '/prefixItems/' + i)) }))
        })
        out.push(iff({ t: 'isArr', x }, seq(inner)))
      } else if (k === 'items') {
        const start = Array.isArray(s.prefixItems) ? s.prefixItems.length : 0
        const j = vr(fresh('j')); const y = vr(fresh('x'))
        const body = child(n, y, catE(path, catE(lit('/'), j)), cat(sp, '/items'))
        out.push(iff(lean && known === 'array' ? lit(true) : { t: 'isArr', x }, seq(ann ? iff(cmp('>', { t: 'len', x }, lit(start)), { t: 'do', e: { t: 'annAll' } }) : null, { t: 'range', arr: x, from: start, i: j.n, body: { t: 'let', name: y.n, value: get(x, j), body } })))
      } else if (k === 'contains') {
        const min = s.minContains === undefined ? 1 : s.minContains
        const max = s.maxContains
        const c = vr(fresh('c')); const i = vr(fresh('i'))
        const checks = [iff(cmp('<', c, lit(min)), fail(err(contains.code, 'contains', path, cat(sp, '/contains'), obj([['minContains', lit(min)]]), lit(`must contain at least ${min} valid item(s)`), undefined, contains.rank, ev)))]
        if (max !== undefined) checks.push(iff(cmp('>', c, lit(max)), fail(err(contains.code, 'contains', path, cat(sp, '/contains'), obj([['minContains', lit(min)], ['maxContains', lit(max)]]), lit(`must NOT contain more than ${max} valid item(s)`), undefined, contains.rank, ev))))
        out.push(iff({ t: 'isArr', x }, { t: 'count', name: c.n, body: seq({ t: 'range', arr: x, from: 0, i: i.n, body: iff(ctx ? verdictOf(n, get(x, i), catE(path, catE(lit('/'), i)), cat(sp, '/contains')) : { t: 'pcall', proc: proc(n, 'verdict'), x: get(x, i), e: 'null' }, seq({ t: 'incr', name: c.n }, ann ? { t: 'do', e: { t: 'annAt', i } } : null)) }, checks) }))
      } else if (k === 'allOf') {
        n.forEach((sub, i) => { out.push(ann ? inPlace(sub, x, path, cat(sp, '/allOf/' + i), ev, true) : node(sub, x, path, cat(sp, '/allOf/' + i), ev)) })
      } else if (k === 'anyOf' || k === 'oneOf') {
        const mode = verdict ? 'verdict' : ann ? 'ann' : 'dual'
        out.push({ t: 'branches', kw: k, procs: n.map((sub) => proc(sub, mode)), sps: n.map((_, i) => cat(sp, '/' + k + '/' + i)), titles: n.map((sub) => isObj(sub) ? sub.title : undefined), x, path, sp: cat(sp, '/' + k), ev, ann: ann ? (k === 'oneOf' ? 'onlyIfOne' : 'each') : null, rank: branchRank, collapse })
      } else if (k === 'not') {
        out.push(iff(verdictOf(n, x, path, cat(sp, '/not'), ev), fail(err(notK.code, notK.keyword, path, cat(sp, '/not'), obj([]), lit(notK.msg), undefined, notK.rank, ev))))
      } else if (k === 'if') {
        const thenB = 'then' in s ? (ann ? inPlace(s.then, x, path, cat(sp, '/then'), ev, true) : node(s.then, x, path, cat(sp, '/then'), ev)) : seq()
        const elseB = 'else' in s ? (ann ? inPlace(s.else, x, path, cat(sp, '/else'), ev, true) : node(s.else, x, path, cat(sp, '/else'), ev)) : seq()
        const cond = ann ? { t: 'pcall', proc: proc(n, 'ann'), x, path, sp: cat(sp, '/if'), ev, e: ctx ? 'fresh' : 'null', ann: 'merge' } : verdictOf(n, x, path, cat(sp, '/if'), ev)
        out.push(iff(cond, thenB, elseB))
      } else if (k === 'then' || k === 'else') {
        // Read by if; without an if they do nothing.
      } else if (k === 'dependentSchemas') {
        for (const a in n) out.push(iff(and(o, own(x, lit(a)), cmp('!==', get(x, lit(a)), lit(undefined))), ann ? inPlace(n[a], x, path, cat(sp, '/dependentSchemas/' + seg(a)), ev, true) : node(n[a], x, path, cat(sp, '/dependentSchemas/' + seg(a)), ev)))
      } else if (k === 'propertyDependencies') {
        // Keyed on the property's value, which only a string can match (the
        // inner keys are object keys): the current engine's rule
        // (lib/interpreter-core.js), the branch in place at the object's path.
        // A value that is not an object of objects is ignored, as there.
        if (!isObj(n)) continue
        for (const key in n) {
          const choices = n[key]
          if (!isObj(choices)) continue
          for (const value in choices) {
            const bsp = cat(sp, '/propertyDependencies/' + seg(key) + '/' + seg(value))
            out.push(iff(and(o, and(own(x, lit(key)), cmp('===', get(x, lit(key)), lit(value)))), ann ? inPlace(choices[value], x, path, bsp, ev, true) : node(choices[value], x, path, bsp, ev)))
          }
        }
      } else if (k === '$ref') {
        // The target runs as if it stood here: same value, same paths. One
        // that names nothing fails every value that reaches it, with the
        // current engine's error, rather than refusing the schema.
        // `strictRefs`: refused instead, for a build that keeps the runtime
        // rather than write a reference it cannot follow.
        let target
        try { target = index.resolve(n, index.baseOf(s)) } catch (e) {
          if (e.unresolved !== true || strictRefs) throw e
          refuseInverted()
          refuseNegative()
          out.push(fail(err('ATA5001', '$ref', path, cat(sp, '/$ref'), paramsOf({ ref: n }), lit(`cannot resolve $ref ${n}`), undefined, 2, ev)))
          continue
        }
        out.push(inPlace(target, x, path, sp, ev, ann))
      } else if (k === '$dynamicRef') {
        sawDynamic = true
        const uri = dynamicRefUri(n, v1)
        // Resolved like $ref first; when that target declares the anchor the
        // fragment names, the outermost resource on the scope that declares
        // it wins. The candidates are known now, the choice at run time.
        const hash = uri.indexOf('#')
        const name = hash !== -1 && !uri.slice(hash + 1).startsWith('/') ? uri.slice(hash + 1) : null
        // Under v1 the scope is searched even when the reference resolves to
        // nothing on its own; with no anchor of that name on the scope it
        // fails where it runs (lib/interpreter-core.js).
        let target
        try { target = index.resolve(uri, index.baseOf(s)) } catch (e) { if (!(v1 && e.unresolved && name)) throw e }
        if (target === undefined) {
          refuseInverted()
          refuseNegative()
          const missing = err('ATA9001', '$dynamicRef', path, cat(sp, '/$dynamicRef'), paramsOf({ ref: n }), lit(`cannot resolve $dynamicRef ${n}`), undefined, 2, ev)
          const candidates = index.dynCandidates(name)
          if (candidates.length === 0) { if (strictRefs) throw new Error(`ir: $dynamicRef "${n}" does not resolve`); out.push(fail(missing)); continue }
          const mode = verdict && !ann ? 'verdict' : ann ? 'ann' : 'dual'
          const call = mode === 'verdict' ? { t: 'pcall', proc: null, x, e: 'null' } : { t: 'pcall', proc: null, x, path, sp, ev, e: 'inherit', ann: ann ? 'merge' : null }
          call.dynamic = candidates.map(([b, t]) => [b, proc(t, mode)])
          call.missing = missing
          out.push({ t: 'require', e: call })
          continue
        }
        // Under 2020-12 the target must carry the anchor itself (bookending)
        // before the scope is consulted; v1 drops that.
        const dyn = name !== null && name !== '' && (v1 || (isObj(target) && target.$dynamicAnchor === name))
        const r = inPlace(target, x, path, sp, ev, ann)
        if (dyn) {
          const mode = r.e.proc[0] === 'v' ? 'verdict' : r.e.proc[0] === 'a' ? 'ann' : 'dual'
          r.e.dynamic = index.dynCandidates(name).map(([b, t]) => [b, proc(t, mode)])
        }
        out.push(r)
      } else if (k === 'unevaluatedProperties' || k === 'unevaluatedItems') {
        // Run after every other keyword of the node, below.
      } else if (k === '$id' || k === '$anchor' || k === '$dynamicAnchor' || k === '$vocabulary' || k === '$defs' || k === 'definitions' || k === 'minContains' || k === 'maxContains' || k === 'additionalItems' || k === 'contentMediaType' || k === 'contentEncoding' || k === 'contentSchema') {
        // additionalItems that normalization left in place has no effect (items is not a tuple);
        // the content keywords are annotations, as in the current engine.
        // Read by the index or by another keyword.
      } else if (k === 'errorMessage' && errorMessages) {
        // Applied to the finished errors by the backend that asked for it
        // (lib/error-messages.js, as the current engine applies it).
      } else if (k === '$schema') {
        // Any other URI is read as the default dialect, as the current engine
        // reads it (lib/dialect.js); v1 is told apart at the root.
      } else if (k === 'format' && !assertFormat) {
        // An annotation unless format assertion is asked for.
      } else if (LEAVES[k]) {
        const K = LEAVES[k]
        // A format the caller registered as a function (the `formats` option)
        // replaces the built-in check of that name, keeps its error code and
        // loses its hint, as in the current engine; any other value there is
        // ignored.
        const user = k === 'format' && formats !== null && typeof n === 'string' && Object.prototype.hasOwnProperty.call(formats, n) && typeof formats[n] === 'function' ? formats[n] : null
        // v1 `time` takes no leap second (lib/formats.js formatFor): refused.
        if (k === 'format' && (n === 'time' || n === 'date-time') && v1 && user === null) throw new Error('ir: v1 ' + n + ' format')
        // A pattern gets the matcher the Validator gives it (matcherFor in
        // lib/pattern-choice.js): the linear engine unless the
        // platform RegExp is shown to run it in linear time. A pattern that
        // is not a string the Validator refuses too.
        const pv = user !== null ? user : k === 'pattern' ? patternOf(n) : K.prepare ? K.prepare(n) : n
        // A format the current engine does not know is not checked.
        if (k === 'format' && pv === null) continue
        const gname = GUARD_NAME.get(K.on)
        if (gname === undefined) throw new Error(`ir: keyword "${k}" has no guard`)
        const guard = implied(gname) ? null : { t: 'guard', g: gname, x }
        const code = typeof K.code === 'function' ? K.code(n) : K.code
        let suggest = K.suggest || null
        if (K.suggestFor) { const sf = user === null ? K.suggestFor(n) : null; suggest = sf ? ref(sf, `makeHintSuggest(${n}Hint)`) : null }
        if (K.fail) {
          const f = vr(fresh('f'))
          out.push(iff(guard || lit(true), { t: 'let', name: f.n, value: { t: 'kfail', K, x, n, pv }, body: iff(cmp('!==', f, lit(null)), fail(err(code, k, path, cat(sp, '/' + k), { t: 'field', o: f, k: 'params' }, { t: 'field', o: f, k: 'msg' }, K.exp(n), K.rank, ev, K.detail, suggest))) }))
          continue
        }
        // `user`: the caller's function, which a module writer calls as a
        // hole (lib/ir/emit.mjs) and never replaces with the built-in check.
        // `finite`: the type check has established a finite number here.
        // `implied`: a built-in format whose check the pattern beside it is
        // proved to make (lib/pattern-implies-format.js); a verdict leaves it
        // out, an errors procedure keeps it.
        const byPattern = k === 'format' && user === null && typeof s.pattern === 'string' && patternImplies.patternImpliesFormat(n, s.pattern)
        // An asserted built-in email cannot be empty. Keep the length
        // error in a collecting pass and when a caller supplies the check.
        const byEmail = k === 'minLength' && n === 1 && assertFormat && formats === null &&
          s.format === 'email' && keys.includes('format')
        const check = not({ t: 'kernel', K, kw: k, x, n, pv, user: user !== null, finite: guard === null && gname === 'isNum', implied: byPattern || byEmail })
        out.push(iff(guard ? and(guard, check) : check, fail(err(code, k, path, cat(sp, '/' + k), paramsOf(K.params(n)), lit(K.msg(n)), K.exp(n), K.rank, ev, K.detail, suggest))))
      } else if (MEANINGFUL.has(k) && !ANNOTATIONS.has(k)) {
        throw new Error(`ir: keyword "${k}" is not supported`)
      }
      // Any other name means nothing to the current engine, which ignores it
      // (tsType, markdownDescription, x-...), and so does the IR.
    }
    // thin: the statements right after the type failure that only its type's
    // guard (or the object flag) lets run, in its else without the guard.
    if (typeAt >= 0) {
      const moved = []
      let j = typeAt + 1
      for (; j < out.length; j++) {
        const c = out[j]
        if (c.t !== 'if' || c.else) break
        const g = c.c
        if (g.t === 'guard' && g.g === typeGuard && g.x === x) moved.push(c.then)
        else if (g.t === 'and' && g.a.t === 'guard' && g.a.g === typeGuard && g.a.x === x) moved.push(iff(g.b, c.then))
        else if (typeGuard === 'isObjV' && objKw && !knownObj && g.t === 'var' && g.n === o.n) moved.push(c.then)
        else break
      }
      if (moved.length) out.splice(typeAt, j - typeAt, { ...out[typeAt], else: seq(moved) })
    }
    // The node's custom keywords, in the order they declare (orderCustom):
    // each runs on the value when its `type` admits it.
    const ordered = customOps.length ? orderCustom(customOps) : []
    let post = null
    if (!ctx) { if (ordered.length) out.push({ t: 'custom', ops: ordered, x, path, sp, ev }) } else {
      const now = ordered.filter((op) => !op.post)
      if (now.length) bucket(CTX_CUSTOM).push({ t: 'custom', ops: now, x, path, sp, ev })
      const later = ordered.filter((op) => op.post)
      // Run after everything else at the node, on the value read again from
      // where it sits.
      if (later.length) post = { t: 'custom', ops: later, x, path, sp, ev, here: true }
      if ('properties' in s || 'patternProperties' in s || 'additionalProperties' in s) bucket(CTX_RANK.properties).push(ctxObjectWalk(s, x, path, sp, ev, ann, o, props))
      out = []
      for (const r of [...buckets.keys()].sort((a, b) => a - b)) out.push(...buckets.get(r))
    }
    if (staticUP !== null) {
      // A verdict whose evaluated names are known: the names outside them
      // meet unevaluatedProperties, as additionalProperties checks its own.
      const n = s.unevaluatedProperties
      const kv = vr(fresh('k'))
      const isKnown = { t: 'known', k: kv, names: staticUP.names, pats: staticUP.pats }
      if (n === false) out.push(iff(o, { t: 'keys', obj: x, k: kv.n, order: 'keys', body: iff(not(isKnown), { t: 'ret' }) }))
      else if (n !== true) {
        const y = vr(fresh('x'))
        const body = child(n, y, catE(path, catE(lit('/'), { t: 'seg', k: kv })), cat(sp, '/unevaluatedProperties'))
        out.push(iff(o, { t: 'keys', obj: x, k: kv.n, order: 'keys', body: iff(not(isKnown), { t: 'let', name: y.n, value: get(x, kv), body }) }))
      }
    } else if ('unevaluatedProperties' in s) {
      const n = s.unevaluatedProperties
      const kv = vr(fresh('k'))
      if (n === false) {
        out.push(iff(o, { t: 'keys', obj: x, k: kv.n, order: 'keys', body: iff(not({ t: 'annHasKey', k: kv }), fail(err(uPK.code, 'unevaluatedProperties', path, cat(sp, '/unevaluatedProperties'), obj([['unevaluatedProperty', kv]]), lit(uPK.msg), undefined, uPK.rank, ev, uPK.detail))) }))
      } else {
        const y = vr(fresh('x'))
        const body = child(n, y, catE(path, catE(lit('/'), { t: 'seg', k: kv })), cat(sp, '/unevaluatedProperties'))
        out.push(iff(o, { t: 'keys', obj: x, k: kv.n, order: 'protoLast', body: iff(not({ t: 'annHasKey', k: kv }), seq({ t: 'let', name: y.n, value: get(x, kv), body }, { t: 'do', e: { t: 'annKey', k: kv } })) }))
      }
    }
    if ('unevaluatedItems' in s) {
      const n = s.unevaluatedItems
      const j = vr(fresh('j'))
      if (n === false) {
        out.push(iff(and({ t: 'isArr', x }, not({ t: 'annAllSet' })), seq({ t: 'let', name: j.n, value: { t: 'firstUneval', x }, body: iff(cmp('<', j, { t: 'len', x }), fail(err(uIK.code, 'unevaluatedItems', path, cat(sp, '/unevaluatedItems'), obj([['limit', j]]), { t: 'str', parts: [lit('must NOT have more than '), j, lit(' items')] }, undefined, uIK.rank, ev))) }, { t: 'do', e: { t: 'annAll' } })))
      } else {
        const y = vr(fresh('x'))
        const body = child(n, y, catE(path, catE(lit('/'), j)), cat(sp, '/unevaluatedItems'))
        out.push(iff(and({ t: 'isArr', x }, not({ t: 'annAllSet' })), seq({ t: 'range', arr: x, from: { t: 'annN' }, i: j.n, body: iff(not({ t: 'annAtHas', i: j }), { t: 'let', name: y.n, value: get(x, j), body }) }, { t: 'do', e: { t: 'annAll' } })))
      }
    }
    if (post !== null) out.push(post)
    // A value nothing below reads is not computed: an item schema of a type
    // alone read each array element's prototype for a flag no check used
    // (bitrise-step, half its verdict).
    const text = JSON.stringify(out)
    for (const n of out) if (n.t === 'bind') n.names = n.names.filter(([name]) => text.includes('"n":' + JSON.stringify(name)))
    out = out.filter((n) => n.t !== 'bind' || n.names.length)
    let body = seq(out)
    if (flags.length) body = { t: 'decl', names: flags, body }
    for (let i = lets.length - 1; i >= 0; i--) if (text.includes('"n":' + JSON.stringify(lets[i][0]))) body = { t: 'let', name: lets[i][0], value: lets[i][1], body }
    return body
  }

  // The object's own keys, read once, each sent where the current engine
  // sends it, in the document's order: to its declared property (a value of
  // undefined is skipped, and is missing when required), to every pattern it
  // matches, and to additionalProperties when neither took it.
  function ctxObjectWalk (s, x, path, sp, ev, ann, o, props) {
    const kv = vr(fresh('k'))
    const reqIn = new Set(Array.isArray(s.required) ? s.required.filter((r) => r in props) : [])
    const body = []
    for (const p in props) {
      const y = vr(fresh('x'))
      const missing = reqIn.has(p) ? fail(err(required.code, 'required', path, cat(sp, '/required'), paramsOf(required.params(p)), lit(required.msg(p)), required.exp(p), required.rank, ev, required.detail, required.suggest)) : seq()
      body.push(iff(cmp('===', kv, lit(p)), seq(ann ? { t: 'do', e: { t: 'annKey', k: kv } } : null, { t: 'let', name: y.n, value: get(x, kv), body: iff(cmp('!==', y, lit(undefined)), child(props[p], y, isLit(path) && path.v === '' ? lit('/' + seg(p)) : cat(path, '/' + seg(p)), cat(sp, '/properties/' + seg(p))), missing) })))
    }
    const pats = isObj(s.patternProperties) ? s.patternProperties : {}
    for (const src in pats) {
      const y = vr(fresh('x'))
      body.push(iff({ t: 're', src, k: kv }, seq(ann ? { t: 'do', e: { t: 'annKey', k: kv } } : null, { t: 'let', name: y.n, value: get(x, kv), body: child(pats[src], y, catE(path, catE(lit('/'), { t: 'seg', k: kv })), cat(sp, '/patternProperties/' + seg(src))) })))
    }
    const ap = s.additionalProperties
    if (ap !== undefined) {
      const isKnown = { t: 'known', k: kv, names: Object.keys(props), pats: Object.keys(pats) }
      if (ap === false) body.push(iff(not(isKnown), seq(ann ? { t: 'do', e: { t: 'annKey', k: kv } } : null, fail(err(additionalProperties.code, 'additionalProperties', path, cat(sp, '/additionalProperties'), obj([['additionalProperty', kv]]), lit(additionalProperties.msg()), undefined, additionalProperties.rank, ev, additionalProperties.detail)))))
      else {
        const y = vr(fresh('x'))
        body.push(iff(not(isKnown), seq(ann ? { t: 'do', e: { t: 'annKey', k: kv } } : null, { t: 'let', name: y.n, value: get(x, kv), body: child(ap, y, catE(path, catE(lit('/'), { t: 'seg', k: kv })), cat(sp, '/additionalProperties')) })))
      }
    }
    return iff(o, { t: 'keys', obj: x, k: kv.n, order: 'keys', body: seq(body) })
  }

  // ---- Defaults ------------------------------------------------------------
  // A specialized fill, in the order and by the rules of lib/defaults.js:
  // a node's own property defaults (absent own keys get a fresh copy), then
  // the property schemas for own keys present, then array elements (prefixItems
  // by position, items for the rest), then dependentSchemas for keys present,
  // then $ref targets and allOf members on the same value. Declined (null)
  // when the fill graph has a cycle or patternProperties/additionalProperties
  // lead to a default: there lib/defaults.js, with its guards for values that
  // contain themselves, is used as it is.
  const fills = new Map()
  let fillDeclined = false
  const fillStack = new Set()
  // Whether a default is reached from a schema, and the schema a reference
  // names, are asked of lib/defaults.js and the shared resolver, so that this fill
  // and the shared pass go to the same places.
  const reach = new Map(), fillTarget = shared.targetsOf(schema)
  const reachesDefault = (n) => defaults.reachesDefault(n, schema, reach, fillTarget)
  // From this many properties with defaults inside, a fill walks the object's
  // own names (see fillWalk below).
  const FILL_WALK_MIN = 16
  const MASK_MIN = 24
  const fillProc = (n) => {
    if (!isObj(n) || !reachesDefault(n)) return null
    if (fills.has(n)) return fills.get(n)
    if (fillStack.has(n)) { fillDeclined = true; return null }
    if (isObj(n.patternProperties) && Object.values(n.patternProperties).some(reachesDefault)) fillDeclined = true
    if (reachesDefault(n.additionalProperties)) fillDeclined = true
    fillStack.add(n)
    const id = fresh('f')
    const d = vr('d')
    const out = []
    const props = isObj(n.properties) ? n.properties : {}
    const fast = (k) => !(k in Object.prototype) && k !== '__proto__'
    const inner = Object.keys(props).map((k) => [k, fillProc(props[k])]).filter(([, c]) => c)
    const walk = inner.length >= FILL_WALK_MIN && inner.every(([k]) => fast(k))
    const defaults = Object.keys(props).filter((k) => isObj(props[k]) && props[k].default !== undefined)
    // `properties` applies to objects, and so do the defaults under it: an
    // array is not given them as named properties (lib/defaults.js).
    const obj = []
    // Many defaults: one pass over the object's own names sets a bit for each
    // default name present, then each default reads its bit. A question per
    // name cost about 10 ns each, and an object carrying most of eighty
    // defaults paid it eighty times (jshintrc 934 to 543 ns, rustfmt 1371 to
    // 751). Below MASK_MIN the pass over every name an object has can cost
    // more than the questions (expo with 12 defaults, 6-9% slower at 8).
    const masked = defaults.filter(fast)
    if (masked.length >= MASK_MIN) {
      obj.push({ t: 'defaultsMask', o: d, entries: masked.map((k) => [k, props[k].default]) })
      for (const k of defaults) if (!fast(k)) obj.push({ t: 'setDefault', o: d, k, v: props[k].default })
    } else for (const k of defaults) obj.push({ t: 'setDefault', o: d, k, v: props[k].default })
    // The properties whose values have defaults inside: many of them (a
    // linter's rules, each a schema with its own defaults) are looked up in a
    // table from the object's own names, so the cost follows the names the
    // object has, not the names the schema lists (tslint: 150 listed, about
    // 20 present). A name Object.prototype has keeps the lookup per name.
    if (walk) obj.push({ t: 'fillWalk', o: d, entries: inner })
    else for (const [k, c] of inner) {
      obj.push(iff(own(d, lit(k)), { t: 'fcall', proc: c, x: get(d, lit(k)) }))
    }
    if (obj.length) out.push(iff(not({ t: 'isArr', x: d }), seq(obj)))
    const tuple = Array.isArray(n.prefixItems) ? n.prefixItems.map(fillProc) : []
    const each = fillProc(n.items)
    if (tuple.some(Boolean) || each) {
      const i = vr(fresh('i'))
      const per = tuple.map((t, ix) => t ? iff(cmp('===', i, lit(ix)), { t: 'fcall', proc: t, x: get(d, i) }) : null).filter(Boolean)
      out.push(iff({ t: 'isArr', x: d }, { t: 'range', arr: d, from: 0, i: i.n, body: seq(...per, each ? iff(not(cmp('<', i, lit(tuple.length))), { t: 'fcall', proc: each, x: get(d, i) }) : null) }))
    }
    if (isObj(n.dependentSchemas)) for (const k of Object.keys(n.dependentSchemas)) { const c = fillProc(n.dependentSchemas[k]); if (c) out.push(iff(and(not({ t: 'isArr', x: d }), own(d, lit(k)), cmp('!==', get(d, lit(k)), lit(undefined))), { t: 'fcall', proc: c, x: d })) }
    if (typeof n.$ref === 'string') { const c = fillProc(fillTarget(n)); if (c) out.push({ t: 'fcall', proc: c, x: d }) }
    if (Array.isArray(n.allOf)) for (const sub of n.allOf) { const c = fillProc(sub); if (c) out.push({ t: 'fcall', proc: c, x: d }) }
    fillStack.delete(n)
    // A value that is not an object has nothing to fill.
    procs.set(id, { id, mode: 'fill', base: index.baseOf(n), body: iff({ t: 'isObjAny', x: d }, seq(out)) })
    fills.set(n, id)
    return id
  }
  const fillRoot = fillProc(schema)

  // The root as dual and as verdict procedures.
  cur = { mode: 'dual', lexBase: index.baseOf(schema), ann: false }
  const dual = proc(schema, 'dual', true)
  const verdictRoot = proc(schema, 'verdict', true)
  // `schema`: the normalized schema, which the generic default pass must read
  // too (it fills what validation applies: a draft-07 $ref drops its siblings).
  // A call on the same value that lies on a cycle (a schema whose allOf or
  // anyOf refers back to it, as SchemaStore's cloudify does) would go round
  // without end. The current engine cuts a reference that it meets again with
  // the same value, the inner entry answering with no error; such calls are
  // marked `guard` for the backends to do the same, each with its own record
  // of the values it is on. A call is on the same value when its value is the
  // calling procedure's own `d`.
  const same = (x) => x && x.t === 'var' && x.n === 'd'
  const eachNode = (n, f) => {
    if (n === null || typeof n !== 'object') return
    if (Array.isArray(n)) { for (const x of n) eachNode(x, f); return }
    f(n)
    for (const k in n) if (k !== 'proc' && k !== 'procs' && k !== 'K' && k !== 'dynamic') eachNode(n[k], f)
  }
  const targets = (n) => n.t === 'pcall' && n.proc !== null ? [n.proc, ...(n.dynamic ? n.dynamic.map(([, t]) => t) : [])] : n.t === 'branches' ? n.procs : []
  const inPlaceCalls = new Map()
  for (const [id, pr] of procs) {
    if (pr.mode === 'fill') continue
    const out = new Set()
    eachNode(pr.body, (n) => { if ((n.t === 'pcall' || n.t === 'branches') && same(n.x)) for (const t of targets(n)) out.add(t) })
    inPlaceCalls.set(id, out)
  }
  const reachesInPlace = (from, to) => {
    const seen = new Set(); const stack = [from]
    while (stack.length) { const t = stack.pop(); if (t === to) return true; if (seen.has(t)) continue; seen.add(t); const next = inPlaceCalls.get(t); if (next) stack.push(...next) }
    return false
  }
  // With a keyword on the way round that can turn a failure into a pass (not,
  // oneOf, if, unevaluated*), the answer depends on which entry is cut, and
  // the current engine cuts at the node that holds the reference, not at the
  // procedure: {"allOf":[{"$ref":"#/$defs/b"}],"$defs":{"b":{"not":{"$ref":
  // "#"}}}} was accepted here and is refused there. Such a schema is refused.
  // A call that is a statement of its own fails its caller where it fails;
  // one read as a condition may not.
  let round = false
  for (const [id, pr] of procs) {
    if (pr.mode === 'fill' || !inPlaceCalls.get(id).size) continue
    const plain = new Set()
    eachNode(pr.body, (n) => {
      if (n.t === 'require') plain.add(n.e)
      if ((n.t !== 'pcall' || n.proc === null) && n.t !== 'branches') return
      if (!same(n.x) || !targets(n).some((t) => reachesInPlace(t, id))) return
      round = true
      if (pr.mode === 'ann' || (n.t === 'branches' ? n.kw === 'oneOf' : !plain.has(n))) throw new Error('ir: a schema that comes back to itself on the same value, under a keyword that can turn a failure into a pass')
      if (n.t === 'pcall') n.guard = true
    })
  }
  // Defaults behind a reference that leaves the document. The current engine
  // fills from the schema its preprocessing reads (lib/validator-core.js
  // resolveSchemaForPreprocess): the root's reference and its properties'
  // references replaced by their registered targets, and from there through
  // references into that document only. The fill written here followed
  // every reference instead, and was not written at all when the schema's
  // own text had no default, so it filled more than the current engine in
  // one place and nothing in another. Such a schema takes the shared pass
  // over that same schema.
  const leaves = orderDocs.size > 0 && /"\$ref":"[^#"]/.test(JSON.stringify(schema))
  const fillSchema = leaves ? resolveSchemaForPreprocess(schema, orderDocs) : schema
  return { procs, dual, verdict: verdictRoot, round, dynamic, sawDynamic, relate: needsRelate, fill: fillDeclined || leaves ? 'generic' : fillRoot, fillSchema, reachesDefault, fillTarget, schema, docs: orderDocs, custom: kw !== null && keywordsLib.schemaUsesKeywords(schema, kw), ctx }
}

// What the error order reads of a schema: every key in its place, every
// subschema, and the values that identify a resource or point at one; any
// other value (a description, an enum list) becomes 0. Ranks over it are the
// ranks over the schema.
const KEEP = new Set(['$ref', '$id', 'id', '$anchor', '$dynamicAnchor', '$dynamicRef', '$recursiveRef', '$recursiveAnchor', '$schema'])
const SUBS = new Set(['additionalProperties', 'additionalItems', 'items', 'contains', 'propertyNames', 'if', 'then', 'else', 'not', 'unevaluatedItems', 'unevaluatedProperties', 'allOf', 'anyOf', 'oneOf', 'prefixItems', 'properties', 'patternProperties', '$defs', 'definitions', 'dependentSchemas', 'dependencies', 'propertyDependencies'])
export function orderSkeleton (node, inMap = false) {
  if (node === null || typeof node !== 'object') return 0
  if (Array.isArray(node)) return node.map((x) => orderSkeleton(x))
  const out = {}
  for (const k of Object.keys(node)) {
    const v = node[k]
    // propertyDependencies holds maps of maps: both levels are keys, not keywords.
    const s = inMap ? orderSkeleton(v) : KEEP.has(k) && (typeof v === 'string' || typeof v === 'boolean') ? v : k === 'propertyDependencies' && isObj(v) ? Object.fromEntries(Object.keys(v).map((key) => [key, orderSkeleton(v[key], true)])) : SUBS.has(k) ? orderSkeleton(v, ['properties', 'patternProperties', '$defs', 'definitions', 'dependentSchemas', 'dependencies'].includes(k)) : 0
    Object.defineProperty(out, k, { value: s, enumerable: true, writable: true, configurable: true })
  }
  return out
}

// The order skeleton of a built schema, with the documents its references
// leave it for. The current engine ranks an error behind such a reference
// inside the registered document (lib/schema-order.js remoteTarget); the
// kernel's rank follows pointers into its own document only, so each
// document reached is kept under one key added after the root's own (no
// key's place moves), and the references to it, and its own pointers, are
// rewritten to point there. Without them every error behind a registered
// schema or a meta-schema had no rank, and came in the order the checks ran.
// A reference the current engine does not follow (an anchor, an unknown
// document) is left as written, and is not followed here either.
const HOLD = '$ata.docs'
const MAPS = new Set(['properties', 'patternProperties', '$defs', 'definitions', 'dependentSchemas', 'dependencies'])
const uriOf = (ref, base) => { try { return base ? new URL(ref, base).href : new URL(ref).href } catch { return null } }
export function orderOf (ir) {
  const root = ir.schema; const docs = ir.docs
  if (!docs || docs.size === 0 || !isObj(root)) return orderSkeleton(root)
  const slots = new Map(); const queue = []; const held = []
  const lookup = (uri) => {
    let t = docs.get(uri)
    if (t === undefined) t = docs.get(uri + '#')
    if (t === undefined) for (const [id, d] of docs) { const r = uriOf(id, null) || ''; if ((r.endsWith('#') ? r.slice(0, -1) : r) === uri) { t = d; break } }
    return t
  }
  const refOf = (ref, base, at) => {
    if (ref.charCodeAt(0) === 35) return at === null || (ref.length > 1 && ref.charCodeAt(1) !== 47) ? ref : at + ref.slice(1)
    const abs = uriOf(ref, base) || ref
    const hash = abs.indexOf('#'); const uri = hash < 0 ? abs : abs.slice(0, hash); const frag = hash < 0 ? '' : ref.slice(ref.indexOf('#') + 1)
    const target = lookup(uri)
    if (target === undefined || target === null || typeof target !== 'object' || (frag !== '' && frag.charCodeAt(0) !== 47)) return ref
    let byUri = slots.get(target)
    if (byUri === undefined) { byUri = new Map(); slots.set(target, byUri) }
    let n = byUri.get(uri)
    if (n === undefined) { n = held.length; held.push(0); byUri.set(uri, n); queue.push([target, uri, n]) }
    return `#/${HOLD}/${n}${frag}`
  }
  // `at`: where this document is held (null for the root); `top`: the node is the document itself.
  const sk = (node, base, at, inMap, top) => {
    if (node === null || typeof node !== 'object') return 0
    if (Array.isArray(node)) return node.map((x) => sk(x, base, at, false, false))
    if (!inMap && !top && typeof node.$id === 'string' && node.$id[0] !== '#') base = uriOf(node.$id, base)
    const out = {}
    for (const k of Object.keys(node)) {
      const v = node[k]
      const s = inMap ? sk(v, base, at, false, false) : k === '$ref' && typeof v === 'string' ? refOf(v, base, at) : KEEP.has(k) && (typeof v === 'string' || typeof v === 'boolean') ? v : k === 'propertyDependencies' && isObj(v) ? Object.fromEntries(Object.keys(v).map((key) => [key, sk(v[key], base, at, true, false)])) : SUBS.has(k) ? sk(v, base, at, MAPS.has(k), false) : 0
      Object.defineProperty(out, k, { value: s, enumerable: true, writable: true, configurable: true })
    }
    return out
  }
  const out = sk(root, typeof root.$id === 'string' ? uriOf(root.$id, null) : null, null, false, true)
  if (queue.length === 0) return out
  for (let i = 0; i < queue.length; i++) { const [doc, uri, n] = queue[i]; held[n] = sk(doc, uri, `#/${HOLD}/${n}`, false, true) }
  Object.defineProperty(out, HOLD, { value: held, enumerable: true, writable: true, configurable: true })
  return out
}

// Whether the errors of a schema can come out of the IR in an order other
// than schema declaration order, so that the module must sort them. The IR
// writes each node's keywords in the order they are declared, and a
// reference's target where the reference stands, so they can not only where
// a loop over the instance repeats a body that fails in more than one place
// (every item's type before any item's pattern, in schema order; a body
// behind a reference counts as such), and wherever this check does not look
// further: dynamic references, conditionals, annotations collected across
// keywords. An anyOf or a oneOf fails in one place, where it stands: one
// error, with the closest branch's own errors under it, so it needs the
// sort only where one of its branches does (the loop below reads them).
// Erring towards true costs size, never order.
const ALWAYS = new Set(['$dynamicRef', '$recursiveRef', 'if', 'unevaluatedProperties', 'unevaluatedItems', 'dependentSchemas', 'dependencies', 'propertyDependencies', 'contains', 'propertyNames', 'patternProperties'])
const LOOPS = new Set(['items', 'prefixItems', 'additionalItems', 'additionalProperties'])
function failPlaces (s) {
  if (s === false) return 1
  if (s === null || typeof s !== 'object') return 0
  if (Array.isArray(s)) { let n = 0; for (const x of s) n += failPlaces(x); return n }
  let n = 0
  for (const k of Object.keys(s)) {
    if (ANNOTATIONS.has(k) || k === '$defs' || k === 'definitions' || k === '$id' || k === '$anchor' || k === '$dynamicAnchor' || k === '$comment' || k === '$schema') continue
    // A reference can fail anywhere its target can: counted as several.
    if (k === '$ref' || k === '$dynamicRef' || k === '$recursiveRef') { n += 2; continue }
    if (k === 'properties' || k === 'patternProperties' || k === 'dependentSchemas') { for (const x of Object.values(s[k] || {})) n += failPlaces(x); continue }
    if (k === 'propertyDependencies') { for (const m of Object.values(s[k] || {})) for (const x of Object.values(m || {})) n += failPlaces(x); continue }
    if (k === 'allOf' || k === 'anyOf' || k === 'oneOf' || k === 'prefixItems' || k === 'items' || k === 'additionalItems' || k === 'additionalProperties' || k === 'not' || k === 'contains' || k === 'propertyNames' || k === 'if' || k === 'then' || k === 'else') { n += k === 'not' ? 1 : Math.max(1, failPlaces(s[k])); continue }
    n++
  }
  return n
}
const INERT = new Set(['$defs', 'definitions', '$id', 'id', '$anchor', '$dynamicAnchor', '$comment', '$schema', '$vocabulary'])
export function needsOrder (s) {
  if (s === null || typeof s !== 'object') return false
  if (Array.isArray(s)) return s.some(needsOrder)
  // A reference beside keywords of its own: an error behind it is named
  // from its target (`#/properties/a/type`), and where the node has that
  // keyword too the current engine ranks the error there, ahead of or after
  // the target's others (`#/required` before `#/properties/a/type`), which
  // is not the order the checks run in.
  if (typeof s.$ref === 'string') for (const k of Object.keys(s)) if (k !== '$ref' && !ANNOTATIONS.has(k) && !INERT.has(k)) return true
  for (const k of Object.keys(s)) {
    if (ALWAYS.has(k)) return true
    if (LOOPS.has(k) && failPlaces(s[k]) > 1) return true
  }
  for (const k of Object.keys(s)) {
    if (ANNOTATIONS.has(k) && k !== 'default') continue
    if (k === 'enum' || k === 'const' || k === 'default' || k === 'required' || k === 'examples') continue
    if (needsOrder(s[k])) return true
  }
  return false
}
