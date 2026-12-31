// IR backend: JavaScript source. It knows the IR operations
// (README.md) and nothing about JSON Schema; a leaf kernel's check is written
// from the kernel's own source (or a build-time fast path held to it).

import { TYPES } from '../kernels/kernels.mjs'
import { front, orderOf, needsOrder, WALK_MIN } from './front.mjs'
import defaults from '../defaults.js'
import { targetsOf } from '../kernels/local-refs.mjs'

// The names a module may import: exactly the exports of ata-validator/kernels.
import { KERNEL_NAMES } from './kernel-names.mjs'
// The pattern unrolling of the code generator and the format hints of
// lib/suggestions.js, as a generated copy (scripts/gen-ir-emit-deps.js), so
// this file loads where neither the code generator nor the file system is.
import { compilePatternInline, FORMAT_HINTS } from './emit-deps.mjs'
// Which engine a pattern takes, decided here, when the module is written: the
// Validator's choice (useSafeEngine, lib/pattern-choice.js). A
// pattern the platform RegExp is shown to run in linear time stays a RegExp,
// so a module whose patterns all are imports nothing more; any other pattern
// the linear engine represents is written as compileSafe(...), imported from
// ata-validator/kernels.
import choice from '../pattern-choice.js'
import { useSafeEngine } from './pattern-deps.mjs'
import { settle } from './pattern-fallback.mjs'
import { buildPatternTable, patternTableSource, patternTablesMode, minifiedLength, SIZES, AUTO_MARGIN } from './pattern-table.mjs'
import { split } from '../kernels/multiple-of.mjs'
import { multipleOfSource } from '../kernels/multiple-of-source.mjs'
import errorMessages from '../error-messages.js'
import { jsonLiteral as lit } from './json-literal.mjs'
const { reFlags } = choice
const FAST = {
  multipleOf: (n, x) => { const m = bound(n, 'multipleOf'); return multipleOfSource(x, m, 'mok', split(m)) },
  pattern: (n, x) => compilePatternInline(n, x),
  // A string has between length/2 and length code points, so the length
  // alone settles most cases and the count runs only near the bound.
  // The bound is written into the module as a number, so it has to be one: a
  // schema that gave a string here had it written as source, and what the
  // string said ran in whatever imported the module. Refused, as the closure
  // writer refuses it.
  // A bound of one or less on minLength, and of less than one on maxLength,
  // is settled by the length alone: a string has a code point exactly when it
  // has a code unit, so the count never runs and the module does not carry it.
  minLength: (n, x) => { const b = bound(n, 'minLength'); return b <= 1 ? `${x}.length>=${b}` : `${x}.length>=${2 * b}||${x}.length>=${b}&&cpLen(${x})>=${b}` },
  maxLength: (n, x) => { const b = bound(n, 'maxLength'); return b < 1 ? `${x}.length<=${b}` : `${x}.length<=${b}||${x}.length<=${2 * b}&&cpLen(${x})<=${b}` },
}
// The errors of `only: 'validate'`, and the hot path of parse, count by how
// many units are not halves of a pair and stop there (cpAtLeast in
// lib/kernels/rt.mjs): on a 13-character password under minLength 8 it reads
// 3 units where cpLen reads 13. There the one-pass errors procedure read 1.07x
// today's on that row with cpLen, and 0.70x with this. A string that starts
// with a surrogate pays the full count after one more test (1.03x on five
// emoji), so the verdict alone (`only: 'isValid'`) keeps cpLen.
// Without those options the text is the one earlier versions wrote.
const LEAN_LEN = {
  minLength: (n, x) => { const b = bound(n, 'minLength'); return b <= 1 ? `${x}.length>=${b}` : `${x}.length>=${2 * b}||${x}.length>=${b}&&cpAtLeast(${x},${2 * Math.ceil(b)}-${x}.length)` },
  maxLength: (n, x) => { const b = bound(n, 'maxLength'); return b < 1 ? `${x}.length<=${b}` : `${x}.length<=${b}||${x}.length<=${2 * b}&&!cpAtLeast(${x},${2 * Math.floor(b) + 2}-${x}.length)` },
}
// The root verdicts, written with the inlining forms, that take them: from 800
// to 1,250 characters. Measured on eight objects (node --print-bytecode): from
// about 1,040 to 1,200 characters the forms took a verdict from 510-710 bytes
// of bytecode to 316-458, under V8's 460; at 1,576 and 1,613 they left it at
// 621 and 697, over, and measured slower on the rows that leave early; under
// 550 the verdict is near 200 bytes either way.
const FORMS_AT = [800, 1250]
function bound (n, k) {
  if (typeof n !== 'number' || !Number.isFinite(n)) throw new Error(`ir: ${k} is not a number`)
  return n
}
// enum and const with only primitive values need no deep equality: the
// value is one of them exactly when it is === one of them (JSON numbers have
// no NaN, and 0 and -0 are one value to JSON equality too).
const prim = (v) => v === null || typeof v !== 'object'
FAST.enum = (n, x) => Array.isArray(n) && n.every(prim) ? (n.length ? n.map((v) => `${x}===${JSON.stringify(v)}`).join('||') : 'false') : null
FAST.const = (n, x) => prim(n) ? `${x}===${JSON.stringify(n)}` : null
const GUARD = {
  isStr: (x) => `typeof ${x}==="string"`,
  isNum: (x) => `typeof ${x}==="number"`,
  isArr: (x) => `Array.isArray(${x})`,
  isObjV: (x) => `(typeof ${x}==="object"&&${x}!==null&&!Array.isArray(${x}))`,
  isAny: () => 'true',
}

// The body of a one-expression arrow `(v, n) => body` or `(v) => body`, with
// v and n replaced: the kernel's own source, specialized to the schema value.
function inline (fn, vExpr, nExpr) {
  const src = fn.toString()
  const m = /^\(\s*v\s*(?:,\s*n\s*)?\)\s*=>\s*([\s\S]+)$/.exec(src)
  if (!m) throw new Error('ir: kernel ok() must be (v, n) => expression: ' + src)
  // One pass, by function: the expressions carry text from the schema (a
  // property name inside `d["..."]`), which a second pass would search for
  // `n`, and which replace() would search for `$&` and its kin if it were
  // given as the replacement itself.
  return '(' + m[1].replace(/\b[vn]\b/g, (x) => x === 'v' ? vExpr : nExpr) + ')'
}

// How many names an object must list before a module visits the object's own
// names instead of looking each one up. Measured on SchemaStore's samples,
// warmed, against the compiled modules: from 16 names the geometric mean is
// 0.878 with 23 schemas under half the time, from 32 it is 0.914 with 15,
// from 64 0.941 with 8, and the count slower by a fifth is 47 at each. A
// dense document under a short list (sil-kit, csslintrc: most of 16 to 38
// names present) pays the walk's array and dispatch, 2 to 4x the direct
// reads; a sparse one under a long list (putout, 475 names) would pay a
// read per name, 100x the walk.
// WALK_MIN is 16, kept in ./front.mjs, which reads it too.
// Source characters past which a verdict body is its own function (the
// verdict threshold of the current engine's generator, SPLIT_PROP_SCHEMA).
const SPLIT_MIN = 2000
// Entries a verdict's walk looks up in a table rather than a switch. A call
// through the table is indirect, so V8 does not inline a small check behind
// it: when most entries call a function of INLINE_MAX characters or fewer,
// the switch's direct calls win below 64 entries (mocharc 650 to 229 ns,
// huskyrc 290 to 149, targets about 90 characters). With larger targets
// there is nothing to inline and the table stays from WALK_MIN entries
// (abc-supply-plan, targets of 230 characters and more, 8-16% slower as a
// switch).
const TABLE_MIN = 64
const INLINE_MAX = 160
// A verdict that visits an object's names moves even small entries out when
// they would add up past this many characters, and otherwise only the ones of
// SPLIT_SMALL characters or more (the current engine's SPLIT_FN_BUDGET and
// SPLIT_PROP_SMALL).
const SPLIT_BUDGET = 24 * 1024
const SPLIT_SMALL = 220

export function emitIR (ir, OPTS = {}) {
  let { from = 'ata-validator/kernels', verdict = false, fill = null, richErrors = true, smallFormats = false, holes = false, errorMessage = false, only = null, fields = null, schemaPaths = null, _collect = false, _forms = null } = OPTS
  const compact = OPTS.prefer === 'size'
  if (compact && OPTS.smallFormats === undefined) smallFormats = true
  // `only`: the one export a page calls. 'isValid' writes the verdict procedure alone, as the export itself;
  // 'validate' writes one procedure that gathers the errors in one pass, its list made at the first error.
  if (only !== null && only !== 'isValid' && only !== 'validate') throw new Error(`ir: only is 'isValid' or 'validate', not ${JSON.stringify(only)}`)
  if (only === 'isValid') verdict = true
  // fields: the plain shape's fields an error keeps. The rich shape is built by
  // the kernels, whole. missingProperty is a field of its own, on a `required`
  // error alone, for a caller that would read params for that name only.
  if (fields !== null && (richErrors !== false || !Array.isArray(fields) || fields.some((f) => !['keyword', 'instancePath', 'schemaPath', 'params', 'message', 'missingProperty'].includes(f)))) throw new Error('ir: fields lists plain error fields (keyword, instancePath, schemaPath, params, message, missingProperty) and needs richErrors: false')
  // schemaPaths: an error's path as its place in this list, -1 for one not in it.
  if (schemaPaths !== null && (!Array.isArray(schemaPaths) || fields === null || !fields.includes('schemaPath'))) throw new Error('ir: schemaPaths is a list, and needs fields with schemaPath among them')
  const spOf = (n) => {
    if (schemaPaths === null) return expr(n)
    const sp = staticOf(n)
    if (typeof sp !== 'string') throw new Error('ir: schemaPaths needs every schemaPath known when the module is written')
    return String(schemaPaths.indexOf(sp))
  }
  let HOIST = null
  const constVars = new Map()
  // richErrors false: the current engine's plain shape (keyword, instancePath,
  // schemaPath, params, message), no enrichment, no related links.
  const plain = richErrors === false
  // Set when an object's names are visited in the object's order (`props`).
  let WALKED = false
  const uses = new Set(richErrors === false || only === 'isValid' ? [] : ['E'])
  const consts = []
  const constOf = (src) => { const name = 'K' + consts.length; consts.push(`const ${name}=${src}`); return name }
  const emitted = new Map()
  const fns = []
  const use = (...n) => { for (const x of n) if (x) uses.add(x) }
  const ident = (src) => { for (const m of src.matchAll(/[A-Za-z_$][\w$]*/g)) use(m[0]); return src }

  const hintFns = new Map()
  const enumSets = new Map()
  const knownFns = new Map()
  // props nodes whose walk also rejects names properties does not list.
  const folded = new WeakSet()
  // Each emitted function's body size, for the choice between a switch of
  // direct calls and a table (a procedure still being written has none).
  const sizes = new Map()
  // Imported from ata-validator/kernels (lib/kernels/formats.mjs, the same
  // generated checks), so a page with several modules carries each once.
  // smallFormats: where a format has a check of the same answers in fewer
  // bytes (lib/kernels/formats-small.mjs), the module names that one, as a
  // plan does. It is a regular expression where the default is a scanner, so
  // it is for a module that goes to a browser.
  const formatFn = (name) => {
    let fn = 'fmt_' + name.replace(/-/g, '_')
    if (compact && smallFormats && name === 'email') fn = 'fmt_email_b'
    else if (smallFormats && KERNEL_NAMES.has(fn + '_s')) fn += '_s'
    if (!KERNEL_NAMES.has(fn)) throw new Error(`ir emit: no generated check for format "${name}"`)
    use(fn)
    return fn
  }
  // A format the caller gave as a function (the `formats` option) is a hole:
  // the module calls the caller's function where the current engine calls
  // it, bound by name through setFormats() below. Never the built-in check
  // of the same name and never no check: without `holes` it is refused.
  const holeNames = new Map()
  const holeFn = (name) => {
    if (!holes) throw new Error(`ir emit: format "${name}" is the caller's function; a module calls it only with holes`)
    if (!holeNames.has(name)) holeNames.set(name, 'UF' + holeNames.size)
    return holeNames.get(name)
  }
  // An own-property test written in the module with the module's own
  // reference to hasOwnProperty. The kernels' own() is one function for every
  // module of a page, so its property lookup met the objects of every schema
  // and stopped being cached for any (rc3-environment alone 1.0x the compiled
  // module, beside 438 other schemas 2.1x).
  let hasOwn = null
  let OPC = null
  const objProto = () => OPC === null ? (OPC = constOf('Object.prototype')) : OPC
  let HOP = null
  let HALL = null
  let simpleEmail = null
  // The forms that keep a large verdict inside V8's inlining size (one call
  // for the required names, the known names as module
  // constants, var locals). A verdict small enough without them is written
  // without them: they measured slower on its early exits. Only a module
  // written for `only: 'isValid'` takes them; `verdict: true` and
  // `only: 'validate'` are written without them.
  const forms = _forms === null ? only === 'isValid' : _forms
  const ownSrc = (o, k) => {
    if (compact && only === 'isValid') {
      if (hasOwn === null) hasOwn = constOf('Object.hasOwn')
      return `${hasOwn}(${o},${k})`
    }
    if (HOP === null) HOP = constOf('Object.prototype.hasOwnProperty')
    return `${HOP}.call(${o},${k})`
  }
  // A small verdict written in at its call, as the compiled modules write a
  // referenced schema in at each property: every copy keeps its own record of
  // the shapes it meets, where one function called from forty places met all
  // of them and V8 stopped inlining it (coffeelint, 38 properties naming one
  // definition). Only a verdict with no cycle through it, no guard and no
  // dynamic scope, whose body is INLINE_BODY characters or fewer; a verdict
  // body leaves only by `return false`, so it runs as a block. Its parameters
  // are bound in the block: the value, and the empty paths and list of a
  // verdict call.
  const INLINE_BODY = 500
  // Inlined source one function may take in all: past it a function grows
  // beyond what V8 optimizes (putout's 475 properties, 0.01x the compiled
  // module before, 1.08x with every call written in).
  // 2000 left coffeelint's 38 names calling one 300-character check (2.2x
  // the compiled module); 8000 inlines them and keeps putout's 475-name
  // function optimizable (both measured on SchemaStore, warmed).
  const INLINE_BUDGET = 8000
  let inlineBudget = INLINE_BUDGET
  const inlining = new Set()
  const inlineBodies = new Map()
  const inlineCall = (c) => {
    if (c.proc === null || c.dynamic || c.guard || ir.dynamic || inlining.has(c.proc)) return null
    const p = ir.procs.get(c.proc)
    if (!p || p.mode !== 'verdict') return null
    // Follow a verdict that is only a call of another (procName's alias).
    const b = p.body.t === 'seq' && p.body.body.length === 1 ? p.body.body[0] : p.body
    if (b.t === 'require' && b.e.t === 'pcall' && b.e.e === 'null' && !b.e.dynamic && !b.e.guard && b.e.x.t === 'var' && b.e.x.n === 'd' && b.e.proc !== c.proc) return inlineCall({ ...b.e, x: c.x })
    // Each procedure is written once, with a full budget for what it
    // inlines itself, and that text is its size: a site inlines it when the
    // text fits the site's remaining budget. Written at every call site
    // under the site's budget, the text depended on the order of the sites,
    // and a definition too large under a deep nesting was rendered again
    // for each site below each site (a suite schema took ten minutes).
    let body = inlineBodies.get(c.proc)
    if (body === undefined) {
      inlining.add(c.proc); const saved = inlineBudget; inlineBudget = INLINE_BUDGET
      const savedH = HOIST; HOIST = null
      try { body = stmt(p.body, true) } finally { inlining.delete(c.proc); inlineBudget = saved; HOIST = savedH }
      if (body.length > INLINE_BODY || /\breturn true\b/.test(body)) body = null
      inlineBodies.set(c.proc, body)
    }
    if (body === null || body.length > inlineBudget) return null
    inlineBudget -= body.length
    const x = expr(c.x); const t = 'i' + (++inlineN)
    return `{const ${t}=${x}\n{const d=${t},V=${t},e=null,P="",SP="",A=null\n${body}}}\n`
  }
  // A compact verdict's read, written into the test that follows it: where the
  // text begins with a test that asks about the name before anything else, the
  // first mention becomes the assignment, or the read alone when it is the only
  // one. The read is still made once and before the same checks. Null where the
  // text begins with anything else.
  const readIn = (text, name, value) => {
    const at = /^if\((?:[(!]|true&&|typeof |Array\.isArray\(|Number\.is(?:Integer|Finite)\()*/.exec(text)?.[0].length
    if (at === undefined || !text.startsWith(name, at) || /[\w$]/.test(text[at + name.length])) return null
    const once = text.split(name).length === 2
    return { once, text: text.slice(0, at) + (once ? value : `(${name}=${value})`) + text.slice(at + name.length) }
  }
  let inlineN = 0
  // Which procedures can be handed null in place of a list: `probed` by a call
  // that gathers nothing, and through one of those that hands its own list on
  // (`handsOn`). In any other the question ASK stands for is not written.
  // A name asked for without saying what it will be handed counts as probed.
  const ASK = '\u0001'
  let writing = null
  const probed = new Set()
  const handsOn = new Map()
  let rootTemps = null
  // The verdict calls already made in the row of statements being written
  // (seq), handed to a row nested directly in it.
  let seqSeen = null
  const procName = (id, eArg = 'null') => {
    if (eArg === 'null') probed.add(id)
    else if (eArg === 'e') (handsOn.get(writing) ?? handsOn.set(writing, []).get(writing)).push(id)
    if (emitted.has(id)) return emitted.get(id)
    const p = ir.procs.get(id)
    // A verdict that is one call of another on its own value (a branch that
    // is only a $ref) is that other verdict: no function of its own, and a
    // caller that already ran it can see the repeat (seq).
    if (p.mode === 'verdict' && !ir.dynamic) {
      const b = p.body.t === 'seq' && p.body.body.length === 1 ? p.body.body[0] : p.body
      if (b.t === 'require' && b.e.t === 'pcall' && b.e.e === 'null' && !b.e.dynamic && !b.e.guard && b.e.x.t === 'var' && b.e.x.n === 'd' && b.e.proc !== id) {
        const to = procName(b.e.proc)
        emitted.set(id, to)
        return to
      }
    }
    const name = id
    emitted.set(id, name)
    const isVerdict = p.mode === 'verdict'
    if (p.mode === 'fill') { fns.push(`function ${name}(d){\n${stmt(p.body, true)}}`); return name }
    // Each function written gets its own budget of inlined source (inlineCall).
    const savedBudget = inlineBudget; const outer = writing
    inlineBudget = INLINE_BUDGET; writing = id
    let body
    const savedH = HOIST; HOIST = only === 'isValid' && id === ir.verdict && !ir.dynamic ? [] : null
    try { body = stmt(p.body, isVerdict) } finally { inlineBudget = savedBudget; writing = outer; if (HOIST !== null) rootTemps = HOIST; HOIST = savedH }
    const head = p.mode === 'ann' ? 'if(A===null)A=newAnn()\n' : ''
    if (p.mode === 'ann') use('newAnn')
    const wrapped = ir.dynamic
      ? `const sv=SC;if(SC===null||SC.b!==${lit(p.base)})SC={b:${lit(p.base)},up:SC};try{\n${body}return true}finally{SC=sv}`
      : `${body}return true`
    fns.push(`function ${name}(d,e,s,P,V,SP,A){${head}${wrapped}}`)
    sizes.set(name, wrapped.length)
    return name
  }

  // errorMessage: the message of an error is the one its owning subschema
  // gives (lib/error-messages.js, as the current engine applies it to the
  // finished errors), chosen here, when the module is written, from the
  // error's schemaPath. A schemaPath that is not known here (an error of a
  // procedure reached through a reference) refuses the schema.
  const staticOf = (n) => {
    if (n === null || typeof n !== 'object') return null
    if (n.t === 'lit') return n.v
    if (n.t === 'cat') { const a = staticOf(n.a); const b = staticOf(n.b); return typeof a === 'string' && typeof b === 'string' ? a + b : null }
    if (n.t === 'str') { let o = ''; for (const q of n.parts) { const v = staticOf(q); if (typeof v !== 'string') return null; o += v } return o }
    if (n.t === 'obj') { const o = {}; for (const [k, v] of n.fields) { const w = staticOf(v); if (w === null) return null; o[k] = w } return o }
    return null
  }
  const customMsg = (kw, spNode, paramsNode) => {
    if (!errorMessage) return null
    const sp = staticOf(spNode)
    if (typeof sp !== 'string') throw new Error('ir: errorMessage needs every schemaPath known when the module is written')
    const owner = errorMessages.resolveOwner(ir.schema, sp)
    if (!owner || typeof owner !== 'object' || owner.errorMessage == null) return null
    const em = owner.errorMessage
    let params = null
    if (kw === 'required' && em !== null && typeof em === 'object' && em.required && typeof em.required === 'object') {
      params = paramsNode ? staticOf(paramsNode) : null
      if (params === null) throw new Error('ir: errorMessage.required by property needs the missing property known when the module is written')
    }
    const m = errorMessages.pickMessage(em, { keyword: kw, params })
    return m == null ? null : lit(m)
  }
  // A failure: `return false` in a verdict, a pushed error otherwise.
  const fail = (er, v) => {
    if (v) return 'return false'
    const msg = customMsg(er.kw, er.sp, er.params) ?? expr(er.msg)
    if (plain) {
      const all = [['keyword', () => lit(er.kw)], ['instancePath', () => expr(er.path)], ['schemaPath', () => spOf(er.sp)], ['params', () => expr(er.params)], ['message', () => msg]]
      if (fields !== null && er.kw === 'required') all.push(['missingProperty', () => expr(er.params.fields.find(([k]) => k === 'missingProperty')[1])])
      const o = `{${all.filter(([k]) => fields === null || fields.includes(k)).map(([k, f]) => `${k}:${f()}`).join(',')}}`
      return _collect ? `{(e??=[]).push(${o})}` : `{${ASK}e.push(${o})}`
    }
    let detail = 'void 0'; let suggest = 'void 0'
    // A kernel function generated code names must have a name to import.
    if ((er.detail && !er.detail.src) || (er.suggest && !er.suggest.src)) throw new Error(`ir emit: an unnamed enrichment function for ${er.kw}`)
    if (er.detail) detail = ident(er.detail.src)
    // A format's suggestion: only that format's hint, from the current
    // engine's table (lib/suggestions.js FORMAT_HINTS), written in as source.
    if (er.suggest && er.suggest.src === 'formatSuggest') {
      const f = er.params.fields.find(([k]) => k === 'format')[1].v
      const hint = FORMAT_HINTS[f]
      suggest = hint ? (hintFns.get(f) || (hintFns.set(f, constOf(`(v)=>{const t=(${hint.toString()})(v);return t?{text:t,kind:"format"}:null}`)), hintFns.get(f))) : 'void 0'
    } else if (er.suggest) suggest = /\(/.test(er.suggest.src) ? (ident(er.suggest.src), constOf(er.suggest.src)) : ident(er.suggest.src)
    return `{${ASK}e.push(E(${lit(er.code)},${lit(er.kw)},${expr(er.path)},${expr(er.sp)},${expr(er.params)},${msg},${lit(er.exp)},${er.rank},${expr(er.ev)},s,${detail},${suggest}))}`
  }

  // A procedure call: its arguments, its target (a dynamic pick or fixed).
  const callOf = (n, eArg, aArg) => {
    if (n.proc === null) throw new Error('ir: a v1 $dynamicRef with no target of its own needs the closure backend')
    const fn = procName(n.proc, eArg)
    let target = fn
    if (n.dynamic) { const table = constOf(`new Map([${n.dynamic.map(([b, id]) => `[${lit(b)},${procName(id, eArg)}]`).join(',')}])`); target = `pick(${table},${fn})` }
    // A call that gathers no errors never reads its paths (custom keywords,
    // the one reader that could, are refused by this writer): no strings to build.
    const quiet = eArg === 'null'
    // A call on a cycle (lib/ir/front.mjs `guard`): through a function that
    // keeps the values this call is on and answers a second entry with no
    // error, as the current engine cuts a reference it meets again.
    if (n.guard) {
      const G = constOf('new Set()'); const w = 'G' + fns.length
      fns.push(`function ${w}(d,e,s,P,V,SP,A){if(${G}.has(d))return true\n${G}.add(d);try{return ${target}(d,e,s,P,V,SP,A)}finally{${G}.delete(d)}}`)
      target = w
    }
    return `${target}(${expr(n.x)},${eArg},s,${n.path && !quiet ? expr(n.path) : '""'},${n.ev ? expr(n.ev) : expr(n.x)},${n.sp && !quiet ? expr(n.sp) : '""'},${aArg})`
  }

  // A verdict statement as a function of `name`, called the way a procedure
  // is (value, e, s): it leaves only by `return false`.
  const hoist = (node, name, text) => {
    // Text rendered while the root's temporaries are being hoisted assigns names the root declares: a
    // function of its own gets its text written again, with a block per value.
    if (text === undefined || HOIST !== null) { const savedH = HOIST; HOIST = null; try { text = stmt(node, true) } finally { HOIST = savedH } }
    const fn = 'L' + fns.length
    fns.push(`function ${fn}(${name},e,s){\n${text}return true}`)
    sizes.set(fn, text.length)
    return fn
  }

  // Whether a statement reads no name but `name` and the ones it declares,
  // and nothing of annotations (the caller's collector).
  const selfContained = (n, name) => {
    const bound = new Set([name]); const used = []; let ann = false
    const walk = (x) => {
      if (x === null || typeof x !== 'object') return
      if (Array.isArray(x)) { for (const y of x) walk(y); return }
      if (typeof x.t === 'string') {
        if (x.t === 'var' || x.t === 'incr') used.push(x.n ?? x.name)
        else if (x.t === 'let' || x.t === 'count') bound.add(x.name)
        else if (x.t === 'keys') bound.add(x.k)
        else if (x.t === 'range') bound.add(x.i)
        else if (x.t === 'bind') for (const [k] of x.names) bound.add(k)
        if (x.t.startsWith('ann') || x.t === 'firstUneval' || x.ann) ann = true
      }
      for (const k in x) if (k !== 'proc' && k !== 'K') walk(x[k])
    }
    walk(n)
    return !ann && used.every((u) => bound.has(u))
  }

  // A keyed entry that reads its value and, when present, requires one
  // procedure of it gathering nothing: the call, or null.
  const verdictCall = (n) => {
    if (n.t !== 'let' || n.body.t !== 'if' || n.body.else) return null
    let b = n.body.then
    while (b.t === 'seq' && b.body.length === 1) b = b.body[0]
    if (b.t !== 'require') return null
    const c = b.e
    return c.t === 'pcall' && (c.e === 'null' || c.e === 'inherit') && !c.ann && !c.dynamic && c.x.t === 'var' && c.x.n === n.name ? c : null
  }


  // A default's value as source: a literal, a fresh empty array, or a copy.
  const defaultSrc = (val) => {
    if (typeof val !== 'object' || val === null) return lit(val)
    if (Array.isArray(val) && val.length === 0) return '[]'
    use('copyOf'); return `copyOf(${constOf(lit(val))})`
  }

  // The closed walk (stmt, keys), or null where the loop's body is not the
  // plain test of additionalProperties: false.
  const walkFns = new Map()
  const closedWalk = (n) => {
    const b = n.body
    if (b.t !== 'if' || b.else || b.c.t !== 'and' || b.c.a.t !== 'not' || b.c.a.e.t !== 'known' || b.c.a.e.pats.length || b.c.b.t !== 'own') return null
    if (stmt(b.then, true) !== 'return false\n') return null
    const names = [...new Set(b.c.a.e.names)].sort()
    const key = JSON.stringify(names)
    let w = walkFns.get(key)
    if (w === undefined) {
      // Up to eight names a switch on the name; past that on its length
      // first, then the few names of that length (a Set where one length
      // holds many).
      let test
      if (names.length === 0) test = ''
      else if (names.length <= 8) test = `switch(k){${names.map((q) => `case ${lit(q)}:`).join('')}continue}`
      else {
        const byLen = new Map()
        for (const q of names) { if (!byLen.has(q.length)) byLen.set(q.length, []); byLen.get(q.length).push(q) }
        test = Math.max(...[...byLen.values()].map((a) => a.length)) <= 6
          ? `switch(k.length){${[...byLen].map(([l, qs]) => `case ${l}:if(${qs.map((q) => `k===${lit(q)}`).join('||')})continue;break`).join(';')}}`
          : `if(${constOf(`new Set(${lit(names)})`)}.has(k))continue;`
      }
      if (HOP === null) HOP = constOf('Object.prototype.hasOwnProperty')
      w = constOf(`(o,x)=>{for(const k in o){${test}if(!x||${HOP}.call(o,k))return true}return false}`)
      walkFns.set(key, w)
    }
    const o = expr(n.obj)
    return `if(${w}(${o})&&${w}(${o},1))return false\n`
  }

  const impliedCheck = (c) => (c.t === 'not' && c.e.t === 'kernel' && c.e.implied === true) || (c.t === 'and' && impliedCheck(c.b))
  function leafTest (c, name) {
    if (c.t === 'and' && c.a.t === 'guard' && c.a.g === 'isAny') c = c.b
    return c.t === 'not' && (c.e.t === 'kernel' || c.e.t === 'type') && c.e.x.n === name
  }
  // The parts of a listed property a run of scalar properties can take apart:
  // `quick`, its type test and the checks that are a comparison, and `slow`,
  // those that call a regular expression, a format or a loop. Null for any
  // other property: a value that is not a string, number, boolean or null, a
  // nested schema, a function of the caller's. `inPlace` is a property with
  // no slow check, which may be optional: it is written as it stands.
  const SCALAR = new Set(['string', 'number', 'integer', 'boolean', 'null'])
  const QUICK = new Set(['minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'const', 'enum'])
  const SLOW = new Set(['minLength', 'maxLength', 'pattern', 'format', 'multipleOf'])
  function parts (n) {
    if (n.t !== 'let' || n.value.t !== 'get') return null
    const optional = n.body.t === 'if' && !n.body.else && n.body.c.t === 'and' && n.body.c.a.t === 'cmp' && n.body.c.b.t === 'own'
    if (!optional && !n.own) return null
    const inner = optional ? n.body.then : n.body
    const list = inner.t === 'seq' ? inner.body : [inner]
    const first = list[0]
    if (!first || !list.every((c) => c.t === 'if' && !c.else && c.then.t === 'fail' && leafTest(c.c, n.name))) return null
    const kernel = (c) => c.c.t === 'and' ? c.c.b.e : c.c.e
    // A const or an enum of scalars says what the value is without a type.
    const typed = first.c.t === 'not' && first.c.e.t === 'type'
    const one = kernel(first)
    if (!(typed ? first.c.e.types.every((t) => SCALAR.has(t)) : (one.kw === 'const' || one.kw === 'enum') && (one.kw === 'enum' ? one.n : [one.n]).every((x) => typeof x !== 'object' || x === null))) return null
    const quick = typed ? [first] : []; const slow = []
    for (const c of typed ? list.slice(1) : list) {
      const k = kernel(c)
      if (k.t !== 'kernel' || k.user) return null
      if (QUICK.has(k.kw)) quick.push(c)
      else if (SLOW.has(k.kw)) slow.push(c)
      else return null
    }
    if (optional && slow.length) return null
    return { quick, slow, inPlace: !slow.length }
  }
  // The listed properties of an object in a verdict of its own. Each value is
  // read, typed and asked about in the schema's order, as before; within a run
  // of scalar properties the slow checks come after the run, in the schema's
  // order among themselves. They read only a value already held, so no answer
  // changes. A document refused by a quick check of a later property no longer
  // pays for the slow ones before it, and one refused by a slow check pays for
  // the reads after it. A getter that throws on such a later read throws where
  // the call answered false.
  function cheapFirst (body) {
    const split = body.map(parts)
    let out = ''; let held = []
    const flush = () => { for (const c of held) out += stmt({ t: 'seq', body: c }, true); held = [] }
    body.forEach((x, i) => {
      const p = split[i]
      if (p === null) { flush(); out += stmt(x, true); return }
      if (p.inPlace || (!held.length && !split[i + 1])) { out += stmt(x, true); return }
      out += stmt({ ...x, body: { t: 'seq', body: p.quick } }, true)
      for (const c of p.slow) {
        const k = c.c.t === 'and' ? c.c.b.e : c.c.e
        // A string of fewer units than the bound has fewer code points too.
        // The shortest address is a letter on each side of the sign.
        const least = k.kw === 'minLength' && !k.implied && Number.isInteger(k.n) ? k.n : k.kw === 'format' && k.n === 'email' ? 3 : 0
        if (least > 0) out += `if(${x.name}.length<${least})return false\n`
      }
      held.push(p.slow)
    })
    flush()
    return out
  }
  function stmt (n, v) {
    switch (n.t) {
      case 'seq': {
        // A verdict that walks an object's names for its properties and has
        // additionalProperties: false over the same object finds the unknown
        // names in that walk: the separate pass over the object goes.
        let skip = null
        if (v) {
          const walked = n.body.find((c) => c.t === 'if' && c.then.t === 'props' && c.then.closed && c.then.keyed !== null && c.then.keyed.length >= WALK_MIN && c.then.x.t === 'var')
          const ap = walked && n.body.find((c) => c.t === 'if' && c.then.t === 'keys' && c.then.apClosed && c.then.obj.t === 'var' && c.then.obj.n === walked.then.x.n)
          if (ap) { skip = ap; folded.add(walked.then) }
        }
        // In a verdict the same check of the same value twice in a row of
        // statements is once: the first returned false or passed, and a
        // verdict has no side effects (custom keywords and formats, which
        // could, are refused above). A schema that names one definition
        // under both allOf and anyOf ran it twice per item (devinit).
        // A row nested directly in a row runs unconditionally after what came
        // before it, so it shares the set; anything under a condition, a
        // loop or a let starts its own.
        // Not with holes: the caller's function may count its calls, and a
        // procedure the repeat would skip can hold one.
        const seen = v && !holes ? (seqSeen || new Set()) : null
        seqSeen = null
        let paired = null
        return n.body.filter((x) => x !== skip).map((x, i, row) => {
          if (x === paired) return ''
          // Two consecutive, unconditional bounds on the same typed string
          // can use one Unicode match. Keep separate failures for errors.
          if (compact && v && only === 'isValid' && x.t === 'if' && x.c.t === 'not' && x.c.e.kw === 'minLength') {
            const a = x.c.e, y = row[i + 1]
            const b = y && y.t === 'if' && y.c.t === 'not' && y.c.e
            if (b && b.kw === 'maxLength' && a.t === 'kernel' && b.t === 'kernel' &&
                x.then.t === 'fail' && y.then.t === 'fail' && !x.else && !y.else &&
                a.x.t === 'var' && b.x.t === 'var' && a.x.n === b.x.n &&
                Number.isInteger(a.n) && Number.isInteger(b.n) && a.n >= 0 && a.n <= b.n && b.n <= 256) {
              paired = y
              return `if(!/^.{${a.n},${b.n}}$/su.test(${expr(a.x)}))return false\n`
            }
          }
          seqSeen = x.t === 'seq' ? seen : null
          const t = stmt(x, v)
          seqSeen = null
          if (seen !== null && (x.t === 'require' || x.t === 'branches')) { if (seen.has(t)) return ''; seen.add(t) }
          return t
        }).join('')
      }
      // An object that lists many names: visit the object's own names, every
      // one enumerable or not (an entry checks its own presence, so a name it
      // skips is one the object lacks), instead of looking each listed name
      // up. Errors then come in the object's key order, so the module sorts
      // them into schema order as the current engine does (WALKED).
      case 'props': {
        if (n.keyed === null || n.keyed.length < WALK_MIN) return only === 'isValid' && !compact && v && HOIST !== null ? cheapFirst(n.body) : n.body.map((x) => stmt(x, v)).join('')
        WALKED = true
        const keyed = new Set(n.keyed.map(([, i]) => i))
        const always = n.body.filter((_, i) => !keyed.has(i)).map((x) => stmt(x, v)).join('')
        // In a verdict, the entries that only call a procedure on their value
        // go in a table by name: one lookup per key instead of a comparison
        // per listed name. An entry whose checks read only its value can move
        // into a function of its own and go in the table too: a large one
        // always, a small one when the names together would make a function
        // too large for V8 to optimize (a call costs more than a short check).
        const X = expr(n.x)
        const rows = n.keyed.map(([p, i]) => {
          const e = n.body[i]
          const c = v ? verdictCall(e) : null
          if (c !== null) {
            // A small check written in at its name (inlineCall), as the
            // compiled modules write a referenced definition at each
            // property: csslintrc's 31 names each called one enum check.
            const t = inlineCall({ ...c, x: { t: 'var', n: 'y' } })
            if (t !== null) return { p, inl: t }
            return { p, fn: procName(c.proc) }
          }
          if (v && e.t === 'let' && e.body.t === 'if' && !e.body.else && selfContained(e.body.then, e.name)) {
            const text = stmt(e.body.then, true)
            return { p, e, text, src: `{const ${e.name}=${expr(e.value)}\nif(${expr(e.body.c)}){\n${text}}}\n` }
          }
          return { p, src: stmt(e, v) }
        })
        const big = rows.reduce((t, r) => t + (r.src ? r.src.length : 0), 0) > SPLIT_BUDGET
        for (const r of rows) if (r.text !== undefined && (big || r.text.length >= SPLIT_SMALL)) r.fn = hoist(r.e.body.then, r.e.name, r.text)
        const tabled = rows.filter((r) => r.fn)
        const small = tabled.filter((r) => (sizes.get(r.fn) ?? Infinity) <= INLINE_MAX).length
        const useTable = tabled.length >= TABLE_MIN || (tabled.length >= WALK_MIN && small * 2 < tabled.length)
        const left = rows.filter((r) => !useTable || !r.fn)
        // In the walk a name comes from the object's own names, so its value
        // is read without a presence test.
        const body = (r) => r.fn ? `{const y=${X}[${lit(r.p)}];if(y!==void 0&&!${r.fn}(y,null,s,"",y,"",null))return false}\n` : r.inl ? `{const y=${X}[${lit(r.p)}];if(y!==void 0){${r.inl}}}\n` : r.src
        // A key is told from the names by its length first, a switch on an
        // integer the engine makes a jump table, and then compared with the
        // few names of that length: a switch on the names compared each key
        // with half of them, which lost to a lookup per name once an object
        // carried most of fifty (htmlhint).
        const byLen = new Map()
        for (const r of left) { const l = r.p.length; if (!byLen.has(l)) byLen.set(l, []); byLen.get(l).push(r) }
        // Folded (see seq): every listed name has a case, a name without
        // checks an empty one, and a name none of them is, own and
        // enumerable, fails the verdict.
        const fold = folded.has(n)
        const unknown = fold ? `if(${constOf('Object.prototype.propertyIsEnumerable')}.call(${X},k))return false\n` : ''
        if (fold) { const have = new Set(rows.map((r) => r.p)); for (const q of n.closed) if (!have.has(q)) { const l = q.length; if (!byLen.has(l)) byLen.set(l, []); byLen.get(l).push({ p: q, empty: true }) } }
        const dispatch = (k) => `switch(${k}.length){\n${[...byLen].map(([l, rs]) => `case ${l}:${rs.map((r) => `if(${k}===${lit(r.p)}){\n${r.empty ? '' : body(r)}}`).join('else ')}${fold ? `else{${unknown}}` : ''}break\n`).join('')}${fold ? `default:${unknown}` : ''}}`
        // A name the table answers is listed; with the fold every other name
        // goes through the dispatch, which knows the listed ones.
        let walk
        if (!useTable) walk = `for(let j=0;j<ks.length;j++){const k=ks[j];${dispatch('k')}}`
        else {
          const T = constOf(`new Map([${tabled.map((r) => `[${lit(r.p)},${r.fn}]`).join(',')}])`)
          walk = `for(let j=0;j<ks.length;j++){const k=ks[j],f=${T}.get(k);if(f!==void 0){const y=${X}[k];if(y!==void 0&&!f(y,null,s,"",y,"",null))return false}${left.length || fold ? `else ${dispatch('k')}` : ''}}`
        }
        // A self-measuring switch to a direct read of each listed name on
        // dense documents was tried here and taken out: it won on five
        // config schemas (csslintrc, coffeelint, jshintrc) and lost as much
        // on others (liquibase 0.27 to 1.46 of the compiled module, a
        // 142-name object read in dictionary mode 8x slower than the walk),
        // no rule from the measurements told the two apart, and its direct
        // form once rejected {} through an inherited toString.
        return `${always}{const ks=Object.getOwnPropertyNames(${X});${walk}}\n`
      }
      case 'if': {
        // In a verdict, a format check the pattern beside it is proved to
        // make is left out (front's `implied`).
        if (v && impliedCheck(n.c)) return ''
        // A condition that is a call under annotations merges its collector.
        if (n.c.t === 'pcall' && n.c.ann === 'merge') {
          use('newAnn', 'mergeAnn')
          return `{const a=newAnn();if(${callOf(n.c, 'null', 'a')}){mergeAnn(A,a)\n${stmt(n.then, v)}}else{\n${n.else ? stmt(n.else, v) : ''}}}\n`
        }
        const c = expr(n.c)
        if (only !== null && c === 'true' && !n.else) return stmt(n.then, v)
        return `if(${c}){\n${stmt(n.then, v)}}${n.else ? `else{\n${stmt(n.else, v)}}` : ''}\n`
      }
      case 'let': {
        // A large verdict body becomes a function of its value: V8 does not
        // optimize a function past its bytecode limit, and a schema inlined
        // whole into one can pass it. A verdict body leaves only by `return
        // false`, so the call keeps its meaning; what moves must read nothing
        // of the enclosing function but the value. A presence test in front
        // (it reads the parent) stays where it is.
        // The name is asked about once its value is read, before the body can
        // run code of the caller's.
        const asked = n.own ? `if(!${expr(n.own)})return false\n` : ''
        const guarded = n.body.t === 'if' && !n.body.else && !(n.body.c.t === 'pcall' && n.body.c.ann === 'merge')
        const inner = guarded ? n.body.then : n.body
        // Sibling leaf checks finish before the next property is read.
        // Share one temporary without repeating any getter or retaining a
        // reference to it across an inner property walk.
        if (compact && HOIST !== null && v && !holes && n.value.t === 'get' &&
            (inner.t === 'seq' ? inner.body : [inner]).every(s =>
              s.t === 'if' && !s.else && s.then.t === 'fail' && leafTest(s.c, n.name))) {
          const value = expr(n.value)
          constVars.set(n.name, 'leaf')
          try {
            const body = stmt(inner, v)
            const tests = guarded ? `if(${expr(n.body.c)}){\n${body}}\n` : body
            const r = only === 'isValid' ? readIn(tests, 'leaf', value) : null
            if (!r?.once && !HOIST.includes('leaf')) HOIST.push('leaf')
            return r === null ? `leaf=${value}\n` + tests : r.text
          } finally { constVars.delete(n.name) }
        }
        const text = stmt(inner, v)
        if (v && !ir.dynamic && text.length > SPLIT_MIN && selfContained(inner, n.name)) {
          const call = `if(!${hoist(inner, n.name, text)}(${n.name},null,s))return false\n`
          return `{const ${n.name}=${expr(n.value)}\n${asked}${guarded ? `if(${expr(n.body.c)}){\n${call}}\n` : call}}\n`
        }
        if (compact && HOIST !== null && asked === '') {
          const r = readIn(guarded ? `if(${expr(n.body.c)}){\n${text}}\n` : text, n.name, expr(n.value))
          if (r !== null) { if (!r.once) HOIST.push(n.name); return r.text }
        }
        if (HOIST !== null) { HOIST.push(n.name); return `${n.name}=${expr(n.value)}\n${asked}${guarded ? `if(${expr(n.body.c)}){\n${text}}\n` : text}` }
        return `{const ${n.name}=${expr(n.value)}\n${asked}${guarded ? `if(${expr(n.body.c)}){\n${text}}\n` : text}}\n`
      }
      case 'bind': {
        if (HOIST === null) return `const ${n.names.map(([k, e]) => `${k}=${expr(e)}`).join(',')}\n`
        const out = []
        for (const [k, e] of n.names) {
          if (e.t === 'lit' && typeof e.v === 'boolean') constVars.set(k, lit(e.v))
          else { HOIST.push(k); out.push(`${k}=${expr(e)}`) }
        }
        return out.length ? out.join(',') + '\n' : ''
      }
      case 'keys': {
        // additionalProperties: false in a verdict: a walk of its own per set
        // of names, a switch over them and no call in its loop, answers
        // whether some enumerated key is not one of them; only then a second
        // walk asks the own test of such a key (a for-in also meets
        // enumerable names put on Object.prototype). An own test reachable in
        // the loop had V8 check the object's hidden class again at every key.
        if (v && n.apClosed && n.order === 'forin') {
          const w = closedWalk(n)
          if (w !== null) return w
        }
        if (n.order === 'forin') {
          // In a hoisting verdict the key is one of the function's vars: a
          // const per turn of the loop costs bytecode.
          if (HOIST !== null) {
            HOIST.push(n.k)
            return `for(${n.k} in ${expr(n.obj)}){\n${stmt(n.body, v)}}\n`
          }
          return `for(const ${n.k} in ${expr(n.obj)}){\n${stmt(n.body, v)}}\n`
        }
        // A verdict stops at the first failure whatever the order, so it
        // needs no __proto__ moved last. (for-in with an own check, which
        // allocates no array, made a schema alone up to 3x faster but 13 of
        // SchemaStore's slower by 6-80% when all of them run in one process.)
        const last = n.order === 'protoLast' && !v
        if (last) use('keysOf')
        // A verdict walks the object's own names with for-in, no array, each
        // name tested as the object's own: a name enumerable on
        // Object.prototype is not one of them (tests/test_ir_module_split.mjs).
        if (v) {
          const o = expr(n.obj)
          if (HOIST !== null) { HOIST.push(n.k); return `for(${n.k} in ${o}){if(!${ownSrc(o, n.k)})continue\n${stmt(n.body, v)}}\n` }
          return `for(const ${n.k} in ${o}){if(!${ownSrc(o, n.k)})continue\n${stmt(n.body, v)}}\n`
        }
        return `for(const ${n.k} of ${last ? 'keysOf' : 'Object.keys'}(${expr(n.obj)})){\n${stmt(n.body, v)}}\n`
      }
      case 'range': return `for(let ${n.i}=${typeof n.from === 'number' ? n.from : expr(n.from)};${n.i}<${expr(n.arr)}.length;${n.i}++){\n${stmt(n.body, v)}}\n`
      case 'count': return `{let ${n.name}=0\n${stmt(n.body, v)}}\n`
      case 'decl': return `{let ${n.names.join(',')}\n${stmt(n.body, v)}}\n`
      case 'incr': return `${n.name}++\n`
      case 'do': return `${expr(n.e)}\n`
      case 'ret': return 'return false\n'
      case 'require': {
        const c = n.e
        if (c.ann === 'merge') {
          use('newAnn', 'mergeAnn')
          return `{const a=newAnn(),c=e===null?0:e.length;if(${callOf(c, 'e', 'a')}&&(e===null||e.length===c))mergeAnn(A,a);else if(e===null)return false}\n`
        }
        if (v && c.e === 'null') { const t = inlineCall(c); if (t !== null) return t }
        if (c.e === 'inherit') return v ? `if(!${callOf(c, 'null', 'null')})return false\n` : `if(!${callOf(c, 'e', 'null')}&&e===null)return false\n`
        return `if(!${callOf(c, 'null', 'null')})${v ? 'return false' : '{if(e===null)return false}'}\n`
      }
      case 'fail': return fail(n.err, v) + '\n'
      case 'branches': return branches(n, v)
      case 'setDefault': {
        if (n.k === '__proto__') use('setOwn')
        const val = n.v
        let src
        if (typeof val !== 'object' || val === null) src = lit(val)
        else if (Array.isArray(val) && val.length === 0) src = '[]'
        else {
          // A small default written as a literal: a fresh value each time
          // it is read, as the compiled modules write `{}`. copyOf's JSON
          // round trip was 72% of revola's verdict and 39% of changepacks'.
          // Not a large one, which would swell the fill.
          const text = lit(val)
          if (text.length <= 400) src = text
          else { use('copyOf'); src = `copyOf(${constOf(text)})` }
        }
        const o = expr(n.o)
        // A store under the name itself: through setOwn's computed key, V8
        // turned an object given more than a few defaults into a dictionary,
        // slow from then on for every reader (htmlhint's root, 23 defaults:
        // getOwnPropertyNames 10 to 999 ns). __proto__ needs defineProperty.
        // A name holding undefined is filled as a missing one, as the current
        // engine's fill reads it.
        if (n.k === '__proto__') return `if(!${ownSrc(o, lit(n.k))}||${o}[${lit(n.k)}]===void 0)setOwn(${o},${lit(n.k)},${src})\n`
        // A read or `in` before hasOwnProperty, as the current engine's fill
        // does, was measured both ways: faster where the defaults are mostly
        // present (jshintrc 1195 to 522 ns), slower where they are mostly
        // missing (prometheus 3671 to 4601). hasOwnProperty alone is kept.
        return `if(!${ownSrc(o, lit(n.k))}||${o}[${lit(n.k)}]===void 0)${o}[${lit(n.k)}]=${src}\n`
      }
      case 'fcall': return `${procName(n.proc)}(${expr(n.x)})\n`
      case 'defaultsMask': {
        // Bits in 32-bit words, set from the object's own names told apart by
        // length and then by name, for a name holding a value other than
        // undefined; a default is written where its bit is clear.
        const o = expr(n.o)
        const words = Math.ceil(n.entries.length / 32)
        const m = (i) => 'm' + Math.floor(i / 32)
        const byLen = new Map()
        n.entries.forEach(([k], i) => { if (!byLen.has(k.length)) byLen.set(k.length, []); byLen.get(k.length).push([k, i]) })
        const cases = [...byLen].map(([l, ks]) => `case ${l}:${ks.map(([k, i]) => `if(k===${lit(k)}&&${o}[k]!==void 0)${m(i)}|=${(1 << (i % 32)) >>> 0}`).join(';else ')};break\n`).join('')
        const sets = n.entries.map(([k, val], i) => `if((${m(i)}&${(1 << (i % 32)) >>> 0})===0)${o}[${lit(k)}]=${defaultSrc(val)}\n`).join('')
        return `{let ${[...Array(words)].map((_, w) => 'm' + w + '=0').join(',')}\nconst ks=Object.getOwnPropertyNames(${o});for(let j=0;j<ks.length;j++){const k=ks[j];switch(k.length){\n${cases}}}\n${sets}}\n`
      }
      // The object's own names, each looked up in a table of the fills of
      // the properties that have one (lib/ir/front.mjs fillProc).
      case 'fillWalk': {
        const o = expr(n.o)
        const T = constOf(`new Map([${n.entries.map(([k, id]) => `[${lit(k)},${procName(id)}]`).join(',')}])`)
        return `{const ks=Object.getOwnPropertyNames(${o});for(let j=0;j<ks.length;j++){const f=${T}.get(ks[j]);if(f!==void 0)f(${o}[ks[j]])}}\n`
      }
    }
    throw new Error('ir emit: statement ' + n.t)
  }

  function branches (n, v) {
    const isAny = n.kw === 'anyOf'
    const ps = n.procs.map((id) => procName(id))
    // The calls that gather no errors get no paths (see callOf).
    const x = expr(n.x); const path = expr(n.path); const ev = expr(n.ev); const sps = n.sps.map(expr)
    if (v) {
      const calls = ps.map((p) => `${p}(${x},null,s,"",${ev},"",null)`)
      // One branch passes exactly when it passes, for anyOf and oneOf: the
      // form of a required call, so a repeat of it is seen (seq).
      if (calls.length === 1) return `if(!${calls[0]})return false\n`
      return `if(${isAny ? `!(${calls.join('||')})` : `(${calls.map((c) => `(${c}?1:0)`).join('+')})!==1`})return false\n`
    }
    use('collapse')
    const titles = constOf(lit(n.titles))
    const tgt = n.ann === 'onlyIfOne' ? 'h' : 'A'
    if (n.ann) use('newAnn', 'mergeAnn')
    const vcalls = ps.map((p, i) => n.ann
      ? `{const a=newAnn();if(${p}(${x},null,s,"",${ev},"",a)){c++;mergeAnn(${tgt},a)}}`
      : `if(${p}(${x},null,s,"",${ev},"",null)){c++${isAny ? ';break b' : ''}}`).join('')
    const ecalls = ps.map((p, i) => `(()=>{const be=[]${n.ann ? ',a=newAnn()' : ''};${p}(${x},be,s,${path},${ev},${sps[i]},${n.ann ? 'a' : 'null'});const ok=be.length===0;${n.ann ? `if(ok)mergeAnn(${tgt},a);` : ''}return{valid:ok,errors:be}})()`).join(',')
    const sp = expr(n.sp)
    const bm = customMsg(n.kw, n.sp, null)
    const rPlain = bm === null ? 'r' : `(r.message=${bm},r)`
    const rMsg = bm === null ? 'r.message' : bm
    // An anyOf with no annotations runs each branch once, filling a list of
    // its own, and stops at the first that passes: no branch runs twice,
    // whether the keyword passes or fails.
    if (isAny && !n.ann) {
      const tries = ps.map((p, i) => `{const be=[];${p}(${x},be,s,${path},${ev},${sps[i]},null);if(be.length===0){ok=true;break b}br.push({valid:false,errors:be})}`).join('')
      return `if(e===null){let c=0;b:{${vcalls}}if(c===0)return false}else{let ok=false;const br=[];b:{${tries}}if(!ok){const r=collapse(${lit(n.kw)},br,${path},${sp},null,${titles});if(r!==null)e.push(${plain ? rPlain : `E(r.code,${lit(n.kw)},${path},${sp},r.params,${rMsg},void 0,${n.rank},${ev},s,void 0,void 0,r.branchErrors)`})}}\n`
    }
    // Otherwise the verdict first, with or without a list to fill: the branches' errors
    // are built only when the keyword fails (collapse answers null exactly
    // when it passes). Building them for a passing anyOf under propertyNames
    // made a 257-key object 24x slower than the current engine. A failing
    // run calls the branches again, merging the same annotations twice,
    // which changes nothing.
    return `{${n.ann === 'onlyIfOne' ? 'const h=newAnn();' : ''}let c=0;b:{${vcalls}}if(${isAny ? 'c!==0' : 'c===1'}){${n.ann === 'onlyIfOne' ? 'mergeAnn(A,h)' : ''}}else if(e===null)return false;else{const r=collapse(${lit(n.kw)},[${ecalls}],${path},${sp},null,${titles});if(r!==null)e.push(${plain ? rPlain : `E(r.code,${lit(n.kw)},${path},${sp},r.params,${rMsg},void 0,${n.rank},${ev},s,void 0,void 0,r.branchErrors)`})}}\n`
  }

  // A pattern's matcher as a constant of the module. With pattern tables
  // (OPTS._tables, from specialize) a pattern the linear engine would run is
  // its table, one constant however many places use it; where the
  // construction refuses one, the pass is marked and specialize writes the
  // module again with the engine for all of them.
  const engineFor = new Map()
  const tableConst = new Map()
  function reOf (src) {
    let safe = engineFor.get(src)
    if (safe === undefined) engineFor.set(src, safe = useSafeEngine(src))
    const T = OPTS._tables
    if (safe && T) {
      let name = tableConst.get(src)
      if (name !== undefined) return name
      const expr = T.table(src)
      if (expr !== null) { use('patternTable'); name = constOf(expr); tableConst.set(src, name); return name }
    }
    if (safe) { use('compileSafe'); return constOf(`compileSafe(${lit(src)})`) }
    return constOf(reFlags(src) ? `new RegExp(${lit(src)},"u")` : `new RegExp(${lit(src)})`)
  }

  function pvExpr (n) {
    const pv = n.pv
    if (pv instanceof RegExp) return constOf(`new RegExp(${lit(pv.source)},${lit(pv.flags)})`)
    // The linear engine's matcher (front's patternOf): an object, which the
    // branch below would write as data with no test().
    if (pv !== null && typeof pv === 'object' && pv.__ataSafe === true) return reOf(pv.source)
    if (typeof pv === 'function') { use(pv.name); return pv.name }
    if (typeof pv === 'object' && pv !== null) return constOf(lit(pv))
    return lit(pv)
  }

  function expr (n) {
    switch (n.t) {
      case 'lit': return lit(n.v)
      case 'var': return constVars.has(n.n) ? constVars.get(n.n) : n.n
      case 'get': return `${expr(n.o)}[${expr(n.k)}]`
      case 'field': return `${expr(n.o)}.${n.k}`
      case 'own': return n.pl ? `(${expr(n.pl)}&&!(${expr(n.k)}in ${objProto()})||${ownSrc(expr(n.o), expr(n.k))})` : ownSrc(expr(n.o), expr(n.k))
      case 'ownAll': {
        if (!forms || (compact && n.names.length <= 8)) return expr(n.names.map((r) => ({ t: 'own', o: n.x, k: { t: 'lit', v: r } })).reduce((a, b) => ({ t: 'and', a, b })))
        if (HOP === null) HOP = constOf('Object.prototype.hasOwnProperty')
        if (HALL === null) HALL = constOf(`(o,ks)=>{for(let i=0;i<ks.length;i++)if(!${HOP}.call(o,ks[i]))return false;return true}`)
        return `${HALL}(${expr(n.x)},${constOf(lit(n.names))})`
      }
      case 'not': {
        if (compact && only === 'isValid' && n.e.t === 'type' && n.e.types.length === 1 && n.e.types[0] === 'object') { const x = expr(n.e.x); return `(!${x}||typeof ${x}!=="object"||Array.isArray(${x}))` }
        return `!(${expr(n.e)})`
      }
      case 'and': return `(${expr(n.a)}&&${expr(n.b)})`
      case 'or': return `(${expr(n.a)}||${expr(n.b)})`
      case 'cmp': return `${expr(n.a)}${n.op}${expr(n.b)}`
      // A module of one export writes the test in: one import fewer.
      case 'isObj': { if (only === null) { use('isObj'); return `isObj(${expr(n.x)})` } const x = expr(n.x); return `(typeof ${x}==="object"&&${x}!==null&&!Array.isArray(${x}))` }
      case 'set': return `(${n.n}=${expr(n.e)})`
      case 'isArr': return `Array.isArray(${expr(n.x)})`
      case 'isObjAny': { const x = expr(n.x); return `(typeof ${x}==="object"&&${x}!==null)` }
      case 'len': return `${expr(n.x)}.length`
      case 'plainProto': {
        // The object's first property is read before its prototype: the
        // read's hidden-class check comes first and the call folds.
        const x = expr(n.x)
        return `(${n.first === undefined ? '' : `${x}[${lit(n.first)}],`}Object.getPrototypeOf(${x})===${objProto()})`
      }
      case 'type': {
        const x = expr(n.x)
        // Number.isFinite is false for every value that is not a number.
        if (only !== null && n.types.length === 1 && n.types[0] === 'number') return `Number.isFinite(${x})`
        if (compact && only === 'isValid' && n.types.length === 1 && n.types[0] === 'object') return `(${x}&&typeof ${x}==="object"&&!Array.isArray(${x}))`
        if (n.types.length === 1 && TYPES[n.types[0]]) return inline(TYPES[n.types[0]], x)
        // A union over a variable: each type's own predicate, joined, as
        // isTypes would try them; the table stays out of the module.
        if (/^[A-Za-z_$][\w$]*$/.test(x) && n.types.every((t) => TYPES[t])) return `(${n.types.map((t) => inline(TYPES[t], x)).join('||')})`
        use('isTypes'); return `isTypes(${x},${lit(n.types)})`
      }
      case 'guard': return GUARD[n.g](expr(n.x))
      case 'kernel': {
        const x = expr(n.x)
        // The format guard already requires a string. Up to 64 units the
        // bound on the whole string holds the local part, each label and the
        // domain to theirs, so one regular expression is the whole answer,
        // its refusal too, for every address but a quoted local part and a
        // bracketed domain. Those and longer ones go to the email kernel.
        // The plain shape is the first alternative because most addresses
        // have it. JavaScriptCore runs the expression slowly where it fails.
        if (!compact && only === 'isValid' && !n.user && n.kw === 'format' && n.n === 'email') {
          if (simpleEmail === null) simpleEmail = constOf("/^(?:\\w+@[a-z\\d]+\\.[a-z\\d]+$|[\\w!#$%&'*+\\/=?^`{|}~-]+(?:\\.[\\w!#$%&'*+\\/=?^`{|}~-]+)*@[a-z\\d]+(?:(?:\\.|-+)[a-z\\d]+)*$)/i")
          return `(${x}.length<=64?${simpleEmail}.test(${x})||(${x}.charCodeAt(0)===34||${x}.charCodeAt(${x}.length-1)===93)&&${formatFn(n.n)}(${x}):${formatFn(n.n)}(${x}))`
        }
        if (n.kw === 'format') return `${n.user ? holeFn(n.n) : formatFn(n.n)}(${x})`
        // 64 or more strings: a Set, one lookup instead of a chain that
        // grows with the list (the threshold and its measurements are
        // ENUM_SET_MIN in lib/js-compiler.js).
        if (n.kw === 'enum' && Array.isArray(n.n) && n.n.length >= 64 && n.n.every((v) => typeof v === 'string')) {
          const key = JSON.stringify(n.n)
          if (!enumSets.has(key)) enumSets.set(key, constOf(`new Set(${key})`))
          return `${enumSets.get(key)}.has(${x})`
        }
        // A fixed, anchored Unicode repeat tests a short bound without
        // importing a counter. Dot-all includes all four line terminators.
        if ((compact || only === 'isValid') && (n.kw === 'minLength' || n.kw === 'maxLength')) {
          const b = bound(n.n, n.kw)
          const min = n.kw === 'minLength'
          const count = min ? b : b + 1
          if (Number.isInteger(b) && count > 1 && count <= 256) {
            if (only === 'validate' || (only === 'isValid' && !compact)) {
              if (!min) return `(${x}.length<=${b}||!/^.{${count}}/su.test(${x}))`
              // At 2b - 1 units even a string of pairs has b points.
              // In the bounded middle interval only a high surrogate can
              // start a pair. The Unicode match handles lone halves too.
              return `(${x}.length>=${2 * b - 1}||${x}.length>=${b}&&(!/[\\uD800-\\uDBFF]/.test(${x})||/^.{${count}}/su.test(${x})))`
            }
            return `(${min ? '' : '!'} /^.{${count}}/su.test(${x}))`
          }
        }
        // Keep an existing native matcher instead of unrolling its characters.
        if (compact && only === 'isValid' && n.kw === 'pattern' && n.pv instanceof RegExp) {
          const re = n.pv
          // RegExp.source escapes line terminators and literal delimiters.
          // Keep HTML-sensitive and non-ASCII text on the quoted path.
          const id = /^[ -~]+$/.test(re.source) && !/[<>]/.test(re.source)
            ? constOf(RegExp.prototype.toString.call(re)) : pvExpr(n)
          return `${id}.test(${x})`
        }
        const fast = FAST[n.kw] ? (only === 'validate' && LEAN_LEN[n.kw] ? LEAN_LEN[n.kw] : FAST[n.kw])(n.n, x) : null
        const src = fast ? `(${fast})` : inline(n.finite && n.K.okFinite ? n.K.okFinite : n.K.ok, x, pvExpr(n))
        for (const id of ['cpLen', 'cpAtLeast', 'deq', 'mok']) if (src.includes(id + '(')) use(id)
        return src
      }
      case 'kfail': use(n.K.fail.name); return `${n.K.fail.name}(${expr(n.x)},${pvExpr(n)})`
      case 'known': {
        const k = expr(n.k)
        // More than eight names: told apart by length first, a switch the
        // engine makes a jump table, then compared with the few of that
        // length, unless one length holds many (then a Set).
        let names
        // A module of one export tests three or more names in a function of
        // its own, so the loop that calls it stays small.
        if (forms && n.names.length >= 3 && n.names.length <= 8) {
          const key = JSON.stringify(n.names)
          if (!knownFns.has(key)) knownFns.set(key, constOf(`(k)=>${n.names.map((q) => `k===${lit(q)}`).join('||')}`))
          names = [`${knownFns.get(key)}(${k})`]
        } else if (n.names.length <= 8) names = n.names.map((q) => `${k}===${lit(q)}`)
        else {
          const byLen = new Map()
          for (const q of n.names) { if (!byLen.has(q.length)) byLen.set(q.length, []); byLen.get(q.length).push(q) }
          if (Math.max(...[...byLen.values()].map((a) => a.length)) <= 6) {
            const key = JSON.stringify(n.names)
            if (!knownFns.has(key)) knownFns.set(key, constOf(`(k)=>{switch(k.length){${[...byLen].map(([l, qs]) => `case ${l}:return ${qs.map((q) => `k===${lit(q)}`).join('||')}`).join(';')}}return false}`))
            names = [`${knownFns.get(key)}(${k})`]
          } else names = [`${constOf(`new Set(${lit(n.names)})`)}.has(${k})`]
        }
        const pats = n.pats.map((p) => `${reOf(p)}.test(${k})`)
        const all = [...names, ...pats]
        return all.length ? `(${all.join('||')})` : 'false'
      }
      case 're': return `${reOf(n.src)}.test(${expr(n.k)})`
      case 'seg': use('seg'); return `seg(${expr(n.k)})`
      case 'cat': return `${expr(n.a)}+${expr(n.b)}`
      case 'str': return n.parts.map(expr).join('+')
      case 'obj': return `{${n.fields.map(([k, v]) => `${JSON.stringify(k)}:${expr(v)}`).join(',')}}`
      case 'annKey': return `(A.p===null?A.p=new Set():A.p).add(${expr(n.k)})`
      case 'annHasKey': return `(A.p!==null&&A.p.has(${expr(n.k)}))`
      case 'annPrefix': return `A.n=Math.max(A.n,Math.min(${n.n},${expr(n.arr)}.length))`
      case 'annAll': return 'A.all=true'
      case 'annAllSet': return 'A.all'
      case 'annAt': return `(A.at===null?A.at=new Set():A.at).add(${expr(n.i)})`
      case 'annAtHas': return `(A.at!==null&&A.at.has(${expr(n.i)}))`
      case 'annN': return 'A.n'
      case 'firstUneval': use('firstUneval'); return `firstUneval(A,${expr(n.x)})`
      case 'pcall': return callOf(n, n.e === 'inherit' ? 'e' : 'null', 'null')
    }
    throw new Error('ir emit: expression ' + n.t)
  }

  const fillName = fill ? procName(fill) : null
  const pre = fillName ? `${fillName}(d);` : ''
  const dual = only === 'isValid' ? null : procName(ir.dual, 'list')
  const ver = verdict ? procName(ir.verdict) : null
  if (!ver) probed.add(ir.dual)
  for (const id of probed) for (const to of handsOn.get(id) || []) probed.add(to)
  fns.forEach((f, i) => { if (f.includes(ASK)) fns[i] = f.replaceAll(ASK, probed.has(/^function (\w+)\(/.exec(f)[1]) ? 'if(e===null)return false;' : '') })
  if (ir.relate && !plain) use('relate')
  const sorts = only !== 'isValid' && (WALKED || needsOrder(ir.schema))
  if (sorts) use('ordered')
  // Sorting reads each error's schemaPath, and a branch keyword's error is
  // chosen from its branches' whole errors: neither works on fewer fields.
  if (fields !== null && only !== 'isValid' && ((sorts && !fields.includes('schemaPath')) || uses.has('collapse'))) throw new Error('ir: fields cannot leave out what the module orders or chooses errors by')
  if (sorts && schemaPaths !== null) throw new Error('ir: schemaPaths cannot number the paths the module orders its errors by')
  // The holes: one binding each, set from the caller's object by name, own
  // properties only, as the current engine reads `formats`. Until
  // setFormats() has run they are null, and a check that reaches one throws.
  const holeSrc = holeNames.size === 0 ? '' : `let ${[...holeNames.values()].map((h) => h + '=null').join(',')}
export const formatHoles=Object.freeze(${lit([...holeNames.keys()])})
export function setFormats(m){const g=(k)=>{const f=m!==null&&typeof m==="object"&&Object.prototype.hasOwnProperty.call(m,k)?m[k]:void 0;if(typeof f!=="function")throw new TypeError('ata: setFormats() has no function for format "'+k+'"');return f};${[...holeNames].map(([k, h]) => `${h}=g(${lit(k)})`).join(';')}}
`
  // A module of one procedure that reads nothing but its value and its list
  // (no call of another, static paths, plain errors) takes those two alone.
  // Read from the text written, strings taken out: a name that only looks
  // read keeps the full list, which costs bytes and no answer.
  const ARGS = '(d,e,s,P,V,SP,A)'
  const noStr = (t) => t.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g, '""')
  const bare = dual !== null && fns.length === 1 && fns[0].startsWith(`function ${dual}${ARGS}{`) && !ver && !ir.dynamic && !/\b(?:s|P|V|SP|A)\b/.test(noStr(consts.join('\n') + fns[0].slice(fns[0].indexOf(ARGS) + ARGS.length)))
  // only: 'validate' on such a module: written again with the errors gathered in one pass.
  if (only === 'validate' && bare && plain && !_collect) {
    const again = emitIR(ir, { ...OPTS, _collect: true })
    if (again !== null) return again
  }
  if (bare) fns[0] = fns[0].replace(ARGS, '(d,e)')
  const rest = bare ? '' : ',"",d,"#",null'
  const head = () => {
    const names = [...uses].filter((u) => KERNEL_NAMES.has(u)).sort()
    const imports = names.length ? `import {${names.join(',')}} from ${JSON.stringify(from)}` : ''
    return `${imports}
${holeSrc}${ir.dynamic ? `let SC=null
function pick(T,f){const a=[];for(let c=SC;c!==null;c=c.up)a.push(c.b);for(let i=a.length-1;i>=0;i--){const g=T.get(a[i]);if(g!==undefined)return g}return f}` : ''}
${consts.join('\n')}
`
  }
  // Beside each other too: the verdict takes its value alone, and the errors
  // procedure its value and its list, where they read nothing else.
  const alone = (name, args, reads) => {
    const i = only === null && ver && ver !== dual && !ir.dynamic ? fns.findIndex((f) => f.startsWith(`function ${name}${ARGS}{`)) : -1
    if (i < 0 || reads.test(noStr(fns[i].slice(fns[i].indexOf(ARGS) + ARGS.length)))) return false
    fns[i] = fns[i].replace(ARGS, args)
    return true
  }
  const verBare = alone(ver, '(d)', /\b(?:e|s|P|V|SP|A)\b/)
  const dualBare = bare || alone(dual, '(d,e)', /\b(?:s|P|V|SP|A)\b/)
  const asked = `${ver || dual}(d${verBare ? '' : `,null${bare ? '' : ',true' + rest}`})`
  if (_collect) {
    // The list is made at the first error and returned; null says valid. Every read of `e` must be one of those.
    if (!bare) return null
    let f = fns[0].replace(`function ${dual}(d,e){`, `function ${dual}(d){let e=null\n`)
    if (!f.endsWith('return true}')) return null
    f = f.slice(0, -'return true}'.length) + 'return e}'
    const t = noStr(f)
    if ((t.match(/\be\b/g) || []).length !== (t.match(/\(e\?\?=\[\]\)\.push\(/g) || []).length + 2) return null
    return `${head()}${f}
const NONE=Object.freeze([])
${sorts ? `const SK=JSON.parse(${JSON.stringify(JSON.stringify(orderOf(ir)))})\n` : ''}export function validate(d){${pre}const e=${dual}(d);return e?{valid:false,errors:${sorts ? 'ordered(SK,e)' : 'e'}}:{valid:true,data:d,errors:NONE}}
`
  }
  if (only === 'isValid') {
    // With the inlining forms only where they are what brings the verdict
    // under V8's limit (FORMS_AT); elsewhere without them.
    if (_forms === null) {
      const root = fns.find((f) => f.startsWith(`function ${ver}${ARGS}{`))
      const len = root === undefined ? 0 : root.length
      if (len <= FORMS_AT[0] || len > FORMS_AT[1]) return emitIR(ir, { ...OPTS, _forms: false })
    }
    // The compact email check called at one place is written there, without the
    // function around it. Counted in the module as written: with its strings,
    // so no text from the schema is taken for the call, and without them.
    if (uses.has('fmt_email_b')) {
      const at = fns.findIndex((f) => f.includes('fmt_email_b('))
      const all = fns.join('\n')
      if (at >= 0 && [all, noStr(all)].every((t) => t.split('fmt_email_b(').length === 2) && /fmt_email_b\([\w$]+\)/.test(noStr(all))) {
        uses.delete('fmt_email_b'); use('fmt_email_b_short', 'fmt_email_b_full')
        fns[at] = fns[at].replace(/fmt_email_b\(([\w$]+)\)/, (_, x) => `(${x}.length<=64&&fmt_email_b_short.test(${x})||fmt_email_b_full.test(${x}))`)
      }
    }
    // The verdict procedure alone. Where it reads nothing but its value it takes the value alone, its
    // temporaries are declared once, and it is the export.
    const i = fns.findIndex((f) => f.startsWith(`function ${ver}${ARGS}{`))
    const bareV = i >= 0 && !ir.dynamic && !/\b(?:e|s|P|V|SP|A)\b/.test(noStr(fns[i].slice(fns[i].indexOf(ARGS) + ARGS.length)))
    const temps = rootTemps && rootTemps.length ? [...new Set(rootTemps)] : []
    if (i >= 0) {
      // var where the verdict walks a closed object's names, the verdict that
      // comes near V8's inlining limit: a let with no initializer is set to
      // undefined in bytecode, and those bytes count. Elsewhere let, which
      // measured faster on the rows that leave early (a signup form's first
      // field wrong, 0.96 against 1.13 of today's verdict).
      const decl = temps.length ? `${forms ? 'var' : 'let'} ${temps.join(',')}\n` : ''
      const args = bareV ? '(d)' : ARGS
      fns[i] = `function ${ver}${args}{${decl}` + fns[i].slice(`function ${ver}${ARGS}{`.length)
    }
    return `${head()}${fns.join('\n')}
${bareV && !pre && OPTS._fillLater !== true ? `export{${ver} as isValid}` : `export function isValid(d){${pre}return ${ver}(d${bareV ? '' : ',null,true,"",d,"#",null'})}`}
`
  }
  return `${head()}${fns.join('\n')}
const NONE=Object.freeze([])
${sorts ? `const SK=JSON.parse(${JSON.stringify(JSON.stringify(orderOf(ir)))})\n` : ''}${only === 'validate' ? '' : `export function isValid(d){${pre}return ${asked}}\n`}export function validate(d){${pre}if(${asked})return{valid:true,data:d,errors:NONE};const e=[];${dual}(d,e${dualBare ? '' : ',!(!d&&d!==0&&d!==false)' + rest});const o=${sorts ? 'ordered(SK,e)' : 'e'};return{valid:false,errors:${ir.relate && !plain ? 'o.length>1?relate(o):o' : 'o'}}}
`
}

export function specialize (schema, opts = {}) {
  // patternFallback: 'reject' refuses here, and a function throws.
  settle(schema, opts)
  if (opts.parse) return parseModule(schema, opts)
  // A module cannot carry the caller's functions. With `holes` it calls them:
  // the module exports setFormats(), which takes them by name before the
  // first check (emitIR).
  const userFormats = opts.formats && Object.values(opts.formats).some((f) => typeof f === 'function')
  if (userFormats && opts.holes !== true) throw new Error('ir: custom formats need the closure backend')
  if (opts.keywords && Object.keys(opts.keywords).length) throw new Error('ir: custom keywords need the closure backend')
  // Options that change the document or the shape of the answer: a module
  // does not apply them, so it refuses them rather than answer without them.
  for (const k of ['coerceTypes', 'removeAdditional', 'verbose', 'abortEarly']) if (opts[k]) throw new Error(`ir: ${k} needs the closure backend`)
  // `strictRefs`: a reference that resolves to nothing refuses the schema
  // instead of failing every value that reaches it.
  // errorMessage is written in where the schema uses it as a keyword: the front
  // end meets it there and, not asked to take it, refuses the schema. A schema
  // that only names it (a property called errorMessage) is written as before.
  const fo = { units: true, assertFormat: opts.assertFormat !== false, schemas: opts.schemas || null, metaschemas: opts.metaschemas || null, baseURI: opts.baseURI || null, formats: userFormats ? opts.formats : null, strictRefs: opts.strictRefs === true, errorMessages: false, lean: opts.only === 'isValid' || opts.only === 'validate', fast: opts.prefer !== 'size' }
  let ir; let em = false
  try { ir = front(schema, fo) } catch (e) {
    if (!(e instanceof Error && e.message === 'ir: keyword "errorMessage" is not supported' && errorMessages.schemaHasErrorMessages(JSON.stringify(schema)))) throw e
    em = true
    ir = front(schema, { ...fo, errorMessages: true })
  }
  const wantFill = opts.useDefaults === true && (hasDefault(schema) || (ir.fillSchema !== ir.schema && hasDefault(ir.fillSchema)))
  // Pattern tables (lib/pattern-table.js): all or none. The module is
  // written with a table for each pattern the linear engine would run; where
  // there is none, or one is refused, the module is the one written with the
  // engine. 'auto' writes whichever of the two makes the smaller page, by an
  // estimate of the minified bytes: the module, and the runner or the engine
  // it imports.
  const mode = patternTablesMode(opts.patternTables)
  const finishWith = (T) => finish(schema, opts, ir, em, userFormats, wantFill, T)
  if (mode === 'never') return finishWith(null)
  const T = tableCollector()
  const tables = finishWith(T)
  if (T.srcs.size === 0) return tables
  if (T.refused) return finishWith(null)
  if (mode === 'always') return tables
  const engine = finishWith(null)
  const delta = minifiedLength(tables) + SIZES.runnerKernel - minifiedLength(engine) - SIZES.engineKernel
  return delta + AUTO_MARGIN <= 0 ? tables : engine
}

// The patternProperties keys of a fill schema the linear engine would run.
function fillKeys (schema) {
  const out = new Set(); const seen = new Set()
  const walk = (n) => {
    if (n === null || typeof n !== 'object' || seen.has(n)) return
    seen.add(n)
    if (!Array.isArray(n) && n.patternProperties && typeof n.patternProperties === 'object' && !Array.isArray(n.patternProperties)) for (const k of Object.keys(n.patternProperties)) if (useSafeEngine(k)) out.add(k)
    for (const k of Object.keys(n)) walk(n[k])
  }
  walk(schema)
  return [...out]
}

// The tables a module's patterns get, by source, and whether any was refused.
function tableCollector () {
  const made = new Map()
  const T = {
    srcs: new Set(),
    refused: false,
    table (src) {
      T.srcs.add(src)
      let expr = made.get(src)
      if (expr === undefined) {
        const p = buildPatternTable(src)
        expr = p.refused === undefined ? patternTableSource(p) : null
        made.set(src, expr)
      }
      if (expr === null) T.refused = true
      return expr
    },
  }
  return T
}

function finish (schema, opts, ir, em, userFormats, wantFill, T) {
  // The specialized fill from the IR; the shared pass where it declined.
  const src = emitIR(ir, { ...opts, errorMessage: em, _fillLater: wantFill && ir.fill === 'generic', holes: !!userFormats, fill: wantFill && ir.fill && ir.fill !== 'generic' ? ir.fill : null, _tables: T })
  if (!wantFill || ir.fill !== 'generic') return src
  // A default the shared pass cannot reach from the root (one in a registered
  // document no reference takes it to, or under a keyword the pass does not
  // follow) leaves it nothing to do: buildDefaultsApplier returns null, and a
  // module that called it threw "FILL is not a function" on every document.
  if (defaults.buildDefaultsApplier(ir.fillSchema, targetsOf(ir.fillSchema)) === null) return src
  // Where the IR declines the fill, the caller may hand the runtime's
  // generated pass as source (`fillSource`, ata-validator/build's
  // defaultsSource): written into the module as a function, the same pass the
  // runtime and the previous compiled modules run. The interpreted shared pass
  // took 780 of codeclimate's 855 ns.
  // With other documents registered it is built from the schema the shared
  // pass below reads, the references the current engine's preprocessing
  // follows already replaced by their targets (ir.fillSchema), so the two
  // fill the same places.
  const own = typeof opts.fillSource !== 'function' ? null : !opts.schemas && ir.fillSchema === ir.schema ? opts.fillSource(schema) : opts.fillSource(ir.fillSchema)
  if (typeof own === 'string') {
    // A pass that names the engine keeps the engine for the module.
    if (T && /compileSafe|__ataSafeRe/.test(own)) T.refused = true
    return src
      .replace(/(?<![^\n])export function (?:isValid|validate)\(d\)\{/, (m) => `function FILL(d){\n${own}\n}\n${m}`)
      .replace(/(?<![^\n])export function isValid\(d\)\{return /, () => 'export function isValid(d){FILL(d);return ')
      .replace(/(?<![^\n])export function validate\(d\)\{/, () => 'export function validate(d){FILL(d);')
  }
  // The shared default pass (lib/defaults.js), built from the normalized
  // schema at load.
  // A module that imports nothing else (a page mode writes its object test in)
  // starts with the empty line where the import would be.
  // With pattern tables, a patternProperties key the linear engine would
  // run is tested on its table, and the pass is the one that takes the
  // module's matchers, so the page carries no engine for the fill.
  let fillWith = null
  if (T) {
    const keys = fillKeys(ir.fillSchema)
    if (keys.length) {
      fillWith = keys.map((k) => {
        const expr = T.table(k)
        if (expr === null) return ''
        // The constant validation already holds for this table, if any.
        const at = src.indexOf('=' + expr + '\n')
        const name = at > 0 ? /^const (K\d+)$/.exec(src.slice(src.lastIndexOf('\n', at) + 1, at)) : null
        return `[${lit(k)},${name ? name[1] : expr}]`
      }).join(',')
    }
  }
  const applier = fillWith === null ? 'buildDefaultsApplier' : 'buildDefaultsApplierWith'
  const imports = fillWith !== null && /[,(]patternTable\(/.test(fillWith) ? [applier, 'patternTable'] : [applier]
  return (/(?<![^\n])import \{/.test(src) ? src : `import {} from ${JSON.stringify(opts.from || 'ata-validator/kernels')}` + src)
    .replace(/(?<![^\n])import \{([^}]*)\} from /, (m, list) => `import {${[...new Set([...imports, ...list.split(',')])].filter(Boolean).sort().join(',')}} from `)
    // By function: a replacement given as text is searched for `$&`, `` $` ``,
    // `$'` and `$$`, and a schema's descriptions and defaults hold them.
    // With documents registered, the schema the pass reads can leave no
    // default to fill (they sat behind a reference it does not follow), and
    // the pass is then null: nothing to fill.
    .replace(/(?<![^\n])export function (?:isValid|validate)\(d\)\{/, (m) => `const FILL=${applier}(${lit(ir.fillSchema)}${fillWith === null ? '' : `,new Map([${fillWith}])`})${opts.schemas ? '||(()=>{})' : ''}\n${m}`)
    .replace(/(?<![^\n])export function isValid\(d\)\{return /, () => 'export function isValid(d){FILL(d);return ')
    .replace(/(?<![^\n])export function validate\(d\)\{/, () => 'export function validate(d){FILL(d);')
}

// parse: a module of one export, `parse(data)`, as the compiled modules of 1.x
// have it: a document the schema refuses throws an Error named
// AtaValidationError, and an accepted one comes back as a new object holding
// only the properties the schema declares, the input untouched. The copy is the
// caller's (`cloneSource`, a function of the schema returning an expression over
// `data`; `cloneExprFor` of lib/clone-emit.js is one), as `fillSource` is.
//
// slow(d) is the verdict procedure and the copy, and decides every document.
// Where the schema is objects of required properties of the simple types (and
// such objects nested), parse() first tries the hot path: a plain object whose
// values it reads once, tests, and returns as the copy. It only ever says yes;
// anything it does not accept goes to slow(), refusals and unusual objects
// included. Kept apart, the exported function stays small enough to be inlined
// at its call: with slow()'s code inside it, a valid document of seven
// properties and a nested object read 10.6 ns a call, against 7.5 kept apart.
function parseModule (schema, opts) {
  if (opts.only != null || opts.fields != null) throw new Error('ir: parse is a module of its own, without only or fields')
  if (typeof opts.cloneSource !== 'function') throw new Error('ir: parse needs cloneSource, a function of the schema returning the copy as source')
  if (opts.schemas) throw new Error('ir: parse with other documents registered needs the closure backend')
  // A default to fill makes the copy depend on the fill: the compiled modules
  // copy the input, fill it and check the copy. Not in this first form.
  if (opts.useDefaults === true && hasDefault(schema)) throw new Error('ir: parse with defaults to fill needs the closure backend')
  const clone = opts.cloneSource(schema)
  if (typeof clone !== 'string') throw new Error('ir: parse needs a copy that keeps only the declared properties, and this schema does not prove its key set')
  const v = specialize(schema, { ...opts, parse: false, only: 'isValid', useDefaults: false })
  // The verdict procedure under a name of its own: the export line goes.
  let name; let src
  const alias = /(?<![^\n])export\{(\w+) as isValid\}(?![^\n])/.exec(v)
  if (alias) { name = alias[1]; src = v.replace(alias[0] + '\n', '') } else { name = 'verdict'; src = v.replace(/(?<![^\n])export function isValid\(/, 'function verdict(') }
  const hot = hotPath(front(schema, { assertFormat: opts.assertFormat !== false, units: true }).schema)
  if (hot !== null) {
    // The hot path's checks are the verdict's own expressions, so they need
    // only what the verdict imports.
    if (hot.includes('cpAtLeast(') && !/(?<![^\n])import \{[^}]*\bcpAtLeast\b/.test(src)) src = /(?<![^\n])import \{/.test(src) ? src.replace(/(?<![^\n])import \{([^}]*)\}/, (m, l) => `import {${[...l.split(','), 'cpAtLeast'].filter(Boolean).sort().join(',')}}`) : `import {cpAtLeast} from ${JSON.stringify(opts.from || 'ata-validator/kernels')}` + src
    // Object.prototype in a module constant for the hot path's name tests: read
    // as Object.prototype at each test, they cost parseSafe 2 ns.
    src = src.replace(/\n/, '\nconst HP=Object.prototype\n')
  }
  return `${src}function slow(data){if(!${name}(data)){const e=new Error("validation failed");e.name="AtaValidationError";throw e}return ${clone}}
export function parse(d){${hot === null ? 'return slow(d)}' : `${hot}return slow(d)}`}
`
}

// The hot path of parse, or null: for a node that is an object listing only
// required properties, each of a simple type with its bounds, or such an
// object. Every check is the module writer's own expression for that keyword,
// so the hot path accepts nothing the verdict refuses; it may decline more.
const HOT_ANNOTATIONS = new Set(['title', 'description', '$comment', 'examples', 'deprecated', 'readOnly', 'writeOnly'])
const HOT_LEAF = { string: (x) => `typeof ${x}==="string"`, number: (x) => `Number.isFinite(${x})`, integer: (x) => `Number.isInteger(${x})`, boolean: (x) => `typeof ${x}==="boolean"` }
const HOT_CMP = { minimum: '>=', maximum: '<=', exclusiveMinimum: '>', exclusiveMaximum: '<' }
function hotPath (root) {
  let n = 0
  const levels = []
  // An object node: its reads, and the checks of its values, nested objects
  // tested here and read on the next level.
  const object = (s, x, top) => {
    if (!s || typeof s !== 'object' || s.type !== 'object' || !s.properties || typeof s.properties !== 'object' || !Array.isArray(s.required)) return null
    for (const k of Object.keys(s)) if (!['type', 'properties', 'required'].includes(k) && !HOT_ANNOTATIONS.has(k) && !(top && (k === '$schema' || k === '$id'))) return null
    const names = Object.keys(s.properties)
    if (names.length === 0 || names.length > 32 || s.required.length !== names.length || !names.every((p) => s.required.includes(p)) || names.some((p) => p in Object.prototype)) return null
    // A read finds a name Object.prototype holds on every plain object: the
    // hot path stands aside while one of these names is there (HP is
    // Object.prototype, declared where the hot path is put in).
    // The prototype is read first after the object's reads, where their
    // hidden-class check lets the call fold.
    const level = { reads: [], checks: [`Object.getPrototypeOf(${x})===HP&&!(${names.map((p) => `${JSON.stringify(p)}in HP`).join('||')})`] }; levels.push(level)
    const out = []
    for (const p of names) {
      const v = 'h' + (n++)
      level.reads.push(`${v}=${x}[${JSON.stringify(p)}]`)
      const c = s.properties[p]
      if (c && c.type === 'object') {
        level.checks.push(`typeof ${v}==="object"&&${v}!==null&&!Array.isArray(${v})`)
        const inner = object(c, v, false)
        if (inner === null) return null
        out.push(`${JSON.stringify(p)}:${inner}`)
        continue
      }
      const leaf = value(c, v)
      if (leaf === null) return null
      level.checks.push(leaf)
      out.push(`${JSON.stringify(p)}:${v}`)
    }
    return `{${out.join(',')}}`
  }
  const value = (c, v) => {
    if (!c || typeof c !== 'object' || typeof c.type !== 'string' || !HOT_LEAF[c.type]) return null
    const parts = [HOT_LEAF[c.type](v)]
    for (const k of Object.keys(c)) {
      if (k === 'type' || HOT_ANNOTATIONS.has(k)) continue
      const b = c[k]
      if ((k === 'minLength' || k === 'maxLength') && c.type === 'string' && typeof b === 'number' && Number.isFinite(b)) parts.push(`(${LEAN_LEN[k](b, v)})`)
      else if (HOT_CMP[k] && c.type !== 'string' && c.type !== 'boolean' && typeof b === 'number' && Number.isFinite(b)) parts.push(`${v}${HOT_CMP[k]}${JSON.stringify(b)}`)
      else return null
    }
    return parts.join('&&')
  }
  const out = object(root, 'd', true)
  if (out === null) return null
  let body = `return${out}`
  for (let i = levels.length - 1; i >= 0; i--) body = `{const ${levels[i].reads.join(',')}\nif(${levels[i].checks.join('&&')}){${body}}}`
  // An array re-prototyped to Object.prototype passes the prototype probe, and
  // type: object refuses it: Array.isArray at the root and at each nested object.
  return `if(typeof d==="object"&&d!==null&&!Array.isArray(d))${body}\n`
}

export function hasDefault (s) {
  if (typeof s !== 'object' || s === null) return false
  if (Array.isArray(s)) return s.some(hasDefault)
  if ('default' in s) return true
  for (const k in s) if (hasDefault(s[k])) return true
  return false
}

// A module's text as the body of a function that takes the kernels object and
// returns its exports ({ isValid, validate }, or the one a module of one export
// has): for a page that may evaluate code but loads no module from a string.
// The text is this file's own output, in which every value from the schema is
// written by JSON.stringify.
export function functionBody (src) {
  const m = /^import \{([^}]*)\} from "[^"\n]*"\n/.exec(src)
  const head = m ? `const {${m[1]}}=K\n` : ''
  const body = (m ? src.slice(m[0].length) : src).replace(/(?<![^\n])export function /g, 'function ').replace(/(?<![^\n])export\{(\w+) as (\w+)\}(?![^\n])/g, 'const $2=$1')
  const names = ['isValid', 'validate', 'parse'].filter((n) => new RegExp(`(?<![^\\n])(?:function ${n}\\(|const ${n}=)`).test(body))
  return head + body + `return{${names.join(',')}}\n`
}
