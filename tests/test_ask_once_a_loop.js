'use strict'

// Verdicts generated for JavaScriptCore ask Object.prototype for the required names of an
// array's items once, before the loop, and read the answer for each item
// (lib/js-compiler.js askOnce). Held here to the interpreted engine with
// Object.prototype clean, carrying a required name from before the validator
// was built, and given one between two calls, for items of every kind an
// object can be.
const assert = require('assert')
const { execFileSync } = require('child_process')
// Again in a process whose Object.prototype is frozen from the start: the
// running verdict asks nothing then, a written module still asks.
const FROZEN = process.argv.includes('--frozen-prototype')
if (FROZEN) Object.freeze(Object.prototype)
const { Validator } = require('..')
const { toStandaloneModule } = require('../lib/aot')
const { setTargetEngine, targetEngine } = require('../lib/js-compiler.js')

const HOST = targetEngine()
const text = (s) => { const t = toStandaloneModule(new Validator(s), { format: 'cjs' }); return t.slice(t.indexOf('const _fn'), t.indexOf('const _mkErr')) }

const item = { type: 'object', properties: { a1: { type: 'number' }, b1: { type: 'string' } }, required: ['a1', 'b1'] }
const schemas = {
  items: { type: 'array', items: item },
  untyped: { items: item },
  nested: { type: 'object', properties: { rows: { type: 'array', items: { type: 'object', properties: { k1: { type: 'array', items: item } }, required: ['k1'] } }, more: { type: 'array', items: item } }, required: ['rows'] },
  prefix: { type: 'array', prefixItems: [item, {}], items: item },
  ref: { $defs: { i: item }, type: 'array', items: { $ref: '#/$defs/i' } },
  union: { type: 'array', items: { oneOf: [item, { type: 'object', properties: { c1: { type: 'array', items: item } }, required: ['c1'] }] } },
  closed: { type: 'array', items: { ...item, additionalProperties: false } },
  map: { type: 'object', additionalProperties: { type: 'array', items: item } },
  contains: { type: 'array', items: item, contains: { type: 'object', required: ['b1'] } },
}
class Row { constructor (a, b) { if (a !== undefined) this.a1 = a; if (b !== undefined) this.b1 = b } }
const own = Object.assign(Object.create({ a1: 1, b1: 'x' }), { a1: 1 })
const bare = Object.assign(Object.create(null), { a1: 1, b1: 'x' })
const ITEMS = () => [{ a1: 1, b1: 'x' }, { a1: 1 }, { b1: 'x' }, {}, { a1: 'n', b1: 'x' }, new Row(1, 'x'), new Row(1), own, bare, [], null, 5, JSON.parse('{"a1":1,"b1":"x","__proto__":{"b1":"y"}}')]
const good = () => ({ a1: 1, b1: 'x' })
const docs = (name) => {
  const out = []
  for (const x of ITEMS()) for (const list of [[], [x], [good(), x], [x, good()], [good(), good(), x]]) {
    if (name === 'nested') out.push({ rows: [{ k1: list }], more: list }, { rows: [{ k1: [] }, { k1: list }] }, { rows: [{}] }, { rows: [] })
    else if (name === 'union') out.push(list, [{ c1: list }], [good(), { c1: list }])
    else if (name === 'map') out.push({ p: list }, { p: [], q: list })
    else out.push(list)
  }
  return out
}
const load = (v) => { const m = { exports: {} }; new Function('module', 'exports', toStandaloneModule(v, { format: 'cjs' }))(m, m.exports); return m.exports }

let n = 0
function agree (label, set) {
  for (const [name, { v, full, mod, ref, list }] of Object.entries(set)) {
    for (const [i, d] of list.entries()) {
      const want = ref.validate(d).valid
      assert.strictEqual(v.isValidObject(d), want, `${label}, ${name}: isValidObject of document ${i}`)
      assert.strictEqual(full.validate(d).valid, want, `${label}, ${name}: validate of document ${i}`)
      assert.strictEqual(mod.isValid(d), want, `${label}, ${name}: the written module on document ${i}`)
      n += 3
    }
  }
}
const build = () => Object.fromEntries(Object.entries(schemas).map(([name, s]) => {
  const v = new Validator(s); const list = docs(name)
  const e = { v, full: new Validator(s), mod: load(new Validator(s)), ref: new Validator(s, { engine: 'interpreter' }), list }
  for (let k = 0; k < 40; k++) for (const d of list) { v.isValidObject(d); e.full.validate(d) }
  return [name, e]
}))
const put = (k, value) => Object.defineProperty(Object.prototype, k, { value, configurable: true, writable: true })

for (const engine of ['jsc', 'jsc-aot', 'v8']) {
  setTargetEngine(engine)
  const clean = build()
  agree('clean', clean)
  if (!FROZEN) for (const [k, value] of [['b1', 'x'], ['a1', 1], ['k1', []]]) {
    put(k, value)
    try { agree(`${k} put on Object.prototype after the build`, clean) } finally { delete Object.prototype[k] }
    agree(`${k} taken off again`, clean)
    put(k, value)
    let late
    try { late = build(); agree(`${k} there before the build`, late) } finally { delete Object.prototype[k] }
    agree(`${k} there at the build and gone since`, late)
  }
}

// The names of an item are asked for once, outside the outermost loop, and
// not at all for an empty array.
setTargetEngine('jsc')
const verdict = text(schemas.nested)
for (const line of verdict.split('\n')) {
  const at = line.indexOf('for(let _j')
  if (at !== -1 && line.includes(' in _OP')) assert.ok(line.lastIndexOf(' in _OP') < at, 'asked before the loop opens')
}
assert.strictEqual(verdict.split('"a1" in _OP').length - 1, 2, 'one question for each of the two outermost loops')
assert.ok(/const _q\d+=_r\d+\.length<=0\|\|!\(/.test(verdict), 'nothing is asked for an empty array')
// V8 folds the question where it stands, so its text has no such local.
setTargetEngine('v8')
assert.ok(!/const _q\d+=/.test(text(schemas.nested)), 'the form for V8 asks in the loop')
setTargetEngine(HOST)
if (!FROZEN) process.stdout.write(execFileSync(process.execPath, [__filename, '--frozen-prototype'], { encoding: 'utf8' }))
console.log(`ok${FROZEN ? ', frozen' : ''}: the names of an array's items are asked for once a loop, with the interpreter's answers on ${n} checks`)
