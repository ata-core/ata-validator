// Filling defaults settles: a second pass over a filled document adds nothing,
// on every path that fills. A default whose own filling would need the same
// default again, without end, is left out; it was filled one level deeper on
// each call (SchemaStore's renovate schema: 20 KB, 2.8 MB, 389 MB, out of
// memory). And a `$ref` is followed however it is written (a URI, a relative
// one, an anchor), as validation follows it, by every path alike.
import assert from 'node:assert'
import { createRequire } from 'node:module'
import { compileClosures, specialize, tableModule } from '../lib/ir/index.mjs'
const require = createRequire(import.meta.url)
const Module = require('module')
const { Validator } = require('..')
const { toStandaloneModule } = require('../build.js')
const Full = require('../lib/validator-full.js')
const Small = require('../lib/validator-small.js')
const small = Small.Validator || Small, full = Full.Validator || Full
small.use(...['defaults', 'patterns', 'draft7'].map((n) => require(`../lib/features/${n}.js`)[n]))

const kernels = new URL('../lib/kernels/index.mjs', import.meta.url).href
const load = (src) => import('data:text/javascript,' + encodeURIComponent(src.replaceAll('"ata-validator/kernels"', JSON.stringify(kernels))))
const O = { useDefaults: true }
const check = (v) => (d) => v.validate(d).valid
let n = 0
const PATHS = {
  generated: (s) => check(new Validator(s, O)),
  interpreter: (s) => check(new Validator(s, { ...O, engine: 'interpreter' })),
  full: (s) => check(new full(s, O)),
  small: (s) => check(new small(s, O)),
  build: (s) => {
    const m = new Module('settle-' + n)
    m._compile(toStandaloneModule(s, { format: 'cjs' }), new URL(`./.settle-${n++}.cjs`, import.meta.url).pathname)
    return (d) => { m.exports.applyDefaults?.(d); return m.exports.validate(d).valid }
  },
  ir: async (s) => check(await load(specialize(s, O))),
  closures: (s) => check(compileClosures(s, O)),
  table: async (s) => check(await load(tableModule(s, O))),
}
let checked = 0
async function same (name, schema, doc, want, valid) {
  for (const [path, make] of Object.entries(PATHS)) {
    const f = await make(schema), d = structuredClone(doc)
    const ok = f(d)
    assert.deepStrictEqual(d, want, `${name}, ${path}: first pass`)
    if (valid !== undefined) assert.strictEqual(ok, valid, `${name}, ${path}: verdict`)
    f(d)
    assert.deepStrictEqual(d, want, `${name}, ${path}: second pass`)
    checked++
  }
}

// ---- Defaults that lead back into themselves ----
const tree = { properties: { name: { default: 'x' }, child: { $ref: '#', default: {} } } }
await same('a tree node', tree, {}, { name: 'x' })
await same('a tree node with children', tree, { child: { child: {} } }, { name: 'x', child: { name: 'x', child: { name: 'x' } } })
await same('by its URI', { $id: 'http://x.test/r', properties: { name: { default: 'x' }, child: { $ref: 'http://x.test/r', default: {} } } }, { child: {} }, { name: 'x', child: { name: 'x' } })
await same('two schemas in turn', { $ref: '#/$defs/a', $defs: { a: { properties: { b: { $ref: '#/$defs/b', default: {} } } }, b: { properties: { n: { default: 1 }, a: { $ref: '#/$defs/a', default: {} } } } } }, { b: {} }, { b: { n: 1 } })
await same('an array default', { properties: { n: { default: 1 }, a: { items: { $ref: '#' }, default: [{}] } } }, { a: [{}] }, { n: 1, a: [{ n: 1 }] })
await same('the default and the reference in two allOf members', { allOf: [{ properties: { p: { default: {} }, q: { default: {} } } }, { properties: { p: { $ref: '#' }, q: { $ref: '#' } } }] }, { p: {} }, { p: {} })
await same('through a dependent schema', { properties: { t: { default: 1 } }, dependentSchemas: { t: { properties: { c: { $ref: '#', default: {} } } } } }, {}, { t: 1 })
await same('through additionalProperties', { properties: { n: { default: 1 }, m: { additionalProperties: { $ref: '#' }, default: { k: {} } } } }, { m: { z: {} } }, { n: 1, m: { z: { n: 1 } } })
// One that names another which does: filled, without the endless part.
await same('a default beside the loop', { properties: { root: { $ref: '#/$defs/s', default: {} } }, $defs: { s: tree.properties && { properties: { name: { default: 'x' }, child: { $ref: '#/$defs/s', default: {} } } } } }, {}, { root: { name: 'x' } })
// Recursive, but each default ends: filled whole at the first pass.
await same('a default that closes itself', { properties: { a: { default: 1 }, child: { $ref: '#', default: { child: null } } } }, {}, { a: 1, child: { a: 1, child: null } })
await same('a default with elements of the same schema', { properties: { root: { $ref: '#/$defs/s', default: { kids: [{}] } } }, $defs: { s: { properties: { n: { default: 1 }, kids: { items: { $ref: '#/$defs/s' } } } } } }, {}, { root: { n: 1, kids: [{ n: 1 }] } })
// No default repeats, but the schema does: ir took a definition met on the way
// round for one that leads to no default.
await same('a default found late on a cycle', { $ref: '#/$defs/a', $defs: { a: { properties: { b: { $ref: '#/$defs/b' }, c: { properties: { d: { default: 1 } } } } }, b: { properties: { a: { $ref: '#/$defs/a' } } } } }, { b: { a: { c: {} } } }, { b: { a: { c: { d: 1 } } } })
// Every definition's default leads to every other: one pass, no permutations.
{
  const names = [...'abcdefghijkl'], $defs = {}
  for (const a of names) $defs[a] = { properties: { v: { default: a }, ...Object.fromEntries(names.map((b) => ['to_' + b, { $ref: '#/$defs/' + b, default: {} }])) } }
  await same('twelve schemas in one knot', { $ref: '#/$defs/a', $defs }, { to_b: {} }, { v: 'a', to_b: { v: 'b' } })
}
// The answer is the schema's, not the order of the documents a validator met.
{
  const s = { properties: { x: { $ref: '#/$defs/x', default: {} }, e: { $ref: '#/$defs/e', default: {} } }, $defs: { x: { properties: { e: { $ref: '#/$defs/e', default: {} } } }, e: { properties: { e: { $ref: '#/$defs/e', default: {} }, x: { $ref: '#/$defs/x', default: {} } } } } }
  const docs = [{}, { x: {} }, { e: {} }, { e: { x: {} } }, { x: { e: {} } }]
  for (const engine of ['auto', 'interpreter']) {
    const used = new Validator(s, { ...O, ...(engine === 'interpreter' ? { engine } : {}) })
    for (const d of docs) used.validate(structuredClone(d))
    for (const d of docs) {
      const a = structuredClone(d), b = structuredClone(d)
      used.validate(a); new Validator(s, { ...O, ...(engine === 'interpreter' ? { engine } : {}) }).validate(b)
      assert.deepStrictEqual(a, b, 'a used validator and a new one, ' + JSON.stringify(d))
    }
  }
}

// A loop closed by two schemas that reach the same value from different
// enclosing ones is not recognized. It adds two levels at a call; filled to the
// end, one call wrote until memory ran out.
{
  const s = { properties: { p: { properties: { q: { default: {} }, r: { default: {} } }, dependentSchemas: { p: { $ref: '#/$defs/b' } }, default: { p: null } } }, $defs: { b: { patternProperties: { '^[pq]$': { properties: { r: { $ref: '#' } }, allOf: [{ $ref: '#' }, { $ref: '#/$defs/b' }] } } } } }
  const want = {}
  new Validator(s, O).validate(want)
  assert.ok(JSON.stringify(want).length < 200, 'one call stays small: ' + JSON.stringify(want).length)
  for (const [path, make] of Object.entries(PATHS)) { const d = {}; (await make(s))(d); assert.deepStrictEqual(d, want, 'the unrecognized loop, ' + path); checked++ }
}

// What a `$ref` names, by the engine's resolver (a Validator) and by the one
// that modules carry: the same object, for every way to write one.
{
  const { targetsOf: engine } = require('../lib/engine-shared.js')
  const { targetsOf: carried } = await import('../lib/kernels/local-refs.mjs')
  const e = { $id: 'http://x.test/e', $ref: '#/group/item', group: { item: { properties: { q: { $ref: '#/group/two' } } }, two: { default: 1 } } }
  const s = { $id: 'http://x.test/r', $defs: { e, a: { $anchor: 'here' }, 'x/y~z%': { default: 2 }, n: { default: 3 } }, group: { two: {} } }
  const a = engine(s), b = carried(s)
  const names = [['#', s], ['', s], ['#here', s.$defs.a], ['#/$defs/n', s.$defs.n], ['#/definitions/n', s.$defs.n], ['#/$defs/x~1y~0z%25', s.$defs['x/y~z%']], ['e', e], ['http://x.test/e', e], ['http://x.test/e#/group/two', e.group.two], ['r#here', s.$defs.a], ['#nope', null], ['#/nope', null], ['#/$defs/n/default', null], ['#/toString', null], ['#/%', null], ['http://[', null], ['other', null]]
  for (const [$ref, want] of names) {
    assert.strictEqual(a({ $ref }), want, 'the engine on ' + $ref)
    assert.strictEqual(b({ $ref }), want, 'a module on ' + $ref)
  }
  // Inside the embedded resource, through a name no keyword reads.
  for (const t of [a, b]) { assert.strictEqual(t(e), e.group.item); assert.strictEqual(t(e.group.item.properties.q), e.group.two) }
}

// Seeded recursive schemas and documents: settled after one pass, and every
// path the same.
{
  let x = 0x5e771e
  const rnd = (k) => { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; return (x >>> 0) % k }
  const pick = (a) => a[rnd(a.length)]
  const ref = () => ({ $ref: '#/$defs/' + pick(['a', 'b', 'c']) })
  const value = (d) => pick([() => ({}), () => ({ p: null }), () => ({ q: 1 }), () => (d ? { p: value(d - 1) } : {}), () => [{}]])()
  const def = () => {
    const properties = {}
    for (const k of ['p', 'q', 'r']) if (rnd(4)) properties[k] = pick([() => ({ default: rnd(9) }), ref, () => ({ ...ref(), default: value(2) }), () => ({ items: ref(), default: [value(1)] })])()
    return rnd(4) ? { properties } : { properties, additionalProperties: ref() }
  }
  const doc = (d) => { const o = {}; for (const k of ['p', 'q', 'r', 'z']) if (rnd(2) && d) o[k] = pick([() => doc(d - 1), () => [doc(d - 1)], () => 1])(); return o }
  for (let i = 0; i < 120; i++) {
    const s = { ...ref(), $defs: { a: def(), b: def(), c: def() } }
    for (const d of [{}, doc(3), doc(3)]) {
      const want = structuredClone(d)
      new Validator(s, O).validate(want)
      await same('seeded ' + JSON.stringify(s) + ' on ' + JSON.stringify(d), s, d, want)
    }
  }
}

// ---- A reference, however it is written ----
const N = { type: 'object', properties: { k: { default: 1 } }, required: ['k'] }
const on = (ref, def = N, x) => ({ $id: 'http://x.test/r', type: 'object', properties: { p: { $ref: ref } }, $defs: { n: def }, ...x })
for (const [name, schema] of Object.entries({
  'a pointer': on('#/$defs/n'),
  'an absolute URI': on('http://x.test/r#/$defs/n'),
  'a relative URI': on('r#/$defs/n'),
  'an anchor': on('#n', { $anchor: 'n', ...N }),
  'an anchor by URI': on('http://x.test/r#n', { $anchor: 'n', ...N }),
  'an anchor without $id': { properties: { p: { $ref: '#n' } }, $defs: { n: { $anchor: 'n', ...N } } },
  'a $dynamicAnchor': on('#n', { $dynamicAnchor: 'n', ...N }),
  'an embedded $id': on('e', { $id: 'e', ...N }),
  'an embedded $id in another place': on('/s/e#/$defs/m', { $id: 's/e', $defs: { m: N } }),
  'a pointer inside an embedded $id': on('e', { $id: 'e', $ref: '#/$defs/m', $defs: { m: N } }),
  'an anchor of an embedded $id': on('e#m', { $id: 'e', $defs: { m: { $anchor: 'm', ...N } } }),
  'a definition named default': on('#n', undefined, { $defs: { default: { $anchor: 'n', ...N } } }),
  'a draft-07 anchor': { $schema: 'http://json-schema.org/draft-07/schema#', properties: { p: { $ref: '#n' } }, definitions: { n: { $id: '#n', ...N } } },
})) await same(name, schema, { p: {} }, { p: { k: 1 } }, true)
// The same anchor in two resources: each reference reads its own.
await same('an anchor per resource', { $id: 'http://x.test/r', properties: { p: { $ref: '#n' }, q: { $ref: 'e' } }, $defs: { a: { $anchor: 'n', properties: { k: { default: 'outer' } } }, e: { $id: 'e', $ref: '#n', $defs: { a: { $anchor: 'n', properties: { k: { default: 'inner' } } } } } } }, { p: {}, q: {} }, { p: { k: 'outer' }, q: { k: 'inner' } })

// A registered document: the paths that take one agree. Followed from the root
// and from its properties, as before; from anywhere deeper it is not.
const schemas = [{ $id: 'http://x.test/d', ...N }]
for (const [name, schema, doc, want] of [
  ['a property', on('d'), { p: {} }, { p: { k: 1 } }],
  ['the root', { $ref: 'http://x.test/d' }, {}, { k: 1 }],
  ['an allOf member', { allOf: [{ $ref: 'http://x.test/d' }] }, {}, {}],
]) {
  const all = {
    generated: new Validator(schema, { ...O, schemas }), interpreter: new Validator(schema, { ...O, schemas, engine: 'interpreter' }),
    full: new full(schema, { ...O, schemas }), small: new small(schema, { ...O, schemas }),
    closures: compileClosures(schema, { ...O, schemas }), ir: await load(specialize(schema, { ...O, schemas })),
  }
  for (const [path, v] of Object.entries(all)) for (const pass of [1, 2]) {
    const d = structuredClone(doc)
    for (let i = 0; i < pass; i++) v.validate(d)
    assert.deepStrictEqual(d, want, `registered, ${name}, ${path}, pass ${pass}`)
    checked++
  }
}

// ---- parse() ----
// It refuses a recursive reference, so no default there repeats. (An object
// default that lacks members with defaults of their own is handed back as
// written; validate() fills them. Not settled here.)
{
  const s = { type: 'object', additionalProperties: false, properties: { a: { type: 'integer', default: 1 }, o: { type: 'object', additionalProperties: false, default: { m: 1, b: 3 }, properties: { m: { type: 'integer' }, b: { type: 'integer', default: 2 } } } } }
  const v = new Validator(s, O), once = v.parse({})
  assert.deepStrictEqual(v.parse(once), once)
  assert.throws(() => new Validator({ type: 'object', additionalProperties: false, properties: { name: { type: 'string', default: 'x' }, child: { $ref: '#', default: {} } } }, O).parse({}), /parse\(\) is not available/)
}
console.log(`ok: defaults settle at the first pass and follow every form of reference, ${checked} comparisons over ${Object.keys(PATHS).length} paths`)
