'use strict'

// How a validator's lazy methods become its own properties, seen from outside.
// The public methods live on the prototype as accessors; the first read, an
// assignment, or the compile itself gives the instance an own data property.
// These tests pin what a caller can observe of that property, so the way it is
// defined can change without anything observable moving: the descriptor, the
// key order, JSON, subclasses, frozen and non-extensible instances, Proxy and
// Object.create receivers, user assignment, two validators over one schema
// object (issue #122), and the same body with Object.prototype frozen or not
// extensible and with eval and new Function blocked (child processes).
//
// Usage: node tests/test_lazy_method_define.js           all modes
//        ATA_LMD_MODE=<mode> node tests/...                one mode, no children

const assert = require('assert')
const path = require('path')
const { spawnSync } = require('child_process')

// As tests/run.js runs it: the interpreted twin of a cold schema counts calls
// on the instance, which a frozen instance refuses on its own account.
process.env.ATA_NO_SMALL_TWIN = '1'
const MODE = process.env.ATA_LMD_MODE || ''
const MODES = ['freeze-proto', 'nonext-proto', 'no-eval', 'proto-assign']

if (MODE === 'freeze-proto') Object.freeze(Object.prototype)
if (MODE === 'nonext-proto') Object.preventExtensions(Object.prototype)
if (MODE === 'no-eval') {
  process.env.ATA_NO_NATIVE = '1'
  const RealFunction = Function
  globalThis.eval = () => { throw new EvalError('eval is blocked in this environment') }
  const Guarded = new Proxy(RealFunction, {
    construct () { throw new EvalError('new Function is blocked in this environment') },
    apply () { throw new EvalError('Function() is blocked in this environment') },
  })
  globalThis.Function = Guarded
  RealFunction.prototype.constructor = Guarded
}

const ENTRIES = ['index.js', 'lite.js', 'index.edge.js']
const schema = () => ({ type: 'object', properties: { a: { type: 'number' }, b: { type: 'string' } }, required: ['a'] })
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k)
const dataDesc = (o, k) => {
  const d = Object.getOwnPropertyDescriptor(o, k)
  assert.ok(d, `${k} is an own property`)
  assert.deepStrictEqual(Object.keys(d), ['value', 'writable', 'enumerable', 'configurable'], `${k} is a data property`)
  assert.strictEqual(d.writable, true, `${k} writable`)
  assert.strictEqual(d.enumerable, true, `${k} enumerable`)
  assert.strictEqual(d.configurable, true, `${k} configurable`)
  return d.value
}
// The message the engine gives for a define on a non-extensible object, so the
// check holds on V8 and on JavaScriptCore alike.
const nonExtMessage = (k) => {
  try { Object.defineProperty(Object.preventExtensions({}), k, { value: 1, writable: true, enumerable: true, configurable: true }) } catch (e) { return e.message }
  throw new Error('unreachable')
}
// validate() is an own property once it has its last form, at the 64th call
// (lib/validate-once.js); before that the accessor answers the same function.
const settle = (v) => { for (let i = 0; i < 64; i++) v.validate({ a: 1 }) }
const throwsNonExt = (f, k) => assert.throws(f, (e) => e instanceof TypeError && e.message === nonExtMessage(k))

let pass = 0
function ok (name, fn) {
  fn()
  pass++
  console.log('  PASS ', name)
}

for (const entry of ENTRIES) {
  const { Validator } = require(path.join(__dirname, '..', entry))
  const P = Validator.prototype
  // Every name the prototype carries as a lazy accessor (a getter and a setter).
  const LAZY = Object.getOwnPropertyNames(P).filter((n) => { const d = Object.getOwnPropertyDescriptor(P, n); return d.get && d.set })
  const PUBLIC = LAZY.filter((n) => n[0] !== '_')
  const tag = `${entry}${MODE ? ' [' + MODE + ']' : ''}:`

  ok(`${tag} the lazy accessors are on the prototype, configurable, not enumerable`, () => {
    assert.ok(PUBLIC.includes('validate') && PUBLIC.includes('isValidObject') && PUBLIC.includes('validateJSON'), PUBLIC.join())
    assert.ok(LAZY.includes('_schemaObj'))
    for (const n of LAZY) {
      const d = Object.getOwnPropertyDescriptor(P, n)
      assert.strictEqual(d.configurable, true, n)
      assert.strictEqual(d.enumerable, false, n)
    }
    assert.strictEqual(Object.getPrototypeOf(P), Object.prototype)
  })

  ok(`${tag} a fresh instance owns none of them`, () => {
    const v = new Validator(schema())
    for (const n of LAZY) assert.strictEqual(own(v, n), false, n)
    assert.ok(v instanceof Validator)
  })

  ok(`${tag} the first read gives the instance a writable, enumerable, configurable data property`, () => {
    for (const n of PUBLIC) {
      const v = new Validator(schema())
      const fn = v[n]
      assert.strictEqual(typeof fn, 'function', n)
      if (n === 'validate') assert.strictEqual(own(v, n), false); else assert.strictEqual(dataDesc(v, n), fn, n)
      assert.strictEqual(v[n], fn, `${n} read twice is the same function`)
    }
  })

  ok(`${tag} methods the compile installs, and the schema fields, are the same kind of property`, () => {
    const v = new Validator(schema())
    assert.strictEqual(v.validate({ a: 1 }).valid, true)
    assert.strictEqual(v.validate({}).valid, false)
    settle(v)
    const last = dataDesc(v, 'validate')
    settle(v)
    assert.strictEqual(dataDesc(v, 'validate'), last, 'written once')
    for (const n of LAZY) if (own(v, n)) dataDesc(v, n)
    assert.ok(own(v, '_schemaObj'))
    assert.strictEqual(typeof v._schemaObj, 'object')
    assert.strictEqual(typeof dataDesc(v, '_usesKeywords'), 'boolean')
    assert.strictEqual(typeof dataDesc(v, '_schemaIsCallers'), 'boolean')
    assert.strictEqual(v.isValidObject({ a: 1 }), true)
    assert.strictEqual(v.isValidJSON('{"a":1}'), true)
    assert.strictEqual(v.validateJSON('{"a":"x"}').valid, false)
    dataDesc(v, 'isValidObject'); dataDesc(v, 'isValidJSON'); dataDesc(v, 'validateJSON')
  })

  ok(`${tag} each read appends its name to Object.keys and for...in, in read order`, () => {
    const v = new Validator(schema())
    const k0 = Object.keys(v)
    const names = PUBLIC.filter((n) => n !== 'validate').slice(0, 4).reverse()
    for (const n of names) void v[n]
    assert.deepStrictEqual(Object.keys(v), [...k0, ...names])
    const seen = []
    for (const k in v) seen.push(k)
    // for...in lists the own keys first, then the prototype's enumerable ones.
    assert.deepStrictEqual(seen.slice(0, k0.length + names.length), [...k0, ...names])
    for (const n of names) assert.strictEqual(seen.indexOf(n), seen.lastIndexOf(n), n)
  })

  ok(`${tag} JSON of an instance is the same before and after the reads`, () => {
    const v = new Validator(schema())
    const before = JSON.stringify(v)
    for (const n of PUBLIC) void v[n]
    assert.strictEqual(JSON.stringify(v), before)
  })

  ok(`${tag} assignment before the first read, after it, and delete then read`, () => {
    const m = () => 'mine'
    const v = new Validator(schema())
    v.validate = m
    assert.strictEqual(dataDesc(v, 'validate'), m)
    assert.strictEqual(v.validate(), 'mine')

    const w = new Validator(schema())
    const first = w.validate
    w.validate = m
    assert.strictEqual(dataDesc(w, 'validate'), m)
    assert.notStrictEqual(first, m)

    const x = new Validator(schema())
    const f1 = x.validate
    assert.strictEqual(delete x.validate, true)
    assert.strictEqual(own(x, 'validate'), false)
    const f2 = x.validate
    assert.strictEqual(x.validate, f2)
    assert.strictEqual(f1({ a: 1 }).valid, true)
    assert.strictEqual(f2({}).valid, false)

    const y = new Validator(schema())
    y._schemaObj = { type: 'string' }
    assert.deepStrictEqual(dataDesc(y, '_schemaObj'), { type: 'string' })
  })

  ok(`${tag} a frozen, sealed or non-extensible instance throws the engine's define error at the first read`, () => {
    for (const mk of [Object.freeze, Object.seal, Object.preventExtensions]) {
      const v = mk(new Validator(schema()))
      throwsNonExt(() => v.validate, 'validate')
      throwsNonExt(() => v.countValid, 'countValid')
      assert.strictEqual(own(v, 'validate'), false)
    }
    // Frozen after the first read: the call still has fields to write, and
    // which write fails first depends on the engine the call compiles to.
    const r = new Validator(schema())
    const f = r.validate
    Object.freeze(r)
    assert.throws(() => f({ a: 1 }), TypeError)
    // Frozen after a first call: the verdict methods are already its own.
    const c = new Validator(schema())
    assert.strictEqual(c.validate({ a: 1 }).valid, true)
    Object.freeze(c)
    assert.strictEqual(c.validate({ a: 1 }).valid, true)
    assert.strictEqual(c.validate({}).valid, false)
    assert.strictEqual(c.isValidObject({ a: 1 }), true)
    throwsNonExt(() => c.countValid, 'countValid')
    // A failed define leaves the next validator's methods unaffected.
    const n = new Validator(schema())
    assert.strictEqual(n.validate({ a: 1 }).valid, true)
    assert.notStrictEqual(n.countValid, undefined)
  })

  ok(`${tag} a Proxy receiver sees one defineProperty per read with the full descriptor`, () => {
    const v = new Validator(schema())
    const log = []
    const p = new Proxy(v, {
      defineProperty (t, k, d) { log.push([k, Object.keys(d).join(), d.writable, d.enumerable, d.configurable, typeof d.value]); return Reflect.defineProperty(t, k, d) },
    })
    const fn = p.validateAndParse
    assert.deepStrictEqual(log, [['validateAndParse', 'value,writable,enumerable,configurable', true, true, true, 'function']])
    assert.strictEqual(v.validateAndParse, fn)
    p.countValid = () => 0
    assert.deepStrictEqual(log[1], ['countValid', 'value,writable,enumerable,configurable', true, true, true, 'function'])
    const refuse = new Proxy(new Validator(schema()), { defineProperty () { return false } })
    assert.throws(() => refuse.validate, TypeError)
  })

  ok(`${tag} an Object.create receiver gets the property, the validator under it does not`, () => {
    const v = new Validator(schema())
    const o = Object.create(v)
    const fn = o.validateAndParse
    assert.strictEqual(dataDesc(o, 'validateAndParse'), fn)
    assert.strictEqual(own(v, 'validateAndParse'), false)
  })

  ok(`${tag} subclasses: inherited accessors, overriding methods, super calls and class fields`, () => {
    class Plain extends Validator {}
    const a = new Plain(schema())
    assert.ok(a instanceof Plain && a instanceof Validator)
    assert.strictEqual(own(a, 'validate'), false)
    assert.strictEqual(a.validate({ a: 1 }).valid, true)
    dataDesc(a, 'validate')

    class Over extends Validator { validate (d) { return 'over:' + super.validate(d).valid } }
    const b = new Over(schema())
    assert.strictEqual(b.validate({ a: 1 }), 'over:true')
    // super.validate runs the accessor with the instance as receiver, so the
    // instance now owns validate and it shadows the subclass method.
    assert.strictEqual(own(b, 'validate'), true)
    assert.notStrictEqual(b.validate, Over.prototype.validate)
    assert.strictEqual(b.validate({}).valid, false)

    class Field extends Validator { validate = (d) => 'field:' + (d && d.a) }
    const c = new Field(schema())
    assert.strictEqual(dataDesc(c, 'validate')({ a: 2 }), 'field:2')
    assert.strictEqual(c.isValidObject({ a: 1 }), true)
  })

  ok(`${tag} two validators over the same schema object stay two (issue #122)`, () => {
    const s = schema()
    const a = new Validator(s)
    assert.strictEqual(a.validate({ a: 1 }).valid, true)
    const b = new Validator(s)
    assert.notStrictEqual(a, b)
    assert.strictEqual(own(b, 'validate'), false)
    assert.strictEqual(b.validate({ a: 1 }).valid, true)
    assert.strictEqual(b.validate({}).valid, false)
    assert.notStrictEqual(a.validate, b.validate)
    const keysB = Object.keys(b)
    void b.validateAndParse
    assert.deepStrictEqual(Object.keys(b), [...keysB, 'validateAndParse'])
    // One extended: the other keeps its own answer.
    if (typeof a._extendVerdict === 'function') {
      a._extendVerdict(() => () => false)
      assert.strictEqual(a.isValidObject({ a: 1 }), false)
      assert.strictEqual(b.isValidObject({ a: 1 }), true)
      dataDesc(b, 'isValidObject')
      assert.strictEqual(b.validate({ a: 1 }).valid, true)
    }
    const c = new Validator(s, { coerceTypes: true })
    assert.strictEqual(c.validate({ a: '1' }).valid, true)
    assert.strictEqual(b.validate({ a: '1' }).valid, false)
  })

  ok(`${tag} ~standard and the parse cache stay read-only or hidden as they are`, () => {
    const d = Object.getOwnPropertyDescriptor(P, '~standard')
    assert.strictEqual(typeof d.get, 'function')
    assert.strictEqual(d.set, undefined)
    assert.strictEqual(d.enumerable, false)
    assert.strictEqual(d.configurable, true)
    const v = new Validator(schema())
    const std = v['~standard']
    assert.deepStrictEqual(Object.getOwnPropertyDescriptor(v, '~standard'), { value: std, writable: false, enumerable: false, configurable: false })
    const w = new Validator(schema())
    try { w.parse({ a: 1 }) } catch (e) { assert.ok(e instanceof TypeError, String(e)) }
    if (own(w, '_parseFn')) {
      const p = Object.getOwnPropertyDescriptor(w, '_parseFn')
      assert.deepStrictEqual([typeof p.value, p.writable, p.enumerable, p.configurable], ['function', true, false, true])
      assert.strictEqual(Object.keys(w).includes('_parseFn'), false)
    }
  })

  ok(`${tag} a method read from one instance is not seen on another`, () => {
    const v = new Validator(schema())
    const w = new Validator(schema())
    const fv = v.validate
    assert.strictEqual(own(w, 'validate'), false)
    assert.notStrictEqual(w.validate, fv)
    assert.strictEqual(fv({ a: 1 }).valid, true)
    assert.strictEqual(w.validate({ b: 'x' }).valid, false)
  })
}

ok(`core module${MODE ? ' [' + MODE + ']' : ''}: the registration exports stay hidden and fixed`, () => {
  const core = require('../lib/validator-core.js')
  const keys = Object.keys(core)
  for (const k of ['_registerCodegen', '_setCodegenLoader', '_registerTiering', '_registerBuiltHook', '_markAotHost', '_codegenRegistered', '_registerAot', '_internals']) {
    const d = Object.getOwnPropertyDescriptor(core, k)
    assert.deepStrictEqual([d.writable, d.enumerable, d.configurable], [false, false, false], k)
    assert.strictEqual(keys.includes(k), false, k)
  }
  const t = Object.getOwnPropertyDescriptor(core, '_tiering')
  assert.deepStrictEqual([typeof t.get, t.set, t.enumerable, t.configurable], ['function', undefined, false, false])
})

// Assignment on the prototype itself replaces the accessor there, for every
// instance. It changes the class for the rest of the process, so it runs last
// and in its own child.
if (MODE === 'proto-assign') {
  for (const entry of ENTRIES) {
    const { Validator } = require(path.join(__dirname, '..', entry))
    ok(`${entry} [proto-assign]: assigning a method on the prototype makes it a plain data property there`, () => {
      const m = function () { return 'proto' }
      Validator.prototype.validateAndParse = m
      const d = Object.getOwnPropertyDescriptor(Validator.prototype, 'validateAndParse')
      assert.deepStrictEqual(d, { value: m, writable: true, enumerable: true, configurable: true })
      const v = new Validator(schema())
      assert.strictEqual(v.validateAndParse, m)
      assert.strictEqual(own(v, 'validateAndParse'), false)
      assert.strictEqual(v.validateAndParse(), 'proto')
      assert.strictEqual(v.validate({ a: 1 }).valid, true)
    })
  }
}

console.log(`${pass} lazy method define tests passed${MODE ? ' (' + MODE + ')' : ''}.`)

if (!MODE) {
  for (const mode of MODES) {
    const r = spawnSync(process.execPath, [__filename], { env: { ...process.env, ATA_LMD_MODE: mode }, encoding: 'utf8' })
    if (r.status !== 0) {
      process.stdout.write(r.stdout || '')
      process.stderr.write(r.stderr || '')
      throw new Error(`mode ${mode} failed (${r.signal || 'exit ' + r.status})`)
    }
    const last = (r.stdout || '').trim().split('\n').pop()
    console.log(`  PASS  child: ${last}`)
  }
}
