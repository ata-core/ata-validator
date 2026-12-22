'use strict'

// The two v1 rules of tests/test_v1_time_leap.js and
// tests/test_v1_dynamic_ref.js, on the 2.0 entries and on each 2.0 engine by
// itself:
//
// - v1 `time` takes no leap second; 2020-12 keeps it, `date-time` keeps it
//   under v1, a caller's own `time` wins, and `assertFormat: false` asserts
//   nothing.
// - v1 writes `$dynamicRef` as the bare name of a `$dynamicAnchor`, read as
//   that fragment; an error names the reference as written.
//
// The entries: index.v2.full.mjs (the small engine), index.v2.edge.mjs
// (the verdict core and the small engine, on each of its routes) and
// index.v2.core.mjs with the features featuresFor() names. A core without
// the feature a schema needs refuses it; it never answers without the check.
// A validator that tiers up (the codegen feature) answers through the 1.x
// Validator, which is asked too. The engines: lib/engine-small.js,
// lib/engine-full.js, lib/core/engine.js and lib/core/verdict.js.

const assert = require('node:assert')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const OneX = require('..').Validator

const ROOT = path.join(__dirname, '..')
const url = (f) => pathToFileURL(path.join(ROOT, f)).href
const V1 = 'https://json-schema.org/v1'
const D2020 = 'https://json-schema.org/draft/2020-12/schema'
const LEAP = ['23:59:60Z', '01:29:60+01:30', '15:59:60-08:00']
const PLAIN = ['23:59:59Z', '12:00:00+01:00']

let checks = 0

// A core of its own per set of features, as tests/test_v2_core_features.js
// loads them: its own registry and its own copy of the engine that reads it.
const FRESH = ['validator-small.js', 'groups.js', 'engine-small.js'].map((f) => path.join(ROOT, 'lib', f))
function freshCore (features) {
  for (const f of FRESH) delete require.cache[f]
  const V = require(FRESH[0]).Validator
  const engine = require(FRESH[2])
  if (features.length) V.use(...features)
  for (const f of FRESH) delete require.cache[f]
  return { V, engine }
}

// Every way a 2.0 validator can be asked, each on a validator of its own so
// that the call under test is the one that decides the route.
const ROUTES = [
  ['validate first', (v, d) => v.validate(structuredClone(d)).valid],
  ['isValidObject first', (v, d) => v.isValidObject(d)],
  ['validateJSON first', (v, d) => v.validateJSON(JSON.stringify(d)).valid],
  ['isValidJSON first', (v, d) => v.isValidJSON(JSON.stringify(d))],
  ['validate after isValidObject', (v, d) => { v.isValidObject(d); return v.validate(structuredClone(d)).valid }],
  ['isValidObject after validate', (v, d) => { v.validate(structuredClone(d)); return v.isValidObject(d) }],
  // The edge entry asks the core first once a first value has passed.
  ['validate after a passing value', (v, d, pass) => { if (pass !== undefined) assert.strictEqual(v.validate(structuredClone(pass)).valid, true, 'the passing value passes'); return v.validate(structuredClone(d)).valid }],
  ['validate, twenty calls', (v, d) => { let r; for (let i = 0; i < 20; i++) r = v.validate(structuredClone(d)).valid; return r }],
]

const tableRefused = new Set()
;(async () => {
  const F = await import(url('index.v2.features.mjs'))
  const browser = (await import(url('index.v2.full.mjs'))).Validator
  const edge = (await import(url('index.v2.edge.mjs'))).Validator
  // The full entries carry the schema-decided groups; these are options.
  browser.use(F.formatsOff, F.removeAdditional, F.codegen)
  assert.ok(edge.prototype.core, 'the edge entry carries the verdict core')
  assert.ok(!browser.prototype.core, 'the browser entry does not')
  const all = Object.keys(F).filter((k) => F[k] !== null && typeof F[k] === 'object' && k !== 'standardSchema').map((k) => F[k])
  const coreAll = freshCore(all)
  const ENTRIES = [['browser', browser], ['edge', edge], ['core, every feature', coreAll.V]]
  // The table core with every piece but lax: it refuses a reference that
  // names nothing, by name, where the entries above fail it in place.
  const table = (await import(url('tests/_table_full.mjs'))).Validator

  // One schema and document on every entry and route, and through the 1.x
  // Validator, which must say the same.
  async function expect (label, schema, doc, want, opts, pass) {
    assert.strictEqual(new OneX(schema, opts).validate(structuredClone(doc)).valid, want, `1.x, ${label}: ${JSON.stringify(doc)}`)
    for (const [name, V] of ENTRIES) {
      for (const [route, call] of ROUTES) {
        assert.strictEqual(call(new V(schema, opts), doc, pass), want, `${name}, ${label}, ${route}: ${JSON.stringify(doc)}`)
        checks++
      }
      // Tiered up: the calls go to the 1.x Validator with the code generator.
      const hot = new V(schema, opts)
      hot.validate(structuredClone(doc))
      if (await hot._tierUp()) {
        assert.ok(hot._full !== null, 'tiered up')
        assert.strictEqual(hot.validate(structuredClone(doc)).valid, want, `${name}, ${label}, tiered up, validate: ${JSON.stringify(doc)}`)
        assert.strictEqual(hot.isValidObject(doc), want, `${name}, ${label}, tiered up, isValidObject: ${JSON.stringify(doc)}`)
        checks += 2
      }
    }
    for (const [route, call] of ROUTES) {
      let got
      try { got = call(new table(schema, opts), doc, pass) } catch (e) { if (!/^ata2: cannot resolve \$dynamicRef \S+: add its schema by /.test(e.message)) throw e; tableRefused.add(e.message.split(':')[1] + ', ' + JSON.stringify(schema)); continue }
      assert.strictEqual(got, want, `table core, ${label}, ${route}: ${JSON.stringify(doc)}`)
      checks++
    }
    // The core with exactly the features featuresFor() names.
    const names = F.featuresFor(schema, opts || {})
    const exact = freshCore(names.map((n) => F[n])).V
    for (const [route, call] of ROUTES) {
      assert.strictEqual(call(new exact(schema, opts), doc, pass), want, `core with [${names}], ${label}, ${route}: ${JSON.stringify(doc)}`)
      checks++
    }
    return names
  }

  // ---- v1 time ----
  const shapes = (dialect, t) => [
    ['root', { $schema: dialect, format: 'time' }, t, undefined],
    ['property', { $schema: dialect, type: 'object', properties: { at: { type: 'string', format: 'time' } } }, { at: t }, { at: '12:00:00Z' }],
    ['behind $ref', { $schema: dialect, $defs: { t: { format: 'time' } }, properties: { at: { $ref: '#/$defs/t' } } }, { at: t }, {}],
    ['propertyNames', { $schema: dialect, propertyNames: { format: 'time' } }, { [t]: 1 }, {}],
    ['behind $dynamicRef', { $schema: dialect, $dynamicAnchor: 'node', properties: { at: { format: 'time' }, next: { $dynamicRef: '#node' } } }, { next: { at: t } }, {}],
    ['under unevaluatedProperties', { $schema: dialect, properties: { at: { format: 'time' } }, unevaluatedProperties: false }, { at: t }, {}],
    ['in an array', { $schema: dialect, type: 'array', items: { type: 'string', format: 'time' } }, ['12:00:00Z', t], ['12:00:00Z']],
  ]
  for (const t of LEAP) {
    for (const [where, schema, doc, pass] of shapes(V1, t)) {
      const names = await expect(`v1 ${where}`, schema, doc, false, undefined, pass)
      // Without the feature that checks `time`, the core refuses the schema.
      assert.ok(names.includes('formatTime'), `featuresFor() names formatTime for v1 ${where}`)
      const without = freshCore(names.filter((n) => n !== 'formatTime').map((n) => F[n])).V
      for (const [route, call] of ROUTES) {
        assert.throws(() => call(new without(schema), doc), { message: 'ata2: formatTime, Validator.use(formatTime)' }, `core without formatTime, v1 ${where}, ${route}`)
        checks++
      }
    }
    // Under `not` the wrong verdict flips: a leap second must make it pass.
    await expect('v1 under not', { $schema: V1, not: { format: 'time' } }, t, true)
    await expect('v1 under not, in a property', { $schema: V1, properties: { at: { not: { format: 'time' } } } }, { at: t }, true, undefined, {})
    // A document given through `schemas`, reached from a v1 root.
    await expect('v1 schemas document', { $schema: V1, properties: { at: { $ref: 'https://example.com/t' } } }, { at: t }, false,
      { schemas: { 'https://example.com/t': { $schema: V1, format: 'time' } } }, {})
    await expect('v1 enum beside the format', { $schema: V1, enum: [{ at: t }, { b: 1 }], properties: { at: { format: 'time' } } }, { at: t }, false, undefined, { b: 1 })
    await expect('v1 removeAdditional', { $schema: V1, type: 'object', properties: { at: { type: 'string', format: 'time' } }, additionalProperties: false }, { at: t }, false, { removeAdditional: true }, { at: '12:00:00Z' })
    // 2020-12 keeps the leap second.
    for (const [where, schema, doc, pass] of shapes(D2020, t)) await expect(`2020-12 ${where}`, schema, doc, true, undefined, pass)
    // Format as an annotation: nothing is asserted under either dialect.
    await expect('v1 assertFormat false', { $schema: V1, format: 'time' }, t, true, { assertFormat: false })
    // A caller's own `time` wins over the built-in one, and one that is not
    // a function is no check of the caller's.
    await expect('v1 user format', { $schema: V1, format: 'time' }, t, true, { formats: { time: () => true } })
    await expect('v1 user formats without time', { $schema: V1, format: 'time' }, t, false, { formats: { even: (s) => s.length % 2 === 0 } })
    // date-time keeps the leap second in v1.
    await expect('v1 date-time', { $schema: V1, format: 'date-time' }, '1998-12-31T' + t, t !== '01:29:60+01:30')
  }
  for (const t of PLAIN) for (const [where, schema, doc, pass] of shapes(V1, t)) await expect(`v1 ${where}`, schema, doc, true, undefined, pass)

  // ---- v1 $dynamicRef as a bare anchor name ----
  const dyn = [
    // The same resource: behaves like a $ref to the anchor.
    [{ $schema: V1, type: 'array', items: { $dynamicRef: 'items' }, $defs: { foo: { $dynamicAnchor: 'items', type: 'string' } } },
      [[['a', 'b'], true], [['a', 1], false]]],
    // A plain name need not be ASCII (XML NCName).
    [{ $schema: V1, type: 'array', items: { $dynamicRef: 'élément' }, $defs: { foo: { $dynamicAnchor: 'élément', type: 'string' } } },
      [[['a', 'b'], true], [['a', 1], false]]],
    // The outermost anchor on the dynamic scope wins.
    [{ $schema: V1, $id: 'https://example.com/root', $ref: 'list', $defs: {
      foo: { $dynamicAnchor: 'items', type: 'string' },
      list: { $id: 'list', type: 'array', items: { $dynamicRef: 'items' }, $defs: { items: { $dynamicAnchor: 'items' } } },
    } }, [[['a', 'b'], true], [['a', 1], false]]],
    // Under a keyword that inverts a failure, and beside unevaluated*.
    [{ $schema: V1, not: { $dynamicRef: 'str' }, $defs: { a: { $dynamicAnchor: 'str', type: 'string' } } }, [['x', false], [1, true]]],
    [{ $schema: V1, $dynamicRef: 'obj', unevaluatedProperties: false, $defs: { a: { $dynamicAnchor: 'obj', properties: { a: { type: 'string' } } } } },
      [[{ a: 'x' }, true], [{ a: 1 }, false], [{ b: 1 }, false]]],
    // The fragment form still reads as it did, under both dialects.
    [{ $schema: V1, type: 'array', items: { $dynamicRef: '#items' }, $defs: { foo: { $dynamicAnchor: 'items', type: 'string' } } },
      [[['a', 'b'], true], [['a', 1], false]]],
    [{ $schema: D2020, type: 'array', items: { $dynamicRef: '#items' }, $defs: { foo: { $dynamicAnchor: 'items', type: 'string' } } },
      [[['a', 'b'], true], [['a', 1], false]]],
    // Under 2020-12 a bare name is a relative reference to a document, here
    // one that is not there: an item fails, an empty array has none to fail.
    [{ $schema: D2020, type: 'array', items: { $dynamicRef: 'items' }, $defs: { foo: { $dynamicAnchor: 'items', type: 'string' } } },
      [[[], true], [['a'], false]]],
    // A name no resource declares resolves to nothing under v1 as well.
    [{ $schema: V1, type: 'array', items: { $dynamicRef: 'nowhere' }, $defs: { foo: { $dynamicAnchor: 'items', type: 'string' } } },
      [[[], true], [['a'], false]]],
  ]
  for (const [schema, docs] of dyn) {
    for (const [doc, want] of docs) await expect('$dynamicRef ' + JSON.stringify(schema).slice(30, 110), schema, doc, want, undefined, docs[0][1] ? docs[0][0] : undefined)
  }
  // The error of a reference that resolves to nothing names it as written,
  // as the 1.x Validator's does.
  {
    const schema = { $schema: V1, type: 'array', items: { $dynamicRef: 'nowhere' } }
    const want = new OneX(schema, { richErrors: false }).validate(['a']).errors
    assert.strictEqual(want.length, 1)
    assert.deepStrictEqual(want[0].params, { ref: 'nowhere' })
    assert.strictEqual(want[0].message, 'cannot resolve $dynamicRef nowhere')
    for (const [name, V] of ENTRIES) {
      for (const first of ['validate', 'isValidObject']) {
        const v = new V(schema, { richErrors: false })
        if (first === 'isValidObject') v.isValidObject(['a'])
        assert.deepStrictEqual(JSON.parse(JSON.stringify(v.validate(['a']).errors)), JSON.parse(JSON.stringify(want)), `${name}, ${first} first: the error names the reference as written`)
        checks++
      }
    }
  }
  // Where failing an unresolved reference in place could accept, the schema
  // is refused, with the reference as written; a name that some resource
  // declares is not unresolved.
  for (const [, V] of ENTRIES) {
    assert.throws(() => new V({ $schema: V1, not: { $dynamicRef: 'nowhere' } }).isValidObject(1), { message: 'ata2: cannot resolve $dynamicRef nowhere' })
    assert.throws(() => new V({ $schema: V1, not: { $dynamicRef: 'nowhere' } }).validate(1), { message: 'ata2: cannot resolve $dynamicRef nowhere' })
    checks += 2
  }

  // A bare name that some resource has as its `$id`: read as a URI it would
  // resolve to that resource, pass the refusal above, and then fail in place
  // as the fragment it is, which `not` turns into an acceptance. No resource
  // declares the anchor, so the schema is refused; the 1.x Validator fails
  // every value.
  for (const [schema, opts] of [
    [{ $schema: V1, $id: 'https://example.com/root', not: { $dynamicRef: 'foo' }, $defs: { x: { $id: 'foo', type: 'string' } } }, undefined],
    [{ $schema: V1, $id: 'https://example.com/root', not: { $dynamicRef: 'foo' } }, { schemas: { 'https://example.com/foo': { $schema: V1, type: 'string' } } }],
    [{ $schema: V1, $id: 'https://example.com/root', if: { $dynamicRef: 'foo' }, then: false, $defs: { x: { $id: 'foo', type: 'string' } } }, undefined],
  ]) {
    for (const d of ['x', 1]) {
      assert.strictEqual(new OneX(schema, opts).validate(d).valid, false, '1.x: ' + JSON.stringify(schema))
      assert.strictEqual(new OneX(schema, opts).isValidObject(d), false, '1.x isValidObject: ' + JSON.stringify(schema))
      for (const [name, V] of ENTRIES) {
        for (const [route, call] of ROUTES) {
          assert.throws(() => call(new V(schema, opts), d), { message: 'ata2: cannot resolve $dynamicRef foo' }, `${name}, ${route}: ${JSON.stringify(schema)}`)
          checks++
        }
      }
    }
  }

  // The same references on the table core. Without lax, a reference that
  // names nothing is refused by name. ata-validator/v2/web on the table core,
  // handed lax as rc.1's compile() had it, fails it in place or refuses the
  // schema, and never accepts.
  {
    const { compile } = await import(url('lib/core/table/web.mjs'))
    const { PIECE } = await import(url('tests/_table_pieces.mjs'))
    const web = (s, o) => compile(s, { schemas: o && o.schemas, pieces: ['dynamic', 'resources', 'draft7', 'lax', 'branches', 'order'].map((n) => PIECE[n]) })
    const nowhere = { $schema: V1, type: 'array', items: { $dynamicRef: 'nowhere' } }
    assert.throws(() => new table(nowhere).validate(['a']), { message: /^ata2: cannot resolve \$dynamicRef nowhere: add its schema by / })
    const want = new OneX(nowhere, { richErrors: false }).validate(['a']).errors
    const got = web(nowhere).validate(['a']).errors
    assert.deepStrictEqual(got.map((e) => [e.keyword, e.instancePath, e.schemaPath, e.params, e.message]), want.map((e) => [e.keyword, e.instancePath, e.schemaPath, e.params, e.message]), 'the table web engine names the reference as written')
    checks += 2
    for (const [schema, opts, ref] of [
      [{ $schema: V1, not: { $dynamicRef: 'nowhere' } }, undefined, 'nowhere'],
      [{ $schema: V1, $id: 'https://example.com/root', not: { $dynamicRef: 'foo' }, $defs: { x: { $id: 'foo', type: 'string' } } }, undefined, 'foo'],
      [{ $schema: V1, $id: 'https://example.com/root', not: { $dynamicRef: 'foo' } }, { schemas: { 'https://example.com/foo': { $schema: V1, type: 'string' } } }, 'foo'],
      [{ $schema: V1, $id: 'https://example.com/root', if: { $dynamicRef: 'foo' }, then: false, $defs: { x: { $id: 'foo', type: 'string' } } }, undefined, 'foo'],
    ]) {
      for (const d of ['x', 1]) {
        for (const [route, call] of ROUTES) {
          assert.throws(() => call(new table(schema, opts), d), { message: new RegExp('^ata2: cannot resolve \\$dynamicRef ' + ref + ': add its schema by ') }, `table core, ${route}: ${JSON.stringify(schema)}`)
          checks++
        }
        let v = null
        try { v = web(schema, opts); v.isValid(d) } catch (e) { if (!/^ata2: cannot resolve \$dynamicRef /.test(e.message)) throw e; v = null }
        if (v) { assert.strictEqual(v.isValid(d), false, 'table web engine: ' + JSON.stringify(schema)); assert.strictEqual(v.validate(d).valid, false, 'table web engine: ' + JSON.stringify(schema)) }
        checks++
      }
    }
  }

  // ---- each engine by itself ----
  const interp = require('../lib/interpreter-core')
  const full = require('../lib/engine-full')
  const ENGINES = [
    ['lib/engine-small.js', (s, o) => { const e = coreAll.engine.createSmall(s, o); return [(d) => e.isValid(d), (d) => e.validate(d).valid] }],
    ['lib/engine-full.js', (s, o) => { const e = full.createSmall(s, o); return [(d) => e.isValid(d), (d) => e.validate(d).valid] }],
    ['lib/core/engine.js', (s, o) => { const e = require('../lib/core/engine').createEngine(s, o); return [(d) => e.isValid(d), (d) => e.validate(d).valid] }],
    ['lib/core/verdict.js', (s, o) => { const v = require('../lib/core/verdict').createVerdict(s, o); assert.ok(typeof v === 'function', 'the verdict core takes the schema'); return [v] }],
  ]
  const direct = (label, schema, doc, want, o) => {
    for (const [name, make] of ENGINES) for (const f of make(schema, o)) { assert.strictEqual(f(doc), want, `${name}, ${label}: ${JSON.stringify(doc)}`); checks++ }
  }
  for (const t of LEAP) {
    for (const [where, schema, doc] of shapes(V1, t)) {
      direct(`v1 ${where}`, schema, doc, false, { v1: true })
      direct(`not v1, ${where}`, schema, doc, true, { v1: false })
      direct(`v1 ${where}, a caller's time`, schema, doc, true, { v1: true, formats: { time: () => true } })
      direct(`v1 ${where}, a caller's time that is no function`, schema, doc, false, { v1: true, formats: { time: true } })
      direct(`v1 ${where}, a caller's other format`, schema, doc, false, { v1: true, formats: { even: () => true } })
    }
    direct('v1 date-time', { format: 'date-time' }, '1998-12-31T' + t, t !== '01:29:60+01:30', { v1: true })
    direct('v1 under not', { not: { format: 'time' } }, t, true, { v1: true })
  }
  for (const [schema, docs] of dyn) for (const [doc, want] of docs) direct('$dynamicRef', schema, doc, want, { v1: schema.$schema === V1 })
  // Each engine's reading of the reference text against the interpreter's
  // (dynamicRefUri in lib/interpreter-core.js), on names, fragments, URIs
  // and text that is neither, under both dialects.
  for (const ref of ['items', 'a', '_x', 'a-b.c_d', '#items', 'other#items', 'https://example.com/s', '#/$defs/a', '', '1a', 'a b', 'a/b', 'a:b', 'élément']) {
    for (const dialect of [V1, D2020]) {
      const schema = { $schema: dialect, properties: { v: { $dynamicRef: ref } }, $defs: Object.fromEntries(['items', 'a', '_x', 'a-b.c_d', '1a', 'élément'].map((n, i) => ['d' + i, { $dynamicAnchor: n, type: 'string' }])) }
      const walk = new OneX(schema, { engine: 'interpreter' })
      for (const doc of [{ v: 'x' }, { v: 1 }, { v: { v: 1 } }, {}]) direct(`$dynamicRef ${JSON.stringify(ref)} under ${dialect}`, schema, doc, walk.validate(doc).valid, { v1: dialect === V1 })
    }
  }
  assert.strictEqual(interp._dynamicRefUri('items', true), '#items')

  // ---- ata-validator/ir on the 2.0 line ----
  // Every writer declines a v1 schema whose `time` is the built-in check
  // (null, or "ir: v1 time format"), and a caller's own `time`, given as a
  // hole or to the closures, is the check.
  {
    const ir = await import(url('lib/ir/index.mjs'))
    const leap = LEAP[0]
    for (const [where, schema, doc] of shapes(V1, leap)) {
      for (const k of ['closureModule', 'tableModule', 'tablePlan', 'specialize', 'compileClosures']) {
        for (const o of [{}, { holes: true, formats: { even: () => true } }]) {
          let r = null
          try { r = ir[k](schema, o) } catch (e) { if (!/^ir: /.test(e.message)) throw e }
          assert.strictEqual(r, null, `ata-validator/ir ${k} declines v1 ${where} (${JSON.stringify(Object.keys(o))})`)
          checks++
        }
      }
      const c = ir.compileClosures(schema, { formats: { time: () => true } })
      assert.strictEqual(c.validate(doc).valid, true, `ir closures, v1 ${where}, a caller's time`)
      checks++
    }
    for (const [where, schema, doc] of shapes(D2020, leap)) {
      assert.strictEqual(ir.compileClosures(schema, {}).validate(doc).valid, true, `ir closures, 2020-12 ${where}`)
      checks++
    }
  }

  // Two references that name nothing, which the entries above fail in place:
  // `items` under 2020-12 is a URI no resource has, `nowhere` a name no
  // resource declares.
  assert.deepStrictEqual([...tableRefused].map((r) => r.split(',')[0]).sort(), [' cannot resolve $dynamicRef items', ' cannot resolve $dynamicRef nowhere'])
  console.log(`ok: the v1 rules for time and $dynamicRef on the 2.0 entries and engines and the table core, ${checks} checks; ${tableRefused.size} schemas refused by the table core for a reference that names nothing`)
})().catch((e) => { console.error(e); process.exit(1) })
