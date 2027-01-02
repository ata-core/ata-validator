'use strict'
// The modules serverModuleFor (ata-validator/build) writes answer as the
// runtime's Validator: the same verdicts, the same error objects with the same
// keys in the same order, rich and plain, and the same Standard Schema issues,
// over the official suite in six dialects. An extension's checks are in the
// verdict, or there is no module.
const assert = require('assert')
const { Validator } = require('..')
const suite = require('./suite-loader')
const { serverModuleFor, compiledSchemaFor } = require('../build')
const runtime = require('../lib/compiled-server')
const { serverObject } = require('../lib/compiled-server-object')

// The module's text as a function of what it imports.
function load (src) {
  const head = "import { server as _ataServer } from 'ata-validator/compiled-server';\n"
  assert.ok(src.includes(head), 'the module imports its helpers and nothing else')
  assert.strictEqual(src.split(/^import /m).length, 2)
  const body = src.replace(head, '').replace(/^export const (\w+) = /gm, 'const $1 = __m.$1 = ')
  return new Function('_ataServer', `const __m = {};\n${body}\nreturn __m;`)(runtime.server)
}
// JSON, with the keys that hold undefined kept.
const show = (x) => JSON.stringify(x, (_, v) => v === undefined ? '~undefined' : v)
const attempt = (f) => { try { return f() } catch (e) { return 'throws ' + e.name } }

// Beside the suite's documents: some schemas there are never given one they refuse.
const OTHER = [null, true, 0, -1.5, '', 'zz', '12', [], [1, 'zz'], {}, { foo: 'zz', bar: null, 'a/b~c': 1 }]

let schemas = 0, declined = 0, compared = 0
const diffs = []
for (const dialect of ['draft2020-12', 'v1', 'draft2019-09', 'draft7', 'draft6', 'draft4']) {
  for (const { file, cases } of suite.files(dialect)) {
    for (const group of cases) {
      const src = serverModuleFor(group.schema)
      const plainSrc = serverModuleFor(group.schema, { plain: true })
      if (src === null) declined++; else schemas++
      for (const [text, options] of [[src, undefined], [plainSrc, { richErrors: false }]]) {
        if (text === null) continue
        const mod = load(text)
        // One in five as a module that makes its issues of the errors.
        const object = serverObject(schemas % 5 === 0 ? load(serverModuleFor(group.schema, { plain: options !== undefined, issues: false })) : mod, compiledSchemaFor(group.schema))
        const v = new Validator(group.schema, options)
        for (const t of [...group.tests, ...OTHER.map((data) => ({ description: JSON.stringify(data), data }))]) {
          // Twice: the error program keeps paths and names between reads.
          for (let round = 0; round < 2; round++) {
            const doc = () => JSON.parse(JSON.stringify(t.data))
            const pairs = [
              ['isValid', () => v.isValidObject(doc()), () => mod.isValid(doc())],
              ['validate', () => { const r = v.validate(doc()); return show([r.valid, r.errors]) }, () => { const r = mod.validate(doc()); return show([r.valid, r.errors]) }],
              ['standard', () => show(v['~standard'].validate(doc())), () => show(object['~standard'].validate(doc()))],
            ]
            for (const [what, a, b] of pairs) {
              compared++
              const want = attempt(a), got = attempt(b)
              if (want !== got) diffs.push(`${dialect}/${file} :: ${group.description} :: ${t.description} :: ${what}${options ? ' plain' : ''}\n    runtime ${String(want).slice(0, 400)}\n    module  ${String(got).slice(0, 400)}`)
            }
          }
        }
      }
    }
  }
}
assert.strictEqual(diffs.length, 0, `${diffs.length} answers differ:\n${diffs.slice(0, 8).join('\n')}`)
assert.ok(schemas > 1000, `only ${schemas} schemas were written`)

// The shape of an answer: what validate() returns for an accepted document,
// and a rejection that lists its errors once, when asked.
{
  const mod = load(serverModuleFor({ type: 'object', properties: { a: { type: 'string' } }, required: ['a'] }))
  const d = { a: 'x' }
  const ok = mod.validate(d)
  assert.deepStrictEqual(Object.keys(ok), ['valid', 'data', 'errors'])
  assert.strictEqual(ok.data, d)
  assert.ok(Object.isFrozen(ok.errors))
  const no = mod.validate({ a: 1 })
  assert.deepStrictEqual(Object.keys(no), ['valid'])
  assert.strictEqual(no.errors, no.errors)
  assert.deepStrictEqual(JSON.parse(JSON.stringify(no)).errors[0].keyword, 'type')
  // An error is the caller's: an edit reaches no later answer.
  no.errors[0].message = 'edited'
  no.errors.length = 0
  assert.strictEqual(mod.validate({ a: 1 }).errors[0].message, 'must be string')
}

// Checks beside the schema. `n` and every item of `l` have to be other than 13.
{
  const schemaOf = () => ({ type: 'object', properties: { n: { type: 'integer' }, l: { type: 'array', items: { type: 'integer', maximum: 99 } } }, required: ['n', 'l'] })
  const text = (v) => `if(${v}===_xt0.prototype.constructor.length+6)return false`
  const checksOf = (root, nodes, schema = root) => ({ held: true, schema, root, names: ['_xt0'], values: [Date], globals: ['Date'], nodes: new Map(nodes.map((n) => [n, text])) })
  const more = '(d)=>{const e=[];const no=(p)=>e.push({keyword:"x",instancePath:p,schemaPath:"",params:{},message:"no 13"});if(d&&d.n===13)no("/n");if(d&&Array.isArray(d.l))d.l.forEach((x,i)=>{if(x===13)no("/l/"+i)});return e.length?e:null}'
  const s = schemaOf()
  const src = serverModuleFor(s, { checks: checksOf(s, [s.properties.n, s.properties.l.items]), more })
  assert.ok(src !== null && src.includes('const _xt0 = Date;'))
  const mod = load(src)
  const object = serverObject(mod, s)
  for (const [d, errors] of [
    [{ n: 1, l: [2] }, null], [{ n: 13, l: [] }, ['x /n']], [{ n: 1, l: [2, 13] }, ['x /l/1']],
    [{ n: 'x', l: [13] }, ['type /n', 'x /l/0']], [{ l: [13] }, ['required ', 'x /l/0']], [{ n: 13, l: [100, 13] }, ['maximum /l/0', 'x /n', 'x /l/1']],
  ]) {
    assert.strictEqual(mod.isValid(d), errors === null)
    const r = mod.validate(d)
    assert.strictEqual(r.valid, errors === null)
    assert.deepStrictEqual(r.errors.map((e) => e.keyword + ' ' + e.instancePath), errors || [])
    const st = object['~standard'].validate(d)
    assert.deepStrictEqual(st.issues ? st.issues.map((i) => i.path.map((p) => p.key).join('/')) : null, errors && errors.map((e) => e.split(' ')[1].slice(1)))
  }
  // A pattern the engine is asked for under a property: its helper is a value there.
  const deep = { type: 'object', properties: { q: { type: 'object', properties: { s: { type: 'string', pattern: '^[a-z]+|3' } } } } }
  assert.strictEqual(load(serverModuleFor(deep)).validate({ q: { s: 'A' } }).errors[0].keyword, 'pattern')
  // The verdict alone imports nothing.
  const only = serverModuleFor(s, { verdictOnly: true, checks: checksOf(s, [s.properties.n, s.properties.l.items]) })
  assert.ok(!/^import /m.test(only))
  const is = new Function(only.replace('export const isValid =', 'return'))()
  assert.deepStrictEqual([{ n: 1, l: [2] }, { n: 13, l: [] }, { n: 1, l: [13] }].map(is), [true, false, false])
  // A place the walk does not come to, a schema the checks were not read
  // from, and checks with no list of errors: no module, never one that
  // leaves a check out.
  const u = { ...schemaOf(), $defs: { u: { type: 'string' } } }
  assert.strictEqual(serverModuleFor(u, { checks: checksOf(u, [u.properties.n, u.$defs.u]), more }), null)
  assert.strictEqual(serverModuleFor(s, { checks: checksOf(s, [s.properties.n], { type: 'object' }), more }), null)
  // Nor one whose text does not say that it keeps the schema's names apart.
  assert.strictEqual(serverModuleFor(s, { checks: { ...checksOf(s, [s.properties.n]), held: undefined }, more }), null)
  assert.throws(() => serverModuleFor(s, { checks: checksOf(s, [s.properties.n]) }), /go together/)
  // The verdict refuses and neither list has anything to say: still refused.
  const quiet = load(serverModuleFor(s, { checks: checksOf(s, [s.properties.n]), more: '()=>null' }))
  assert.strictEqual(quiet.validate({ n: 13, l: [] }).valid, false)
  assert.ok(quiet.validate({ n: 13, l: [] }).errors.length > 0)
  assert.ok(serverObject(quiet, s)['~standard'].validate({ n: 13, l: [] }).issues.length > 0)
  // A check registered on the object counts beside the module's own.
  object._extendChecks(() => ({ check: (x) => x.n !== 14, errors: (x) => x.n === 14 ? [{ keyword: 'y', instancePath: '/n', schemaPath: '', params: {}, message: 'no 14' }] : null }))
  assert.strictEqual(object.isValidObject({ n: 14, l: [] }), false)
  assert.strictEqual(object.isValidObject({ n: 13, l: [] }), false)
  assert.deepStrictEqual(object.validate({ n: 14, l: [13] }).errors.map((e) => e.message), ['no 13', 'no 14'])
  assert.deepStrictEqual(object['~standard'].validate({ n: 14, l: [] }).issues, [{ message: 'no 14', path: [{ key: 'n' }] }])
}
console.log(`ok: ${schemas} schemas written for a server (${declined} declined), ${compared} answers as the runtime gives them`)
