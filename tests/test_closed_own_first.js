'use strict'
// Whether a closed object has a key it does not declare is asked in two
// orders: the name first, or whether the object owns it first (exactKeys in
// lib/js-compiler.js, turned round in index.js and lib/v8-forms.js). Same answers on every engine, with a name put on
// Object.prototype, a required name held non-enumerable beside an extra one,
// and an extra key of any kind; and the order is the one the engine is faster
// with: by itself in this process on V8, in a module only under `target: 'node'`.
const assert = require('assert')
const { Validator } = require('..')
const S = (n) => { const ks = Array.from({ length: n }, (_, i) => 'k' + i); return { type: 'object', properties: Object.fromEntries(ks.map((k) => [k, { type: 'integer' }])), required: ks, additionalProperties: false } }
const doc = (n) => Object.fromEntries(Array.from({ length: n }, (_, i) => ['k' + i, i]))
const load = (src) => { const m = { exports: {} }; new Function('module', 'exports', src)(m, m.exports); return m.exports }
const hidden = (n, extra) => { const d = doc(n); Object.defineProperty(d, 'k0', { enumerable: false }); if (extra) d.x = 1; return d }
if (typeof Bun === 'undefined') {
  // The functions of this process, validate()'s form too. First, before the
  // files below load the generator by themselves.
  const seen = []
  const F = Function
  globalThis.Function = new Proxy(F, { construct (t, a) { seen.push(String(a[a.length - 1])); return new t(...a) }, apply (t, th, a) { seen.push(String(a[a.length - 1])); return t(...a) } })
  try { const v = new Validator({ ...S(5), title: 'forms' }); for (let i = 0; i < 300; i++) { v.isValidObject(doc(5)); assert.strictEqual(v.validate(doc(5)).valid, true) } } finally { globalThis.Function = F }
  const walks = seen.flatMap((t) => t.match(/for\(var _k in d\)if\([^)]*\)/g) || [])
  assert(walks.length > 1 && walks.every((w) => w.startsWith('for(var _k in d)if(Object.prototype.hasOwnProperty.call(d,_k)')), walks.join('\n'))
}
const { toStandaloneModule } = require('../lib/aot')
const { setTargetEngine, targetEngine } = require('../lib/js-compiler')
let count = 0
const prev = targetEngine()
const text = {}
for (const n of [1, 3, 8, 9]) {
  const forms = {}
  for (const e of ['v8', 'node', 'jsc', 'jsc-aot']) {
    setTargetEngine(e === 'node' ? 'v8' : e)
    text[e + n] = toStandaloneModule(new Validator(S(n)), { format: 'cjs', target: e === 'node' ? 'node' : undefined })
    forms[e] = load(text[e + n]).isValid
  }
  setTargetEngine(prev)
  const v = new Validator(S(n))
  for (let i = 0; i < 200; i++) v.isValidObject(doc(n))
  forms.process = (d) => v.isValidObject(d)
  const small = new Validator(S(n), { engine: 'interpreter' })
  forms.interpreter = (d) => small.isValidObject(d)
  const check = (d, want, what) => { for (const [f, is] of Object.entries(forms)) { count++; assert.strictEqual(is(d), want, `${f}, ${n} names, ${what}`) } }
  const all = (more) => {
    check(doc(n), true, 'as declared' + more)
    check(Object.fromEntries(Object.entries(doc(n)).reverse()), true, 'another order' + more)
    check({ ...doc(n), x: 1 }, false, 'an extra key' + more)
    check({ x: undefined, ...doc(n) }, false, 'an extra key first, holding undefined' + more)
    check({ ...doc(n), toString: 1 }, false, 'an extra key named as an inherited one' + more)
    check(hidden(n), true, 'a required name non-enumerable' + more)
    check(hidden(n, true), false, 'a required name non-enumerable and an extra key' + more)
  }
  all('')
  // Enumerable, so a for-in meets it in every object.
  Object.prototype.zz = 1
  try { all(', a name on Object.prototype'); check({ ...doc(n), zz: 1 }, false, 'its own key of that name') } finally { delete Object.prototype.zz }
}
const ownFirst = /for\(var _k in d\)if\(_hop\.call\(d,_k\)&&_k!==/
assert(ownFirst.test(text.node8), 'the node target asks who owns the key first')
assert(!ownFirst.test(text.v88), 'a module for any engine asks the name first')
const read = (f) => require('fs').readFileSync(require('path').join(__dirname, '..', f), 'utf8').match(/= (\/for\\\(var _k in .*\/g)/)[1]
assert.strictEqual(read('index.js'), read('lib/v8-forms.js'), 'one expression in both files')
console.log(`ok ${count} answers`)
