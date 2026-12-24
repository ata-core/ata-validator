'use strict'
// Objects JSON text does not make, through every validation entry: a polluted
// Object.prototype or Array.prototype, an own property named __proto__, an
// assigned __proto__, objects with no prototype or another one, class
// instances with accessors on their prototype, and proxies.
//
// The reference is the instance rule, written out below rather than taken
// from an engine: a keyword that looks a property up by name sees every own
// property of the object, enumerable or not; a keyword that enumerates the
// object's keys sees only its own enumerable keys; inherited properties are
// absent. A name is own when Object.hasOwn says so, which for a proxy is what
// its getOwnPropertyDescriptor trap reports. An array's element at an index
// it does not own is absent, read as undefined.
//
// A polluted prototype is put in place after the paths are built and warmed,
// and taken out after each document, before anything else runs.
//
//   node tests/test_object_kinds.js            assert (wrong accepts of every kind, wrong rejects too)
//   node tests/test_object_kinds.js --report   the table: entry by kind, wrong accepts and wrong rejects
//   ATA_ROOT=<dir> node tests/test_object_kinds.js --report   the same against another tree or package

process.env.ATA_NO_SMALL_TWIN = '1'
const path = require('node:path')
const fs = require('node:fs')
const { pathToFileURL } = require('node:url')

const ROOT = process.env.ATA_ROOT ? path.resolve(process.env.ATA_ROOT) : path.join(__dirname, '..')
const REPORT = process.argv.includes('--report')
const NO_EVAL = process.argv.includes('--no-eval')
// --frozen-prototype: Object.prototype frozen before the engines load, as a
// process run with it frozen has it. It cannot be polluted then, so the kinds
// that put a name on it are left out; the rest are held as before.
const FROZEN = process.argv.includes('--frozen-prototype')
if (FROZEN) Object.freeze(Object.prototype)
// Kinds this tree does not hold to the rule are listed in KNOWN below: a proxy
// that answers reads for names it does not own and an array hole read through
// a polluted Array.prototype are counted apart, under their own names, and
// printed as not held, awaiting a ruling.
const exists = (f) => fs.existsSync(path.join(ROOT, f))

if (NO_EVAL) {
  process.env.ATA_NO_NATIVE = '1'
  const RealFunction = Function
  globalThis.eval = () => { throw new EvalError('eval is blocked') }
  Object.defineProperty(globalThis, 'Function', {
    value: new Proxy(RealFunction, {
      construct () { throw new EvalError('new Function is blocked') },
      apply (t, self, args) { if (args.length > 0) throw new EvalError('Function(source) is blocked'); return Reflect.apply(t, self, args) },
    }),
    writable: true,
    configurable: true,
  })
}

const { Validator } = require(ROOT)
const OP = Object.prototype
const AP = Array.prototype
const hasOwn = Object.hasOwn

// ---- the reference ---------------------------------------------------------

const isObj = (d) => typeof d === 'object' && d !== null && !Array.isArray(d)
const sk = (s, k) => (isObj(s) && hasOwn(s, k) ? s[k] : undefined)
function refValid (s, d, root) {
  if (s === true) return true
  if (s === false) return false
  const ref = sk(s, '$ref')
  if (ref !== undefined) { const t = ref.slice('#/$defs/'.length); if (!refValid(root.$defs[t], d, root)) return false }
  // const and enum of primitive values, as the shapes below use them.
  const cst = sk(s, 'const'); if (cst !== undefined && d !== cst) return false
  const en = sk(s, 'enum'); if (en !== undefined && !en.includes(d)) return false
  const type = sk(s, 'type')
  if (type !== undefined) {
    const ts = Array.isArray(type) ? type : [type]
    const ok = ts.some((t) => t === 'object' ? isObj(d) : t === 'array' ? Array.isArray(d) : t === 'integer' ? Number.isInteger(d) : t === 'number' ? typeof d === 'number' && Number.isFinite(d) : t === 'string' ? typeof d === 'string' : t === 'boolean' ? typeof d === 'boolean' : t === 'null' ? d === null : false)
    if (!ok) return false
  }
  // A numeric keyword applies to every number, finite or not; NaN fails each,
  // and a number that is not finite is no multiple.
  if (typeof d === 'number') {
    const n = (k) => sk(s, k)
    if (n('minimum') !== undefined && !(d >= n('minimum'))) return false
    if (n('maximum') !== undefined && !(d <= n('maximum'))) return false
    if (n('exclusiveMinimum') !== undefined && !(d > n('exclusiveMinimum'))) return false
    if (n('exclusiveMaximum') !== undefined && !(d < n('exclusiveMaximum'))) return false
    if (n('multipleOf') !== undefined && !(Number.isFinite(d) && (Number.isInteger(d / n('multipleOf')) || Math.abs(d / n('multipleOf') - Math.round(d / n('multipleOf'))) < 1e-9))) return false
  }
  if (isObj(d)) {
    const present = (k) => hasOwn(d, k) && d[k] !== undefined
    const props = sk(s, 'properties') || {}
    for (const k of Object.keys(props)) if (present(k) && !refValid(props[k], d[k], root)) return false
    const req = sk(s, 'required')
    if (req) for (const k of req) if (!present(k)) return false
    const ap = sk(s, 'additionalProperties')
    if (ap !== undefined) for (const k of Object.keys(d)) if (!hasOwn(props, k) && !refValid(ap, d[k], root)) return false
    const dr = sk(s, 'dependentRequired')
    if (dr) for (const a of Object.keys(dr)) if (present(a)) for (const b of dr[a]) if (!present(b)) return false
    const ds = sk(s, 'dependentSchemas')
    if (ds) for (const a of Object.keys(ds)) if (present(a) && !refValid(ds[a], d, root)) return false
  }
  if (Array.isArray(d)) {
    const items = sk(s, 'items')
    if (items !== undefined) for (let i = 0; i < d.length; i++) if (!refValid(items, hasOwn(d, i) ? d[i] : undefined, root)) return false
  }
  const all = sk(s, 'allOf'); if (all && !all.every((x) => refValid(x, d, root))) return false
  const any = sk(s, 'anyOf'); if (any && !any.some((x) => refValid(x, d, root))) return false
  const one = sk(s, 'oneOf'); if (one && one.filter((x) => refValid(x, d, root)).length !== 1) return false
  const ifs = sk(s, 'if')
  if (ifs !== undefined) {
    const br = refValid(ifs, d, root) ? sk(s, 'then') : sk(s, 'else')
    if (br !== undefined && !refValid(br, d, root)) return false
  }
  return true
}
// Default filling under the same rule: a default goes where the name is not an
// own property or holds undefined. Shapes with defaults reach them through
// properties only.
function refFill (s, d, root) {
  if (!isObj(s)) return
  const ref = sk(s, '$ref'); if (ref !== undefined) refFill(root.$defs[ref.slice(8)], d, root)
  if (!isObj(d)) return
  const props = sk(s, 'properties') || {}
  for (const k of Object.keys(props)) {
    const p = props[k]
    if (isObj(p) && hasOwn(p, 'default') && (!hasOwn(d, k) || d[k] === undefined)) Object.defineProperty(d, k, { value: structuredClone(p.default), writable: true, enumerable: true, configurable: true })
  }
  for (const k of Object.keys(props)) if (hasOwn(d, k)) refFill(props[k], d[k], root)
}
// removeAdditional under the same rule: a closed object reached through
// properties, items, $ref or allOf loses its own enumerable undeclared keys, and
// one in an anyOf or oneOf where every other branch is ruled out by the value's
// type or by a property of its own that differs from the branch's const or enum.
function refRuledOut (s, d, root) {
  if (s === false) return true
  if (!isObj(s)) return false
  const ref = sk(s, '$ref'); if (ref !== undefined && refRuledOut(root.$defs[ref.slice(8)], d, root)) return true
  const all = sk(s, 'allOf'); if (all && all.some((x) => refRuledOut(x, d, root))) return true
  const t = sk(s, 'type')
  if (t !== undefined && ![].concat(t).some((x) => x === (Array.isArray(d) ? 'array' : 'object'))) return true
  if (sk(s, 'const') !== undefined && !(typeof sk(s, 'const') === 'object' && sk(s, 'const') !== null)) return true
  if (Array.isArray(d)) return false
  const props = sk(s, 'properties') || {}
  return Object.keys(props).some((k) => {
    const c = isObj(props[k]) ? (sk(props[k], 'const') !== undefined ? [sk(props[k], 'const')] : sk(props[k], 'enum')) : undefined
    return c !== undefined && !c.some((x) => typeof x === 'object' && x !== null) && hasOwn(d, k) && d[k] !== undefined && !c.includes(d[k])
  })
}
function refRemove (s, d, root) {
  if (!isObj(s)) return
  const ref = sk(s, '$ref'); if (ref !== undefined) refRemove(root.$defs[ref.slice(8)], d, root)
  const all = sk(s, 'allOf'); if (all) for (const x of all) refRemove(x, d, root)
  if (typeof d === 'object' && d !== null) {
    for (const k of ['anyOf', 'oneOf']) {
      const left = (sk(s, k) || []).filter((x) => !refRuledOut(x, d, root))
      if (left.length === 1) refRemove(left[0], d, root)
    }
  }
  if (Array.isArray(d)) { const it = sk(s, 'items'); if (it !== undefined) for (let i = 0; i < d.length; i++) if (hasOwn(d, i)) refRemove(it, d[i], root) }
  if (!isObj(d)) return
  const props = sk(s, 'properties') || {}
  if (sk(s, 'additionalProperties') === false) for (const k of Object.keys(d)) if (!hasOwn(props, k)) delete d[k]
  for (const k of Object.keys(props)) if (hasOwn(d, k)) refRemove(props[k], d[k], root)
}
// Every own property of a document after a call, the way the fill test reads it.
function sig (x) {
  if (typeof x !== 'object' || x === null) return JSON.stringify(x)
  const parts = []
  for (const k of Object.getOwnPropertyNames(x)) {
    if (Array.isArray(x) && k === 'length') continue
    const p = Object.getOwnPropertyDescriptor(x, k)
    parts.push(`${JSON.stringify(k)}${p.enumerable ? '' : '~'}:${p.get ? 'get' : sig(p.value)}`)
  }
  return (Array.isArray(x) ? '[' : '{') + parts.join(',') + (Array.isArray(x) ? ']' : '}')
}

// ---- schemas ---------------------------------------------------------------

const names = (n) => Array.from({ length: n }, (_, i) => 'p' + i)
// The object under test: n required integers and an optional string `opt`.
// how: 'closed' (additionalProperties: false), 'open', 'untyped' (no type, so
// the object check is the keyword's own), 'bare' (required with no property
// schemas), 'defaults' (an optional integer with a default), 'exact' (closed
// with every name required, the exact-keys check: a chain up to eight names,
// a count and a walk above).
function target (n, how) {
  const ks = names(n)
  const s = { type: 'object', properties: { opt: { type: 'string' } }, required: ks.slice() }
  for (const k of ks) s.properties[k] = { type: 'integer' }
  if (how === 'closed' || how === 'exact') s.additionalProperties = false
  if (how === 'exact') delete s.properties.opt
  if (how === 'untyped') delete s.type
  if (how === 'bare') s.properties = {}
  if (how === 'defaults') s.properties.dv = { type: 'integer', default: 7 }
  return s
}
const okTarget = (n) => { const d = {}; for (const k of names(n)) d[k] = 1; return d }
// Positions: how the object under test sits in the document.
const POS = {
  root: { schema: (t) => t, at: (o) => o },
  nested: { schema: (t) => ({ type: 'object', properties: { a: t, b: { type: 'integer' } }, required: ['a', 'b'] }), at: (o) => ({ a: o, b: 1 }) },
  items: { schema: (t) => ({ type: 'array', items: t }), at: (o) => [okTarget(0), o] },
  ref: { schema: (t) => ({ $defs: { t }, type: 'object', properties: { r: { $ref: '#/$defs/t' } }, required: ['r'] }), at: (o) => ({ r: o }) },
  // References the generated verdict writes in place, the way most real
  // schemas reach their objects: one definition from two required names, an
  // allOf around a reference, a definition reached through another, and the
  // nullable form.
  refTwice: { schema: (t) => ({ $defs: { t }, type: 'object', properties: { q: { $ref: '#/$defs/t' }, r: { $ref: '#/$defs/t' } }, required: ['q', 'r'], additionalProperties: false }), at: (o) => ({ q: o, r: o }) },
  refAllOf: { schema: (t) => ({ $defs: { t }, type: 'object', properties: { r: { allOf: [{ $ref: '#/$defs/t' }] } }, required: ['r'] }), at: (o) => ({ r: o }) },
  refChain: { schema: (t) => ({ $defs: { t, u: { type: 'object', properties: { r: { $ref: '#/$defs/t' } }, required: ['r'] } }, type: 'object', properties: { u: { $ref: '#/$defs/u' } }, required: ['u'] }), at: (o) => ({ u: { r: o } }) },
  refNullable: { schema: (t) => ({ $defs: { t }, type: 'object', properties: { r: { anyOf: [{ $ref: '#/$defs/t' }, { type: 'null' }] } }, required: ['r'] }), at: (o) => ({ r: o }) },
  oneOf: { schema: (t) => ({ oneOf: [t, { type: 'string' }] }), at: (o) => o },
  anyOf: { schema: (t) => ({ anyOf: [{ type: 'string' }, t] }), at: (o) => o },
  allOf: { schema: (t) => ({ allOf: [t, { type: 'object' }] }), at: (o) => o },
}
const SHAPES = []
for (const how of ['closed', 'open', 'untyped', 'bare', 'defaults', 'exact']) {
  for (const n of [1, 3, 9, 17]) {
    for (const [pos, P] of Object.entries(POS)) {
      if (how === 'defaults' && !['root', 'nested', 'ref'].includes(pos)) continue
      if (pos.startsWith('ref') && pos !== 'ref' && how !== 'closed' && how !== 'open') continue
      if (how !== 'closed' && how !== 'open' && how !== 'exact' && n === 17) continue
      // items: the first element is a valid object with no required names.
      const t = target(n, how)
      const schema = pos === 'items' ? { type: 'array', items: target(n, how) } : P.schema(t)
      SHAPES.push({ label: `${how} n=${n} ${pos}`, schema, n, pos, at: pos === 'items' ? (o) => [okTarget(n), o] : P.at, ok: () => okTarget(n), probe: ['p0', 'p' + (n - 1), 'opt'], items: pos === 'items', defaults: how === 'defaults' })
    }
  }
}
// Names a keyword reads beside required: dependentRequired, dependentSchemas,
// if/then, and names that collide with a property every plain object has.
const special = (label, schema, ok, probe) => SHAPES.push({ label, schema, n: 0, pos: 'root', at: (o) => o, ok, probe })
special('dependentRequired', { type: 'object', properties: { a: { type: 'integer' }, b: { type: 'integer' } }, dependentRequired: { a: ['b'] } }, () => ({ a: 1, b: 1 }), ['a', 'b'])
special('dependentSchemas', { type: 'object', properties: { a: { type: 'integer' } }, dependentSchemas: { a: { required: ['b'] } } }, () => ({ a: 1, b: 1 }), ['a', 'b'])
special('if-then', { type: 'object', if: { required: ['a'] }, then: { required: ['b'] } }, () => ({ a: 1, b: 1 }), ['a', 'b'])
special('if-then-else typed', { type: 'object', properties: { a: { type: 'integer' }, b: { type: 'integer' }, c: { type: 'integer' } }, if: { required: ['a'] }, then: { required: ['b'] }, else: { required: ['c'] } }, () => ({ a: 1, b: 1 }), ['a', 'b', 'c'])
special('required length', { type: 'object', properties: { length: { type: 'integer' } }, required: ['length'] }, () => ({ length: 1 }), ['length'])
special('required length, closed', { type: 'object', properties: { length: { type: 'integer' }, x: { type: 'integer' } }, required: ['length', 'x'], additionalProperties: false }, () => ({ length: 1, x: 1 }), ['length', 'x'])
special('required built-in names', { type: 'object', properties: { constructor: { type: 'string' }, toString: { type: 'string' }, n: { type: 'integer' } }, required: ['constructor', 'toString', 'n'] }, () => ({ constructor: 'c', toString: 't', n: 1 }), ['n'])
special('required __proto__', { type: 'object', properties: { __proto__: { type: 'object' }, n: { type: 'integer' } }, required: ['__proto__', 'n'] }, () => JSON.parse('{"__proto__":{},"n":1}'), ['n'])
// Bounds with no type beside them, which every number meets, finite or not.
special('untyped bounds', { type: 'object', properties: { n: { minimum: 0, maximum: 10 }, m: { exclusiveMinimum: 0, multipleOf: 2 } }, required: ['n'] }, () => ({ n: 5, m: 4 }), ['n', 'm'])
special('untyped required only', { required: ['a', 'b'] }, () => ({ a: 1, b: 1 }), ['a', 'b'])
special('many properties, closed', (() => { const s = { type: 'object', properties: {}, required: ['k0'], additionalProperties: false }; for (let i = 0; i < 40; i++) s.properties['k' + i] = { type: 'integer' }; return s })(), () => ({ k0: 1, k5: 1 }), ['k0', 'k1'])
special('many properties with defaults', (() => { const s = { type: 'object', properties: {}, required: ['k0'] }; for (let i = 0; i < 30; i++) s.properties['k' + i] = { type: 'integer', default: i }; return s })(), () => ({ k0: 1 }), ['k0', 'k1'])
SHAPES[SHAPES.length - 1].defaults = true
// A oneOf told apart by a tag every branch requires (taggedBranches in
// lib/js-compiler.js): the verdict runs the branch the tag names. The tag on
// Object.prototype only, in an own __proto__, or naming no branch is a
// rejection; a tag held by a branch's enum picks that branch.
const tagged = (pos) => {
  const br = (tag, req) => ({ type: 'object', properties: { kind: typeof tag === 'string' ? { type: 'string', const: tag } : { enum: tag }, p0: { type: 'integer' }, p1: { type: 'integer' } }, required: ['kind', req] })
  const t = { oneOf: [br('a', 'p0'), br(['b', 'd'], 'p1'), br('c', 'p0')] }
  const P = POS[pos]
  const schema = pos === 'items' ? { type: 'array', items: t } : P.schema(t)
  const at = pos === 'items' ? (o) => [{ kind: 'a', p0: 1 }, o] : P.at
  SHAPES.push({ label: `tagged oneOf ${pos}`, schema, n: 0, pos, at, ok: () => ({ kind: 'b', p0: 1, p1: 1 }), probe: ['kind', 'p1', 'opt'], items: pos === 'items',
    extra: (add) => {
      for (const how of ['data', 'hidden', 'getter', 'getter by receiver']) add(`tag on Object.prototype only (${how}), a tag a branch names`, () => at({ p0: 1, p1: 1 }), ['OP', 'kind', how, 'b'])
      add('tag in an own __proto__ only', () => at(jsonWithProto({ p0: 1, p1: 1 }, { kind: 'b' })))
      add('tag in an own __proto__, own tag too', () => at(jsonWithProto({ kind: 'd', p0: 1, p1: 1 }, { kind: 'a' })))
      add('tag naming no branch', () => at({ kind: 'z', p0: 1, p1: 1 }))
      add('tag of a branch it fails', () => at({ kind: 'a', p1: 1 }))
      add('tag from a branch enum', () => at({ kind: 'd', p1: 1 }))
      add('tag held undefined', () => at({ kind: undefined, p0: 1, p1: 1 }))
      add('tag not a string', () => at({ kind: 1, p0: 1, p1: 1 }))
      add('tag by an own getter', () => at(Object.defineProperty({ p0: 1, p1: 1 }, 'kind', { get: () => 'c', enumerable: true })))
    } })
}
for (const pos of ['root', 'nested', 'items', 'ref']) tagged(pos)

// ---- kinds -----------------------------------------------------------------
// A kind: (shape) => list of cases { kind, make: () => document, pollute }.
// pollute: [where, key, how, value]; how is 'data' (enumerable), 'hidden'
// (non-enumerable) or 'getter'.
const without = (o, k) => { const d = { ...o }; delete d[k]; return d }
// JSON.parse of the object's text with "__proto__" written first: an own data
// property named __proto__, the prototype left as Object.prototype.
const jsonWithProto = (o, v) => { const rest = JSON.stringify(o).slice(1); return JSON.parse('{"__proto__":' + JSON.stringify(v) + (rest === '}' ? '' : ',') + rest) }
function casesFor (shape) {
  const { at, ok } = shape
  const first = shape.probe[0]
  const out = []
  const add = (kind, make, pollute) => out.push({ kind, make, pollute })
  add('plain valid', () => at(ok()))
  add('plain missing', () => at(without(ok(), first)))
  // Polluted Object.prototype: the document lacks the name, the prototype has
  // it, with a value the property accepts and with one it refuses.
  for (const k of shape.probe) {
    for (const how of ['data', 'hidden', 'getter', 'getter by receiver']) {
      add(`polluted Object.prototype (${how}), value it accepts`, () => at(without(ok(), k)), ['OP', k, how, k === 'opt' ? 's' : 1])
      add(`polluted Object.prototype (${how}), value it refuses`, () => at(without(ok(), k)), ['OP', k, how, k === 'opt' ? 1 : 'x'])
    }
  }
  add('polluted Object.prototype, extra enumerable name', () => at(ok()), ['OP', 'zz', 'data', 1])
  add('polluted Object.prototype, length (hidden)', () => at(ok()), ['OP', 'length', 'hidden', 5])
  add('polluted Array.prototype, extra enumerable name', () => at(ok()), ['AP', 'zz', 'data', 1])
  if (shape.items) {
    // A hole in the array of objects; the prototype answers for the index.
    add('polluted Array.prototype index, array hole', () => { const a = at(ok()); delete a[1]; return a }, ['AP', '1', 'data', ok()])
    add('proxy over the array', () => new Proxy(at(ok()), {}))
    add('proxy over the array, missing', () => new Proxy(at(without(ok(), first)), {}))
  }
  // Own __proto__.
  add('own __proto__ from JSON.parse, name inside it', () => at(jsonWithProto(without(ok(), first), { [first]: 1 })))
  add('own __proto__ from JSON.parse, valid otherwise', () => at(jsonWithProto(ok(), { x: 1 })))
  add('own __proto__ from JSON.parse, polluted name', () => at(jsonWithProto(without(ok(), first), {})), ['OP', first, 'data', 1])
  add('own __proto__ by defineProperty, prototype with the name', () => at(Object.defineProperty(Object.assign(Object.create({ [first]: 1 }), without(ok(), first)), '__proto__', { value: OP })))
  add('own __proto__ by defineProperty, enumerable, valid otherwise', () => at(Object.defineProperty(ok(), '__proto__', { value: OP, enumerable: true, configurable: true, writable: true })))
  add('own __proto__ by defineProperty, hidden, valid otherwise', () => at(Object.defineProperty(ok(), '__proto__', { value: OP })))
  add('__proto__ assigned, prototype with the name', () => { const d = without(ok(), first); d.__proto__ = { [first]: 1 }; return at(d) })
  add('__proto__ assigned null, valid', () => { const d = ok(); d.__proto__ = null; return at(d) })
  // Prototypes.
  add('null prototype, valid', () => at(Object.assign(Object.create(null), ok())))
  add('null prototype, missing', () => at(Object.assign(Object.create(null), without(ok(), first))))
  add('Object.create(prototype with the name)', () => at(Object.assign(Object.create({ [first]: 1 }), without(ok(), first))))
  add('Object.create(prototype with every name)', () => at(Object.create(ok())))
  add('class instance, valid', () => at(Object.assign(new (class A {})(), ok())))
  add('class instance, accessor on its prototype', () => { class B { get [first] () { return 1 } } return at(Object.assign(new B(), without(ok(), first))) })
  // Proxies.
  add('proxy, transparent, valid', () => at(new Proxy(ok(), {})))
  add('proxy, transparent, missing', () => at(new Proxy(without(ok(), first), {})))
  add('proxy answering reads for names it does not own', () => { const v = ok(); return at(new Proxy({}, { get: (t, k) => v[k] })) })
  add('proxy answering a read for one name it does not own', () => { const v = ok(); return at(new Proxy(without(v, first), { get: (t, k) => k === first ? v[k] : t[k] })) })
  add('proxy hiding its names from ownKeys, extra name', () => { const v = ok(); v.zz = 1; return at(new Proxy(v, { ownKeys: () => Object.keys(v).filter((k) => k !== 'zz') })) })
  // Numbers that are not finite in place of each probed value; NaN is
  // reachable in process only.
  for (const k of shape.probe) for (const [name, x] of [['-Infinity', -Infinity], ['Infinity', Infinity], ['NaN', NaN]]) add(`non-finite number (${name})`, () => at({ ...ok(), [k]: x }))
  // Last: the path answers plain documents as before, after every polluted call.
  if (shape.extra) shape.extra(add)
  add('after pollution, plain valid', () => at(ok()))
  add('after pollution, plain missing', () => at(without(ok(), first)))
  return out
}
// Kinds not held to the rule, counted and printed apart. A proxy that answers
// reads for names it does not own is found only by an own-property test at
// every name, and an array hole read through a polluted Array.prototype only
// by one at every element; both wait for a ruling on what exactness may cost.
// An own data property named __proto__ holding Object.prototype, put there
// with defineProperty over a prototype that carries the names, is held: every
// path reads the prototype with Object.getPrototypeOf, which sees through it.
const KNOWN = new Set(['proxy answering reads for names it does not own', 'proxy answering a read for one name it does not own', 'polluted Array.prototype index, array hole'])
// A default written where the prototype holds an accessor of that name with
// no setter: the engines assign, which throws or is refused, where the rule
// would write an own property. Counted apart; never a wrong accept.
const knownFill = (shape, kind, what) => shape.defaults && what !== 'wa' && (kind.includes('(getter') || kind === 'class instance, accessor on its prototype')
// The kinds a JSON text can make (JSON.parse with no reviver).
const FROM_JSON = new Set(['plain valid', 'plain missing', 'non-finite number (-Infinity)', 'non-finite number (Infinity)', 'own __proto__ from JSON.parse, name inside it', 'own __proto__ from JSON.parse, valid otherwise'])

function pollute (p) {
  const [where, key, how, value] = p
  const T = where === 'OP' ? OP : AP
  // 'getter by receiver': undefined when asked of the prototype itself, the
  // value for anything that inherits it.
  const desc = how === 'getter' ? { get: () => value, configurable: true, enumerable: false } : how === 'getter by receiver' ? { get () { return this === T ? undefined : value }, configurable: true, enumerable: false } : { value, writable: true, configurable: true, enumerable: how === 'data' }
  Object.defineProperty(T, key, desc)
  return () => { delete T[key] }
}

// ---- entries ---------------------------------------------------------------

async function entries () {
  const out = {}
  const add = (name, mk) => { out[name] = mk }
  const fills = new Set()
  const removes = new Set()
  add('Validator', (s) => { const v = new Validator(s); return { isValid: (d) => v.isValidObject(d), validate: (d) => v.validate(d).valid, parse: (d) => { try { v.parse(d); return true } catch (e) { if (/not available/.test(String(e && e.message))) return null; if (e && Array.isArray(e.errors)) return false; throw e } }, standard: v['~standard'] ? (d) => !v['~standard'].validate(d).issues : undefined } })
  add('Validator warm', (s) => { const v = new Validator(s); for (let i = 0; i < 120; i++) v.isValidObject(i % 2 ? {} : []); return { isValid: (d) => v.isValidObject(d), validate: (d) => v.validate(d).valid } })
  add('Validator removeAdditional', (s) => { const v = new Validator(s, { removeAdditional: true }); return { isValid: (d) => v.isValidObject(d) } }); removes.add('Validator removeAdditional')
  add('Validator useDefaults', (s) => { const v = new Validator(s, { useDefaults: true }); return { isValid: (d) => v.isValidObject(d), validate: (d) => v.validate(d).valid } }); fills.add('Validator useDefaults')
  add('Validator interpreter', (s) => { const v = new Validator(s, { engine: 'interpreter' }); return { isValid: (d) => v.isValidObject(d), validate: (d) => v.validate(d).valid } })
  const imp = (f) => import(pathToFileURL(path.join(ROOT, f)).href)
  for (const f of ['index.v2.browser.mjs', 'index.v2.full.mjs', 'index.v2.edge.mjs', 'index.edge.mjs', 'lite.mjs']) {
    if (!exists(f)) continue
    let M
    try { M = await imp(f) } catch (e) { if (NO_EVAL) continue; throw e }
    if (!M.Validator) continue
    add(f, (s) => { let v; try { v = new M.Validator(s); v.isValidObject(null) } catch (e) { if (/^ata2:/.test(String(e && e.message))) return null; throw e } return { isValid: (d) => v.isValidObject(d), validate: (d) => v.validate(d).valid, standard: v['~standard'] ? (d) => !v['~standard'].validate(d).issues : undefined } })
  }
  if (exists('lib/core/table/entry.mjs')) {
    const { Validator } = await imp('lib/core/table/entry.mjs'); const { PIECE } = await imp('tests/_table_pieces.mjs')
    Validator.use(...Object.values(PIECE))
    add('lib/core/table', (s) => { let v; try { v = new Validator(s); v.isValidObject(null) } catch (e) { if (/^ata2:/.test(String(e && e.message))) return null; throw e } return { isValid: (d) => v.isValidObject(d), validate: (d) => v.validate(d).valid, standard: (d) => !v['~standard'].validate(d).issues } })
  }
  const compat = require(path.join(ROOT, 'compat.js'))
  const Ajvish = compat.default || compat.Ajv || compat
  if (typeof Ajvish === 'function') add('compat', (s) => { const a = new Ajvish({ allErrors: false }); const f = a.compile(s); return { validate: (d) => f(d) } })
  if (!NO_EVAL) {
    const { toStandaloneModule } = require(path.join(ROOT, 'lib/aot'))
    const jc = require(path.join(ROOT, 'lib/js-compiler'))
    const Module = require('node:module')
    let seq = 0
    const loadCjs = (src) => { const m = new Module('kinds-' + seq); m.filename = path.join(ROOT, `kinds-module-${seq++}.cjs`); m.paths = Module._nodeModulePaths(ROOT); m._compile(src, m.filename); return m.exports }
    for (const eng of jc.setTargetEngine ? ['v8', 'jsc', 'jsc-aot'] : ['v8']) {
      add('module, ' + eng, (s) => {
        const prev = jc.setTargetEngine ? jc.setTargetEngine(eng) : null
        let src
        try { src = toStandaloneModule(new Validator(structuredClone(s)), { format: 'cjs' }) } finally { if (jc.setTargetEngine) jc.setTargetEngine(prev) }
        if (!src) return null
        const m = loadCjs(src)
        return { isValid: (d) => m.isValid(d), validate: (d) => m.validate(d).valid }
      })
    }
    if (exists('scripts/gate.js')) {
      const gate = require(path.join(ROOT, 'scripts/gate.js'))
      await gate.loadIr()
      for (const [name, P] of Object.entries(gate.PATHS)) {
        add('gate: ' + name, async (s) => { const p = P.async ? await P.build(s) : P.build(s); if (p === null) return null; return { isValid: (d) => p.isValid(d), validate: (d) => { const r = p.validate(d); return typeof r === 'boolean' ? r : r.valid } } })
        if (P.ref && P.ref.useDefaults && P.fills !== false) fills.add('gate: ' + name)
      }
      out._cleanup = gate.cleanup
    }
    // The page modules lib/ir writes, in the forms the gate does not build.
    if (exists('lib/ir/emit.mjs')) {
      const { specialize, functionBody } = await imp('lib/ir/emit.mjs')
      const K = await imp('lib/kernels/index.mjs')
      const cloneExprFor = exists('lib/clone-emit.js') ? require(path.join(ROOT, 'lib/clone-emit.js')).cloneExprFor : null
      const mod = (src) => new Function('K', functionBody(src))(K)
      const irTry = (f) => (s) => { try { return f(s) } catch (e) { if (e && /^ir:/.test(String(e.message))) return null; throw e } }
      if (cloneExprFor) add('ir module, parse', irTry((s) => { const m = mod(specialize(s, { parse: true, cloneSource: cloneExprFor, useDefaults: false })); return { parse: (d) => { try { m.parse(d); return true } catch (e) { if (e && e.name === 'AtaValidationError') return false; throw e } } } }))
      add('ir module, only isValid', irTry((s) => { const m = mod(specialize(s, { richErrors: false, smallFormats: true, useDefaults: false, only: 'isValid' })); return { isValid: (d) => m.isValid(d) } }))
      add('ir module, only validate', irTry((s) => { const m = mod(specialize(s, { richErrors: false, smallFormats: true, useDefaults: false, only: 'validate' })); return { validate: (d) => m.validate(d).valid } }))
      add('ir module, fields', irTry((s) => { const m = mod(specialize(s, { richErrors: false, smallFormats: true, useDefaults: false, fields: ['instancePath', 'message'] })); return { isValid: (d) => m.isValid(d), validate: (d) => m.validate(d).valid } }))
      add('ir module, errorMessage', irTry((s) => { const m = mod(specialize({ ...s, errorMessage: 'bad' }, { richErrors: false, smallFormats: true, useDefaults: false })); return { isValid: (d) => m.isValid(d), validate: (d) => m.validate(d).valid } }))
      add('ir module, verdict, defaults', irTry((s) => { const m = mod(specialize(s, { verdict: true, useDefaults: true })); return { isValid: (d) => m.isValid(d), validate: (d) => m.validate(d).valid } })); fills.add('ir module, verdict, defaults')
    }
  }
  // A 1.x tree fills defaults unless told not to.
  if (/^1\./.test(require(path.join(ROOT, 'package.json')).version)) for (const e of ['Validator', 'Validator warm', 'Validator removeAdditional', 'Validator interpreter', 'index.edge.mjs', 'lite.mjs']) fills.add(e)
  // KINDS_ONLY=<regex>: only the entries whose name matches, for working on one.
  if (process.env.KINDS_ONLY) for (const k of Object.keys(out)) if (!k.startsWith('_') && !new RegExp(process.env.KINDS_ONLY).test(k)) delete out[k]
  out._fills = fills
  out._removes = removes
  return out
}

// ---- run -------------------------------------------------------------------

async function main () {
  const E = await entries()
  const cleanup = E._cleanup; delete E._cleanup
  const FILLS = E._fills; delete E._fills
  const REMOVES = E._removes; delete E._removes
  let checks = 0; let built = 0
  const builtBy = new Map()
  // table[entry][kind] = { wa, wr, wf, threw, n }
  const table = new Map()
  const first = new Map()
  const knownCount = new Map()
  const bump = (e, kind, what, note, shape) => {
    if (shape && knownFill(shape, kind, what)) { const k = `${kind} beside a default`; knownCount.set(k, (knownCount.get(k) || 0) + 1); return }
    if (!table.has(e)) table.set(e, new Map())
    const t = table.get(e)
    if (!t.has(kind)) t.set(kind, { wa: 0, wr: 0, wf: 0, threw: 0 })
    t.get(kind)[what]++
    const fk = `${e} | ${kind} | ${what}`
    if (!first.has(fk)) first.set(fk, note)
  }
  for (const shape of SHAPES) {
    const cases = casesFor(shape)
    for (const [ename, mk] of Object.entries(E)) {
      let p
      try { p = await mk(structuredClone(shape.schema)) } catch (e) { if (REPORT) console.log(`build threw: ${ename} | ${shape.label}: ${String(e.message).slice(0, 100)}`); continue }
      if (!p) continue
      built++; builtBy.set(ename, (builtBy.get(ename) || 0) + 1)
      const fillsHere = FILLS.has(ename) && shape.defaults
      const removesHere = REMOVES.has(ename)
      const methods = Object.entries(p).filter(([, f]) => typeof f === 'function')
      // Warm each method on a valid and a rejected plain document before any
      // prototype changes, so the error paths built on first use are built.
      for (const [, f] of methods) for (let r = 0; r < 2; r++) { try { f(shape.at(shape.ok())) } catch {} try { f(shape.at(without(shape.ok(), shape.probe[0]))) } catch {} }
      for (const c of cases) {
        if (FROZEN && c.pollute && c.pollute[0] === 'OP') continue
        // A document whose making assigns a name Object.prototype holds (a
        // shape with `constructor` or `toString`) cannot be made once it is
        // frozen: the assignment throws. Such a case is left out of that run.
        if (FROZEN) { try { c.make() } catch { continue } }
        for (const [m, f] of methods) {
          for (let r = 0; r < 2; r++) {
            const want = c.make()
            const doc = c.make()
            let undo = null
            let got; let wantOk; let wantSig = null; let gotSig = null
            try {
              if (c.pollute) undo = pollute(c.pollute)
              if (fillsHere) refFill(shape.schema, want, shape.schema)
              if (removesHere) refRemove(shape.schema, want, shape.schema)
              wantOk = refValid(shape.schema, ename.endsWith('JSON text') ? JSON.parse(JSON.stringify(want)) : want, shape.schema)
              try { got = f(doc) } catch (e) { got = 'threw: ' + String(e && e.message).slice(0, 80) }
              if (fillsHere && got === true) { wantSig = sig(want); gotSig = sig(doc) }
            } finally { if (undo) undo() }
            if (got === null) continue
            checks++
            const where = `${shape.label} ${m}`
            if (typeof got === 'string') bump(ename, c.kind, 'threw', `${where}: ${got}`, shape)
            else if (got && !wantOk) bump(ename, c.kind, 'wa', where, shape)
            else if (!got && wantOk) bump(ename, c.kind, 'wr', where, shape)
            else if (wantSig !== gotSig) bump(ename, c.kind, 'wf', `${where}: want ${wantSig}, got ${gotSig}`, shape)
          }
        }
      }
    }
  }
  // Optimized code: each entry answers a plain object many times, then
  // Object.prototype is polluted with a name the document lacks. A test the
  // optimizing compiler folds from the prototype's shape must be undone when
  // the shape changes.
  {
    const shape = FROZEN ? null : SHAPES.find((x) => x.label === 'open n=3 nested')
    for (const [ename, mk] of (shape ? Object.entries(E) : [])) {
      let p
      try { p = await mk(structuredClone(shape.schema)) } catch { continue }
      if (!p) continue
      for (const [m, f] of Object.entries(p).filter(([, f]) => typeof f === 'function')) {
        const docs = Array.from({ length: 8 }, () => shape.at(shape.ok()))
        try { for (let i = 0; i < 30000; i++) f(docs[i & 7]) } catch {}
        for (const how of ['data', 'hidden', 'getter', 'getter by receiver']) {
          const undo = pollute(['OP', 'p1', how, 1])
          let got
          try { got = f(shape.at(without(shape.ok(), 'p1'))) } catch (e) { got = 'threw' } finally { undo() }
          checks++
          if (got === true) bump(ename, `optimized, then polluted Object.prototype (${how})`, 'wa', `${shape.label} ${m}`)
        }
      }
    }
  }
  if (cleanup) cleanup()
  // Nothing left behind on the prototypes.
  for (const T of [OP, AP]) for (const k of ['zz', 'p0', 'p1', 'opt', 'length', 'a', 'b', 'c', 'k0', 'k1', 'n', '1']) if (T !== AP || k !== 'length') { if (hasOwn(T, k) && !(T === AP && k === 'length')) { console.error(`FAIL object kinds: ${k} left on a prototype`); process.exit(1) } }
  const wrongAccepts = []; const others = []
  const known = []
  for (const [e, t] of table) for (const [k, c] of t) { if (KNOWN.has(k)) { known.push([e, k, c]); continue } if (c.wa) wrongAccepts.push([e, k, c.wa]); if (c.wr || c.wf || c.threw) others.push([e, k, c]) }
  if (REPORT) {
    console.log(`entries ${Object.keys(E).length}, built ${built}, checks ${checks}`)
    const json = {}
    for (const [e, t] of table) { json[e] = {}; for (const [k, c] of t) json[e][k] = c }
    if (process.env.KINDS_JSON) fs.writeFileSync(process.env.KINDS_JSON, JSON.stringify({ entries: Object.keys(E), built: Object.fromEntries(builtBy), checks, table: json, knownFill: Object.fromEntries(knownCount), fromJson: [...FROM_JSON] }, null, 1))
    for (const [e, t] of [...table].sort()) for (const [k, c] of t) console.log(`  ${e} | ${k} | wrong accepts ${c.wa}, wrong rejects ${c.wr}, wrong fill ${c.wf}, threw ${c.threw}`)
    for (const [k, v] of first) console.log(`  first ${k} | ${v}`)
    return
  }
  const none = Object.keys(E).filter((e) => !builtBy.get(e))
  if (none.length) { console.error(`FAIL object kinds: no schema built on ${none.join(', ')}`); process.exit(1) }
  const bad = wrongAccepts.length + others.length
  if (bad) {
    for (const [k, v] of [...first].filter(([k]) => !KNOWN.has(k.split(' | ')[1])).slice(0, 30)) console.error(`  ${k} | ${v}`)
    console.error(`FAIL object kinds: ${wrongAccepts.reduce((a, x) => a + x[2], 0)} wrong accepts on ${wrongAccepts.length} entry and kind pairs, ${others.length} pairs with wrong rejects, fills or throws, in ${checks} answers`)
    process.exit(1)
  }
  const kc = {}; for (const [, k, c] of known) { kc[k] = (kc[k] || 0) + c.wa + c.wr + c.wf + c.threw }
  for (const [k, c] of knownCount) kc[k] = c
  for (const [k, c] of Object.entries(kc)) console.log(`  not held, awaiting a ruling: ${k}: ${c} answers differ`)
  console.log(`ok object kinds: ${checks} answers across ${Object.keys(E).length} entries (${built} built paths) follow the rule${NO_EVAL ? ' (eval blocked)' : ''}${FROZEN ? ' (Object.prototype frozen)' : ''}`)
  if (!NO_EVAL && !FROZEN) {
    for (const flag of ['--no-eval', '--frozen-prototype']) {
      const r = require('node:child_process').spawnSync(process.execPath, [__filename, flag], { stdio: 'inherit', env: process.env })
      if (r.status !== 0) process.exit(r.status || 1)
    }
  }
}

main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1) })
