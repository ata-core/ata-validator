'use strict'

// The small engine: a schema as a tree of closures, built in one pass. It is
// what a page's first load carries (lib/interpreter.browser.js), a third of
// the interpreter's size, and it answers as the interpreter's walk does: the
// same verdicts and the same error list, in the same order
// (tests/test_engine_small.js holds it to that on the official suite). It
// resolves references and compiles patterns with the interpreter's own code
// (lib/engine-shared-core.js), a pattern the platform RegExp does not take
// on the linear engine the Validator registered (the patterns feature), and
// shares its equality, duplicate search and branch collapse. It is about as fast as the walk; the closure tree of
// lib/plan-compiler.js and generated code are faster, and take over a schema
// that is used often, as they do from the walk.
//
// Not here: custom keywords, coercion where each type is checked, the
// discriminator and number formats. createSmall returns null for those and
// the caller uses the interpreter.

const { indexSchemas, resolveRef, splitFragment, compilePattern, walkPointer } = require('./engine-shared-core')
// The groups a schema decides (lib/groups.js): the format checks, the
// duplicate search and the branch collapse are those registered, taken where
// a node is built, and a node that needs one that is not is refused.
const { G, refuse, builtinFormat } = require('./groups')

const isObj = (v) => typeof v === 'object' && v !== null && !Array.isArray(v)
const has = Object.hasOwn
const propEnum = Object.prototype.propertyIsEnumerable
const esc = (s) => /[~/]/.test(s) ? s.replace(/~/g, '~0').replace(/\//g, '~1') : s
const err = (keyword, instancePath, schemaPath, params, message) => ({ keyword, instancePath, schemaPath, params, message })

// Type bits as the interpreter has them: an integer also carries `number`,
// a non-finite number carries nothing, an unknown type name matches all.
const S_ = 1, N_ = 2, I_ = 4, B_ = 8, Z_ = 16, O_ = 32, A_ = 64
// No prototype: a type named like an Object member (`toString`, `__proto__`)
// is an unknown type, as the interpreter reads it, not an inherited function.
const BIT = { __proto__: null, string: S_, number: N_, integer: I_, boolean: B_, null: Z_, object: O_, array: A_ }
const bits = (d) => {
  switch (typeof d) {
    case 'string': return S_
    case 'number': return !isFinite(d) ? 0 : Number.isInteger(d) ? N_ | I_ : N_
    case 'boolean': return B_
    case 'object': return d === null ? Z_ : Array.isArray(d) ? A_ : O_
    default: return 0
  }
}
const hasPairs = (s, k) => { if (k < 1) return true; for (let i = 0, e = s.length - 2 * k + 1; i < e; i++) if (((s.charCodeAt(i) - 0xd800) >>> 0) < 0x400) { if (s.isWellFormed && s.isWellFormed()) { for (; i < e; i++) if (((s.charCodeAt(i) - 0xd800) >>> 0) < 0x400) { if (--k === 0) return true; i++; e += 2 } } else for (; i < e; i++) if (((s.charCodeAt(i) - 0xd800) >>> 0) < 0x400 && ((s.charCodeAt(i + 1) - 0xdc00) >>> 0) < 0x400) { if (--k === 0) return true; i++; e += 2 } return false; } return false; }
const cpAtLeast = (s, m) => (s.length + 1) >> 1 >= m || (s.length >= m && !hasPairs(s, Math.floor(s.length - m) + 1))
const cpAtMost = (s, m) => s.length <= m || ((s.length + 1) >> 1 <= m && hasPairs(s, Math.ceil(s.length - m)))
const PASS = () => true
// The nodes being built, innermost last. Builds are synchronous, so one
// stack serves every validator.
const OPEN = []
// Keyword -> bit. build() reads a keyword only when its node has it as an
// own property, enumerable or not, which saves a by-name probe per absent
// keyword. That holds only where no keyword can be inherited: a node with a
// prototype other than Object.prototype or null, and every node while
// Object.prototype has a name it did not have at load (or had a keyword name
// at load), reads every keyword by name as before.
const KW = new Map('$ref $dynamicRef unevaluatedProperties unevaluatedItems enum required type const minimum maximum exclusiveMinimum exclusiveMaximum multipleOf minLength maxLength pattern format minItems maxItems uniqueItems prefixItems items contains properties minProperties maxProperties dependentRequired propertyNames patternProperties additionalProperties dependentSchemas propertyDependencies allOf anyOf oneOf not if'.split(' ').map((k, i) => [k, i]))
const OP = Object.prototype
let OP_NAMES = Object.getOwnPropertyNames(OP).length
for (const k of KW.keys()) if (k in OP) OP_NAMES = -1
const cleanProto = () => Object.getOwnPropertyNames(OP).length === OP_NAMES
const countOwn = (d) => { let n = 0; for (const k of Object.getOwnPropertyNames(d)) if (propEnum.call(d, k)) n++; return n }
const multipleOk = (d, m) => { if (m === 0) return false; const q = d / m; return Number.isInteger(q) || Math.abs(q - Math.round(q)) < 1e-9; }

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
// ata-validator/ir ask it too (lib/engine-full.js).
// KIND, by name: -1 a keyword that can invert a failure, n > 0 a map whose
// values are subschemas n levels down.
const KIND = { not: -1, if: -1, oneOf: -1, properties: 1, patternProperties: 1, dependentSchemas: 1, propertyDependencies: 2 }
function inverted (root, state, v1) {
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

// options: schemaMap, formats (the caller's), v1, flat, as the interpreter
// takes them. Null when the options ask for what this engine does not do.
function createSmall(root, options) {
  // Enum and const equality, as the Validator set it (lib/groups.js).
  const eq = G.eq
  const opts = options || {}
  if (opts.keywords || opts.coerce || opts.discriminator || (opts.numberFormats && Object.keys(opts.numberFormats).length > 0)) return null
  const fmts = opts.formats || null
  const clean = cleanProto()
  const bookending = !opts.v1
  const state = indexSchemas(root, opts.schemaMap, opts.flat === true)
  const top = state.rootBase
  // Whether any node built so far has unevaluatedProperties or
  // unevaluatedItems: until one does, nothing reads annotations and none are
  // collected. A node is built before it first runs, so the flag is set
  // before anything under such a node is asked for them.
  let track = false
  const patterns = new Map()
  const pattern = (src) => { let re = patterns.get(src); if (re === undefined) patterns.set(src, (re = (opts.pf || compilePattern)(src, G.safe))); return re; }

  const merge = (a, b) => {
    if (b.p) { if (!a.p) a.p = new Set(); for (const x of b.p) a.p.add(x) }
    if (b.i) { if (!a.i) a.i = new Set(); for (const x of b.i) a.i.add(x) }
  }
  const NONE = { p: null, i: null }
  const ann = () => track ? { p: null, i: null } : NONE

  const cache = new Map()
  let lf, lt
  // Whether a reference step was built: without one, the tree reaches no
  // node but those it built, and inverted() has nothing to find.
  let refs = false
  // node -> (d, E, ip, sp, scope, stack, sink) => boolean. E: the error list,
  // or null for a verdict; paths are built only when E is a list.
  function get (s) {
    if (s === false) return (d, E, ip, sp) => { if (E) E.push(err('not', ip, sp, {}, 'boolean schema is false')); return false }
    if (!isObj(s)) return PASS
    const f = cache.get(s)
    if (f !== undefined) return f
    // A node reached again while it is being built (recursion) gets a
    // forwarding function; every other node is its own built function.
    if (OPEN.includes(s)) return forward(s)
    OPEN.push(s)
    let impl
    try { impl = build(s) } finally { OPEN.pop() }
    const h = holes.get(s); if (h !== undefined) { h.impl = impl; holes.delete(s) }
    cache.set(s, impl)
    return impl
  }
  const holes = new Map()
  function forward (s) {
    let h = holes.get(s)
    if (h === undefined) { h = { impl: null, f: null }; h.f = (d, E, ip, sp, sc, st, sink, b) => h.impl(d, E, ip, sp, sc, st, sink, b); holes.set(s, h) }
    return h.f
  }

  function build (s) {
    let m0 = 0; let m1 = 0
    const proto = Object.getPrototypeOf(s)
    if ((proto === OP && clean) || proto === null) {
      const ks = Object.getOwnPropertyNames(s)
      for (let j = 0; j < ks.length; j++) { const i = KW.get(ks[j]); if (i !== undefined) { if (i < 31) m0 |= 1 << i; else m1 |= 1 << (i - 31) } }
    } else m0 = m1 = -1
    if ((m0 | m1) === 0) return PASS
    const fixed = state.nodeBase.get(s)
    if ((m0 >> 2 & 3) && (s.unevaluatedProperties !== undefined || s.unevaluatedItems !== undefined)) track = true
    const steps = []
    let mask = 0

    // $ref and $dynamicRef: the target runs at this node's paths.
    const tracked = (m0 & 3) !== 0 && (typeof s.$ref === 'string' || typeof s.$dynamicRef === 'string')
    if (tracked) refs = true
    if ((m0 & 1) && typeof s.$ref === 'string') {
      const ref = s.$ref; const byBase = new Map()
      steps.push((d, E, ip, sp, sc, st, a, b) => {
        let t = byBase.get(b)
        if (t === undefined) { const r = resolveRef(ref, b, state); t = r.node === undefined ? null : { f: get(r.node), base: r.base }; byBase.set(b, t) }
        if (t === null) { if (E) E.push(err('$ref', ip, sp + '/$ref', { ref }, `cannot resolve $ref ${ref}`)); return false }
        const sub = ann(); if (!t.f(d, E, ip, sp, sc, st, sub, t.base)) return false
        if (a !== NONE) merge(a, sub); return true
      })
    }
    if ((m0 >> 1 & 1) && typeof s.$dynamicRef === 'string') {
      // Under v1 a bare anchor name is that fragment, as in inverted() above;
      // the error names the reference as written.
      const ref = s.$dynamicRef; const uri = bookending || !ref || ref.includes('#') ? ref : '#' + ref; const byBase = new Map()
      steps.push((d, E, ip, sp, sc, st, a, b) => {
        let init = byBase.get(b)
        if (init === undefined) {
          const r = resolveRef(uri, b, state); const frag = splitFragment(uri)[1]
          init = { node: r.node, base: r.base, frag, byAnchor: !!frag && frag[0] !== '/' }
          byBase.set(b, init)
        }
        let node = init.node; let rb = init.base
        if (init.byAnchor) {
          // 2020-12 consults the dynamic scope only when the initial target
          // carries the anchor itself (bookending); v1 always does.
          const m0 = state.dynamicAnchors.get(rb)
          if (!bookending || (node !== undefined && m0 !== undefined && m0.get(init.frag) === node)) {
            for (const x of sc) { const m = state.dynamicAnchors.get(x); if (m && m.has(init.frag)) { node = m.get(init.frag); rb = x; break } }
          }
        }
        if (node === undefined) { if (E) E.push(err('$dynamicRef', ip, sp + '/$dynamicRef', { ref }, `cannot resolve $dynamicRef ${ref}`)); return false }
        const sub = ann(); if (!get(node)(d, E, ip, sp, sc, st, sub, rb)) return false
        if (a !== NONE) merge(a, sub); return true
      })
    }

    // `enum` and `required` must be arrays: the schema error the 1.x engines
    // give (lib/interpreter-core.js readKeywords). null reads as absent there,
    // so it does here.
    if (m0 >> 4 & 3) for (const k of ['enum', 'required']) if (s[k] != null && !Array.isArray(s[k])) throw new TypeError(`invalid schema: "${k}" must be an array`)

    // type, enum, const
    if ((m0 >> 6 & 1) && s.type !== undefined) {
      const ts = Array.isArray(s.type) ? s.type : [s.type]
      for (const t of ts) mask |= BIT[t] === undefined ? 127 : BIT[t]
      const raw = s.type; const msg = 'must be ' + ts.join(', ')
      steps.push((d, E, ip, sp) => { if (bits(d) & mask) return true; if (E) E.push(err('type', ip, sp + '/type', { type: raw }, msg)); return false })
    }
    if ((m0 >> 4 & 1) && s.enum != null) {
      const vals = s.enum; const prims = new Set(); const objs = []
      for (const v of vals) { if (v !== null && typeof v === 'object') objs.push(v); else if (!(typeof v === 'number' && v !== v)) prims.add(v) }
      steps.push((d, E, ip, sp) => {
        if (d === null || typeof d !== 'object' ? prims.has(d) : objs.some((o) => eq(o, d))) return true
        if (E) E.push(err('enum', ip, sp + '/enum', { allowedValues: vals }, 'must be equal to one of the allowed values')); return false
      })
    }
    if ((m0 >> 7 & 1) && s.const !== undefined) {
      const c = s.const
      steps.push((d, E, ip, sp) => { if (eq(c, d)) return true; if (E) E.push(err('const', ip, sp + '/const', { allowedValue: c }, 'must be equal to constant')); return false })
    }

    // numbers, finite or not. NaN fails
    // every test, and multipleOk is false for a value that is not finite.
    const num = (k, test, params, msg) => { const m = s[k]; if (typeof m !== 'number') return; steps.push((d, E, ip, sp) => { if (typeof d !== 'number' || test(d, m)) return true; if (E) E.push(err(k, ip, sp + '/' + k, params(m), msg(m))); return false }) }
    if (m0 >> 8 & 31) {
    num('minimum', (d, m) => d >= m, (m) => ({ comparison: '>=', limit: m }), (m) => `must be >= ${m}`)
    num('maximum', (d, m) => d <= m, (m) => ({ comparison: '<=', limit: m }), (m) => `must be <= ${m}`)
    num('exclusiveMinimum', (d, m) => d > m, (m) => ({ comparison: '>', limit: m }), (m) => `must be > ${m}`)
    num('exclusiveMaximum', (d, m) => d < m, (m) => ({ comparison: '<', limit: m }), (m) => `must be < ${m}`)
    num('multipleOf', multipleOk, (m) => ({ multipleOf: m }), (m) => `must be multiple of ${m}`)
    }

    // strings
    // A count against a bound: the length of a string or an array, the
    // number of properties.
    const lim = (k, t, test, u) => { const m = s[k]; if (m === undefined) return; steps.push((d, E, ip, sp) => { if ((t === S_ ? typeof d !== 'string' : !(bits(d) & t)) || test(d, m)) return true; if (E) E.push(err(k, ip, sp + '/' + k, { limit: m }, `must NOT have ${k[1] > 'h' ? 'fewer' : 'more'} than ${m} ${u}`)); return false }) }
    if (m0 >> 13 & 3) {
    lim('minLength', S_, cpAtLeast, 'characters')
    lim('maxLength', S_, cpAtMost, 'characters')
    }
    if ((m0 >> 15 & 1) && s.pattern !== undefined) {
      const src = s.pattern; const re = pattern(src)
      steps.push((d, E, ip, sp) => { if (typeof d !== 'string' || re.test(d)) return true; if (E) E.push(err('pattern', ip, sp + '/pattern', { pattern: src }, `must match pattern "${src}"`)); return false })
    }
    if ((m0 >> 16 & 1) && typeof s.format === 'string') {
      // Own properties only, as the interpreter reads them.
      const name = s.format
      // The caller's own, else the built-in check, and v1 `time` takes no
      // leap second: where the check passes, a 6 at index 6 is second 60.
      // lib/formats.js formatFor is this rule, and the full entries' engine
      // (lib/engine-full.js) calls it in place of the two lines below.
      let fn = fmts !== null && has(fmts, name) && typeof fmts[name] === 'function' ? fmts[name] : null
      if (fn === null && (fn = builtinFormat(name)) !== null && !bookending && name === 'time') { const t = fn; fn = (d) => t(d) && d[6] !== '6' }
      if (fn !== null) steps.push((d, E, ip, sp) => { if (typeof d !== 'string' || fn(d)) return true; if (E) E.push(err('format', ip, sp + '/format', { format: name }, `must match format "${name}"`)); return false })
    }

    // arrays
    if (m0 >> 17 & 3) {
    lim('minItems', A_, (d, m) => d.length >= m, 'items')
    lim('maxItems', A_, (d, m) => d.length <= m, 'items')
    }
    if ((m0 >> 19 & 1) && s.uniqueItems === true) {
      const duplicatePair = G.dup || refuse('uniqueItems')
      steps.push((d, E, ip, sp) => {
        if (!Array.isArray(d)) return true
        const pair = duplicatePair(d); if (pair === null) return true
        const [i, j] = pair
        if (E) E.push(err('uniqueItems', ip, sp + '/uniqueItems', { i, j }, `must NOT have duplicate items (items ## ${j} and ${i} are identical)`)); return false
      })
    }
    const prefix = (m0 >> 20 & 1) && Array.isArray(s.prefixItems) ? s.prefixItems.map(get) : null
    const items = (m0 >> 21 & 1) && s.items !== undefined ? get(s.items) : null
    if (prefix || items) {
      const m = !prefix && items === lf && lt
      steps.push((d, E, ip, sp, sc, st, a, b) => {
        if (!Array.isArray(d)) return true
        if (m && !E && a === NONE) { for (let i = 0; i < d.length; i++) if (!(bits(d[i]) & m)) return false; return true }
        let ok = true; const n = prefix ? Math.min(prefix.length, d.length) : 0
        for (let i = 0; i < n; i++) {
          if (!prefix[i](d[i], E, E ? ip + '/' + i : '', E ? sp + '/prefixItems/' + i : '', sc, st, NONE, b)) { ok = false; if (!E) return false }
          if (a !== NONE) (a.i || (a.i = new Set())).add(i)
        }
        if (items) for (let i = prefix ? prefix.length : 0; i < d.length; i++) {
          if (!items(d[i], E, E ? ip + '/' + i : '', E ? sp + '/items' : '', sc, st, NONE, b)) { ok = false; if (!E) return false }
          if (a !== NONE) (a.i || (a.i = new Set())).add(i)
        }
        return ok
      })
    }
    if ((m0 >> 22 & 1) && s.contains !== undefined) {
      const c = get(s.contains); const minC = s.minContains !== undefined ? s.minContains : 1; const maxC = s.maxContains
      steps.push((d, E, ip, sp, sc, st, a, b) => {
        if (!Array.isArray(d)) return true
        const matched = []
        for (let i = 0; i < d.length; i++) if (c(d[i], null, '', '', sc, st, NONE, b)) matched.push(i)
        let ok = true
        if (matched.length < minC) { ok = false; if (E) E.push(err('contains', ip, sp + '/contains', { minContains: minC }, `must contain at least ${minC} valid item(s)`)) }
        if (maxC !== undefined && matched.length > maxC) { ok = false; if (E) E.push(err('contains', ip, sp + '/contains', { minContains: minC, maxContains: maxC }, `must NOT contain more than ${maxC} valid item(s)`)) }
        if (a !== NONE && matched.length) { if (!a.i) a.i = new Set(); for (const i of matched) a.i.add(i) }
        return ok
      })
    }

    // objects
    const props = (m0 >> 23 & 1) && isObj(s.properties) ? new Map(Object.keys(s.properties).map((k) => [k, { f: get(s.properties[k]), ek: esc(k) }])) : null
    const req = (m0 >> 5 & 1) && Array.isArray(s.required) ? s.required : null
    const reqUndef = req && req.map((k) => props === null || !props.has(k))
    const reqInProps = req && props ? req.filter((k, i) => props.has(k) && req.indexOf(k) === i) : null
    if (req) {
      steps.push((d, E, ip, sp) => {
        if (bits(d) !== O_) return true
        let ok = true
        for (let i = 0; i < req.length; i++) {
          const k = req[i]
          if (!has(d, k) || ((reqUndef[i] || (E && reqInProps !== null)) && d[k] === undefined)) { ok = false; if (!E) return false; E.push(err('required', ip, sp + '/required', { missingProperty: k }, `must have required property '${k}'`)) }
        }
        return ok
      })
    }
    if (m0 >> 24 & 3) {
    lim('minProperties', O_, (d, m) => countOwn(d) >= m, 'properties')
    lim('maxProperties', O_, (d, m) => countOwn(d) <= m, 'properties')
    }
    if ((m0 >> 26 & 1) && isObj(s.dependentRequired)) {
      const deps = Object.entries(s.dependentRequired)
      steps.push((d, E, ip, sp) => {
        if (bits(d) !== O_) return true
        let ok = true
        for (const [k, list] of deps) if (has(d, k) && d[k] !== undefined) for (const x of list) if (!has(d, x) || d[x] === undefined) { ok = false; if (!E) return false; E.push(err('required', ip, sp + '/dependentRequired', { missingProperty: x }, `must have required property '${x}'`)) }
        return ok
      })
    }
    if ((m0 >> 27 & 1) && s.propertyNames !== undefined) {
      const pn = get(s.propertyNames)
      steps.push((d, E, ip, sp, sc, st, a, b) => {
        if (bits(d) !== O_) return true
        let ok = true
        for (const k of Object.getOwnPropertyNames(d)) if (propEnum.call(d, k) && !pn(k, E, ip, E ? sp + '/propertyNames' : '', sc, st, NONE, b)) { ok = false; if (!E) return false }
        return ok
      })
    }
    const pats = (m0 >> 28 & 1) && isObj(s.patternProperties) ? Object.keys(s.patternProperties).map((src) => ({ src, es: esc(src), re: pattern(src), f: get(s.patternProperties[src]) })) : null
    const ap = (m0 >> 29 & 1) ? s.additionalProperties : undefined
    const apf = ap !== undefined && ap !== false ? get(ap) : null
    if (props || pats || ap !== undefined) {
      steps.push((d, E, ip, sp, sc, st, a, b) => {
        if (bits(d) !== O_) return true
        let ok = true
        for (const key of Object.getOwnPropertyNames(d)) {
          let evaluated = false
          const prop = props !== null ? props.get(key) : undefined
          const seen = (prop !== undefined && pats === null && ap === undefined) || propEnum.call(d, key)
          if (prop !== undefined) {
            const v = d[key]
            if (v !== undefined) { if (!prop.f(v, E, E ? ip + '/' + prop.ek : '', E ? sp + '/properties/' + prop.ek : '', sc, st, NONE, b)) { ok = false; if (!E) return false } }
            // Collecting errors, the required step has reported it in its place (as the walk does).
            else if (reqInProps !== null && reqInProps.includes(key)) { ok = false; if (!E) return false }
            evaluated = true
          }
          if (pats !== null && seen) {
            for (const p of pats) if (p.re.test(key)) {
              if (!p.f(d[key], E, E ? ip + '/' + esc(key) : '', E ? sp + '/patternProperties/' + p.es : '', sc, st, NONE, b)) { ok = false; if (!E) return false }
              evaluated = true
            }
          }
          if (!evaluated && seen && ap !== undefined) {
            if (ap === false) { ok = false; if (!E) return false; E.push(err('additionalProperties', ip, sp + '/additionalProperties', { additionalProperty: key }, 'must NOT have additional properties')) }
            else if (!apf(d[key], E, E ? ip + '/' + esc(key) : '', E ? sp + '/additionalProperties' : '', sc, st, NONE, b)) { ok = false; if (!E) return false }
            evaluated = true
          }
          if (evaluated && a !== NONE) (a.p || (a.p = new Set())).add(key)
        }
        return ok
      })
    }
    const inPlace = (list, path) => list.map(([k, x]) => [k, get(x), path(k)])
    if ((m0 >> 30 & 1) && isObj(s.dependentSchemas)) {
      const deps = inPlace(Object.entries(s.dependentSchemas), (k) => '/dependentSchemas/' + esc(k))
      steps.push((d, E, ip, sp, sc, st, a, b) => {
        if (bits(d) !== O_) return true
        let ok = true
        for (const [k, f, p] of deps) if (has(d, k) && d[k] !== undefined) { const sub = ann(); if (!f(d, E, ip, E ? sp + p : '', sc, st, sub, b)) { ok = false; if (!E) return false } else if (a !== NONE) merge(a, sub) }
        return ok
      })
    }
    if ((m1 & 1) && isObj(s.propertyDependencies)) {
      const deps = Object.entries(s.propertyDependencies).filter(([, c]) => isObj(c)).map(([k, c]) => [k, new Map(Object.keys(c).map((v) => [v, { f: get(c[v]), p: '/propertyDependencies/' + esc(k) + '/' + esc(v) }]))])
      steps.push((d, E, ip, sp, sc, st, a, b) => {
        if (bits(d) !== O_) return true
        let ok = true
        for (const [k, choices] of deps) {
          if (!has(d, k) || typeof d[k] !== 'string') continue
          const ch = choices.get(d[k]); if (ch === undefined) continue
          const sub = ann(); if (!ch.f(d, E, ip, sp + ch.p, sc, st, sub, b)) { ok = false; if (!E) return false } else if (a !== NONE) merge(a, sub)
        }
        return ok
      })
    }

    // in-place applicators
    const title = (x) => isObj(x) && typeof x.title === 'string' ? x.title : ''
    if ((m1 >> 1 & 1) && Array.isArray(s.allOf)) {
      const fs = s.allOf.map(get)
      steps.push((d, E, ip, sp, sc, st, a, b) => {
        let ok = true
        for (let i = 0; i < fs.length; i++) { const sub = ann(); if (!fs[i](d, E, ip, E ? sp + '/allOf/' + i : '', sc, st, sub, b)) { ok = false; if (!E) return false } else if (a !== NONE) merge(a, sub) }
        return ok
      })
    }
    if (m1 >> 2 & 3) for (const kw of ['anyOf', 'oneOf']) {
      if (!Array.isArray(s[kw])) continue
      const collapse = G.collapse || refuse('branchCollapse')
      const fs = s[kw].map(get); const titles = s[kw].map(title)
      steps.push((d, E, ip, sp, sc, st, a, b) => {
        let n = 0; let win = null
        for (let i = 0; i < fs.length; i++) {
          const sub = ann()
          if (fs[i](d, null, '', '', sc, st, sub, b)) {
            n++
            if (kw === 'anyOf') { if (a !== NONE) merge(a, sub); else return true } else win = sub
          }
        }
        if (kw === 'anyOf' ? n > 0 : n === 1) { if (kw === 'oneOf' && a !== NONE) merge(a, win); return true }
        if (E) {
          const br = []
          for (let i = 0; i < fs.length; i++) { const scratch = []; br.push({ valid: fs[i](d, scratch, ip, sp + '/' + kw + '/' + i, sc, st, NONE, b), errors: scratch, title: titles[i] }) }
          const c = collapse(kw, br, ip, sp + '/' + kw, null); if (c !== null) E.push(c)
        }
        return false
      })
    }
    if ((m1 >> 4 & 1) && s.not !== undefined) {
      const f = get(s.not)
      steps.push((d, E, ip, sp, sc, st, a, b) => { if (!f(d, null, '', '', sc, st, NONE, b)) return true; if (E) E.push(err('not', ip, sp + '/not', {}, 'must NOT be valid')); return false })
    }
    if ((m1 >> 5 & 1) && s.if !== undefined) {
      const fi = get(s.if); const th = s.then !== undefined ? get(s.then) : null; const el = s.else !== undefined ? get(s.else) : null
      steps.push((d, E, ip, sp, sc, st, a, b) => {
        const isub = ann()
        if (fi(d, null, '', '', sc, st, isub, b)) {
          if (a !== NONE) merge(a, isub)
          if (!th) return true
          const sub = ann(); if (!th(d, E, ip, E ? sp + '/then' : '', sc, st, sub, b)) return false
          if (a !== NONE) merge(a, sub); return true
        }
        if (!el) return true
        const sub = ann(); if (!el(d, E, ip, E ? sp + '/else' : '', sc, st, sub, b)) return false
        if (a !== NONE) merge(a, sub); return true
      })
    }

    // unevaluated*, last, against what everything above evaluated
    const uP = (m0 >> 2 & 1) ? s.unevaluatedProperties : undefined; const uI = (m0 >> 3 & 1) ? s.unevaluatedItems : undefined
    const uPf = uP !== undefined && uP !== false ? get(uP) : null
    const uIf = uI !== undefined && uI !== false ? get(uI) : null
    if (uP !== undefined) {
      steps.push((d, E, ip, sp, sc, st, a, b) => {
        if (bits(d) !== O_) return true
        let ok = true
        for (const key of Object.keys(d)) {
          if (a.p && a.p.has(key)) continue
          if (uP === false) { ok = false; if (!E) return false; E.push(err('unevaluatedProperties', ip, sp + '/unevaluatedProperties', { unevaluatedProperty: key }, 'must NOT have unevaluated properties')) }
          else if (!uPf(d[key], E, E ? ip + '/' + esc(key) : '', E ? sp + '/unevaluatedProperties' : '', sc, st, NONE, b)) { ok = false; if (!E) return false }
          ;(a.p || (a.p = new Set())).add(key)
        }
        return ok
      })
    }
    if (uI !== undefined) {
      steps.push((d, E, ip, sp, sc, st, a, b) => {
        if (!Array.isArray(d)) return true
        let ok = true
        for (let i = 0; i < d.length; i++) {
          if (a.i && a.i.has(i)) continue
          if (uI === false) { if (E) E.push(err('unevaluatedItems', ip, sp + '/unevaluatedItems', { limit: i }, 'must NOT have more than ' + i + ' items')); return false }
          if (!uIf(d[i], E, E ? ip + '/' + i : '', E ? sp + '/unevaluatedItems' : '', sc, st, NONE, b)) { ok = false; if (!E) return false }
          ;(a.i || (a.i = new Set())).add(i)
        }
        return ok
      })
    }

    const n = steps.length
    if (n === 0 && !tracked) return PASS
    const list = steps.slice(); steps.length = 0
    const own = track && (uP !== undefined || uI !== undefined)
    const w = (d, E, ip, sp, sc, st, sink, b) => {
      const base = fixed !== undefined ? fixed : b
      if (tracked) {
        for (let i = st.length - 2; i >= 0; i -= 2) if (st[i] === s && st[i + 1] === d) return true
        st.push(s, d)
      }
      let pushed = false
      if (sc[sc.length - 1] !== base) { sc.push(base); pushed = true }
      const a = track && (sink !== NONE || own) ? { p: null, i: null } : NONE
      let ok = true
      for (let i = 0; i < n; i++) if (!list[i](d, E, ip, sp, sc, st, a, base)) { ok = false; if (!E) break }
      if (pushed) sc.pop()
      if (tracked) st.length -= 2
      if (ok && a !== NONE && sink !== NONE) merge(sink, a)
      return ok
    }
    // A node that checks only its type: an item loop can ask its mask.
    if (n === 1 && mask) { lt = mask; lf = w }
    return w
  }

  const fn = get(root)
  // Asked only where a reference may name nothing. In a flat schema every
  // reference resolves from the root, and one written "#" or "#/a/b" with
  // names of letters, digits and _ $ . - is resolved by the resolver's own
  // pointer walk alone (no escape to decode, nothing a URL would change), so
  // that walk is asked here without parsing a URL. When every reference the
  // text holds (a superset of those the tree can reach) is such a one and
  // names something, the schema has none that names nothing; any other
  // reference sends it to inverted().
  if (refs && !(opts.flat && [...JSON.stringify(root).matchAll(/"\$(?:dynamicR|r)ef":"([^"]*)"/g)].every((m) => /^#(\/[\w$.-]+)*$/.test(m[1]) && walkPointer(root, m[1].slice(1)) !== undefined))) inverted(root, state, opts.v1)
  return {
    dataContext: false,
    isValid: (data) => fn(data, null, '', '#', [top], [], NONE, top),
    validate: (data) => { const E = []; return fn(data, E, '', '#', [top], [], NONE, top) ? { valid: true, data, errors: [] } : { valid: false, errors: E }; },
  }
}

module.exports = { createSmall, inverted }
