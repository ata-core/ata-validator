// The nodes form: a schema written as data, a line of calls to the kernel of
// lib/kernels/nodes.mjs that builds one closure per schema node when the
// module loads. A page pays for the kernel once and for each schema about
// what the schema weighs, so a bundle of many schemas stays small. It is
// slower per call than a written module, and it gives less of an error:
//
// What a nodes module answers, as the Validator with plain errors and the
// same useDefaults does: `valid`, the document afterwards (the defaults
// filled in the same places), and for each error, in the same order, its
// `instancePath` and `message`. Not given: `keyword`, `schemaPath`,
// `params`, `code` and the other fields of a rich error, and an error's
// `branchErrors`. A caller that reads any of those gets a written module;
// `fields` naming one refuses the schema here.
//
// It covers the keywords of forms and models: type, properties, required,
// items, minItems, maxItems, minLength, maxLength, pattern, format, minimum,
// maximum, multipleOf, enum of primitives, not, anyOf alone, default (a
// primitive, under useDefaults: true) and errorMessage on a node of value
// checks. Anything else, and any option but useDefaults, assertFormat,
// patternFallback, fields and richErrors: false, refuses the schema with the
// reason; nothing is guessed and nothing is dropped. A refused schema is
// written by another backend, as before.
import { front, MEANINGFUL } from './front.mjs'
import { LEAVES } from '../kernels/leaves.mjs'
import { KERNEL_NAMES } from './kernel-names.mjs'
import { useSafeEngine } from './pattern-deps.mjs'
import { settle } from './pattern-fallback.mjs'
import { buildPatternTable, patternTableSource, patternTablesMode } from './pattern-table.mjs'
import { hasDefault } from './emit.mjs'
import { jsonLiteral as lit } from './json-literal.mjs'

// The flags of lib/kernels/nodes.mjs: one for each check code and one for
// each shape a schema can take that the kernel holds code for.
export const NODE_FLAGS = ['__c1', '__c2', '__c3', '__c4', '__c5', '__c6', '__c7', '__c8', '__c9', '__c10', '__c11', '__c12', '__c13', '__c14', '__c15', '__c16', '__c17', '__c18', '__c19', '__c20', '__c21', '__c22', '__c23', '__c24', '__c25', '__c26', '__c27', '__c28', '__c29', '__c30', '__tl', '__em', '__df', '__pa', '__es', '__rn', '__or', '__eq', '__cl', '__tb', '__xo', '__xc', '__xu', '__st', '__ob', '__hv', '__pt', '__er']
// Keywords that assert nothing (annotations and places to keep schemas), as
// the closure backend reads them.
const SKIP = new Set(['$id', '$anchor', '$vocabulary', '$defs', 'definitions', 'contentMediaType', 'contentEncoding', 'contentSchema', '$schema', 'default', 'title', 'description', 'examples', '$comment', 'readOnly', 'writeOnly', 'deprecated'])
const BIT = { string: 1, number: 2, integer: 4, boolean: 8, null: 16, object: 32, array: 64 }
const CODE = { type: 0, minLength: 1, maxLength: 2, pattern: 3, format: 4, minimum: 5, maximum: 6, multipleOf: 7, enum: 8, maxItems: 9, items: 10, not: 11, minItems: 12, exclusiveMinimum: 13, exclusiveMaximum: 14, const: 15, allOf: 16, anyOf: 17, oneOf: 18, $ref: 19, then: 26, else: 27, uniqueItems: 28, if: -1 }
// The object keywords, which a node of checks runs on an object only.
const OBJECT_CODE = { properties: 20, required: 21, additionalProperties: 22, patternProperties: 23, propertyNames: 24, minProperties: 29, maxProperties: 30 }
// Whether a schema has a $id below its root: a reference could then resolve
// against another base, which the pointer reading here does not follow.
const nestedId = (root) => { let found = false; const walk = (v, top) => { if (found || v === null || typeof v !== 'object') return; if (!top && !Array.isArray(v) && typeof v.$id === 'string') { found = true; return } for (const k of Object.keys(v)) if (k !== 'enum' && k !== 'const' && k !== 'default' && k !== 'examples') walk(v[k], false) }; walk(root, true); return found }
// The formats with a small check in the kernel itself; the others are
// ata-validator/kernels' own, the small check where it has one.
const OWN_FORMAT = { email: 'nEmail', uri: 'nUri', uuid: 'nUuid', date: 'nDate', 'date-time': 'nDateTime' }
const OPTIONS = new Set(['useDefaults', 'assertFormat', 'patternFallback', 'fields', 'richErrors', 'hoist', 'hoistLength', 'kernel', 'table', 'names', 'fast', 'patternTables', 'only', 'smallFormats', 'tree'])
// The error fields a nodes module gives.
export const NODE_FIELDS = ['instancePath', 'message']
const prim = (v) => v === null || typeof v === 'string' || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v))
const count = (n) => Number.isInteger(n) && n >= 0
const isObj = (v) => typeof v === 'object' && v !== null && !Array.isArray(v)
// Whether a key of that name appears anywhere in a schema.
const keyIn = (n, key, seen = new Set()) => {
  if (n === null || typeof n !== 'object' || seen.has(n)) return false
  seen.add(n)
  return Object.keys(n).some((k) => k === key || keyIn(n[k], key, seen))
}
class Refused extends Error {}
const no = (why) => { throw new Refused(why) }

// Why the options refuse the nodes form, or null.
function optionRefusal (opts) {
  for (const k of Object.keys(opts)) if (opts[k] !== undefined && !OPTIONS.has(k)) return `option ${k}: a nodes module takes useDefaults, assertFormat, patternFallback and fields`
  if (opts.only !== undefined && opts.only !== 'isValid') return 'option only: isValid'
  if (opts.richErrors === true) return 'rich errors: a nodes module gives each error\'s instancePath and message only'
  if (opts.fields !== undefined) {
    if (!Array.isArray(opts.fields)) return 'fields must be a list'
    const other = opts.fields.find((f) => !NODE_FIELDS.includes(f))
    if (other !== undefined) return `error field ${other}: a nodes module gives each error's instancePath and message only`
  }
  return null
}

// Several schemas in one text, each `const S<i>=R(...)`. A schema that is
// one of `schemas` and sits inside another is that schema's variable, never
// a copy. With `hoist` (2, 4 or 8), a node written that many times or more
// is written once and named; 0 names none.
// Returns { lines, uses, formats, flags, refused }: the lines of the text in
// an order where every variable is defined before it is read, the kernel
// names used, the ata-validator/kernels format checks used, the kernel's
// flags as booleans, and for each index refused its reason.
export function nodeChunk (schemas, opts = {}, anyOfAsCheck = false) {
  const useDefaults = opts.useDefaults === true
  const assertFormat = opts.assertFormat !== false
  const hoist = opts.hoist || 0
  const refused = new Map()
  const optWhy = optionRefusal(opts)
  // The schema each index is walked from: the caller's object where the
  // front end's normalization leaves it as it is (so another schema of the
  // set inside it is found by identity), the normalized copy otherwise.
  // The schemas of the set that name themselves by $id: a $ref of one to
  // another resolves by that name, as the Validator's `schemas` option does.
  const ABS = (u, base) => { try { return new URL(u, base).href } catch { return null } }
  const idOf = (s) => isObj(s) && typeof s.$id === 'string' ? ABS(s.$id, 'ata:/') : null
  const registry = schemas.filter((s) => idOf(s) !== null)
  const byId = new Map()
  const roots = schemas.map((s, i) => {
    if (optWhy) { refused.set(i, optWhy); return null }
    try { settle(s, opts) } catch (e) { refused.set(i, 'patternFallback: ' + e.message); return null }
    // The Validator finds an error's errorMessage by the path the error was
    // reached by, which runs through the referring schema, not the one a
    // reference names; a node here carries its own message wherever it is
    // used. With both in one schema the two can differ: refused, so the
    // schema stays on the Validator.
    if (keyIn(s, 'errorMessage') && (keyIn(s, '$ref') || keyIn(s, '$dynamicRef') || keyIn(s, '$recursiveRef'))) { refused.set(i, 'errorMessage with a reference'); return null }
    let ir
    try { ir = front(s, { assertFormat, errorMessages: true, ...(registry.length ? { schemas: registry.filter((d) => d !== s) } : {}) }) } catch (e) { refused.set(i, String(e && e.message).replace(/^ir: /, '')); return null }
    if (ir.dynamic) { refused.set(i, 'a dynamic reference'); return null }
    if (ir.custom) { refused.set(i, 'a custom keyword'); return null }
    if (ir.round) { refused.set(i, 'a schema that comes back to itself on the same value'); return null }
    if (ir.ctx) { refused.set(i, 'a keyword that reads its data\'s context'); return null }
    let same = false
    try { same = JSON.stringify(ir.schema) === JSON.stringify(s) } catch {}
    return same ? s : ir.schema
  })
  schemas.forEach((s, i) => { const u = idOf(s); if (u !== null && roots[i] !== null) byId.set(u.replace(/#.*$/, ''), i) })
  const ids = new Map()
  schemas.forEach((s, i) => { if (roots[i] === s && isObj(s) && !ids.has(s)) ids.set(s, i) })
  const uses = new Set()
  const formats = new Set()
  const flag = Object.fromEntries(NODE_FLAGS.map((k) => [k, false]))
  // `only: 'isValid'`: the kernel without its errors, each S<i> the node
  // itself, which answers S<i>(d); its defaults are S<i>.d, where it has any.
  const verdict = opts.only === 'isValid'
  flag.__er = !verdict
  const run = verdict ? '' : 'R'
  const counts = new Map()
  let named = null // text -> const name, on the last pass
  const consts = []
  const done = new Set()
  // The schemas each one reads as a variable, for the order of the lines.
  const reads = new Map()
  let cur = -1
  let curRoot = null
  let table = new Map()
  // c: the node as written with nothing named, which is what is counted;
  // e: the text emitted.
  const out = (c, e) => {
    if (!named) { counts.set(c, (counts.get(c) || 0) + 1); return [c, c] }
    const name = named.get(c)
    if (!name) return [c, e]
    if (!done.has(name)) { done.add(name); consts.push(`const ${name}=${e}`) }
    return [c, name]
  }
  const both = (parts, f) => out(f(parts.map((p) => p[0])), f(parts.map((p) => p[1])))
  // With `table`, every node is an entry of one table N, written once however
  // often it occurs in the set, and a node an operand names is its index.
  const tbl = opts.table === true || opts.tree === true
  // `tree`: the table as data, for a writer outside this file.
  const tree = opts.tree === true
  const fnName = (f) => tree ? lit(f) : f
  const tablesOff = patternTablesMode(opts.patternTables) === 'never'
  const ptabs = new Map(); const pUsed = new Set()
  // With `names`, each property name is written once, in one list W, and an
  // object's properties name it by its index (the most used first).
  const nms = opts.names === true
  const KI = new Map()
  if (nms) {
    const freq = new Map()
    const walk = (v) => { if (v === null || typeof v !== 'object') return; if (Array.isArray(v)) { v.forEach(walk); return } if (isObj(v.properties)) for (const k of Object.keys(v.properties)) freq.set(k, (freq.get(k) || 0) + 1); for (const k of Object.keys(v)) if (k !== 'enum' && k !== 'const' && k !== 'default' && k !== 'examples') walk(v[k]) }
    roots.forEach((r) => { if (r) walk(r) })
    ;[...freq].sort((a, b) => b[1] - a[1]).forEach(([k], i) => KI.set(k, i))
  }
  // A property name as a list writes it: its index in W, or itself.
  const pname = (p) => nms && KI.has(p) ? String(KI.get(p)) : lit(p)
  const N = []; const NI = new Map()
  const intern = (e) => { let k = NI.get(e); if (k === undefined) { k = N.length; N.push(e); NI.set(e, k) } return [String(k), String(k)] }
  // A node's text: a call of its constructor, or its table entry.
  const nboth = (parts, call, entry) => tbl ? intern(entry(parts.map((p) => p[1]))) : both(parts, call)
  const typeOf = (t) => typeof t === 'string' && t in BIT ? String(BIT[t]) : Array.isArray(t) && t.length && t.every((x) => typeof x === 'string' && x in BIT) ? lit(t) : no('type ' + lit(t))
  const messageOf = (em, kw) => typeof em === 'string' ? em : isObj(em) ? typeof em[kw] === 'string' ? em[kw] : typeof em._ === 'string' ? em._ : undefined : undefined
  const keys = (s) => Object.keys(s).filter((k) => !SKIP.has(k) && MEANINGFUL.has(k) && !(k === 'format' && !assertFormat))
  // A node that checks nothing: the schema true, or one with no keyword that
  // asserts. It is written, never left out.
  const always = () => { if (tbl) return intern('[]'); uses.add('V'); return out('V([])', 'V([])') }
  // A pattern as the Validator runs it on the platform RegExp, or refused.
  // One the Validator gives its linear engine is its pattern table
  // (lib/pattern-table.js), written once as a constant P<n> and given to the
  // kernel as [table, source]; without a table (refused by the construction,
  // patternTables: 'never', or the nodes as one table) the schema is refused.
  const pattern = (n) => {
    if (typeof n !== 'string') no('pattern')
    try { new RegExp(n, 'u') } catch { no('a pattern that does not compile with the u flag') }
    if (useSafeEngine(n)) {
      if (tablesOff || tbl) no('a pattern that needs the linear engine')
      let t = ptabs.get(n)
      if (t === undefined) {
        const p = buildPatternTable(n)
        t = p.refused === undefined ? { name: 'P' + ptabs.size, expr: patternTableSource(p) } : null
        ptabs.set(n, t)
      }
      if (t === null) no('a pattern that needs the linear engine')
    }
    return n
  }
  // A pattern as an operand: its source, or its table and its source.
  const ptext = (n) => {
    const t = ptabs.get(pattern(n))
    if (!t) return lit(n)
    if (named) pUsed.add(n)
    return `[${t.name},${lit(n)}]`
  }
  // A value that is not JSON (undefined, a function, a number that is not
  // finite) is refused rather than written.
  const json = (v, k) => { let t; try { t = JSON.stringify(v) } catch {} if (t === undefined || JSON.stringify(JSON.parse(t)) !== t || /\bnull\b/.test(t) !== JSON.stringify(v, (_, x) => typeof x === 'number' && !Number.isFinite(x) ? 'x' : x).includes('null')) no(k + ' of a value JSON does not hold') }
  // A default to fill: a primitive on a property, under useDefaults.
  const defaultOf = (p, df, name) => {
    if (!useDefaults || !isObj(p) || p.default === undefined) return
    if (!prim(p.default)) no('a default that is not a primitive')
    if (ids.has(p)) no('a default on a schema of the set')
    df.push(lit(name), lit(p.default))
  }
  // Where the Validator fills a default that is not followed here (under
  // allOf, a reference, or the keywords that enumerate), the default is
  // refused under useDefaults rather than left unfilled. Under anyOf, oneOf
  // and not the Validator fills nothing, and neither does this form.
  const noFill = (n, k) => { if (useDefaults && hasDefault(n)) no('a default under ' + k) }
  // A reference within the document: a JSON pointer from its root. The
  // target is one node of the table T, written once, so a cycle is a
  // reference to an index.
  const ref = (r) => {
    if (typeof r !== 'string') no('a $ref that is not a string')
    // Another schema of the set, by its $id (relative to this one's), and a
    // pointer into it.
    let root = curRoot; let doc = cur
    if (r[0] !== '#') {
      const u = ABS(r, idOf(schemas[cur]) || 'ata:/')
      const j = u === null ? undefined : byId.get(u.replace(/#.*$/, ''))
      if (j === undefined) no('a $ref that is not a pointer into the document or to a schema of the set by $id (' + String(r).slice(0, 60) + ')')
      if (refused.has(j)) no(`reaches schema ${j}, which is refused (${refused.get(j)})`)
      root = roots[j]; doc = j; r = u.includes('#') ? u.slice(u.indexOf('#')) : '#'
      if (r !== '#' && !r.startsWith('#/')) no('a $ref to an anchor of another schema (' + String(r).slice(0, 60) + ')')
    }
    if (r !== '#' && !r.startsWith('#/')) no('a $ref that is not a pointer into the document (' + String(r).slice(0, 60) + ')')
    let t = root
    // Decoded whole, then split, as lib/engine-shared.js reads it. What that
    // reads beyond an own member (an index written `00`) is refused here.
    let path
    try { path = decodeURIComponent(r) } catch { no('a $ref with a malformed pointer') }
    for (const raw of path.split('/').slice(1)) {
      let seg = raw.replace(/~1/g, '/').replace(/~0/g, '~')
      // The front end's normalization moves an earlier dialect's
      // definitions to $defs and leaves the references as they were written.
      if (seg === 'definitions' && t !== null && typeof t === 'object' && !Object.hasOwn(t, seg) && Object.hasOwn(t, '$defs') && root !== schemas[doc]) seg = '$defs'
      if (t === null || typeof t !== 'object' || !Object.hasOwn(t, seg)) no('a $ref to nothing: ' + r.slice(0, 60))
      t = t[seg]
    }
    if (t !== true && t !== false && !isObj(t)) no('a $ref to a value that is not a schema')
    noFill(t, '$ref')
    flag.__c19 = true
    let k = table.get(t)
    // The target is written with its own document as the one its references
    // read; a reference into another document of the set needs the table.
    const inDoc = (f) => { const a = curRoot; const b = cur; curRoot = root; cur = doc; try { return f() } finally { curRoot = a; cur = b } }
    if (tbl) {
      // A slot of its own, [19, the target's entry], filled once the target
      // is written, so a cycle reads the slot.
      if (k === undefined) { k = N.length; N.push(null); table.set(t, k); N[k] = `[19,${inDoc(() => node(t, true))[1]}]` }
      return [String(k), String(k)]
    }
    if (k === undefined) {
      k = table.size; table.set(t, k)
      const text = inDoc(() => node(t, true))[1]
      consts.push(`T[${k}]=${text}`)
    }
    return [`[T,${k}]`, `[T,${k}]`]
  }
  const node = (s, top) => {
    if (!top && ids.has(s)) {
      const i = ids.get(s)
      if (tbl) no('a schema of the set inside another, in the table')
      if (refused.has(i)) no(`reaches schema ${i}, which is refused (${refused.get(i)})`)
      if (!reads.has(cur)) reads.set(cur, new Set())
      reads.get(cur).add(i)
      return ['S' + i, 'S' + i]
    }
    if (s === true) return always()
    if (s === false) no('the schema false')
    if (!isObj(s)) no('a schema that is not an object or true')
    const ks = keys(s)
    if (ks.length === 0) return always()
    // An object of type, properties and required alone: the object node.
    // anyOf alone: its own small node, unless the page has the checks'
    // applicators anyway (anyOfAsCheck), where it is one of them.
    if (!anyOfAsCheck && ks.length === 1 && ks[0] === 'anyOf') {
      if (!Array.isArray(s.anyOf) || !s.anyOf.length) no('anyOf')
      uses.add('U'); if (tbl) flag.__xu = true
      return nboth(s.anyOf.map((b) => node(b)), (l) => `U([${l.join(',')}])`, (l) => `[-3,[${l.join(',')}]]`)
    }
    // Closed, it is the object node only in the order type, properties,
    // required, additionalProperties false; any other order is a node of checks.
    const objOrder = ks.map((k) => k[0] === 't' ? 't' : k[0] === 'p' ? 'p' : k[0] === 'r' ? 'r' : 'c').join('')
    if ((ks.includes('properties') || ks.includes('required')) && ks.every((k) => k === 'properties' || k === 'required' || (k === 'type' && s.type === 'object') || (k === 'additionalProperties' && s[k] === false)) && (!objOrder.includes('c') || ((objOrder === 'tprc' || objOrder === 'tpc') && isObj(s.properties)))) {
      let order = ''; let names = []; let kids = []; let req; const df = []
      for (const k of ks) {
        const n = s[k]
        if (k === 'type') order += 't'
        else if (k === 'additionalProperties') order += 'c'
        else if (k === 'properties') {
          if (!isObj(n)) no('properties')
          names = Object.keys(n)
          kids = names.map((p) => {
            if (p === '__proto__') no('a property named __proto__')
            if (/[~/]/.test(p)) flag.__es = true
            defaultOf(n[p], df, p)
            return node(n[p])
          })
          order += 'p'
        } else {
          if (!Array.isArray(n) || !n.every((x) => typeof x === 'string')) no('required')
          if (n.length) { req = n; order += 'r' }
        }
      }
      let r = '0'
      if (req) { const pos = req.map((x) => names.indexOf(x)); r = names.length < 31 && pos.every((i, x) => i >= 0 && (x === 0 || i > pos[x - 1])) ? String(pos.reduce((m, i) => m | 1 << i, 0)) : lit(req) }
      // The properties as an object literal where its key order is the
      // schema's (no name that is an array index); a list otherwise.
      const plain = !nms && !tree && names.every((p) => !/^(?:0|[1-9]\d*)$/.test(p))
      const key = (p) => /^[A-Za-z_$][\w$]*$/.test(p) ? p : lit(p)
      if (nms && names.some((p) => KI.has(p))) flag.__st = true
      const plist = (l) => `[${names.map((p, i) => pname(p) + ',' + l[i]).join(',')}]`
      if (order.includes('c')) {
        // Closed: the object node in the order type, properties, required,
        // additionalProperties false, which C writes; any other order of
        // these keywords is a node of checks.
        if (order === 'tpc') order = 'tprc'
        flag.__cl = true
        if (!df.length && (plain || nms)) { uses.add('C'); if (tbl) flag.__xc = true; if (!plain) flag.__pa = true; if (r[0] === '[') flag.__rn = true; const kp = (p) => /^[A-Za-z_$][\w$]*$/.test(p) ? p : lit(p); const props = (l) => plain ? `{${names.map((p, i) => kp(p) + ':' + l[i]).join(',')}}` : plist(l); const rr = r === String(2 ** names.length - 1) || (r === '0' && !names.length) ? '' : ',' + r; return nboth(kids, (l) => `C(${props(l)}${rr})`, (l) => `[-1,${props(l)}${rr}]`) }
      }
      uses.add('O'); flag.__ob = true; if (tbl) flag.__xo = true; if (df.length) flag.__df = true; if (!plain) flag.__pa = true; if (r[0] === '[') flag.__rn = true
      const fixed = order === 'tpr' || (order === 'tp' && r === '0')
      if (!fixed && order !== 'tprc') flag.__or = true
      const objectArgs = (l) => {
        const a = [plain ? `{${names.map((p, i) => key(p) + ':' + l[i]).join(',')}}` : plist(l), r, df.length ? `[${df.join(',')}]` : '0', lit(order)]
        if (fixed) a.pop()
        while (a[a.length - 1] === '0') a.pop()
        return a.join(',')
      }
      return nboth(kids, (l) => `O(${objectArgs(l)})`, (l) => `[-2,${objectArgs(l)}]`)
    }
    // Anything else: a node of checks in the schema's order.
    const c = []; const em = []; let any = false; const df = []
    const objectKeys = ks.some((k) => OBJECT_CODE[k] !== undefined)
    if (objectKeys && s.errorMessage !== undefined) no('errorMessage beside object keywords')
    const one = (t) => [t, t]
    const list = (n, k) => { if (!Array.isArray(n) || !n.length) no(k); if (k === 'allOf') noFill(n, k); return n.map((b) => node(b)) }
    for (const k of ks) {
      if (k === 'errorMessage') continue
      const n = s[k]
      const code = CODE[k] ?? OBJECT_CODE[k]
      if (code === undefined) no('keyword ' + k)
      let operand
      if (k === 'type') operand = one(typeOf(n))
      else if (k === 'minLength' || k === 'maxLength' || k === 'maxItems' || k === 'minItems') operand = count(n) ? one(String(n)) : no(k)
      else if (k === 'pattern') operand = one(ptext(n))
      else if (k === 'format') {
        if (typeof n !== 'string') no('format')
        // A format the engine does not know asserts nothing, as there.
        if (LEAVES.format.prepare(n) === null) continue
        // `url` in fewer bytes and more time, only where asked.
        let fn = n === 'url' && opts.smallFormats === true ? 'nUrl' : OWN_FORMAT[n]
        if (fn) uses.add(fn)
        else {
          const base = 'fmt_' + n.replace(/-/g, '_')
          fn = KERNEL_NAMES.has(base + '_s') ? base + '_s' : KERNEL_NAMES.has(base) ? base : no('format ' + n)
          formats.add(fn)
        }
        const t = `[${fnName(fn)},${lit(n)}]`
        operand = out(t, t)
      } else if (k === 'if') { noFill(n, k); node(n); continue } else if (k === 'then' || k === 'else') {
        // At its own place, after the condition, which is read again here.
        if (!ks.includes('if')) continue
        noFill(n, k)
        operand = both([node(s.if), node(n)], (l) => `[${l.join(',')}]`)
      } else if (k === 'uniqueItems') {
        if (n === false) continue
        if (n !== true) no(k)
        formats.add('dupPair'); operand = one(fnName('dupPair'))
      } else if (k === 'minProperties' || k === 'maxProperties') operand = count(n) ? one(String(n)) : no(k)
      else if (k === 'minimum' || k === 'maximum' || k === 'exclusiveMinimum' || k === 'exclusiveMaximum') operand = typeof n === 'number' && Number.isFinite(n) ? one(lit(n)) : no(k)
      else if (k === 'multipleOf') operand = typeof n === 'number' && n > 0 && Number.isFinite(n) ? one(lit(n)) : no(k)
      else if (k === 'enum') { if (!Array.isArray(n)) no('enum'); if (!n.every(prim)) { json(n, k); flag.__eq = true } operand = out(lit(n), lit(n)) }
      else if (k === 'const') { if (!prim(n)) { json(n, k); flag.__eq = true } operand = out(lit(n), lit(n)) }
      else if (k === 'items') { if (Array.isArray(n)) no('items as a list'); operand = node(n) }
      else if (k === 'not') operand = node(n)
      else if (k === 'allOf' || k === 'anyOf' || k === 'oneOf') { const l = list(n, k); operand = both(l, (x) => `[${x.join(',')}]`) }
      else if (k === '$ref') operand = ref(n)
      else if (k === 'properties') {
        if (!isObj(n)) no('properties')
        const names = Object.keys(n)
        const kids = names.map((p) => { if (p === '__proto__') no('a property named __proto__'); defaultOf(n[p], df, p); return node(n[p]) })
        // An object literal where its key order is the schema's (no name
        // that is an array index); a list otherwise.
        const plain = !nms && !tree && names.every((p) => !/^(?:0|[1-9]\d*)$/.test(p))
        if (nms && names.some((p) => KI.has(p))) flag.__st = true
        const key = (p) => /^[A-Za-z_$][\w$]*$/.test(p) ? p : lit(p)
        operand = both(kids, (l) => plain ? `{${names.map((p, i) => key(p) + ':' + l[i]).join(',')}}` : `[${names.map((p, i) => pname(p) + ',' + l[i]).join(',')}]`)
      } else if (k === 'required') {
        if (!Array.isArray(n) || !n.every((x) => typeof x === 'string')) no('required')
        if (!n.length) continue
        // As a number, which of the properties are required, where they are
        // the properties' own in their order.
        const names = ks.includes('properties') && isObj(s.properties) ? Object.keys(s.properties) : null
        const pos = names ? n.map((x) => names.indexOf(x)) : null
        operand = one(names && names.length < 31 && pos.every((i, x) => i >= 0 && (x === 0 || i > pos[x - 1])) ? String(pos.reduce((m, i) => m | 1 << i, 0)) : lit(n))
      } else if (k === 'additionalProperties') {
        if (n === true) continue
        const names = isObj(s.properties) ? Object.keys(s.properties) : []
        const pats = isObj(s.patternProperties) ? Object.keys(s.patternProperties).map(pattern) : []
        if (n !== false) noFill(n, k)
        const kid = n === false ? (tbl ? ['-1', '-1'] : ['0', '0']) : node(n)
        // false beside the node's own properties and no patterns: 0.
        operand = n === false && !pats.length && ks.includes('properties') ? one('0') : both([kid], ([x]) => `[${x},${lit(names)}${pats.length ? ',[' + pats.map(ptext).join(',') + ']' : ''}]`)
      } else if (k === 'patternProperties') {
        if (!isObj(n)) no(k)
        const pats = Object.keys(n)
        const kids = pats.map((p) => { pattern(p); noFill(n[p], k); return node(n[p]) })
        if (!pats.length) continue
        operand = both(kids, (l) => `[${pats.map((p, i) => ptext(p) + ',' + l[i]).join(',')}]`)
      } else if (k === 'propertyNames') { noFill(n, k); operand = node(n) }
      else no('keyword ' + k)
      c.push([code, operand]); if (code) flag['__c' + code] = true; if (k === 'type' && Array.isArray(n)) flag.__tl = true
      const m = messageOf(s.errorMessage, k); em.push(m); if (m !== undefined) any = true
    }
    if (df.length) { c.push([25, one(`[${df.join(',')}]`)]); flag.__c25 = true; flag.__df = true; em.push(undefined) }
    if (!c.length) return always()
    // In the table a node that is a $ref alone is the reference's slot.
    if (tbl && c.length === 1 && c[0][0] === 19 && !any) return c[0][1]
    uses.add('V'); if (any) flag.__em = true
    // The absent entries after the last message are left out. The lookbehind
    // has the pattern start a run of commas once: without it a run inside a
    // message was read again from each of its commas.
    const ems = !any ? '' : em.every((m) => m === em[0]) ? ',' + lit(em[0]) : `,[${em.map((m) => m === undefined ? tree ? 'null' : '' : lit(m)).join(',').replace(/(?<!,),+$/, '')}]`
    return nboth(c.map((x) => x[1]), (l) => `V([${c.map((x, i) => x[0] + ',' + l[i]).join(',')}]${ems})`, (l) => `[${ems ? '-4' + ems + ',' : ''}${c.map((x, i) => x[0] + ',' + l[i]).join(',')}]`)
  }
  const one = (i) => {
    cur = i; reads.set(i, new Set()); curRoot = roots[i]
    if (nestedId(roots[i])) no('a $id inside the schema')
    return node(roots[i], true)
  }
  const pass = () => { table = new Map(); schemas.forEach((s, i) => { consts.length = 0; if (refused.has(i)) return; try { one(i) } catch (e) { if (!(e instanceof Refused)) throw e; refused.set(i, e.message) } }) }
  // Refusals settle first: a schema that reaches a refused one is refused too.
  for (let n = -1; n !== refused.size;) { n = refused.size; counts.clear(); pass() }
  // A cycle of schemas through their variables cannot be written as lines
  // that each read only what is above them.
  const order = []; const state = new Map()
  const visit = (i, path) => {
    if (state.get(i) === 2) return
    if (state.get(i) === 1) { for (const j of path) refused.set(j, 'a cycle of schemas'); return }
    state.set(i, 1)
    for (const j of reads.get(i) || []) if (!refused.has(j)) visit(j, [...path, i])
    state.set(i, 2); order.push(i)
  }
  schemas.forEach((_, i) => { if (!refused.has(i)) visit(i, []) })
  named = new Map()
  // A node written `hoist` times or more is named; so is one whose copies
  // weigh more than `hoistLength` characters past the first (a long node
  // written twice far apart, which gzip's window does not reach).
  const hoistLength = opts.hoistLength || 0
  if (hoist || hoistLength) { let k = 0; for (const [text, n] of counts) if ((hoist && n >= hoist && text.length > 7) || (hoistLength && n > 1 && (n - 1) * text.length >= hoistLength)) named.set(text, 'c' + (k++).toString(36)) }
  const lines = []
  table = new Map()
  consts.length = 0
  N.length = 0; NI.clear()
  for (const i of order) {
    if (refused.has(i)) continue
    const text = one(i)[1]
    // A root that a $ref reaches is its table entry.
    const self = table.get(roots[i])
    if (tree) roots[i] = Number(self === undefined ? text : self)
    lines.push(...consts.splice(0), tbl ? `const S${i}=${run}(T[${self === undefined ? text : self}])` : `const S${i}=${run}(${self === undefined ? text : `T[${self}]`})`)
  }
  // fast: a closed object's verdict in one walk of its own keys (more bytes, a faster accepted call).
  if (opts.fast === true && flag.__cl) flag.__hv = true
  if (flag.__st) { lines.unshift(`W(${lit([...KI.keys()])})`); uses.add('W') }
  if (tbl) { lines.splice(flag.__st ? 1 : 0, 0, `const T=L([${N.join(',')}])`); uses.add('L'); flag.__tb = true; uses.delete('V'); uses.delete('O'); uses.delete('C'); uses.delete('U'); uses.add('V'); if (flag.__xo) uses.add('O'); if (flag.__xc) uses.add('C'); if (flag.__xu) uses.add('U') }
  if (!verdict) uses.add('R')
  // Where the page runs the applicators of a node of checks anyway, an anyOf
  // alone is one of them too, and the anyOf node is not carried.
  if (!anyOfAsCheck && uses.has('U') && ['__c16', '__c18', '__c19', '__c20', '__c26', '__c27', '__c28', '__c29'].some((f) => flag[f])) return nodeChunk(schemas, opts, true)
  if (flag.__c19 && !tbl) lines.unshift('const T=[]')
  // The tables the written schemas use, first: the runner reads them.
  if (pUsed.size) { flag.__pt = true; lines.unshift(...[...pUsed].map((n) => `const ${ptabs.get(n).name}=${ptabs.get(n).expr}`)) }
  if (tree) return { nodes: N.map((x) => JSON.parse(x)), roots, uses: [...uses].filter((n) => /^n[A-Z]/.test(n)), formats: [...formats].sort(), refused }
  return { lines, uses: [...uses].sort(), formats: [...formats].sort(), flags: flag, refused, tables: pUsed.size > 0 }
}

// One schema as a module: `validate(data)` returns { valid, data, errors }
// with the errors described above, `isValid(data)` its verdict. The module
// imports the kernel from `kernel` (written for the module's flags by
// nodesKernel of ./nodes-kernel.mjs) and its format checks from
// ata-validator/kernels.
// Returns { source, flags, uses, formats } or, where the form does not
// cover the schema or an option, { source: null, refused } with the reason.
export function nodeModule (schema, opts = {}) {
  if (opts.tree) return { source: null, refused: 'option tree: nodeChunk alone gives the schemas as data' }
  const r = nodeChunk([schema], opts)
  if (r.refused.has(0)) return { source: null, refused: r.refused.get(0) }
  const kernel = typeof opts.kernel === 'string' ? opts.kernel : 'ata-validator/nodes'
  const head = [`import {${r.uses.join(',')}} from ${lit(kernel)}`]
  const fromKernels = r.tables ? [...r.formats, 'patternTable'].sort() : r.formats
  if (fromKernels.length) head.push(`import {${fromKernels.join(',')}} from "ata-validator/kernels"`)
  // The verdict alone fills the defaults first, as validate() does.
  const ends = opts.only === 'isValid'
    ? `export const isValid=(d)=>${r.flags.__df ? '{S0.d&&S0.d(d);return S0(d)}' : 'S0(d)'}`
    : 'export const validate=S0.validate,isValid=(d)=>validate(d).valid'
  return {
    source: head.join('\n') + '\n' + r.lines.join('\n') + '\n' + ends + '\n',
    flags: r.flags,
    uses: r.uses,
    formats: r.formats,
    refused: null,
  }
}
