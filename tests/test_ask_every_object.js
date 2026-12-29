'use strict'

// Whether Object.prototype has a required name is asked where the name is
// checked, for every object, and no answer is kept: a getter of one item or of
// one part can give Object.prototype the name a later one lacks. Held here to
// the interpreted engine for the three targets code is generated for, with
// Object.prototype clean, carrying a required name from before the validator
// was built, given one between two calls and given one during a call, for
// items of every kind an object can be.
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

// A getter that gives Object.prototype a required name while the document is
// read: what comes after it and lacks the name is still refused.
if (!FROZEN) {
  const three = { type: 'object', properties: { a1: { type: 'number' }, b1: { type: 'number' }, c1: { type: 'number' } }, required: ['a1', 'b1', 'c1'] }
  const during = {
    items: [{ type: 'array', items: three }, (x, y) => [x, y]],
    rows: [{ type: 'object', properties: { rows: { type: 'array', items: three } }, required: ['rows'] }, (x, y) => ({ rows: [x, y] })],
    nested: [{ type: 'array', items: { type: 'array', items: three } }, (x, y) => [[x], [y]]],
    parts: [{ type: 'object', properties: { p: three, q: three }, required: ['p', 'q'] }, (x, y) => ({ p: x, q: y })],
    refs: [{ $defs: { t: three }, type: 'object', properties: { p: { $ref: '#/$defs/t' }, q: { $ref: '#/$defs/t' } }, required: ['p', 'q'] }, (x, y) => ({ p: x, q: y })],
    map: [{ type: 'object', additionalProperties: three }, (x, y) => ({ p: x, q: y })],
    tree: [{ $defs: { n: { ...three, properties: { ...three.properties, kids: { type: 'array', items: { $ref: '#/$defs/n' } } } } }, $ref: '#/$defs/n' }, (x, y) => ({ a1: 1, b1: 2, c1: 3, kids: [x, y] })],
  }
  const whole = () => ({ a1: 1, b1: 2, c1: 3 })
  const giving = () => Object.defineProperty({ a1: 1, c1: 3 }, 'b1', { enumerable: true, configurable: true, get () { put('c1', 9); return 2 } })
  const given = (check) => { try { return check() } finally { delete Object.prototype.c1 } }
  for (const engine of ['jsc', 'jsc-aot', 'v8']) {
    setTargetEngine(engine)
    for (const [name, [s, doc]] of Object.entries(during)) {
      const v = new Validator(s); const full = new Validator(s); const mod = load(new Validator(s)); const ref = new Validator(s, { engine: 'interpreter' })
      const paths = { isValidObject: (d) => v.isValidObject(d), validate: (d) => full.validate(d).valid, 'the written module': (d) => mod.isValid(d), 'the interpreter': (d) => ref.validate(d).valid }
      for (const [path, check] of Object.entries(paths)) {
        for (let k = 0; k < 100; k++) assert.strictEqual(check(doc(whole(), whole())), true, `${engine}, ${name}: ${path} of a whole document`)
        assert.strictEqual(given(() => check(doc(giving(), whole()))), true, `${engine}, ${name}: ${path} with the getter and nothing missing`)
        assert.strictEqual(given(() => check(doc(giving(), { a1: 1, b1: 2 }))), false, `${engine}, ${name}: ${path} of an object without c1, given to Object.prototype during the call`)
        n += 102
      }
    }
  }
}

setTargetEngine(HOST)
if (!FROZEN) process.stdout.write(execFileSync(process.execPath, [__filename, '--frozen-prototype'], { encoding: 'utf8' }))
console.log(`ok${FROZEN ? ', frozen' : ''}: a required name is asked for at every object, with the interpreter's answers on ${n} checks`)
