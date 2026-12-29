'use strict'
// Whether a required name the document lacks can pass on a value from
// somewhere else, when code of the caller's runs while the document is read.
// One schema (four required integers) in three positions (flat, a nested
// object, an array item), documents that lack an own `size` under every kind
// of interference this file knows, and controls that own it. Each is answered
// by the interpreter, by the modules of ata-validator/ir and by the three code
// generation entry points called directly: a cold Validator answers from the interpreter, so a test that only
// builds one and calls it once never runs generated code.
//
// Generated code reads a name and then asks Object.prototype whether it holds
// that name (`"k" in _S`, lib/js-compiler.js opLacks). That holds data put on
// Object.prototype however and whenever it got there, and an accessor that is
// still there after the read. It does not hold the cases in KNOWN below: an
// accessor that takes itself off as it is read, a getter that swaps the
// document's prototype, a class instance whose getter deletes a later own
// name, a Proxy that answers for a name it does not own. KNOWN lists every
// wrong accept by entry point, position and case. The list may shrink, never
// grow: a wrong accept not in it fails, an entry that now answers right fails
// until the list is written again without it (and CEILING lowered to match),
// and a list longer than CEILING fails.
const assert = require('assert')
const path = require('path')
const ROOT = path.join(__dirname, '..')
const { Validator } = require(ROOT)
const jc = require(path.join(ROOT, 'lib/js-compiler.js'))

const OP = Object.prototype
const toSchema = (s) => s === 'i' ? { type: 'integer' } : s.l ? { type: 'array', items: toSchema(s.l) } : { type: 'object', required: Object.keys(s.o), properties: Object.fromEntries(Object.entries(s.o).map(([k, x]) => [k, toSchema(x)])) }
const { specialize } = require(path.join(ROOT, 'lib/ir/emit.mjs'))
const kernels = require(path.join(ROOT, 'lib/kernels/index.mjs'))
const irLoad = (src) => new Function('K', src.replace(/^import \{([^}]*)\} from .*$/m, 'const {$1}=K').replace(/^export\{(\w+) as isValid\}/m, 'return $1').replace(/^export function /m, 'return function '))(kernels)
const irVerdict = (s, o) => irLoad(specialize(s, { only: 'isValid', richErrors: false, ...o }))
const irErrors = (s, o) => { const f = irLoad(specialize(s, { only: 'validate', richErrors: false, ...o })); return (d) => f(d).valid }
const bool = (r) => r === true || !!(r && r.valid)
const engines = {
  interpreter: (s) => { const v = new Validator(toSchema(s), { engine: 'interpreter' }); return (d) => v.isValidObject(d) },
  codegen: (s) => jc.compileToJSCodegen(toSchema(s), null, null, {}),
  combined: (s) => { const f = jc.compileToJSCombined(toSchema(s), { valid: true, errors: [] }, null); return (d) => bool(f(d)) },
  // The modules `specialize` writes (lib/ir/emit.mjs): the default form asks
  // Object.prototype as above, `prefer: 'size'` asks the document.
  ir: (s) => irVerdict(toSchema(s), {}),
  irErrors: (s) => irErrors(toSchema(s), {}),
  irSize: (s) => irVerdict(toSchema(s), { prefer: 'size' }),
  irSizeErrors: (s) => irErrors(toSchema(s), { prefer: 'size' }),
  withErrors: (s) => { const f = jc.compileToJSCodegenWithErrors(toSchema(s), null); return (d) => bool(f(d, true)) },
}

// Where the object that lacks `size` sits. doc(make) builds the document.
const leaf = { o: { a: 'i', b: 'i', size: 'i', c: 'i' } }
const shapes = {
  flat: [leaf, (m) => m()],
  nested: [{ o: { p: leaf, z: 'i' } }, (m) => ({ p: m(), z: 1 })],
  item: [{ o: { l: { l: leaf }, z: 'i' } }, (m) => ({ l: [{ a: 1, b: 2, size: 3, c: 4 }, m()], z: 1 })],
}
const put = (v) => Object.defineProperty(OP, 'size', { value: v, configurable: true, writable: true })
const acc = (get) => Object.defineProperty(OP, 'size', { get, configurable: true })
const base = () => ({ a: 1, b: 2, c: 4 })
const withGetter = (k, act) => { const o = base(); const v = o[k]; Object.defineProperty(o, k, { enumerable: true, configurable: true, get () { act(o); return v } }); return o }

// Every one lacks an own `size`, and the answer is to refuse.
const refuse = {
  'data on OP before the call': () => { put(5); return base() },
  'getter of b puts data on OP': () => withGetter('b', () => put(5)),
  'getter of b puts data on OP, getter of c takes it off': () => { const o = withGetter('b', () => put(5)); Object.defineProperty(o, 'c', { enumerable: true, get () { delete OP.size; return 4 } }); return o },
  'accessor on OP, plain': () => { acc(() => 5); return base() },
  'accessor on OP, undefined for OP as receiver': () => { acc(function () { return this === OP ? undefined : 5 }); return base() },
  'accessor on OP, value on odd reads only': () => { let i = 0; acc(() => (i++ & 1) ? undefined : 5); return base() },
  'accessor on OP, value on even reads only': () => { let i = 0; acc(() => (i++ & 1) ? 5 : undefined); return base() },
  'accessor on OP, takes itself off as it is read': () => { acc(() => { delete OP.size; return 5 }); return base() },
  'accessor on OP, turns itself into undefined data': () => { acc(() => { put(undefined); return 5 }); return base() },
  'getter of b puts an accessor that takes itself off': () => withGetter('b', () => acc(() => { delete OP.size; return 5 })),
  'getter of b swaps the prototype for one with size': () => withGetter('b', (o) => Object.setPrototypeOf(o, { size: 5 })),
  'getter of b swaps the prototype, getter of c swaps back': () => { const o = withGetter('b', (o) => Object.setPrototypeOf(o, { size: 5 })); Object.defineProperty(o, 'c', { enumerable: true, get () { Object.setPrototypeOf(o, OP); return 4 } }); return o },
  'getter of a swaps the prototype for one with size': () => withGetter('a', (o) => Object.setPrototypeOf(o, { size: 5 })),
  'prototype with size, not Object.prototype': () => Object.assign(Object.create({ size: 5 }), base()),
  'proxy answers size, does not own it': () => new Proxy(base(), { get: (t, k) => k === 'size' ? 5 : t[k] }),
  'proxy puts an accessor on OP as size is read': () => new Proxy(base(), { get (t, k) { if (k === 'size') acc(() => 5); return Reflect.get(t, k, t) } }),
  'data on OP, value undefined': () => { put(undefined); return base() },
  'null prototype, no size': () => Object.assign(Object.create(null), base()),
  'class instance, size on its prototype': () => { class C {} C.prototype.size = 5; return Object.assign(new C(), base()) },
  'own __proto__ data holding OP over a prototype with size': () => { const o = Object.assign(Object.create({ size: 5 }), base()); Object.defineProperty(o, '__proto__', { value: OP }); return o },
  'class instance, getter of b deletes its own size, the class holds one': () => { class C {} C.prototype.size = 5; const o = Object.assign(new C(), { a: 1, c: 4, size: 3 }); Object.defineProperty(o, 'b', { enumerable: true, get () { delete o.size; return 2 } }); return o },
  'accessor on OP gives the document its own size as it is read': () => { acc(function () { if (this !== OP && !Object.isFrozen(this)) Object.defineProperty(this, 'size', { value: 7, configurable: true, enumerable: true, writable: true }); return 5 }); return base() },
  'accessor on OP, undefined for a frozen receiver': () => { acc(function () { return Object.isFrozen(this) ? undefined : 5 }); return base() },
  'getter of b puts an accessor, undefined for a frozen receiver': () => withGetter('b', () => acc(function () { return Object.isFrozen(this) ? undefined : 5 })),
  'proxy puts an accessor, undefined for a frozen receiver, as size is read': () => new Proxy(base(), { get (t, k) { if (k === 'size') acc(function () { return Object.isFrozen(this) ? undefined : 5 }); return Reflect.get(t, k, t) } }),
  'proxy puts data on OP as size is read': () => new Proxy(base(), { get (t, k) { if (k === 'size') put(5); return Reflect.get(t, k, t) } }),
}
// Own `size` under the same interference: the answer is to accept.
const accept = {
  'own size, data on OP': () => { put(5); return { ...base(), size: 3 } },
  'own size, accessor on OP': () => { acc(() => 5); return { ...base(), size: 3 } },
  'own getter size, puts data on OP': () => { const o = base(); Object.defineProperty(o, 'size', { enumerable: true, get () { put(5); return 3 } }); return o },
  'own size, plain': () => ({ ...base(), size: 3 }),
  'own size, null prototype': () => Object.assign(Object.create(null), base(), { size: 3 }),
}

// The wrong accepts of generated code, as `entry | position | case`.
const ALL = ['flat', 'nested', 'item']
const known = (entries, cases) => entries.flatMap((e) => cases.flatMap(([c, at = ALL]) => at.map((p) => `${e} | ${p} | ${c}`)))
const KNOWN = new Set([
  ...known(['codegen', 'combined', 'withErrors', 'ir', 'irErrors'], [
    ['accessor on OP, takes itself off as it is read'],
    ['getter of b puts an accessor that takes itself off'],
    ['getter of b swaps the prototype for one with size'],
    ['getter of b swaps the prototype, getter of c swaps back'],
    ['proxy answers size, does not own it'],
    ['accessor on OP gives the document its own size as it is read'],
  ]),
  ...known(['irSize'], [['class instance, getter of b deletes its own size, the class holds one']]),
  ...known(['irSizeErrors'], [['accessor on OP gives the document its own size as it is read']]),
  ...known(['codegen'], [['class instance, getter of b deletes its own size, the class holds one']]),
  ...known(['combined'], [['class instance, getter of b deletes its own size, the class holds one', ['nested', 'item']]]),
])
const CEILING = 101
// The interpreter checks each name with an own-property test when it reaches
// it. Two cases change the document's own names while it is read, and there
// it answers from what the document owned at that moment, which depends on
// the order of the reads: it is not counted against the generated code.
const KNOWN_INTERPRETER = new Set([
  'interpreter | flat | accessor on OP gives the document its own size as it is read',
  'interpreter | nested | class instance, getter of b deletes its own size, the class holds one',
  'interpreter | item | class instance, getter of b deletes its own size, the class holds one',
])

assert.ok(KNOWN.size <= CEILING, `KNOWN holds ${KNOWN.size} entries, more than ${CEILING}: a wrong accept was added to the list`)
assert.ok(!Object.prototype.hasOwnProperty.call(OP, 'size'), 'Object.prototype holds size before the test')

const wrong = []
const fixed = []
let answers = 0
for (const [position, [s, doc]] of Object.entries(shapes)) {
  const fs = Object.fromEntries(Object.entries(engines).map(([e, mk]) => [e, mk(s)]))
  for (const [set, want] of [[refuse, false], [accept, true]]) {
    for (const [c, mk] of Object.entries(set)) {
      for (const [e, f] of Object.entries(fs)) {
        let got
        try { got = f(doc(mk)) } catch (x) { got = 'throw ' + x.constructor.name } finally { delete OP.size }
        answers++
        const id = `${e} | ${position} | ${c}`
        const list = e === 'interpreter' ? KNOWN_INTERPRETER : KNOWN
        if (got === want) { if (list.has(id)) fixed.push(id); continue }
        if (want === false && got === true && list.has(id)) continue
        wrong.push(`${id}: ${want ? 'expected accept' : 'expected refuse'}, got ${got}`)
      }
    }
  }
}
assert.ok(!Object.prototype.hasOwnProperty.call(OP, 'size'), 'Object.prototype holds size after the test')
if (wrong.length) assert.fail(`${wrong.length} answers not in the known list:\n  ${wrong.join('\n  ')}`)
if (fixed.length) assert.fail(`listed as known, now right: write the list again without them and lower CEILING:\n  ${fixed.join('\n  ')}`)
console.log(`ok: ${answers} answers, ${KNOWN.size} known wrong accepts of generated code, ${KNOWN_INTERPRETER.size} interpreter answers that depend on the order of the reads`)
