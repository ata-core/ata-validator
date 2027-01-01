'use strict'
// Generated code holds text of the schema, and the generators rewrite what
// they generated. A rewrite that found its piece inside that text changed the
// schema. Read from runs, on 2.0.0-rc.10 and 1.66.5:
//
//   {"anyOf":[{"type":"array"},{"type":"object","properties":{"a":{"$ref":"#"},
//   "_av":{"type":"string"}}}]} accepted {"_av":1}
//
// A reader that told literals from code by reading JavaScript was then broken
// by a name that looks like the start of a regular expression beside a
// `multipleOf`, which writes a division: a wrong accept, the decline symbol
// thrown out of validate(), bundleStandalone() and bundleCompact(), an error
// list reduced to a placeholder and a module that threw `_ps4 is not defined`.
//
// Nothing reads JavaScript now. Every piece of the schema's text is written
// in an alphabet of its own (lib/schema-text.js): no generator writes one of
// its characters and no rewrite looks for one. It is turned back once, where
// the text becomes a function or leaves as a module. Held here:
//
//   the alphabet itself: every text comes back, at the same length
//   no text of a schema is in a text that is still being written (each string
//     of the schemas below carries a tag, and every text on its way out of
//     the alphabet is searched for it)
//   the generators' own literals hold no bracket without its pair and no
//     piece a rewrite looks for, so a scan of the text meets only code
//   every entry answers as the interpreted engine for schemas whose names,
//     values, patterns and formats spell generated code, the alphabet's own
//     characters and awkward text, and nothing throws
const assert = require('node:assert')
const path = require('node:path')
const Module = require('node:module')

// Before the library loads: every text that is turned back passes here.
const st = require('../lib/schema-text.js')
const TAG = 'ZQXJ'
const turnBack = st.plain
let turned = 0
const leaks = []
// Turning back is not a thing to do twice: a character U+0080 to U+00FF of
// the schema comes back as itself, and turned back again it would be read as
// an ASCII character of the alphabet. A text that comes back with such a
// character is remembered, and must not be handed in again.
const cameBack = new Set()
const twice = []
st.plain = (text) => {
  if (typeof text !== 'string') return turnBack(text)
  turned++
  if (text.includes(TAG)) { const at = text.indexOf(TAG); leaks.push(text.slice(Math.max(0, at - 80), at + TAG.length)) }
  if (text.length >= 40 && cameBack.has(text)) twice.push(text.slice(0, 80))
  const out = turnBack(text)
  if (out !== text && out.length >= 40 && /[\x80-\xff]/.test(out)) cameBack.add(out)
  return out
}
// And every text a function is made from, as the generators wrote it.
const cf = require('../lib/compile-fn.js')
// lib/schema-text.js gave lib/compile-fn.js its function when it loaded.
cf.turnsBack(st.plain)
const makeFunction = cf.compileFunction
const makeHeld = cf.compileHeld
const written = new Set()
cf.compileHeld = (...args) => { written.add(args[args.length - 1]); return makeHeld(...args) }
// A text that is made a function as it is was never in the alphabet: it holds
// none of the alphabet's characters, and no text of a schema.
const asItIs = []
cf.compileFunction = (...args) => { for (const a of args) if (/[^\x00-\x7f]/.test(a) || a.includes(TAG)) asItIs.push(a.slice(0, 80)); return makeFunction(...args) }

const { Validator } = require('..')
const build = require('../build.js')
const jc = require('../lib/js-compiler.js')
const { VALID_RESULT } = require('../lib/validator-core.js')._internals
const generation = (() => { try { return makeFunction('return 1')() === 1 } catch { return false } })()

// The alphabet.
{
  const { held, heldName, heldValue, heldText, DECLINE } = st
  const all = Array.from({ length: 128 }, (_, i) => String.fromCharCode(i)).join('')
  for (const text of ['', 'a', all, 'return false', 'é\u2028\ud800x', 'n'.repeat(9000)]) {
    for (const write of [held, heldName]) {
      const h = write(text)
      assert.strictEqual(h.length, text.length)
      assert.ok(!/[\x00-\x7f]/.test(h), 'no ASCII character is left')
      assert.strictEqual(turnBack(h), text)
    }
  }
  // An ASCII character is one of U+0080 to U+00FF and never the no-break
  // space, which \s matches.
  assert.ok(/^[\x80-\x9f\xa1-\xff]+$/.test(held(all.slice(1))) && held('\u0000') === '\uE000', 'a text is in one-byte characters')
  assert.ok(!/[\s\w$]/.test(held(all)) && !/[\s\w$]/.test(heldName(all)), 'no character of the alphabet is a space or a word character')
  // A reader of names takes the alphabet's letters, digits, `_` and `$`, and
  // nothing a literal begins with after a word.
  {
    const tail = new RegExp('^[' + st.NAME_TAIL + ']$')
    for (let c = 0; c < 128; c++) assert.strictEqual(tail.test(held(String.fromCharCode(c))), /[\w$]/.test(String.fromCharCode(c)), 'the class of name characters, code ' + c)
    for (const value of ['a', '', [1], { a: 1 }, -1, -0.5]) assert.ok(!tail.test(heldValue(value)[0]), 'a literal that can follow a word does not begin as a name goes on')
  }
  // A character U+0080 to U+00FF of the schema stands in U+E080 to U+E0FF.
  {
    const high = Array.from({ length: 128 }, (_, i) => String.fromCharCode(0x80 + i)).join('')
    for (const write of [held, heldName]) {
      assert.ok(/^[\uE080-\uE0FF]+$/.test(write(high)) && write(high).length === 128)
      assert.strictEqual(turnBack(write(high + all + high)), high + all + high)
    }
    assert.strictEqual(JSON.parse(turnBack(heldValue(high + '"\\' + all))), high + '"\\' + all)
  }
  for (const value of ['a"b\\c', ['x', 1, null, { k: [true] }], 1.5, { '__proto__': 1 }, 'a\uE041b\uE0C1c', '\uE000', '\uE0FF']) {
    const h = heldValue(value)
    assert.ok(!/[\x00-\x7f]/.test(h))
    assert.strictEqual(h.length >= JSON.stringify(value).length, true)
    assert.deepStrictEqual(JSON.parse(turnBack(h)), value, 'a character of the alphabet in a value is written as its escape')
    assert.strictEqual(turnBack(heldText(JSON.stringify(value))), turnBack(h))
  }
  assert.strictEqual(heldValue(undefined), undefined)
  // The size of a text is counted without turning it back.
  {
    const PT = require('../lib/pattern-table.js')
    for (const text of ['', 'a b', all, 'caf\u00e9 \u00a0\u00ff\u0080', '\u2028\ud800x\u65e5\u672c', 'x'.repeat(300) + '\u00b5\uFEFF\u0000']) {
      assert.strictEqual(st.minifiedLength(held(text)), PT.minifiedLength(text))
      assert.strictEqual(st.minifiedLength('const a=' + heldValue(text) + ';'), PT.minifiedLength('const a=' + JSON.stringify(text) + ';'))
    }
  }
  for (const c of ['\uE000', '\uE041', '\uE07F', '\uE080', '\uE0FF']) {
    assert.throws(() => held('a' + c), (e) => e === DECLINE, 'outside a literal a character of the alphabet declines')
    assert.throws(() => heldName(c), (e) => e === DECLINE)
  }
  for (const c of ['\uDFFF', '\uE100', '\uF8FF']) assert.strictEqual(turnBack(held('a' + c + 'b')), 'a' + c + 'b')
  assert.strictEqual(turnBack(12), 12)
}

const shape = (r) => JSON.stringify({ valid: r.valid, errors: Array.from(r.errors || [], (e) => [e.keyword, e.instancePath, e.schemaPath, e.message]) })
const esc = (s) => s.replace(/[\\^$.*+?()[\]{}|/-]/g, '\\$&')
// A name as a fragment; one with a surrogate outside a pair has no percent form.
const frag = (s) => { const t = s.replace(/~/g, '~0').replace(/\//g, '~1'); try { return encodeURIComponent(t) } catch { return t.replace(/%/g, '%25') } }
let n = 0
let schemas = 0
let asked = 0
let modules = 0
let bundles = 0
// Every entry for one schema, held to the interpreted engine.
function ask (schema, docs, options) {
  schemas++
  const text = JSON.stringify(schema)
  const fresh = () => JSON.parse(text)
  const opts = options || undefined
  const interp = new Validator(fresh(), { ...opts, engine: 'interpreter' })
  const want = docs.map((d) => interp.validate(d))
  const run = (name, make, exact) => {
    let fn
    try { fn = make() } catch (e) {
      assert.ok(typeof e !== 'symbol', `${name} threw the decline symbol while it was built: ${text}`)
      // A writer that cannot write a schema says so by name.
      if (e instanceof Error && /cannot be|could (?:not )?be generated|no validator|not available|validate with the runtime Validator/.test(e.message)) return
      assert.fail(`${name} threw while it was built, ${e && e.message}: ${text}`)
    }
    if (fn === null || fn === undefined) return
    docs.forEach((d, j) => {
      let got
      try { got = fn(d) } catch (e) { assert.fail(`${name} threw ${typeof e === 'symbol' ? String(e) : e && e.message}: ${text} on ${JSON.stringify(d)}`) }
      const where = `${name}: ${text} on ${JSON.stringify(d)}`
      if (typeof got === 'boolean') assert.strictEqual(got, want[j].valid, where)
      else if (exact) assert.strictEqual(shape(got), shape(want[j]), where)
      else assert.strictEqual(got.valid, want[j].valid, where)
      asked++
    })
  }
  const bad = docs[want.findIndex((w) => !w.valid)]
  // Past the first tier switches, which come at 64 calls.
  const warm = (v, f) => { for (let k = 0; k * docs.length < 150; k++) for (const d of docs) f(v, d); return v }
  run('validate', () => { const v = new Validator(fresh(), opts); return (d) => v.validate(d) }, true)
  run('validate past the tier switch', () => { const v = warm(new Validator(fresh(), opts), (x, d) => x.validate(d)); return (d) => v.validate(d) }, true)
  // An answer does not depend on the call before it.
  run('validate after a rejection', () => { const v = new Validator(fresh(), opts); return (d) => { if (bad !== undefined) v.validate(bad); return v.validate(d) } }, true)
  run('validate with plain errors', () => { const v = warm(new Validator(fresh(), { ...opts, richErrors: false }), (x, d) => x.validate(d)); return (d) => v.validate(d) })
  run('isValidObject', () => { const v = new Validator(fresh(), opts); return (d) => v.isValidObject(d) })
  run('isValidObject past the tier switch', () => { const v = warm(new Validator(fresh(), opts), (x, d) => x.isValidObject(d)); return (d) => v.isValidObject(d) })
  run('validateJSON', () => { const v = new Validator(fresh(), opts); return (d) => v.validateJSON(JSON.stringify(d)) })
  run('validateJSON past the tier switch', () => { const v = warm(new Validator(fresh(), opts), (x, d) => x.validateJSON(JSON.stringify(d))); return (d) => v.validateJSON(JSON.stringify(d)) })
  run('isValidJSON', () => { const v = new Validator(fresh(), opts); return (d) => v.isValidJSON(JSON.stringify(d)) })
  run('isValidJSON past the tier switch', () => { const v = warm(new Validator(fresh(), opts), (x, d) => x.isValidJSON(JSON.stringify(d))); return (d) => v.isValidJSON(JSON.stringify(d)) })
  if (!generation) return
  if (opts === undefined) {
    const so = new Validator(fresh())._schemaObj
    run('the verdict function', () => jc.compileToJSCodegen(so, null, null))
    run('the error function', () => { const f = jc.compileToJSCodegenWithErrors(so, null, null); return f && ((d) => f(d, true)) })
    run('the one-pass function', () => jc.compileToJSCombined(so, VALID_RESULT, null, null, { runtimeShape: true, local: true }))
    run('the one-pass function with read', () => jc.compileToJSCombined(so, VALID_RESULT, null, null, { runtimeShape: true, local: true, read: true }))
    run('the one-pass function with rich errors', () => jc.compileToJSCombined(so, VALID_RESULT, null, null, { runtimeShape: true, local: true, rich: true }))
  }
  const load = (src) => { const m = new Module('schema-text' + n); m._compile(src, path.join(__dirname, '__schema_text' + (n++) + '.js')); return m.exports }
  for (const o of [{}, { order: true }, { plainErrors: true }, { abortEarly: true }, { onePass: true }, { target: 'node' }, { parse: true, positions: true }]) {
    let exported = null
    run('the standalone module ' + JSON.stringify(o), () => {
      const src = build.toStandaloneModule(fresh(), { format: 'cjs', ...o, ...opts })
      if (src === null) return null
      assert.ok(!/[\uE000-\uE0FF]/.test(src) || /[\uE000-\uE0FF]/.test(text), 'a module holds no character of the alphabet')
      assert.ok(opts !== undefined || !/[\x80-\xff]/.test(src) || /[\x80-\xff]/.test(text), 'a module holds no character of the alphabet')
      modules++
      exported = load(src)
      return (d) => exported.validate(d)
    })
    if (exported !== null) run('the standalone module verdict ' + JSON.stringify(o), () => (d) => exported.isValid(d))
  }
  for (const writer of ['bundleStandalone', 'bundleCompact']) {
    run(writer, () => {
      const src = build[writer]([fresh()], { format: 'cjs', ...opts })
      if (src === null || src === undefined) return null
      bundles++
      const ex = load(src)
      const list = Array.isArray(ex) ? ex : ex.validators || ex.default || ex
      const v = Array.isArray(list) ? list[0] : list
      return (d) => (typeof v === 'function' ? v(d) : v.validate(d))
    })
  }
  // Validator.bundle() does not carry a format function of the caller's.
  if (opts === undefined) run('bundle', () => {
    const src = Validator.bundle([fresh()])
    if (src === null || src === undefined) return null
    const vs = Validator.loadBundle(load(src), [fresh()])
    return vs && vs[0] ? (d) => vs[0].validate(d) : null
  })
}

// The findings, each read from a run.
{
  // A name that reads as the start of a regular expression and a division.
  ask({ properties: { '.test("': { type: 'object', properties: { '/.exec(': { type: 'number', multipleOf: 0.1 } } }, 'return false': { type: 'integer' } }, additionalProperties: false },
    [{ 'return false': 1.1 }, { 'return false': 1 }, { '.test("': { '/.exec(': 0.25 } }, { '.test("': { '/.exec(': 0.3 } }, { z: 1 }, {}])
  ask({ properties: { 'x/.test(': {}, "code:'ATA1001',": {} }, required: ['x/.test('], unevaluatedProperties: false, anyOf: [{ properties: { function: { multipleOf: 1e-7 } } }] },
    [{}, { 'x/.test(': 1 }, { 'x/.test(': 1, function: 0.5 }, { 'x/.test(': 1, z: 1 }, { 'x/.test(': 1, "code:'ATA1001',": 1 }])
  ask({ type: 'object', properties: { '/.test(': { type: 'number', multipleOf: 2 } } }, [{ '/.test(': 3 }, { '/.test(': 4 }, {}, { '/.test(': 'x' }])
  ask({ allOf: [{ type: 'string', format: 'email' }], properties: { '/.exec(': { multipleOf: 3 }, 'return false': {} } }, ['x', 'a@b.co', { '/.exec(': 4 }, { '/.exec(': 6 }, 1])
  ask({ properties: { a: { properties: { '/': { multipleOf: 2 }, '_e.push(': { type: 'string' } }, required: ['_e.push('] } } }, [{ a: {} }, { a: { '_e.push(': 'x', '/': 3 } }, { a: { '_e.push(': 'x', '/': 4 } }, { a: 1 }])
  ask({ properties: { p: { type: 'string', pattern: '^[a-z]+@[a-z]+\\.co$' }, '_ps4(': { multipleOf: 2 }, '/.test(': { pattern: '^a' } } }, [{ p: 'a@b.co' }, { p: 'x' }, { '_ps4(': 3 }, { '/.test(': 'b' }, {}])
  // The parameter of a branch written in place.
  for (const [of, param] of [['anyOf', '_av'], ['oneOf', '_ov']]) {
    ask({ [of]: [{ type: 'array' }, { type: 'object', properties: { a: { $ref: '#' }, [param]: { type: 'string' } } }] }, [{ [param]: 1 }, { [param]: 'x' }, { a: { [param]: 1 } }, [], 1])
    ask({ [of]: [{ type: 'array' }, { type: 'object', properties: { a: { $ref: '#' }, 'return false': { type: 'string' } }, required: ['return false'] }] }, [{ 'return false': 1 }, { 'return false': 'x' }, {}, []])
  }
  // The markers of the error generators, as names.
  ask({ properties: { '@@O0@@': { properties: { 'a//b': { type: 'integer', multipleOf: 2 } } }, '@@ata-sp@@': { minimum: 3 }, '/*CU*/': { pattern: '^a' } }, required: ['@@C0@@'] },
    [{ '@@C0@@': 1 }, {}, { '@@C0@@': 1, '@@O0@@': { 'a//b': 3 } }, { '@@C0@@': 1, '@@ata-sp@@': 1, '/*CU*/': 'b' }])
}

// A character of the alphabet in the schema: written as its escape in a value,
// and a compile that would need it elsewhere declines. The answer is the same.
for (const c of ['\uE000', '\uE041', '\uE022', '\uE07F', '\uE080', '\uE0C1', '\uE0FF', '\uE072\uE065\uE074\uE075\uE072\uE06E\uE020\uE066\uE061\uE06C\uE073\uE065', 'a\uE05Cb', '\uDFFF', '\uE100']) {
  ask({ type: 'object', properties: { [c]: { type: 'string', enum: [c, 'x'] }, k: { const: c } }, required: [c], additionalProperties: false },
    [{ [c]: c }, { [c]: 'x', k: c }, { [c]: 1 }, {}, { [c]: c, k: 'no' }, { [c]: c, z: 1 }])
  ask({ $defs: { [c]: { type: 'string', pattern: '^' + c + '+$' } }, properties: { a: { $ref: '#/$defs/' + frag(c) }, b: { format: c } }, patternProperties: { ['^' + c]: { type: 'integer' } } },
    [{ a: c }, { a: c + c }, { a: 'x' }, { a: 1 }, { [c]: 1 }, { [c + 'z']: 'x' }, { b: 'anything' }])
  ask({ anyOf: [{ type: 'object', properties: { [c]: { $ref: '#' } }, required: [c] }, { enum: [c, [c]] }] }, [c, [c], { [c]: c }, { [c]: 1 }, {}, 1])
}

// A format function of the caller's, whose source holds what a reader of
// JavaScript took for the start of a regular expression.
{
  const half = function (s) { let i = 0; i++ / 2; return s.length % 2 === 0 && !/[/"']/.test(s) }
  const opts = { formats: { 'return false': half, '/.test(': (s) => s !== '/' } }
  ask({ properties: { a: { type: 'string', format: 'return false' }, '/': { type: 'string', format: '/.test(' }, n: { multipleOf: 0.5 } } },
    [{ a: 'ab' }, { a: 'abc' }, { a: 'a/' }, { '/': '/' }, { '/': 'x' }, { n: 0.25 }, { n: 1.5 }, {}], opts)
}

// Schemas that spell generated code, the alphabet and awkward text wherever a
// schema's text reaches the code. Seeded, so a failure names its schema.
const CODE = [
  '_av', '_ov', '_bv', '_e', '_e.push(', '_e.length', 'd', '_k', '_i', 'p', '_p', '_all', '_s', 'return false', 'return true', 'return 0;', 'break _no', 'continue', 'else',
  '_ps3(', '_ps0(', '_re1.test(', '_re0', '_em(', '_em(d)', ' _fmt0:{if(!_em(d)', '/*CB*/', '/*CU*/', '/*CE*/', '@@O1@@', '@@C2@@', '@@', '@@ata-sp@@', '@@accept',
  '});if(!_all)return{valid:false,errors:_e}', '__ataSafeRe("a")', '__ataSafeRe(', '__ATA_ERROR_RUNTIME__', 'from "__ATA_ERROR_RUNTIME__"', 'require("__ATA_ERROR_RUNTIME__")', '__ATA_SCHEMA_REGISTRY__',
  'function _cpLen(s, e = s.length) {', 'const _hop=Object.prototype.hasOwnProperty;', '_hop.call(d,_k)', 'for(var _k in d)if(_k!=="a"&&_hop.call(d,_k))return false',
  "'use strict';", 'module.exports = ', '</script>', '<!--', '${x}', '`', '`${', '//', '/*', '*/', '"', "'", '\\', '\\\\', '\n', '\r', '\u0000',
  '/.test(', 'x/.exec(', '/.exec(', 'a/b/g', 'i++ / 2', '/', '/=', ')/', "code:'ATA1001',", "format:'email'", "format:'", 'instancePath:', "keyword:'required'",
  '__proto__', 'constructor', 'toString', 'hasOwnProperty', 'length', '0', '1', '1e3', '-0', '', ' ', 'function', 'function(', '=>', '=>{', '{', '}', '(', ')', '[', ']', ';', ',',
  'VALID', 'ABORT', '_fn', 'errFn', 'validate', 'data', 'R', '_def0_a', '_def0__ps3(', '_dv0_a', '_defC0_root', '_defE0_a', '_uf_x', '_pe(', '_pp(', '+', '"+', "'+", '\\u0041', '$&', "$'",
]
const ODD = ['\u00e9\u00a7', '\u00a0', '\u0080\u00ff', '\u00c2\u00dc', 'caf\u00e9 \u00b5m', '\u2028', '\u2029', '\ud800', '\udc00', 'a\ud800b', '\ud83d\ude00', '\uE000', '\uE041', '\uE022', '\uE07F', '\uE080', '\uE0C1', '\uE0FF', '\uDFFF', '\uE100', '\uF8FF', '\uFEFF', '\uE022\uE029', 'é', '日本', '\uE05Cu']
const FORMATS = ['email', 'date', 'date-time', 'time', 'uri', 'uuid', 'ipv4', 'ipv6', 'hostname', 'regex', 'json-pointer', 'duration', 'uri-template']
function generated (seed) {
  let s = (seed * 2654435761 + 12345) >>> 0
  const r = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296 }
  const pick = (a) => a[Math.floor(r() * a.length)]
  const int = (k) => Math.floor(r() * k)
  const str = () => { const k = r(); return (k < 0.62 ? pick(CODE) : k < 0.8 ? pick(ODD) : k < 0.81 ? pick(['n'.repeat(3000), ('_av ' + 'return false;').repeat(150)]) : k < 0.92 ? pick(CODE) + pick(CODE) : pick(CODE) + pick(ODD) + pick(CODE)) + TAG }
  const names = Array.from({ length: 2 + int(5) }, str)
  const name = () => (r() < 0.75 ? pick(names) : str())
  const put = (o, k, v) => Object.defineProperty(o, k, { value: v, enumerable: true, writable: true, configurable: true })
  const value = (depth) => {
    const k = int(depth > 2 ? 7 : 10)
    if (k === 1) return pick([0, 1, -1, 1.5, 0.1, 1e21, 1e-7, 2, 1.1, 3, 10])
    if (k === 2) return r() < 0.5
    if (k === 3) return null
    if (k === 5) return pick([0, 1, 2])
    if (k === 7) return Array.from({ length: int(3) }, () => value(depth + 1))
    if (k < 8) return str()
    const o = {}; for (let i = int(3); i >= 0; i--) put(o, name(), value(depth + 1))
    return o
  }
  const defNames = Array.from({ length: 1 + int(3) }, str)
  let usedDefs = false
  const schema = (depth) => {
    if (depth > 3) return pick([{ type: 'string' }, { type: 'integer' }, true, { enum: [str(), 1] }, { const: str() }, { type: 'number', multipleOf: pick([0.1, 2, 1e-7]) }, { pattern: '^' + esc(str()) }, { format: pick(FORMATS) }])
    const out = {}
    for (let i = 1 + int(4); i > 0; i--) {
      switch (int(30)) {
        case 0: case 1: case 2: case 3: case 4: { const p = {}; for (let j = 1 + int(4); j > 0; j--) put(p, name(), schema(depth + 1)); out.properties = p; if (r() < 0.4) out.type = 'object'; break }
        case 5: out.required = [...new Set(Array.from({ length: 1 + int(3) }, name))]; break
        case 6: out.additionalProperties = r() < 0.6 ? false : schema(depth + 1); break
        case 7: { const p = {}; for (let j = 1 + int(2); j > 0; j--) put(p, pick(['^', '', '^']) + esc(name()) + pick(['', '$', '.*']), schema(depth + 1)); out.patternProperties = p; break }
        case 8: out.propertyNames = pick([{ enum: [name(), name()] }, { pattern: '^' + esc(name()) }, { maxLength: 3 + int(20) }, { const: name() }, { not: { const: name() } }]); break
        case 9: case 10: out.enum = Array.from({ length: 1 + int(4) }, () => value(0)); break
        case 11: out.const = value(0); break
        case 12: case 13: out.anyOf = Array.from({ length: 1 + int(3) }, () => schema(depth + 1)); break
        case 14: out.oneOf = Array.from({ length: 1 + int(3) }, () => schema(depth + 1)); break
        case 15: out.allOf = Array.from({ length: 1 + int(3) }, () => schema(depth + 1)); break
        case 16: out.not = schema(depth + 1); break
        case 17: out.if = schema(depth + 1); if (r() < 0.8) out.then = schema(depth + 1); if (r() < 0.5) out.else = schema(depth + 1); break
        case 18: usedDefs = true; out.$ref = '#/$defs/' + frag(pick(defNames)); break
        case 19: out.$ref = '#'; break
        case 20: out.items = schema(depth + 1); if (r() < 0.3) out.prefixItems = [schema(depth + 1)]; if (r() < 0.3) out.uniqueItems = true; if (r() < 0.3) out.contains = schema(depth + 1); break
        case 21: out.pattern = pick(['^', '']) + esc(str()) + pick(['', '$', '+']); break
        case 22: out.format = r() < 0.7 ? pick(FORMATS) : str(); break
        case 23: put(out, 'dependentRequired', { [name()]: [name(), name()] }); break
        case 24: { const p = {}; put(p, name(), schema(depth + 1)); out.dependentSchemas = p; break }
        case 25: out.unevaluatedProperties = r() < 0.7 ? false : schema(depth + 1); break
        case 26: out.type = pick(['object', 'string', 'number', 'integer', 'array', ['string', 'null'], ['object', 'array']]); if (r() < 0.3) out.multipleOf = pick([0.1, 2, 1e-7, 3]); if (r() < 0.3) out.minLength = int(4); if (r() < 0.3) out.maxLength = 1 + int(30); if (r() < 0.2) out.minProperties = int(3); break
        case 27: put(out, pick(['title', 'description', '$comment', 'default', 'examples', 'x-' + str(), 'contentMediaType']), value(1)); break
        case 28: out.minimum = pick([0, 1, 1.5]); if (r() < 0.5) out.exclusiveMaximum = pick([2, 10]); break
        default: if (depth === 0 && r() < 0.5) out.errorMessage = r() < 0.5 ? str() : { required: str(), type: str() }; else out.maxLength = int(10)
      }
    }
    return out
  }
  const root = schema(0)
  if (usedDefs) { const d = {}; for (const k of defNames) put(d, k, schema(2)); root.$defs = d }
  const doc = (depth) => {
    const k = int(depth > 2 ? 6 : 9)
    if (k === 0) return name()
    if (k === 1) return pick([0, 1, 1.1, 2, 3, 0.3, 1e-7, 10, -1])
    if (k === 2) return pick([true, false, null])
    if (k === 3) return str()
    if (k === 4) return pick(['a@b.co', '2020-01-01', 'x', '', 'https://a.b/c', '1.2.3.4'])
    if (k === 7) return Array.from({ length: int(4) }, () => doc(depth + 1))
    const o = {}
    if (k === 8) { for (const key of names) if (r() < 0.6) put(o, key, doc(depth + 1)) } else for (let i = int(4); i > 0; i--) put(o, name(), doc(depth + 1))
    return o
  }
  return { schema: root, docs: [{}, [], 'x', 1, null, ...Array.from({ length: 7 }, () => doc(0))] }
}
const before = schemas
let skipped = 0
const SEEDS = Number(process.env.SCHEMA_TEXT_SEEDS) || 160
for (let seed = 0; seed < SEEDS; seed++) {
  const g = generated(seed)
  // Every entry below asks each document some 150 times. A schema whose
  // documents take the interpreted engine more than 25 ms in all is left
  // out, and counted: one that refers to itself through an `if` measured 11
  // to 16 ms a call of validateJSON, on 2.0.0-rc.10 as here.
  let slow = false
  try {
    const v = new Validator(JSON.parse(JSON.stringify(g.schema)), { engine: 'interpreter' })
    const t = process.hrtime.bigint()
    for (const d of g.docs) v.validate(d)
    slow = Number(process.hrtime.bigint() - t) > 25e6
  } catch { continue }
  if (slow) { skipped++; continue }
  ask(g.schema, g.docs)
}
assert.ok(schemas - before > SEEDS * 0.8, 'the generated schemas are asked')

// No text of a schema was in a text on its way out of the alphabet.
assert.deepStrictEqual(leaks, [], 'a text held the schema\'s own text while it was still being written')
assert.deepStrictEqual(twice, [], 'a text was turned back twice')
assert.deepStrictEqual(asItIs, [], 'a text made a function as it is held the alphabet or a schema\'s text')
if (generation) assert.ok(turned > 1000 && written.size > 1000)

// The generators' own literals: what a function is made from is parsed, and
// each string, template and regular expression literal is read as the
// generators wrote it. Its characters that are not the schema's must hold no
// bracket without its pair and no piece a rewrite looks for, so a scan that
// counts brackets or searches for a statement meets only code.
let literals = 0
if (generation) {
  const acorn = require('acorn')
  const pairs = { ')': '(', ']': '[', '}': '{' }
  const balanced = (text) => { const open = []; for (const c of text) { if (c === '(' || c === '[' || c === '{') open.push(c); else if (pairs[c] !== undefined && open.pop() !== pairs[c]) return false } return open.length === 0 }
  const SEARCHED = /function|=>|return|_e\.push\(|_e\.length|\/\*|\*\/|@@/
  for (const text of written) {
    const code = turnBack(text)
    assert.strictEqual(code.length, text.length)
    const tokens = []
    try { acorn.parse('(function(){' + code + '\n})', { ecmaVersion: 'latest', onToken: tokens }) } catch (e) { assert.fail('a text a function was made from does not parse, ' + e.message + ': ' + JSON.stringify(code.slice(Math.max(0, e.pos - 12 - 160), e.pos - 12 + 60))) }
    for (const t of tokens) {
      const kind = t.type.label
      if (kind !== 'string' && kind !== 'template' && kind !== 'regexp') continue
      let own = ''
      for (const c of text.slice(t.start - 12, t.end - 12)) if (c.charCodeAt(0) < 128) own += c
      if (own === '') continue
      literals++
      const inner = kind === 'string' ? own.slice(1, -1) : own
      assert.ok(balanced(inner), 'a literal of the generators holds a bracket without its pair: ' + own)
      assert.ok(!SEARCHED.test(inner), 'a literal of the generators holds a piece a rewrite looks for: ' + own)
    }
  }
  assert.ok(literals > 1000)
}

console.log(`test_schema_text: ${schemas} schemas (${skipped} left out as slow), ${asked} answers agree with the interpreted engine and nothing throws; ${modules} modules and ${bundles} bundles written; ${turned} texts turned back, none holding a schema's text raw; ${written.size} function texts read, ${literals} literals of the generators hold no unpaired bracket`)
