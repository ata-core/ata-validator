'use strict'
const { compileFunction } = require('./compile-fn')
// A comment that differs at every compile, put in front of every program
// built at run time. V8 keeps one compiled function per source text of a
// `new Function` call, with one feedback vector: two schemas that generate
// the same code (two copies of a record schema under different `$id`s) then
// shared their inline caches, and each other's data shapes, so both ran
// megamorphic. The emitted (standalone) sources carry no tag, so a build is
// the same text every time.
let _compileSeq = 0
const seqTag = () => `/*${++_compileSeq}*/`

// uniqueItems helpers for the boolean generator, hoisted once per compiled
// function (and carried into standalone output through the preamble).
// _deq is JSON equality: numbers by value, objects by own keys regardless of
// order, arrays positionally. _uq answers whether every item is distinct.
// Structural JSON equality, hoisted once per compiled function. `const` and
// `enum` compare instances by value: two objects with the same members are
// equal whatever order their keys were written in. Comparing serialized
// forms answers a different question and costs a string per call.
const DEQ_HELPER = "function _deq(a,b){if(a===b)return true;if(a===null||b===null||typeof a!=='object'||typeof b!=='object')return false;var aa=Array.isArray(a);if(aa!==Array.isArray(b))return false;var i,k,x,y;if(aa){if(a.length!==b.length)return false;for(i=a.length;i--!==0;)if(!_deq(a[i],b[i]))return false;return true}var ka=Object.keys(a),kb=Object.keys(b);if(ka.length!==kb.length)return false;for(i=ka.length;i--!==0;){k=ka[i];if(kb[i]!==k&&(!Object.prototype.hasOwnProperty.call(b,k)||!Object.prototype.propertyIsEnumerable.call(b,k)))return false;x=a[k];y=b[k];if(x!==y&&(x===null||y===null||typeof x!=='object'||typeof y!=='object'))return false}for(i=ka.length;i--!==0;){k=ka[i];x=a[k];if(x!==null&&typeof x==='object'&&!_deq(x,b[k]))return false}return true}"

// uniqueItems helpers, the text of the functions the interpreted engine
// calls (lib/unique-items.js): `_uq` answers whether every item is distinct.
// The text is written at build time (lib/unique-items-source.js) rather than
// read with String(fn) here: in a bundle whose identifiers were minified the
// functions and their calls to each other had other names, and generated
// code that called `_uq` threw on every array. Loaded at the first schema
// with uniqueItems, not on every cold start.
let _uqSources = null
function uqSources () {
  if (_uqSources === null) _uqSources = require('./unique-items-source')
  return _uqSources
}

// Where a generator hoists a declaration so it runs once per compiled
// function rather than once per call. The boolean generator has a preamble
// for exactly this; the error and combined generators emit `helperCode` into
// their function source. The boolean generator's `helperCode` is only
// scanned for regex entries and must not be used here.
// The helpers the one-pass generator takes from lib/combined-runtime.js as
// closure values instead of writing into each program, by the hoistOnce key
// that would have written them.
const SHARED_RT = {
  _deqHoisted: ['_deq'], _peHoisted: ['_pe'],
  _own_PN: ['_PN', '_OP', '_gp', '_S'], _own_hop: ['_hop'], _own_h: ['_h'], _own_ok: ['_ok'], _own_hall: ['_hall'], _own_xk: ['_xk'],
}
let _rt = null
function sharedRt () { return _rt || (_rt = require('./combined-runtime')) }
function bindRt (ctx, names) {
  const rt = sharedRt()
  for (const n of names) { ctx.closureVars.push(n); ctx.closureVals.push(rt[n]) }
}
// The constant helpers a function that stays in this process (ctx.live) takes
// from one compile per process, where each compiled function used to declare
// its own copy: by hoistOnce key, the names each declares, beside SHARED_RT's.
// Text that is written out keeps them. Each has no free name but globals and
// the own-name helpers hoisted before it, and keeps no state a generated body
// reads back. Left out: `_uqp`, which sets `_uqpI` for the body to read; `_uq`,
// which reads `_deq`, a runtime value in the combined generator; and the
// small ones (`_pr2`, `_sameKeys`, `_kshape`), for the bytes of the table.
// tests/test_live_helpers.js holds this to the texts. The error generator
// keeps its copies: its closure names are written into modules.
const LIVE_RT = { _emHoisted: '_em', _uriHoisted: '_ufa,_uriw,_uri,_urif', _uuHoisted: '_uuH,_uu', _urlHoisted: '_urlp,_url', _ip4Hoisted: '_ip4', _durHoisted: '_dur', _ip6Hoisted: '_ip6f', _idnaHoisted: '_idna', _mokHoisted: '_mok' }
// On Bun the format helpers (LIVE_RT) stay a copy per function: one shared
// copy called from many compiled functions measured slower there in steady
// state on format-heavy schemas. The SHARED_RT helpers are shared there too.
// Pattern checks call none of these: their regexes are per function.
const _bun = typeof Bun < 'u'
const _live = new Map()
function hoistOnce(ctx, key, code) {
  if (ctx[key]) return
  ctx[key] = true
  if (ctx.sharedRuntime && SHARED_RT[key] !== undefined) { bindRt(ctx, SHARED_RT[key]); return }
  const ns = ctx.live && (SHARED_RT[key] || !_bun && LIVE_RT[key])
  if (ns) {
    // Compiled with the names bound before it, which its free names are; a
    // compile that is refused declines. `lc` keeps the size measure as if the
    // text were there, so the same form is chosen as for the written text.
    const ln = ctx.ln || (ctx.ln = []), lv = ctx.lv || (ctx.lv = [])
    let v = _live.get(code)
    try { if (v === undefined) _live.set(code, v = compileFunction(...ln, `${code}\nreturn[${ns}]`)(...lv)) } catch { throw DECLINE }
    ln.push(...String(ns).split(',')); lv.push(...v)
    ctx.closureVars.push(...String(ns).split(',')); ctx.closureVals.push(...v)
    ctx.lc = (ctx.lc || 0) + code.length
    return
  }
  // Recorded as shared: the text is a constant and the name it declares is
  // fixed, so several compiled schemas in one bundle can use one copy. The
  // rest of the preamble cannot move, because emitConstant and the generated
  // branch checks name things per compilation (_kv0, _av3) and two schemas
  // would collide.
  if (ctx.shared) ctx.shared.push(code)
  if (ctx.preamble) ctx.preamble.push(code)
  else if (ctx.helperCode) ctx.helperCode.push(code)
}

// Above this many declared names, asking whether a key is one of them by
// testing it against each name in turn costs a comparison per name per key,
// which is quadratic in the number of properties: a 1000-property schema with
// `additionalProperties: false` spent 75 us where the same schema without the
// keyword took 3, and doubling the properties quadrupled that. Below this many
// the two are the same within noise and the chain allocates nothing, so it
// stays. Cross-process medians, one variant per process, properties of type
// string: 3 to 100 names are a tie; 250 names 8.76 us against 5.49, 500 26.29
// against 12.47, and with no per-property work 2000 names 273 against 49.
const AP_LOOKUP_MIN = 128

// A name set built once per compiled function rather than once per call, as
// source text so the standalone output carries it the same way. A null
// prototype means a key called `toString` is not a member by accident, and a
// plain property read measured faster than `Set#has` at every size tried.
function emitNameLookup (ctx, names) {
  const id = `_apn${ctx.varCounter++}`
  const list = names.map((n) => JSON.stringify(n)).join(',')
  const decl = `const ${id}=Object.create(null);for(const _apx of [${list}])${id}[_apx]=1`
  if (ctx.preamble) ctx.preamble.push(decl)
  else if (ctx.helperCode) ctx.helperCode.push(decl)
  else return null
  return id
}

// "every own key of `v` is one of `names`", as a `return false` check. A
// hoisted lookup above the crossover, the comparison chain below it.
function apMembershipCheck (ctx, names, v) {
  if (names.length >= AP_LOOKUP_MIN) {
    const id = emitNameLookup(ctx, names)
    if (id !== null) {
      // An indexed loop over `Object.keys`, not `for...in`: it allocates the key
      // array but measured faster at every size tried, by about a quarter.
      const i = ctx.varCounter++
      return `var _apk${i}=Object.keys(${v});for(var _api${i}=0;_api${i}<_apk${i}.length;_api${i}++)if(${id}[_apk${i}[_api${i}]]===undefined)return false`
    }
  }
  // With nothing declared every key is additional; `if()` would not parse.
  if (names.length === 0) return closedKeyLoop(ctx, v, `if(${ownFail(ctx, v)})return false`)
  // Past eight names, a switch on the key's length first (genCharCodeSwitch).
  if (names.length > 8) return genCharCodeSwitch(names, v, ctx)
  return closedKeyLoop(ctx, v, `if(${names.map((k) => `_k!==${JSON.stringify(k)}`).join('&&')}&&${ownFail(ctx, v)})return false`)
}

function emitDeq(ctx) {
  hoistOnce(ctx, '_deqHoisted', DEQ_HELPER)
  return '_deq'
}

// RFC 6901: a property key reaching an instancePath has to have `~` and `/`
// escaped, or the pointer splits into the wrong segments. Static keys are
// escaped at compile time with ptrSeg; a key only known at run time needs
// this. It mirrors interpreter.js escapePointer, including skipping the two
// regex passes for the keys that need nothing, which is almost all of them.
const PTR_ESC_HELPER = "function _pe(s){for(let i=0;i<s.length;i++){const c=s.charCodeAt(i);if(c===126||c===47)return s.replace(/~/g,'~0').replace(/\\//g,'~1')}return s}"

// `_uq` compares items with `_deq`, so it can never be hoisted alone.
function emitUq(ctx) {
  emitDeq(ctx)
  hoistOnce(ctx, '_uqHoisted', uqSources().uq)
  return '_uq'
}

// The compared value, parsed once at compile time. `JSON.parse` rather than a
// JS object literal so a `__proto__` member stays an ordinary property.
function emitConstant(ctx, value) {
  if (!ctx._constPool) ctx._constPool = new Map()
  const json = JSON.stringify(value)
  let name = ctx._constPool.get(json)
  if (name === undefined) {
    name = '_kv' + ctx._constPool.size
    ctx._constPool.set(json, name)
    const decl = `const ${name}=JSON.parse(${JSON.stringify(json)})`
    if (ctx.preamble) ctx.preamble.push(decl)
    else if (ctx.helperCode) ctx.helperCode.push(decl)
  }
  return name
}

// The operand an `enum` test compares: `v` itself when it is a plain
// identifier, otherwise a local bound once. The test is a chain of `===`,
// one per member, and each used to repeat the access expression, so a
// 32-member enum on a required property read `_e3["tool"]` 32 times; on an
// array of items in several shapes those reads are polymorphic and cost
// 59 ns against 20 with the value in a local. The binding goes to `lines`
// ahead of the test.
const IDENT_RE = /^[A-Za-z_$][\w$]*$/
function enumOperand(ctx, vals, v, lines) {
  if (IDENT_RE.test(v) || vals.length < 2) return v
  const name = `_ev${ctx.varCounter++}`
  lines.push(`const ${name}=${v}`)
  return name
}

// One `enum` test: primitives compare with `===`, which needs no call, and
// object members go through structural equality.
// An enum of 64 or more strings is a Set in the preamble, looked up once: the
// chain of comparisons grows with the list and the lookup does not. Below
// that the chain wins on real documents, whose values tend to sit early in
// the list: on SchemaStore's samples a Set made jscsrc (62 values) 16%
// slower and bigquery-table (18) 19% slower, while from 77 values up it
// made every schema faster (chrome-manifest 77, tsconfig 108, jscpd 224 at
// 6x, cryproj 2461 at 28x).
const ENUM_SET_MIN = 64
function enumCondition(ctx, vals, v) {
  if (vals.length >= ENUM_SET_MIN && ctx && Array.isArray(ctx.preamble) && vals.every((x) => typeof x === 'string')) {
    if (!ctx.enumSets) ctx.enumSets = new Map()
    const key = JSON.stringify(vals)
    let name = ctx.enumSets.get(key)
    if (name === undefined) {
      name = '_es' + ctx.varCounter++
      ctx.enumSets.set(key, name)
      hoist(ctx, `const ${name}=new Set(${key})`)
    }
    return `${name}.has(${v})`
  }
  const parts = []
  const prims = vals.filter((x) => x === null || typeof x !== 'object')
  const objs = vals.filter((x) => x !== null && typeof x === 'object')
  if (prims.length) parts.push(prims.map((x) => `${v}===${JSON.stringify(x)}`).join('||'))
  if (objs.length) {
    const deq = emitDeq(ctx)
    parts.push(objs.map((o) => `${deq}(${v},${emitConstant(ctx, o)})`).join('||'))
  }
  return parts.filter(Boolean).join('||') || 'false'
}
// The engine a pattern takes (lib/pattern-choice.js, shared with
// ata-validator/ir), read on the first pattern: most schemas have none, and
// the cold path loads no module it does not use. compileSafe keeps one
// identity (it is handed to generated code as a closure value).
let _choice = null
const choice = () => _choice || (_choice = require('./pattern-choice'))
function compileSafe (src) { return choice().compileSafe(src) }
const useSafeEngine = (src) => choice().useSafeEngine(src)
// Asked of every pattern, so these stand here too and a schema whose patterns
// are written inline loads no module (tests/test_ir_pattern_engine.js).
const PROP_ESCAPE = /\\[pP]\{/
function reFlags (src) {
  try { new RegExp(src, 'u'); return 'u' } catch { return '' }
}
function reFlagArg (jsonLit) {
  let raw
  try { raw = JSON.parse(jsonLit) } catch { return '' }
  return typeof raw === 'string' && reFlags(raw) ? ",'u'" : ''
}
const patternEngineOk = (src) => typeof src !== 'string' || !PROP_ESCAPE.test(src) || choice().patternEngineOk(src)

// Closure value for a patternProperties/propertyNames regex: the linear-time
// safe matcher when the pattern is in the supported subset (and flag the ctx so
// standalone embeds the engine), else a plain RegExp. Both expose `.test`.
function safeReClosure (ctx, src) {
  if (useSafeEngine(src)) { ctx.usesSafeRe = true; return compileSafe(src) }
  return new RegExp(src, reFlags(src))
}

// Count Unicode code points, not UTF-16 code units (surrogate pairs).
// JSON Schema: minLength/maxLength count characters per RFC 8259.
// Fast path: if no surrogate pairs exist, .length is correct (covers >99% of real data).
// `end` bounds the scan for a caller that asks for at least M code points of a
// string of M or more units: it takes length - M + 1 pairs to fall short, and
// they cannot all begin past the first 2M - 1 - length units, so with none in
// those the length is as good an answer as the count (cpAtLeast in
// lib/kernels/rt.mjs is the same argument). A 13-character password under
// minLength 8 reads 2 units where the count reads 13.
function _cpLen(s, end = s.length) {
  const len = s.length;
  for (let i = 0; i < end; i++) {
    // Wraparound test: one compare classifies a high surrogate.
    if (((s.charCodeAt(i) - 0xD800) >>> 0) < 0x400) {
      // Count from the first high surrogate by hand: a pair is one code
      // point, a lone half one, as for-of counts. 0.21 to 0.65 of for-of on
      // strings with emoji (Node 24 and 26), 0.13 to 0.68 on JavaScriptCore,
      // level on strings without.
      let c = i; for (let j = i; j < len; j++) { if (((s.charCodeAt(j) - 0xD800) >>> 0) < 0x400 && j + 1 < len && ((s.charCodeAt(j + 1) - 0xDC00) >>> 0) < 0x400) j++; c++ } return c;
    }
  }
  return len;
}

// "Fewer than M code points", for a string known to have M to 2M - 1 units.
// A bound that is not an integer asks for the next one.
const cpShort = (v, M) => `_cpLen(${v},${Math.ceil(M) * 2 - 1}-${v}.length)<${M}`
// Outside one bound, as an `&&` expression. n units are at least n / 2 code
// points and at most n, so from 2M - 1 units up, and to X units, there is
// nothing to count and an ordinary string meets one comparison.
const tooShort = (v, M) => M > 1 ? `${v}.length<${Math.ceil(M) * 2 - 1}&&(${v}.length<${M}||${cpShort(v, M)})` : `${v}.length<${M}`
const tooLong = (v, X) => X === 0 ? `${v}.length>0` : `${v}.length>${X}&&(${v}.length>${X * 2}||_cpLen(${v})>${X})`
// Outside either of two, by the two comparisons left.
const lengthBand = (v, l, M, X) => {
  const sure = Math.ceil(M) * 2 - 1
  return `const ${l}=${v}.length;if(${l}<${sure}||${l}>${X}){if(${l}<${M}||${l}>${X * 2})return false;const _cp=_cpLen(${v},${l}>${X}?${l}:${sure}-${l});if(_cp<${M}||_cp>${X})return false}`
}

// The node a fragment names (`#/foo/bar/0`, read as written, not decoded), or
// null. Only a reference into another document asks, and normalizeRefs has
// loaded the interpreted engine for its schema by then.
function walkJsonPointer(root, fragment) {
  if (fragment === '#') return root
  return fragment[1] === '/' ? require('./interpreter')._refInternals.walkPointer(root, fragment.slice(1)) ?? null : null
}

// A definition as a reference finds it by name: one Object.prototype has only
// where the schema holds it (walkPointer in lib/interpreter-core.js).
const defOf = (defs, name) => name in {} && !Object.hasOwn(defs, name) ? undefined : defs[name]

// Resolve a cross-schema $ref of the form "<id>#/<json-pointer>" (or just "<id>").
// Returns { schema, fullId } where fullId is the resolved $id of the host schema.
function resolveCrossSchemaRef(ref, schemaMap) {
  if (!schemaMap) return null
  const hashIdx = ref.indexOf('#')
  const baseId = hashIdx >= 0 ? ref.slice(0, hashIdx) : ref
  const fragment = hashIdx >= 0 ? ref.slice(hashIdx) : ''
  if (!baseId) return null

  let baseSchema = null
  let fullId = null
  if (schemaMap.has(baseId)) {
    baseSchema = schemaMap.get(baseId)
    fullId = baseId
  } else if (!ref.includes('://')) {
    for (const [id] of schemaMap) {
      if (id.endsWith('/' + baseId)) {
        baseSchema = schemaMap.get(id)
        fullId = id
        break
      }
    }
  }
  if (!baseSchema) return null
  const target = fragment ? walkJsonPointer(baseSchema, fragment) : baseSchema
  if (target == null) return null
  return { schema: target, fullId }
}

// Whether a value of `known` type (proven by a parent) also satisfies
// `types`, so the child's own type check can be skipped: the same type, or
// an integer where a number is asked for.
function typeImplied (known, types) {
  for (let i = 0; i < types.length; i++) {
    if (types[i] === known) return true
    if (types[i] === 'number' && known === 'integer') return true
  }
  return false
}
// The helper name a user format function is bound as. One name per format
// name, whatever the characters: 'foo-bar' and 'foo_bar' both came out as
// `_uf_foo_bar`, and the first function bound answered for both. Characters
// outside [A-Za-z0-9_] are written as `$` and four hex digits, so the map
// is one to one and both generators and the ahead-of-time output agree on it.
function ufName (format) {
  return '_uf_' + String(format).replace(/[^A-Za-z0-9_]/g, (c) => '$' + c.charCodeAt(0).toString(16).padStart(4, '0'))
}
// The caller's own format function by that name, or null. An inherited
// value (`constructor`) is not one, as tier 0 and the interpreted engine
// read the option.
// Binds the function as a closure parameter of the generated function, once
// per format name, and remembers the name for the emitters.
function bindUserFormat (ctx, format, fn) {
  const closureName = ufName(format)
  if (!ctx.closureVars) { ctx.closureVars = []; ctx.closureVals = [] }
  if (!ctx.closureVars.includes(closureName)) {
    ctx.closureVars.push(closureName)
    ctx.closureVals.push(fn)
  }
  if (!ctx.formatNames) ctx.formatNames = new Map()
  ctx.formatNames.set(closureName, format)
  return closureName
}
function formatNameOf (ctx, closureName) {
  const name = ctx.formatNames ? ctx.formatNames.get(closureName) : undefined
  return name === undefined ? null : name
}
// The patterns a schema converter writes beside `format: "date"` and
// `format: "date-time"`. Where a node has one of them with its format, the
// verdict checks the format and the little the pattern adds, and not the
// expression: for a date the format accepts nothing the pattern refuses, and
// for a date-time the pattern adds an upper-case T, an upper-case Z for the
// zone, and no leap second (dateTimeSource). tests/test_date_pair_proof.js
// proves both claims on the product of the two automata. Matched on the
// whole text, never a hash: a collision would drop a check. Not in the error
// generator, where a pattern and a format failure are different errors, and
// not where the caller has a format of that name, which is not the check the
// claim was proved for. With format assertion off the format is gone from the
// schema before this is asked. In-process functions only (`ctx.live`): the
// text written into modules comes from the full compile and keeps both
// checks, since a module that embeds the schema still carries the pattern
// and the residual made one of the 258-set modules 3 bytes larger gzipped.
const DATE_SRC = '^(?:(?:\\d\\d[2468][048]|\\d\\d[13579][26]|\\d\\d0[48]|[02468][048]00|[13579][26]00)-02-29|\\d{4}-(?:(?:0[13578]|1[02])-(?:0[1-9]|[12]\\d|3[01])|(?:0[469]|11)-(?:0[1-9]|[12]\\d|30)|(?:02)-(?:0[1-9]|1\\d|2[0-8])))'
function datePair (ctx, schema) {
  const f = schema.format
  return (f === 'date' || f === 'date-time') && ctx.live === true && !(ctx.userFormats && Object.prototype.hasOwnProperty.call(ctx.userFormats, f)) &&
    schema.pattern === DATE_SRC + (f === 'date' ? '$' : 'T(?:(?:[01]\\d|2[0-3]):[0-5]\\d(?::[0-5]\\d(?:\\.\\d+)?)?(?:Z))$')
}
function userFormatFn (userFormats, format) {
  if (!userFormats || typeof format !== 'string' || !Object.prototype.hasOwnProperty.call(userFormats, format)) return null
  const fn = userFormats[format]
  return typeof fn === 'function' ? fn : null
}
// `multipleOf` as text, true where the value is no multiple:
// lib/multiple-of-source.js, with the exact rule as a helper hoisted once per program, so that generated
// code imports nothing. Asked as "is it one" and negated, so a value that is
// not finite is rejected. Emitted from one place because the expression stood
// in six. The helper is `mok` of lib/multiple-of.js written by hand: String(fn) would
// give the names a minifier chose. tests/test_multiple_of_exact.js holds it to
// the function.
const MOK_HELPER = "function _mok(d,m){if(!m||!Number.isFinite(d)||!Number.isFinite(m))return false;const p=(v)=>{const[a,e=0]=String(v).split('e'),[i,f='']=a.split('.');return[i+f,e-f.length]},[a,x]=p(d),[b,y]=p(m),z=(n)=>'0'.repeat(n>0?n:0);return!(BigInt(a+z(x-y))%BigInt(b+z(y-x)))}"
let _multipleOf = null
const multipleOfLib = () => _multipleOf || (_multipleOf = require('./multiple-of'))
function multipleOfBad(ctx, v, m) {
  numLit(m)
  const good = require('./multiple-of-source').multipleOfSource(v, m, '_mok', multipleOfLib().split(m))
  if (good.includes('_mok(')) hoistOnce(ctx, '_mokHoisted', MOK_HELPER)
  return '!' + good
}

// The format checkers' source (formats-source.js, 15 KB) is read only when a
// schema with a `format` is compiled; loading it with this module cost every
// process 0.8 ms of its cold start.
let _formatsCache = null
// The format source generators, and the few runtime values from
// lib/formats.js they are written with, read from that file on first use.
function getFormats () {
  if (_formatsCache !== null) return _formatsCache
  const out = { ...require('./formats-source') }
  for (const k of ['IPV4', 'IPV6_FULL', 'ipv4Range', 'DURATION_RE']) Object.defineProperty(out, k, { get: () => require('./formats')[k], enumerable: true })
  return (_formatsCache = out)
}
// Dangerous JS property names that exist on Object.prototype
// Presence is an own-property question: `required: ['toString']` is not
// satisfied by `{}`. `'k' in v` and `v.k !== undefined` both answer yes for a
// name found on the prototype chain, which accepted documents the interpreted
// engine rejects. Object.hasOwn would be exact but is not inlined, about 5 ns
// a key against well under 1 for `in`, so the check is split:
//   - a name on Object.prototype (and `__proto__`) is always checked with
//     hasOwnProperty; these are rare in schemas and known when compiling;
//   - any other name can only be inherited from a prototype that is not
//     Object.prototype, so an ordinary object answers with `in` and one
//     comparison of its prototype, and anything else, a class instance, a
//     null-prototype object, one from another realm, pays for hasOwnProperty.
// The prototype is read with Object.getPrototypeOf, which sees through an own
// data property named `__proto__` (the `__proto__` accessor reads that value,
// so an object given one holding Object.prototype over another prototype
// passed for an ordinary object). The object's flag reads one of its
// properties first: after that read the engine knows the object's hidden
// class and folds the call to a constant, where the call alone cost a page
// module's verdict 6 to 7 ns an object on Node 24. Whether Object.prototype lacks the name is asked
// at the call, with the name a constant (`"k" in _S`): a name put on it after
// the code was written (a polluted prototype) is inherited by every plain
// object, and the engine answers the constant test from the prototype's shape.
// `_S` is the receiver of that test (OWN_HELPER_CODE._PN). Under Bun it is
// a frozen empty object: it has no property of its own and cannot be
// given one, and its prototype is Object.prototype, so `"k" in _S` and
// `"k" in Object.prototype` are the same question, walked to the same
// properties at the moment of the test, accessors included (`in` calls none).
// Bun's JavaScriptCore does not reduce `in` when the receiver is
// Object.prototype itself, and does on the frozen object. Everywhere else,
// Safari's JavaScriptCore included (not measured there), `_S` is
// Object.prototype, the receiver the test always had, so V8 asks the object
// it asked before. The
// choice is made where the text is loaded, so a module written on one
// runtime and loaded on the other takes the receiver of the one it runs on.
const PROTO_NAMES = new Set([...Object.getOwnPropertyNames(Object.prototype), '__proto__'])
// How generated code asks whether Object.prototype lacks a name: with `in`,
// after the name is read. That holds data on Object.prototype however and
// whenever it got there, and an accessor still there after the read. It is
// not an own-property test: tests/test_prototype_ask_matrix.js lists by name
// the documents it accepts, each needing code of the caller's that runs
// during the read. Maglev, where a server's many validators run until each has
// had tens of thousands of calls, does not reduce `in`: each test is a builtin
// call, and on a set of 258 schemas that was the whole gap to 1.66.1. A read
// (`_S["k"]===undefined`) is reduced to a constant by both tiers, and was
// ruled out: it also accepts an accessor on Object.prototype that answers
// undefined to Object.prototype and a value to the document, which 2.0.0-rc.0
// and rc.1 refuse.
// Whether a compile may take Object.prototype as it is now for good: it cannot
// be extended, so a name it lacks stays absent, and the functions stay in this
// process (`local`). A written module may load where Object.prototype is open,
// and without the question it accepts an inherited name as the document's own.
const closedFor = (local) => !!local && !Object.isExtensible(Object.prototype)
// Whether Object.prototype lacks a name, as an expression.
function opLacks (ctx, keys) {
  const ks = keys.map((k) => JSON.stringify(k))
  // Object.prototype could not be extended when this verdict was compiled and
  // lacked these names then: nothing can put them on it now, so the answer is
  // a constant (ctx.opFrozen, set only for the functions the running process
  // calls; text that can be written out of it always asks, see closedFor).
  if (ctx && ctx.opFrozen && keys.every((k) => !(k in Object.prototype))) return 'true'
  return `!(${ks.map((k) => `${k} in _S`).join('||')})`
}
// Declared once per compiled function and called by name: spelled out at each
// property, the test grew a 50-property module by a tenth. Both are small
// enough for the engine to inline.
//
// The `in` stays at the call site with the key as a constant: inside a shared
// helper the key is a parameter, the engine cannot keep that `in` monomorphic,
// and reading the errors of a product document went from 3.9 to 5.8 us. The
// helper only runs once `in` has said yes, and on an ordinary object it
// answers from the prototype without looking at the key.
//
// `__proto__` is read through the accessor on Object.prototype, which Deno
// removes. There every read came back undefined, every object took the per-key
// hasOwnProperty path, and a ten-field check went from 2.5 to 40 ns. Where the
// accessor is missing the prototype comes from Object.getPrototypeOf instead,
// chosen by a constant the engine folds, so Node pays nothing for the branch.
// Each helper is hoisted only where something emitted uses it, with what it
// depends on. Hoisting all of them as one block put five declarations into
// every module that asked about presence at all, about a sixth of a small
// schema's compiled module.
const OWN_HELPER_CODE = {
  // Object.prototype and Object.getPrototypeOf, under the name the
  // shared runtime and the module writer bind them by, and `_S`, the
  // receiver of the Object.prototype test (see PROTO_NAMES). `_PN` no longer
  // chooses a read: every engine reads the prototype with
  // Object.getPrototypeOf (see PROTO_NAMES).
  _PN: 'const _PN=false;const _OP=Object.prototype;const _gp=Object.getPrototypeOf;const _S=typeof Bun>"u"?_OP:Object.freeze({});',
  _hop: 'const _hop=Object.prototype.hasOwnProperty;',
  // Not an array: `properties` and `required` apply to objects, and an
  // array given a name of its own (which JSON text cannot produce) was read
  // as an object by generated code and by no other engine. These two are the
  // slow path, reached only by a value that is not a plain object, so the
  // test costs a plain object nothing (written into every `properties`
  // guard instead, it cost a reject path 18% in its first calls).
  _h: 'function _h(o,k){return !Array.isArray(o)&&_hop.call(o,k)}',
  // The own test first: where the engine inlines this into a for...in over `o`
  // and `k` is the walk's key it answers hasOwnProperty from the walk, with no
  // call, and the prototype is never read (a closed object's walk on a
  // rejected document, 1.33 to 1.45 times 1.66.1 with the prototype first).
  // The same answer as the prototype test first: (P || !A && H) is
  // (H ? !A || P : P).
  _ok: 'function _ok(o,k){return _hop.call(o,k)?!Array.isArray(o)||_gp(o)===_OP&&!(k in _S):_gp(o)===_OP&&!(k in _S)}',
  _hall: 'function _hall(o,ks){for(let i=0;i<ks.length;i++)if(!_hop.call(o,ks[i]))return false;return true}',
  // Whether every own enumerable key of `o` is one of `K` (exactKeys).
  // Whether a name for...in met is inherited. One neither own nor inherited is
  // one a getter took off as it was read, and counts as own.
  _in: 'function _in(o,k){return !_hop.call(o,k)&&k in o}',
  _xk: 'function _xk(o,K){const ks=Object.keys(o);for(let i=0;i<ks.length;i++)if(K.indexOf(ks[i])<0)return false;return true}',
  // The own-key count of a closed object, and the walk over its keys, take
  // the form of the engine the code is generated for (targetEngine below):
  // for...in on V8, where it is the cheaper form, Object.keys on
  // JavaScriptCore, where for...in is a slow path. One form is written, so
  // neither engine pays for a branch per object.
}
const OWN_HELPER_DEPS = { _in: ['_hop'], _h: ['_hop'], _ok: ['_PN', '_hop'], _hall: ['_hop'] }
function useOwnHelper (ctx, name) {
  for (const dep of OWN_HELPER_DEPS[name] || []) useOwnHelper(ctx, dep)
  hoistOnce(ctx, '_own' + name, OWN_HELPER_CODE[name])
}
//
// Better still, the prototype is read once per object: a node that asks about
// presence declares `_pkN`, whether its value is an ordinary object, before
// anything else, and every key test in that node reads the local. A shared
// helper reading `__proto__` for each key was megamorphic, since it saw every
// object shape in the document, and cost the error path about a microsecond
// on a product document.
// Whether `v`, already known to be an object, has Object.prototype as its
// prototype. `key`, a property the code reads from `v` anyway, is read first
// so the call folds (see PROTO_NAMES).
//
// A name no object has (`"\0"`) read in its place would fold at two to four
// hidden classes too, and with 300 modules and eight shapes in one process it
// cost 40% (387 to 542 ns), so it is not done.
function protoIs (ctx, v, key) {
  useOwnHelper(ctx, '_PN')
  return `(${key !== undefined ? `(${v}[${JSON.stringify(key)}],Object.getPrototypeOf(${v}))` : `Object.getPrototypeOf(${v})`}===_OP)`
}
// The property a node reads first, for protoIs: the first one `properties`
// lists, or the first required name.
function firstKey (schema) {
  const ks = schema.properties && typeof schema.properties === 'object' ? Object.keys(schema.properties) : []
  const k = ks.length ? ks[0] : Array.isArray(schema.required) ? schema.required[0] : undefined
  return typeof k === 'string' && !PROTO_NAMES.has(k) ? k : undefined
}
// The flag withPlain declared for `v`, if any, recorded as used when read so
// withPlain can drop an unused declaration without searching the code for it.
function plainFlag (ctx, v) {
  const pk = ctx.plainOf ? ctx.plainOf.get(v) : undefined
  if (pk !== undefined) (ctx.plainUsed || (ctx.plainUsed = new Set())).add(pk)
  return pk
}
// `variable`: `key` is the name of a local holding the key, whose quotes the
// caller takes off. What it holds is known only at run time, so the question
// stays whatever the prototype.
function ownKeyExpr (ctx, v, key, variable) {
  // `variable`: `key` is the name of a variable that holds the key, and is
  // written as it is. It was written as a name, quoted, and the quotes were
  // taken off the whole text afterwards, a property of the same name in `v`
  // (`d["_uk3"]`) with them.
  if (variable) {
    const flag = plainFlag(ctx, v)
    useOwnHelper(ctx, flag !== undefined ? '_h' : '_ok')
    return flag !== undefined ? `(${flag}&&!(${key} in _S)?${key} in ${v}:_h(${v},${key}))` : `(${key} in ${v}&&_ok(${v},${key}))`
  }
  const k = JSON.stringify(key)
  const pk = plainFlag(ctx, v)
  useOwnHelper(ctx, PROTO_NAMES.has(key) || pk !== undefined ? '_h' : '_ok')
  if (PROTO_NAMES.has(key)) return `_h(${v},${k})`
  return pk !== undefined ? `(${pk}&&${opLacks(ctx, [key])}?${k} in ${v}:_h(${v},${k}))` : `(${k} in ${v}&&_ok(${v},${k}))`
}
// For a value already read as `v[key]` and found not to be undefined: whether
// it came from `v` itself. `in` is known to hold, so only the second half runs.
function ownGuard (ctx, v, key) {
  const k = JSON.stringify(key)
  const pk = plainFlag(ctx, v)
  useOwnHelper(ctx, PROTO_NAMES.has(key) || pk !== undefined ? '_h' : '_ok')
  if (PROTO_NAMES.has(key)) return `_h(${v},${k})`
  return pk !== undefined ? `(${pk}&&${opLacks(ctx, [key])}||_h(${v},${k}))` : `_ok(${v},${k})`
}
// Whether `v` has `key` the way `required` asks: an own key holding a value
// other than undefined. dependentRequired and dependentSchemas ask it of
// their trigger and of each name they require.
function presentKeyExpr (ctx, v, key) {
  return `(${v}[${JSON.stringify(key)}]!==undefined&&${ownGuard(ctx, v, key)})`
}

// Declares the per-object prototype flag for a node that asks about presence,
// and records it for the key tests emitted while the node is generated. The
// record is restored on the way out, so a nested node over the same value
// expression, an allOf branch say, cannot leave its name behind.
function withPlain (schema, v, lines, ctx, run) {
  if (typeof schema !== 'object' || schema === null ||
      !(schema.required || schema.properties || schema.dependentRequired || schema.dependentSchemas)) {
    return run()
  }
  if (!ctx.plainOf) ctx.plainOf = new Map()
  // A flag an enclosing node already declared for this same value stands:
  // the straight-line unevaluatedProperties code (inlineUnevalBlock) declares
  // one for the object and writes every branch's verdict under it, where each
  // branch used to read the prototype again.
  if (ctx.plainReuse === v && ctx.plainOf.get(v) !== undefined) return run()
  const name = '_pk' + ctx.varCounter++
  const at = lines.length
  const k0 = firstKey(schema)
  const decl = `const ${name}=typeof ${v}==='object'&&${v}!==null&&${protoIs(ctx, v, k0)}`
  lines.push(decl)
  const prev = ctx.plainOf.get(v)
  ctx.plainOf.set(v, name)
  // The key read before the prototype, for the prototype tests written under
  // this node without its flag (ownHead).
  if (!ctx.firstKeyOf) ctx.firstKeyOf = new Map()
  const prevKey = ctx.firstKeyOf.get(v)
  ctx.firstKeyOf.set(v, k0)
  try {
    return run()
  } finally {
    if (prev === undefined) ctx.plainOf.delete(v)
    else ctx.plainOf.set(v, prev)
    if (prevKey === undefined) ctx.firstKeyOf.delete(v)
    else ctx.firstKeyOf.set(v, prevKey)
    // A node whose keys are all typed never reads the flag; declaring it
    // anyway cost a strict-object check about five percent. Unused, it goes.
    // Readers record the flag through plainFlag(); searching the lines this
    // node emitted for its name instead made every ancestor scan its whole
    // subtree again, 2.2 of the 5 seconds a 7.6 MB schema took to compile.
    const used = ctx.plainUsed !== undefined && ctx.plainUsed.has(name)
    if (!used && lines[at] === decl) lines.splice(at, 1)
    else if (lines[at] === decl && lines[at + 1] === `if(typeof ${v}!=='object'||${v}===null||Array.isArray(${v}))return false`) {
      // The node's type check first, then the flag without a type test.
      lines[at] = lines[at + 1]
      // The checks of the first two properties, where required and plain, go
      // before the prototype read, which takes the second's name: of the hidden
      // classes an anyOf branch is given, only those that pass the first check
      // reach it, so the call folds (two shapes, 20 ns to 6). The first name
      // read again does not do: the engine merges the two reads.
      let to = at + 1
      let key = k0
      for (let i = at + 2; i < lines.length && to < at + 3; i++) {
        const l = lines[i]
        const typed = /^if\(typeof (.+)\["(\w+)"\]!=='(?:string|boolean)'\)return false$/.exec(l)
        if (typed && typed[1] === v && (to > at + 1 || typed[2] === k0)) {
          lines.splice(to++, 0, lines.splice(i, 1)[0])
          // The first is asked about before the second is read, which can run
          // code that takes the first off Object.prototype again.
          const q = to > at + 2 ? lines.indexOf(`if("${key}" in _S&&!_h(${v},"${key}"))return false`, to) : -1
          if (q > 0) lines.splice(to++ - 1, 0, lines.splice(q, 1)[0])
          key = typed[2]
        } else if (!/^(?:if\(!_pk\d+&&!_hall|for\(var _k in \w+\)if|if\("\w+" in _S&&!_h)\(.*\)return false$/.test(l)) break
      }
      lines[to] = `const ${name}=${protoIs(ctx, v, key)}`
    }
  }
}
// Writes an own key. A schema can name a property, a definition or even a
// keyword "__proto__", and assigning that key sets the copy's prototype
// instead: the property was gone from the copy, so a constraint on it was
// generated as nothing and accepted anything (a schema with such a property
// and a reference the resolver rewrites, 1.40.1 to 1.43.0).
function setOwn (o, k, v) {
  if (k === '__proto__') Object.defineProperty(o, k, { value: v, writable: true, enumerable: true, configurable: true })
  else o[k] = v
}

// The nodes the removeAdditional pass deletes from, when deleting them during
// the verdict gives the answer removing them first would, or null when it may
// not. It may not whenever a keyword could look at a key before it is deleted
// and pass where it would fail after: minProperties, a const or enum object
// that holds the extra key, uniqueItems over objects that differ only in one,
// a branch that requires it, a `required` naming a key the node does not
// declare. So the whole schema is held to keywords that only look at declared
// properties or at scalar values. The node set mirrors emitRemovals in
// index.js: reached through `properties` from the root, with
// additionalProperties false and at least one declared property.
const FUSED_REMOVAL_KEYS = new Set(['type', 'properties', 'required', 'additionalProperties', 'items',
  'minItems', 'maxItems', 'minLength', 'maxLength', 'pattern', 'format', 'minimum', 'maximum',
  'exclusiveMinimum', 'exclusiveMaximum', 'multipleOf', 'enum', 'const', 'title', 'description',
  '$comment', '$schema'])
function fusedRemovalNodes (root) {
  const isScalar = (x) => x === null || (typeof x !== 'object' && typeof x !== 'function')
  const safe = (node) => {
    if (typeof node === 'boolean') return true
    if (!node || typeof node !== 'object' || Array.isArray(node)) return false
    for (const k of Object.keys(node)) if (!FUSED_REMOVAL_KEYS.has(k)) return false
    if (node.enum !== undefined && !(Array.isArray(node.enum) && node.enum.every(isScalar))) return false
    if (node.const !== undefined && !isScalar(node.const)) return false
    if (node.properties !== undefined) {
      if (!node.properties || typeof node.properties !== 'object' || Array.isArray(node.properties)) return false
      for (const k of Object.keys(node.properties)) if (!safe(node.properties[k])) return false
    }
    if (node.additionalProperties === false) {
      const declared = node.properties ? Object.keys(node.properties) : []
      if (declared.length === 0) return false
      if (Array.isArray(node.required) && node.required.some((r) => !declared.includes(r))) return false
    } else if (node.additionalProperties !== undefined && node.additionalProperties !== true && !safe(node.additionalProperties)) {
      return false
    }
    if (node.items !== undefined && (Array.isArray(node.items) || !safe(node.items))) return false
    return true
  }
  if (!safe(root)) return null
  // Every closed object the removal pass reaches in the schemas safe() lets
  // through: below properties, items and an additionalProperties schema. All
  // of them are fused, or a closed one left out would reject the keys the
  // pass removes. safe() already refused a closed object with no declared
  // property.
  const nodes = new Set()
  const seen = new Set()
  const walk = (node) => {
    if (!node || typeof node !== 'object' || seen.has(node)) return
    seen.add(node)
    if (node.additionalProperties === false && node.properties && Object.keys(node.properties).length > 0) nodes.add(node)
    if (node.properties && typeof node.properties === 'object') for (const k of Object.keys(node.properties)) walk(node.properties[k])
    if (node.items && typeof node.items === 'object' && !Array.isArray(node.items)) walk(node.items)
    if (node.additionalProperties && typeof node.additionalProperties === 'object') walk(node.additionalProperties)
  }
  walk(root)
  return nodes.size > 0 ? nodes : null
}

// Check if all $dynamicRef in a target schema can be resolved via the calling schema's anchors.
function canResolveDynamicRefs(target, callingSchema, schemaMap) {
  // Collect anchors from calling schema
  const anchors = new Set()
  if (callingSchema.$dynamicAnchor) anchors.add(callingSchema.$dynamicAnchor)
  const defs = callingSchema.$defs || callingSchema.definitions
  if (defs) {
    for (const def of Object.values(defs)) {
      if (def && typeof def === 'object' && def.$dynamicAnchor) anchors.add(def.$dynamicAnchor)
    }
  }
  // Also collect from schemaMap
  if (schemaMap) {
    for (const ext of schemaMap.values()) {
      if (ext && typeof ext === 'object' && ext.$dynamicAnchor) anchors.add(ext.$dynamicAnchor)
    }
  }
  // Find all $dynamicRef in target
  const refs = []
  const findDynRefs = (s) => {
    if (typeof s !== 'object' || s === null) return
    // A string: under `properties` the same key is a property's name.
    if (typeof s.$dynamicRef === 'string') {
      const name = s.$dynamicRef.startsWith('#') ? s.$dynamicRef.slice(1) : s.$dynamicRef
      refs.push(name)
    }
    for (const v of Object.values(s)) {
      if (Array.isArray(v)) v.forEach(findDynRefs)
      else if (typeof v === 'object' && v !== null) findDynRefs(v)
    }
  }
  findDynRefs(target)
  return refs.every(r => anchors.has(r))
}

// Returns true if any sub-schema below the root declares a non-fragment $id,
// i.e. opens a new base-URI scope. Fragment-only ids ('#name') are draft-07
// anchors, not scope changes.
function hasNestedIdScope(node, isRoot = true) {
  if (typeof node !== 'object' || node === null) return false
  if (!isRoot && typeof node.$id === 'string' && !node.$id.startsWith('#')) return true
  for (const val of Object.values(node)) {
    if (typeof val !== 'object' || val === null) continue
    if (Array.isArray(val)) {
      for (const item of val) { if (hasNestedIdScope(item, false)) return true }
    } else if (hasNestedIdScope(val, false)) {
      return true
    }
  }
  return false
}

// Recursively check if a schema can be safely compiled to JS codegen.
// Returns false if any sub-schema contains features codegen gets wrong.
// Names of the defs that sit on a $ref cycle among defs. Such a def compiles
// as a named function rather than being inlined, so recursion terminates in
// the generated code the same way `$ref: "#"` does at the root. A plain
// cross-reference (A -> B where B does not refer back) is not on a cycle and
// still inlines.
// Data can point back at itself, and a schema that references itself would
// then recurse until the stack runs out. Validation runs in two passes: the
// fast one counts depth and gives up past CYCLE_DEPTH, the second re-runs with
// a set of the values currently under check, where a value met twice is a
// fixed point and counts as satisfied. That is what the interpreted engine
// does, so both engines answer the same on cyclic input. Legitimate documents
// never reach the threshold, so they only pay the counter.
// Raised by a generator that meets a construct it cannot express. The entry
// point turns it into a decline, so the caller falls back to an engine that
// can. Emitting nothing would mean "everything is valid", which is the failure
// mode this project has shipped three times in $ref handling; declining is the
// only safe way out.
const DECLINE = Symbol('ata.decline')

// How much source the verdict generator may hoist before it hands the schema to
// the interpreted engine. Across the 977 SchemaStore schemas the median emits
// 11 KB and the largest ordinary one, SARIF, 3.4 MB; Kestra's emitted 75 MB and
// took 7.3 seconds and 1.6 GB before its first answer, which the interpreted
// engine gives in about 0.4 seconds.
const CODE_BUDGET = 16 * 1024 * 1024
let codeBudget = CODE_BUDGET
function hoist (ctx, code) {
  ctx.preamble.push(code)
  ctx.preambleChars = (ctx.preambleChars || 0) + code.length
  if (ctx.preambleChars > codeBudget) throw DECLINE
}
// For tests: a budget small enough to reach with a schema that fits in a test.
function _setCodeBudget (n) { codeBudget = n === undefined ? CODE_BUDGET : n }

// The error and combined generators compile the subschemas of not, if, contains
// and their anyOf/oneOf closures with the boolean generator. That generator
// follows a reference back to the root with `_validate` and a reference cycle
// with a named function in its preamble, and neither exists inside the other
// two generators' functions: the first threw a ReferenceError on the first
// document that reached it, and the second cut the cycle, so the reference
// checked nothing. While `nestedBoolean` is set, genCode declines at those
// points instead, and the caller's generator declines the schema.
// A property whose subschema is large becomes a function of its own in the
// preamble, called where the property is checked, instead of its code inline.
// V8 does not optimize a function past its bytecode budget (about 60 KB), and
// a configuration schema of a few hundred properties compiled to one function
// of a megabyte or more that ran in the interpreter for its whole life: on a
// 167 KB schema the verdict took 407 us where the same checks in functions of
// their own take 40. The threshold is on the schema's own size, which is
// known before any code is written, so nothing is generated twice. A
// property moves out on its own only when its schema is plainly large; the
// usual case is the budget: once a function holds SPLIT_FN_BUDGET bytes of
// inline code, every property past SPLIT_PROP_SMALL moves out, so a schema
// of many middling properties splits after its first functions' worth and a
// small or medium one, whose whole program fits the budget, never does and
// pays no call.
const SPLIT_PROP_SCHEMA = 2000
const SPLIT_PROP_SMALL = 220
const SPLIT_FN_BUDGET = 24 * 1024
// In the verdict `ata build` writes (opts.cheapFirst, from lib/aot-impl.js),
// a property whose schema only tests the value's type or a bound, listed
// after one with a nested object, an array, a reference, a format or a
// pattern, is checked first: a list response whose last scalar is wrong was
// rejected after every element of its list had been checked. The costly
// properties keep the schema's order, and so does every list where no cheap
// property follows a costly one. The verdict is a conjunction, so the order
// changes no answer. The runtime Validator keeps the schema's order: the
// order slowed the first calls of validators it did not reorder (Sparkplug),
// and a written module's text never runs in that window. The error
// generators keep the schema's order everywhere.
const CHEAP_KEYWORDS = new Set(['type', 'const', 'enum', 'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'minLength', 'maxLength', 'title', 'description', '$comment', 'default', 'examples', 'deprecated', 'readOnly', 'writeOnly'])
function cheapSchema (s) {
  if (typeof s === 'boolean') return true
  if (s === null || typeof s !== 'object' || Array.isArray(s)) return false
  for (const k of Object.keys(s)) {
    if (!CHEAP_KEYWORDS.has(k)) return false
    const x = s[k]
    if (k === 'type' && (x === 'object' || x === 'array' || (Array.isArray(x) && (x.includes('object') || x.includes('array'))))) return false
    if (k === 'const' && x !== null && typeof x === 'object') return false
    if (k === 'enum' && (!Array.isArray(x) || x.length > 8 || x.some((e) => e !== null && typeof e === 'object'))) return false
  }
  return true
}
function cheapFirst (entries, ctx) {
  if (!ctx.cheapFirst || entries.length < 2) return entries
  let costly = false, late = false
  const cheap = entries.map((e) => cheapSchema(e[1]))
  for (const c of cheap) { if (!c) costly = true; else if (costly) { late = true; break } }
  if (!late) return entries
  const front = [], back = []
  for (let i = 0; i < entries.length; i++) (cheap[i] ? front : back).push(entries[i])
  return front.concat(back)
}
function propSchemaSize (prop) {
  try { return JSON.stringify(prop).length } catch { return 0 }
}
function propFnCandidate (prop, ctx) {
  if (!ctx.preamble || ctx.nestedBoolean || ctx.condDepth) return false
  if (!prop || typeof prop !== 'object' || Array.isArray(prop)) return false
  if (closedWalkNode(prop) || (ctx.inlineParts && ctx.inlineParts.has(prop))) return true
  const size = propSchemaSize(prop) + refTargetSize(prop, ctx)
  return size >= SPLIT_PROP_SCHEMA || ((ctx.fnBytes || 0) > SPLIT_FN_BUDGET && size >= SPLIT_PROP_SMALL)
}
// A property that is a local reference is written as its definition, so on
// the verdict's last pass (ctx.refSized, see compileToJSCodegen) its size for
// the rule above is the definition's.
function refTargetSize (prop, ctx) {
  if (!ctx.refSized || typeof prop.$ref !== 'string' || !ctx.rootDefs) return 0
  const m = /^#\/(?:\$defs|definitions)\/([^/]+)$/.exec(prop.$ref)
  const t = m && defOf(ctx.rootDefs, m[1])
  return t && typeof t === 'object' ? propSchemaSize(t) : 0
}
// A closed object whose names are all required, on V8, is a function of its
// own: its key walk (exactKeys) would take its parent past the bytecode size
// V8 inlines (460 bytes), as it did a seven-name object holding one of three.
function closedWalkNode (prop) {
  if (TARGET_ENGINE !== 'v8') return false
  if (prop.additionalProperties !== false || prop.patternProperties || !prop.properties || typeof prop.properties !== 'object' || !Array.isArray(prop.required)) return false
  if (prop.$ref || prop.$dynamicRef || prop.$recursiveRef) return false
  const keys = Object.keys(prop.properties)
  if (keys.length === 0) return false
  const req = new Set(prop.required)
  return keys.every((k) => req.has(k))
}
// V8 puts a function into its caller only up to 460 bytes of bytecode, and at
// most 920 in one caller. A verdict of seven names holding an object of three
// is past the first, so each call of it was a real call: 5.4 against 3.7 ns on
// Node 24 with the inner object in a function of its own, the same checks in
// both. `inlineParts` picks the objects to move: from a root past the limit,
// direct object properties, largest first, until what is left fits. A schema
// that cannot be brought under both limits, or that holds a keyword without a
// cost here (its sum is NaN), is written as before.
//
// Bytes of bytecode a type or a keyword takes, from --print-bytecode on Node
// 24. A required read adds 27, the question to Object.prototype after it.
const PART_COST = { __proto__: null, object: 75, number: 25, integer: 25, string: 12, boolean: 12, enum: 24, minimum: 8, maximum: 8, minLength: 30, maxLength: 30, format: 18, pattern: 18, type: 0, required: 0, properties: 0, title: 0, description: 0, default: 0, $schema: 0 }
function partCost (node) {
  let n = PART_COST[node && node.type]
  for (const k in node) n += k === 'additionalProperties' && node[k] === false ? 60 : PART_COST[k]
  if (n > 0 && node.properties) for (const p of Object.values(node.properties)) n += 27 + partCost(p)
  return n
}
function inlineParts (root) {
  let left = partCost(root)
  if (TARGET_ENGINE !== 'v8' || !(left > 460 && left <= 920)) return null
  const parts = new Set()
  for (const [n, p] of Object.values(root.properties || {}).map((p) => [partCost(p), p]).sort((x, y) => y[0] - x[0])) {
    if (left <= 460 || n > 460) break
    if (p.type === 'object') { parts.add(p); left -= n - 12 }
  }
  return left <= 460 ? parts : null
}
// Generated over its own `d`, the way a shared definition is (see the $ref
// case in genCodeNode): the deferred checks belong to this body, and the
// plain-object reuse state must not leak in or out. Null means "write it
// inline after all": an empty body (the inline path then asserts it the
// usual way) or one that calls the recursive entry, which is out of scope
// in the preamble.
// Generates a body that will become a function of its own in the preamble.
// The ordinary-object flags withPlain declared belong to the function being
// written now and are out of scope there; a hoisted body takes the same
// parameter names (`d`, `_av`, `_ov`) and would otherwise read a flag the
// enclosing node declared for a value of that name.
function genIsolated (ctx, run) {
  const outerPlain = ctx.plainOf
  ctx.plainOf = undefined
  try { return run() } finally { ctx.plainOf = outerPlain }
}

// One property's code over `pv`, isolated as emitPropFn's body is (its own
// deferred checks, no plain-object flags from outside), so the text can be
// placed in either form or become a function. Null when it checks nothing.
const PROP_TEXT_INLINE = 240
function genPropText (prop, pv, ctx) {
  const bodyLines = []
  const outerDeferred = ctx.deferredChecks
  ctx.deferredChecks = null
  const outerReuse = ctx.plainReuse
  ctx.plainReuse = undefined
  try {
    genIsolated(ctx, () => {
      const combined = tryGenCombined(prop, pv, ctx)
      if (combined) bodyLines.push(combined)
      else genCode(prop, pv, bodyLines, ctx)
    })
  } finally { ctx.plainReuse = outerReuse }
  if (ctx.deferredChecks) for (const dc of ctx.deferredChecks) bodyLines.push(dc)
  ctx.deferredChecks = outerDeferred
  return bodyLines.length === 0 ? null : bodyLines.join('\n')
}
function emitPropFn (prop, ctx) {
  const bodyLines = []
  const outerDeferred = ctx.deferredChecks
  ctx.deferredChecks = null
  const outerReuse = ctx.plainReuse
  ctx.plainReuse = undefined
  const outerBytes = ctx.fnBytes
  ctx.fnBytes = 0
  // In the preamble, where the entry is not in scope: a `$ref: "#"` inside
  // reaches the root through the forwarder, as in a definition's function.
  ctx.inDefFn = (ctx.inDefFn || 0) + 1
  try { genIsolated(ctx, () => genCode(prop, 'd', bodyLines, ctx)) } finally { ctx.plainReuse = outerReuse; ctx.fnBytes = outerBytes; ctx.inDefFn-- }
  if (ctx.deferredChecks) for (const dc of ctx.deferredChecks) bodyLines.push(dc)
  ctx.deferredChecks = outerDeferred
  if (bodyLines.length === 0 || bodyLines.some((l) => /\b_validate\b/.test(l))) return null
  const fnName = '_pf' + (ctx.propFns = (ctx.propFns || 0) + 1)
  hoist(ctx, `function ${fnName}(d){${bodyLines.join('\n  ')}\n  return true}`)
  return fnName
}
// An array's item schema that gets two item functions (see the items case in
// genCodeNode): an object of many optional properties and nothing else that
// reads keys. 32 or more optional properties, no names on Object.prototype
// (the key loop reads `v[k]`, which for `__proto__` is not the data), and no
// keyword that needs every key or the evaluated set.
const KEY_LOOP_MIN = 32
const KEY_LOOP_KEYS = new Set(['type', 'properties', 'required', 'title', 'description', '$comment', 'examples', 'default', 'deprecated', 'readOnly', 'writeOnly'])
function keyLoopEligible (item) {
  if (item === null || typeof item !== 'object' || Array.isArray(item) || item.type !== 'object') return false
  const props = item.properties
  if (props === null || typeof props !== 'object' || Array.isArray(props)) return false
  for (const k of Object.keys(item)) if (!KEY_LOOP_KEYS.has(k)) return false
  const req = new Set(Array.isArray(item.required) ? item.required : [])
  let optional = 0
  for (const k of Object.keys(props)) {
    if (PROTO_NAMES.has(k) || k === '__proto__') return false
    if (!req.has(k)) optional++
  }
  return optional >= KEY_LOOP_MIN
}
// Any object node with this many optional properties checks them from the
// object's own keys, one switch per key, instead of reading each by name:
// a read of an absent name costs about 45 ns once the documents come in many
// shapes (cypress' configuration, 49 properties, took 2.2 us a document).
const NODE_KEY_LOOP_MIN = 32
// The loop form repeats the properties' code once more, so a node whose
// checks run past this keeps the named reads alone: the verdict's source
// stays within the size the shared definitions hold it to.
const KEY_LOOP_TEXT_MAX = 16 * 1024
// All key loops of one compile together: once they hold this much, later
// nodes keep the named reads and write no loop text at all. Without it a
// definition expanded at many sites wrote a loop at each (krakend, 216 KB,
// its first validate 49 to 65 ms).
const KEY_LOOP_BUDGET = 16 * 1024
// A sample's own names, recorded in `s` until there are more than four: the
// count past which V8's named reads go megamorphic and stay that way. Samples
// are taken at calls 32, 64, 128 and so on: one every 32 calls cost a
// document of 30 keys a third of its check (coffeelint 38 to 62 ns).
const KSHAPE_HELPER = 'function _kshape(d,s){const k=Object.getOwnPropertyNames(d).join(\'\\0\');if(s.indexOf(k)<0)s.push(k);return s.length>4}'
function nodeKeyLoop (schema, requiredSet) {
  if (schema.unevaluatedProperties !== undefined) return false
  let optional = 0
  for (const k of Object.keys(schema.properties)) {
    if (PROTO_NAMES.has(k) || k === '__proto__' || k === 'length' || /^(?:0|[1-9][0-9]*)$/.test(k)) return false
    if (!requiredSet.has(k)) optional++
  }
  return optional >= NODE_KEY_LOOP_MIN
}
// Whether two values list the same keys in the same order, which objects of
// one shape do. Anything that is not two objects counts as alike.
const SAME_KEYS_HELPER = 'function _sameKeys(a,b){if(a===null||b===null||typeof a!==\'object\'||typeof b!==\'object\')return true;const ka=[];for(const k in a)ka.push(k);let i=0;for(const k in b){if(ka[i++]!==k)return false}return i===ka.length}'
// One item function: the schema's ordinary code, or (keyLoop) the same with
// its optional properties checked from the item's own keys. Null when either
// cannot be written as a function of its own.
function emitItemFn (item, ctx, keyLoop) {
  if (!ctx.preamble) return null
  const bodyLines = []
  const outerDeferred = ctx.deferredChecks
  ctx.deferredChecks = null
  const outerReuse = ctx.plainReuse
  ctx.plainReuse = undefined
  const outerBytes = ctx.fnBytes
  ctx.fnBytes = 0
  const outerNode = ctx.keyLoopNode
  ctx.keyLoopNode = keyLoop ? item : null
  try { genIsolated(ctx, () => genCode(item, 'd', bodyLines, ctx)) } finally { ctx.plainReuse = outerReuse; ctx.fnBytes = outerBytes; ctx.keyLoopNode = outerNode }
  if (ctx.deferredChecks) for (const dc of ctx.deferredChecks) bodyLines.push(dc)
  ctx.deferredChecks = outerDeferred
  if (bodyLines.length === 0 || bodyLines.some((l) => /\b_validate\b/.test(l))) return null
  const fnName = '_it' + (ctx.itemFns = (ctx.itemFns || 0) + 1)
  hoist(ctx, `function ${fnName}(d){${bodyLines.join('\n  ')}\n  return true}`)
  return fnName
}
function countInline (lines, from, ctx) {
  let n = 0
  for (let i = from; i < lines.length; i++) n += lines[i].length
  ctx.fnBytes = (ctx.fnBytes || 0) + n
}

function nestedGenCode(schema, v, lines, ctx) {
  ctx.nestedBoolean = (ctx.nestedBoolean || 0) + 1
  const before = lines.length
  try {
    genCode(schema, v, lines, ctx)
  } finally {
    ctx.nestedBoolean--
  }
  assertEmitted(schema, lines.length - before, false)
}

// Silent acceptance is the failure this generator must never produce, and
// its usual shape is a subschema that constrains something for which no line
// was written: the caller then reads "no lines" as "holds". That has happened
// through a dropped deferred check, a reference expanded to nothing, and a
// generator that returned early. So every place that turns a subschema into
// lines asserts that a schema with a validating keyword produced at least one,
// and declines otherwise, which routes the schema to the interpreted engine.
// `format` is left out (not asserted under every option), and so is `type`
// when the caller already knows the type (`ignoreType`). Unknown keywords do
// not count: validators ignore them.
const HC_SUBSCHEMA_KEYS = ['additionalProperties', 'items', 'unevaluatedProperties', 'unevaluatedItems', 'additionalItems', 'propertyNames', 'contains', 'not']
const HC_SUBSCHEMA_MAPS = ['properties', 'patternProperties', 'dependentSchemas']
const HC_SUBSCHEMA_LISTS = ['allOf', 'anyOf', 'oneOf', 'prefixItems']
const HC_ALWAYS = new Set(['enum', 'const', 'multipleOf', 'maximum', 'exclusiveMaximum', 'minimum', 'exclusiveMinimum', 'maxLength', 'pattern', 'maxItems', 'maxProperties', '$ref', '$dynamicRef', '$recursiveRef'])
function hasConstraints (sub, ignoreType) {
  if (sub === false) return true
  if (sub === true || sub === null || typeof sub !== 'object' || Array.isArray(sub)) return false
  for (const k of Object.keys(sub)) {
    const v = sub[k]
    if (HC_ALWAYS.has(k)) return true
    if (k === 'type') { if (!ignoreType) return true; continue }
    if (k === 'required' || k === 'dependentRequired') { if (Array.isArray(v) ? v.length > 0 : (v && typeof v === 'object' && Object.values(v).some((a) => Array.isArray(a) && a.length))) return true; continue }
    if (k === 'dependencies') { if (v && typeof v === 'object' && Object.values(v).some((a) => Array.isArray(a) ? a.length > 0 : hasConstraints(a, false))) return true; continue }
    if (k === 'uniqueItems') { if (v) return true; continue }
    if (k === 'minItems' || k === 'minProperties' || k === 'minLength' || k === 'minContains') { if (v > 0 && (k !== 'minContains' || sub.contains !== undefined)) return true; continue }
    if (k === 'maxContains') { if (sub.contains !== undefined) return true; continue }
    if (k === 'if') { if ((sub.then !== undefined && hasConstraints(sub.then, false)) || (sub.else !== undefined && hasConstraints(sub.else, false))) return true; continue }
    // Read only beside an `items` list, which it continues.
    if (k === 'additionalItems' && !Array.isArray(sub.items)) continue
    if (HC_SUBSCHEMA_KEYS.includes(k)) { if (hasConstraints(v, false)) return true; continue }
    if (HC_SUBSCHEMA_MAPS.includes(k)) { if (v && typeof v === 'object' && Object.values(v).some((x) => hasConstraints(x, false))) return true; continue }
    if (HC_SUBSCHEMA_LISTS.includes(k)) { if (Array.isArray(v) && v.some((x) => hasConstraints(x, false))) return true; continue }
    if (k === 'items' && Array.isArray(v)) { if (v.some((x) => hasConstraints(x, false))) return true; continue }
  }
  return false
}
function assertEmitted (sub, emitted, ignoreType) {
  if (emitted === 0 && hasConstraints(sub, ignoreType)) throw DECLINE
}

const CYCLE_DEPTH = 512

// Declarations the guarded functions close over. Emitted once, ahead of them.
function emitGuardState () {
  return 'const _CYC={};const _stk=new Set();let _sd=0,_sg=false\n  '
}

// Wraps a self-recursive root: `name` is the guarded entry, `name`_b the body.
function emitRootGuard (name, args, onRepeat) {
  const call = `${name}_b(${args})`
  return (
    `function ${name}(${args}){\n  ` +
    `if(_sg){if(typeof d!=='object'||d===null)return ${call};if(_stk.has(d))return ${onRepeat};_stk.add(d);try{return ${call}}finally{_stk.delete(d)}}\n  ` +
    `if(++_sd>${CYCLE_DEPTH})throw _CYC\n  const _r=${call}\n  _sd--\n  return _r\n  }\n  `
  )
}

// Runs `attempt`, and on the depth signal runs it again under the guard.
// `reset` clears anything the abandoned pass left behind.
function emitGuardedRun (attempt, reset, defSets) {
  const clears = ['_stk.clear()'].concat(defSets.map((n) => `${n}_s.clear()`)).join(';')
  return (
    `_sd=0\n  try{${attempt}}catch(_err){\n  ` +
    `if(_err!==_CYC)throw _err\n  ` +
    `${reset}_sg=true;${clears}\n  ` +
    `try{${attempt}}finally{_sg=false}\n  }\n  `
  )
}

// Definitions referenced from more than one place whose body is large enough
// that repeating its error code at every reference costs more than a call.
function sharedDefNames (root, defs) {
  const out = new Set()
  if (!defs || typeof defs !== 'object') return out
  const counts = new Map()
  const seen = new WeakSet()
  const walk = (node) => {
    if (node === null || typeof node !== 'object' || seen.has(node)) return
    seen.add(node)
    if (typeof node.$ref === 'string') {
      const m = /^#\/(?:\$defs|definitions)\/([^/]+)$/.exec(node.$ref)
      if (m) counts.set(m[1], (counts.get(m[1]) || 0) + 1)
    }
    for (const v of Object.values(node)) walk(v)
  }
  walk(root)
  for (const [name, n] of counts) {
    const def = defs[name]
    if (n >= 2 && def && typeof def === 'object' && JSON.stringify(def).length >= SHARED_DEF_MIN_CHARS) out.add(name)
  }
  // A definition small as written can still be large once its references
  // are followed: one that applies the next one twice, layer after layer, is
  // 2^n expanded. The $dynamicRef unrolling makes exactly that, and hands
  // the same copy to both places, so the count above (by node, from the
  // schema as given, whose references name the original definitions) saw
  // none of it, and sixteen layers came to a verdict function too large for
  // the stack. Here references are counted at every place they are reached
  // from in the definitions the generators read, and a definition applied
  // twice whose expansion passes SHARED_DEF_EXPANDED_MIN is shared as well.
  // The bound is high so ordinary definitions stay inline: at 256 KB the set
  // is unchanged on every SchemaStore schema (at 8 KB six changed, and
  // web-types measured about 3% slower).
  const edges = new Map()
  const seen2 = new WeakSet()
  const walk2 = (node) => {
    if (node === null || typeof node !== 'object') return
    if (typeof node.$ref === 'string') {
      const m = /^#\/(?:\$defs|definitions)\/([^/]+)$/.exec(node.$ref)
      if (m) edges.set(m[1], (edges.get(m[1]) || 0) + 1)
    }
    if (seen2.has(node)) return
    seen2.add(node)
    for (const v of Object.values(node)) walk2(v)
  }
  walk2(defs)
  for (const [name, n] of edges) {
    if (n < 2 || out.has(name)) continue
    const def = defs[name]
    if (def && typeof def === 'object' && expandedChars(def, SHARED_DEF_EXPANDED_MIN, defs) >= SHARED_DEF_EXPANDED_MIN) out.add(name)
  }
  return out
}
// Raising this to inline small definitions at every site was measured and
// rejected: SchemaStore's detekt applies one 200-character rule definition
// at 293 sites, and inlining it took the verdict from 5287 ns to 452 but the
// standalone module from 168 KB to 1692 KB and its compile to 33 ms. The
// slowness of the shared function is megamorphic property reads (474 objects
// of 72 shapes through one function); a for-in body for the shared function
// was tried too and gave 1.5x, not enough to carry its complexity. Left as a
// known trade: on that shape the shared function costs 27 ns a call.
const SHARED_DEF_MIN_CHARS = 120
const SHARED_DEF_EXPANDED_MIN = 256 * 1024

// A small definition applied at many places is called with objects of many
// shapes, one or two per place, and V8 gives a function's property reads up
// to four shapes before it falls back to a generic lookup several times
// slower: SchemaStore's detekt sends 72 shapes through one four-property rule
// definition. Such a definition is emitted as several functions with the same
// body, each serving at most SITES_PER_COPY references, so every copy stays
// within four shapes. Only small bodies are copied, so the source grows by a
// bounded amount; a large or rarely referenced definition keeps one function.
const SITES_PER_COPY = 4
const COPY_MIN_SITES = 16
const COPY_MAX_BODY = 1500
function sharedDefCopy (ctx, defName, fnName) {
  const body = ctx.sharedDefBody && ctx.sharedDefBody.get(fnName)
  if (body === undefined || body.length > COPY_MAX_BODY) return fnName
  // Only a definition that reads properties gains: a string, a number or a
  // wrapper around another reference has no shapes to keep apart, and more
  // copies only mean more functions to warm up.
  const def = ctx.rootDefs && ctx.rootDefs[defName]
  if (def === null || typeof def !== 'object' || typeof def.properties !== 'object' || def.properties === null) return fnName
  if (!ctx.sharedDefSites) ctx.sharedDefSites = new Map()
  if (ctx.sharedDefSiteCounts === undefined) ctx.sharedDefSiteCounts = refCounts(ctx.rootSchema)
  if ((ctx.sharedDefSiteCounts.get(defName) || 0) < COPY_MIN_SITES) return fnName
  const site = ctx.sharedDefSites.get(fnName) || 0
  ctx.sharedDefSites.set(fnName, site + 1)
  const copy = Math.floor(site / SITES_PER_COPY)
  if (copy === 0) return fnName
  const name = `${fnName}_c${copy}`
  if (site % SITES_PER_COPY === 0) hoist(ctx, `function ${name}(d){${body}\n  return true}`)
  return name
}

// How many `$ref`s name each local definition, by name.
function refCounts (root) {
  const counts = new Map()
  const seen = new WeakSet()
  const walk = (node) => {
    if (node === null || typeof node !== 'object' || seen.has(node)) return
    seen.add(node)
    if (typeof node.$ref === 'string') {
      const m = /^#\/(?:\$defs|definitions)\/([^/]+)$/.exec(node.$ref)
      if (m) counts.set(m[1], (counts.get(m[1]) || 0) + 1)
    }
    for (const v of Object.values(node)) walk(v)
  }
  walk(root)
  return counts
}

function cyclicDefNames (defs) {
  const out = new Set()
  if (!defs || typeof defs !== 'object') return out
  const defNames = new Set(Object.keys(defs))
  const defRefs = {}
  for (const [name, def] of Object.entries(defs)) {
    const refs = []
    const seen = new WeakSet()
    const collectRefs = (node) => {
      if (typeof node !== 'object' || node === null) return
      if (seen.has(node)) return
      seen.add(node)
      if (node.$ref) {
        const m = /^#\/(?:\$defs|definitions)\/([^/]+)$/.exec(node.$ref)
        if (m && defNames.has(m[1])) refs.push(m[1])
      }
      for (const val of Object.values(node)) {
        if (typeof val === 'object' && val !== null) {
          if (Array.isArray(val)) { for (const item of val) collectRefs(item) } else collectRefs(val)
        }
      }
    }
    collectRefs(def)
    defRefs[name] = refs
  }
  const visited = new Set()
  const inStack = []
  const dfs = (node) => {
    const at = inStack.indexOf(node)
    if (at !== -1) { for (let i = at; i < inStack.length; i++) out.add(inStack[i]); return }
    if (visited.has(node)) return
    visited.add(node)
    inStack.push(node)
    for (const neighbor of (defRefs[node] || [])) dfs(neighbor)
    inStack.pop()
  }
  for (const name of Object.keys(defRefs)) dfs(name)
  return out
}

// Keys beside a $ref that change nothing about validation: schema organization,
// the annotation vocabulary, and the annotation keys editors read.
const REF_NEUTRAL_SIBLINGS = new Set([
  '$ref', '$defs', 'definitions', '$schema', '$id', '$dynamicAnchor', '$anchor', '$comment',
  'title', 'description', 'default', 'examples', 'deprecated', 'readOnly', 'writeOnly',
  'markdownDescription', 'deprecationMessage', 'markdownDeprecationMessage', 'enumDescriptions',
  'markdownEnumDescriptions', 'defaultSnippets', 'doNotSuggest', 'suggestSortText',
])

// Follows a definition that is a local $ref to another definition until it
// reaches one that is not. False for a chain that loops, and for one whose
// next hop is not a definition in this document; codegenSafe decides whether
// a non-local reference resolves.
function aliasChainEnds(def, defs) {
  const seen = new Set()
  let node = def
  while (node && typeof node === 'object' && typeof node.$ref === 'string') {
    const m = node.$ref.match(/^#\/(?:\$defs|definitions)\/([^/]+)$/)
    if (!m) return !node.$ref.startsWith('#/')
    const name = m[1].replace(/~1/g, '/').replace(/~0/g, '~')
    if (seen.has(name)) return false
    seen.add(name)
    node = defOf(defs, name)
    if (node === undefined) return false
  }
  return true
}

// When the properties a schema evaluates depend on which subschemas pass,
// genUnevaluatedPropertiesNode picks one of a few runtime models: if/then/else,
// one anyOf or oneOf, dependentSchemas, or patterns (root, allOf and a lone
// if). Each model reads only the keywords it was written for. A schema whose
// evaluated set comes from anything else was compiled with that part ignored,
// and a lone `if` with properties emitted no check at all, which accepted every
// object. This says whether the model the emitter will pick covers every
// source of evaluated properties the schema has; when it does not, the
// schema is not generated and the interpreter answers.
function unevalPropsModeled(schema, schemaMap) {
  const own = { ...schema }
  delete own.$defs
  delete own.definitions
  if (/"\$(?:ref|dynamicRef|recursiveRef)"/.test(JSON.stringify(own))) return false
  // A subschema whose evaluated names are a fixed list, which is all the
  // branch, dependentSchemas and if/then/else models can represent.
  const fixed = (s) => {
    if (typeof s === 'boolean') return true
    if (typeof s !== 'object' || s === null) return false
    const r = collectEvaluated(s, schemaMap)
    const j = JSON.stringify(s)
    return !r.dynamic && !r.allProps && !j.includes('"patternProperties"') && !j.includes('"unevaluatedProperties"')
  }
  const allOf = Array.isArray(schema.allOf) ? schema.allOf : []
  for (const sub of allOf) {
    if (typeof sub === 'boolean') continue
    if (typeof sub !== 'object' || sub === null) return false
    const r = collectEvaluated(sub, schemaMap)
    if (r.dynamic || r.allProps) return false
    const rest = { ...sub }
    delete rest.patternProperties
    const j = JSON.stringify(rest)
    if (j.includes('"patternProperties"') || j.includes('"unevaluatedProperties"')) return false
  }
  const patterns = !!schema.patternProperties || allOf.some((s) => s && typeof s === 'object' && s.patternProperties)
  const branch = schema.anyOf || schema.oneOf
  if (schema.anyOf && schema.oneOf) return false
  const hasIf = schema.if !== undefined
  const hasTE = schema.then !== undefined || schema.else !== undefined
  const dep = schema.dependentSchemas
  if (schema.unevaluatedProperties !== false) {
    // The schema-valued model reads the fixed names and one branch keyword.
    if (hasIf || hasTE || dep || patterns) return false
    return !branch || branch.every(fixed)
  }
  if (hasIf && hasTE && !branch && !schema.patternProperties && !dep) {
    if (patterns) return false
    if (!fixed(schema.if) || (schema.then !== undefined && !fixed(schema.then)) || (schema.else !== undefined && !fixed(schema.else))) return false
    // The model credits the if's own `properties` names, and only those.
    const ifNames = typeof schema.if === 'object' ? collectEvaluated(schema.if, schemaMap).props : []
    const declared = typeof schema.if === 'object' && schema.if.properties ? Object.keys(schema.if.properties) : []
    return ifNames.length === declared.length && ifNames.every((k) => declared.includes(k))
  }
  if (branch) return !hasIf && !hasTE && !dep && !patterns && branch.every(fixed)
  if (dep) return !hasIf && !hasTE && !patterns && Object.values(dep).every(fixed)
  if (hasTE) return false
  if (hasIf) {
    // A lone if contributes through its top-level patternProperties only.
    if (typeof schema.if === 'boolean') return true
    if (typeof schema.if !== 'object' || schema.if === null) return false
    const r = collectEvaluated(schema.if, schemaMap)
    if (r.dynamic || r.allProps || r.props.length) return false
    const rest = { ...schema.if }
    delete rest.patternProperties
    const j = JSON.stringify(rest)
    if (j.includes('"patternProperties"') || j.includes('"unevaluatedProperties"')) return false
  }
  return true
}

// Every `$ref` string under a node, once per node.
const _refStrings = new WeakMap()
function refStringsOf(node) {
  let set = _refStrings.get(node)
  if (set !== undefined) return set
  set = new Set()
  const seen = new Set()
  const walk = (n) => {
    if (n === null || typeof n !== 'object' || seen.has(n)) return
    seen.add(n)
    if (Array.isArray(n)) { for (const x of n) walk(x); return }
    if (typeof n.$ref === 'string') set.add(n.$ref)
    for (const k of Object.keys(n)) if (k !== 'enum' && k !== 'const' && k !== 'default' && k !== 'examples') walk(n[k])
  }
  walk(node)
  _refStrings.set(node, set)
  return set
}

// The keywords whose values the generators write into source as numbers. A
// value that is not a finite number is not written at all: the gate hands
// the schema to the interpreted engine. Written as it came, a string value
// was source, so `minimum: '0||(process.exitCode=7)'` ran.
const NUMERIC_KEYWORDS = ['minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'multipleOf', 'minLength', 'maxLength', 'minItems', 'maxItems', 'minProperties', 'maxProperties', 'minContains', 'maxContains']
const NUMERIC_KEYWORD_SET = new Set(NUMERIC_KEYWORDS)
// By the node's own keys, usually a handful, rather than thirteen lookups
// that mostly miss: the lookups cost a schema compile about 2%.
function hasNonNumericBound (node) {
  for (const k in node) {
    if (!NUMERIC_KEYWORD_SET.has(k)) continue
    const v = node[k]
    // v - v is 0 for a finite number and NaN for NaN and the infinities.
    if (v !== undefined && (typeof v !== 'number' || v - v !== 0)) return true
  }
  return false
}
// A constant (`const`, `enum`) is written into source as JSON, which has no
// spelling for a number that is not finite. A schema given as an object can
// hold one; it goes to the interpreted engine. Deeper than 64 levels counts as
// holding one, so a cyclic constant declines too.
function nonFinite (v, depth) {
  if (typeof v === 'number') return v - v !== 0
  if (v === null || typeof v !== 'object') return false
  if (depth > 64) return true
  for (const k in v) if (nonFinite(v[k], depth + 1)) return true
  return false
}
function hasNonFiniteConstant (node) {
  return (node.const !== undefined && nonFinite(node.const, 0)) || (Array.isArray(node.enum) && nonFinite(node.enum, 0))
}
// Every number the generators write into source goes through here. The gate
// has already turned away a value that is not a finite number; should one
// reach this anyway, the schema declines rather than becoming code.
function numLit (x) {
  if (typeof x !== 'number' || !Number.isFinite(x)) throw DECLINE
  return String(x)
}

// The parts of codegenSafe few schemas reach, apart from it so that a first
// compile does not pay for them (see genCodeNode's own branches).
function refSafe (schema, schemaMap) {
  // Self-reference "#" — treated as permissive (no-op) to avoid infinite recursion
  const isLocal = /^#\/(?:\$defs|definitions)\/[^/]+$/.test(schema.$ref)
  let isResolvable = !isLocal && schemaMap && schemaMap.has(schema.$ref)
  // Relative URI resolution: check if any schemaMap key ends with "/" + ref
  let resolvedTarget = null
  if (!isLocal && !isResolvable && schemaMap && !schema.$ref.includes('://') && !schema.$ref.startsWith('#')) {
    for (const [id] of schemaMap) {
      if (id.endsWith('/' + schema.$ref)) { isResolvable = true; resolvedTarget = schemaMap.get(id); break }
    }
  }
  // Cross-schema ref with JSON pointer fragment: "<id>#/<path>"
  if (!isLocal && !isResolvable && schemaMap && schema.$ref.includes('#') && !schema.$ref.startsWith('#')) {
    const r = resolveCrossSchemaRef(schema.$ref, schemaMap)
    if (r) { isResolvable = true; resolvedTarget = r.schema }
  }
  // Anchor-style ref: #name (not #/path, not bare #) — resolvable at compile time via anchors map
  const isAnchorRef = !isLocal && !isResolvable && schema.$ref.length > 1 && schema.$ref.startsWith('#') && !schema.$ref.startsWith('#/')
  if (!isLocal && !isResolvable && !isAnchorRef) return false
  // If the resolved target contains $dynamicRef, allow codegen only when:
  // 1. All $dynamicRefs can be resolved via the current schema's anchors
  // 2. The resolved target itself is simple enough for codegen (no additionalProperties: false, etc.)
  if (!resolvedTarget && isResolvable) resolvedTarget = schemaMap.get(schema.$ref)
  if (resolvedTarget && JSON.stringify(resolvedTarget).includes('"$dynamicRef"')) {
    const canResolve = canResolveDynamicRefs(resolvedTarget, schema, schemaMap)
    // Also verify the resolved target doesn't have complex features that codegen can't inline
    const targetSimple = canResolve && resolvedTarget.additionalProperties === undefined &&
      !resolvedTarget.patternProperties && !resolvedTarget.dependentSchemas &&
      !resolvedTarget.propertyNames
    if (!targetSimple && schema.unevaluatedProperties === undefined && schema.unevaluatedItems === undefined) return false
  }
  // In Draft 2020-12, $ref with siblings applies both. The verdict
  // generator compiles the siblings after the reference (genCodeNode), the
  // combined one too (genCodeCNode), and the error generator declines such
  // a node, so a sibling is never dropped. This used to decline the whole
  // schema unless an unevaluated keyword was beside the reference.
  return true
}
function defsSafe (schema, defs, schemaMap) {
  // Defs on a $ref cycle compile as named functions (see genCode); nothing
  // to decline here. cyclicDefNames() is the walk that used to bail.
  for (const [name, def] of Object.entries(defs)) {
    // A name the generators would have to spell inside a path or an
    // identifier. Only a problem when a reference names it: tsconfig.json
    // keeps a comment object under the definition `//`, which nothing
    // references, and declined whole for it. A definition reached through
    // a deeper pointer was renamed by normalizeDeepRefs.
    if (/[~/"']/.test(name) && refStringsOf(schema).has('#/' + (schema.$defs === defs ? '$defs' : 'definitions') + '/' + name.replace(/~/g, '~0').replace(/\//g, '~1'))) return false
    if (typeof def === 'boolean') return false
    if (typeof def === 'object' && def !== null) {
      // A non-fragment $id (e.g. 'sub.json', 'http://...') opens a new base URI
      // scope — bail. A fragment-only $id ('#name') is a draft-07 anchor; the
      // codegen anchor maps register it (see "Build anchors map"), so anchor
      // refs (`$ref: '#name'`) resolve to it on all paths.
      if (def.$id && !def.$id.startsWith('#')) return false
      // A definition that is only a reference to another one is an alias,
      // the shape TypeScript-to-schema generators emit for a named union.
      // The generators resolve it like any other $ref; a chain of aliases
      // that loops back on itself has no schema at its end and declines.
      if (def.$ref && !aliasChainEnds(def, defs)) return false
      if (!codegenSafe(def, schemaMap)) return false
    }
  }
  return true
}

function codegenSafe(schema, schemaMap) {
  if (typeof schema === 'boolean') return true
  if (typeof schema !== 'object' || schema === null) return true

  // propertyDependencies is a proposal the interpreted engine implements and
  // neither JS path does. Emitting nothing for it would make the keyword
  // vacuous, so hand the schema over rather than silently ignore a constraint.
  if (schema.propertyDependencies !== undefined) return false

  if (hasNonNumericBound(schema)) return false
  if (hasNonFiniteConstant(schema)) return false

  // A pattern the linear engine cannot take (a Unicode property escape) runs
  // on the platform RegExp only when that is shown to be linear too; any
  // other goes to the interpreted engine, like a pattern with a backreference.
  if (typeof schema.pattern === 'string' && !patternEngineOk(schema.pattern)) return false
  if (schema.patternProperties && typeof schema.patternProperties === 'object') {
    for (const pat of Object.keys(schema.patternProperties)) if (!patternEngineOk(pat)) return false
  }
  if (schema.propertyNames && typeof schema.propertyNames === 'object' && typeof schema.propertyNames.pattern === 'string' && !patternEngineOk(schema.propertyNames.pattern)) return false

  // Only bail on $dynamicRef if it can't be resolved at compile time
  if (schema.$dynamicRef && !schema.$dynamicRef.startsWith('#')) return false

  // Boolean sub-schemas anywhere cause bail — codegen doesn't handle schema=false correctly
  // items: false and items: true are constants; every generator handles a
  // boolean child at its head, so neither falls through as "nothing".
  // `additionalProperties: true` needs no check of its own, and it says nothing
  // about the rest of the node: returning early here waved the whole subtree
  // through, so a nested construct the generator cannot express was dropped
  // instead of declined, from 1.0.0 to 1.35.0.
  if (schema.properties) {
    for (const v of Object.values(schema.properties)) {
      if (typeof v === 'boolean') continue // constants; every generator handles them at its head
      if (!codegenSafe(v, schemaMap)) return false
    }
  }

  // Keys that collide with Object.prototype


  // Unicode property escapes in pattern need 'u' flag — codegen uses RegExp without it

  // $ref — allow local refs (#/$defs/Name) and non-local refs if in schemaMap
  if (schema.$ref) {
    if (schema.$ref === '#') return true
    if (!refSafe(schema, schemaMap)) return false
  }

  // additionalProperties as schema — supported when no composition (allOf/oneOf/anyOf)
  // is in play, and no patternProperties (unified loop does not emit the
  // per-key sub-schema walk yet). Closure path handles those cases.
  // additionalProperties as a schema: emitted by the per-key walk, or by the
  // unified key loop when patternProperties is present. Composition alongside
  // it is fine, since additionalProperties only looks at this schema's own
  // properties and patternProperties.
  if (typeof schema.additionalProperties === 'object' && schema.additionalProperties !== null) {
    if (!codegenSafe(schema.additionalProperties, schemaMap)) return false
  }

  // propertyNames: false — codegen doesn't handle this
  // propertyNames: false is emitted as a per-key rejection by every generator.

  // unevaluatedProperties: allow boolean and schema values
  if (schema.unevaluatedProperties !== undefined) {
    if (typeof schema.unevaluatedProperties === 'object' && schema.unevaluatedProperties !== null) {
      if (!codegenSafe(schema.unevaluatedProperties, schemaMap)) return false
    }
    // When evaluation is both dynamic (branch-dependent) and some branch
    // unconditionally evaluates all properties, static tracking cannot
    // correctly determine which properties are unevaluated at runtime.
    // For example, a oneOf whose branches include both patternProperties
    // and unevaluatedProperties:true requires annotation-aware evaluation
    // that only the interpreted engine provides.
    if (schema.unevaluatedProperties === false || (typeof schema.unevaluatedProperties === 'object' && schema.unevaluatedProperties !== null)) {
      const evalResult = collectEvaluated(schema, schemaMap)
      // What the static model cannot represent is built at run time
      // (genUnevalDynamicVerdict); shapes that cannot be (dynamic references,
      // reference cycles) decline there.
    }
  }
  // unevaluatedItems: allow boolean and schema values
  if (schema.unevaluatedItems !== undefined) {
    // contains marks matched items as evaluated; the generated evaluated-item
    // tracking never credits contains matches, so any contains in scope of an
    // unevaluatedItems keyword must go to the interpreted engine.
    if (JSON.stringify(schema).includes('"contains"')) return false
    if (typeof schema.unevaluatedItems === 'object' && schema.unevaluatedItems !== null) {
      if (!codegenSafe(schema.unevaluatedItems, schemaMap)) return false
    }
  }

  // Check $defs: targets must be safe, names must be simple, no nested $ref chains
  const defs = schema.$defs || schema.definitions
  if (defs && !defsSafe(schema, defs, schemaMap)) return false

  // The same checks compileToJSCodegen makes on the root, at every depth. They
  // were made on the root only, so a nested patternProperties with a Unicode
  // property escape, or a nested propertyNames the generators cannot express,
  // compiled to code that ignored it.
  if (schema.patternProperties) {
    for (const [pat, sub] of Object.entries(schema.patternProperties)) {
      if (typeof sub === 'object' && sub !== null && !codegenSafe(sub, schemaMap)) return false
    }
  }
  if (schema.dependentSchemas) {
    for (const sub of Object.values(schema.dependentSchemas)) {
      if (typeof sub === 'object' && sub !== null && !codegenSafe(sub, schemaMap)) return false
    }
  }
  if (typeof schema.propertyNames === 'object' && schema.propertyNames !== null &&
      !isSimplePN(schema.propertyNames) && !codegenSafe(schema.propertyNames, schemaMap)) return false

  // Recurse into sub-schemas — bail on boolean schemas in any position
  // A boolean subschema is a constant that every generator emits at its
  // head with the child's own path. The emitters below test for presence,
  // not truthiness, because `false` is falsy and a truthiness test would
  // skip it and validate nothing.
  const subs = [
    schema.items, schema.contains, schema.not,
    schema.if, schema.then, schema.else,
    ...(schema.prefixItems || []),
    ...(schema.allOf || []),
    ...(schema.anyOf || []),
    ...(schema.oneOf || []),
  ]
  if (typeof schema.additionalProperties === 'object') subs.push(schema.additionalProperties)
  for (const s of subs) {
    if (s === undefined || s === null || typeof s === 'boolean') continue
    if (!codegenSafe(s, schemaMap)) return false
  }

  return true
}

// Schema-bearing keywords, so the walk below never mistakes a property named
// "$ref" for an actual reference.
const SUBSCHEMA_MAPS = ['properties', 'patternProperties', '$defs', 'definitions', 'dependentSchemas']
const SUBSCHEMA_LISTS = ['allOf', 'anyOf', 'oneOf', 'prefixItems']
const SUBSCHEMA_SINGLES = ['items', 'additionalItems', 'contains', 'not', 'if', 'then', 'else',
  'additionalProperties', 'propertyNames', 'unevaluatedItems', 'unevaluatedProperties', 'contentSchema']

// genCode emits nothing for a $ref it cannot resolve, which makes the reference
// silently vacuous — a typo in a $ref would turn validation off rather than
// fail. Codegen bails instead, so the schema routes to the interpreted engine,
// which reports the unresolved reference as an error. Mirrors genCode's own
// resolution rules; anything genCode cannot resolve is treated as unresolvable.
function refResolves(ref, rootDefs, anchors, schemaMap) {
  if (ref === '#') return true
  const local = ref.match(/^#\/(?:\$defs|definitions)\/(.+)$/)
  if (local) return !!(rootDefs && defOf(rootDefs, local[1]))
  if (ref.startsWith('#') && !ref.startsWith('#/')) {
    const entry = rootDefs && rootDefs[ref]
    return !!((entry && entry.raw) || (anchors && anchors[ref]))
  }
  if (ref.startsWith('#')) return false
  if (!schemaMap) return false
  if (schemaMap.has(ref)) return true
  if (!ref.includes('://')) {
    for (const [id] of schemaMap) if (id.endsWith('/' + ref)) return true
  }
  if (ref.includes('#')) return !!resolveCrossSchemaRef(ref, schemaMap)
  return false
}

// Resolve a $ref that crosses into another document, mirroring genCode's rules.
function crossDocTarget(ref, schemaMap) {
  if (!schemaMap || ref.startsWith('#')) return null
  if (schemaMap.has(ref)) return schemaMap.get(ref)
  if (!ref.includes('://')) {
    for (const [id, s] of schemaMap) if (id.endsWith('/' + ref)) return s
  }
  if (ref.includes('#')) {
    const r = resolveCrossSchemaRef(ref, schemaMap)
    if (r) return r.schema
  }
  return null
}

// True when a subtree contains a fragment-only reference ("#", "#/$defs/x",
// "#anchor"). Such a reference is relative to the document that holds it.
function subtreeHasLocalRef(node, seen) {
  if (typeof node !== 'object' || node === null || Array.isArray(node)) return false
  if (seen.has(node)) return false
  seen.add(node)
  if (typeof node.$ref === 'string' && node.$ref.startsWith('#')) return true
  for (const key of SUBSCHEMA_MAPS) {
    const group = node[key]
    if (group && typeof group === 'object' && !Array.isArray(group)) {
      for (const sub of Object.values(group)) if (subtreeHasLocalRef(sub, seen)) return true
    }
  }
  for (const key of SUBSCHEMA_LISTS) {
    if (Array.isArray(node[key])) {
      for (const sub of node[key]) if (subtreeHasLocalRef(sub, seen)) return true
    }
  }
  for (const key of SUBSCHEMA_SINGLES) {
    if (Array.isArray(node[key])) {
      for (const sub of node[key]) if (subtreeHasLocalRef(sub, seen)) return true
    } else if (subtreeHasLocalRef(node[key], seen)) return true
  }
  return false
}

// Neither JS path tracks the base URI a reference is resolved against: they
// match registry keys by exact string or by path suffix. That is fine for a
// flat registry of absolute ids, but wrong as soon as resolution depends on an
// enclosing scope. These shapes go to the interpreted engine, which resolves
// against a real base.
function needsBaseTracking(schema, schemaMap, seen) {
  if (!schemaMap || schemaMap.size === 0) return false
  // A nested $id opens a new scope that later relative references resolve
  // against.
  if (hasNestedIdScope(schema)) return true
  if (refs().refsAreScopeSensitive(schema, schemaMap, seen)) return true
  const differ = refBindingsDiffer(schema, schemaMap)
  return differ !== null && differ !== 'local'
}

// The two walks only a schema with a registry needs (lib/ref-bindings.js),
// read by the first such schema. refBindingsDiffer: 'unresolved', 'target' or
// 'local' where the generators and the interpreted engine bind a
// cross-document reference differently, null where they agree.
let _refs = null
const refs = () => _refs || (_refs = require('./ref-bindings').bind(crossDocTarget, subtreeHasLocalRef, SUBSCHEMA_MAPS, SUBSCHEMA_LISTS, SUBSCHEMA_SINGLES))
function refBindingsDiffer(schema, schemaMap) {
  if (!schemaMap || schemaMap.size === 0 || typeof schema !== 'object' || schema === null) return null
  return refs().refBindingsDiffer(schema, schemaMap)
}

// The references the generators can resolve without a base, then, through
// refBindingsDiffer, those inside the documents they lead to, at the base the
// interpreted engine resolves them against. A registered document's own
// reference to a file nobody registered emitted no check (from 1.0.0 to
// 1.65.0); the second walk is what declines it.
function hasUnresolvableRef(node, rootDefs, anchors, schemaMap, seen) {
  if (hasUnresolvableRefWalk(node, rootDefs, anchors, schemaMap, seen)) return true
  return refBindingsDiffer(node, schemaMap) !== null
}
function hasUnresolvableRefWalk(node, rootDefs, anchors, schemaMap, seen) {
  if (typeof node !== 'object' || node === null || Array.isArray(node)) return false
  if (seen.has(node)) return false
  seen.add(node)

  if (typeof node.$ref === 'string') {
    if (!refResolves(node.$ref, rootDefs, anchors, schemaMap)) return true
    // Following a reference into another document changes the base URI, which
    // codegen does not track: it would resolve the target's own fragment-only
    // references against the entry schema instead. Bail so the interpreted
    // engine, which does track the base, handles it.
    const target = crossDocTarget(node.$ref, schemaMap)
    if (target && subtreeHasLocalRef(target, new Set())) return true
  }

  for (const key of SUBSCHEMA_MAPS) {
    const group = node[key]
    if (group && typeof group === 'object' && !Array.isArray(group)) {
      for (const sub of Object.values(group)) {
        if (hasUnresolvableRefWalk(sub, rootDefs, anchors, schemaMap, seen)) return true
      }
    }
  }
  for (const key of SUBSCHEMA_LISTS) {
    if (Array.isArray(node[key])) {
      for (const sub of node[key]) {
        if (hasUnresolvableRefWalk(sub, rootDefs, anchors, schemaMap, seen)) return true
      }
    }
  }
  for (const key of SUBSCHEMA_SINGLES) {
    if (Array.isArray(node[key])) {
      for (const sub of node[key]) {
        if (hasUnresolvableRefWalk(sub, rootDefs, anchors, schemaMap, seen)) return true
      }
    } else if (hasUnresolvableRefWalk(node[key], rootDefs, anchors, schemaMap, seen)) return true
  }
  return false
}


// --- The one gate every code generation entry point runs first ---
//
// Three entry points build three contexts, and three times a bail present in
// one was missing from another; each time the generator emitted nothing for
// a construct it could not represent and returned the empty program as
// always-valid. The checks that do not depend on an entry point's own anchor
// map live here, so adding a bail is one edit. Entry-point-specific checks
// (hasUnresolvableRef against each path's anchors) still run after this.
// tests/test_codegen_entrypoint_agreement.js holds the three to one verdict.

function collectExternalRefKeys(node, out, seen) {
  if (typeof node !== 'object' || node === null) return
  if (seen.has(node)) return
  seen.add(node)
  if (Array.isArray(node)) { for (const n of node) collectExternalRefKeys(n, out, seen); return }
  for (const key of Object.keys(node)) {
    const v = node[key]
    if ((key === '$ref' || key === '$dynamicRef') && typeof v === 'string' && !v.startsWith('#')) out.add(v.split('#')[0])
    else if (typeof v === 'object' && v !== null && key !== 'enum' && key !== 'const' && key !== 'default' && key !== 'examples') collectExternalRefKeys(v, out, seen)
  }
}

function lookupExternal(key, schemaMap) {
  if (schemaMap.has(key)) return schemaMap.get(key)
  if (!key.includes('://')) {
    for (const [id, doc] of schemaMap) if (id.endsWith('/' + key)) return doc
  }
  return null
}

// Documents reachable from `schema` through cross-document references.
function reachableExternalDocs(schema, schemaMap) {
  const docs = new Set()
  if (!schemaMap || schemaMap.size === 0) return docs
  const queue = [schema]
  const seenDocs = new Set([schema])
  while (queue.length) {
    const doc = queue.shift()
    const keys = new Set()
    collectExternalRefKeys(doc, keys, new Set())
    for (const key of keys) {
      const target = lookupExternal(key, schemaMap)
      if (target && !seenDocs.has(target)) { seenDocs.add(target); docs.add(target); queue.push(target) }
    }
  }
  return docs
}

// Dynamic scope and annotation tracking across documents is interpreter
// work. A referenced document that uses either must decline the whole
// schema, or the generator emits a vacuous check for the reference.
function externalDocsNeedInterpreter(schema, schemaMap) {
  for (const doc of reachableExternalDocs(schema, schemaMap)) {
    const str = JSON.stringify(doc)
    if (str.includes('"$dynamicRef"') || str.includes('"$dynamicAnchor"') ||
        str.includes('"unevaluatedProperties"') || str.includes('"unevaluatedItems"')) return true
    // An embedded $id inside a referenced document opens a resource the
    // generator never registers, so references to it would be vacuous.
    if (typeof doc === 'object' && doc !== null && hasNestedIdScope(doc)) return true
  }
  return false
}

// A local $ref cycle that returns to a schema without moving to another value,
// such as `A: { oneOf: [{ $ref: '#/$defs/A' }, ...] }`, never terminates on its
// own. The interpreter stops it and answers; generated code recursed until the
// stack ran out and threw a RangeError into the caller, on primitives, where
// the cycle guard has no object to recognise. Cycles that pass through
// properties, items or any other keyword that moves to a child value are
// ordinary recursion and are not affected.
const SAME_INSTANCE_LISTS = ['allOf', 'anyOf', 'oneOf']
const SAME_INSTANCE_ONE = ['not', 'if', 'then', 'else']
function localPointerTarget(root, ref) {
  if (typeof ref !== 'string' || ref.charCodeAt(0) !== 35) return null
  if (ref === '#') return root
  if (ref.charCodeAt(1) !== 47) return null
  let t = root
  for (let seg of ref.slice(2).split('/')) {
    if (seg.indexOf('%') >= 0) { try { seg = decodeURIComponent(seg) } catch { return null } }
    seg = seg.replace(/~1/g, '/').replace(/~0/g, '~')
    if (t === null || typeof t !== 'object') return null
    if (!Object.prototype.hasOwnProperty.call(t, seg)) {
      const alias = seg === 'definitions' ? '$defs' : seg === '$defs' ? 'definitions' : null
      if (alias === null || !Object.prototype.hasOwnProperty.call(t, alias)) return null
      seg = alias
    }
    t = t[seg]
  }
  return t !== null && typeof t === 'object' ? t : null
}
function sameInstanceEdges(root, node) {
  const out = []
  for (const k of SAME_INSTANCE_LISTS) if (Array.isArray(node[k])) for (const x of node[k]) if (x && typeof x === 'object') out.push(x)
  for (const k of SAME_INSTANCE_ONE) if (node[k] && typeof node[k] === 'object') out.push(node[k])
  if (node.dependentSchemas && typeof node.dependentSchemas === 'object') for (const x of Object.values(node.dependentSchemas)) if (x && typeof x === 'object') out.push(x)
  if (typeof node.$ref === 'string') { const t = localPointerTarget(root, node.$ref); if (t) out.push(t) }
  return out
}
// A definition that reaches a `$ref` to itself without moving to another value
// and through no other reference (`X: { allOf: [{ $ref: X }, ...] }`, as
// SchemaStore's cloudify has) re-enters itself on the same value. The
// interpreted engine evaluates X once more there and answers the next
// re-entry with true, its fixed point: X comes to f(f(true)), where f is X
// with the reference as its argument. Reached through allOf and anyOf alone,
// f is monotone, a conjunction with a disjunction, and then f(f(true)) is
// f(true), so the `$ref` can be taken as true. The copy given to the
// generators drops it, and the same-instance gate below lets the schema
// through. Through oneOf, not, if, then or else the two differ, and those are
// left as they are, as is a cycle through two or more references or a
// definition some `$ref` points inside of: they still decline.
const MONOTONE_LISTS = ['allOf', 'anyOf']
const _selfLoopCache = new WeakMap()
function breakSelfLoops(root) {
  if (root === null || typeof root !== 'object') return root
  const hit = _selfLoopCache.get(root)
  if (hit !== undefined) return hit
  let out = root
  const key = root.$defs && typeof root.$defs === 'object' ? '$defs' : root.definitions && typeof root.definitions === 'object' ? 'definitions' : null
  // The document's text is read only once a self-reference is found: almost
  // no schema has one, and serializing every schema with definitions on every
  // compile cost a large one a third of a millisecond for nothing.
  let text = null
  const doc = () => (text === null ? (text = JSON.stringify(root)) : text)
  if (key !== null) {
    const defs = root[key]
    let copies = null
    for (const name of Object.keys(defs)) {
      const def = defs[name]
      if (def === null || typeof def !== 'object' || Array.isArray(def)) continue
      // Nodes of X reached on the same value without a reference, and those
      // among them whose `$ref` names X.
      const back = new Set()
      const seen = new Set()
      const walk = (n) => {
        if (n === null || typeof n !== 'object' || seen.has(n)) return
        seen.add(n)
        if (typeof n.$ref === 'string' && localPointerTarget(root, n.$ref) === def) back.add(n)
        for (const k of MONOTONE_LISTS) if (Array.isArray(n[k])) for (const x of n[k]) walk(x)
      }
      walk(def)
      if (back.size === 0) continue
      if (doc().includes('"unevaluated')) { copies = null; break }
      // A reference into X's inside could enter one of those nodes some other way.
      const enc = name.replace(/~/g, '~0').replace(/\//g, '~1')
      const inside = ['#/' + key + '/' + enc + '/', '#/' + key + '/' + encodeURIComponent(enc) + '/']
      if (inside.some((p) => doc().includes('"$ref":"' + p))) continue
      const copy = (n, inNames) => {
        if (n === null || typeof n !== 'object') return n
        if (Array.isArray(n)) return n.map((x) => copy(x, false))
        const o = {}
        for (const k of Object.keys(n)) {
          if (k === '$ref' && back.has(n)) continue
          const v = !inNames && SKIP_VALUE_KEYS.has(k) ? n[k] : copy(n[k], !inNames && NAME_MAPS.has(k))
          if (k === '__proto__') Object.defineProperty(o, k, { value: v, writable: true, enumerable: true, configurable: true })
          else o[k] = v
        }
        return o
      }
      if (copies === null) copies = { ...defs }
      copies[name] = copy(def)
    }
    if (copies !== null) out = { ...root, [key]: copies }
  }
  _selfLoopCache.set(root, out)
  return out
}

const _sameInstanceCycleCache = new WeakMap()
function findSameInstanceRefCycle (root) {
  // Only what validation can reach: definitions are entered through the
  // references that name them, so a broken definition nothing uses (a real
  // SchemaStore schema has one that includes itself) does not cost the
  // whole schema its generated code.
  const nodes = []
  const seen = new Set()
  const collect = (n) => {
    if (n === null || typeof n !== 'object' || seen.has(n)) return
    seen.add(n)
    if (Array.isArray(n)) { for (const v of n) collect(v); return }
    nodes.push(n)
    for (const [k, v] of Object.entries(n)) {
      if (k === '$defs' || k === 'definitions' || k === 'enum' || k === 'const' || k === 'default' || k === 'examples') continue
      collect(v)
    }
    if (typeof n.$ref === 'string') collect(localPointerTarget(root, n.$ref))
  }
  collect(root)
  const state = new Map() // 1 on the stack, 2 done
  const visit = (n) => {
    const st = state.get(n)
    if (st === 1) return true
    if (st === 2) return false
    state.set(n, 1)
    for (const m of sameInstanceEdges(root, n)) if (visit(m)) return true
    state.set(n, 2)
    return false
  }
  for (const n of nodes) if (visit(n)) return true
  return false
}

function hasSameInstanceRefCycle(root) {
  if (root === null || typeof root !== 'object') return false
  const hit = _sameInstanceCycleCache.get(root)
  if (hit !== undefined) return hit
  let found = false
  if (JSON.stringify(root).includes('"$ref"')) found = findSameInstanceRefCycle(root)
  _sameInstanceCycleCache.set(root, found)
  return found
}

// The generators look a definition up by name in one table, `$defs` or else
// `definitions`, whichever container the pointer named. With both at the root,
// `#/definitions/x` read `$defs/x`: a draft 7 schema carrying both, with
// different schemas under one name, rejected what it allowed and accepted
// what it rejected. The interpreter resolves the pointer as written, so a
// schema with both goes there. None of SchemaStore's 980 has both.
function bothDefsContainers(schema) {
  return schema.$defs !== null && typeof schema.$defs === 'object' &&
    schema.definitions !== null && typeof schema.definitions === 'object'
}

// The answer depends on the schema and the map alone, and the three
// generators ask it about the same prepared schema in turn, so the last
// answer is kept: each check walks the whole schema, and the second and third
// asked again what the first had found. One entry, compared by identity,
// because a WeakMap entry per schema cost more than the walk it saved on a
// small schema that only ever gets its verdict generated.
let _gateSchema = null, _gateMap = null, _gateOk = false
function sharedCodegenGate(schema, schemaMap) {
  if (typeof schema !== 'object' || schema === null) return true
  if (schema === _gateSchema && schemaMap === _gateMap) return _gateOk
  const ok = sharedCodegenGateUncached(schema, schemaMap)
  _gateSchema = schema; _gateMap = schemaMap; _gateOk = ok
  return ok
}
// `unevaluatedProperties` or `unevaluatedItems` beside a `$ref` back to the
// document root: the generated evaluated-set tracking does not credit what
// the root evaluates through that reference, so a tree whose branches say
// `{ unevaluatedProperties: false, $ref: '#' }` rejected valid branches (a
// wrong reject, found through the 2019-09 `$recursiveRef` tests, and the same
// in 2020-12). The interpreted engine answers it. A text check first: almost
// no schema has both.
function unevaluatedBesideRootRef(schema) {
  const text = JSON.stringify(schema)
  if (!text.includes('"$ref":"#"') || !/"unevaluated(?:Properties|Items)"/.test(text)) return false
  let found = false
  const seen = new Set()
  const walk = (n) => {
    if (found || n === null || typeof n !== 'object' || seen.has(n)) return
    seen.add(n)
    if (Array.isArray(n)) { for (const x of n) walk(x); return }
    if (n.$ref === '#' && (n.unevaluatedProperties !== undefined || n.unevaluatedItems !== undefined)) { found = true; return }
    for (const [k, v] of Object.entries(n)) if (k !== 'enum' && k !== 'const' && k !== 'default' && k !== 'examples') walk(v)
  }
  walk(schema)
  return found
}

function sharedCodegenGateUncached(schema, schemaMap) {
  if (bothDefsContainers(schema)) return false
  if (unevaluatedBesideRootRef(schema)) return false
  if (hasSameInstanceRefCycle(schema)) return false
  if (!codegenSafe(schema, schemaMap)) return false
  if (needsBaseTracking(schema, schemaMap, new Set())) return false
  if (externalDocsNeedInterpreter(schema, schemaMap)) return false
  return true
}

// --- Codegen mode: generates a single Function (NOT CSP-safe) ---
// This matches ajv's approach: one monolithic function, V8 JIT fully inlines it
// `propertyNames` as the generators read it (maxLength, minLength, pattern,
// const, enum): a local $ref, through aliases, becomes what it names, and
// `type: 'string'` and annotations go, on a copy. Anything else is left as
// written and the gate declines. Errors keep the interpreted engine's path.
const PN_SUPPORTED = new Set(['maxLength', 'minLength', 'pattern', 'const', 'enum'])
// Whether the generators can write `propertyNames` as checks on the key in the
// object's own key loop. Any other subschema is applied to each key as a
// value of its own (genPropertyNamesNode and its error and combined
// counterparts), which is what the interpreter does.
function isSimplePN (pn) {
  if (pn === null || typeof pn !== 'object' || Array.isArray(pn)) return false
  for (const k of Object.keys(pn)) if (k !== '$schema' && !PN_SUPPORTED.has(k)) return false
  return true
}
const PN_ANNOTATIONS = new Set(['$schema', '$comment', 'title', 'description', 'examples', 'default', 'deprecated', 'readOnly', 'writeOnly'])
function simplePropertyNames(pn, defs) {
  const seen = new Set()
  while (pn && typeof pn === 'object' && typeof pn.$ref === 'string') {
    if (Object.keys(pn).some((k) => k !== '$ref' && !PN_ANNOTATIONS.has(k) && !k.startsWith('x-'))) return null
    const m = pn.$ref.match(/^#\/(?:\$defs|definitions)\/([^/]+)$/)
    if (!m || !defs) return null
    const name = m[1].replace(/~1/g, '/').replace(/~0/g, '~')
    if (seen.has(name)) return null
    seen.add(name)
    pn = defOf(defs, name)
  }
  if (!pn || typeof pn !== 'object' || Array.isArray(pn)) return null
  const out = {}
  for (const [k, val] of Object.entries(pn)) {
    if (PN_ANNOTATIONS.has(k) || k.startsWith('x-')) continue
    if (k === 'type') {
      if (val === 'string' || (Array.isArray(val) && val.includes('string'))) continue
      return null
    }
    if (!PN_SUPPORTED.has(k)) return null
    setOwn(out, k, val)
  }
  return out
}
// The three generators are handed the same schema object for one validator,
// so the rewrite is kept per object and done once. It walks the schema rather
// than serializing it to look for the keyword: on a 7.6 MB schema the
// serialization, three times over, was 3% of the first answer.
const _pnNormalized = new WeakMap()
function normalizePropertyNames(root) {
  if (!root || typeof root !== 'object') return root
  const hit = _pnNormalized.get(root)
  if (hit !== undefined) return hit
  const out = normalizePropertyNamesWalk(root)
  _pnNormalized.set(root, out)
  return out
}
function normalizePropertyNamesWalk(root) {
  const defs = root.$defs || root.definitions || null
  const seen = new Map()
  const walk = (node) => {
    if (node === null || typeof node !== 'object') return node
    if (seen.has(node)) return seen.get(node)
    seen.set(node, node)
    if (Array.isArray(node)) {
      let out = node
      node.forEach((n, i) => { const w = walk(n); if (w !== n) { if (out === node) out = node.slice(); out[i] = w } })
      seen.set(node, out)
      return out
    }
    let out = node
    const set = (k, v) => { if (out === node) out = { ...node }; setOwn(out, k, v) }
    for (const k of SUBSCHEMA_MAPS) {
      const map = node[k]
      if (!map || typeof map !== 'object') continue
      let copy = map
      for (const [name, sub] of Object.entries(map)) {
        const w = walk(sub)
        if (w !== sub) { if (copy === map) copy = { ...map }; setOwn(copy, name, w) }
      }
      if (copy !== map) set(k, copy)
    }
    for (const k of SUBSCHEMA_LISTS) {
      if (!Array.isArray(node[k])) continue
      const w = walk(node[k])
      if (w !== node[k]) set(k, w)
    }
    for (const k of SUBSCHEMA_SINGLES) {
      if (k === 'propertyNames' || node[k] === null || typeof node[k] !== 'object') continue
      const w = walk(node[k])
      if (w !== node[k]) set(k, w)
    }
    if (node.propertyNames && typeof node.propertyNames === 'object') {
      const simple = simplePropertyNames(node.propertyNames, defs)
      if (simple && JSON.stringify(simple) !== JSON.stringify(node.propertyNames)) set('propertyNames', simple)
    }
    seen.set(node, out)
    return out
  }
  return walk(root)
}

// A local `$ref` that is a JSON pointer to anything other than a top-level
// definition (`#/definitions/item/properties/id`, `#/properties/foo`,
// `#/$defs/a/items`) became the generators' own definition reference: the
// pointer is resolved here, at compile time, and its target added as a
// definition under a name of its own, so every path that already handles
// `#/$defs/name` handles it, cycles included. The generators knew only the
// top-level form and declined the rest, which kept 40 of 980 SchemaStore
// schemas, tsconfig.json among them, on the interpreted engine for every
// document. Left alone, as before: a pointer that does not resolve to a
// schema, one that passes through a subschema with its own `$id` (another
// base, whose pointers mean something else), and every `$ref` inside such a
// subschema. Copy on write; errors keep their paths, which name the place of
// the reference, not of its target, and are ordered against the schema as
// the caller wrote it.
const DEF_REF = /^#\/(?:\$defs|definitions)\/[^/]+$/
const _deepRefsNormalized = new WeakMap()
function normalizeDeepRefs(root) {
  if (!root || typeof root !== 'object' || Array.isArray(root)) return root
  const hit = _deepRefsNormalized.get(root)
  if (hit !== undefined) return hit
  const out = normalizeDeepRefsWalk(root)
  _deepRefsNormalized.set(root, out)
  return out
}
function resolveLocalPointer(root, ref) {
  let node = root
  const segs = ref.slice(2).split('/')
  for (let i = 0; i < segs.length; i++) {
    let seg = segs[i].replace(/~1/g, '/').replace(/~0/g, '~')
    // Draft 7 schemas reach the generators with `definitions` renamed to
    // `$defs` (lib/draft7.js) and their references as written, which the
    // top-level form already reads either way; so does this.
    if (i === 0 && (seg === 'definitions' || seg === '$defs') && !Object.prototype.hasOwnProperty.call(node, seg)) seg = seg === 'definitions' ? '$defs' : 'definitions'
    if (node === null || typeof node !== 'object') return undefined
    if (Array.isArray(node)) {
      if (!/^(?:0|[1-9]\d*)$/.test(seg) || +seg >= node.length) return undefined
      node = node[+seg]
    } else {
      if (!Object.prototype.hasOwnProperty.call(node, seg)) return undefined
      node = node[seg]
    }
    if (node !== null && typeof node === 'object' && !Array.isArray(node) && typeof node.$id === 'string') return undefined
  }
  if (typeof node === 'boolean') return node
  if (node === null || typeof node !== 'object' || Array.isArray(node)) return undefined
  return node
}
function normalizeDeepRefsWalk(root) {
  // First pass: the deep pointers used outside any nested `$id`, and their
  // targets.
  const targets = new Map()
  const scan = (node, nested, seen) => {
    if (node === null || typeof node !== 'object') return
    if (seen.has(node)) return
    seen.add(node)
    if (Array.isArray(node)) { for (const n of node) scan(n, nested, seen); return }
    const inner = nested || (node !== root && typeof node.$id === 'string')
    if (!inner && typeof node.$ref === 'string' && node.$ref.startsWith('#/') && !DEF_REF.test(node.$ref) && !targets.has(node.$ref)) {
      const t = resolveLocalPointer(root, node.$ref)
      if (t !== undefined) targets.set(node.$ref, t)
    }
    for (const k of Object.keys(node)) if (k !== 'enum' && k !== 'const' && k !== 'default' && k !== 'examples') scan(node[k], inner, seen)
  }
  scan(root, false, new Set())
  if (targets.size === 0) return root
  const defsKey = root.$defs && typeof root.$defs === 'object' ? '$defs' : (root.definitions && typeof root.definitions === 'object' ? 'definitions' : '$defs')
  const existing = root[defsKey] && typeof root[defsKey] === 'object' ? root[defsKey] : {}
  const names = new Map()
  let n = 0
  for (const ref of targets.keys()) {
    let name
    do { name = '__ata_ptr_' + n++ } while (Object.prototype.hasOwnProperty.call(existing, name))
    names.set(ref, name)
  }
  // Second pass: the references rewritten, copy on write, sharing one copy
  // per node so a target reached twice stays one object.
  const memo = new Map()
  const walk = (node, nested) => {
    if (node === null || typeof node !== 'object') return node
    const key = nested ? null : node
    if (key !== null && memo.has(key)) return memo.get(key)
    if (Array.isArray(node)) {
      let out = node
      if (key !== null) memo.set(key, out)
      for (let i = 0; i < node.length; i++) {
        const w = walk(node[i], nested)
        if (w !== node[i]) { if (out === node) { out = node.slice(); if (key !== null) memo.set(key, out) } out[i] = w }
      }
      return out
    }
    const inner = nested || (node !== root && typeof node.$id === 'string')
    if (inner) return node
    let out = node
    memo.set(node, out)
    const own = (k, v) => { if (out === node) { out = { ...node }; memo.set(node, out) } setOwn(out, k, v) }
    if (typeof node.$ref === 'string' && names.has(node.$ref)) own('$ref', '#/' + defsKey + '/' + names.get(node.$ref))
    for (const k of Object.keys(node)) {
      if (k === '$ref' || k === 'enum' || k === 'const' || k === 'default' || k === 'examples') continue
      const v = node[k]
      if (v === null || typeof v !== 'object') continue
      const w = walk(v, false)
      if (w !== v) own(k, w)
    }
    return out
  }
  const rewritten = walk(root, false)
  const out = rewritten === root ? { ...root } : rewritten
  const defs = { ...(out[defsKey] && typeof out[defsKey] === 'object' ? out[defsKey] : {}) }
  for (const [ref, name] of names) {
    const t = targets.get(ref)
    defs[name] = typeof t === 'boolean' ? t : walk(t, false)
  }
  out[defsKey] = defs
  return out
}

// Every reference the interpreted engine can resolve becomes a definition
// reference the generators handle: URNs, `$id`-relative and absolute URIs,
// anchors, pointers into a resource with its own `$id`, names with characters
// the generators cannot spell, documents registered through `schemas`. The
// target of each is found by the interpreter's own resolver (indexSchemas and
// resolveRef in lib/interpreter.js), so the two engines cannot resolve a
// reference differently, and is added under a name of its own as with
// normalizeDeepRefs. Once every reference names a definition, nested `$id`s
// no longer change what anything means and are dropped from the copy, which
// is what kept those schemas from compiling. Left to normalizeDeepRefs, as
// before: a schema with dynamic references (their meaning depends on the
// resources at run time), one with an embedded resource in another dialect,
// and one with any reference the resolver cannot resolve.
const _refsNormalized = new WeakMap()
function normalizeRefs(root, schemaMap) {
  if (!root || typeof root !== 'object' || Array.isArray(root)) return root
  let byMap = _refsNormalized.get(root)
  const mapKey = schemaMap || _refsNormalized
  if (byMap !== undefined && byMap.has(mapKey)) return byMap.get(mapKey)
  let out
  try { out = normalizeRefsWalk(root, schemaMap) } catch { out = null }
  if (out === null) out = normalizeDeepRefs(root)
  if (byMap === undefined) { byMap = new Map(); _refsNormalized.set(root, byMap) }
  byMap.set(mapKey, out)
  return out
}
const SKIP_VALUE_KEYS = new Set(['enum', 'const', 'default', 'examples'])
// The keywords whose value is a map from names to schemas. Inside one, a key
// is a name, so `default` or `examples` there is a property with a schema,
// not a value: the walks below skip SKIP_VALUE_KEYS only in a schema node.
// OpenAPI 3.1's own schema has a property named `examples` whose schema is a
// `$ref`, and the dynamic-scope copy kept it unrenamed, so the whole schema
// fell to the interpreter.
const NAME_MAPS = new Set(['properties', 'patternProperties', '$defs', 'definitions', 'dependentSchemas'])
// A schema whose every reference is `#` or a plain `#/$defs/name` (or
// `definitions`), with no `$id` or `$anchor` below the root to move the base
// they resolve against, needs nothing from the resolver: each reference
// already reads as the generators read it. Telling that from the text skips
// loading the interpreted engine and indexing the schema, which was most of
// what preparing a small schema for code generation cost.
const LOCAL_ONLY_REF = /^#(?:\/(?:\$defs|definitions)\/[^/~%]+)?$/
function refsAllPlainLocal (root, text) {
  const ids = text.split('"$id":').length - 1
  if (ids > (typeof root.$id === 'string' ? 1 : 0) || text.includes('"$anchor":')) return false
  const re = /"\$ref":("(?:[^"\\]|\\.)*")/g
  let m
  while ((m = re.exec(text)) !== null) {
    let ref
    try { ref = JSON.parse(m[1]) } catch { return false }
    if (!LOCAL_ONLY_REF.test(ref)) return false
  }
  return true
}

// What the text of a schema prepared for code generation says about its size,
// kept from the stringify normalizeRefsWalk makes anyway: its length when it
// holds no `$ref`, -1 when it does. expandedChars counts at most 8 for each
// character of a schema without references, so a short one is known not to
// reach EXPANDED_SHARE without walking it again at every compile.
const _refFreeLength = new WeakMap()
// `$dynamicRef` resolved at compile time, the way the interpreted engine
// resolves it: the target depends on the dynamic scope, the resources entered
// on the way to the reference, so the schema is unrolled into one copy per
// (node, scope) pair and every reference in a copy becomes a plain local
// reference to the copy its scope selects. Two scopes are the same when every
// dynamic anchor name resolves to the same resource in both, which is what
// the lookup reads; keyed that way, a schema whose anchors all sit at the
// root (the 2020-12 meta-schema) gets one copy per node, not one per path.
// Nested `$id`, `$anchor` and `$dynamicAnchor` are dropped from the copies,
// since nothing refers by them any more. Any reference that does not resolve
// makes the whole rewrite give up (null) and the schema goes to the
// interpreted engine, which reports it where it is reached: an unrolled copy
// must never leave a reference out, because a reference that is not written
// checks nothing. 2020-12 bookending is assumed: the v1 dialect, which drops
// it, is routed to the interpreted engine before code generation is asked.
// Dropped from every copy: identifiers, which nothing refers by any more,
// and definition containers, whose members are reached only through the
// references that name them and are copied where those land. A definition
// nothing uses would otherwise sit in the output and could cost it the
// generated code.
const DYN_DROP = new Set(['$id', '$anchor', '$dynamicAnchor', '$defs', 'definitions'])
const BOOL_TRUE = { bool: true }
const BOOL_FALSE = { bool: false }
const DYN_COPY_BUDGET = 4096
function expandDynamicScopes(root, schemaMap) {
  if (root === null || typeof root !== 'object' || Array.isArray(root)) return null
  const { indexSchemas, resolveRef, splitFragment, dynTarget } = require('./interpreter')._refInternals
  let state
  try { state = indexSchemas(root, schemaMap && schemaMap.size ? schemaMap : null) } catch { return null }
  const anchorNames = []
  for (const m of state.dynamicAnchors.values()) for (const name of m.keys()) if (!anchorNames.includes(name)) anchorNames.push(name)
  anchorNames.sort()
  // The scope signature: for each anchor name, the first resource in the
  // chain that declares it.
  const signature = (chain) => {
    let sig = ''
    for (const name of anchorNames) {
      let hit = ''
      for (let i = 0; i < chain.length; i++) { const dyn = state.dynamicAnchors.get(chain[i]); if (dyn && dyn.has(name)) { hit = chain[i]; break } }
      sig += name + '=' + hit + ';'
    }
    return sig
  }
  const resolveDynamic = (ref, base, chain) => dynTarget(state, resolveRef(ref, base, state), splitFragment(ref)[1], chain, true)
  const copies = new Map() // node (or a boolean sentinel) -> Map(signature -> entry)
  const order = []
  // Values kept as they are (an enum's list, a default): not copies, so the
  // naming pass below does not walk them.
  const keptRaw = new WeakSet()
  let fail = false
  // The entry for a node in a scope: its copy, made on the first ask, and
  // later its name. A `$ref` slot holds the entry until names are given.
  const entryFor = (node, base, chain) => {
    if (node === true || node === false) {
      const key = node ? BOOL_TRUE : BOOL_FALSE
      let bySig = copies.get(key)
      if (bySig === undefined) { bySig = new Map(); copies.set(key, bySig) }
      let e = bySig.get('')
      if (e === undefined) { e = { copy: node, sig: '', name: null, referenced: false }; bySig.set('', e); order.push(e) }
      return e
    }
    if (node === null || typeof node !== 'object') { fail = true; return { copy: node, sig: '', name: null } }
    if (state.nodeBase.has(node) && state.nodeBase.get(node) !== base) base = state.nodeBase.get(node)
    if (!chain.includes(base)) chain = chain.concat(base)
    const sig = signature(chain)
    let bySig = copies.get(node)
    if (bySig === undefined) { bySig = new Map(); copies.set(node, bySig) }
    const hit = bySig.get(sig)
    if (hit !== undefined) return hit
    const e = { copy: Array.isArray(node) ? [] : {}, sig, name: null, referenced: false }
    bySig.set(sig, e)
    order.push(e)
    // One copy per node and scope chain: two embedded resources per layer
    // that both reference the next layer make 2^i copies of layer i, and
    // sixteen layers ran out of stack after a second. Past the budget the
    // unrolling declines and the interpreted engine answers.
    if (order.length > DYN_COPY_BUDGET) { fail = true; return e }
    if (Array.isArray(node)) { for (const x of node) e.copy.push(copyValue(x, base, chain)); return e }
    const out = e.copy
    // Only a schema node reads `$ref` as a reference and carries an `$id`; in
    // a `properties` map those are property names. The index registers
    // every schema node, so that is the test.
    const isSchema = state.nodeBase.has(node)
    for (const k of Object.keys(node)) {
      if (fail) return e
      const v = node[k]
      if (isSchema && (k === '$ref' || k === '$dynamicRef')) {
        if (typeof v !== 'string') { fail = true; return e }
        // Both in one schema and both apply. The copy has one `$ref` slot,
        // and writing the second there dropped the first: declined.
        if (out.$ref !== undefined) { fail = true; return e }
        const t = k === '$ref' ? resolveRef(v, base, state) : resolveDynamic(v, base, chain)
        if (t.node === undefined || t.node === null || (typeof t.node !== 'object' && typeof t.node !== 'boolean') || Array.isArray(t.node)) { fail = true; return e }
        const target = entryFor(t.node, t.base, chain)
        target.referenced = true
        out.$ref = target
        continue
      }
      if (isSchema && DYN_DROP.has(k) && !(k === '$id' && node === root)) continue
      if (isSchema && SKIP_VALUE_KEYS.has(k)) {
        if (v !== null && typeof v === 'object') keptRaw.add(v)
        setOwn(out, k, v)
      } else setOwn(out, k, copyValue(v, base, chain))
    }
    return e
  }
  // A value under a keyword: a schema or a list is copied, anything else
  // (a type name, a limit, a required name) is kept as it is.
  const copyValue = (v, base, chain) => (v !== null && typeof v === 'object') || typeof v === 'boolean' ? entryFor(v, base, chain).copy : v
  const rootBase = state.nodeBase.get(root)
  let rootEntry
  try { rootEntry = entryFor(root, rootBase, [rootBase]) } catch (e) { if (e instanceof RangeError) return null; throw e }
  if (fail) return null
  const rootCopy = rootEntry.copy
  const defsKey = root.$defs && typeof root.$defs === 'object' ? '$defs' : (root.definitions && typeof root.definitions === 'object' ? 'definitions' : '$defs')
  const existing = {}
  let n = 0
  // Only a copy something refers to becomes a definition; the rest sit
  // where they were copied.
  for (const e of order) {
    if (e === rootEntry) { e.name = '#'; continue }
    if (!e.referenced) continue
    let name
    do { name = '__ata_dyn_' + n++ } while (Object.prototype.hasOwnProperty.call(existing, name))
    e.name = name
  }
  // Write the names into the `$ref` slots.
  const seen = new Set()
  const fix = (o) => {
    if (o === null || typeof o !== 'object' || seen.has(o)) return
    seen.add(o)
    if (Array.isArray(o)) { for (const x of o) fix(x); return }
    for (const k of Object.keys(o)) {
      const v = o[k]
      if (k === '$ref' && v !== null && typeof v === 'object' && !Array.isArray(v) && typeof v.sig === 'string') {
        o.$ref = v.name === '#' ? '#' : '#/' + defsKey + '/' + v.name
        continue
      }
      if (!(v !== null && typeof v === 'object' && keptRaw.has(v))) fix(v)
    }
  }
  fix(rootCopy)
  const defs = {}
  for (const e of order) {
    if (e === rootEntry || !e.referenced) continue
    if (typeof e.copy === 'object') fix(e.copy)
    defs[e.name] = e.copy
  }
  rootCopy[defsKey] = defs
  return rootCopy
}

function normalizeRefsWalk(root, schemaMap) {
  const text = JSON.stringify(root)
  const hasRef = text.includes('"$ref"')
  _refFreeLength.set(root, hasRef ? -1 : text.length)
  if (/"\$(?:recursiveRef|recursiveAnchor)"/.test(text)) return null
  // A schema with dynamic references is unrolled by dynamic scope first; the
  // result holds plain local references only.
  if (/"\$(?:dynamicRef|dynamicAnchor)"/.test(text)) return expandDynamicScopes(root, schemaMap)
  if (!hasRef) {
    // Nothing for the walk of normalizePropertyNames, which comes next.
    if (!text.includes('"propertyNames"')) _pnNormalized.set(root, root)
    return root
  }
  if (refsAllPlainLocal(root, text)) return root
  const { indexSchemas, resolveRef } = require('./interpreter')._refInternals
  const state = indexSchemas(root, schemaMap && schemaMap.size ? schemaMap : null)
  const rootDialect = typeof root.$schema === 'string' ? root.$schema.replace(/#$/, '') : null
  // Resolve every reference reachable from the root, following into targets
  // in other documents.
  const names = new Map() // target node -> synthetic name
  const refTarget = new Map() // reference site node -> target node
  const visited = new Set()
  let fail = false
  let dynamic = false
  // `at`: the base of the schema the walk came from. A schema the index did
  // not reach, under a name no keyword reads (`#/$defs/group/item`, which
  // SchemaStore writes), has the base of the resource it sits in. Such a
  // schema's references were left as written, and once its document's
  // references were made local, `#/$defs/s` in a registered document read the
  // root's `s`: an unconstrained one there accepted what the interpreted
  // engine rejects.
  const visit = (node, inNames, at) => {
    if (fail || node === null || typeof node !== 'object' || visited.has(node)) return
    visited.add(node)
    if (Array.isArray(node)) { for (const n of node) visit(n, false, at); return }
    if (node !== root && typeof node.$schema === 'string' && rootDialect !== null && node.$schema.replace(/#$/, '') !== rootDialect) { fail = true; return }
    // A dynamic reference reached through another document is unrolled by
    // scope the same way one in the root is (expandDynamicScopes, below).
    if (node.$recursiveRef !== undefined || node.$recursiveAnchor !== undefined) { fail = true; return }
    if (node.$dynamicRef !== undefined || node.$dynamicAnchor !== undefined) { dynamic = true; return }
    // In the root's own document the generators read such a reference
    // against the root already, as the interpreted engine does.
    const here = state.nodeBase.has(node) ? state.nodeBase.get(node) : at
    if (typeof node.$ref === 'string' && !inNames && (state.nodeBase.has(node) || here !== state.rootBase)) {
      const base = here
      const ref = node.$ref
      const local = base === state.rootBase && (ref === '#' || (DEF_REF.test(ref) && !/[~%]/.test(ref)))
      if (!local) {
        const { node: t, base: tBase } = resolveRef(ref, base, state)
        if (t === undefined || (typeof t !== 'boolean' && (t === null || typeof t !== 'object' || Array.isArray(t)))) { fail = true; return }
        refTarget.set(node, t)
        // The root, however it is spelled, is `#`: a copy of it under its own
        // definitions would contain itself.
        if (t === root) { /* named '#' below */ }
        else if (typeof t === 'object' && !names.has(t)) { names.set(t, null); visit(t, false, tBase) }
        if (typeof t === 'boolean' && !names.has(t)) names.set(t, null)
      }
    }
    for (const k of Object.keys(node)) if (inNames || !SKIP_VALUE_KEYS.has(k)) visit(node[k], !inNames && NAME_MAPS.has(k), here)
  }
  visit(root, false, state.rootBase)
  if (fail) return null
  if (dynamic) return expandDynamicScopes(root, schemaMap)
  if (refTarget.size === 0) return root
  const defsKey = root.$defs && typeof root.$defs === 'object' ? '$defs' : (root.definitions && typeof root.definitions === 'object' ? 'definitions' : '$defs')
  const existing = root[defsKey] && typeof root[defsKey] === 'object' ? root[defsKey] : {}
  let n = 0
  for (const t of names.keys()) {
    let name
    do { name = '__ata_ref_' + n++ } while (Object.prototype.hasOwnProperty.call(existing, name))
    names.set(t, name)
  }
  // The copy: references renamed, nested `$id`s dropped.
  const memo = new Map()
  const walk = (node, inNames) => {
    if (node === null || typeof node !== 'object') return node
    if (memo.has(node)) return memo.get(node)
    if (Array.isArray(node)) {
      const out = []
      memo.set(node, out)
      for (const x of node) out.push(walk(x, false))
      return out
    }
    const out = {}
    memo.set(node, out)
    for (const k of Object.keys(node)) {
      // An identifier is a string. In a map of names (`properties`,
      // `dependentRequired`, a definition container) `$id` is a name like
      // any other and its value a schema or a list: dropping it there
      // dropped the check, and the draft-07 meta-schema, which constrains a
      // property named `$id`, accepted any value for it.
      if (k === '$id' && node !== root && typeof node[k] === 'string') continue
      if (k === '$ref' && refTarget.has(node)) {
        const t = refTarget.get(node)
        out.$ref = t === root ? '#' : '#/' + defsKey + '/' + names.get(t)
        continue
      }
      setOwn(out, k, !inNames && SKIP_VALUE_KEYS.has(k) ? node[k] : walk(node[k], !inNames && NAME_MAPS.has(k)))
    }
    return out
  }
  const out = walk(root, false)
  const defs = { ...(out[defsKey] && typeof out[defsKey] === 'object' ? out[defsKey] : {}) }
  for (const [t, name] of names) defs[name] = typeof t === 'boolean' ? t : walk(t, false)
  out[defsKey] = defs
  return out
}

// What the three generators compile from: the schema with deep local pointers
// turned into definition references, then propertyNames normalized. The same
// for all three, so they decline and agree on the same schemas.
function prepareForCodegen(schema, schemaMap) {
  return normalizePropertyNames(normalizeRefs(schema, schemaMap))
}

const VERDICT_SPLIT = 64 * 1024
// Verdict source above which validate()'s forms call the verdict (heavyDecl).
const HEAVY_CALL_MIN = 32 * 1024
// The schema's size with every local reference followed, each definition
// sized once, annotations left out. A rough measure of the expanded verdict
// source: on SchemaStore that runs about 1.4 times it at the median, and far
// less where allOf merges. Past EXPANDED_SHARE the verdict is generated with
// shared definitions from the start, instead of expanded first and thrown
// away: SARIF comes to 2.1 million, and generating its 2.8 MB of expanded
// source only to discard it was most of a cold first validate() (70 ms of the
// 87 a command line run took to report one error). The bound is set where
// only schemas that split anyway reach it: SARIF 2.1 measures about 706
// thousand, while utcm-monitor (370 thousand) and accelerator (262 thousand)
// stay expanded and keep their speed.
const EXPANDED_SHARE = 400 * 1024
const SIZE_SKIPS = new Set(['$defs', 'definitions', 'description', 'title', 'examples', 'default', '$comment', 'markdownDescription', 'deprecated', 'readOnly', 'writeOnly'])
function expandedChars (root, limit, rootDefs) {
  const defs = rootDefs || (root && (root.$defs || root.definitions)) || {}
  const memo = new Map()
  const size = (n, stack) => {
    if (n === null || typeof n !== 'object') return 8
    let t = 2
    if (Array.isArray(n)) { for (const x of n) { t += size(x, stack) + 1; if (t > limit) return t } return t }
    for (const k of Object.keys(n)) {
      if (SIZE_SKIPS.has(k)) continue
      const v = n[k]
      if (k === '$ref' && typeof v === 'string') {
        const m = /^#\/(?:\$defs|definitions)\/([^/]+)$/.exec(v)
        if (m && defOf(defs, m[1]) !== undefined && !stack.has(m[1])) {
          let d = memo.get(m[1])
          if (d === undefined) { stack.add(m[1]); d = size(defs[m[1]], stack); stack.delete(m[1]); memo.set(m[1], d) }
          t += d
          if (t > limit) return t
          continue
        }
      }
      t += k.length + 3 + size(v, stack)
      if (t > limit) return t
    }
    return t
  }
  return size(root, new Set())
}
function sourceSize (lines, ctx) {
  let n = 0
  for (const l of lines) n += l.length
  for (const l of ctx.preamble) n += l.length
  n += ctx.lc || 0
  if (ctx.deferredChecks) for (const l of ctx.deferredChecks) n += l.length
  return n
}

// The forms of a verdict that can come back to itself or to a definition on a
// cycle. Apart from compileToJSCodegen for the reason given at genCodeNode's
// own branches.
function guardedForms (ctx, checkStr, defSets) {
  let body, liveDecl, liveTail, hybridThunk, resultThunk, tailThunk
  if (ctx.usesRecursion) {
    // Self-recursive: a named body reached through the cycle guard, so data
    // that points back at itself settles instead of exhausting the stack.
    const decl = (ctx.rootFwd ? `${ctx.rootFwd}_f=_validate;` : '') + emitRootGuard('_validate', 'd', 'true') +
      `function _validate_b(d){\n  ${checkStr}\n  return true\n  }\n  `
    const run = emitGuardedRun('return _validate(d)', '', defSets)
    body = `${decl}function _run(d){\n  ${run}\n  }\n  return _run(d)`
    liveDecl = `${decl}function _run(d){\n  ${run}\n  }\n  `
    liveTail = `${liveDecl}return _run`
    // Hybrid: keep the boolean answer, wrap only the outer call
    hybridThunk = () => `${decl}function _run(d){\n  ${run}\n  }\n  return _run(d)?R:E(d)`
    resultThunk = () => `${decl}function _run(d){\n  ${run}\n  }\n  return _run(d)?${RESULT_TRUE}:${RESULT_FALSE}`
    tailThunk = () => `${decl}function _run(d){\n  ${run}\n  }\n  return _run(d)&&__ataTail(d)`
  } else if (defSets.length > 0) {
    // No self-reference at the root, but a def on a cycle can still be
    // re-entered with the same value; the guarded functions need their state.
    const run = emitGuardedRun(`return _body(d)`, '', defSets)
    body = `function _body(d){\n  ${checkStr}\n  return true\n  }\n  function _run(d){\n  ${run}\n  }\n  return _run(d)`
    liveDecl = `function _body(d){\n  ${checkStr}\n  return true\n  }\n  function _run(d){\n  ${run}\n  }\n  `
    liveTail = `${liveDecl}return _run`
    hybridThunk = () => `function _body(d){\n  ${checkStr}\n  return true\n  }\n  function _run(d){\n  ${run}\n  }\n  return _run(d)?R:E(d)`
    resultThunk = () => `function _body(d){\n  ${checkStr}\n  return true\n  }\n  function _run(d){\n  ${run}\n  }\n  return _run(d)?${RESULT_TRUE}:${RESULT_FALSE}`
    tailThunk = () => `function _body(d){\n  ${checkStr}\n  return true\n  }\n  function _run(d){\n  ${run}\n  }\n  return _run(d)&&__ataTail(d)`
  }
  return { body, liveDecl, liveTail, hybridThunk, resultThunk, tailThunk }
}

function compileToJSCodegen(schema, schemaMap, userFormats, opts) {
  const inputSchema = schema
  // The verdict alone takes a self-reference on the same value as true (see
  // breakSelfLoops): the interpreted engine reports the errors of the second
  // visit as well, so the error and combined generators keep declining such a
  // schema and its errors come from that engine.
  schema = prepareForCodegen(schema, schemaMap)
  // Only a schema with definitions can hold a self-reference; the others do
  // not pay for compiling the function on their first schema.
  if (schema !== null && typeof schema === 'object' && (schema.$defs || schema.definitions)) schema = breakSelfLoops(schema)
  if (typeof schema === 'boolean') return schema ? () => true : () => false
  if (typeof schema !== 'object' || schema === null) return null
  // removeAdditional: a verdict function that deletes the keys the remover
  // would delete, in the walk the verdict already makes, instead of rejecting
  // them. Only for schemas where that cannot change an answer; see
  // fusedRemovalNodes.
  let removeNodes = null
  if (opts && opts.removeAdditional) {
    removeNodes = fusedRemovalNodes(schema)
    if (removeNodes === null) return null
  }

  if (!sharedCodegenGate(schema, schemaMap)) return null

  // Collect defs for $ref resolution
  const rootDefs = schema.$defs || schema.definitions || null

  // Bail only on truly unsupported features
  // patternProperties: bail only on boolean sub-schemas or unicode property escapes
  if (schema.patternProperties) {
    for (const [pat, sub] of Object.entries(schema.patternProperties)) {
      if (typeof sub === 'object' && sub !== null && !codegenSafe(sub, schemaMap)) return null
    }
  }
  // dependentSchemas: bail on boolean sub-schemas
  if (schema.dependentSchemas) {
    for (const sub of Object.values(schema.dependentSchemas)) {
      if (typeof sub === 'object' && sub !== null && !codegenSafe(sub, schemaMap)) return null
    }
  }
  if (schema.propertyNames && typeof schema.propertyNames === 'object' && !isSimplePN(schema.propertyNames) && !codegenSafe(schema.propertyNames, schemaMap)) return null

  // Build anchors map for $ref/#anchor and $dynamicRef resolution
  const anchors = {}
  // Root schema's own $dynamicAnchor / $anchor
  if (schema.$dynamicAnchor) anchors['#' + schema.$dynamicAnchor] = schema
  if (schema.$anchor) anchors['#' + schema.$anchor] = schema
  // Draft-07 plain-name anchor: declared as `$id: "#name"`.
  if (typeof schema.$id === 'string' && schema.$id.startsWith('#')) anchors[schema.$id] = schema
  // Anchors from $defs
  if (rootDefs) {
    for (const def of Object.values(rootDefs)) {
      if (def && typeof def === 'object') {
        if (def.$dynamicAnchor) anchors['#' + def.$dynamicAnchor] = def
        if (def.$anchor) anchors['#' + def.$anchor] = def
        if (typeof def.$id === 'string' && def.$id.startsWith('#')) anchors[def.$id] = def
      }
    }
  }
  // Anchors of other registered documents are not added: a plain-name
  // fragment resolves against the base of the resource holding the $ref, so
  // `#frag` in the root never names an anchor declared elsewhere (issue
  // #123). Merging them under `#name` made the generated code check a value
  // against another document's subschema, which the interpreted engine
  // reports as unresolved. A reference that does reach another document
  // (`urn:other#frag`) goes through schemaMap, and a target that holds
  // fragment refs of its own declines (crossDocTarget, subtreeHasLocalRef).

  if (hasUnresolvableRef(schema, rootDefs, anchors, schemaMap, new Set())) return null
  if (needsBaseTracking(schema, schemaMap, new Set())) return null

  // Macro keywords expand into a schema of their own, which this generator
  // does not apply; such a schema stays on the interpreted engine.
  if (opts && opts.keywords && usesMacroKeyword(schema, schemaMap, opts.keywords)) return null
  // Every reference is first expanded where it is used, which is the fastest
  // form for the checks. Past VERDICT_SPLIT of source the function is
  // generated again with each definition referenced from several places
  // written once, as a function in the preamble: expanded, SchemaStore's sarif
  // (79 KB of schema) came to 2.8 MB of verdict source, and compiling it was
  // half of the first validate() call.
  let ctx, lines
  const refFree = _refFreeLength.get(inputSchema)
  const shareFirst = refFree !== undefined && refFree >= 0 && refFree * 8 <= EXPANDED_SHARE
    ? false
    : expandedChars(schema, EXPANDED_SHARE) > EXPANDED_SHARE
  // The key loops' text (nodeKeyLoop) is left out of the measure: bounded by
  // KEY_LOOP_BUDGET, it runs only once documents show many shapes, and
  // counted, it moved expo's configuration into the shared form, slower on
  // every document (346 to 372 ns a check).
  // Only for what this process runs: the verdict, and the full compile its
  // factories come from (opts.local, attachLazyHeavy). The other full compile
  // is what written modules and the source are taken from, and a compile with
  // keywords keeps its own source; both ask Object.prototype at the call.
  const opFrozen = closedFor(!(opts && ((opts.full && !opts.local) || opts.keywords)))
  // A third pass, for a verdict still past twice VERDICT_SPLIT with the
  // definitions shared: a property that references a definition is then
  // sized as the definition (refTargetSize). Renovate's 297 such properties
  // stayed inline, one function of 215 KB that V8 never optimized; a schema
  // that fits is left as it was, since each function is a call per document.
  const parts = removeNodes === null ? inlineParts(schema) : null
  const passes = shareFirst ? [[true, false], [true, true]] : [[false, false], [true, false], [true, true]]
  for (const [share, refSized] of passes) {
    ctx = { refSized, varCounter: 0, helpers: [], helperCode: [], preamble: [], shared: [], closureVars: ['_cpLen'], closureVals: [_cpLen], rootDefs, refStack: new Set(), schemaMap: schemaMap || null, anchors, rootSchema: inputSchema, codegenRoot: schema, userFormats: userFormats || null, removeNodes, inlineParts: parts,
      keywords: (opts && opts.keywords) || null, kwEmitted: null, woven: (opts && opts.woven) || null, wovenDone: null, shareDefs: share, opFrozen, cheapFirst: !!(opts && opts.cheapFirst), live: !(opts && (opts.full || opts.keywords)) }
    if (ctx.keywords) ctx.kwEmitted = new Set()
    if (ctx.woven !== null) {
      ctx.wovenDone = new Set()
      ctx.closureVars.push(...ctx.woven.names)
      ctx.closureVals.push(...ctx.woven.values)
    }
    lines = []
    try {
      genCode(schema, 'd', lines, ctx)
    } catch (e) {
      if (e === DECLINE) return null
      throw e
    }
    const size = sourceSize(lines, ctx) - (ctx.keyLoopChars || 0)
    if (refSized || size <= (share ? 2 * VERDICT_SPLIT : VERDICT_SPLIT)) break
  }
  // Every schema node that carries a custom keyword must have had its check
  // written. A path that inlined a node without going through genCodeNode
  // would drop the keyword and accept what it should reject, so a node that
  // was not reached declines the whole schema to the interpreted engine
  // instead. Unreferenced definitions decline too: slower, never wrong.
  if (ctx.keywords) {
    for (const node of keywordNodes(schema, schemaMap, ctx.keywords)) {
      if (!ctx.kwEmitted.has(node)) return null
    }
  }

  // The same for the checks an extension has written into the nodes.
  if (ctx.woven !== null) for (const node of ctx.woven.nodes.keys()) if (!ctx.wovenDone.has(node)) return null

  // Append deferred checks (additionalProperties, unevaluatedProperties) at the end
  if (ctx.deferredChecks) {
    for (const dc of ctx.deferredChecks) lines.push(dc)
  }

  if (lines.length === 0) { if (hasConstraints(schema, false)) return null; return () => true }

  const checkStr = lines.join('\n  ')
  // An early accept would leave out what an extension wrote after it, here or
  // in a function a part of the walk was moved to.
  if (ctx.woven !== null && (ctx.usesRecursion || ctx.defFns || acceptsEarly(checkStr) ||
      ctx.preamble.some((c) => c.includes(WOVEN) && !(MOVED.test(c) && !acceptsEarly(c.slice(c.indexOf('{') + 1, -MOVED_END.length)))))) return null

  // Regex and helpers are passed as closure variables (not re-created per call)
  const closureNames = ctx.closureVars
  const closureValues = ctx.closureVals

  // Pre-create regex objects once. The pattern text is read with `[^]`: a
  // pattern can hold U+2028, which `.` does not match, and the expression was
  // then never bound (`_re3 is not defined` at the first call).
  for (const code of ctx.helperCode) {
    const safeMatch = code.match(/^const (_re\d+)=__ataSafeRe\(([^]+)\)$/)
    if (safeMatch) {
      closureNames.push(safeMatch[1])
      closureValues.push(compileSafe(JSON.parse(safeMatch[2])))
      continue
    }
    const match = code.match(/^const (_re\d+)=new RegExp\(([^]+?)(?:,'(u)')?\)$/)
    if (match) {
      closureNames.push(match[1])
      closureValues.push(new RegExp(JSON.parse(match[2]), match[3] || ''))
    }
  }

  const defSets = ctx.defFns ? Array.from(ctx.defFns.values()) : []
  const needsGuard = ctx.usesRecursion || defSets.length > 0

  // The hybrid and tail forms are the same checks with different returns. They
  // are built when first asked for, not here: most validators never call
  // validateJSON or get extended, and rewriting and compiling the source twice
  // more on every schema was about a third of what a first call cost.
  let body, hybridThunk, tailThunk, resultThunk
  // The live verdict of a guarded schema declares its functions once, beside
  // the preamble, and returns the entry: written in the body they were made
  // again on every call, three closures per document (jsonld's recursive root
  // spent a third of its 46 ns on them). The source the emitters read, `body`
  // and the forms below, is unchanged.
  let liveTail = null, liveDecl = null
  if (ctx.usesRecursion || defSets.length > 0) {
    ({ body, liveDecl, liveTail, hybridThunk, resultThunk, tailThunk } = guardedForms(ctx, checkStr, defSets))
  } else {
    body = checkStr + '\n  return true'
    hybridThunk = () => replaceTopLevel(checkStr + '\n  return R')
    resultThunk = () => {
      const src = checkStr + '\n  return true'
      // The first email the checks accept goes along with a rejection found
      // after it, so reading the errors does not check that string again
      // (rejoinEmail in lib/js-compiler-errors.js). It is the string that is
      // handed on, not where it was: a document changed in between is read
      // as it is then. A statement of the checks starts its line, which no
      // text of the schema does.
      const noted = rewriteCode(src, /^( *if\(!_em\(([\w$]+)\)\)return false)$/m, (m) => `${m[1]}\n  _pem=${m[2]}`)
      const more = noted === src ? '' : ',_pem'
      return (more && 'let _pem;') + '_no:{' + replaceTopLevel(noted, `return ${RESULT_TRUE}`, 'break _no') + `}\n  return ${RESULT_FALSE.slice(0, -1)}${more})`
    }
    // An early accept inside the checks has to reach the tail too, so every
    // top-level `return true` becomes the tail call, by the same rewrite the
    // hybrid above relies on and test_hybrid_agreement holds to the suite.
    tailThunk = () => replaceTopLevel(checkStr + '\n  return true', 'return __ataTail(d)', 'return false')
  }
  let hybridBodyMemo
  const hybridBody = () => (hybridBodyMemo === undefined ? (hybridBodyMemo = hybridThunk()) : hybridBodyMemo)
  // A large verdict's validate() forms call the verdict instead of carrying a
  // rewritten copy of it. Each rewritten `return false` builds a result, and
  // the copy passed V8's limit for optimizing a function (61,440 bytes of
  // bytecode) where the verdict did not: traefik-v3's validate() stayed in
  // Maglev for good, 3.5 us a call against 1.2 us once optimized. The call is
  // one more per document, nothing beside checks this size.
  const heavyDecl = liveDecl === null && checkStr.length > HEAVY_CALL_MIN ? `function _run(d){\n  ${checkStr}\n  return true\n  }\n  ` : liveDecl

  const guardStr = needsGuard ? emitGuardState() : ''
  let preambleStr = guardStr +
    (ctx.preamble && ctx.preamble.length ? ctx.preamble.join('\n  ') + '\n  ' : '')
  // With an extension's checks in it the function runs here and nowhere else,
  // so it takes the forms the factories of attachHeavy take.
  if (ctx.woven !== null && !_bun) preambleStr = withExpressions(preambleStr)
  // The tag goes in front of what is compiled here, never into the sources
  // the emitters read (_preambleSource, _source).
  // The returned function is written in parentheses so V8 compiles it with
  // the factory, once, instead of pre-parsing it and parsing it again at its
  // first call, which follows at once. Only the text compiled here has them,
  // and not in a full compile, whose verdict is only read for its factories
  // and text (attachLazyHeavy) and never called.
  const tag = seqTag()
  const unread = opts && opts.full && ctx.woven === null
  const fnOpen = unread ? 'return function' : 'return (function', fnClose = unread ? '' : ')'

  try {
    let boolFn
    if (liveTail !== null) {
      const factory = compileFunction(...closureNames, `${tag}${preambleStr}${liveTail}`)
      boolFn = factory(...closureValues)
    } else if (closureNames.length > 0) {
      const factory = compileFunction(...closureNames, `${tag}${preambleStr}${fnOpen}(d){${body}}${fnClose}`)
      boolFn = factory(...closureValues)
    } else {
      const factory = compileFunction(`${tag}${preambleStr}${fnOpen}(d){${body}}${fnClose}`)
      boolFn = factory()
    }

    if (ctx.woven !== null) return boolFn

    // Light by default: the pieces the tiering and standalone paths need
    // (the hybrid, result and tail factories, the source and its parts) are
    // not attached here. They are closures over the generated text, and a
    // validator kept them for as long as it lived: 2.2 of the 3.4 KB a
    // compiled verdict retained, measured over two thousand validators used
    // once. A validator that tiers, or a build that emits it, asks for them
    // through the lazy properties below, which compile the same schema once
    // more in full (`opts.full`), a few hundred microseconds once, and only
    // for the validators that get there. The generator is deterministic, so
    // the full compile writes the same program.
    // A schema with custom keywords compiles in full at once: a keyword's
    // compile form runs per compile, and a second compile at the tier would
    // run it again.
    if (!(opts && opts.full) && !(opts && opts.keywords)) {
      attachLazyHeavy(boolFn, inputSchema, schemaMap, userFormats, opts, !!ctx.usesSafeRe)
      return boolFn
    }
    attachHeavy(boolFn, { ctx, closureNames, closureValues, preambleStr, guardStr, hybridBody, resultThunk, tailThunk, body, liveDecl: heavyDecl, local: !!(opts && opts.local) })
    return boolFn
  } catch {
    return null
  }
}

// Marks a line an extension wrote (`woven`).
const WOVEN = '/*_xw*/'
const MOVED_END = '\n  return true}'
const MOVED = /^function [\w$]+\([\w$]+\)\{[^]*\n  return true\}$/
const acceptsEarly = (code) => replaceTopLevel(code, '@@accept', 'return false').includes('@@accept')
// Whether nothing but the schema's text and richErrors decides what a
// validator's validate() answers: any other option set to something is asked
// for its own function.
function sameByText (v) {
  if (v._verdictTail !== null || v._validateTail !== null) return false
  for (const k in v._options) if (v._options[k] && k !== 'richErrors' && k !== 'schemas') return false
  return true
}
const HEAVY_DATA = ['_source', '_preambleSource', '_preambleGuard', '_preambleParts', '_sharedHelpers', '_hybridSource', '_formatClosures', '_closures']
function attachLazyHeavy (boolFn, schema, schemaMap, userFormats, opts, usesSafeRe) {
  boolFn._usesSafeRe = usesSafeRe
  // One full compile per target engine: a module written for a second engine
  // took the first one's verdict and declared _PN twice.
  //
  // `stays`: for the factories, whose functions stay in this process (the
  // hybrid, validate()'s result form, the extended verdict). Where
  // Object.prototype cannot be extended they come from a compile of their own
  // that does not ask about it and carries no text (closedFor); the text
  // below always asks. Everywhere else the two are the one compile.
  const fullBy = {}
  const full = (stays) => {
    const local = closedFor(stays)
    const by = local ? TARGET_ENGINE + ' local' : TARGET_ENGINE
    return fullBy[by] !== undefined ? fullBy[by] : (fullBy[by] = compileToJSCodegen(schema, schemaMap, userFormats, Object.assign({}, opts || {}, { full: true, local })))
  }
  // The factories are functions that compile in full when called: the
  // callers test for their presence at construction and call them at the
  // tier, and a getter would have compiled at the test.
  boolFn._hybridFactory = (R, E) => { const f = full(true); return f && f._hybridFactory ? f._hybridFactory(R, E) : null }
  const made = (LR, B, W, EE) => { const f = full(true); return f && f._resultFactory ? f._resultFactory(LR, B, W, EE) : null }
  // validate()'s result form depends on the schema's text and on richErrors,
  // so a validator made again from one text takes the function the last one
  // left, warm, where a compile of its own ran cold: 0.12 ms at its 64th call
  // and 1.4 ms over its first hundred thousand (Node 24). Held weakly: it goes
  // with the last validator that uses it.
  const lent = [null, null]
  const holds = (r, fn) => { const v = r.deref(); return v !== undefined && v.validate === fn }
  boolFn._resultFactory = (LR, B, W, EE, by) => {
    if (!by || !sameByText(by)) return made(LR, B, W, EE)
    const i = by._richErrors ? 1 : 0
    let ref = lent[i], fn = ref === null ? undefined : ref.fn.deref()
    if (fn === undefined) {
      fn = made(LR, B, W, EE)
      if (!fn) return fn
      ref = lent[i] = { fn: new WeakRef(fn), by: [] }
    }
    // Plain errors are collected by another function once they are being read
    // (moved), and everyone who holds this one moves with it.
    if (i === 0) {
      if (ref.by.length > 63) ref.by = ref.by.filter((r) => holds(r, fn))
      if (ref.by.length > 63) return made(LR, B, W, EE)
      ref.by.push(new WeakRef(by))
    }
    return fn
  }
  boolFn._resultFactory.moved = (to) => {
    const ref = lent[0], fn = ref === null ? undefined : ref.fn.deref()
    if (fn === undefined) return
    lent[0] = null
    for (const r of ref.by) if (holds(r, fn)) r.deref().validate = to
  }
  // An extension that can say where in the schema its checks belong
  // (`tail.woven`: the schema it read, a copy of it in which each place is a
  // node of its own, the text for a node, by node, and the names it uses) has
  // them written into the walk the verdict makes. Without that, or where a node was
  // not reached, its check runs after the verdict and walks the document again.
  // Asked for twice, once for each method that carries the check. The schema is
  // compared as text, since validators of one text share a compiled verdict.
  let wovenOf = null, woven = null
  boolFn._withTail = (tail) => {
    if (tail.woven && (wovenOf === tail || tail.woven.schema === schema || JSON.stringify(tail.woven.schema) === JSON.stringify(schema))) {
      if (wovenOf !== tail) {
        wovenOf = tail
        woven = compileToJSCodegen(tail.woven.root, schemaMap, userFormats, Object.assign({}, opts || {}, { full: true, local: closedFor(true), woven: tail.woven }))
      }
      if (woven !== null) return woven
    }
    const f = full(true)
    return f && f._withTail ? f._withTail(tail) : null
  }
  for (const k of HEAVY_DATA) Object.defineProperty(boolFn, k, { get () { const f = full(); return f ? f[k] : undefined }, configurable: true, enumerable: false })
}
// The factories and the source, as the full compile attaches them.
function attachHeavy (boolFn, P) {
  const { ctx, closureNames, closureValues, preambleStr, guardStr, hybridBody, resultThunk, tailThunk, body, liveDecl } = P
  // The factories below run in this process and nowhere else, so on V8 they
  // take the forms the verdict takes (hoistOnce, ctx.live); the source at the
  // end keeps the text a written module carries.
  const ranPreamble = _bun ? preambleStr : withExpressions(preambleStr)
  // These factories are compiled later than the verdict, so they take a tag
  // of their own (seqTag).
  const tag = seqTag()
  // A guarded schema's functions are declared once in each factory, as in the
  // live verdict (see compileToJSCodegen), and each form only calls `_run`.
  // In parentheses, as the verdict in compileToJSCodegen.
  const live = (ret, thunk) => (liveDecl ? `${tag}${ranPreamble}${liveDecl}return (function(d){${ret}})` : `${tag}${ranPreamble}return (function(d){${thunk()}})`)
    // The hybrid: same body, return R instead of true, return E(d) instead of
  // false. Compiled on first request; null when that compile is refused, and
  // the caller then assembles from the error functions instead.
  let hybridFactory
  boolFn._hybridFactory = (R, E) => {
    if (hybridFactory === undefined) {
      try {
        hybridFactory = compileFunction(...closureNames, 'R', 'E', live('return _run(d)?R:E(d)', hybridBody))
      } catch {
        hybridFactory = null
      }
    }
    return hybridFactory === null ? null : hybridFactory(...closureValues, R, E)
  }

  // validate() itself: the same checks returning the result objects, for a
  // validator past its first calls (see validator-core). One function per
  // schema means the result is built at an allocation site of its own and
  // nothing between the caller and the checks is shared with other schemas.
  // Shared wrappers are what made reading results slow across many schemas:
  // every validator's calls went through the same few call sites. The
  // rejection is the lazy one, built from the arguments.
  let resultFactory
  // Validators of one schema text share this verdict, and each asks for its
  // validate() here. V8 takes what a function closes over as constants while
  // one function comes from its source, so the first few get a compile, and a
  // tag, of their own: a second took 9.8 ns out of the source of the first
  // and 8.2 out of its own (Node 24). The rest share the last.
  let made = 0
  boolFn._resultFactory = (LR, B, W, EE) => {
    if (made < 4 && resultFactory !== null) {
      made++
      try {
        resultFactory = compileFunction(...closureNames, '__ataLR', '__ataB', '__ataW', '__ataEE', (made > 1 ? seqTag() : '') + live(`return _run(d)?${RESULT_TRUE}:${RESULT_FALSE}`, resultThunk))
      } catch {
        resultFactory = null
      }
    }
    return resultFactory === null ? null : resultFactory(...closureValues, LR, B, W, EE)
  }

  // The same function with one more check where it would return true, for a
  // wrapper that enforces something the schema does not carry (see
  // Validator#_extendVerdict). Calling the check from here rather than from a
  // function around this one is the point: this function is too large for
  // the engine to inline, so a wrapper is a second call on every document,
  // and a rejection never reaches the check at all. Built on first request,
  // since almost no validator is extended. Null when code generation is
  // refused, and the caller composes instead.
  let tailFactory
  boolFn._withTail = (tail) => {
    if (tailFactory === undefined) {
      try {
        tailFactory = compileFunction(...closureNames, '__ataTail', live('return _run(d)&&__ataTail(d)', tailThunk))
      } catch {
        tailFactory = null
      }
    }
    return tailFactory === null ? null : tailFactory(...closureValues, tail)
  }

  // A compile for this process alone may have left out what a written module
  // has to ask (opFrozen), so it carries no text to write.
  if (P.local) return

  // Store source for standalone compilation. Regex declarations are NOT
  // inlined into the body: they are carried by _closures and the emitters
  // declare them once at load scope. Inlining them here put a
  // `const _reN=__ataSafeRe(...)` inside the emitted function, which
  // shadowed the module-scope binding and recompiled the pattern on every
  // call, 25x on a schema with one pattern.
  const emitHelpers = ctx.helperCode.filter((c) => !/^const _re\d+=(?:__ataSafeRe|new RegExp)\(/.test(c))
  const helperStr = emitHelpers.length ? emitHelpers.join('\n  ') + '\n  ' : ''
  boolFn._source = helperStr + body
  boolFn._preambleSource = preambleStr
  boolFn._preambleGuard = guardStr
  boolFn._preambleParts = ctx.preamble ? ctx.preamble.slice() : []
  boolFn._sharedHelpers = ctx.shared ? ctx.shared.slice() : []
  Object.defineProperty(boolFn, '_hybridSource', {
    get: () => helperStr + hybridBody(),
    configurable: true,
    enumerable: false,
  })
  boolFn._usesSafeRe = !!ctx.usesSafeRe
  // Custom-format closure entries that the bundle output needs to recreate.
  // Stored as { name, fn } so consumers can serialize via Function#toString.
  if (ctx.userFormats) {
    const fmtEntries = []
    for (let i = 0; i < closureNames.length; i++) {
      if (closureNames[i].startsWith('_uf_')) {
        // The format's own name, so an emitter can look it up at runtime
        // instead of embedding the function.
        fmtEntries.push({ name: closureNames[i], fn: closureValues[i], format: formatNameOf(ctx, closureNames[i]) })
      }
    }
    if (fmtEntries.length) boolFn._formatClosures = fmtEntries
  }
  // Closure variables (regex, sub-validators, sets) referenced in _source that
  // standalone module output must declare. Excludes _cpLen (emitted by _CP_LEN_SOURCE)
  // and _uf_* (emitted via _formatClosures).
  {
    const entries = []
    for (let i = 0; i < closureNames.length; i++) {
      const name = closureNames[i]
      if (name === '_cpLen' || name.startsWith('_uf_')) continue
      entries.push({ name, val: closureValues[i] })
    }
    if (entries.length) boolFn._closures = entries
  }

}

// Replace top-level `return false` → `return E(d)` and `return true` → `return R`.
// Tracks function nesting depth to preserve nested function internals.
const RESULT_TRUE = '{valid:true,data:d,errors:__ataEE}'
const RESULT_FALSE = 'new __ataLR(__ataB,d,__ataW)'
// The end of the string literal that starts at `i` (a quote character), or
// the end of the code when it does not close.
function skipString(code, i) {
  const q = code[i]
  let j = i + 1
  while (j < code.length) {
    const c = code[j]
    if (c === '\\') { j += 2; continue }
    if (c === q) return j + 1
    j++
  }
  return code.length
}

// Generated code holds text of the schema inside its literals: a property
// name in `d["name"]`, the members of an enum, a constant, a pattern's source.
// A rewrite of generated code (a `return false` that becomes a `break`, a
// parameter that becomes a local) must not read that text as code. A property
// called `_av` under an anyOf was renamed with the branch's parameter, so the
// branch asked about another property and the document was accepted; one
// called `return false` had its name rewritten the same way.
//
// maskLiterals returns the code with the inside of every string, template and
// regular expression literal replaced by U+0000, at the same length, so a
// place found in the masked text is the same place in the code. The quotes
// and slashes stay. Comments are code here: the markers the error generator
// writes are comments. A regular expression literal has to be told from a
// division because the built-in formats write literals with quotes in them
// (`/^"([ !#-[\]-~]|\\[ -~])*"(?=@)/` in the email check), and a scan that
// took such a quote for a string would lose its place. Text this cannot
// follow declines the compile.
const LIT_DQ = /"(?:[^"\\]|\\[\s\S])*"/y
const LIT_SQ = /'(?:[^'\\]|\\[\s\S])*'/y
const LIT_RX_CALL = /[gimsuyd]*\.(?:test|exec)\(/y
const LIT_RX = /\/(?:[^/\\[\n]|\\.|\[(?:[^\]\\\n]|\\.)*\])+\//y
const BEFORE_RX = /(?:^|[(,=:[!&|?{};+\-*%<>~^]|\b(?:return|typeof|case|in|of|else|do|void|instanceof|delete|throw|new))\s*$/
const LIT_FILL = '\0'
const LIT_FILLS = []
// The last text read and its answer: a step that asks whether a piece is
// there and then rewrites it, or that rewrites nothing, reads one text twice.
let rangedCode = null
let rangedList = null
let maskedCode = null
let maskedText = null
// The insides of the literals of `code`, as a flat list of where each starts
// and ends.
function literalRanges (code) {
  if (code === rangedCode) return rangedList
  const n = code.length
  const out = []
  // Where each character that opens a literal or a comment comes next, and
  // the next backslash: found by search, which reads a long text many times
  // faster than a loop over its characters.
  const next = (ch, from) => { const k = code.indexOf(ch, from); return k < 0 ? n : k }
  let nd = next('"', 0), ns = next("'", 0), nl = next('/', 0), nb = next('`', 0), nx = next('\\', 0)
  for (;;) {
    const i = Math.min(nd, ns, nl, nb)
    if (i >= n) break
    const c = code.charCodeAt(i)
    let j
    let resume = -1
    if (c === 47) {
      const d = code.charCodeAt(i + 1)
      if (d === 42) {
        const e = code.indexOf('*/', i + 2)
        if (e < 0) throw DECLINE
        resume = e + 2
      } else if (d === 47) {
        const e = code.indexOf('\n', i)
        resume = e < 0 ? n : e
      } else {
        // After a `)`, a `]` or a name a slash divides, unless what follows
        // is an expression that is called on at once (`if(x)/re/.test(v)`).
        let divides = false
        if (!BEFORE_RX.test(code.slice(i > 24 ? i - 24 : 0, i))) {
          LIT_RX.lastIndex = i
          if (!LIT_RX.test(code)) divides = true
          else { LIT_RX_CALL.lastIndex = LIT_RX.lastIndex; if (!LIT_RX_CALL.test(code)) divides = true }
        }
        if (divides) resume = i + 1
        else {
          LIT_RX.lastIndex = i
          if (!LIT_RX.test(code)) throw DECLINE
          j = LIT_RX.lastIndex
        }
      }
    } else if (c === 96) {
      j = templateEnd(code, i)
      if (j < 0) throw DECLINE
    } else {
      // A string: to its closing quote, a backslash taking the next character.
      j = code.indexOf(c === 34 ? '"' : "'", i + 1)
      if (j < 0) throw DECLINE
      if (nx < i) nx = next('\\', i)
      if (nx < j) {
        j = i + 1
        for (;;) {
          if (j >= n) throw DECLINE
          const e = code.charCodeAt(j)
          if (e === c) break
          j += e === 92 ? 2 : 1
        }
      }
      j++
    }
    if (resume < 0) {
      if (j - i > 2) out.push(i + 1, j - 1)
      resume = j
    }
    if (nd < resume) nd = next('"', resume)
    if (ns < resume) ns = next("'", resume)
    if (nl < resume) nl = next('/', resume)
    if (nb < resume) nb = next('`', resume)
  }
  rangedCode = code
  return (rangedList = out)
}
// Whether the character at `at` is inside a literal of those ranges.
function inLiteral (ranges, at) {
  let lo = 0
  let hi = ranges.length >> 1
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (ranges[2 * mid + 1] <= at) lo = mid + 1
    else hi = mid
  }
  return lo < (ranges.length >> 1) && ranges[2 * lo] <= at
}
function maskLiterals (code) {
  if (code === maskedCode) return maskedText
  const ranges = literalRanges(code)
  maskedCode = code
  if (ranges.length === 0) return (maskedText = code)
  const out = []
  let last = 0
  for (let r = 0; r < ranges.length; r += 2) {
    const k = ranges[r + 1] - ranges[r]
    out.push(code.slice(last, ranges[r]), k < 64 ? (LIT_FILLS[k] || (LIT_FILLS[k] = LIT_FILL.repeat(k))) : LIT_FILL.repeat(k))
    last = ranges[r + 1]
  }
  out.push(code.slice(last))
  return (maskedText = out.join(''))
}
// The end of the template literal that opens at `i`, or -1. A `${` opens code
// again, which can hold strings and templates of its own.
function templateEnd (code, i) {
  let j = i + 1
  while (j < code.length) {
    const c = code.charCodeAt(j)
    if (c === 92) { j += 2; continue }
    if (c === 96) return j + 1
    if (c === 36 && code.charCodeAt(j + 1) === 123) {
      let depth = 1
      j += 2
      while (j < code.length && depth > 0) {
        const d = code.charCodeAt(j)
        if (d === 96) { j = templateEnd(code, j); if (j < 0) return -1; continue }
        if (d === 34 || d === 39) {
          const re = d === 34 ? LIT_DQ : LIT_SQ
          re.lastIndex = j
          if (!re.test(code)) return -1
          j = re.lastIndex
          continue
        }
        if (d === 123) depth++
        else if (d === 125) depth--
        j++
      }
      continue
    }
    j++
  }
  return -1
}
// The end of the literal that opens at `i` of a masked text, or -1 when no
// literal opens there.
function literalEnd (masked, i) {
  const c = masked.charCodeAt(i)
  if (c !== 34 && c !== 39 && c !== 96 && c !== 47) return -1
  const n = masked.charCodeAt(i + 1)
  if (n === 0) {
    let j = i + 2
    while (masked.charCodeAt(j) === 0) j++
    return j + 1
  }
  return n === c && c !== 47 ? i + 2 : -1
}
// `code` with every `find` outside a literal replaced. `find` is a text or a
// global expression; `to` is the text to write, taken as it is, or a function
// of the match. The match is made on the masked text, so a group never holds
// the inside of a literal. With `raw` the match is made on the code itself,
// for a `find` that spells out a literal the generator wrote (`code:'ATA1001',`),
// and counts only where it starts in code: what starts inside a literal is the
// schema's text.
function rewriteCode (code, find, to, raw) {
  let out = ''
  let last = 0
  if (typeof find === 'string') {
    if (code.indexOf(find) === -1) return code
    const ranges = raw ? literalRanges(code) : null
    const hay = raw ? code : maskLiterals(code)
    for (let i = hay.indexOf(find); i !== -1; i = hay.indexOf(find, i + find.length)) {
      if (raw && inLiteral(ranges, i)) { i -= find.length - 1; continue }
      out += code.slice(last, i) + (typeof to === 'function' ? to(find) : to)
      last = i + find.length
    }
    return last === 0 ? code : out + code.slice(last)
  }
  find.lastIndex = 0
  if (!find.test(code)) return code
  find.lastIndex = 0
  const ranges = raw ? literalRanges(code) : null
  const hay = raw ? code : maskLiterals(code)
  for (let m; (m = find.exec(hay)) !== null;) {
    if (m[0].length === 0) find.lastIndex++
    if (raw && inLiteral(ranges, m.index)) { if (find.global) continue; break }
    out += code.slice(last, m.index) + (typeof to === 'function' ? to(m) : to)
    last = m.index + m[0].length
    if (!find.global) break
  }
  find.lastIndex = 0
  return last === 0 && out === '' ? code : out + code.slice(last)
}
// The same for the text of a whole module, which can hold code this does
// not read (the source of a format function the caller registered): where
// the text cannot be followed the rewrite is made as it was before, over all
// of it.
function rewriteCodeLoose (code, find, to, raw) {
  try {
    return rewriteCode(code, find, to, raw)
  } catch (e) {
    if (e !== DECLINE) throw e
    if (typeof find === 'string') return code.split(find).join(typeof to === 'function' ? to(find) : to)
    return code.replace(find, typeof to === 'function' ? (...a) => to(a) : () => to)
  }
}
// Every text of `finds` cut out of `code` where it starts in code, from one
// reading of it: a module's shared declarations, each of which was a reading
// of the whole module.
function cutCodeLoose (code, finds) {
  let ranges
  try { ranges = literalRanges(code) } catch (e) {
    if (e !== DECLINE) throw e
    for (const f of finds) code = code.split(f).join('')
    return code
  }
  const hits = []
  for (const f of finds) {
    if (f.length === 0) continue
    for (let i = code.indexOf(f); i !== -1; i = code.indexOf(f, i + 1)) if (!inLiteral(ranges, i)) { hits.push([i, i + f.length]); i += f.length - 1 }
  }
  if (hits.length === 0) return code
  hits.sort((x, y) => x[0] - y[0])
  let out = ''
  let last = 0
  for (const [from, to] of hits) {
    if (from < last) continue
    out += code.slice(last, from)
    last = to
  }
  out += code.slice(last)
  // A cut that joined two pieces into one of the texts: one by one, as before.
  for (const f of finds) if (f.length !== 0 && out.indexOf(f) !== -1) out = rewriteCodeLoose(out, f, '', true)
  return out
}
function maskLiteralsLoose (code) {
  try { return maskLiterals(code) } catch (e) { if (e !== DECLINE) throw e; return code }
}
// Whether `find` occurs in `code` outside a literal.
function codeHas (code, find) {
  if (typeof find === 'string') return code.indexOf(find) !== -1 && maskLiterals(code).indexOf(find) !== -1
  find.lastIndex = 0
  if (!find.test(code)) return false
  find.lastIndex = 0
  const r = find.test(maskLiterals(code))
  find.lastIndex = 0
  return r
}

function replaceTopLevel(code, onTrue = 'return R', onFalse = 'return E(d)') {
  // Read off the masked text (maskLiterals): a literal is copied as it is. A
  // property called `function` reads `d["function"]`, and the scan took the
  // word for a nested function and left every return after it alone, so the
  // hybrid returned a bare `false` where a result was due: validateJSON
  // answered `false` instead of a rejection for such schemas. Text such as
  // `return false` or a brace inside a string is not code either, and nor is
  // a quote inside a regular expression literal the start of a string.
  const mk = maskLiterals(code)
  let result = '', i = 0
  while (i < code.length) {
    const lit = literalEnd(mk, i)
    if (lit !== -1) {
      result += code.slice(i, lit)
      i = lit
      continue
    }
    const ch = code[i]
    // A nested closure keeps its own returns. Both spellings count: a
    // `function` keyword and an arrow with a block body. The inline pattern
    // compiler emits `(()=>{...return false...return true})()` and rewriting
    // those returns turned the arrow's boolean into an object, which made
    // `!(cond && obj)` false and let the hybrid accept what the boolean
    // program rejected.
    const isFunctionKw = mk.startsWith('function', i) && (i === 0 || /[^a-zA-Z_$]/.test(mk[i - 1])) && !/[a-zA-Z0-9_$]/.test(mk[i + 8] || '')
    const isArrowBlock = mk.startsWith('=>{', i)
    if (isFunctionKw || isArrowBlock) {
      // Skip to the opening brace, then track all braces inside the body,
      // literals skipped as above.
      let j = isArrowBlock ? i + 2 : i + 8
      while (j < mk.length && mk[j] !== '{') j++
      result += code.slice(i, j + 1)
      i = j + 1
      let braceDepth = 1
      const from = i
      while (i < mk.length && braceDepth > 0) {
        const k = literalEnd(mk, i)
        if (k !== -1) { i = k; continue }
        const c = mk[i]
        if (c === '{') braceDepth++
        else if (c === '}') braceDepth--
        i++
      }
      result += code.slice(from, i)
    } else if (mk.startsWith('return false', i) && (i + 12 >= mk.length || !/[a-zA-Z0-9_$]/.test(mk[i + 12]))) {
      result += onFalse
      i += 12
    } else if (mk.startsWith('return true', i) && (i + 11 >= mk.length || !/[a-zA-Z0-9_$]/.test(mk[i + 11]))) {
      result += onTrue
      i += 11
    } else {
      result += ch
      i++
    }
  }
  return result
}

// Returns true if a property sub-schema will generate 2+ lines that each access v,
// meaning a local variable hoist is worthwhile.
// A required object or array whose checks read it many times: into a local,
// once. Reading \`d["customer"]\` afresh on every line cost a plain order
// verdict 42 percent, since a helper call between two reads (a prototype
// check, a length count) keeps V8 from reusing the first. A reference or an
// allOf, and an object beside composition, too: the prototype read after a
// property (protoIs) folds only when both reads are of one value, and over
// `d["x"]` written out twice it stayed a call, which made six parts in $defs
// twice the cost of the same parts inline.
// Whether checking a value against `prop` runs no code of the caller's: its
// type lets in no object, and no combinator, keyword or format function is asked.
const VALUE_TYPES = new Set(['string', 'number', 'integer', 'boolean', 'null'])
function plainValue (prop, ctx) {
  return !ctx.keywords && !ctx.userFormats && [].concat(prop.type).every((t) => VALUE_TYPES.has(t)) &&
    !['$ref', '$dynamicRef', 'allOf', 'anyOf', 'oneOf', 'not', 'if'].some((k) => prop[k] !== undefined)
}
function isPlainContainer(schema) {
  if (typeof schema !== 'object' || schema === null) return false
  if (typeof schema.$ref === 'string' || Array.isArray(schema.allOf)) return true
  return !!(schema.properties || schema.required || schema.items || schema.prefixItems)
}

function needsLocal(schema) {
  if (typeof schema !== 'object' || schema === null) return false
  // If it has $ref, allOf, anyOf etc., genCode handles it — don't hoist
  if (schema.$ref || schema.allOf || schema.anyOf || schema.oneOf || schema.if) return false
  if (schema.properties || schema.items || schema.prefixItems) return false
  const types = schema.type ? (Array.isArray(schema.type) ? schema.type : [schema.type]) : null
  if (!types || types.length !== 1) return false
  const t = types[0]
  let checkCount = 1 // type check itself
  if (t === 'string') {
    if (schema.minLength !== undefined) checkCount++
    if (schema.maxLength !== undefined) checkCount++
    if (schema.pattern) checkCount++
    if (schema.format !== undefined) checkCount++
  } else if (t === 'integer' || t === 'number') {
    if (schema.minimum !== undefined) checkCount++
    if (schema.maximum !== undefined) checkCount++
    if (schema.exclusiveMinimum !== undefined) checkCount++
    if (schema.exclusiveMaximum !== undefined) checkCount++
    if (schema.multipleOf !== undefined) checkCount++
  }
  return checkCount >= 2
}

// Try to generate a single combined check for simple leaf schemas.
// Returns a string like "{const _v=d["x"];if(typeof _v!=='string'||_v.length<1||_v.length>100)return false}"
// or null if the schema is too complex.
function tryGenCombined(schema, access, ctx) {
  if (typeof schema !== 'object' || schema === null) return null
  // Only handle simple leaf schemas with a single type and basic constraints
  if (schema.$ref || schema.$dynamicRef || schema.$recursiveRef || schema.allOf || schema.anyOf || schema.oneOf || schema.if) return null
  if (schema.properties || schema.items || schema.prefixItems || schema.patternProperties) return null
  if (schema.enum || schema.const !== undefined) return null
  if (schema.not || schema.dependentRequired || schema.dependentSchemas) return null
  const types = schema.type ? (Array.isArray(schema.type) ? schema.type : [schema.type]) : null
  if (!types || types.length !== 1) return null
  const t = types[0]

  // If access is already a simple identifier (optional-property hoist, a `_o0`
  // or similar), skip the `{const _v = access}` wrapping and use it directly.
  const isIdent = /^_[a-zA-Z]\w*$/.test(access)
  const bind = (conds) => isIdent
    ? `if(${rewriteCode(conds.join('||'), /\b_v\b/g, access)})return false`
    : `{const _v=${access};if(${conds.join('||')})return false}`

  if (t === 'string') {
    if (schema.pattern || schema.format !== undefined) return null
    // s.length is an upper bound on cpLen and at least cpLen / 2 (worst case
    // all-surrogate). Use s.length fast paths and only call _cpLen in the
    // uncertain band; ASCII strings (>99% of real data) skip _cpLen entirely.
    if (schema.minLength !== undefined && schema.maxLength !== undefined) {
      const M = +numLit(schema.minLength)
      const X = +numLit(schema.maxLength)
      const v2 = isIdent ? access : '_v'
      const prelude = isIdent ? '' : `const _v=${access};`
      return `{${prelude}if(typeof ${v2}!=='string')return false;${lengthBand(v2, '_lv', M, X)}}`
    }
    const conds = [`typeof _v!=='string'`]
    if (schema.minLength !== undefined && schema.minLength > 0) {
      const M = +numLit(schema.minLength)
      conds.push(tooShort('_v', M))
    }
    if (schema.maxLength !== undefined) {
      const X = +numLit(schema.maxLength)
      conds.push(tooLong('_v', X))
    }
    if (conds.length < 2) return null
    return bind(conds)
  }

  if (t === 'integer') {
    const conds = [`!Number.isInteger(_v)`]
    if (schema.minimum !== undefined) conds.push(`_v<${numLit(schema.minimum)}`)
    if (schema.maximum !== undefined) conds.push(`_v>${numLit(schema.maximum)}`)
    if (schema.exclusiveMinimum !== undefined) conds.push(`_v<=${numLit(schema.exclusiveMinimum)}`)
    if (schema.exclusiveMaximum !== undefined) conds.push(`_v>=${numLit(schema.exclusiveMaximum)}`)
    if (schema.multipleOf !== undefined) conds.push(`(${multipleOfBad(ctx, '_v', schema.multipleOf)})`)
    if (conds.length < 2) return null
    return bind(conds)
  }

  if (t === 'number') {
    const conds = [`!Number.isFinite(_v)`]
    if (schema.minimum !== undefined) conds.push(`_v<${numLit(schema.minimum)}`)
    if (schema.maximum !== undefined) conds.push(`_v>${numLit(schema.maximum)}`)
    if (schema.exclusiveMinimum !== undefined) conds.push(`_v<=${numLit(schema.exclusiveMinimum)}`)
    if (schema.exclusiveMaximum !== undefined) conds.push(`_v>=${numLit(schema.exclusiveMaximum)}`)
    if (schema.multipleOf !== undefined) conds.push(`(${multipleOfBad(ctx, '_v', schema.multipleOf)})`)
    if (conds.length < 2) return null
    return bind(conds)
  }

  return null
}

// Deferred checks (additionalProperties, unevaluatedProperties, ...) reference
// the current node variable (`${v}`). Deferring them to the end of the root
// function is only safe when we're at the root (`v === 'd'`). For nested
// nodes, emit inline so block-scoped variables like `_o0` stay in scope.
function _deferOrInline(ctx, lines, v, check) {
  // Deferring is only sound at the top level of the root function. Inside a
  // conditional applicator (dependentSchemas) the check must stay in its block.
  // Nor inside a verdict generated for a subschema (nestedGenCode, the inline
  // annotation verdicts of run-time unevaluatedProperties): those lines go
  // into a block or a function of their own and nothing flushes the deferred
  // list for them, so a deferred check was dropped. A branch of an anyOf with
  // `additionalProperties: { const: true }` at the root then read as holding
  // for every object, and unevaluatedProperties accepted what it evaluated.
  if (v === 'd' && !ctx.condDepth && !ctx.nestedBoolean) {
    if (!ctx.deferredChecks) ctx.deferredChecks = []
    ctx.deferredChecks.push(check)
  } else {
    lines.push(check)
  }
}

// knownType: if parent already verified the type, skip redundant guards.
// 'object' = we know v is a non-null non-array object
// 'array'  = we know v is an array
// 'string' / 'number' / 'integer' = we know the primitive type
// Custom keywords (the `keywords` option, normalized by lib/keywords.js) as
// calls into the caller's functions, threaded in as closure variables the way
// user formats are. Each check is built here with the interpreter's own
// semantics, so the two engines cannot disagree on one: the keyword is skipped
// for data outside its declared types (the interpreter's type bits), the
// compile form is built once per schema node, and any errors the function
// leaves on itself are cleared after the call, as runCustomV does. Written
// first in the node, before anything that could return early.
// The interpreter's type bits (lib/interpreter.js typeBit and dataBits),
// copied rather than required: loading the interpreter added about a
// millisecond to the first call of a schema that never needs it.
// tests/test_custom_keyword_codegen.js holds the copies equal to the originals.
const KW_T_ANY = 127
function kwTypeBit (name) {
  switch (name) {
    case 'string': return 1
    case 'number': return 2
    case 'integer': return 4
    case 'boolean': return 8
    case 'null': return 16
    case 'object': return 32
    case 'array': return 64
    default: return KW_T_ANY
  }
}
function kwDataBits (d) {
  switch (typeof d) {
    case 'string': return 1
    case 'number':
      if (!isFinite(d)) return 0
      return Number.isInteger(d) ? 2 | 4 : 2
    case 'boolean': return 8
    case 'object':
      if (d === null) return 16
      return Array.isArray(d) ? 64 : 32
    default: return 0
  }
}
function genCustomKeywords (schema, v, lines, ctx) {
  for (const key of Object.keys(schema)) {
    const def = ctx.keywords[key]
    if (def === undefined || def.macro !== null) continue
    const value = schema[key]
    const dataBits = kwDataBits
    const T_ANY = KW_T_ANY
    let mask = T_ANY
    if (def.types !== null) {
      mask = 0
      for (const t of def.types) mask |= kwTypeBit(t)
    }
    let fn
    if (def.compile !== null) {
      fn = def.compile(value, schema)
      if (typeof fn !== 'function') throw new Error(`keyword "${key}": compile must return a function`)
    } else {
      const validate = def.validate
      fn = (data) => validate(value, data, schema)
      fn.source = validate
    }
    const holder = () => fn.source || fn
    const check = mask === T_ANY
      ? (data) => { const ok = fn(data); const h = holder(); if (h.errors) h.errors = null; return !!ok }
      : (data) => {
          if ((dataBits(data) & mask) === 0) return true
          const ok = fn(data); const h = holder(); if (h.errors) h.errors = null; return !!ok
        }
    const name = '_kwc' + ctx.closureVars.length
    ctx.closureVars.push(name)
    ctx.closureVals.push(check)
    lines.push(`if(!${name}(${v}))return false`)
  }
  ctx.kwEmitted.add(schema)
}

// Map keys under these are names, not keywords (lib/keywords.js NAME_MAPS).
const KW_NAME_MAPS = new Set([
  'properties', 'patternProperties', '$defs', 'definitions',
  'dependentSchemas', 'dependentRequired', 'dependencies', 'propertyDependencies',
])
function forEachKeywordNode (schema, schemaMap, keywords, visit) {
  const seen = new Set()
  const walk = (node, keysAreNames) => {
    if (node === null || typeof node !== 'object' || seen.has(node)) return
    seen.add(node)
    if (Array.isArray(node)) { for (const item of node) walk(item, false); return }
    let has = false
    for (const key of Object.keys(node)) {
      if (!keysAreNames && keywords[key] !== undefined) has = true
      const val = node[key]
      if (val !== null && typeof val === 'object') walk(val, !keysAreNames && KW_NAME_MAPS.has(key))
    }
    if (has) visit(node)
  }
  walk(schema, false)
  if (schemaMap) for (const s of schemaMap.values()) walk(s, false)
}
function keywordNodes (schema, schemaMap, keywords) {
  const out = []
  forEachKeywordNode(schema, schemaMap, keywords, (n) => out.push(n))
  return out
}
function usesMacroKeyword (schema, schemaMap, keywords) {
  let macro = false
  forEachKeywordNode(schema, schemaMap, keywords, (n) => {
    for (const key of Object.keys(n)) if (keywords[key] !== undefined && keywords[key].macro !== null) macro = true
  })
  return macro
}

function genCode(schema, v, lines, ctx, knownType) {
  return withPlain(schema, v, lines, ctx, () => genCodeNode(schema, v, lines, ctx, knownType))
}
// Whether lib/pattern-scanners.js is worth loading for this text: every pattern
// it has a scanner for holds an `@` (tests/test_pattern_scanners.js keeps this so).
const mayHaveScanner = (p) => typeof p === 'string' && p.includes('@')

// Branches of genCodeNode that few schemas take, apart from it: the engine
// compiles a function whole on its first call, the branches it will not take
// included, and genCodeNode runs in every process's first validate().
function genConst (cv, v, lines, ctx) {
  if (cv === null || typeof cv !== 'object') {
    lines.push(`if(${v}!==${JSON.stringify(cv)})return false`)
  } else {
    // Structural comparison against a value parsed once, so the hot path
    // neither builds a closure nor serializes the instance.
    lines.push(`if(!${emitDeq(ctx)}(${v},${emitConstant(ctx, cv)}))return false`)
  }
}
function genRequiredAlone (schema, v, lines, ctx, isObj) {
  const checks = schema.required.map(key => `${v}[${JSON.stringify(key)}]===undefined||!${ownGuard(ctx, v, key)}`)
  if (isObj) {
    lines.push(`if(${checks.join('||')})return false`)
  } else {
    // required applies to objects only; other types are ignored.
    lines.push(`if(typeof ${v}==='object'&&${v}!==null&&!Array.isArray(${v})&&(${checks.join('||')}))return false`)
  }
}
function genEarlyKeyCount (schema, v, lines, ctx) {
  const evalResult = evaluatedFor(schema, ctx)
  if (!evalResult.dynamic && !evalResult.allProps) {
    const knownKeys = evalResult.props
    const propCount = knownKeys.length
    const allRequired = schema.required.length >= propCount &&
      knownKeys.every(k => schema.required.includes(k))
    if (allRequired && propCount > 0) {
      lines.push(exactKeys(ctx, v, knownKeys))
      return true // this node emitted its key count already
    }
  }
  return false
}
function genLength (schema, v, lines, ctx, isStr) {
  if (schema.minLength !== undefined && schema.maxLength !== undefined) {
    const M = +numLit(schema.minLength)
    const X = +numLit(schema.maxLength)
    const li = ctx.varCounter++
    const lv = `_l${li}`
    const body = `{${lengthBand(v, lv, M, X)}}`
    lines.push(isStr ? body : `if(typeof ${v}==='string')${body}`)
  } else {
    if (schema.minLength !== undefined && schema.minLength > 0) {
      const M = +numLit(schema.minLength)
      const body = `if(${tooShort(v, M)})return false`
      lines.push(isStr ? body : `if(typeof ${v}==='string'){${body}}`)
    }
    if (schema.maxLength !== undefined) {
      const X = +numLit(schema.maxLength)
      const body = `if(${tooLong(v, X)})return false`
      lines.push(isStr ? body : `if(typeof ${v}==='string'){${body}}`)
    }
  }
}
function genPatternScanner (schema, v, lines, ctx, isStr, scan) {
  const pattern = JSON.stringify(schema.pattern)
  if (!ctx.regExpMap.has(pattern)) {
    const ri = ctx.varCounter++
    ctx.regExpMap.set(pattern, ri)
    ctx.helperCode.push(`const _re${ri}=new RegExp(${pattern}${reFlagArg(pattern)})`)
  }
  const name = `_ps${ctx.regExpMap.get(pattern)}`
  if (!ctx.scanMap) ctx.scanMap = new Set()
  if (!ctx.scanMap.has(name)) { ctx.scanMap.add(name); ctx.preamble.push(`const ${name}=${scan}`) }
  lines.push(isStr ? `if(!${name}(${v}))return false` : `if(typeof ${v}==='string'&&!${name}(${v}))return false`)
}
function genDependentRequired (schema, v, lines, ctx, objGuard) {
  for (const [key, deps] of Object.entries(schema.dependentRequired)) {
    const depChecks = deps.map(d => `!${presentKeyExpr(ctx, v, d)}`).join('||')
    // An empty list asks for nothing; written, it was `if(...&&())`, which no
    // engine parses, and the whole schema declined for it.
    if (depChecks !== '') lines.push(`if(${objGuard}${presentKeyExpr(ctx, v, key)}&&(${depChecks}))return false`)
  }
}
function genUntypedProperty (key, prop, fn, requiredSet, v, out, ctx) {
  // A value not known to be an object (tested once above): the key test
  // first, as before, then the value, read once. An absent key costs
  // what it did; a key holding undefined is skipped. A required key is
  // there on any object that got this far, so its value is read first
  // and only then asked whether it is the object's own: one test fewer,
  // and the read an absent key would make expensive does not happen.
  const oi = ctx.varCounter++
  const local = `_o${oi}`
  if (requiredSet.has(key)) out.push(`{const ${local}=${v}[${JSON.stringify(key)}];if(${local}!==undefined&&${ownGuard(ctx, v, key)}){`)
  else out.push(`if(${ownKeyExpr(ctx, v, key)}){const ${local}=${v}[${JSON.stringify(key)}];if(${local}!==undefined){`)
  if (fn) out.push(`if(!${fn}(${local}))return false`)
  else genCode(prop, local, out, ctx)
  out.push(`}}`)
}
// `pattern` as a call to its expression, one per compiled function.
function genPatternExpression (schema, v, lines, ctx, isStr) {
  const pattern = JSON.stringify(schema.pattern);
  if (!ctx.regExpMap.has(pattern)) {
    const ri = ctx.varCounter++
    ctx.regExpMap.set(pattern, ri)
    if (useSafeEngine(schema.pattern)) {
      ctx.helperCode.push(`const _re${ri}=__ataSafeRe(${pattern})`);
      ctx.usesSafeRe = true
    } else {
      ctx.helperCode.push(`const _re${ri}=new RegExp(${pattern}${reFlagArg(pattern)})`);
    }
  }
  const ri = ctx.regExpMap.get(pattern);
  lines.push(isStr ? `if(!_re${ri}.test(${v}))return false` : `if(typeof ${v}==='string'&&!_re${ri}.test(${v}))return false`)
}
// Optional properties read by walking the object's own names once.
function genKeyCases (keyCases, v, lines, ctx) {
  const kk = `_kk${ctx.varCounter++}`
  const kv = `_kv${ctx.varCounter++}`
  // The switch is one line: callers join lines with `;`, and a `;`
  // before a `case` is a syntax error (the error generator's guard did
  // that, and the rich error program silently fell back to the plain one).
  let cases = ''
  for (const [key, prop] of keyCases) {
    const caseLines = []
    const fn = propFnCandidate(prop, ctx) ? emitPropFn(prop, ctx) : null
    const combined = fn ? null : tryGenCombined(prop, kv, ctx)
    if (fn) caseLines.push(`if(!${fn}(${kv}))return false`)
    else if (combined) caseLines.push(combined)
    else genCode(prop, kv, caseLines, ctx)
    cases += `case ${JSON.stringify(key)}:{${caseLines.join(';')};break}`
  }
  // Every own name, enumerable or not: a listed name is checked even when
  // hidden, as the named reads check it (a for-in loop here passed one).
  const ks = `_ks${ctx.varCounter++}`
  const ki = `_ki${ctx.varCounter++}`
  const loop = `{const ${ks}=Object.getOwnPropertyNames(${v});for(let ${ki}=0;${ki}<${ks}.length;${ki}++){const ${kk}=${ks}[${ki}];const ${kv}=${v}[${kk}];if(${kv}!==undefined){switch(${kk}){${cases}}}}}`
  lines.push(loop)
}
// Optional properties written both ways, as named reads and as a loop over the
// object's own names, the one that runs chosen by the shapes a verdict meets.
function genAdaptiveCases (adaptiveCases, optLines, v, lines, ctx) {
  const kk = `_kk${ctx.varCounter++}`
  const kv = `_kv${ctx.varCounter++}`
  const ks = `_ks${ctx.varCounter++}`
  const ki = `_ki${ctx.varCounter++}`
  // The loop form's cases: each property's code isolated (it runs in a
  // function of its own), written in place, or as a function when long.
  const named = optLines
  let cases = ''
  // The cases' length, from the named reads already written less what each
  // carries for its read and own-key test (on SchemaStore a little over the
  // real length). Past either bound the cases are not generated at all:
  // generated and thrown away, they cost a long node's first validate
  // (krakend) and left their helpers in the preamble.
  let estimate = 0
  for (const l of optLines) estimate += l.length
  for (const [key] of adaptiveCases) estimate -= 20 + key.length
  let recursive = estimate > KEY_LOOP_TEXT_MAX || (ctx.keyLoopChars || 0) + estimate > KEY_LOOP_BUDGET
  // What the cases add to the preamble counts as the key loop's.
  let preBefore = 0
  for (const l of ctx.preamble) preBefore += l.length
  for (const [key, prop, namedFn] of recursive ? [] : adaptiveCases) {
    const pv = `_kp${ctx.varCounter++}`
    // A property the named reads already call as a function is called the
    // same way here, not generated a second time.
    const body = namedFn ? `if(!${namedFn}(${pv}))return false` : genPropText(prop, pv, ctx)
    if (body === null) continue
    if (/\b_validate\b/.test(body)) { recursive = true; break }
    let use = body
    if (body.length > PROP_TEXT_INLINE) {
      const fnName = '_pc' + (ctx.propFns = (ctx.propFns || 0) + 1)
      hoist(ctx, `function ${fnName}(${pv}){${body}\n  return true}`)
      use = `if(!${fnName}(${pv}))return false`
    }
    cases += `case ${JSON.stringify(key)}:{const ${pv}=${kv}\n${use}\nbreak}`
  }
  let preAfter = 0
  for (const l of ctx.preamble) preAfter += l.length
  // Named reads alone when the loop form would be too long, or would call
  // the recursive entry, which is out of scope in the preamble.
  const loopChars = (preAfter - preBefore) + cases.length
  if (named.length > 0 && (recursive || loopChars > KEY_LOOP_TEXT_MAX || (ctx.keyLoopChars || 0) + loopChars > KEY_LOOP_BUDGET)) lines.push(named.join('\n'))
  else if (named.length > 0) {
    // The loop form is a function of its own: in the node's function it
    // would make that function twice as long, and past V8's size limit
    // a schema's whole verdict is never optimized.
    const n = ctx.varCounter++
    ctx.keyLoopChars = (ctx.keyLoopChars || 0) + loopChars
    hoistOnce(ctx, '_kshapeHelper', KSHAPE_HELPER)
    hoist(ctx, `let _km${n}=false,_kc${n}=0,_kn${n}=32;const _kss${n}=[]\nfunction _kl${n}(d){const ${ks}=Object.getOwnPropertyNames(d);for(let ${ki}=0;${ki}<${ks}.length;${ki}++){const ${kk}=${ks}[${ki}];const ${kv}=d[${kk}];if(${kv}!==undefined){switch(${kk}){${cases}}}}return true}`)
    // The named reads were counted toward the function's inline budget as
    // they were written; counting the block again moved later properties
    // out into functions of their own (expo 346 to 373 ns).
    lines.push(`if(_km${n}){if(!_kl${n}(${v}))return false}else{if(++_kc${n}===_kn${n}){_kn${n}*=2;if(_kshape(${v},_kss${n}))_km${n}=true}\n${named.join('\n')}}`)
  }
}
function genItemsByShape (schema, v, lines, ctx, isArr, fk, start, idx, elem) {
  // Records with many optional properties: when three of them (first,
  // middle, last) list their keys alike, they likely share one shape and
  // reading each declared property, written in the loop as always, is
  // cheapest; when they do not, each record walks its own keys instead
  // (fk), which costs the same whatever their shapes. Decided per call,
  // from three items.
  hoistOnce(ctx, 'sameKeysHelper', SAME_KEYS_HELPER)
  const n = `_n${ctx.varCounter++}`
  lines.push(`${isArr ? '' : `if(Array.isArray(${v}))`}{const ${n}=${v}.length;if(${n}-${start}>2&&(!_sameKeys(${v}[${start}],${v}[(${n}+${start})>>1])||!_sameKeys(${v}[${start}],${v}[${n}-1]))){for(let ${idx}=${start};${idx}<${n};${idx}++)if(!${fk}(${v}[${idx}]))return false}else{for(let ${idx}=${start};${idx}<${n};${idx}++){const ${elem}=${v}[${idx}]`)
  genCode(schema.items, elem, lines, ctx)
  lines.push(`}}}`)
}

function genCodeNode(schema, v, lines, ctx, knownType) {
  // A boolean schema is a constant. false rejects whatever reached it; true
  // constrains nothing and emits nothing, which is correct only because the
  // caller's own checks still stand around this call.
  if (schema === false) { lines.push('return false'); return }
  if (schema === true) return
  if (typeof schema !== 'object' || schema === null) return
  // `enum` and `required` must be arrays: the same schema error the
  // interpreter's readKeywords gives. null reads as absent, as before.
  for (const k of ['enum', 'required']) {
    if (schema[k] != null && !Array.isArray(schema[k])) throw new TypeError(`invalid schema: "${k}" must be an array`)
  }
  if (ctx.keywords) genCustomKeywords(schema, v, lines, ctx)
  if (!ctx.regExpMap) {
    ctx.regExpMap = new Map();
  }

  // Bookkeeping about THIS node, so it stays in this call. On `ctx` it outlived
  // the node: a sibling that set one made the next node skip a check it owed,
  // and `propertyNames` then vanished from the emitted program. Same class as
  // the deferred additionalProperties bug, so same answer, a local.
  let ppHandledPropertyNames = false
  let earlyKeyCount = false

  // $ref — guard against circular references
  // In 2020-12 with unevaluated*, $ref can coexist with siblings — don't early return
  // Only when THIS schema has unevaluated keywords directly (not via $ref target)
  // Any keyword beside $ref that validates is compiled after the reference
  // (2020-12 applies both; draft 7 drops such siblings when it is read).
  const hasSiblings = !!schema.$ref && Object.keys(schema).some((k) => !REF_NEUTRAL_SIBLINGS.has(k) && !k.startsWith('x-'))
  if (schema.$ref) {
    if (genRefNode(schema, v, lines, ctx, knownType, hasSiblings)) return
  }

  // $dynamicRef — resolve via anchors map
  if (schema.$dynamicRef) genDynamicRefNode(schema, v, lines, ctx, knownType)

  // Determine the single known type after this schema's type check
  const types = schema.type ? (Array.isArray(schema.type) ? schema.type : [schema.type]) : null
  let effectiveType = knownType
  if (types) {
    // The parent's proven type stands in for this node's check only when it
    // implies it. A narrower or different type (`type: number` over `allOf:
    // [{type: integer}]`, a dependentSchemas branch of another type) keeps
    // its own check: it used to be dropped, and 1.5 passed as an integer.
    if (!knownType || !typeImplied(knownType, types)) {
      // Emit the type check — use direct negation for single types (avoids !() wrapper)
      if (types.length === 1) {
        switch (types[0]) {
          case 'object': lines.push(`if(typeof ${v}!=='object'||${v}===null||Array.isArray(${v}))return false`); break
          case 'array': lines.push(`if(!Array.isArray(${v}))return false`); break
          case 'string': lines.push(`if(typeof ${v}!=='string')return false`); break
          case 'number': lines.push(`if(!Number.isFinite(${v}))return false`); break
          case 'integer': lines.push(`if(!Number.isInteger(${v}))return false`); break
          case 'boolean': lines.push(`if(typeof ${v}!=='boolean')return false`); break
          case 'null': lines.push(`if(${v}!==null)return false`); break
        }
      } else {
        const conds = types.map(t => {
          switch (t) {
            case 'object': return `(typeof ${v}==='object'&&${v}!==null&&!Array.isArray(${v}))`
            case 'array': return `Array.isArray(${v})`
            case 'string': return `typeof ${v}==='string'`
            case 'number': return `Number.isFinite(${v})`
            case 'integer': return `Number.isInteger(${v})`
            case 'boolean': return `typeof ${v}==='boolean'`
            case 'null': return `${v}===null`
            default: return 'true'
          }
        })
        lines.push(`if(!(${conds.join('||')}))return false`)
      }
    }
    // If single type, downstream checks can skip guards
    if (types.length === 1) effectiveType = types[0]
  }

  const isObj = effectiveType === 'object'
  const isArr = effectiveType === 'array'
  const isStr = effectiveType === 'string'
  const isNum = effectiveType === 'number' || effectiveType === 'integer'
  const objGuard = isObj ? '' : `typeof ${v}==='object'&&${v}!==null&&!Array.isArray(${v})&&`

  // enum
  if (schema.enum) {
    const ev = enumOperand(ctx, schema.enum, v, lines)
    lines.push(`if(!(${enumCondition(ctx, schema.enum, ev)}))return false`)
  }

  // const
  if (schema.const !== undefined) genConst(schema.const, v, lines, ctx)

  // Collect required keys so property checks can skip 'in' guard
  const requiredSet = new Set(schema.required || [])

  // required: skip explicit check if property has a type constraint
  // (type check on undefined returns false anyway: Number.isInteger(undefined) === false)
  // key -> access expression. No prototype: the generator can run late (the
  // full compile at the hybrid tier), and an accessor without a setter that
  // a polluted Object.prototype holds under a required name made `hoisted[key] =`
  // throw out of validate().
  const hoisted = Object.create(null)
  // The typed required names Object.prototype is asked about where each is
  // read: a getter, a proxy or a format function the caller gave runs between
  // the reads, and can give Object.prototype a name the object lacks. Asked
  // once for the whole list, ahead of the reads, the answer was used after
  // that code had run and the inherited value passed for the object's own.
  let askAt = []
  let counted
  if (schema.required && schema.properties && isObj) {
    const reqChecks = []
    const typed = []
    for (const key of schema.required) {
      // A required `__proto__` is left to the interpreted engine, as it was
      // when this map had a prototype and the name did not store.
      if (key === '__proto__') throw DECLINE
      hoisted[key] = `${v}[${JSON.stringify(key)}]`
      const prop = Object.hasOwn(schema.properties, key) && schema.properties[key]
      const hasTypeCheck = prop && (prop.type || prop.enum || prop.const !== undefined)
      // A typed property needs no separate presence check on an ordinary
      // object: its type check fails on undefined. A name on Object.prototype
      // is never absent that way, and it is checked explicitly.
      if (!hasTypeCheck || PROTO_NAMES.has(key)) {
        reqChecks.push(`${v}[${JSON.stringify(key)}]===undefined||!${ownGuard(ctx, v, key)}`)
      } else {
        typed.push(key)
      }
    }
    if (reqChecks.length > 0) {
      lines.push(`if(${reqChecks.join('||')})return false`)
    }
    // On an object with another prototype the typed ones may be inherited.
    // Where the node's key set is proved exactly (exactKeysNode), the typed
    // names are own by that proof and the list is not needed.
    if (typed.length > 0 && !exactKeysNode(schema, ctx)) {
      useOwnHelper(ctx, '_hall')
      useOwnHelper(ctx, '_h')
      // Read directly: the object type is already established here, and a
      // flag declared for this alone costs more than it saves. The list is
      // built only on that path, which an ordinary object never takes.
      // When withPlain already holds the answer for this object in a flag,
      // read the flag: the prototype test is an accessor call, and making it
      // twice per object was a tenth of a plain order's verdict.
      const pk = plainFlag(ctx, v)
      lines.push(`if(!${pk || protoIs(ctx, v)}&&!_hall(${v},${JSON.stringify(typed)}))return false`)
      askAt = typed.filter((k) => opLacks(ctx, [k]) !== 'true')
    }
    // A closed object's walk meets every own name, so it counts these and the
    // question is not asked of each (countedWalk). Only of plain values, whose
    // checks run nobody's code before the count.
    const names = Object.keys(schema.properties)
    if (ON_V8 && ctx.live && askAt.length > 0 && schema.additionalProperties === false && !schema.patternProperties && !ctx.removeNodes && names.length <= CHAIN_MAX && askAt.every((k) => plainValue(schema.properties[k], ctx))) {
      counted = countedWalk(ctx, v, askAt, names)
      askAt = []
    }
  } else if (schema.required && schema.required.length > 0) genRequiredAlone(schema, v, lines, ctx, isObj)

  // Early key count for unevaluatedProperties: false (before properties, 10% faster)
  // V8 branch prediction benefits from for-in iteration before property access
  if (schema.unevaluatedProperties === false && schema.properties && schema.required && isObj) earlyKeyCount = genEarlyKeyCount(schema, v, lines, ctx)

  // numeric. With `type: number` or `integer` beside it the type check has
  // already turned away every value that is not a finite number, so the plain
  // comparison is enough. Without it the keyword applies to every value of
  // type number, finite or not, and the
  // comparison is negated so that NaN fails it as well. multipleOfBad is true
  // for a value that is not finite.
  const numGuard = isNum ? '' : `typeof ${v}==='number'&&`
  const cmp = (op, n) => (isNum ? `${v}${op}${n}` : `!(${v}${op}${n})`)
  if (schema.minimum !== undefined) lines.push(`if(${numGuard}${cmp(isNum ? '<' : '>=', numLit(schema.minimum))})return false`)
  if (schema.maximum !== undefined) lines.push(`if(${numGuard}${cmp(isNum ? '>' : '<=', numLit(schema.maximum))})return false`)
  if (schema.exclusiveMinimum !== undefined) lines.push(`if(${numGuard}${cmp(isNum ? '<=' : '>', numLit(schema.exclusiveMinimum))})return false`)
  if (schema.exclusiveMaximum !== undefined) lines.push(`if(${numGuard}${cmp(isNum ? '>=' : '<', numLit(schema.exclusiveMaximum))})return false`)
  if (schema.multipleOf !== undefined) {
    const bad = `(${multipleOfBad(ctx, v, schema.multipleOf)})`
    lines.push(`if(${numGuard}${bad})return false`)
  }

  // string length — skip type guard if known string.
  // s.length (UTF-16 code units) is an upper bound on cpLen, and at least cpLen
  // (worst case all surrogate pairs gives s.length = 2 * cpLen). So:
  //   length < M           → certain fail minLength
  //   length > 2*X         → certain fail maxLength
  //   2*M <= length <= X   → certain pass both
  // Only call _cpLen in the uncertain band. ASCII strings (>99% of real data)
  // never enter the band.
  if (schema.minLength !== undefined || schema.maxLength !== undefined) genLength(schema, v, lines, ctx, isStr)

  // array size — skip guard if known array
  if (schema.minItems !== undefined) lines.push(isArr ? `if(${v}.length<${numLit(schema.minItems)})return false` : `if(Array.isArray(${v})&&${v}.length<${numLit(schema.minItems)})return false`)
  if (schema.maxItems !== undefined) lines.push(isArr ? `if(${v}.length>${numLit(schema.maxItems)})return false` : `if(Array.isArray(${v})&&${v}.length>${numLit(schema.maxItems)})return false`)

  // object size
  if (schema.minProperties !== undefined) lines.push(`if(${objGuard}Object.keys(${v}).length<${numLit(schema.minProperties)})return false`)
  if (schema.maxProperties !== undefined) lines.push(`if(${objGuard}Object.keys(${v}).length>${numLit(schema.maxProperties)})return false`)

  const pair = datePair(ctx, schema)
  if (schema.pattern && !pair) {
    // A pattern text with a table-walking scanner of the same language
    // (lib/pattern-scanners.js, its tables built from the text and held to it
    // by tests/test_pattern_scanners.js) is checked by that scanner, written
    // once per function, in the boolean generator only (it has a preamble);
    // the error generators keep the expression. The expression is registered
    // as before and the scanner takes its number (`_psN` beside `_reN`), so a
    // module that does not take the scanner (lib/aot-impl.js) can drop it and
    // call the expression, the text it wrote before.
    // Asked last, and which engine runs the pattern only where there is a
    // scanner: the two questions load four modules, 1.2 ms of a process's
    // first validate(), for a pattern that is checked inline.
    // Try inline charCode compilation for simple patterns (avoids RegExp engine)
    const inlineCheck = classRunCheck(ctx, schema.pattern, v) || compilePatternInline(schema.pattern, v)
    let scan = !inlineCheck && ctx.preamble && mayHaveScanner(schema.pattern) ? require('./pattern-scanners').scannerFor(schema.pattern) : null
    if (scan !== null && useSafeEngine(schema.pattern)) scan = null
    if (!inlineCheck && scan !== null) {
      genPatternScanner(schema, v, lines, ctx, isStr, scan)
    } else if (inlineCheck) {
      lines.push(isStr ? `if(!(${inlineCheck}))return false` : `if(typeof ${v}==='string'&&!(${inlineCheck}))return false`)
    } else {
      genPatternExpression(schema, v, lines, ctx, isStr)
    }
  }

  // The caller's function for the format wins over the built-in check, as
  // the interpreted engine and tier 0 read the option; a format named ''
  // is a name like any other.
  if (typeof schema.format === 'string') {
    const uf = userFormatFn(ctx.userFormats, schema.format)
    if (uf !== null) {
      // User-supplied format checker: thread the function via closure and call at runtime.
      const closureName = bindUserFormat(ctx, schema.format, uf)
      const guard = isStr ? '' : `typeof ${v}==='string'&&`
      lines.push(`if(${guard}!${closureName}(${v}))return false`)
    } else if (Object.hasOwn(FORMAT_CODEGEN, schema.format)) {
      // Left out where the pattern this node also checks is proved to accept
      // only strings the format accepts (lib/pattern-implies-format.js, which
      // declines whatever it cannot prove). The verdict only: the error
      // functions keep both checks, so an error list is unchanged.
      // A date pair (datePair) checks the format and its residual here, in
      // place of the expression it left out above.
      if (pair) lines.push(FORMAT_CODEGEN[schema.format](v, isStr, ctx, true))
      else if (!(typeof schema.pattern === 'string' && schema.pattern && require('./pattern-implies-format').patternImpliesFormat(schema.format, schema.pattern))) {
        lines.push(FORMAT_CODEGEN[schema.format](v, isStr, ctx))
      }
    }
  }

  // uniqueItems — tiered strategy based on expected array size
  if (schema.uniqueItems) genUniqueItemsNode(schema, v, lines, ctx, knownType, hoisted, isArr, types)

  // additionalProperties -- deferred to end of function for better V8 optimization
  // (type checks run first in hot path, expensive prop count check last)
  // Skip if patternProperties is present — it will handle additionalProperties in a unified loop
  if (schema.additionalProperties === false && schema.properties && !schema.patternProperties && ctx.removeNodes && ctx.removeNodes.has(schema)) {
    const kv = `_rk${ctx.varCounter++}`
    const declared = Object.keys(schema.properties)
    let loop = `${ownHead(ctx, v, kv, 'var')}if(${declared.map((k) => `${kv}!==${JSON.stringify(k)}`).join('&&')})delete ${v}[${kv}]`
    _deferOrInline(ctx, lines, v, isObj ? loop : `if(typeof ${v}==='object'&&${v}!==null&&!Array.isArray(${v})){${loop}}`)
  } else if (!counted && schema.additionalProperties === false && !schema.patternProperties) {
    // No `properties` means nothing is declared, so every key is additional.
    // The generators used to emit nothing for that shape, and the safety gate
    // declined it everywhere; at any depth it now compiles.
    const declaredKeys = Object.keys(schema.properties || {})
    // Counting keys proves there is no extra key only when every declared
    // name is required. Comparing the list lengths was not that: with
    // `properties: {c}` and `required: ['b']` the counts matched, and `{b: 1}`
    // was accepted although `b` is an additional property.
    const req = new Set(schema.required || [])
    const allRequired = !!schema.required && declaredKeys.every((k) => req.has(k))
    const inner = allRequired
      ? exactKeys(ctx, v, declaredKeys)
      : apMembershipCheck(ctx, Object.keys(schema.properties || {}), v)
        _deferOrInline(ctx, lines, v, isObj ? inner : `if(typeof ${v}==='object'&&${v}!==null&&!Array.isArray(${v})){${inner}}`)
  }

  // additionalProperties as a schema: validate every non-declared property
  // against that sub-schema. Skip if patternProperties is present (handled by
  // the unified loop). Composition cases are filtered out by codegenSafe.
  if (typeof schema.additionalProperties === 'object' && schema.additionalProperties !== null && !schema.patternProperties) genAdditionalSchemaNode(schema, v, lines, ctx, knownType, isObj)

  // dependentRequired
  if (schema.dependentRequired) genDependentRequired(schema, v, lines, ctx, objGuard)

  // patternProperties + propertyNames + additionalProperties — unified key iteration
  // Merges up to 3 separate for..in loops into one pass.
  if (schema.patternProperties) {
    if (genPatternPropertiesNode(schema, v, lines, ctx, knownType, isObj)) ppHandledPropertyNames = true
  }

  // dependentSchemas
  if (schema.dependentSchemas) genDependentSchemasNode(schema, v, lines, ctx, knownType, effectiveType, isObj)

  // propertyNames: false rejects any key at all; true constrains nothing.
  if (schema.propertyNames === false) {
    lines.push(isObj
      ? `${ownHead(ctx, v, `_k`, 'const')}return false`
      : `if(typeof ${v}==='object'&&${v}!==null&&!Array.isArray(${v})){${ownHead(ctx, v, `_k`, 'const')}return false}`)
  }

  // propertyNames — only emit if not already merged into patternProperties loop
  if (schema.propertyNames && typeof schema.propertyNames === 'object' && !ppHandledPropertyNames) genPropertyNamesNode(schema, v, lines, ctx, knownType, isObj)

  // properties — use hoisted vars for required props, hoist optional to locals too
  if (schema.properties) {
    // Without a known object type, one test that the value is an object
    // covers every property below, instead of one test per property: a
    // definition with many optional properties stays small enough for V8 to
    // optimize (tslint's rules, 200 of them, did not).
    // Not an array: `properties` applies to objects only, and an array's own
    // `length` was checked against a property of that name, rejecting a list
    // that every other engine accepts. Only `length` and index names can be an
    // array's own key (an inherited one fails the own-key test), so the array
    // test is written only for those: on every other node it cost a reject
    // path 18% in its first calls (github-issue-forms).
    const arrayOwnable = Object.keys(schema.properties).some((k) => k === 'length' || /^(?:0|[1-9][0-9]*)$/.test(k))
    if (!isObj) lines.push(`if(typeof ${v}==='object'&&${v}!==null${arrayOwnable ? `&&!Array.isArray(${v})` : ''}){`)
    // The key-loop form (see emitItemFn): the optional properties are checked
    // from the object's own keys in one loop instead of one read each.
    // Any other node with many optional properties gets both forms: named
    // reads while the documents come in a few shapes, and the key loop once a
    // sample of them has shown more than four (see nodeKeyLoop).
    const keyLoop = isObj && ctx.keyLoopNode === schema
    const adaptive = !keyLoop && (ctx.keyLoopChars || 0) < KEY_LOOP_BUDGET && Array.isArray(ctx.preamble) && !ctx.nestedBoolean && !ctx.condDepth && nodeKeyLoop(schema, requiredSet)
    const keyCases = keyLoop || adaptive ? [] : null
    const adaptiveCases = adaptive ? [] : null
    const optLines = []
    for (const [key, prop] of cheapFirst(Object.entries(schema.properties), ctx)) {
      if (keyLoop && !requiredSet.has(key)) { keyCases.push([key, prop]); continue }
      // The adaptive form's optional properties are written to optLines, the
      // same way as the others.
      const opt = adaptive && !requiredSet.has(key)
      const out = opt ? optLines : lines
      const from = out.length
      // A large subschema as a function of its own (emitPropFn); the call
      // takes the place of the inline code in each of the three shapes below.
      const fn = propFnCandidate(prop, ctx) ? emitPropFn(prop, ctx) : null
      if (requiredSet.has(key) && isObj) {
        // Required + type:object — hoist to local to reduce repeated property lookups.
        // A key holding undefined is missing, as in the default validator: a
        // typed key's check fails on undefined, the others are tested above.
        let access = hoisted[key] || `${v}[${JSON.stringify(key)}]`
        const asked = askAt.includes(key) ? `if(${opLacks(ctx, [key]).slice(2, -1)}&&!_h(${v},${JSON.stringify(key)}))return false` : ''
        // After the check of a plain value, which runs nobody's code; ahead of
        // any other check, which can.
        const first = asked !== '' && !plainValue(prop, ctx)
        if (first) {
          const local = `_r${ctx.varCounter++}`
          out.push(`{const ${local}=${access}`, asked)
          access = local
        }
        const combined = fn ? null : tryGenCombined(prop, access, ctx)
        if (fn) {
          out.push(`if(!${fn}(${access}))return false`)
        } else if (combined) {
          out.push(combined)
        } else if (!first && (needsLocal(prop) || isPlainContainer(prop))) {
          const oi = ctx.varCounter++
          const local = `_r${oi}`
          out.push(`{const ${local}=${access}`)
          genCode(prop, local, out, ctx)
          out.push(`}`)
        } else {
          genCode(prop, access, out, ctx)
        }
        if (asked) out.push(first ? `}` : asked)
      } else if (!isObj) {
        genUntypedProperty(key, prop, fn, requiredSet, v, out, ctx)
      } else {
        // Optional — hoist to local, check undefined
        const oi = ctx.varCounter++
        const local = `_o${oi}`
        const head = `{const ${local}=${v}[${JSON.stringify(key)}];if(${local}!==undefined&&`
        const own = ownGuard(ctx, v, key)
        const body = []
        const combined = fn ? null : tryGenCombined(prop, local, ctx)
        if (fn) {
          body.push(`if(!${fn}(${local}))return false`)
        } else if (combined) {
          body.push(combined)
        } else {
          genCode(prop, local, body, ctx)
        }
        // A plain value that passes is the same answer whether the object owns
        // it or inherits it, so whose it is is asked of one that fails. Maglev
        // calls a builtin for that question, 3 to 4 ns a property.
        const bad = !fn && body.length === 1 && plainValue(prop, ctx) ? /^if\(([^;{}]*)\)return false$/.exec(body[0]) : null
        if (bad) out.push(`${head}(${bad[1]})&&${own})return false}`)
        else out.push(`${head}${own}){`, ...body, `}}`)
      }
      countInline(out, from, ctx)
      if (opt) adaptiveCases.push([key, prop, fn])
    }
    if (keyCases !== null && keyCases.length > 0) genKeyCases(keyCases, v, lines, ctx)
    if (adaptiveCases !== null && adaptiveCases.length > 0) genAdaptiveCases(adaptiveCases, optLines, v, lines, ctx)
    if (!isObj) lines.push(`}`)
  }
  if (counted) _deferOrInline(ctx, lines, v, counted)

  // items — pass known type info to children
  if (schema.items !== undefined && schema.items !== true) {
    const idx = `_j${ctx.varCounter}`
    const elem = `_e${ctx.varCounter}`
    ctx.varCounter++
    // items applies after the prefixItems positions (Draft 2020-12).
    const start = Array.isArray(schema.prefixItems) ? schema.prefixItems.length : 0
    const fk = keyLoopEligible(schema.items) ? emitItemFn(schema.items, ctx, true) : null
    if (fk !== null) {
      genItemsByShape(schema, v, lines, ctx, isArr, fk, start, idx, elem)
    } else {
      lines.push(isArr
        ? `for(let ${idx}=${start};${idx}<${v}.length;${idx}++){const ${elem}=${v}[${idx}]`
        : `if(Array.isArray(${v})){for(let ${idx}=${start};${idx}<${v}.length;${idx}++){const ${elem}=${v}[${idx}]`)
      genCode(schema.items, elem, lines, ctx)
      lines.push(isArr ? `}` : `}}`)
    }
  }

  // prefixItems
  if (schema.prefixItems) genPrefixItemsNode(schema, v, lines, ctx, knownType, isArr)

  // contains — use helper function to avoid try/catch overhead
  if (schema.contains !== undefined) genContainsNode(schema, v, lines, ctx, knownType, isArr)

  // allOf — pass known type through
  if (schema.allOf) {
    for (const sub of schema.allOf) {
      genCode(sub, v, lines, ctx, effectiveType)
    }
  }

  // anyOf — branch fns hoisted when safe, inline fallback when recursive.
  // The anyOf model in genUnevaluatedPropertiesNode checks that a branch
  // passes while it records what the branches evaluate, so anyOf is emitted
  // once, there. Only that model does: with unevaluatedProperties true or a
  // schema, skipping it here left anyOf unchecked and accepted a document no
  // branch matched.
  // Where unevaluatedProperties builds its evaluated set at run time, the
  // annotation pass already decides each anyOf and oneOf branch, so the
  // keywords' own blocks would decide them a second time: on a schema of
  // nested references that doubled the cost of accepting a document. Their
  // blocks go to the `else` of that pass instead, for a value that is not an
  // object, which the pass does not look at and which they must still judge.
  const nonObjApplicators = schema.unevaluatedProperties !== undefined && schema.additionalProperties === undefined &&
    (Array.isArray(schema.anyOf) || Array.isArray(schema.oneOf)) && unevalBuiltAtRuntime(schema, ctx) ? [] : null
  const applicatorLines = nonObjApplicators || lines
  if (schema.anyOf && !unevalChecksAnyOf(schema, ctx)) genAnyOfNode(schema, v, applicatorLines, ctx, knownType)

  // oneOf — branch fns hoisted to factory scope when safe (no recursion/ref).
  // Falls back to inline closures if any branch touches recursive validation.
  if (schema.oneOf) genOneOfNode(schema, v, applicatorLines, ctx, effectiveType)

  // not
  if (schema.not !== undefined) genNotNode(schema, v, lines, ctx, knownType)

  // if/then/else
  if (schema.if !== undefined) genIfNode(schema, v, lines, ctx, knownType)

  // unevaluatedProperties
  if (schema.unevaluatedProperties !== undefined) genUnevaluatedPropertiesNode(schema, v, lines, ctx, knownType, isObj, hoisted, earlyKeyCount, nonObjApplicators)

  // unevaluatedItems
  if (schema.unevaluatedItems !== undefined) genUnevaluatedItemsNode(schema, v, lines, ctx, knownType, isArr)
  if (ctx.woven && ctx.woven.nodes.has(schema)) { ctx.wovenDone.add(schema); lines.push(WOVEN + ctx.woven.nodes.get(schema)(v)) }
}

// The rarely used keyword families live outside genCodeNode, so a schema that
// never uses them does not pay V8 to compile them on its first check. Each is
// called with the locals it reads; genRefNode returns true when the node is done.

function genDynamicRefNode(schema, v, lines, ctx, knownType) {
  const anchorKey = schema.$dynamicRef.startsWith('#') ? schema.$dynamicRef : '#' + schema.$dynamicRef
  if (ctx.anchors && ctx.anchors[anchorKey]) {
    const target = ctx.anchors[anchorKey]
    if (target === ctx.rootSchema) {
      // Self-recursive: generate _validate(v) call
      if (ctx.nestedBoolean) throw DECLINE
      ctx.usesRecursion = true
      lines.push(`if(!_validate(${v}))return false`)
    } else {
      // Different schema: inline the target validation
      const refKey = '$dynamicRef:' + anchorKey
      if (ctx.refStack.has(refKey) && ctx.nestedBoolean) throw DECLINE
      if (!ctx.refStack.has(refKey)) {
        ctx.refStack.add(refKey)
        genCode(target, v, lines, ctx, knownType)
        ctx.refStack.delete(refKey)
      }
    }
  } else {
    // A reference with no target here writes no check, and an unwritten check
    // accepts every value: the interpreted engine reports it instead.
    throw DECLINE
  }
}

function genUniqueItemsNode(schema, v, lines, ctx, knownType, hoisted, isArr, types) {
  const si = ctx.varCounter++
  const itemType = schema.items && typeof schema.items === 'object' && schema.items.type
  // `items` speaks for the elements after the tuple only: with `prefixItems`
  // the first positions may hold objects, and comparing those by identity
  // took two equal objects for different ones and accepted the array.
  const noTuple = !Array.isArray(schema.prefixItems) || schema.prefixItems.length === 0
  const isPrimItems = noTuple && (itemType === 'string' || itemType === 'number' || itemType === 'integer')
  const maxItems = schema.maxItems
  // Small primitive arrays (maxItems <= 16): nested loop is 6x faster than Set
  // No allocation, no hash computation — just direct === comparison
  let inner
  if (isPrimItems && maxItems && maxItems <= 16) {
    inner = `for(let _i=1;_i<${v}.length;_i++){for(let _k=0;_k<_i;_k++){if(${v}[_i]===${v}[_k])return false}}`
  } else if (isPrimItems) {
    inner = `const _s${si}=new Set();for(let _i=0;_i<${v}.length;_i++){if(_s${si}.has(${v}[_i]))return false;_s${si}.add(${v}[_i])}`
  } else if (ctx.preamble) {
    // Unknown item types: one hoisted helper per compiled function. Short
    // arrays compare pairwise with a structural equality that ignores key
    // order and allocates nothing; longer ones fall back to a Set of
    // primitives, or to sorted-key canonical strings once an object shows
    // up. The previous form built the canonical closure and a Set on
    // every call, even for [1, 2, 3].
    inner = `if(!${emitUq(ctx)}(${v}))return false`
  } else if (ctx.helperCode) {
    // Inside the error or combined function, whose helper code is emitted
    // into its source, the same hoisted helper.
    inner = `if(!${emitUq(ctx)}(${v}))return false`
  } else {
    inner = `const _cn${si}=function(x){if(x===null||typeof x!=='object')return typeof x+':'+x;if(Array.isArray(x))return'['+x.map(_cn${si}).join(',')+']';return'{'+Object.keys(x).sort().map(function(k){return JSON.stringify(k)+':'+_cn${si}(x[k])}).join(',')+'}'};const _s${si}=new Set();for(let _i=0;_i<${v}.length;_i++){const _k=_cn${si}(${v}[_i]);if(_s${si}.has(_k))return false;_s${si}.add(_k)}`
  }
  lines.push(isArr ? `{${inner}}` : `if(Array.isArray(${v})){${inner}}`)
}

function genAdditionalSchemaNode(schema, v, lines, ctx, knownType, isObj) {
  // The loop variables carry a unique suffix: a record whose values are
  // themselves records nests this loop inside itself, and a fixed `_av`
  // made the inner `const _av=_av[_k]` a self-reference that threw at
  // validation time.
  const apId = ctx._apLoopId = (ctx._apLoopId || 0) + 1
  const kVar = `_k${apId}`
  const avVar = `_av${apId}`
  const declared = schema.properties ? Object.keys(schema.properties) : []
  const skipCheck = declared.length === 0
    ? null
    : declared.map(k => `${kVar}===${JSON.stringify(k)}`).join('||')
  const subLines = []
  genCode(schema.additionalProperties, avVar, subLines, ctx)
  if (subLines.length > 0) {
    const body = subLines.join(';')
    const loop = skipCheck
      ? ownLoop(ctx, v, kVar, 'var', `if(${skipCheck})continue;const ${avVar}=${v}[${kVar}];${body}`)
      : ownLoop(ctx, v, kVar, 'var', `const ${avVar}=${v}[${kVar}];${body}`)
    _deferOrInline(ctx, lines, v, isObj ? loop : `if(typeof ${v}==='object'&&${v}!==null&&!Array.isArray(${v})){${loop}}`)
  }
}

function genDependentSchemasNode(schema, v, lines, ctx, knownType, effectiveType, isObj) {
  for (const [key, depSchema] of Object.entries(schema.dependentSchemas)) {
    const guard = isObj ? '' : `typeof ${v}==='object'&&${v}!==null&&!Array.isArray(${v})&&`
    lines.push(`if(${guard}${presentKeyExpr(ctx, v, key)}){`)
    ctx.condDepth = (ctx.condDepth || 0) + 1
    genCode(depSchema, v, lines, ctx, effectiveType)
    ctx.condDepth--
    lines.push(`}`)
  }
}

// A property name's length bound, in code points as for a string value
// (a lone surrogate counts as one): the UTF-16 length decides unless the
// name sits in the band where only counting can, as in the string checks.
// The generators compared the name's UTF-16 length, so a name of one emoji
// passed propertyNames { minLength: 2 }.
function keyTooShort(k, min) {
  const M = +numLit(min)
  return `(${tooShort(k, M)})`
}
function keyTooLong(k, max) {
  const X = +numLit(max)
  return `(${tooLong(k, X)})`
}

function genPropertyNamesNode(schema, v, lines, ctx, knownType, isObj) {
  const pn = schema.propertyNames
  const ki = ctx.varCounter++
  const guard = isObj ? '' : `if(typeof ${v}==='object'&&${v}!==null&&!Array.isArray(${v}))`
  if (!isSimplePN(pn)) {
    const sub = []
    genCode(pn, '_pv', sub, ctx)
    if (sub.length === 0) return
    lines.push(`${guard}{const _pnf${ki}=function(_pv){${sub.join(';')};return true};${ownLoop(ctx, v, `_k${ki}`, 'const', `if(!_pnf${ki}(_k${ki}))return false`)}}`)
    return
  }
  const out = lines
  lines = []
  if (pn.minLength !== undefined) lines.push(`if(${keyTooShort(`_k${ki}`, pn.minLength)})return false`)
  if (pn.maxLength !== undefined) lines.push(`if(${keyTooLong(`_k${ki}`, pn.maxLength)})return false`)
  if (pn.pattern) {
    const fast = fastPrefixCheck(pn.pattern, `_k${ki}`)
    if (fast) {
      lines.push(`if(!(${fast}))return false`)
    } else {
      const ri = ctx.varCounter++
      ctx.closureVars.push(`_re${ri}`)
      ctx.closureVals.push(safeReClosure(ctx, pn.pattern))
      lines.push(`if(!_re${ri}.test(_k${ki}))return false`)
    }
  }
  if (pn.const !== undefined) lines.push(`if(_k${ki}!==${JSON.stringify(pn.const)})return false`)
  if (pn.enum) {
    const ei = ctx.varCounter++
    ctx.closureVars.push(`_es${ei}`)
    ctx.closureVals.push(new Set(pn.enum))
    lines.push(`if(!_es${ei}.has(_k${ki}))return false`)
  }
  out.push(`${guard}{${ownLoop(ctx, v, `_k${ki}`, 'const', lines.join('\n'))}}`)
}

function genPrefixItemsNode(schema, v, lines, ctx, knownType, isArr) {
  const pfxVar = ctx.varCounter++
  for (let i = 0; i < schema.prefixItems.length; i++) {
    const elem = `_p${pfxVar}_${i}`
    lines.push(isArr
      ? `if(${v}.length>${i}){const ${elem}=${v}[${i}]`
      : `if(Array.isArray(${v})&&${v}.length>${i}){const ${elem}=${v}[${i}]`)
    genCode(schema.prefixItems[i], elem, lines, ctx)
    lines.push(`}`)
  }
}

function genContainsNode(schema, v, lines, ctx, knownType, isArr) {
  const ci = ctx.varCounter++
  const minC = schema.minContains !== undefined ? numLit(schema.minContains) : 1
  const maxC = schema.maxContains !== undefined ? numLit(schema.maxContains) : Infinity
  const subLines = []
  genCode(schema.contains, `_cv`, subLines, ctx)
  const fnBody = subLines.length === 0 ? `return true` : `${subLines.join(';')};return true`
  const guard = isArr ? '' : `if(!Array.isArray(${v})){}else `
  lines.push(`${guard}{const _cf${ci}=function(_cv){${fnBody}};let _cc${ci}=0`)
  lines.push(`for(let _ci${ci}=0;_ci${ci}<${v}.length;_ci${ci}++){if(_cf${ci}(${v}[_ci${ci}]))_cc${ci}++}`)
  if (maxC === Infinity) {
    lines.push(`if(_cc${ci}<${minC})return false}`)
  } else {
    lines.push(`if(_cc${ci}<${minC}||_cc${ci}>${maxC})return false}`)
  }
}

// A branch of anyOf or oneOf that cannot be a function in the preamble (it
// calls `_validate`, the recursive entry, which is not in scope there) was a
// closure in an array built on every call. Written in place instead, as a
// labelled block whose `return false` becomes the break out of it: jsonld's
// root anyOf, one branch of which recurses, took 61 ns a document against 30
// for the default validator. Only a body with no function of its own, whose
// returns are all `return false`; the parameter becomes a local of the block,
// and `\b` leaves longer names that start the same alone.
function inlineBranchBody (body, param, label, local) {
  let core
  if (body === 'return true') core = ''
  else if (body.endsWith(';return true')) core = body.slice(0, -';return true'.length)
  else return null
  // Asked of the code alone: the body holds the schema's property names and
  // values in its literals (see maskLiterals).
  const masked = maskLiterals(core)
  if (/\bfunction\b|=>|\bthis\b|\barguments\b/.test(masked)) return null
  if (/\breturn\b(?! false\b)/.test(masked)) return null
  const re = new RegExp('\\breturn false\\b|\\b' + param + '\\b', 'g')
  let out = ''
  let last = 0
  for (let m; (m = re.exec(masked)) !== null;) {
    out += core.slice(last, m.index) + (m[0] === param ? local : 'break ' + label)
    last = m.index + m[0].length
  }
  return out + core.slice(last)
}

// A single-branch anyOf or oneOf holds exactly when its branch does, so the
// branch is written in place. When the branch is only a $ref that an allOf
// beside it also applies, it is already checked and nothing is written:
// devinit's items are `{ allOf: [{ $ref: R }], anyOf: [{ $ref: R }] }`, and
// each run object was checked twice. The verdict only; errors keep the
// keyword's own shape.
const refOnly = (b) => b !== null && typeof b === 'object' && typeof b.$ref === 'string' && Object.keys(b).every((k) => k === '$ref' || REF_NEUTRAL_SIBLINGS.has(k))
function singleBranch(schema, branches, v, lines, ctx, knownType) {
  if (branches.length !== 1) return false
  const b = branches[0]
  if (refOnly(b) && Array.isArray(schema.allOf) && schema.allOf.some((x) => refOnly(x) && x.$ref === b.$ref)) return true
  genCode(b, v, lines, ctx, knownType)
  return true
}

function genAnyOfNode(schema, v, lines, ctx, knownType) {
  if (singleBranch(schema, schema.anyOf, v, lines, ctx, knownType)) return
  const fi = ctx.varCounter++
  const branchBodies = []
  const reused = []
  let canHoist = !!ctx.preamble
  // Branch reuse as in genOneOfNode; anyOf branches take `_av`, so they keep
  // their own map.
  if (canHoist && !ctx.hoistedAny) ctx.hoistedAny = new Map()
  for (let i = 0; i < schema.anyOf.length; i++) {
    const sub = schema.anyOf[i]
    const key = canHoist ? branchKey(sub, ctx) : undefined
    const known = key !== undefined ? ctx.hoistedAny.get(key) : undefined
    if (known !== undefined) {
      reused[i] = known.name
      branchBodies.push(known.body)
      continue
    }
    const subLines = []
    if (canHoist) genIsolated(ctx, () => genCode(sub, '_av', subLines, ctx))
    else genCode(sub, '_av', subLines, ctx)
    const body = subLines.length === 0 ? 'return true' : `${subLines.join(';')};return true`
    if (/\b_validate\b/.test(body)) canHoist = false
    branchBodies.push(body)
  }
  if (canHoist) {
    const names = branchBodies.map((body, i) => {
      if (reused[i] !== undefined) return reused[i]
      const name = `_af${fi}_b${i}`
      hoist(ctx, `function ${name}(_av){${body}}`)
      const key = branchKey(schema.anyOf[i], ctx)
      if (key !== undefined) ctx.hoistedAny.set(key, { name, body })
      return name
    })
    const checks = names.map(n => `${n}(${v})`).join('||')
    lines.push(`if(!(${checks}))return false`)
  } else {
    const inl = branchBodies.map((body, i) => inlineBranchBody(body, '_av', `_al${fi}_${i}`, `_ai${fi}_${i}`))
    if (inl.every((x) => x !== null)) {
      const m = `_am${fi}`
      const blocks = inl.map((core, i) => `_al${fi}_${i}:{const _ai${fi}_${i}=${v};${core};${m}=true}`)
      lines.push(`{let ${m}=false;${blocks.map((b, i) => (i === 0 ? b : `if(!${m}){${b}}`)).join('')}if(!${m})return false}`)
      return
    }
    const fns = branchBodies.map(body => `function(_av){${body}}`)
    lines.push(`{const _af${fi}=[${fns.join(',')}];let _am${fi}=false;for(let _ai=0;_ai<_af${fi}.length;_ai++){if(_af${fi}[_ai](${v})){_am${fi}=true;break}}if(!_am${fi})return false}`)
  }
}

// What identifies a oneOf branch for reuse: the schema object, or for a branch
// that is only a local $ref beside annotations, the reference itself, since
// `{ $ref: '#/definitions/X' }` is a new object at every place it is written.
// A reference means the same thing everywhere only when no nested $id opens
// another base URI, so that is checked once per compilation.
const SCOPE_KEYS = new Set(['$id', '$defs', 'definitions', '$schema', '$anchor', '$dynamicAnchor'])
function branchKey (sub, ctx) {
  if (typeof sub !== 'object' || sub === null) return undefined
  if (typeof sub.$ref === 'string' && sub.$ref.startsWith('#') &&
      Object.keys(sub).every(k => (REF_NEUTRAL_SIBLINGS.has(k) && !SCOPE_KEYS.has(k)) || k.startsWith('x-'))) {
    if (ctx.refKeysSafe === undefined) ctx.refKeysSafe = !hasNestedIdScope(ctx.rootSchema)
    if (ctx.refKeysSafe) return 'ref:' + sub.$ref
  }
  return sub
}

// A oneOf whose branches each allow only their own properties, the way
// Traefik's middlewares and many tagged unions are written: every branch is
// `{ properties: {...}, additionalProperties: false }` (an object `type` and
// annotations aside), and no property belongs to two branches. Then an
// object passes a branch only if every key it has is that branch's, so its
// first key names the one branch that can pass, and an object with no keys
// passes all of them. Returns the branch index per property name, or null.
const KEYED_BRANCH_KEYS = new Set(['properties', 'additionalProperties', 'type', 'title', 'description', '$comment'])
function keyedBranches (branches) {
  if (branches.length < 4) return null
  const owner = new Map()
  for (let i = 0; i < branches.length; i++) {
    const b = branches[i]
    if (typeof b !== 'object' || b === null || Array.isArray(b)) return null
    for (const k of Object.keys(b)) if (!KEYED_BRANCH_KEYS.has(k)) return null
    if (b.additionalProperties !== false) return null
    if (b.type !== undefined && b.type !== 'object') return null
    const props = b.properties
    if (typeof props !== 'object' || props === null || Array.isArray(props)) return null
    const names = Object.keys(props)
    if (names.length === 0) return null
    for (const n of names) {
      if (owner.has(n)) return null
      owner.set(n, i)
    }
  }
  return owner
}

// A oneOf whose branches are told apart by one property: every branch
// requires it and allows it only values from a const or an enum, and no
// value is allowed by two branches. An object can then pass at most the one
// branch its value names (a branch that passes has the property as its own,
// holding a value of its set), so the verdict tests that branch alone. Null
// where any of that does not hold: a branch without the property in
// `required`, a tag schema with anything beside const, enum and type, sets
// that share a value, a name Object.prototype carries, or unevaluated
// keywords beside the oneOf, which need every branch evaluated.
const TAG_KEYS = new Set(['const', 'enum', 'type', 'title', 'description', '$comment'])
function taggedBranches (schema, ctx) {
  if (schema.unevaluatedProperties !== undefined || schema.unevaluatedItems !== undefined) return null
  const branches = schema.oneOf
  if (!Array.isArray(branches) || branches.length < 2 || branches.length > 64) return null
  const bs = branches.map((b) => {
    if (b && typeof b === 'object' && typeof b.$ref === 'string' && Object.keys(b).length === 1 && ctx.rootDefs) {
      const m = /^#\/(?:\$defs|definitions)\/([^/]+)$/.exec(b.$ref)
      return m ? defOf(ctx.rootDefs, m[1]) : undefined
    }
    return b
  })
  if (!bs.every((b) => b && typeof b === 'object' && !Array.isArray(b) && Array.isArray(b.required) && b.properties && typeof b.properties === 'object')) return null
  for (const key of bs[0].required) {
    if (typeof key !== 'string' || PROTO_NAMES.has(key)) continue
    const values = []
    const seen = new Map()
    let ok = true
    for (let i = 0; ok && i < bs.length; i++) {
      const b = bs[i]
      const t = b.properties[key]
      if (!b.required.includes(key) || !t || typeof t !== 'object' || Array.isArray(t)) { ok = false; break }
      for (const k of Object.keys(t)) if (!TAG_KEYS.has(k)) { ok = false; break }
      if (!ok) break
      const set = t.const !== undefined ? [t.const] : Array.isArray(t.enum) ? t.enum : null
      if (set === null || set.length === 0 || set.length > 16) { ok = false; break }
      for (const val of set) {
        if (val !== null && typeof val === 'object') { ok = false; break }
        if (typeof val === 'number' && !Number.isFinite(val)) { ok = false; break }
        if (seen.has(val)) { if (seen.get(val) !== i) ok = false; continue }
        seen.set(val, i)
        values.push([val, i])
      }
    }
    if (ok) return { key, values }
  }
  return null
}

function genOneOfNode(schema, v, lines, ctx, knownType) {
  if (singleBranch(schema, schema.oneOf, v, lines, ctx, knownType)) return
  const fi = ctx.varCounter++
  const branchBodies = []
  const reused = []
  let canHoist = !!ctx.preamble
  // A branch schema object already emitted as a hoisted function is called
  // again rather than generated again. The same oneOf reached through many
  // $refs was expanded at every one: SchemaStore's Kestra schema, a oneOf of
  // several hundred task types referenced from each task list, produced
  // 86919 branch functions and 197 MB of source, and took seconds to build.
  // A hoisted branch takes its input as a parameter and reads only
  // module-level names, so the same schema object gives the same function.
  // A branch reached with an object already checked is written for one, a
  // different function, so it is reused only for the same known type.
  const kt = knownType === 'object' ? 'object' : undefined
  const mapName = kt ? 'hoistedBranchObj' : 'hoistedBranch'
  if (canHoist && !ctx[mapName]) ctx[mapName] = new Map()
  const branchMap = canHoist ? ctx[mapName] : null
  for (let i = 0; i < schema.oneOf.length; i++) {
    const sub = schema.oneOf[i]
    const key = canHoist ? branchKey(sub, ctx) : undefined
    const known = key !== undefined ? branchMap.get(key) : undefined
    if (known !== undefined) {
      reused[i] = known.name
      branchBodies.push(known.body)
      continue
    }
    const subLines = []
    if (canHoist) genIsolated(ctx, () => genCode(sub, '_ov', subLines, ctx, kt))
    else genCode(sub, '_ov', subLines, ctx, kt)
    const body = subLines.length === 0 ? 'return true' : `${subLines.join(';')};return true`
    // _validate is the recursive entry — hoisting branches above it breaks scope.
    if (/\b_validate\b/.test(body)) canHoist = false
    branchBodies.push(body)
  }
  if (canHoist) {
    const names = branchBodies.map((body, i) => {
      if (reused[i] !== undefined) return reused[i]
      const name = `_of${fi}_b${i}`
      hoist(ctx, `function ${name}(_ov){${body}}`)
      const key = branchKey(schema.oneOf[i], ctx)
      if (key !== undefined) branchMap.set(key, { name, body })
      return name
    })
    const calls = names.map(n => `if(${n}(${v})){_oc${fi}++;if(_oc${fi}>1)return false}`).join(';')
    const tagged = taggedBranches(schema, ctx)
    if (tagged !== null) {
      // At most one branch can pass an object (taggedBranches), so an object
      // runs the branch its tag names, and a tag no branch names is a
      // rejection. The branch requires the tag, so it asks whether the
      // document owns it. Each branch is called by its name: through a
      // variable V8 inlines none of them, and a union of three small objects
      // read 8.8 ns where running all three read 4.0. Anything but an object
      // is counted over every branch as before.
      const tk = JSON.stringify(tagged.key)
      const pick = tagged.values.map(([val, i]) => `_t${fi}===${JSON.stringify(val)}?${names[i]}(${v})`).join(':') + ':false'
      lines.push(`if(typeof ${v}==='object'&&${v}!==null&&!Array.isArray(${v})){const _t${fi}=${v}[${tk}];if(!(${pick}))return false}` +
        `else{let _oc${fi}=0;${calls};if(_oc${fi}!==1)return false}`)
      return
    }
    const owner = keyedBranches(schema.oneOf)
    if (owner !== null) {
      // An object goes to the branch its first key names; anything else, and
      // an object with no keys, takes the loop over every branch.
      const entries = [...owner].map(([k, i]) => `[${JSON.stringify(k)},${names[i]}]`).join(',')
      hoist(ctx, `const _ofm${fi}=new Map([${entries}])`)
      lines.push(`{let _ofk${fi};if(typeof ${v}==='object'&&${v}!==null&&!Array.isArray(${v})){${ownHead(ctx, v, '_q', 'const')}{_ofk${fi}=_q;break}}` +
        `if(_ofk${fi}!==undefined){const _ob${fi}=_ofm${fi}.get(_ofk${fi});if(_ob${fi}===undefined||!_ob${fi}(${v}))return false}` +
        `else{let _oc${fi}=0;${calls};if(_oc${fi}!==1)return false}}`)
      return
    }
    lines.push(`{let _oc${fi}=0;${calls};if(_oc${fi}!==1)return false}`)
  } else {
    const inl = branchBodies.map((body, i) => inlineBranchBody(body, '_ov', `_ol${fi}_${i}`, `_oj${fi}_${i}`))
    if (inl.every((x) => x !== null)) {
      const c = `_oc${fi}`
      const blocks = inl.map((core, i) => `_ol${fi}_${i}:{const _oj${fi}_${i}=${v};${core};if(++${c}>1)return false}`)
      lines.push(`{let ${c}=0;${blocks.join('')}if(${c}!==1)return false}`)
      return
    }
    const fns = branchBodies.map(body => `function(_ov){${body}}`)
    lines.push(`{const _of${fi}=[${fns.join(',')}];let _oc${fi}=0;for(let _oi=0;_oi<_of${fi}.length;_oi++){if(_of${fi}[_oi](${v}))_oc${fi}++;if(_oc${fi}>1)return false}if(_oc${fi}!==1)return false}`)
  }
}

// A subschema checked on the same value (`not`, `if`, `then`, `else`) as a
// named function in the preamble, so the check allocates nothing: written in
// the body, each was a closure created on every call, and SchemaStore's
// cloudify, about 3000 if/then pairs, spent most of its time making them.
// Generated over its own parameter, like a hoisted oneOf branch. Null where
// it cannot be hoisted, and the caller writes the closure as before.
// The function also takes whether the value is an ordinary object (see
// withPlain), which the caller has usually worked out already: each of
// minecraft-predicate's 25 if/then pairs read the object's prototype again.
function hoistedCheck (ctx, sub, param, prefix) {
  if (!ctx.preamble) return null
  const bodyLines = []
  const outerDeferred = ctx.deferredChecks
  ctx.deferredChecks = null
  const outerReuse = ctx.plainReuse
  const flag = param + 'pk'
  ctx.plainReuse = param
  try {
    genIsolated(ctx, () => {
      ctx.plainOf = new Map([[param, flag]])
      genCode(sub, param, bodyLines, ctx)
    })
  } finally { ctx.plainReuse = outerReuse }
  if (ctx.deferredChecks) for (const dc of ctx.deferredChecks) bodyLines.push(dc)
  ctx.deferredChecks = outerDeferred
  const body = bodyLines.length === 0 ? 'return true' : `${bodyLines.join(';')};return true`
  // _validate is the recursive entry, not in scope above it.
  if (/\b_validate\b/.test(body)) return null
  const name = prefix + ctx.varCounter++
  // A body that never asks takes no flag, so the caller does not work it out.
  if (new RegExp('\\b' + flag + '\\b').test(body)) {
    hoist(ctx, `function ${name}(${param},${flag}){${body}}`)
  } else {
    if (!ctx.flaglessChecks) ctx.flaglessChecks = new Set()
    ctx.flaglessChecks.add(name)
    hoist(ctx, `function ${name}(${param}){${body}}`)
  }
  return name
}
// A call to a function from hoistedCheck, with the flag argument only where
// the function takes one.
function callHoisted (ctx, name, v, pk) {
  return ctx.flaglessChecks && ctx.flaglessChecks.has(name) ? `${name}(${v})` : `${name}(${v},${pk})`
}
// The second argument to a function from hoistedCheck: the caller's flag for
// the value when it has one, else the test itself. Not inside the boolean
// code the error and combined generators nest in their own functions, where a
// flag recorded for the value may belong to a scope the call is not in.
function plainArg (ctx, v) {
  const pk = ctx.nestedBoolean ? undefined : plainFlag(ctx, v)
  return pk || `(typeof ${v}==='object'&&${v}!==null&&${protoIs(ctx, v)})`
}

function genNotNode(schema, v, lines, ctx, knownType) {
  const hoisted = hoistedCheck(ctx, schema.not, '_nv', '_nh')
  if (hoisted !== null) {
    lines.push(`if(${callHoisted(ctx, hoisted, v, plainArg(ctx, v))})return false`)
    return
  }
  const subLines = []
  genCode(schema.not, '_nv', subLines, ctx)
  if (subLines.length === 0) {
    lines.push(`return false`) // not:{} means nothing is valid
  } else {
    const fi = ctx.varCounter++
    lines.push(`{const _nf${fi}=(function(_nv){${subLines.join(';')};return true});if(_nf${fi}(${v}))return false}`)
  }
}

function genIfNode(schema, v, lines, ctx, knownType) {
  if (ctx.preamble) {
    const ifName = hoistedCheck(ctx, schema.if, '_iv', '_ih')
    const thenName = ifName !== null && schema.then !== undefined ? hoistedCheck(ctx, schema.then, '_tv', '_th') : null
    const elseName = ifName !== null && schema.else !== undefined ? hoistedCheck(ctx, schema.else, '_ev', '_eh') : null
    if (ifName !== null && (schema.then === undefined || thenName !== null) && (schema.else === undefined || elseName !== null)) {
      if (thenName === null && elseName === null) return
      // The flag is worked out once: from the caller when it has one, else in
      // a local when more than one of the functions takes it.
      const takers = [ifName, thenName, elseName].filter((n) => n !== null && !(ctx.flaglessChecks && ctx.flaglessChecks.has(n))).length
      let pk = plainArg(ctx, v)
      let open = '', close = ''
      if (takers > 1 && !/^[\w$]+$/.test(pk)) {
        const local = `_ipk${ctx.varCounter++}`
        open = `{const ${local}=${pk};`
        close = '}'
        pk = local
      }
      const thenCheck = thenName !== null ? `if(!${callHoisted(ctx, thenName, v, pk)})return false` : ''
      const elseCheck = elseName !== null ? `if(!${callHoisted(ctx, elseName, v, pk)})return false` : ''
      lines.push(`${open}if(${callHoisted(ctx, ifName, v, pk)}){${thenCheck}}else{${elseCheck}}${close}`)
      return
    }
  }
  const ifLines = []
  genCode(schema.if, '_iv', ifLines, ctx)
  const fi = ctx.varCounter++
  const ifFn = ifLines.length === 0
    ? `function(_iv){return true}`
    : `function(_iv){${ifLines.join(';')};return true}`

  let thenFn = 'null', elseFn = 'null'
  if (schema.then !== undefined) {
    const thenLines = []
    genCode(schema.then, '_tv', thenLines, ctx)
    thenFn = thenLines.length === 0
      ? `function(_tv){return true}`
      : `function(_tv){${thenLines.join(';')};return true}`
  }
  if (schema.else !== undefined) {
    const elseLines = []
    genCode(schema.else, '_ev', elseLines, ctx)
    elseFn = elseLines.length === 0
      ? `function(_ev){return true}`
      : `function(_ev){${elseLines.join(';')};return true}`
  }
  lines.push(`{const _if${fi}=${ifFn};const _th${fi}=${thenFn};const _el${fi}=${elseFn}`)
  lines.push(`if(_if${fi}(${v})){if(_th${fi}&&!_th${fi}(${v}))return false}else{if(_el${fi}&&!_el${fi}(${v}))return false}}`)
}

// The root as a definition function in the preamble reaches it: a function
// declared there that calls whatever the entry stored in its slot, which the
// entry's declarations fill in (see compileToJSCodegen). Named per compile,
// and written with hoist, not hoistOnce, so a bundle never shares one slot
// between two schemas. SchemaStore's jsone, whose definitions refer back to
// the root, ran on the interpreter for want of it.
function rootForwarder (ctx) {
  if (!ctx.rootFwd) {
    const name = `_root${ctx.varCounter++}`
    ctx.rootFwd = name
    hoist(ctx, `let ${name}_f=null;function ${name}(d){return ${name}_f(d)}`)
  }
  return ctx.rootFwd
}

function genRefNode(schema, v, lines, ctx, knownType, hasSiblings) {
  // Self-reference "#" — recursive call to root validator
  if (schema.$ref === '#') {
    if (ctx.nestedBoolean) throw DECLINE
    ctx.usesRecursion = true
    // Inside a definition function, which sits in the preamble where the
    // entry is not in scope, the root is reached through a forwarder the
    // entry fills in (rootForwarder).
    lines.push(`if(!${ctx.inDefFn ? rootForwarder(ctx) : '_validate'}(${v}))return false`)
    if (!hasSiblings) return true
  }
  // 1. Local ref
  const m = schema.$ref !== '#' && schema.$ref.match(/^#\/(?:\$defs|definitions)\/(.+)$/)
  if (m && ctx.rootDefs && defOf(ctx.rootDefs, m[1])) {
    const defName = m[1]
    if (!ctx.cyclicDefs) ctx.cyclicDefs = cyclicDefNames(ctx.rootDefs)
    if (ctx.cyclicDefs.has(defName) && ctx.preamble) {
      // A def on a cycle is a named function in the preamble, emitted once
      // and called by name, so recursion terminates the way `$ref: "#"`
      // does at the root. The name is registered before the body is
      // generated so a self-reference inside it becomes a call.
      if (!ctx.defFns) ctx.defFns = new Map()
      let fnName = ctx.defFns.get(defName)
      if (!fnName) {
        fnName = '_def' + ctx.defFns.size + '_' + defName.replace(/[^A-Za-z0-9_]/g, '_')
        ctx.defFns.set(defName, fnName)
        const bodyLines = []
        // The def is compiled as its own function over its own `d`, so the
        // checks _deferOrInline holds back belong at the end of this body.
        // The list hangs off ctx, so without the swap they are flushed into
        // whatever function is compiling, carrying this def's key set.
        const outerDeferred = ctx.deferredChecks
        ctx.deferredChecks = null
        const outerReuse = ctx.plainReuse
        ctx.plainReuse = undefined
        ctx.inDefFn = (ctx.inDefFn || 0) + 1
        try { genIsolated(ctx, () => genCode(ctx.rootDefs[defName], 'd', bodyLines, ctx)) } finally { ctx.plainReuse = outerReuse; ctx.inDefFn-- }
        if (ctx.deferredChecks) for (const dc of ctx.deferredChecks) bodyLines.push(dc)
        ctx.deferredChecks = outerDeferred
        // The def is hoisted above the entry function, where the recursive
        // entry `_validate` is not in scope: a `$ref: '#'` inside it goes
        // through the forwarder (rootForwarder). Anything else naming the
        // entry still declines, as oneOf and anyOf do not hoist such a branch.
        if (bodyLines.some((l) => /\b_validate\b/.test(l))) throw DECLINE
        // Entered through the cycle guard: see emitGuardState. In the fast
        // pass the wrapper only counts depth; the set is used by the second,
        // guarded pass that runs when data turns out to point back at
        // itself.
        hoist(ctx,
          `const ${fnName}_s=new Set()\n  function ${fnName}(d){\n  ` +
            `if(_sg){if(typeof d!=='object'||d===null)return ${fnName}_b(d);if(${fnName}_s.has(d))return true;${fnName}_s.add(d);try{return ${fnName}_b(d)}finally{${fnName}_s.delete(d)}}\n  ` +
            `if(++_sd>${CYCLE_DEPTH})throw _CYC\n  const _r=${fnName}_b(d)\n  _sd--\n  return _r\n  }\n  ` +
            `function ${fnName}_b(d){${bodyLines.join('\n  ')}\n  return true}`,
        )
      }
      lines.push(`if(!${fnName}(${v}))return false`)
      if (!hasSiblings) return true
    } else if (ctx.shareDefs && !ctx.refStack.has(schema.$ref) && (ctx.sharedDefs || (ctx.sharedDefs = sharedDefNames(ctx.rootSchema, ctx.rootDefs))).has(defName)) {
      // A shared definition off any cycle, as a plain function in the
      // preamble (see compileToJSCodegen): no guard, since it cannot re-enter
      // itself. Generated over its own `d` like the cyclic ones above.
      if (!ctx.sharedDefFns) ctx.sharedDefFns = new Map()
      let fnName = ctx.sharedDefFns.get(defName)
      if (!fnName) {
        fnName = '_dv' + ctx.sharedDefFns.size + '_' + defName.replace(/[^A-Za-z0-9_]/g, '_')
        ctx.sharedDefFns.set(defName, fnName)
        const bodyLines = []
        const outerDeferred = ctx.deferredChecks
        ctx.deferredChecks = null
        ctx.refStack.add(schema.$ref)
        const outerReuse = ctx.plainReuse
        ctx.plainReuse = undefined
        // Hoisted like the cyclic ones, so a `$ref: '#'` inside reaches the
        // root through the forwarder rather than naming `_validate`.
        ctx.inDefFn = (ctx.inDefFn || 0) + 1
        try {
          genIsolated(ctx, () => genCode(ctx.rootDefs[defName], 'd', bodyLines, ctx))
        } finally {
          ctx.refStack.delete(schema.$ref)
          ctx.plainReuse = outerReuse
          ctx.inDefFn--
        }
        if (ctx.deferredChecks) for (const dc of ctx.deferredChecks) bodyLines.push(dc)
        ctx.deferredChecks = outerDeferred
        if (bodyLines.some((l) => /\b_validate\b/.test(l))) throw DECLINE
        const body = bodyLines.join('\n  ')
        hoist(ctx, `function ${fnName}(d){${body}\n  return true}`)
        if (!ctx.sharedDefBody) ctx.sharedDefBody = new Map()
        ctx.sharedDefBody.set(fnName, body)
      }
      lines.push(`if(!${sharedDefCopy(ctx, defName, fnName)}(${v}))return false`)
      if (!hasSiblings) return true
    } else if (ctx.refStack.has(schema.$ref)) {
      // Back into a definition being expanded, on a cycle cyclicDefNames does
      // not see because it runs through an anchor (`#/$defs/x` to `#a` and
      // back) or another document. Stopping here wrote no check for the
      // second visit, so one level down accepted anything: with x requiring
      // `v` and reaching itself through y's `$anchor`, `{ v: 1, next: { v: 1,
      // next: {} } }` was valid where the interpreted engine rejects it.
      // Declined. A cycle cyclicDefNames does see is the named function above.
      throw DECLINE
    } else {
      ctx.refStack.add(schema.$ref)
      genCode(ctx.rootDefs[defName], v, lines, ctx, knownType)
      ctx.refStack.delete(schema.$ref)
      if (!hasSiblings) return true
    }
  } else if (schema.$ref !== '#' && !m && schema.$ref.startsWith('#') && !schema.$ref.startsWith('#/')) {
    // Anchor ref: "#foo" — resolve via rootDefs or anchors map
    const entry = ctx.rootDefs && ctx.rootDefs[schema.$ref]
    const anchorTarget = entry && entry.raw ? entry.raw : (ctx.anchors && ctx.anchors[schema.$ref])
    if (anchorTarget) {
      // Back into an anchor being expanded: the same cycle as above, and the
      // same answer.
      if (ctx.refStack.has(schema.$ref)) throw DECLINE
      else {
        ctx.refStack.add(schema.$ref)
        genCode(anchorTarget, v, lines, ctx, knownType)
        ctx.refStack.delete(schema.$ref)
        if (!hasSiblings) return true
      }
    } else throw DECLINE
  } else if (schema.$ref !== '#') {
    // 2. Cross-schema ref (exact match, relative URI, or JSON pointer
    // fragment). The gate (refBindingsDiffer) has checked that this lookup
    // lands where the interpreted engine resolves the reference.
    const resolved = crossDocTarget(schema.$ref, ctx.schemaMap)
    // A reference nothing resolves declines. It used to emit no check, so the
    // reference accepted everything.
    if (resolved === null || resolved === undefined) throw DECLINE
    // Back into a document being expanded: a cycle across documents, which
    // reaches here only when normalizeRefs gave up (a registered document in
    // another dialect, say) and left it as written. Stopping emitted nothing,
    // so the second visit checked nothing: `{ x: 1, child: { back: {} } }`
    // passed a.json's `required: ["x"]` one cycle down. Declined, as the
    // combined and error generators already do.
    if (ctx.refStack.has(schema.$ref)) throw DECLINE
    else {
      ctx.refStack.add(schema.$ref)
      genCode(resolved, v, lines, ctx, knownType)
      ctx.refStack.delete(schema.$ref)
      if (!hasSiblings) return true
    }
  } else {
    if (!hasSiblings) return true
  }
  return false
}

function genPatternPropertiesNode(schema, v, lines, ctx, knownType, isObj) {
  let handledPropertyNames = false
  const ppEntries = Object.entries(schema.patternProperties)
  const pn = isSimplePN(schema.propertyNames) ? schema.propertyNames : null
  const pi = ctx.varCounter++
  const kVar = `_ppk${pi}`

  // Build pattern matchers: prefer charCodeAt for simple prefixes, fall back to regex
  const matchers = []
  for (const [pat] of ppEntries) {
    const fast = fastPrefixCheck(pat, kVar)
    if (fast) {
      matchers.push({ check: fast })
    } else {
      const ri = ctx.varCounter++
      ctx.closureVars.push(`_re${ri}`)
      ctx.closureVals.push(safeReClosure(ctx, pat))
      matchers.push({ check: `_re${ri}.test(${kVar})` })
    }
  }

  // Build sub-schema checks inline so they share the parent helper scope.
  const subChecks = []
  for (let i = 0; i < ppEntries.length; i++) {
    const [, sub] = ppEntries[i]
    const subLines = []
    genCode(sub, `_ppv${pi}`, subLines, ctx)
    subChecks.push(subLines.join(';'))
  }

  const guard = isObj ? '' : `if(typeof ${v}==='object'&&${v}!==null&&!Array.isArray(${v}))`

  const apSchema = typeof schema.additionalProperties === 'object' && schema.additionalProperties !== null ? schema.additionalProperties : null
  if (schema.additionalProperties === false || apSchema) {
    // Unified loop: properties + patterns + propertyNames + additionalProperties.
    // A key that is neither declared nor matched by any pattern is
    // additional: rejected outright, or run through the additionalProperties
    // schema when there is one.
    handledPropertyNames = !!pn
    const propKeys = Object.keys(schema.properties || {})
    let apCheck = null
    if (apSchema) {
      const apLines = []
      genCode(apSchema, `_apv${pi}`, apLines, ctx)
      apCheck = apLines.join(';')
    }
    const out = lines
    lines = []
    // propertyNames checks (merged into same loop)
    if (pn) {
      if (pn.minLength !== undefined) lines.push(`if(${keyTooShort(kVar, pn.minLength)})return false`)
      if (pn.maxLength !== undefined) lines.push(`if(${keyTooLong(kVar, pn.maxLength)})return false`)
      if (pn.pattern) {
        const fast = fastPrefixCheck(pn.pattern, kVar)
        if (fast) {
          lines.push(`if(!(${fast}))return false`)
        } else {
          const ri = ctx.varCounter++
          ctx.closureVars.push(`_re${ri}`)
          ctx.closureVals.push(safeReClosure(ctx, pn.pattern))
          lines.push(`if(!_re${ri}.test(${kVar}))return false`)
        }
      }
      if (pn.const !== undefined) lines.push(`if(${kVar}!==${JSON.stringify(pn.const)})return false`)
      if (pn.enum) {
        const ei = ctx.varCounter++
        ctx.closureVars.push(`_es${ei}`)
        ctx.closureVals.push(new Set(pn.enum))
        lines.push(`if(!_es${ei}.has(${kVar}))return false`)
      }
    }
    // Every matching pattern applies to every key, declared or not: a
    // declared key that also matches a pattern is validated by both (the
    // properties emitter handles its own subschema). A flag rather than an
    // if/else chain, because a chain returned false at the first pattern
    // that missed and wrongly rejected a key only a later pattern matched.
    if (ppEntries.length > 0) {
      lines.push(`let _pm${pi}=false`)
      for (let i = 0; i < ppEntries.length; i++) {
        lines.push(`if(${matchers[i].check}){_pm${pi}=true;const _ppv${pi}=${v}[${kVar}];${subChecks[i]}}`)
      }
    }
    // A key that is neither declared nor matched is additional. switch on
    // the declared names (V8 compiles string cases to a jump table); no
    // switch at all when nothing is declared, since a switch with no case
    // clause is a syntax error.
    const additional = apCheck !== null ? `const _apv${pi}=${v}[${kVar}];${apCheck}` : `return false`
    const notMatched = ppEntries.length > 0 ? `if(!_pm${pi}){${additional}}` : additional
    if (propKeys.length) {
      const switchCases = propKeys.map(k => `case ${JSON.stringify(k)}:`).join('')
      lines.push(`switch(${kVar}){${switchCases}break;default:{${notMatched}}}`)
    } else {
      lines.push(notMatched)
    }
    out.push(`${guard}{${ownLoop(ctx, v, kVar, 'const', lines.join('\n'))}}`)
    lines = out
  } else {
    // No additionalProperties: validate matching keys + propertyNames.
    // A pattern whose subschema checks nothing (`{}`, `true`), as OpenAPI's
    // `^x-` extensions are on nearly every object, needs no matching here:
    // the loop read every key's value and did nothing with it. With no such
    // check left and no propertyNames, there is no loop at all.
    handledPropertyNames = !!pn
    const live = []
    for (let i = 0; i < ppEntries.length; i++) if (subChecks[i] !== '') live.push(i)
    if (!pn && live.length === 0) return handledPropertyNames
    const out = lines
    lines = []
    // propertyNames checks (merged)
    if (pn) {
      if (pn.minLength !== undefined) lines.push(`if(${keyTooShort(kVar, pn.minLength)})return false`)
      if (pn.maxLength !== undefined) lines.push(`if(${keyTooLong(kVar, pn.maxLength)})return false`)
      if (pn.pattern) {
        const fast = fastPrefixCheck(pn.pattern, kVar)
        if (fast) {
          lines.push(`if(!(${fast}))return false`)
        } else {
          const ri = ctx.varCounter++
          ctx.closureVars.push(`_re${ri}`)
          ctx.closureVals.push(safeReClosure(ctx, pn.pattern))
          lines.push(`if(!_re${ri}.test(${kVar}))return false`)
        }
      }
      if (pn.const !== undefined) lines.push(`if(${kVar}!==${JSON.stringify(pn.const)})return false`)
      if (pn.enum) {
        const ei = ctx.varCounter++
        ctx.closureVars.push(`_es${ei}`)
        ctx.closureVals.push(new Set(pn.enum))
        lines.push(`if(!_es${ei}.has(${kVar}))return false`)
      }
    }
    for (const i of live) {
      lines.push(`if(${matchers[i].check}){const _ppv${pi}=${v}[${kVar}];${subChecks[i]}}`)
    }
    out.push(`${guard}{${ownLoop(ctx, v, kVar, 'const', lines.join('\n'))}}`)
    lines = out
  }
  return handledPropertyNames
}

// Whether the static unevaluatedProperties model checks the anyOf itself, so
// genCodeNode leaves it out. Not when the set is built at run time
// (unevalBuiltAtRuntime): that form only collects, and dropping the anyOf
// there accepted a document no branch matched.
function unevalChecksAnyOf(schema, ctx) {
  if (schema.unevaluatedProperties !== false) return false
  if (staticUnevalPatterns(schema, ctx) !== null) return false
  const r = evaluatedFor(schema, ctx)
  return r.dynamic && !r.allProps && !unevalBuiltAtRuntime(schema, ctx, r)
}

// The unevaluatedProperties forms the static model cannot represent; those
// build the evaluated set at run time (genUnevalDynamicVerdict). Decided in
// one place so genCodeNode and genUnevaluatedPropertiesNode cannot disagree
// about which of them checks the node's anyOf.
function unevalBuiltAtRuntime(schema, ctx, r) {
  if (schema.unevaluatedProperties === true || schema.unevaluatedProperties === undefined) return false
  if (staticUnevalPatterns(schema, ctx) !== null) return false
  if (r === undefined) r = evaluatedFor(schema, ctx)
  return r.dynamic && (r.allProps || !unevalPropsModeled(schema, ctx.schemaMap))
}

// unevaluatedProperties: false where the names the node evaluates are fixed
// when the schema compiles. They come from the properties and
// patternProperties it applies unconditionally: its own, those of its allOf
// members, and those of the local definitions its $ref reaches, followed
// through. Each of those subschemas is checked by its own code on the same
// value, so a key one of them matches is evaluated whenever the document is
// valid at all. A conditional applicator (anyOf, oneOf, if/then/else,
// dependentSchemas) may stand beside them when every name and pattern its
// branches could add is already in that set, which is the case when they
// only require names or fix values; `not` adds nothing, as the specification
// discards its annotations. The check is then one walk of the keys against a
// name table and the patterns. It was built at run time for every object:
// an array of the names present, a second walk for the pattern matches, and
// a linear search per key (an OpenAPI 3.1 document, every object of it
// closed this way, validated 5x slower than the default validator).
// Anything this does not follow returns null and the node keeps its other
// models. Asked by genCodeNode too (unevalChecksAnyOf, unevalBuiltAtRuntime),
// so the node's anyOf and oneOf are written where they always are.
// Not remembered on the compile context: the answer reads ctx.rootDefs, and
// it is cheap, asked only of a node with unevaluatedProperties: false.
function staticUnevalPatterns(schema, ctx) {
  if (schema.unevaluatedProperties !== false) return null
  const names = []
  const patterns = []
  const condNames = []
  const condPatterns = []
  let conditional = false
  const defs = ctx.rootDefs || schema.$defs || schema.definitions || null
  const following = new Set()
  const resolve = (ref) => {
    const m = typeof ref === 'string' ? /^#\/(?:\$defs|definitions)\/([A-Za-z0-9_.-]+)((?:\/[A-Za-z0-9_.$-]+)*)$/.exec(ref) : null
    if (m === null || defs === null || typeof defs !== 'object' || !Object.prototype.hasOwnProperty.call(defs, m[1])) return undefined
    let node = defs[m[1]]
    for (const seg of m[2].split('/').slice(1)) {
      if (typeof node !== 'object' || node === null || Array.isArray(node) || !Object.prototype.hasOwnProperty.call(node, seg)) return undefined
      node = node[seg]
    }
    return node
  }
  const visit = (s, isRoot, cond) => {
    if (typeof s === 'boolean') return true
    if (typeof s !== 'object' || s === null || Array.isArray(s)) return false
    for (const k of UNEVAL_STATIC_STOP) if (s[k] !== undefined) return false
    if (!isRoot && s.unevaluatedProperties !== undefined) return false
    if (s.properties !== undefined) {
      if (typeof s.properties !== 'object' || s.properties === null || Array.isArray(s.properties)) return false
      const into = cond ? condNames : names
      for (const k of Object.keys(s.properties)) if (!into.includes(k)) into.push(k)
    }
    if (s.patternProperties !== undefined) {
      if (typeof s.patternProperties !== 'object' || s.patternProperties === null || Array.isArray(s.patternProperties)) return false
      const into = cond ? condPatterns : patterns
      for (const pat of Object.keys(s.patternProperties)) {
        if (!patternEngineOk(pat)) return false
        if (!into.includes(pat)) into.push(pat)
      }
    }
    if (s.allOf !== undefined) {
      if (!Array.isArray(s.allOf)) return false
      for (const sub of s.allOf) if (!visit(sub, false, cond)) return false
    }
    for (const k of ['anyOf', 'oneOf']) {
      if (s[k] === undefined) continue
      if (!Array.isArray(s[k])) return false
      conditional = true
      for (const sub of s[k]) if (!visit(sub, false, true)) return false
    }
    for (const k of ['if', 'then', 'else']) {
      if (s[k] === undefined) continue
      conditional = true
      if (!visit(s[k], false, true)) return false
    }
    if (s.dependentSchemas !== undefined) {
      if (typeof s.dependentSchemas !== 'object' || s.dependentSchemas === null || Array.isArray(s.dependentSchemas)) return false
      conditional = true
      for (const sub of Object.values(s.dependentSchemas)) if (!visit(sub, false, true)) return false
    }
    if (s.$ref !== undefined) {
      if (following.has(s.$ref)) return false
      const target = resolve(s.$ref)
      if (target === undefined) return false
      following.add(s.$ref)
      const ok = visit(target, false, cond)
      following.delete(s.$ref)
      if (!ok) return false
    }
    return true
  }
  if (!visit(schema, true, false)) return null
  if (!condNames.every((k) => names.includes(k)) || !condPatterns.every((p) => patterns.includes(p))) return null
  // Only names, nothing conditional: the fixed-name model has its own forms.
  if (patterns.length === 0 && !conditional) return null
  return { names, patterns }
}
// Keywords that make the evaluated set something this does not follow.
const UNEVAL_STATIC_STOP = ['dependencies', 'propertyDependencies', 'additionalProperties', '$dynamicRef', '$recursiveRef',
  '$dynamicAnchor', '$recursiveAnchor', '$id', 'unevaluatedItems', 'items', 'prefixItems', 'contains']

function genUnevaluatedPropertiesNode(schema, v, lines, ctx, knownType, isObj, hoisted, earlyKeyCount, nonObjApplicators) {
  if (nonObjApplicators === null || nonObjApplicators === undefined) {
    const sp = staticUnevalPatterns(schema, ctx)
    if (sp !== null) {
      const tests = []
      if (sp.names.length >= AP_LOOKUP_MIN) {
        const id = emitNameLookup(ctx, sp.names)
        tests.push(id !== null ? `${id}[_k]===1` : sp.names.map((k) => `_k===${JSON.stringify(k)}`).join('||'))
      } else if (sp.names.length > 0) {
        tests.push(sp.names.map((k) => `_k===${JSON.stringify(k)}`).join('||'))
      }
      for (const pat of sp.patterns) {
        const fast = fastPrefixCheck(pat, '_k')
        if (fast) { tests.push(fast); continue }
        const ri = ctx.varCounter++
        ctx.closureVars.push(`_re${ri}`)
        ctx.closureVals.push(safeReClosure(ctx, pat))
        tests.push(`_re${ri}.test(_k)`)
      }
      // Nothing evaluated (no name and no pattern, under a branch): every own
      // key fails. Written with an empty list of tests it was `if()continue`,
      // which does not parse, and the schema was declined for it.
      const seen = tests.length === 0 ? '' : `if(${tests.map((t) => `(${t})`).join('||')})continue;`
      const inner = closedKeyLoop(ctx, v, `${seen}if(${ownFail(ctx, v)})return false`)
      _deferOrInline(ctx, lines, v, isObj ? inner : `if(typeof ${v}==='object'&&${v}!==null&&!Array.isArray(${v})){${inner}}`)
      return
    }
  }
  const evalResult = evaluatedFor(schema, ctx)
  if (unevalBuiltAtRuntime(schema, ctx, evalResult)) {
    genUnevalDynamicVerdict(schema, v, lines, ctx, isObj, nonObjApplicators)
    return
  }
  // genCodeNode moved the anyOf and oneOf blocks here only for the run-time
  // form; any other outcome would leave them unwritten.
  if (nonObjApplicators !== null && nonObjApplicators !== undefined) throw DECLINE

  if (evalResult.allProps || schema.unevaluatedProperties === true) {
    // All props evaluated or unevaluatedProperties:true — no-op
  } else if (!evalResult.dynamic) {
    // Tier 1-2: all evaluated props known at compile-time — ZERO COST
    const knownKeys = evalResult.props
    const propCount = knownKeys.length

    if (schema.unevaluatedProperties === false) {
      const allRequired = schema.required && schema.required.length >= propCount &&
        knownKeys.every(k => schema.required.includes(k))

      let inner
      if (allRequired && propCount > 0) {
        // TRICK 1: required covers all — key count check only
        if (!earlyKeyCount) {
          inner = exactKeys(ctx, v, knownKeys)
                      _deferOrInline(ctx, lines, v, isObj ? inner : `if(typeof ${v}==='object'&&${v}!==null&&!Array.isArray(${v})){${inner}}`)
        }
        // else: already emitted early (before properties)
      } else if (propCount > 0) {
        // TRICK 3: charCodeAt switch tree. Above the lookup threshold it is
        // the additionalProperties quadratic wearing a disguise: keys that
        // share a first character, ENV_0 through ENV_999 say, all land in
        // one case whose body is a chain of every name, per key of the
        // document. The hoisted name lookup is the same cure it was there.
        inner = propCount >= AP_LOOKUP_MIN
          ? apMembershipCheck(ctx, knownKeys, v)
          : genCharCodeSwitch(knownKeys, v, ctx)
                  _deferOrInline(ctx, lines, v, isObj ? inner : `if(typeof ${v}==='object'&&${v}!==null&&!Array.isArray(${v})){${inner}}`)
      } else {
        inner = `for(var _k in ${v})if(${ownFail(ctx, v)})return false`
                  _deferOrInline(ctx, lines, v, isObj ? inner : `if(typeof ${v}==='object'&&${v}!==null&&!Array.isArray(${v})){${inner}}`)
      }
    } else if (typeof schema.unevaluatedProperties === 'object') {
      // unevaluatedProperties: {schema} — validate unknown keys
      const ui = ctx.varCounter++
      const ukVar = `_uk${ui}`
      const subLines = []
      genCode(schema.unevaluatedProperties, `${v}[${ukVar}]`, subLines, ctx)
      if (subLines.length > 0) {
        const check = subLines.join(';')
        let skipKnown = ''
        if (knownKeys.length >= AP_LOOKUP_MIN) {
          const id = emitNameLookup(ctx, knownKeys)
          skipKnown = id !== null ? `if(${id}[${ukVar}]!==undefined)continue;` : `if(${knownKeys.map(k => `${ukVar}===${JSON.stringify(k)}`).join('||')})continue;`
        } else if (knownKeys.length > 0) {
          skipKnown = `if(${knownKeys.map(k => `${ukVar}===${JSON.stringify(k)}`).join('||')})continue;`
        }
        const inner = `${ownHead(ctx, v, ukVar, 'var')}{${skipKnown}${check}}`
                  _deferOrInline(ctx, lines, v, isObj ? inner : `if(typeof ${v}==='object'&&${v}!==null&&!Array.isArray(${v})){${inner}}`)
      }
    }
  } else {
    // Tier 2.5 / Tier 3: dynamic — runtime tracking needed
    // Compute base props: only unconditionally evaluated (properties, allOf-static, $ref)
    const baseResult = { props: [], items: null, allProps: false, allItems: false, dynamic: false }
    if (schema.properties) {
      for (const k of Object.keys(schema.properties)) {
        if (!baseResult.props.includes(k)) baseResult.props.push(k)
      }
    }
    if (schema.allOf) {
      for (const sub of schema.allOf) {
        const subR = evaluatedFor(sub, ctx)
        if (!subR.dynamic && subR.props) {
          for (const k of subR.props) {
            if (!baseResult.props.includes(k)) baseResult.props.push(k)
          }
        }
      }
    }
    const baseProps = baseResult.props
    const branchKeyword = schema.anyOf ? 'anyOf' : schema.oneOf ? 'oneOf' : null

    if (schema.unevaluatedProperties === false) {
      if (schema.if && (schema.then || schema.else) && !branchKeyword && !schema.patternProperties && !schema.dependentSchemas) {
        // Tier 2.5: if/then/else — re-emit if function + branch-inline duplication
        // Can't reuse _if from above (block-scoped), so regenerate
        const ifLines2 = []
        genCode(schema.if, '_iv2', ifLines2, ctx)
        const ufi = ctx.varCounter++
        const ifFn2 = ifLines2.length === 0
          ? `function(_iv2){return true}`
          : `function(_iv2){${ifLines2.join(';')};return true}`

        // if props are only evaluated when if matches (spec: failed applicators produce no annotations)
        const ifProps = []
        if (schema.if && schema.if.properties) ifProps.push(...Object.keys(schema.if.properties))
        const thenEval = schema.then ? evaluatedFor(schema.then, ctx) : { props: [] }
        const elseEval = schema.else ? evaluatedFor(schema.else, ctx) : { props: [] }
        const uniqueThen = [...new Set([...baseProps, ...ifProps, ...(thenEval.props || [])])]
        const uniqueElse = [...new Set([...baseProps, ...(elseEval.props || [])])]

        const thenCheck = genCharCodeSwitch(uniqueThen, v, ctx)
        const elseCheck = genCharCodeSwitch(uniqueElse, v, ctx)
        const guard = isObj ? '' : `if(typeof ${v}==='object'&&${v}!==null&&!Array.isArray(${v}))`
        lines.push(`${guard}{const _uif${ufi}=${ifFn2};if(_uif${ufi}(${v})){${thenCheck}}else{${elseCheck}}}`)
      } else if (branchKeyword) {
        // Tier 3: anyOf/oneOf — runtime tracking
        const branches = schema[branchKeyword]
        const branchProps = []
        for (const sub of branches) {
          const subResult = evaluatedFor(sub, ctx)
          branchProps.push(subResult.props || [])
        }
        const allDynamicKeys = [...new Set(branchProps.flat())]
        const dynamicOnly = allDynamicKeys.filter(k => !baseProps.includes(k))

        if (dynamicOnly.length > 0 && dynamicOnly.length <= 32) {
          // TRICK 5: bit-packed evaluated set — SINGLE PASS (validation + tracking combined)
          const ei = ctx.varCounter++
          const evVar = `_ev${ei}`
          const bitMap = new Map()
          dynamicOnly.forEach((k, i) => bitMap.set(k, i))
          const branchMasks = branchProps.map(props => {
            let mask = 0
            for (const p of props) {
              if (bitMap.has(p)) mask |= (1 << bitMap.get(p))
            }
            return mask
          })

          // TRICK 4: Direct function calls — no array, no loop, V8 can inline
          const bfi = ctx.varCounter++
          lines.push(`{let ${evVar}=0`)
          const fnVars = []
          for (let i = 0; i < branches.length; i++) {
            const subLines2 = []
            genCode(branches[i], '_bv', subLines2, ctx)
            const fnVar = `_bf${bfi}_${i}`
            fnVars.push(fnVar)
            const fnBody = subLines2.length === 0 ? `function(_bv){return true}` : `function(_bv){${subLines2.join(';')};return true}`
            lines.push(`const ${fnVar}=${fnBody}`)
          }
          if (branchKeyword === 'oneOf') {
            // oneOf: exactly one must match — direct calls
            lines.push(`let _oc${bfi}=0`)
            for (let i = 0; i < branches.length; i++) {
              lines.push(`if(${fnVars[i]}(${v})){_oc${bfi}++;${evVar}=${branchMasks[i]};if(_oc${bfi}>1)return false}`)
            }
            lines.push(`if(_oc${bfi}!==1)return false`)
          } else {
            // anyOf: at least one must match — direct calls, collect all
            lines.push(`let _am${bfi}=false`)
            for (let i = 0; i < branches.length; i++) {
              lines.push(`if(${fnVars[i]}(${v})){_am${bfi}=true;${evVar}|=${branchMasks[i]}}`)
            }
            lines.push(`if(!_am${bfi})return false`)
          }

          // Final check: static keys inline + dynamic keys via bitmask
          const staticCheck = baseProps.length > 0 ? baseProps.map(k => `_k===${JSON.stringify(k)}`).join('||') : ''
          const groups = new Map()
          for (const k of dynamicOnly) {
            const cc = k.charCodeAt(0)
            if (!groups.has(cc)) groups.set(cc, [])
            groups.get(cc).push(k)
          }
          let switchCases = ''
          for (const [cc, groupKeys] of groups) {
            const cond = groupKeys.map(k => `_k===${JSON.stringify(k)}&&(${evVar}&${1 << bitMap.get(k)})`).join('||')
            switchCases += `case ${cc}:if(${cond})continue;break;`
          }
          const dynamicCheck = `switch(_k.charCodeAt(0)){${switchCases}default:break}`
          const inner = staticCheck
            ? `for(var _k in ${v}){if(${staticCheck})continue;${dynamicCheck}if(${ownFail(ctx, v)})return false}`
            : `for(var _k in ${v}){${dynamicCheck}if(${ownFail(ctx, v)})return false}`
                      _deferOrInline(ctx, lines, v, isObj ? inner + '}' : `if(typeof ${v}==='object'&&${v}!==null&&!Array.isArray(${v})){${inner}}}`)
        } else {
          // Fallback: plain object tracking
          const ei = ctx.varCounter++
          const evVar = `_ev${ei}`
          const fns = []
          for (let i = 0; i < branches.length; i++) {
            const subLines2 = []
            genCode(branches[i], '_bv', subLines2, ctx)
            fns.push(subLines2.length === 0 ? `function(_bv){return true}` : `function(_bv){${subLines2.join(';')};return true}`)
          }
          const bfi = ctx.varCounter++
          ctx.closureVars.push(`_bk${bfi}`)
          ctx.closureVals.push(branchProps)
          lines.push(`{const ${evVar}=Object.create(null)`)
          for (const k of baseProps) lines.push(`${evVar}[${JSON.stringify(k)}]=1`)
          lines.push(`const _bf${bfi}=[${fns.join(',')}]`)
          if (branchKeyword === 'oneOf') {
            // Single pass: validate oneOf (exactly one) + track evaluated
            lines.push(`let _oc${bfi}=0;for(let _bi=0;_bi<_bf${bfi}.length;_bi++){if(_bf${bfi}[_bi](${v})){_oc${bfi}++;for(const _p of _bk${bfi}[_bi])${evVar}[_p]=1;if(_oc${bfi}>1)return false}}if(_oc${bfi}!==1)return false`)
          } else {
            // Single pass: validate anyOf (at least one) + track all matching
            lines.push(`let _am${bfi}=false;for(let _bi=0;_bi<_bf${bfi}.length;_bi++){if(_bf${bfi}[_bi](${v})){_am${bfi}=true;for(const _p of _bk${bfi}[_bi])${evVar}[_p]=1}}if(!_am${bfi})return false`)
          }
          const inner = `for(var _k in ${v}){if(!${evVar}[_k]&&${ownFail(ctx, v)})return false}`
                      _deferOrInline(ctx, lines, v, isObj ? inner + '}' : `if(typeof ${v}==='object'&&${v}!==null&&!Array.isArray(${v})){${inner}}}`)
        }
      } else if (schema.dependentSchemas) {
        // dependentSchemas: conditional merge at runtime
        const ei = ctx.varCounter++
        const evVar = `_ev${ei}`
        lines.push(`{const ${evVar}=Object.create(null)`)
        for (const k of baseProps) lines.push(`${evVar}[${JSON.stringify(k)}]=1`)
        for (const [trigger, depSchema] of Object.entries(schema.dependentSchemas)) {
          const depResult = evaluatedFor(depSchema, ctx)
          if (depResult.props && depResult.props.length > 0) {
            // Asked of an object only: untyped, the document may be null.
            lines.push(`if(${isObj ? '' : `typeof ${v}==='object'&&${v}!==null&&!Array.isArray(${v})&&`}${presentKeyExpr(ctx, v, trigger)}){${depResult.props.map(k => `${evVar}[${JSON.stringify(k)}]=1`).join(';')}}`)
          }
        }
        const inner = `for(var _k in ${v}){if(!${evVar}[_k]&&${ownFail(ctx, v)})return false}`
                  _deferOrInline(ctx, lines, v, isObj ? inner + '}' : `if(typeof ${v}==='object'&&${v}!==null&&!Array.isArray(${v})){${inner}}}`)
      } else {
        // General fallback: collect all patternProperties from root + allOf sub-schemas + if
        // and use runtime regex matching
        const allPatterns = []
        if (schema.patternProperties) {
          allPatterns.push(...Object.keys(schema.patternProperties))
        }
        if (schema.allOf) {
          for (const sub of schema.allOf) {
            if (sub && sub.patternProperties) {
              allPatterns.push(...Object.keys(sub.patternProperties))
            }
          }
        }
        // lone if (no then/else) still contributes annotations when it passes
        if (schema.if && !schema.then && !schema.else && schema.if.patternProperties) {
          allPatterns.push(...Object.keys(schema.if.patternProperties))
        }
        if (allPatterns.length > 0) {
          const ei = ctx.varCounter++
          const evVar = `_ev${ei}`
          lines.push(`{const ${evVar}=Object.create(null)`)
          for (const k of baseProps) lines.push(`${evVar}[${JSON.stringify(k)}]=1`)
          const reVars = []
          for (const pat of allPatterns) {
            const ri = ctx.varCounter++
            ctx.closureVars.push(`_ure${ri}`)
            ctx.closureVals.push(safeReClosure(ctx, pat))
            reVars.push(`_ure${ri}`)
          }
          if (schema.if && !schema.then && !schema.else) {
            // Lone if: run the if check first; if it passes, its patternProperties contribute
            const ifLines2 = []
            genCode(schema.if, '_iv2', ifLines2, ctx)
            const ufi = ctx.varCounter++
            const ifFn = ifLines2.length === 0
              ? `function(_iv2){return true}`
              : `function(_iv2){${ifLines2.join(';')};return true}`
            // Mark keys matching if's patterns as evaluated only when if passes
            const ifPatterns = schema.if.patternProperties ? Object.keys(schema.if.patternProperties) : []
            const ifReVars = []
            for (const pat of ifPatterns) {
              const ri = ctx.varCounter++
              ctx.closureVars.push(`_ure${ri}`)
              ctx.closureVals.push(safeReClosure(ctx, pat))
              ifReVars.push(`_ure${ri}`)
            }
            const rootReVars = []
            if (schema.patternProperties) {
              for (const pat of Object.keys(schema.patternProperties)) {
                const ri = ctx.varCounter++
                ctx.closureVars.push(`_ure${ri}`)
                ctx.closureVals.push(safeReClosure(ctx, pat))
                rootReVars.push(`_ure${ri}`)
              }
            }
            const rootPatCheck = rootReVars.map(rv => `if(${rv}.test(_k))continue;`).join('')
            const ifPatCheck = ifReVars.map(rv => `if(${rv}.test(_k))continue;`).join('')
            const inner = `const _uif${ufi}=${ifFn};if(_uif${ufi}(${v})){for(var _k in ${v}){if(${evVar}[_k])continue;${rootPatCheck}${ifPatCheck}if(${ownFail(ctx, v)})return false}}else{for(var _k in ${v}){if(${evVar}[_k])continue;${rootPatCheck}if(${ownFail(ctx, v)})return false}}`
                          _deferOrInline(ctx, lines, v, isObj ? inner + '}' : `if(typeof ${v}==='object'&&${v}!==null&&!Array.isArray(${v})){${inner}}}`)
          } else {
            const inner = `for(var _k in ${v}){if(${evVar}[_k])continue;${reVars.map(rv => `if(${rv}.test(_k)){${evVar}[_k]=1;continue}`).join('')}if(${ownFail(ctx, v)})return false}`
                          _deferOrInline(ctx, lines, v, isObj ? inner + '}' : `if(typeof ${v}==='object'&&${v}!==null&&!Array.isArray(${v})){${inner}}}`)
          }
        } else {
          // Nothing dynamic contributes a name (a lone if with no properties
          // or patterns, say): only the fixed names are evaluated. This branch
          // used to emit nothing, and nothing read as valid.
          const ei = ctx.varCounter++
          const evVar = `_ev${ei}`
          lines.push(`{const ${evVar}=Object.create(null)`)
          for (const k of baseProps) lines.push(`${evVar}[${JSON.stringify(k)}]=1`)
          const inner = `for(var _k in ${v}){if(!${evVar}[_k]&&${ownFail(ctx, v)})return false}`
          _deferOrInline(ctx, lines, v, isObj ? inner + '}' : `if(typeof ${v}==='object'&&${v}!==null&&!Array.isArray(${v})){${inner}}}`)
        }
      }
    } else if (typeof schema.unevaluatedProperties === 'object') {
      // Tier 3 with schema: validate unknown keys against sub-schema
      const ei = ctx.varCounter++
      const evVar = `_ev${ei}`
      const ukVar = `_uk${ei}`
      lines.push(`{const ${evVar}=Object.create(null)`)
      for (const k of baseProps) lines.push(`${evVar}[${JSON.stringify(k)}]=1`)

      if (branchKeyword) {
        const branches = schema[branchKeyword]
        const branchProps = []
        for (const sub of branches) {
          const subResult = evaluatedFor(sub, ctx)
          branchProps.push(subResult.props || [])
        }
        const fns = []
        for (let i = 0; i < branches.length; i++) {
          const subLines2 = []
          genCode(branches[i], '_bv', subLines2, ctx)
          fns.push(subLines2.length === 0 ? `function(_bv){return true}` : `function(_bv){${subLines2.join(';')};return true}`)
        }
        const bfi = ctx.varCounter++
        ctx.closureVars.push(`_bk${bfi}`)
        ctx.closureVals.push(branchProps)
        lines.push(`const _bf${bfi}=[${fns.join(',')}]`)
        if (branchKeyword === 'oneOf') {
          lines.push(`for(let _bi=0;_bi<_bf${bfi}.length;_bi++){if(_bf${bfi}[_bi](${v})){for(const _p of _bk${bfi}[_bi])${evVar}[_p]=1;break}}`)
        } else {
          lines.push(`for(let _bi=0;_bi<_bf${bfi}.length;_bi++){if(_bf${bfi}[_bi](${v})){for(const _p of _bk${bfi}[_bi])${evVar}[_p]=1}}`)
        }
      }

      const subLines2 = []
      genCode(schema.unevaluatedProperties, `${v}[${ukVar}]`, subLines2, ctx)
      if (subLines2.length > 0) {
        const check = subLines2.join(';')
        const inner = `${ownHead(ctx, v, ukVar, 'var')}{if(${evVar}[${ukVar}])continue;${check}}`
                  _deferOrInline(ctx, lines, v, isObj ? inner + '}' : `if(typeof ${v}==='object'&&${v}!==null&&!Array.isArray(${v})){${inner}}}`)
      } else {
        lines.push('}')
      }
    }
  }
}

function genUnevaluatedItemsNode(schema, v, lines, ctx, knownType, isArr) {
  const evalResult = evaluatedFor(schema, ctx)

  // Check if allItems from anyOf/oneOf branches with `items` keyword needs dynamic tracking
  const branchKw = schema.anyOf ? 'anyOf' : schema.oneOf ? 'oneOf' : null
  const hasConditionalItems = evalResult.allItems && evalResult.dynamic && branchKw &&
    schema[branchKw].some(sub => sub && typeof sub === 'object' && ((sub.items && typeof sub.items === 'object') || sub.items === true))

  if (schema.unevaluatedItems === true || (evalResult.allItems && !hasConditionalItems)) {
    // All items evaluated or unevaluatedItems:true — no-op. Not when the
    // items that evaluate every item may sit in a branch that fails (an
    // if/then/else, or a oneOf one level down): the union of the branches is
    // not what the passing ones evaluate, and an item only a failing branch
    // covered was accepted.
    if (schema.unevaluatedItems !== true && evalResult.dynamic && !(schema.items === true || (schema.items !== null && typeof schema.items === 'object' && !Array.isArray(schema.items)))) throw DECLINE
  } else if (!evalResult.dynamic) {
    // Static: all evaluated items known at compile-time
    if (schema.unevaluatedItems === false) {
      // TRICK 6: Array.length comparison only
      const maxIdx = evalResult.items || 0
      const inner = `if(${v}.length>${maxIdx})return false`
              _deferOrInline(ctx, lines, v, isArr ? inner : `if(Array.isArray(${v})){${inner}}`)
    } else if (typeof schema.unevaluatedItems === 'object') {
      const maxIdx = evalResult.items || 0
      const ui = ctx.varCounter++
      const elemVar = `_ue${ui}`
      const idxVar = `_ui${ui}`
      const subLines = []
      genCode(schema.unevaluatedItems, elemVar, subLines, ctx)
      if (subLines.length > 0) {
        const check = subLines.join(';')
        const inner = `for(let ${idxVar}=${maxIdx};${idxVar}<${v}.length;${idxVar}++){const ${elemVar}=${v}[${idxVar}];${check}}`
                  _deferOrInline(ctx, lines, v, isArr ? inner : `if(Array.isArray(${v})){${inner}}`)
      }
    }
  } else {
    // Dynamic: runtime tracking of max evaluated index
    // Compute baseIdx from unconditional sources only (root prefixItems/items, allOf)
    let baseIdx = 0
    if (schema.prefixItems) baseIdx = Math.max(baseIdx, schema.prefixItems.length)
    if (schema.items && typeof schema.items === 'object') baseIdx = Infinity // items: schema → all evaluated
    // A $ref beside them counts as one more allOf member. Left out, the items
    // its target evaluates were refused.
    if (schema.allOf || schema.$ref) {
      for (const sub of [...(schema.allOf || []), ...(schema.$ref ? [{ $ref: schema.$ref }] : [])]) {
        const subR = evaluatedFor(sub, ctx)
        // A member whose items depend on its own branches: its largest
        // prefix is not one every passing document has.
        if (subR.dynamic && (subR.items !== null || subR.allItems)) throw DECLINE
        if (subR.items !== null) baseIdx = Math.max(baseIdx, subR.items)
        if (subR.allItems) baseIdx = Infinity
      }
    }
    if (baseIdx === Infinity) baseIdx = 0 // allItems already handled above
    const branchKeyword = schema.anyOf ? 'anyOf' : schema.oneOf ? 'oneOf' : null

    if (branchKeyword && (schema.unevaluatedItems === false || typeof schema.unevaluatedItems === 'object')) {
      // anyOf/oneOf: each branch may evaluate different number of items
      const branches = schema[branchKeyword]
      const branchMaxIdx = []
      const branchAllItems = []
      for (const sub of branches) {
        const subR = evaluatedFor(sub, ctx)
        if (subR.dynamic && (subR.items !== null || subR.allItems)) throw DECLINE
        branchMaxIdx.push(subR.items || 0)
        branchAllItems.push(subR.allItems)
      }
      // Runtime: find max evaluated index across all matching branches
      const fns = []
      for (let i = 0; i < branches.length; i++) {
        const subLines2 = []
        genCode(branches[i], '_bv', subLines2, ctx)
        fns.push(subLines2.length === 0 ? `function(_bv){return true}` : `function(_bv){${subLines2.join(';')};return true}`)
      }
      const bfi = ctx.varCounter++
      const ei = ctx.varCounter++
      const evVar = `_eidx${ei}`
      lines.push(`{let ${evVar}=${baseIdx}`)
      lines.push(`const _bf${bfi}=[${fns.join(',')}]`)
      const maxExprs = branchMaxIdx.map((m, i) => {
        // An array's length only: `items` passes null too.
        if (branchAllItems[i]) return isArr ? `_bi===${i}?${v}.length` : `_bi===${i}?(Array.isArray(${v})?${v}.length:0)`
        return `_bi===${i}?${Math.max(m, baseIdx)}`
      }).join(':') + `:${baseIdx}`
      if (branchKeyword === 'oneOf') {
        lines.push(`for(let _bi=0;_bi<_bf${bfi}.length;_bi++){if(_bf${bfi}[_bi](${v})){${evVar}=${maxExprs};break}}`)
      } else {
        lines.push(`for(let _bi=0;_bi<_bf${bfi}.length;_bi++){if(_bf${bfi}[_bi](${v})){const _m=${maxExprs};if(_m>${evVar})${evVar}=_m}}`)
      }
      if (schema.unevaluatedItems === false) {
        const inner = `if(${v}.length>${evVar})return false`
                  _deferOrInline(ctx, lines, v, isArr ? inner + '}' : `if(Array.isArray(${v})){${inner}}}`)
      } else {
        const ui = ctx.varCounter++
        const elemVar = `_ue${ui}`
        const idxVar = `_ui${ui}`
        const subLines = []
        genCode(schema.unevaluatedItems, elemVar, subLines, ctx)
        if (subLines.length > 0) {
          const check = subLines.join(';')
          const inner = `for(let ${idxVar}=${evVar};${idxVar}<${v}.length;${idxVar}++){const ${elemVar}=${v}[${idxVar}];${check}}`
                      _deferOrInline(ctx, lines, v, isArr ? inner + '}' : `if(Array.isArray(${v})){${inner}}}`)
        } else {
          lines.push('}')
        }
      }
    } else if (schema.if && (schema.unevaluatedItems === false || typeof schema.unevaluatedItems === 'object')) {
      // if/then/else (or lone if): branch-specific max index
      const ifEval = evaluatedFor(schema.if, ctx)
      const thenEval = schema.then ? evaluatedFor(schema.then, ctx) : { items: null }
      const elseEval = schema.else ? evaluatedFor(schema.else, ctx) : { items: null }
      // Each part's own prefix only: one that evaluates every item, or whose
      // items depend on branches of its own, is not modeled here.
      for (const r of [ifEval, thenEval, elseEval]) if (r.allItems || (r.dynamic && r.items !== null && r.items !== undefined)) throw DECLINE
      const ifIdx = ifEval.items || 0
      const thenIdx = Math.max(baseIdx, ifIdx, thenEval.items || 0)
      const elseIdx = Math.max(baseIdx, elseEval.items || 0)

      const ifLines2 = []
      genCode(schema.if, '_iv3', ifLines2, ctx)
      const ufi = ctx.varCounter++
      const ifFn3 = ifLines2.length === 0
        ? `function(_iv3){return true}`
        : `function(_iv3){${ifLines2.join(';')};return true}`

      const guard = isArr ? '' : `if(Array.isArray(${v}))`
      if (schema.unevaluatedItems === false) {
        lines.push(`${guard}{const _uif${ufi}=${ifFn3};if(_uif${ufi}(${v})){if(${v}.length>${thenIdx})return false}else{if(${v}.length>${elseIdx})return false}}`)
      } else {
        // A schema: each item past the branch's evaluated prefix is checked
        // against it. Nothing was written here, so every such item passed.
        const ui = ctx.varCounter++
        const elemVar = `_ue${ui}`
        const idxVar = `_ui${ui}`
        const subLines = []
        genCode(schema.unevaluatedItems, elemVar, subLines, ctx)
        if (subLines.length > 0) {
          lines.push(`${guard}{const _uif${ufi}=${ifFn3};for(let ${idxVar}=_uif${ufi}(${v})?${thenIdx}:${elseIdx};${idxVar}<${v}.length;${idxVar}++){const ${elemVar}=${v}[${idxVar}];${subLines.join(';')}}}`)
        }
      }
    } else if ((schema.contains || (schema.allOf && schema.allOf.some(s => s && s.contains))) && (schema.unevaluatedItems === false || typeof schema.unevaluatedItems === 'object')) {
      // contains + unevaluatedItems: per-item tracking of which items are matched by contains
      // Collect contains from root and allOf sub-schemas
      const allContains = []
      if (schema.contains) allContains.push(schema.contains)
      if (schema.allOf) {
        for (const sub of schema.allOf) {
          if (sub && sub.contains) allContains.push(sub.contains)
        }
      }
      const ci = ctx.varCounter++
      const evArr = `_cev${ci}`
      const containsFns = []
      for (const c of allContains) {
        const cLines = []
        genCode(c, '_cv', cLines, ctx)
        containsFns.push(cLines.length === 0
          ? `function(_cv){return true}`
          : `function(_cv){${cLines.join(';')};return true}`)
      }
      const cfnArr = `_cfn${ci}`
      lines.push(`{const ${cfnArr}=[${containsFns.join(',')}]`)
      // Mark items evaluated by prefixItems
      lines.push(`const ${evArr}=[]`)
      if (baseIdx > 0) {
        lines.push(`for(let _i=0;_i<${Math.min(baseIdx, 1000)};_i++)${evArr}[_i]=true`)
      }
      // Mark items matched by each contains function
      lines.push(`if(Array.isArray(${v})){for(let _ci=0;_ci<${v}.length;_ci++){for(let _cj=0;_cj<${cfnArr}.length;_cj++){if(${cfnArr}[_cj](${v}[_ci])){${evArr}[_ci]=true;break}}}}`)
      if (schema.unevaluatedItems === false) {
        const inner = `if(Array.isArray(${v})){for(let _ci=0;_ci<${v}.length;_ci++){if(!${evArr}[_ci])return false}}`
                  _deferOrInline(ctx, lines, v, inner + '}')
      } else {
        // unevaluatedItems: {schema}
        const ui = ctx.varCounter++
        const elemVar = `_ue${ui}`
        const subLines = []
        genCode(schema.unevaluatedItems, elemVar, subLines, ctx)
        if (subLines.length > 0) {
          const check = subLines.join(';')
          const inner = `if(Array.isArray(${v})){for(let _ci=0;_ci<${v}.length;_ci++){if(!${evArr}[_ci]){const ${elemVar}=${v}[_ci];${check}}}}`
                      _deferOrInline(ctx, lines, v, inner + '}')
        } else {
          lines.push('}')
        }
      }
    } else if (schema.unevaluatedItems === false || (typeof schema.unevaluatedItems === 'object' && schema.unevaluatedItems !== null)) {
      // No form above models this one. The largest prefix over every branch,
      // which this used to check against, accepted an item only a failing
      // branch evaluated; emitting nothing for a schema passed every item.
      throw DECLINE
    }
  }
}

// Formats whose check is large enough that repeating it at every call site
// costs more than the call. They are hoisted once per compiled function and
// invoked by name: one real schema with four email fields grew by 20 KB when
// the check was inlined at each of them.
const emailHelper = () => `function _em(_s){${getFormats().emailSource('_s', true)}return true}`
// The same check for a function compiled and run on V8: an address under 64
// characters is over no length limit, so with no quoted local part and no
// address literal one expression is the whole rule. Longer ones and those two
// shapes take the scan.
let _emailExpression
const emailExpression = () => {
  if (_emailExpression) return _emailExpression
  const word = "[\\w!#$%&'*+/=?^`{|}~-]+", label = '[0-9A-Za-z]+(?:-+[0-9A-Za-z]+)*'
  return _emailExpression = `const _em=(()=>{const _emE=${new RegExp(`^${word}(?:\\.${word})*@${label}(?:\\.${label})*$`)};${emailHelper().replace('_em', '_emS')}` +
    'return(_s)=>_s.length<64&&_s.charCodeAt(0)!==34&&_s.charCodeAt(_s.length-1)!==93?_emE.test(_s):_emS(_s)})()'
}
// An IPv4 address and a duration read character by character, for functions
// that run in this process: the expressions are shorter and are what a module
// is written with. A short duration takes 6.4 ns against 12.9 on Node 24. On
// Bun the expression is faster for one with every part, and stays.
const ip4Expression = () => 'const _ip4=/' + getFormats().IPV4.source + '/'
const ip4Reader = () => `const _ip4={test(_s){${getFormats().ipv4Source('_s', true)}return true}}`
// t: 0 before the T, 3 after it. u: the place of the last unit, since a unit
// follows the one before it with none left out (RFC 3339 appendix A). A text
// over 11 characters has many parts and goes to the expression.
const DURATION_READER = 'const _dur={test(_s){const n=_s.length;if(_s.charCodeAt(0)!==80||n<3)return false;let i=1,t=0,u=0,c=0;' +
  'while(i<n){c=_s.charCodeAt(i);if(c===84){if(t!==0)return false;t=3;u=0;if(++i===n)return false;continue}' +
  'if(!(c>47&&c<58))return false;do{if(++i===n)return false;c=_s.charCodeAt(i)}while(c>47&&c<58);' +
  'const w=t===0?c===89?1:c===77?2:c===68?3:c===87?4:0:c===72?1:c===77?2:c===83?3:0;' +
  'if(w===0||(w===4?u!==0||i!==n-1:u!==0&&w!==u+1))return false;u=w;i++}return true}}'
// A preamble with the helpers above in the forms that run here.
function withExpressions (text) {
  // Where the helper starts in code: the same text inside a literal is the
  // schema's (rewriteCode).
  if (text.includes('function _em(')) text = rewriteCode(text, emailHelper(), emailExpression, true)
  if (text.includes('const _ip4=/')) text = rewriteCode(text, ip4Expression(), ip4Reader, true)
  if (text.includes('function _uu(')) text = rewriteCode(text, getFormats().uuidHelperSource('_uu'), () => getFormats().uuidExpressionSource('_uu'), true)
  return text
}

// `uri` is the most expensive format an ordinary document carries: a schema
// with a handful of URL fields spent more time here than on every structural
// check put together. The walk reads its character classes out of hoisted
// tables, so it is declared once per compiled function rather than inlined at
// each call site, where the tables would have to be rebuilt.
const uriHelper = () => getFormats().uriHelperSource('_uri')

// A table with no prototype, read with Object.hasOwn: `format: 'constructor'`
// used to find Object here and `format: 'hasOwnProperty'` threw while
// compiling.
const FORMAT_CODEGEN = Object.assign(Object.create(null), {
  email: (v, isStr, ctx) => {
    if (!ctx) return getFormats().emailSource(v, isStr)
    hoistOnce(ctx, '_emHoisted', ctx.live && !_bun ? emailExpression() : emailHelper())
    return isStr ? `if(!_em(${v}))return false` : `if(typeof ${v}==='string'&&!_em(${v}))return false`
  },
  'json-pointer': (...a) => getFormats().jsonPointerSource(...a),
  'relative-json-pointer': (...a) => getFormats().relativeJsonPointerSource(...a),
  'uri-template': (...a) => getFormats().uriTemplateSource(...a),
  // The URI family shares one hoisted walk (uriHelper): `_uri` is the uri
  // check with its regex in front, `_urif(s, mode)` the other three with
  // theirs, `_uriw(s, mode)` the walk itself.
  iri: (v, isStr, ctx) => {
    if (!ctx) return getFormats().iriSource(v, isStr)
    hoistOnce(ctx, '_uriHoisted', uriHelper())
    return isStr ? `if(!_urif(${v},3))return false` : `if(typeof ${v}==='string'&&!_urif(${v},3))return false`
  },
  'iri-reference': (v, isStr, ctx) => {
    if (!ctx) return getFormats().iriReferenceSource(v, isStr)
    hoistOnce(ctx, '_uriHoisted', uriHelper())
    return isStr ? `if(!_urif(${v},2))return false` : `if(typeof ${v}==='string'&&!_urif(${v},2))return false`
  },
  'idn-email': (...a) => getFormats().idnEmailSource(...a),
  regex: (v, isStr) => {
    const inner = `try{new RegExp(${v},'u')}catch(_er){return false}`
    return isStr ? `{${inner}}` : `if(typeof ${v}==='string'){${inner}}`
  },
  date: (v, isStr, ctx) => {
    if (!ctx) return getFormats().dateSource(v, isStr)
    hoistOnce(ctx, '_pr2Hoisted', getFormats().pairHelperSource('_pr2'))
    return getFormats().datePairSource(v, isStr, '_pr2')
  },
  uuid: (v, isStr, ctx) => {
    if (!ctx) return getFormats().uuidSource(v, isStr)
    hoistOnce(ctx, '_uuHoisted', ctx.live && !_bun ? getFormats().uuidExpressionSource('_uu') : getFormats().uuidHelperSource('_uu'))
    return isStr ? `if(!_uu(${v}))return false` : `if(typeof ${v}==='string'&&!_uu(${v}))return false`
  },
  'date-time': (...a) => getFormats().dateTimeSource(...a),
  time: (...a) => getFormats().timeSource(...a),
  duration: (v, isStr, ctx) => {
    if (!ctx || !ctx.live || _bun) return getFormats().durationSource(v, isStr)
    hoistOnce(ctx, '_durHoisted', DURATION_READER)
    // The expression stands in the body: behind a name or a call it took 2.5 ns more.
    const no = `(${v}.length>11?!${getFormats().DURATION_RE}.test(${v}):!_dur.test(${v}))`
    return isStr ? `if${no}return false` : `if(typeof ${v}==='string'&&${no})return false`
  },
  uri: (v, isStr, ctx) => {
    if (!ctx) return getFormats().uriSource(v, isStr)
    hoistOnce(ctx, '_uriHoisted', uriHelper())
    return isStr ? `if(!_uri(${v}))return false` : `if(typeof ${v}==='string'&&!_uri(${v}))return false`
  },
  url: (v, isStr, ctx) => {
    if (!ctx) return isStr ? `if(!(function(){${getFormats().urlHelperSource('_url')}return _url})()(${v}))return false` : `if(typeof ${v}==='string'&&!(function(){${getFormats().urlHelperSource('_url')}return _url})()(${v}))return false`
    hoistOnce(ctx, '_urlHoisted', getFormats().urlHelperSource('_url'))
    return isStr ? `if(!_url(${v}))return false` : `if(typeof ${v}==='string'&&!_url(${v}))return false`
  },
  'uri-reference': (v, isStr, ctx) => {
    if (!ctx) return getFormats().uriReferenceSource(v, isStr)
    hoistOnce(ctx, '_uriHoisted', uriHelper())
    return isStr ? `if(!_urif(${v},0))return false` : `if(typeof ${v}==='string'&&!_urif(${v},0))return false`
  },
  ipv4: (v, isStr, ctx) => {
    if (!ctx) return getFormats().ipv4Source(v, isStr)
    // Hoisted: a regex literal in the body would build a new RegExp per call.
    hoistOnce(ctx, '_ip4Hoisted', ctx.live ? ip4Reader() : ip4Expression())
    return isStr ? `if(!_ip4.test(${v}))return false` : `if(typeof ${v}==='string'&&!_ip4.test(${v}))return false`
  },
  ipv6: (v, isStr, ctx) => {
    if (!ctx) return getFormats().ipv6Source(v, isStr)
    hoistOnce(ctx, '_ip6Hoisted', 'const _ip6f=/' + getFormats().IPV6_FULL.source + '/')
    // The fast accept jumps past the walk; the walk's `return false`s are what
    // the error generators rewrite, so they stay as they are.
    const body = `_ip6:{if(${v}.length>=15&&_ip6f.test(${v}))break _ip6;${getFormats().ipv6Source(v, true).replace(/^\{|\}$/g, '')}}`
    return isStr ? body : `if(typeof ${v}==='string'){${body}}`
  },
  // IDNA2008 for `xn--` labels and internationalised names: the checks are
  // hoisted as `_idna()`, built on its first call (idnaHelperSource). With no
  // context to hoist into, the object is built in place, on the rare path
  // that reads it.
  hostname: (v, isStr, ctx) => getFormats().hostnameIdnaSource(v, isStr, idnaRef(ctx)),
  'idn-hostname': (v, isStr, ctx) => getFormats().idnHostnameSource(v, isStr, idnaRef(ctx)),
})

// An inline check declares locals (`_n`, `_c2`, `_h2`), and the generator
// names the value it reads (`_c2` for a property, `_h2["k"]` for one read
// off an object it holds). Where the check declares a name its own input
// mentions, the declaration shadows the input and the check throws, so that
// value is given a name of its own first. Only then;
// tests/test_no_throw_on_any_document.js.
function declares (code, name) {
  for (const before of ['const ', 'let ', 'var ', ',']) {
    const text = before + name + '='
    for (let i = code.indexOf(text); i !== -1; i = code.indexOf(text, i + 1)) if (code[i + text.length] !== '=') return true
  }
  return false
}
// Whether `text`, an expression or a statement written into the check,
// mentions a name the check declares. Every word of the text is asked,
// those inside its string literals too: a yes too many costs a rename.
const WORD = /[A-Za-z_$][\w$]*/g
// The names `code` declares, read from the code itself with its literals
// blanked: each declarator of a `const`, `let` or `var` (with a value or
// without, `let _i=0,_h;`), the name a `catch` binds, and the name and the
// parameters of a function or an arrow. It was a pattern for `name=` after a
// keyword or a comma, which saw neither `_h` of the uri-template check nor
// `_er` of a `catch(_er)`. Where the code cannot be read every word of it is
// taken for declared: a yes too many costs a rename.
const BINDER = /\b(?:const|let|var)\s+|\bcatch\s*\(\s*([A-Za-z_$][\w$]*)|\bfunction\b\s*([A-Za-z_$][\w$]*)?\s*\(([^()]*)\)/g
const NAME_AT = /[A-Za-z_$][\w$]*/y
// One check's code is asked about by each program written for a schema.
const DECLARED = new Map()
function declaredNames (code) {
  let names = DECLARED.get(code)
  if (names !== undefined) return names
  if (DECLARED.size >= 256) DECLARED.clear()
  DECLARED.set(code, (names = namesDeclared(code)))
  return names
}
function namesDeclared (code) {
  const names = new Set()
  let text
  try { text = maskLiterals(code) } catch (e) {
    if (e !== DECLINE) throw e
    WORD.lastIndex = 0
    for (let m; (m = WORD.exec(code)) !== null;) names.add(m[0])
    return names
  }
  const words = (part) => { if (part) { WORD.lastIndex = 0; for (let m; (m = WORD.exec(part)) !== null;) names.add(m[0]) } }
  // An arrow's parameters, read back from each `=>`: a name, or what stands
  // between the parentheses before it. (As an alternative of the pattern
  // below it was tried at every word of the text.)
  for (let a = text.indexOf('=>'); a !== -1; a = text.indexOf('=>', a + 2)) {
    let k = a - 1
    while (k >= 0 && text.charCodeAt(k) <= 32) k--
    if (text.charCodeAt(k) === 41) {
      let depth = 0, j = k
      for (; j >= 0; j--) { const d = text.charCodeAt(j); if (d === 41) depth++; else if (d === 40 && --depth === 0) break }
      if (j >= 0) words(text.slice(j + 1, k))
    } else {
      let j = k
      while (j >= 0 && /[\w$]/.test(text[j])) j--
      if (j < k) words(text.slice(j + 1, k + 1))
    }
  }
  BINDER.lastIndex = 0
  for (let m; (m = BINDER.exec(text)) !== null;) {
    if (m[1] !== undefined) { names.add(m[1]); continue }
    if (m[2] !== undefined || m[3] !== undefined) { if (m[2]) names.add(m[2]); words(m[3]); continue }
    // A declarator list: a name or a pattern, its value up to the comma that
    // ends it, and so on to the end of the statement.
    // The search goes on from the keyword: a value can hold a function.
    const from = BINDER.lastIndex
    let i = from
    for (;;) {
      while (text.charCodeAt(i) === 32) i++
      const c = text.charCodeAt(i)
      if (c === 123 || c === 91) {
        // A pattern: every word in it, to its closing bracket.
        let depth = 0, j = i
        for (; j < text.length; j++) { const d = text.charCodeAt(j); if (d === 123 || d === 91) depth++; else if ((d === 125 || d === 93) && --depth === 0) break }
        words(text.slice(i, j))
        i = j + 1
      } else {
        NAME_AT.lastIndex = i
        const n = NAME_AT.exec(text)
        if (n === null) break
        names.add(n[0])
        i = NAME_AT.lastIndex
      }
      // The value, to a comma or the end of the statement at this depth.
      let depth = 0, more = false
      for (; i < text.length; i++) {
        const d = text.charCodeAt(i)
        if (d === 40 || d === 91 || d === 123) depth++
        else if (d === 41 || d === 93 || d === 125) { if (depth-- === 0) break } else if (depth === 0) {
          if (d === 59 || d === 10) break
          if (d === 44) { more = true; i++; break }
          // `for(const k of x)`, `for(var k in x)`
          if (d === 32 && (text.startsWith(' of ', i) || text.startsWith(' in ', i))) break
        }
      }
      if (!more) break
    }
    BINDER.lastIndex = from
  }
  return names
}
function shadows (code, text) {
  if (code.length < 64) return false // a call of a hoisted helper declares nothing
  const names = declaredNames(code)
  if (names.size === 0) return false
  WORD.lastIndex = 0
  for (let m; (m = WORD.exec(text)) !== null;) if (names.has(m[0])) return true
  return false
}
for (const name of Object.keys(FORMAT_CODEGEN)) {
  const write = FORMAT_CODEGEN[name]
  FORMAT_CODEGEN[name] = (v, isStr, ctx, pair) => {
    const code = write(v, isStr, ctx, pair)
    if (!shadows(code, v)) return code
    return `{const _fmv=${v};${write('_fmv', isStr, ctx, pair)}}`
  }
}
function idnaRef (ctx) {
  if (!ctx || (!ctx.preamble && !ctx.helperCode)) return `(${getFormats().idnaFactorySource()})()`
  hoistOnce(ctx, '_idnaHoisted', getFormats().idnaHelperSource('_idna'))
  return '_idna()'
}

// `^[class]+$`, `^[class]{m,n}$` and `^[class]{n}$` for a class of ASCII
// letters, digits, `_` and `-`: a function in the preamble that reads each
// character once and looks it up in a 128-entry table. The inline form below
// read it again for every range it compared and built an arrow function on
// every call; component.json's `^[0-9a-z-_]+$` cost the default validator's
// RegExp the same. Null without a preamble, or for any other shape.
function classRunCheck (ctx, pattern, v) {
  if (!ctx || !ctx.preamble) return null
  let m = pattern.match(/^\^(\[[\w\-]+\])(\+|\{(\d+)\}|\{(\d+),(\d+)\})\$$/)
  if (!m) return null
  const cls = m[1]
  let min, max
  if (m[2] === '+') { min = 1; max = Infinity }
  else if (m[3] !== undefined) { min = max = +m[3]; if (max <= 16) return null }
  else { min = +m[4]; max = +m[5] }
  if (!(min <= max)) return null
  let re
  try { re = new RegExp('^' + cls + '$') } catch { return null }
  if (!ctx.classRuns) ctx.classRuns = new Map()
  const key = cls + '|' + min + '|' + max
  let name = ctx.classRuns.get(key)
  if (name === undefined) {
    name = '_cr' + ctx.varCounter++
    ctx.classRuns.set(key, name)
    const bits = []
    for (let c = 0; c < 128; c++) bits.push(re.test(String.fromCharCode(c)) ? 1 : 0)
    const lenCheck = max === Infinity ? `n<${min}` : min === max ? `n!==${min}` : `n<${min}||n>${max}`
    hoist(ctx, `const ${name}_t=new Uint8Array([${bits.join(',')}])\n  function ${name}(s){const n=s.length;if(${lenCheck})return false;for(let i=0;i<n;i++){const c=s.charCodeAt(i);if(c>127||${name}_t[c]===0)return false}return true}`)
  }
  return `${name}(${v})`
}

// Compile simple regex patterns to inline charCode checks — avoids RegExp engine overhead.
// Returns null if pattern is too complex for inline compilation.
// Handles: ^[charclass]{n}$, ^[charclass]+$, ^[charclass]*$, ^[charclass]{m,n}$
function compilePatternInline(pattern, varName) {
  // Match: ^[chars]{exact}$ — e.g., ^[0-9]{5}$
  let m = pattern.match(/^\^(\[[\w\-]+\])\{(\d+)\}\$$/)
  if (m) {
    const len = parseInt(m[2])
    // For small fixed-length patterns, fully unroll: avoids the per-call closure
    // allocation of the IIFE form. Cap at 16 chars to keep emitted code small.
    if (len <= 16) {
      const checks = []
      for (let i = 0; i < len; i++) {
        const ck = charClassToCheck(m[1], `${varName}.charCodeAt(${i})`)
        if (!ck) return null
        checks.push(ck)
      }
      return `${varName}.length===${len}&&${checks.join('&&')}`
    }
    const rangeCheck = charClassToCheck(m[1], `${varName}.charCodeAt(_pi)`)
    if (!rangeCheck) return null
    return `${varName}.length===${len}&&(()=>{for(let _pi=0;_pi<${len};_pi++){if(!(${rangeCheck}))return false}return true})()`
  }
  // Match: ^[chars]+$ — e.g., ^[a-z]+$
  m = pattern.match(/^\^(\[[\w\-]+\])\+\$$/)
  if (m) {
    const rangeCheck = charClassToCheck(m[1], `${varName}.charCodeAt(_pi)`)
    if (!rangeCheck) return null
    return `${varName}.length>0&&(()=>{for(let _pi=0;_pi<${varName}.length;_pi++){if(!(${rangeCheck}))return false}return true})()`
  }
  // Match: ^[chars]{m,n}$ — e.g., ^[a-zA-Z]{2,50}$
  m = pattern.match(/^\^(\[[\w\-]+\])\{(\d+),(\d+)\}\$$/)
  if (m) {
    const rangeCheck = charClassToCheck(m[1], `${varName}.charCodeAt(_pi)`)
    if (!rangeCheck) return null
    const min = parseInt(m[2]), max = parseInt(m[3])
    return `${varName}.length>=${min}&&${varName}.length<=${max}&&(()=>{for(let _pi=0;_pi<${varName}.length;_pi++){if(!(${rangeCheck}))return false}return true})()`
  }
  return fixedSequenceInline(pattern, varName)
}

// A pattern that matches exactly one fixed-length sequence of single
// characters, such as `^[A-Z]{3}-\d{4}$` for a SKU or `^\d{3}-\d{4}$` for a
// code, unrolled into one character test per position. Each piece is a class
// of letters, digits, `_` and `-`, a `\d`, or a literal character, repeated a
// fixed number of times; anything else, including every variable-length
// quantifier and any negated or escaped class, returns null and keeps the
// regular path. Each piece matches exactly one UTF-16 unit in the ASCII range,
// so comparing the length and each code unit is the same test the regex
// makes. Such patterns went through the safe-regex matcher, which is
// linear but slower than both this and the native engine: a quarter of the
// time of an order body with one SKU per line item.
const FIXED_LITERAL = /[A-Za-z0-9 _\-:@#%&=,;'"<>!~`\/]/
function fixedSequenceInline(pattern, varName) {
  if (pattern.length < 3 || pattern[0] !== '^' || pattern[pattern.length - 1] !== '$' || pattern[pattern.length - 2] === '\\') return null
  const end = pattern.length - 1
  const pieces = []
  let i = 1
  while (i < end) {
    let piece
    const c = pattern[i]
    if (c === '[') {
      const j = pattern.indexOf(']', i)
      if (j < 0 || j >= end) return null
      const cls = pattern.slice(i, j + 1)
      if (!/^\[[\w-]+\]$/.test(cls)) return null
      piece = { cls }
      i = j + 1
    } else if (c === '\\') {
      const e = pattern[i + 1]
      if (e === 'd') piece = { cls: '[0-9]' }
      // Only the escapes that stay valid under the u flag: an escaped `-`
      // outside a class is a syntax error there, and the regex path is the
      // one that decides what to do about it.
      else if (e !== undefined && './()[]{}+*?^$|\\'.includes(e)) piece = { lit: e }
      else return null
      i += 2
    } else if (FIXED_LITERAL.test(c)) {
      piece = { lit: c }
      i += 1
    } else {
      return null
    }
    let count = 1
    if (pattern[i] === '{') {
      const q = /^\{(\d+)\}/.exec(pattern.slice(i))
      if (!q) return null
      count = Number(q[1])
      // Checked against the limit before the pieces are pushed: a{100000000}
      // pushed a hundred million entries first, and a{2000000000} threw a
      // RangeError out of validate().
      if (!Number.isSafeInteger(count) || count > 32 - pieces.length) return null
      i += q[0].length
    } else if (i < end && '*+?'.includes(pattern[i])) {
      return null
    }
    for (let k = 0; k < count; k++) pieces.push(piece)
    if (pieces.length > 32) return null
  }
  if (pieces.length === 0) return null
  const checks = []
  for (let k = 0; k < pieces.length; k++) {
    const at = `${varName}.charCodeAt(${k})`
    if (pieces[k].lit !== undefined) checks.push(`${at}===${pieces[k].lit.charCodeAt(0)}`)
    else {
      const ck = charClassToCheck(pieces[k].cls, at)
      if (!ck) return null
      checks.push(`(${ck})`)
    }
  }
  return `${varName}.length===${pieces.length}&&${checks.join('&&')}`
}

// Convert [charclass] to charCode range check expression.
// Supports: [0-9], [a-z], [A-Z], [a-zA-Z], [a-zA-Z0-9], [0-9a-f], etc.
function charClassToCheck(charClass, codeExpr) {
  // Strip brackets
  const inner = charClass.slice(1, -1)
  // Parse ranges
  const ranges = []
  let i = 0
  while (i < inner.length) {
    if (i + 2 < inner.length && inner[i + 1] === '-') {
      ranges.push([inner.charCodeAt(i), inner.charCodeAt(i + 2)])
      i += 3
    } else {
      ranges.push([inner.charCodeAt(i), inner.charCodeAt(i)])
      i++
    }
  }
  if (ranges.length === 0) return null
  // Generate check: (c >= 48 && c <= 57) || (c >= 65 && c <= 90)
  const checks = ranges.map(([lo, hi]) =>
    lo === hi ? `${codeExpr}===${lo}` : `(${codeExpr}>=${lo}&&${codeExpr}<=${hi})`
  )
  // Parenthesised as a whole: the unrolled form joins one of these per
  // position with &&, and a bare a||b there bound as (len&&a)||(b&&...), so
  // ^[A-Za-z]{2}$ accepted "xyz" and "1a" from 0.12.1 on.
  return `(${checks.join('||')})`
}

// unevaluated* differs from additionalProperties/items only through
// annotations contributed by in-place applicators at the same schema object.
// When every applicator subschema is provably free of the annotating keywords
// for that kind, the keyword is exactly its plain counterpart, and the error
// generators can emit real detail for it instead of declining. `required`
// inside a then-branch annotates nothing, which is precisely the shape a
// config schema has; a then-branch carrying `properties` does, and stays
// declined. `not` never keeps its annotations, so it is skipped. A reference
// or dependency keyword makes the node ineligible outright: resolving what
// they might contribute is not this function's job.
// Collects what an in-place applicator subschema can contribute: property
// names into `names`, and the deepest tuple prefix it may evaluate into
// `state.prefix`. Returns false when the contribution cannot be bounded
// (patternProperties, additionalProperties, a reference, item schemas, and so
// on), which makes the node ineligible outright.
function unevalContributions (sub, kind, names, state, depth) {
  if (depth > 24) return false
  if (sub === true || sub === false) return true
  if (typeof sub !== 'object' || sub === null) return false
  if (kind === 'props') {
    if (sub.patternProperties !== undefined || sub.additionalProperties !== undefined || sub.unevaluatedProperties !== undefined) return false
    if (sub.properties !== undefined) {
      if (typeof sub.properties !== 'object' || sub.properties === null) return false
      for (const k of Object.keys(sub.properties)) names.add(k)
    }
  } else {
    if (sub.items !== undefined || sub.additionalItems !== undefined || sub.contains !== undefined || sub.unevaluatedItems !== undefined) return false
    if (sub.prefixItems !== undefined) {
      if (!Array.isArray(sub.prefixItems)) return false
      if (sub.prefixItems.length > state.prefix) state.prefix = sub.prefixItems.length
    }
  }
  if (sub.$ref !== undefined || sub.$dynamicRef !== undefined || sub.$recursiveRef !== undefined) return false
  if (sub.dependentSchemas !== undefined || sub.dependencies !== undefined) return false
  for (const k of ['allOf', 'anyOf', 'oneOf']) {
    if (sub[k] !== undefined) {
      if (!Array.isArray(sub[k])) return false
      for (const b of sub[k]) if (!unevalContributions(b, kind, names, state, depth + 1)) return false
    }
  }
  for (const k of ['if', 'then', 'else']) {
    if (sub[k] !== undefined && !unevalContributions(sub[k], kind, names, state, depth + 1)) return false
  }
  return true
}

// Detect simple prefix patterns like "^x-", "^_", "^prefix" and generate fast charCodeAt checks
// Returns a JS expression string or null if pattern is too complex
function fastPrefixCheck(pattern, keyVar) {
  // ^name$ or ^(a|b)$ of plain characters is string equality (`$` without
  // the m flag ends the input); `.*` matches every string.
  const ex = pattern.match(/^\^(?:\(([a-zA-Z0-9_-]+(?:\|[a-zA-Z0-9_-]+)*)\)|([a-zA-Z0-9_-]+))\$$/)
  if (ex) {
    const alts = (ex[1] || ex[2]).split('|')
    if (alts.length <= 8) return `(${alts.map((a) => `${keyVar}===${JSON.stringify(a)}`).join('||')})`
  }
  if (pattern === '.*') return 'true'
  // Match patterns like ^literal (no regex metacharacters after ^). A dot is
  // a wildcard, so it is not literal: `^a.b` read as the prefix 'a.b' let
  // 'axb' skip its value schema.
  const m = pattern.match(/^\^([a-zA-Z0-9_\-/]+)$/)
  if (!m) return null
  const prefix = m[1]
  if (prefix.length === 0 || prefix.length > 8) return null // too long = diminishing returns
  if (prefix.length === 1) {
    return `${keyVar}.charCodeAt(0)===${prefix.charCodeAt(0)}`
  }
  if (prefix.length === 2) {
    return `${keyVar}.charCodeAt(0)===${prefix.charCodeAt(0)}&&${keyVar}.charCodeAt(1)===${prefix.charCodeAt(1)}`
  }
  // For longer prefixes, startsWith is cleaner and still faster than regex
  return `${keyVar}.startsWith(${JSON.stringify(prefix)})`
}

// The head of a loop over the own enumerable keys of `v`, written as
// `for...in`, the fast way to walk an object, which also visits enumerable
// keys its prototype carries. An ordinary object's prototype is
// Object.prototype, and its keys are taken as they come; any other object, a
// class instance or one made with Object.create, has each key checked as its
// own, as the interpreter reads them. One statement, so the body that follows
// is written as it was: `for(var _k in v)if(...)continue;else BODY`.
// For a loop whose only work is to reject on a key it does not expect: the
// key is the object's own, or the object is ordinary, whose prototype's keys
// are taken as they come. Read only on the way to `return false`, so an
// object that has only expected keys pays nothing.
// `_ok` reads the prototype rather than the node's flag: this check can land
// in a hoisted branch function the flag is not declared in.
//
function ownFail (ctx, v, k = '_k') {
  useOwnHelper(ctx, '_ok')
  return `_ok(${v},${k})`
}
// The engine the generated code is written for. The runtime compiles for the
// engine it runs on; `ata build --target bun` and the plugin's Bun entry write
// modules for JavaScriptCore (setTargetEngine). The two engines want opposite
// forms for walking a closed object's keys: for...in is the cheaper form on
// V8 and a slow path on JavaScriptCore (a ten-item order under Bun's
// ahead-of-time compiler: 227 against 108 ns), and Object.keys the reverse. A
// branch per object on a load-time flag cost V8 5 to 7% on small schemas, so
// one form is written, chosen here.
// 'jsc-aot' is JavaScriptCore under Bun's ahead-of-time compiler, where the
// cheapest proof that a closed object holds exactly its declared keys is to
// read Object.keys once and compare it with the declared list in order (the
// order JSON.parse gives), falling back to a membership walk when the order
// differs. On Bun's JIT that form lost 5 to 15 ns a ten-item order to the
// plain count, and under the compiler it won 4 to 10, which brought the
// module level with Bun's own validate<T>; so it is its own target, the one
// `ata build --target bun` writes for.
let TARGET_ENGINE = typeof Bun !== 'undefined' ? 'jsc' : 'v8'
const ENGINES = ['v8', 'jsc', 'jsc-aot']
function setTargetEngine (engine) {
  const prev = TARGET_ENGINE
  if (ENGINES.includes(engine)) TARGET_ENGINE = engine
  else if (engine === null || engine === undefined) TARGET_ENGINE = typeof Bun !== 'undefined' ? 'jsc' : 'v8'
  else throw new Error(`unknown target engine ${JSON.stringify(engine)}; expected "v8", "jsc" or "jsc-aot"`)
  return prev
}
function targetEngine () { return TARGET_ENGINE }
// Whether this node's check under the compiler is the exact key list: a
// closed object, no pattern properties, every declared key required, at
// most fifteen of them, not one the removing verdict rewrites. The proof then
// covers presence and ownership of the typed keys too.
function exactKeysNode (schema, ctx) {
  if (TARGET_ENGINE !== 'jsc-aot') return false
  if (schema.additionalProperties !== false || schema.patternProperties || !schema.properties || !schema.required) return false
  if (ctx.removeNodes && ctx.removeNodes.has(schema)) return false
  const keys = Object.keys(schema.properties)
  if (keys.length === 0 || keys.length > 15) return false
  const req = new Set(schema.required)
  return keys.every((k) => req.has(k))
}
// The declared names in the order an object built with them enumerates its
// keys: array indexes first, ascending, then the rest as declared. A
// document written in the schema's order then meets them one by one.
function enumOrder (keys) {
  const idx = keys.filter((k) => /^(?:0|[1-9][0-9]*)$/.test(k) && Number(k) < 4294967295).sort((a, b) => a - b)
  return idx.length ? idx.concat(keys.filter((k) => !idx.includes(k))) : keys
}
// The check that a closed object whose declared names are all required has no
// own enumerable key it does not declare. Not a count: a required name held
// non-enumerable is there for `required` (by name) and not enumerated, so a
// count came out right with one extra key. On V8 up to CHAIN_MAX names, a
// for...in walk asking each key whether it is declared. Above that, and on
// JavaScriptCore, the number of own names: every declared name is own (the
// node's required check), so n own names are the declared ones; any other
// number is decided over the own enumerable keys (_xk). Under 'jsc-aot' the
// node drops its ownership test for typed names (exactKeysNode), so the key
// list proves presence too.
const CHAIN_MAX = 8
function exactKeys (ctx, v, keys) {
  const n = keys.length
  if (n === 0) return `if(Object.keys(${v}).length!==0)return false`
  const names = keys.map((k) => JSON.stringify(k))
  if (TARGET_ENGINE === 'jsc-aot') {
    useOwnHelper(ctx, '_hall')
    const i = ctx.varCounter++
    const order = enumOrder(keys).map((k) => JSON.stringify(k))
    const inOrder = order.map((k, j) => `_ks${i}[${j}]===${k}`).join('&&')
    // Out of order: each key against the names, or a name lookup for a long list.
    const T = n > 15 ? emitNameLookup(ctx, keys) : null
    const member = T !== null ? `${T}[_k]!==1` : names.map((k) => `_k!==${k}`).join('&&')
    return `{const _ks${i}=Object.keys(${v});if(_ks${i}.length!==${n}||!(${inOrder})){for(let _i=0;_i<_ks${i}.length;_i++){const _k=_ks${i}[_i];if(${member})return false}if(!_hall(${v},${JSON.stringify(keys)}))return false}}`
  }
  if (TARGET_ENGINE === 'v8' && n <= CHAIN_MAX) {
    useOwnHelper(ctx, '_hop')
    // Not the own test first: V8 then answers it from the walk, 13 against 16
    // ns for ten names, but only while one function comes from this source.
    // From the second validator of the same schema on, each key is a call and
    // the same check took 75 ns (Node 24).
    // The own test runs only for a key the object may not have: a for-in
    // also meets names put on Object.prototype, which are not the object's.
    return `for(var _k in ${v})if(${names.map((k) => `_k!==${k}`).join('&&')}&&_hop.call(${v},_k))return false`
  }
  // A count that comes out wrong is settled by a walk of this node's own
  // (genCharCodeSwitch, in a function beside it), which stops at the first
  // undeclared key, rather than by _xk, an array of the keys and a search of
  // the names for each. That is the usual case in a branch of anyOf or oneOf,
  // an object of another branch's shape: abc-inventory's items, a oneOf of
  // closed objects of 9 to 20 names, ran 12 percent more instructions with
  // _xk. An object that has its n names is not walked.
  if (TARGET_ENGINE === 'v8' && Array.isArray(ctx.preamble) && !ctx.nestedBoolean) {
    const fn = `_ek${ctx.varCounter++}`
    hoist(ctx, `function ${fn}(o){${genCharCodeSwitch(keys, 'o', ctx)}return true}`)
    return `if(Object.getOwnPropertyNames(${v}).length!==${n}&&!${fn}(${v}))return false`
  }
  useOwnHelper(ctx, '_xk')
  return `if(Object.getOwnPropertyNames(${v}).length!==${n}&&!_xk(${v},${JSON.stringify(keys)}))return false`
}
// The walk of a closed object that also shows its required names `req` are its
// own: Maglev calls a builtin to ask Object.prototype for one, 3 to 4 ns each,
// and V8 answers the walk's own question without a call. A count that comes
// out short is settled by asking each (a hidden own name, a Proxy), and by
// reading it again: code of the document's own may have put the name there for
// the first read and taken it off since. Only
// for functions of this process: written out, hasOwnProperty read where it
// lives is longer, and JavaScriptCore calls it for each key.
const ON_V8 = !_bun && !!globalThis.process?.versions?.v8
function countedWalk (ctx, v, req, names) {
  const n = `_n${ctx.varCounter++}`
  // A key is counted, or a name the object may have, or refused, asked in the
  // order the names are declared, which is mostly the order they come in.
  const is = names.map((k) => req.includes(k) ? `if(_k===${JSON.stringify(k)})${n}++;else ` : `if(_k!==${JSON.stringify(k)})`).join('')
  return `var ${n}=0;for(var _k in ${v})if(Object.prototype.hasOwnProperty.call(${v},_k)){${is}return false}if(${n}<${req.length}){${req.map((k) => `if(!_h(${v},${k = JSON.stringify(k)})&&(${v}[${k}]===undefined||${k} in _S))return false`).join(';')}}`
}
// A loop over the keys of a closed object, `body` reading each as `_k`.
function closedKeyLoop (ctx, v, body) {
  if (TARGET_ENGINE === 'v8') return `for(var _k in ${v}){${body}}`
  const i = ctx.varCounter++
  return `{var _ks${i}=Object.keys(${v});for(var _ki${i}=0;_ki${i}<_ks${i}.length;_ki${i}++){var _k=_ks${i}[_ki${i}];${body}}}`
}
function ownHead (ctx, v, k = '_k', kind = 'var') {
  useOwnHelper(ctx, '_hop')
  // Read here rather than taken from the node's flag: generated bodies that
  // become functions of their own (branches, annotations, definitions) take
  // the same parameter names and do not see the flag. Written in place, not
  // through a shared helper, which would see every object shape of the
  // document and read the prototype megamorphically: 7% on validate().
  const i = ctx.varCounter++
  return `var _pl${i}=${v}!==null&&typeof ${v}==='object'&&${protoIs(ctx, v, ctx.firstKeyOf ? ctx.firstKeyOf.get(v) : undefined)};for(${kind} ${k} in ${v})if(!_pl${i}&&!_hop.call(${v},${k}))continue;else `
}

// The head of a loop over the own names of `v` in the error generators. It asks
// each name, as a name put on Object.prototype is met in every object: the
// verdict (ownLoop) does not count it, and the errors must not either.
function ownNames (ctx, v, k, kind) {
  useOwnHelper(ctx, '_hop')
  return `for(${kind} ${k} in ${v})if(!_hop.call(${v},${k}))continue;else `
}

// The loop over the own names of `v` whose body does nothing but refuse. The
// question which names are own costs as much as a walk of three names, so a
// name is checked first and the question asked where it is refused: an
// inherited name goes on to the next. A body this cannot be written into (a
// function of its own, an `else` after the refusal) keeps the question ahead.
function ownLoop (ctx, v, k, kind, body) {
  // Asked of the code, its literals masked (maskLiterals): the names the
  // loop compares are in it.
  const bare = maskLiterals(body)
  if (bare.indexOf('return false') === -1 || /function|=>|`/.test(bare) || /return false;?\s*else/.test(bare)) {
    return `${ownHead(ctx, v, k, kind)}{${body}}`
  }
  const label = `_l${ctx.varCounter++}`
  // In a function of this process the question is written where it is asked:
  // V8 answers it from the walk there, and through the helper it is a call
  // until the function is optimized (a map of names refused in its first
  // thousands of calls: 24.6 ns against 20.7). A module keeps the helper,
  // which is shorter.
  let ask = `!_in(${v},${k})`
  if (ctx.live && ON_V8) {
    useOwnHelper(ctx, '_hop')
    ask = `_hop.call(${v},${k})||!(${k} in ${v})`
  } else useOwnHelper(ctx, '_in')
  return `${label}:for(${kind} ${k} in ${v}){${rewriteCode(body, 'return false', `{if(${ask})return false;continue ${label}}`)}}`
}

// The test of a key of a closed object against its declared names: a switch
// on the first character, or past eight names on the key's length, with the
// names of that group compared in turn. At 16 names the length switch reads
// 0.69 of the first-character one on Node 24 and 0.685 on Node 26 (a for-in
// over valid objects); up to eight names the two forms and a plain chain
// read alike.
function genCharCodeSwitch(keys, v, ctx) {
  if (keys.length === 0) return closedKeyLoop(ctx, v, `if(${ownFail(ctx, v)})return false`)
  if (keys.length <= 3) {
    // Small set: simple chain is faster than switch overhead
    return closedKeyLoop(ctx, v, `if(${keys.map(k => `_k!==${JSON.stringify(k)}`).join('&&')}&&${ownFail(ctx, v)})return false`)
  }
  // Past eight names, grouped by length; up to eight, by first character.
  const byLen = keys.length > 8
  const groups = new Map()
  for (const k of keys) {
    const g = byLen ? k.length : k.charCodeAt(0)
    if (!groups.has(g)) groups.set(g, [])
    groups.get(g).push(k)
  }
  let cases = ''
  for (const [g, groupKeys] of groups) {
    cases += `case ${g}:if(${groupKeys.map(k => `_k===${JSON.stringify(k)}`).join('||')})continue;break;`
  }
  return closedKeyLoop(ctx, v, `switch(${byLen ? '_k.length' : '_k.charCodeAt(0)'}){${cases}default:break}if(${ownFail(ctx, v)})return false`)
}

// The verdict form of genUnevaluatedDynamicC: the same set, built the same
// way, and the answer false at the first key outside it.
function genUnevalDynamicVerdict(schema, v, lines, ctx, isObj, nonObjApplicators) {
  if (schema.additionalProperties !== undefined) {
    if (nonObjApplicators) throw DECLINE
    return
  }
  const ui = ctx.varCounter++
  const S = `_ev${ui}`
  const body = [`const ${S}=[]`]
  addLocalAnnotations(schema, v, S, body, ctx)
  // With the anyOf and oneOf blocks moved here (see genCodeNode), their
  // passing branches are counted by the annotation pass and judged from the
  // count: a oneOf holds with exactly one, an anyOf with at least one.
  const counts = nonObjApplicators ? { anyOf: `_ac${ui}`, oneOf: `_oc${ui}`, oneOfMask: null, of: null, verdict: true } : null
  if (counts) body.push(`let ${counts.anyOf}=0,${counts.oneOf}=0`)
  addTopApplicatorAnnotations(schema, v, S, body, ctx, counts)
  if (counts) {
    if (Array.isArray(schema.anyOf)) body.push(`if(${counts.anyOf}<1)return false`)
    if (Array.isArray(schema.oneOf)) body.push(`if(${counts.oneOf}!==1)return false`)
  }
  const kVar = `_uk${ui}`
  const up = schema.unevaluatedProperties
  if (up === false) {
    body.push(`for(const ${kVar} of Object.keys(${v}))if(!${S}.includes(${kVar}))return false`)
  } else if (typeof up === 'object' && up !== null) {
    const sub = []
    genCode(up, `${v}[${kVar}]`, sub, ctx)
    if (sub.length) body.push(`for(const ${kVar} of Object.keys(${v}))if(!${S}.includes(${kVar})){${sub.join('\n  ')}\n  }`)
  } else {
    throw DECLINE
  }
  // A value that is not an object skips the pass, so the blocks moved here
  // run for it in the `else`; a value known to be an object has no `else`.
  const other = nonObjApplicators && nonObjApplicators.length && !isObj ? `else{${nonObjApplicators.join('\n  ')}}` : ''
  lines.push(isObj ? `{${body.join(';')}}` : `if(typeof ${v}==='object'&&${v}!==null&&!Array.isArray(${v})){${body.join(';')}}${other}`)
}

// The names a node's own keywords evaluate, pushed onto the array `S`:
// present declared properties, keys matching a pattern, and every key when
// additionalProperties is there.
function addLocalAnnotations(node, v, S, out, ctx) {
  if (node.additionalProperties !== undefined) {
    out.push(`${ownHead(ctx, v, `_ka`, 'const')}${S}.push(_ka)`)
    return
  }
  for (const k of Object.keys(node.properties || {})) out.push(`if(Object.prototype.hasOwnProperty.call(${v},${JSON.stringify(k)}))${S}.push(${JSON.stringify(k)})`)
  const pats = Object.keys(node.patternProperties || {})
  if (pats.length) {
    const tests = []
    const kv = `_pk${ctx.varCounter++}`
    for (const pat of pats) {
      const fast = fastPrefixCheck(pat, kv)
      if (fast) { tests.push(fast); continue }
      const ri = ctx.varCounter++
      ctx.closureVars.push(`_re${ri}`)
      ctx.closureVals.push(safeReClosure(ctx, pat))
      tests.push(`_re${ri}.test(${kv})`)
    }
    out.push(`${ownHead(ctx, v, kv, 'const')}if(${tests.join('||')})${S}.push(${kv})`)
  }
}

// What the applicators of the node that owns the unevaluatedProperties add.
// Their validity is checked by the code around this; here a branch only
// contributes, through its annotation function, when it passes, and a oneOf
// only with exactly one passing branch. An annotation function that fails
// leaves `S` as it found it.
function addTopApplicatorAnnotations(node, v, S, out, ctx, counts) {
  if (node.$dynamicRef !== undefined || node.$recursiveRef !== undefined || node.dependencies !== undefined) throw DECLINE
  for (const b of node.allOf || []) out.push(`${emitAnnot(b, ctx)}(${v},${S})`)
  // With `counts`, the passing branches of anyOf and oneOf are counted into
  // variables the caller declared, so the keyword's own error code further
  // down can skip its branches when the count already says it holds (see
  // emitBranchCollapse).
  if (Array.isArray(node.anyOf)) {
    if (counts) out.push(`${counts.anyOf}=0;${node.anyOf.map((b) => `if(${emitAnnot(b, ctx)}(${v},${S}))${counts.anyOf}++;`).join('')}`)
    else for (const b of node.anyOf) out.push(`${emitAnnot(b, ctx)}(${v},${S})`)
  }
  if (Array.isArray(node.oneOf)) {
    const t = counts ? counts.oneOf : `_oc${ctx.varCounter++}`
    // Which branches passed, as bits, for a collapse that has to name them.
    const mask = counts && node.oneOf.length <= 30 ? counts.oneOfMask : null
    // In a verdict (counts.verdict), a second passing branch is the answer.
    const over = counts && counts.verdict ? `if(${t}>1)return false;` : ''
    out.push(`{const ${t}m=${S}.length;${counts ? '' : 'let '}${t}=0;${node.oneOf.map((b, i) => `if(${emitAnnot(b, ctx)}(${v},${S})){${t}++;${over}${mask ? `${mask}|=${1 << i};` : ''}}`).join('')}if(${t}!==1)_rb(${S},${t}m)}`)
  }
  if (node.if !== undefined) {
    const thenCall = node.then !== undefined ? `${emitAnnot(node.then, ctx)}(${v},${S})` : ''
    const elseCall = node.else !== undefined ? `${emitAnnot(node.else, ctx)}(${v},${S})` : ''
    out.push(`if(${emitAnnot(node.if, ctx)}(${v},${S})){${thenCall}}else{${elseCall}}`)
  }
  if (node.dependentSchemas && typeof node.dependentSchemas === 'object') {
    for (const [k, ds] of Object.entries(node.dependentSchemas)) out.push(`if(Object.prototype.hasOwnProperty.call(${v},${JSON.stringify(k)})&&${v}[${JSON.stringify(k)}]!==undefined)${emitAnnot(ds, ctx)}(${v},${S})`)
  }
  if (typeof node.$ref === 'string') out.push(`${emitAnnot(refTargetFor(node.$ref, ctx), ctx)}(${v},${S})`)
}

function refTargetFor(ref, ctx) {
  const m = ref.match(/^#\/(?:\$defs|definitions)\/(.+)$/)
  const t = m && ctx.rootDefs ? defOf(ctx.rootDefs, m[1]) : undefined
  if (t === undefined) throw DECLINE
  return t
}

// The keywords an annotation function evaluates itself, through its children;
// the rest of a subschema is checked by a plain verdict.
const ANNOT_APPLICATORS = new Set(['allOf', 'anyOf', 'oneOf', 'if', 'then', 'else', 'dependentSchemas', '$ref', 'not', 'unevaluatedProperties'])

// A function `(value, S) => valid` for one subschema: whether it passes, and
// when it does, what it evaluated pushed onto S; when it does not, S is left
// as it was. Validity is worked out bottom up: the subschema's own keywords
// by a verdict of the subschema without its applicators, each applicator from
// its branches' annotation functions. Asking each branch for a full verdict
// and then again for its annotations repeated every nested branch once per
// level, which made nested references the slowest shape there was.
function emitAnnot(sub, ctx) {
  if (sub === null || (typeof sub !== 'object' && typeof sub !== 'boolean')) throw DECLINE
  // Before the boolean subschemas, whose functions these are: where every
  // branch was one, the program called a name it did not declare and threw.
  if (!ctx.annFns) {
    ctx.annFns = new Map()
    if (ctx.sharedRuntime) bindRt(ctx, ['_anT', '_anF', '_rb'])
    else (ctx.preamble || ctx.helperCode).push('function _anT(){return true}function _anF(){return false}function _rb(S,m){if(S.length!==m)S.length=m}')
  }
  if (sub === true) return '_anT'
  if (sub === false) return '_anF'
  const hit = ctx.annFns.get(sub)
  if (hit !== undefined) {
    if (hit === null) throw DECLINE // a reference cycle: not modelled here
    return hit
  }
  if (sub.$dynamicRef !== undefined || sub.$recursiveRef !== undefined || sub.dependencies !== undefined) throw DECLINE
  // unevaluatedItems reads what the applicators evaluate too; the local
  // verdict would see it without them.
  if (sub.unevaluatedItems !== undefined) throw DECLINE
  ctx.annFns.set(sub, null)
  const name = `_an${ctx.varCounter++}`
  const local = {}
  for (const k of Object.keys(sub)) if (!ANNOT_APPLICATORS.has(k)) setOwn(local, k, sub[k])
  const vl = []
  nestedGenCode(local, '_av', vl, ctx)
  const decls = [`function ${name}_v(_av){${vl.join('\n  ')}\n  return true}`]
  const body = [`if(!${name}_v(d))return false`]
  if (sub.not !== undefined) {
    const nl = []
    nestedGenCode(sub.not, '_nv', nl, ctx)
    decls.push(`function ${name}_n(_nv){${nl.join('\n  ')}\n  return true}`)
    body.push(`if(${name}_n(d))return false`)
  }
  body.push(`const _m=S.length;const _o=typeof d==='object'&&d!==null&&!Array.isArray(d)`)
  const locals = []
  addLocalAnnotations(sub, 'd', 'S', locals, ctx)
  if (locals.length) body.push(`if(_o){${locals.join(';')}}`)
  const failOut = '{_rb(S,_m);return false}'
  for (const b of sub.allOf || []) body.push(`if(!${emitAnnot(b, ctx)}(d,S))${failOut}`)
  if (Array.isArray(sub.anyOf)) body.push(`{let _a=false;${sub.anyOf.map((b) => `if(${emitAnnot(b, ctx)}(d,S))_a=true;`).join('')}if(!_a)${failOut}}`)
  // A second passing branch settles the oneOf; the rest are not run.
  if (Array.isArray(sub.oneOf)) body.push(`{let _c=0;${sub.oneOf.map((b) => `if(${emitAnnot(b, ctx)}(d,S)&&++_c>1)${failOut}`).join('')}if(_c!==1)${failOut}}`)
  if (sub.if !== undefined) {
    const thenCheck = sub.then !== undefined ? `if(!${emitAnnot(sub.then, ctx)}(d,S))${failOut}` : ''
    const elseCheck = sub.else !== undefined ? `if(!${emitAnnot(sub.else, ctx)}(d,S))${failOut}` : ''
    body.push(`if(${emitAnnot(sub.if, ctx)}(d,S)){${thenCheck}}else{${elseCheck}}`)
  }
  if (sub.dependentSchemas && typeof sub.dependentSchemas === 'object') {
    for (const [k, ds] of Object.entries(sub.dependentSchemas)) body.push(`if(_o&&Object.prototype.hasOwnProperty.call(d,${JSON.stringify(k)})&&d[${JSON.stringify(k)}]!==undefined&&!${emitAnnot(ds, ctx)}(d,S))${failOut}`)
  }
  if (typeof sub.$ref === 'string') body.push(`if(!${emitAnnot(refTargetFor(sub.$ref, ctx), ctx)}(d,S))${failOut}`)
  // An unevaluatedProperties of its own: the keys this subschema evaluated
  // are the ones pushed since _m; what is left must pass it, and then every
  // key is evaluated.
  const up = sub.unevaluatedProperties
  if (up !== undefined && up !== true && sub.additionalProperties === undefined) {
    if (up === false) {
      body.push(`if(_o){for(const _k of Object.keys(d))if(S.indexOf(_k,_m)<0)${failOut}}`)
    } else if (typeof up === 'object' && up !== null) {
      const ul = []
      nestedGenCode(up, '_uv', ul, ctx)
      decls.push(`function ${name}_u(_uv){${ul.join('\n  ')}\n  return true}`)
      body.push(`if(_o){for(const _k of Object.keys(d))if(S.indexOf(_k,_m)<0&&!${name}_u(d[_k]))${failOut}}`)
    } else {
      throw DECLINE
    }
  }
  if (up !== undefined && sub.additionalProperties === undefined) body.push(`if(_o)for(const _ka in d)S.push(_ka)`)
  decls.push(`function ${name}(d,S){${body.join(';')};return true}`)
  ;(ctx.preamble || ctx.helperCode).push(decls.join(''))
  ctx.annFns.set(sub, name)
  return name
}

// Collect statically-known evaluated properties/items from a schema.
// Returns { props: string[], items: number|null, allProps: bool, allItems: bool, dynamic: bool, opaque: bool }
// `opaque`: the walk met a reference it does not follow (`#`, an anchor, an
// `$id` nobody registered, `$dynamicRef`, `$recursiveRef`), so what that
// reference evaluates is not in the result. Read as "evaluates nothing", it
// closed `{ allOf: [{ $ref: '#' }], unevaluatedProperties: false }` to every
// name and refused valid documents (issue #161).
//
// `root`, from the verdict generator only: the schema it compiles, which is
// what its code calls for `$ref: '#'` (genRefNode). The walk follows `#`
// there when no subschema opens a resource of its own with an `$id`, so that
// `#` cannot mean anything but that root.
function collectEvaluated(schema, schemaMap, rootDefs, root) {
  if (typeof schema !== 'object' || schema === null) return { props: [], items: null, allProps: false, allItems: false, dynamic: false, opaque: false }
  const defs = rootDefs || schema.$defs || schema.definitions || null
  const result = { props: [], items: null, allProps: false, allItems: false, dynamic: false, opaque: false }
  _collectEval(schema, result, defs, schemaMap, new Set(), true, root)
  return result
}
// collectEvaluated for the generators, which decline what it cannot see
// through rather than write a check from part of the evaluated set.
function evaluatedFor(schema, ctx) {
  const r = collectEvaluated(schema, ctx.schemaMap, ctx.rootDefs, ctx.codegenRoot)
  if (r.opaque) throw DECLINE
  return r
}

// Whether no subschema of `root` declares an `$id` of its own (a fragment-only
// `$id` is a draft-07 anchor and opens nothing).
const _soleResource = new WeakMap()
function soleResource(root) {
  if (root === null || typeof root !== 'object') return false
  let r = _soleResource.get(root)
  if (r !== undefined) return r
  r = true
  const seen = new Set()
  const walk = (n, top) => {
    if (!r || n === null || typeof n !== 'object' || seen.has(n)) return
    seen.add(n)
    if (Array.isArray(n)) { for (const x of n) walk(x, false); return }
    if (!top && typeof n.$id === 'string' && !n.$id.startsWith('#')) { r = false; return }
    for (const [k, v] of Object.entries(n)) if (k !== 'enum' && k !== 'const' && k !== 'default' && k !== 'examples') walk(v, false)
  }
  walk(root, true)
  _soleResource.set(root, r)
  return r
}

function _collectEval(schema, result, defs, schemaMap, refStack, isRoot, root) {
  if (typeof schema !== 'object' || schema === null) return
  if (result.allProps && result.allItems) return

  if (schema.$dynamicRef !== undefined || schema.$recursiveRef !== undefined) result.opaque = true
  // $ref — inline
  if (schema.$ref) {
    let followed = false
    if (schema.$ref === '#' && root !== undefined && soleResource(root)) {
      followed = true
      if (refStack.has('#')) { result.dynamic = true; return }
      refStack.add('#')
      _collectEval(root, result, defs, schemaMap, refStack, false, root)
      refStack.delete('#')
    }
    const m = schema.$ref.match(/^#\/(?:\$defs|definitions)\/(.+)$/)
    if (m && defs && defOf(defs, m[1])) {
      followed = true
      if (refStack.has(schema.$ref)) { result.dynamic = true; return }
      refStack.add(schema.$ref)
      _collectEval(defs[m[1]], result, defs, schemaMap, refStack, false, root)
      refStack.delete(schema.$ref)
    } else if (schemaMap && typeof schemaMap.get === 'function') {
      let resolved = schemaMap.has(schema.$ref) ? schemaMap.get(schema.$ref) : null
      // Relative URI resolution
      if (!resolved && !schema.$ref.includes('://') && !schema.$ref.startsWith('#')) {
        for (const [id, s] of schemaMap) {
          if (id.endsWith('/' + schema.$ref)) { resolved = s; break }
        }
      }
      if (resolved) {
        followed = true
        if (refStack.has(schema.$ref)) { result.dynamic = true; return }
        refStack.add(schema.$ref)
        _collectEval(resolved, result, defs, schemaMap, refStack, false, root)
        refStack.delete(schema.$ref)
      }
    }
    if (!followed) result.opaque = true
    // In 2020-12, $ref can coexist with siblings — don't return early if there are other keywords
    const hasOtherKeywords = Object.keys(schema).some(k => k !== '$ref' && k !== '$defs' && k !== 'definitions' && k !== '$schema' && k !== '$id')
    if (!hasOtherKeywords) return
  }

  // properties → static keys
  if (schema.properties) {
    for (const k of Object.keys(schema.properties)) {
      if (!result.props.includes(k)) result.props.push(k)
    }
  }

  // additionalProperties: true/schema → all props evaluated
  if (schema.additionalProperties !== undefined && schema.additionalProperties !== false) {
    result.allProps = true
  }

  // patternProperties → dynamic
  if (schema.patternProperties) {
    result.dynamic = true
  }

  // prefixItems → max index
  if (schema.prefixItems) {
    const count = schema.prefixItems.length
    result.items = result.items === null ? count : Math.max(result.items, count)
  }

  // items: schema/true → all items evaluated
  if (schema.items && typeof schema.items === 'object') {
    result.allItems = true
  }
  if (schema.items === true) {
    result.allItems = true
  }

  // contains: marks matching items as evaluated (not ALL items)
  // Always set dynamic since which items match depends on the data
  if (schema.contains !== undefined) {
    result.dynamic = true
  }

  // unevaluatedProperties: true/schema → all props evaluated (for nested schemas only)
  // At root level, unevaluatedProperties is what we're computing FOR, not a contributor
  if (!isRoot && (schema.unevaluatedProperties === true || (typeof schema.unevaluatedProperties === 'object' && schema.unevaluatedProperties !== null))) {
    result.allProps = true
  }
  // unevaluatedItems: true/schema → all items evaluated (for nested schemas only)
  if (!isRoot && (schema.unevaluatedItems === true || (typeof schema.unevaluatedItems === 'object' && schema.unevaluatedItems !== null))) {
    result.allItems = true
  }

  // allOf → merge all (unconditional)
  if (schema.allOf) {
    for (const sub of schema.allOf) {
      _collectEval(sub, result, defs, schemaMap, refStack, false, root)
    }
  }

  // anyOf / oneOf → dynamic (conditional merge)
  if (schema.anyOf || schema.oneOf) {
    result.dynamic = true
    const branches = schema.anyOf || schema.oneOf
    for (const sub of branches) {
      _collectEval(sub, result, defs, schemaMap, refStack, false, root)
    }
  }

  // if/then/else → dynamic (branch-dependent)
  if (schema.if && (schema.then || schema.else)) {
    result.dynamic = true
    _collectEval(schema.if, result, defs, schemaMap, refStack, false, root)
    if (schema.then) _collectEval(schema.then, result, defs, schemaMap, refStack, false, root)
    if (schema.else) _collectEval(schema.else, result, defs, schemaMap, refStack, false, root)
  } else if (schema.if) {
    // Standalone if (no then/else) still produces annotations per spec
    // Only collect properties and patterns, not deep items (contains etc.)
    result.dynamic = true
    // Only the names it declares are read; a reference anywhere in it still
    // has to be one this walk can follow.
    const lone = { props: [], items: null, allProps: false, allItems: false, dynamic: false, opaque: false }
    _collectEval(schema.if, lone, defs, schemaMap, refStack, false, root)
    if (lone.opaque) result.opaque = true
    if (schema.if.properties) {
      for (const k of Object.keys(schema.if.properties)) {
        if (!result.props.includes(k)) result.props.push(k)
      }
    }
    if (schema.if.patternProperties) {
      // patternProperties contribute to dynamic evaluation
    }
  }

  // dependentSchemas → dynamic
  if (schema.dependentSchemas) {
    result.dynamic = true
    for (const sub of Object.values(schema.dependentSchemas)) {
      _collectEval(sub, result, defs, schemaMap, refStack, false, root)
    }
  }

  // not → contributes nothing (spec: annotations from not are discarded)
}
// The error generator and the one-pass (combined) generator live in
// lib/js-compiler-errors.js, read on the first call that needs them: a
// validator's errors are compiled when they are first read, and most
// processes load this module to answer verdicts. The two files were one; the
// generators share this module's helpers through _internal below, which is
// an implementation detail and not part of the package's interface.
let _errorsModule = null
function errorsModule () { return _errorsModule || (_errorsModule = require('./js-compiler-errors')) }
function compileToJSCodegenWithErrors (schema, schemaMap, userFormats, sourceOpts) { return errorsModule().compileToJSCodegenWithErrors(schema, schemaMap, userFormats, sourceOpts) }
function compileToJSCombined (schema, VALID_RESULT, schemaMap, userFormats, opts) { return errorsModule().compileToJSCombined(schema, VALID_RESULT, schemaMap, userFormats, opts) }


module.exports = { compileToJSCodegen, compileToJSCodegenWithErrors, compileToJSCombined, setTargetEngine, targetEngine, collectEvaluated, unevalContributions, expandedChars, _setCodeBudget, _helperSources: { DEQ_HELPER, PTR_ESC_HELPER, OWN_HELPER_CODE } }
// For tests: the dynamic-scope unrolling, to hold its output to the interpreter.
Object.defineProperty(module.exports, '_expandDynamicScopes', { value: expandDynamicScopes, enumerable: false })
// For tests/test_custom_keyword_codegen.js, which holds these copies to the interpreter's.
Object.defineProperty(module.exports, '_kwTypeBits', { value: { kwTypeBit, kwDataBits, KW_T_ANY }, enumerable: false })

module.exports._internal = { declaredNames, maskLiterals, maskLiteralsLoose, literalEnd, rewriteCode, rewriteCodeLoose, cutCodeLoose, codeHas, ownNames, useOwnHelper, cpShort, tooShort, tooLong, emailExpression, _live, LIVE_RT, SHARED_RT, closedFor, mayHaveScanner, emailHelper, ip4Reader, DURATION_READER, getFormats, keyTooShort, keyTooLong, ownHead, plainFlag, hasConstraints, assertEmitted, prepareForCodegen, sharedCodegenGate, codegenSafe, isSimplePN, hasUnresolvableRef, needsBaseTracking, _cpLen, sharedRt, DECLINE, bindRt, compileSafe, emitGuardState, withPlain, REF_NEUTRAL_SIBLINGS, defOf, resolveCrossSchemaRef, crossDocTarget, enumCondition, enumOperand, emitDeq, emitConstant, ownGuard, ownKeyExpr, presentKeyExpr, multipleOfBad, MOK_HELPER, compilePatternInline, useSafeEngine, reFlags, FORMAT_CODEGEN, PROTO_NAMES, setOwn, nestedGenCode, compileToJSCodegen, SKIP_VALUE_KEYS, skipString, CYCLE_DEPTH, cyclicDefNames, sharedDefNames, reFlagArg, hoistOnce, PTR_ESC_HELPER, unevalContributions, emitUq, uqSources, safeReClosure, fastPrefixCheck, replaceTopLevel, refTargetFor, genCode, addLocalAnnotations, addTopApplicatorAnnotations, protoIs, ANNOT_APPLICATORS, SIZE_SKIPS, emitRootGuard, emitGuardedRun, keyLoopEligible, nodeKeyLoop, SAME_KEYS_HELPER, seqTag, numLit, patternEngineOk, ufName, userFormatFn, bindUserFormat, formatNameOf, enumOrder, shadows }
