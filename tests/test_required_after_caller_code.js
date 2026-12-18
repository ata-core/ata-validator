'use strict'

// A required name the document lacks, given to Object.prototype by the
// caller's own code while the document is read: a getter of an earlier
// property, of a nested object or of a list item, a proxy's trap, a format
// function, a custom keyword. The name is then inherited, not the document's,
// and the document is refused. Generated code asked Object.prototype about all
// required names of an object at once, ahead of the reads, and read the later
// ones after that code had run (1.66.2, 2.0.0-rc.1). Held here on every engine
// and every written form, with the name left there and with it taken off again
// by the next getter. Beside each, the whole document under the same getters
// is accepted.
//
// The modules of `ata-validator/ir` (module, page module, one export,
// closures) still ask once per function, ahead of the reads: their wrong
// answers are listed by name in fixtures/required-after-caller-code.ir-known.json
// (docs/ir.md, Known limitations). A new one fails here, and so does one that
// is gone, until the list is written again.
const assert = require('assert')
const { Validator } = require('..')
const A = require('../lib/aot')
const { setTargetEngine, targetEngine, compileToJSCodegen, compileToJSCombined, compileToJSCodegenWithErrors } = require('../lib/js-compiler.js')

const HOST = targetEngine()
const int = { type: 'integer' }
const part = { type: 'object', properties: { id: int, n: int } }
const S = (properties, required, more) => ({ type: 'object', properties, required, ...more })
// name: [schema, the document as [name, value] pairs, the name left out]
const forms = {
  'flat': [S({ a: int, b: int, size: int }, ['a', 'b', 'size']), { a: 1, b: 2, size: 3 }],
  'read before others': [S({ size: int, a: int, b: int }, ['size', 'a', 'b']), { size: 3, a: 1, b: 2 }],
  'strings': [S({ a: int, b: int, size: { type: 'string', minLength: 1, maxLength: 9 } }, ['a', 'b', 'size']), { a: 1, b: 2, size: 'abc' }],
  'enum': [S({ a: int, b: int, size: { enum: ['s', 'm'] } }, ['a', 'b', 'size']), { a: 1, b: 2, size: 's' }],
  'nested': [S({ part, size: int }, ['part', 'size']), { part: { id: 1, n: 2 }, size: 3 }],
  'nested value missing': [S({ part, size: part }, ['part', 'size']), { part: { id: 1, n: 2 }, size: { id: 1 } }],
  'items': [S({ l: { type: 'array', items: part }, size: int }, ['l', 'size']), { l: [{ id: 1, n: 2 }, { id: 3, n: 4 }], size: 3 }],
  'closed, all required': [S({ a: int, part, size: int }, ['a', 'part', 'size'], { additionalProperties: false }), { a: 1, part: { id: 1 }, size: 3 }],
  'closed, one optional': [S({ a: int, part, o: int, size: int }, ['a', 'part', 'size'], { additionalProperties: false }), { a: 1, part: { id: 1 }, o: 1, size: 3 }],
  'no type': [{ properties: { a: int, part, size: int }, required: ['a', 'part', 'size'] }, { a: 1, part: { id: 1 }, size: 3 }],
  'no type on the name': [S({ a: int, part, size: { minimum: 0 } }, ['a', 'part', 'size']), { a: 1, part: { id: 1 }, size: 3 }],
  'not in properties': [S({ a: int, b: int }, ['a', 'b', 'size']), { a: 1, b: 2, size: 3 }],
  'reference': [{ $defs: { p: part, s: S({ a: int, part: { $ref: '#/$defs/p' }, size: int }, ['a', 'part', 'size']) }, $ref: '#/$defs/s' }, { a: 1, part: { id: 1 }, size: 3 }],
  'recursive': [{ $defs: { t: S({ a: int, kid: { $ref: '#/$defs/t' }, size: int }, ['a', 'size']) }, $ref: '#/$defs/t' }, { a: 1, kid: { a: 2, size: 5 }, size: 3 }],
  'minProperties': [S({ a: int, part, size: int }, ['a', 'part', 'size'], { minProperties: 2 }), { a: 1, part: { id: 1 }, size: 3 }],
  'dependentRequired': [S({ a: int, part, size: int }, ['a', 'part'], { dependentRequired: { a: ['size'] } }), { a: 1, part: { id: 1 }, size: 3 }],
  'anyOf': [{ anyOf: [{ type: 'null' }, S({ a: int, part, size: int }, ['a', 'part', 'size'])] }, { a: 1, part: { id: 1 }, size: 3 }],
  'allOf': [{ type: 'object', allOf: [S({ a: int, part }, ['a']), S({ size: int }, ['size'])] }, { a: 1, part: { id: 1 }, size: 3 }],
}
const isO = (x) => typeof x === 'object' && x !== null && !Array.isArray(x)
const OP = Object.prototype
const put = (v) => Object.defineProperty(OP, 'size', { value: v, configurable: true, writable: true })
const off = () => { delete OP.size }
const without = (d) => { const { size, ...rest } = d; return rest }
// Every own property a getter that runs `act` with the number of the read.
function getters (x, act) {
  if (Array.isArray(x)) return x.map((y) => getters(y, act))
  if (!isO(x)) return x
  const o = {}
  for (const k of Object.keys(x)) { const v = getters(x[k], act); Object.defineProperty(o, k, { enumerable: true, configurable: true, get () { act(k); return v } }) }
  return o
}
const proxied = (d, v) => new Proxy(d, { get (t, k) { if (k === 'size' && !Object.hasOwn(t, 'size')) put(v); return Reflect.get(t, k, t) } })
// The name is there while it is read and gone at the next read: asked once
// after all the reads, Object.prototype no longer holds it.
const fleeting = (d, v) => { let given = false; return new Proxy(d, { get (t, k) { if (k === 'size' && !Object.hasOwn(t, 'size')) { put(v); given = true } else if (given && typeof k === 'string') { off(); given = false } return Reflect.get(t, k, t) } }) }
// name: (the document, the value `size` has in it) => the document to check
const arms = {
  'every getter gives it': (d, v) => getters(d, () => put(v)),
  'the last getter gives it': (d, v) => { const ks = Object.keys(d).filter((k) => k !== 'size'); const last = ks[ks.length - 1]; return getters(d, (k) => { if (k === last || k === 'n' || k === 'id') put(v) }) },
  'a proxy gives it as it is read': proxied,
  'a proxy gives it as it is read and takes it off at the next read': fleeting,
  'one getter gives it, the next takes it off': (d, v) => { let on = false; return getters(d, () => { on = !on; if (on) put(v); else off() }) },
}
const load = (src) => { const m = { exports: {} }; new Function('module', 'exports', 'require', src)(m, m.exports, (n) => require(n === 'ata-validator' ? '..' : n.replace('ata-validator', '..'))); return m.exports }
const bool = (f) => (d) => { const r = f(d); return r === true || !!(r && r.valid) }

async function main () {
  const ir = await import('../lib/ir/index.mjs'); const K = await import('../lib/kernels/index.mjs')
  const { functionBody } = await import('../lib/ir/emit.mjs')
  const nodes = await import('../lib/kernels/nodes.mjs'); const nodeText = await import('../lib/ir/nodes.mjs')
  const Web = (await import('../index.v2.browser.mjs')).Validator
  const Table = (await import('../lib/core/table/entry.mjs')).Validator
  const { PIECE } = await import('./_table_pieces.mjs')
  Table.use(...Object.values(PIECE))
  const irOf = (o) => (s) => new Function('K', functionBody(ir.specialize(s, o)))(K)
  const both = (make) => (s) => { const v = make(s); const w = make(s); return [(d) => v.isValidObject(d), (d) => w.validate(d).valid] }
  const pair = (m) => [bool(m.isValid), bool(m.validate)]
  const generated = {
    'Validator': both((s) => new Validator(s)),
    'Validator, plain errors': both((s) => new Validator(s, { richErrors: false })),
    'compileToJSCodegen': (s) => [compileToJSCodegen(s, null, null, {})],
    'compileToJSCombined': (s) => [bool(compileToJSCombined(s, { valid: true, errors: [] }, null))],
    'compileToJSCodegenWithErrors': (s) => { const f = compileToJSCodegenWithErrors(s, null); return f ? [bool((d) => f(d, true))] : [] },
    'module': (s) => pair(load(A.toStandaloneModule(new Validator(s), { format: 'cjs' }))),
    'module, abortEarly': (s) => pair(load(A.toStandaloneModule(new Validator(s), { format: 'cjs', abortEarly: true }))),
  }
  const others = {
    'interpreter': both((s) => new Validator(s, { engine: 'interpreter' })),
    'ir module': (s) => pair(irOf({ verdict: true })(s)),
    'ir page module': (s) => pair(irOf({ richErrors: false, smallFormats: true })(s)),
    'ir one export, isValid': (s) => [bool(irOf({ only: 'isValid' })(s).isValid)],
    'ir one export, validate': (s) => [bool(irOf({ only: 'validate', richErrors: false })(s).validate)],
    'ir closures': (s) => pair(ir.compileClosures(s, {})),
    'nodes': (s) => { const r = nodeText.nodeModule(s, {}); return r.source === null ? [] : pair(new Function('N', 'K', r.source.replace(/^import \{([^}]*)\} from "ata-validator\/kernels"$/m, 'const {$1}=K').replace(/^import \{([^}]*)\} from "[^"]*"$/m, 'const {$1}=N').replace(/^export const /m, 'const ') + '\nreturn {validate,isValid}')(nodes, K)) },
    'web engine': both((s) => new Web(s)),
    'table core': both((s) => new Table(s)),
  }
  let n = 0
  const wrong = []
  const hold = (label, build) => {
    for (const [form, [schema, doc]] of Object.entries(forms)) {
      const checks = build(structuredClone(schema)); const v = doc.size
      for (const [i, check] of checks.entries()) {
        const at = `${label}${i ? ', validate' : ''}, ${form}`
        assert.strictEqual(check(doc), true, `${at}: the whole document`)
        assert.strictEqual(check(without(doc)), false, `${at}: without the name`)
        for (const [arm, make] of Object.entries(arms)) {
          for (const [d, want] of [[without(doc), false], [doc, true]]) {
            let got
            try { got = check(make(d, v)) } finally { off() }
            n++
            if (got !== want) wrong.push(`${at}, ${arm}: ${want ? 'the whole document refused' : 'accepted without the name'}`)
          }
        }
      }
    }
  }
  for (const engine of ['v8', 'jsc', 'jsc-aot']) {
    setTargetEngine(engine)
    for (const [k, b] of Object.entries(generated)) hold(`${k} for ${engine}`, b)
  }
  setTargetEngine(HOST)
  for (const [k, b] of Object.entries(others)) hold(k, b)

  // Values put there before the build: one that is a schema with a type, under
  // a name `properties` does not list, and one that leads back to itself.
  for (const engine of ['v8', 'jsc', 'jsc-aot']) {
    setTargetEngine(engine)
    for (const [s, d, v] of [
      [S({ a: int }, ['a', 'size']), { a: 1 }, { type: 'integer' }],
      [S({ a: int }, ['a', 'a']), Object.create({ a: 1 }), undefined],
      [{ ...S({ size: { $ref: '#', type: 'object' } }, ['size']) }, {}, {}],
      [{ ...S({ size: { $ref: '#', type: 'object' } }, ['size']) }, Object.create((() => { const o = {}; o.size = o; return o })()), undefined],
    ]) {
      if (v !== undefined) put(v)
      try { for (const m of ['isValidObject', 'validate']) { n++; if (bool((x) => new Validator(s)[m](x))(d)) wrong.push(`put there before the build, ${JSON.stringify(s)}, ${m} for ${engine}`) } } finally { off() }
    }
  }
  setTargetEngine(HOST)

  // An inherited value is refused before the caller's format function sees it.
  let seen = 0
  const own = { f: () => { seen++; return true } }
  const asks = S({ a: int, size: { type: 'string', format: 'f' } }, ['a', 'size'])
  const asked = require('../lib/js-compiler.js').compileToJSCodegen(asks, null, own)
  const object = new Validator(asks, { formats: own })
  put('x')
  try {
    n += 2
    if (asked({ a: 1 }) || seen) wrong.push('generated verdict: a format function handed an inherited value')
    seen = 0
    if (object.isValidObject({ a: 1 }) || seen) wrong.push('a format function handed an inherited value')
  } finally { off() }

  // The caller's functions: a format and a keyword checked before the read.
  const give = (v) => { put(v); return true }
  const fn = { formats: { gives: () => give(3) } }
  const kw = { keywords: [{ keyword: 'gives', validate: () => give(3) }] }
  const caller = {
    'a format function': [S({ a: { type: 'string', format: 'gives' }, size: int }, ['a', 'size']), fn],
    'a custom keyword': [S({ a: { type: 'string', gives: true }, size: int }, ['a', 'size']), kw],
    'a custom keyword on the object': [S({ a: { type: 'object', gives: true, properties: { x: int } }, size: int }, ['a', 'size']), kw],
  }
  for (const [name, [s, opts]] of Object.entries(caller)) for (const more of [{}, { engine: 'interpreter' }]) {
    const a = name.endsWith('object') ? { x: 1 } : 'x'
    for (const m of ['isValidObject', 'validate']) {
      const v = new Validator(s, { ...opts, ...more }); const check = bool((d) => v[m](d))
      for (const [d, want] of [[{ a, size: 1 }, true], [{ a }, false]]) {
        let got
        try { got = check(d) } finally { off() }
        n++
        if (got !== want) wrong.push(`${name}, ${m}${more.engine ? ', interpreter' : ''}: ${got}`)
      }
    }
  }
  const known = require('./fixtures/required-after-caller-code.ir-known.json')
  const irWrong = wrong.filter((w) => w.startsWith('ir ')).sort()
  if (process.env.LIST) console.log(JSON.stringify(irWrong, null, 1))
  assert.deepStrictEqual(irWrong.filter((w) => !known.includes(w)).slice(0, 12), [], 'ir: wrong answers not in the known list')
  assert.deepStrictEqual(known.filter((w) => !irWrong.includes(w)).slice(0, 12), [], 'ir: listed as known, now right: write the list again')
  const rest = wrong.filter((w) => !w.startsWith('ir '))
  assert.deepStrictEqual(rest.slice(0, 12), [], `${rest.length} of ${n} wrong`)
  console.log(`ok required names after the caller's code: ${n} answers, ${irWrong.length} of them the listed ir limitation`)
}
main().catch((e) => { console.error(e.message.slice(0, 4000)); process.exit(1) })
