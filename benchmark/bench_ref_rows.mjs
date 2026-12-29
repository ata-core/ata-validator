// Reference rows for the release regression gate: the same parts written inline and reached by $ref,
// and the shapes real schemas use references in. Each row runs in a process of its own (a shared
// process would hand every row's call sites the shapes of the others), times validate() and
// isValidObject() on a valid and an invalid document, and prints the median of seven blocks.
//
//   node benchmark/bench_ref_rows.mjs                 every row, this tree
//   node benchmark/bench_ref_rows.mjs defs            rows whose name matches
//   ATA_TREE=<dir> node benchmark/bench_ref_rows.mjs  another tree or package
//
// The rig that compares releases (interleaved arms, an A/A arm, load checks) imports ROWS from here.
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

const D = 'https://json-schema.org/draft/2020-12/schema'
const NAMES = ['identity', 'pricing', 'dimensions', 'seo', 'media', 'stock']
const part = (closed = true, req = true) => ({ type: 'object', properties: { a: { type: 'string' }, b: { type: 'integer' }, c: { type: 'string', minLength: 1 }, d: { type: 'boolean' } }, ...(req ? { required: ['a', 'b'] } : {}), ...(closed ? { additionalProperties: false } : {}) })
const root = (props, closed, req, extra = {}) => ({ $schema: D, type: 'object', ...extra, properties: props, ...(req ? { required: Object.keys(props) } : {}), ...(closed ? { additionalProperties: false } : {}) })
const leaf = { a: 'x', b: 1, c: 'y', d: true }
const six = () => Object.fromEntries(NAMES.map((k) => [k, { ...leaf }]))
const sixExtra = () => ({ ...six(), pricing: { a: 'x', b: 1, zz: 1 } })
const sixType = () => ({ ...six(), stock: { a: 'x', b: 'one', c: 'y', d: true } })
const defs = (f) => Object.fromEntries(NAMES.map((n) => [n, f(n)]))

// [name, () => [schema, valid, invalid]]; a schema set is [schemas[], valids[], invalids[]].
export const ROWS = []
const row = (name, make) => ROWS.push([name, make])
// C closed (additionalProperties: false), O open; R required lists, N none.
for (const [tag, closed, req] of [['CR', true, true], ['OR', false, true], ['CN', true, false], ['ON', false, false]]) {
  row(`six parts inline ${tag}`, () => [root(defs(() => part(closed, req)), closed, req), six(), closed ? sixExtra() : sixType()])
  row(`six parts in $defs by $ref ${tag}`, () => [root(defs((n) => ({ $ref: '#/$defs/' + n })), closed, req, { $defs: defs(() => part(closed, req)) }), six(), closed ? sixExtra() : sixType()])
}
row('six parts by $id', () => [root(defs((n) => ({ $ref: 'https://example.com/' + n })), true, true, { $defs: defs((n) => ({ $id: 'https://example.com/' + n, ...part() })) }), six(), sixExtra()])
row('six parts by $ref under allOf', () => [root(defs((n) => ({ allOf: [{ $ref: '#/$defs/' + n }] })), true, true, { $defs: defs(() => part()) }), six(), sixExtra()])
row('six parts by $ref or null', () => [root(defs((n) => ({ anyOf: [{ $ref: '#/$defs/' + n }, { type: 'null' }] })), true, true, { $defs: defs(() => part()) }), six(), sixExtra()])
row('one definition twice', () => [root({ billing: { $ref: '#/$defs/addr' }, shipping: { $ref: '#/$defs/addr' }, id: { type: 'integer' } }, true, true, { $defs: { addr: part() } }), { billing: { ...leaf }, shipping: { ...leaf }, id: 7 }, { billing: { ...leaf }, shipping: { a: 'x', b: 1, zz: 1 }, id: 7 }])
const tree = (n) => n === 0 ? { name: 'leaf', children: [] } : { name: 'n' + n, children: [tree(n - 1), tree(n - 1)] }
row('recursive tree by $ref #', () => [{ $schema: D, type: 'object', properties: { name: { type: 'string' }, children: { type: 'array', items: { $ref: '#' } } }, required: ['name', 'children'], additionalProperties: false }, tree(3), (() => { const t = tree(3); t.children[1].children[1].children[0].name = 5; return t })()])
row('scalar definition ten times', () => { const p = Object.fromEntries(Array.from({ length: 10 }, (_, i) => ['f' + i, { $ref: '#/$defs/name' }])); const v = Object.fromEntries(Array.from({ length: 10 }, (_, i) => ['f' + i, 'value' + i])); return [root(p, true, true, { $defs: { name: { type: 'string', minLength: 1, maxLength: 64 } } }), v, { ...v, f9: '' }] })
row('references two deep', () => [root({ order: { $ref: '#/$defs/outer' }, n: { type: 'integer' } }, true, true, { $defs: { outer: { type: 'object', properties: { p: { $ref: '#/$defs/inner' }, q: { $ref: '#/$defs/inner' }, k: { type: 'integer' } }, required: ['p', 'q', 'k'], additionalProperties: false }, inner: part() } }), { order: { p: { ...leaf }, q: { ...leaf }, k: 1 }, n: 2 }, { order: { p: { ...leaf }, q: { a: 'x', b: 1, zz: 1 }, k: 1 }, n: 2 }])
const components = (base) => {
  const ref = (n) => ({ $ref: base + n })
  return {
    Category: { type: 'object', properties: { id: { type: 'integer', minimum: 0 }, name: { type: 'string' } }, required: ['id', 'name'] },
    Tag: { type: 'object', properties: { id: { type: 'integer' }, name: { type: 'string', maxLength: 32 } }, required: ['id'] },
    Pet: { type: 'object', properties: { id: { type: 'integer', minimum: 1 }, name: { type: 'string', minLength: 1 }, category: ref('Category'), photoUrls: { type: 'array', items: { type: 'string' } }, tags: { type: 'array', items: ref('Tag') }, status: { type: 'string', enum: ['available', 'pending', 'sold'] } }, required: ['id', 'name', 'photoUrls'] },
    Owner: { type: 'object', properties: { id: { type: 'integer' }, email: { type: 'string', minLength: 3 }, address: ref('Address') }, required: ['id', 'email'] },
    Address: { type: 'object', properties: { street: { type: 'string' }, city: { type: 'string' }, zip: { type: 'string', maxLength: 10 } }, required: ['city'] },
  }
}
const pet = (i) => ({ id: i + 1, name: 'pet' + i, category: { id: 1, name: 'dogs' }, photoUrls: ['u'], tags: [{ id: 1, name: 't' }, { id: 2 }], status: 'available' })
const petsDoc = () => ({ owner: { id: 1, email: 'a@b.c', address: { street: 's', city: 'c', zip: '123' } }, pets: [pet(0), pet(1), pet(2)] })
const petsBad = () => { const d = petsDoc(); d.pets[2].status = 'lost'; return d }
row('components under #/components/schemas', () => { const b = '#/components/schemas/'; return [{ $schema: D, type: 'object', components: { schemas: components(b) }, properties: { owner: { $ref: b + 'Owner' }, pets: { type: 'array', items: { $ref: b + 'Pet' } } }, required: ['owner', 'pets'] }, petsDoc(), petsBad()] })
row('components under $defs', () => { const b = '#/$defs/'; return [{ $schema: D, type: 'object', $defs: components(b), properties: { owner: { $ref: b + 'Owner' }, pets: { type: 'array', items: { $ref: b + 'Pet' } } }, required: ['owner', 'pets'] }, petsDoc(), petsBad()] })
// A set of 258 small object schemas converted from a schema library, each reaching shared definitions
// by reference in the two shapes converters write: definitions + "#/definitions/X", and a repeated
// part referenced by pointer to where it first appeared ("#/properties/billing"). Each schema is its
// own Validator, called in turn, as a server holding many exported schemas does.
row('set of 258 converted schemas', () => {
  const D7 = 'http://json-schema.org/draft-07/schema#'
  const DEF = {
    Address: { type: 'object', properties: { street: { type: 'string', minLength: 1 }, city: { type: 'string' }, zip: { type: 'string', maxLength: 10 }, country: { type: 'string', enum: ['TR', 'DE', 'US', 'FR'] } }, required: ['street', 'city', 'country'], additionalProperties: false },
    Money: { type: 'object', properties: { amount: { type: 'number', minimum: 0 }, currency: { type: 'string', enum: ['TRY', 'EUR', 'USD'] } }, required: ['amount', 'currency'], additionalProperties: false },
    Contact: { type: 'object', properties: { email: { type: 'string', minLength: 3 }, phone: { type: 'string' } }, required: ['email'], additionalProperties: false },
    Id: { type: 'string', minLength: 1, maxLength: 64 },
    Tags: { type: 'array', items: { type: 'string' }, maxItems: 20 },
  }
  const VAL = { Address: { street: 's', city: 'c', country: 'TR' }, Money: { amount: 10, currency: 'EUR' }, Contact: { email: 'a@b.c' }, Id: 'id-1', Tags: ['a', 'b'] }
  const BAD = { Address: { street: 's', city: 'c', country: 'XX' }, Money: { amount: -1, currency: 'EUR' }, Contact: { phone: '1' }, Id: '', Tags: [1] }
  const kinds = Object.keys(DEF); const copy = (x) => JSON.parse(JSON.stringify(x))
  const schemas = [], goods = [], bads = []
  for (let i = 0; i < 258; i++) {
    const n = 3 + (i % 5), props = {}, defs = {}, doc = {}, req = [], pointer = i % 2 === 1, first = {}
    for (let j = 0; j < n; j++) {
      const k = kinds[(i + j * 3) % kinds.length], name = k.toLowerCase() + j
      if (pointer) { if (first[k]) props[name] = { $ref: '#/properties/' + first[k] }; else { props[name] = copy(DEF[k]); first[k] = name } } else { props[name] = { $ref: '#/definitions/' + k }; defs[k] = DEF[k] }
      doc[name] = copy(VAL[k])
      if ((i + j) % 4 !== 3) req.push(name)
    }
    props.kind = { type: 'string', const: 'k' + i }; doc.kind = 'k' + i; req.push('kind')
    const s = { $schema: D7, type: 'object', properties: props, required: req, additionalProperties: false }
    if (!pointer) s.definitions = copy(defs)
    const bad = copy(doc); const bk = Object.keys(doc)[(i * 7) % n]; bad[bk] = copy(BAD[kinds.find((k) => bk.startsWith(k.toLowerCase()))])
    schemas.push(s); goods.push(doc); bads.push(bad)
  }
  return [schemas, goods, bads]
})

// ---- one row in one process -------------------------------------------------
function measure (tree, name, method, which) {
  const require = createRequire(join(tree, 'x.js'))
  const { Validator } = require('./index.js')
  const [schema, good, bad] = ROWS.find(([n]) => n === name)[1]()
  const want = which === 'valid'
  const set = Array.isArray(schema)
  const schemas = set ? schema : [schema]
  const docs = (set ? (want ? good : bad) : [want ? good : bad]).map((d) => Array.from({ length: 16 }, () => JSON.parse(JSON.stringify(d))))
  const fns = schemas.map((s) => { const v = new Validator(s); return method === 'validate' ? (d) => v.validate(d).valid : (d) => v.isValidObject(d) })
  const n = fns.length
  for (let i = 0; i < n; i++) if (fns[i](docs[i][0]) !== want) throw new Error(`${name}: ${method} answered ${!want} on schema ${i}`)
  let j = 0, sink = 0
  const loop = (k) => { for (let i = 0; i < k; i++) { if (fns[j](docs[j][i & 15])) sink++; if (++j === n) j = 0 } }
  const t0 = process.cpuUsage().user; let warm = 0
  while (process.cpuUsage().user - t0 < 4e5) { loop(1000); warm += 1000 }
  const per = Math.max(1000, Math.round(warm / 4 / 1000) * 1000)
  const xs = []
  for (let b = 0; b < 7; b++) { const t = process.hrtime.bigint(); loop(per); xs.push(Number(process.hrtime.bigint() - t) / per) }
  xs.sort((a, b) => a - b)
  return { ns: xs[3], sink }
}

const self = fileURLToPath(import.meta.url)
if (process.argv[1] === self) {
  const tree = process.env.ATA_TREE || join(import.meta.dirname, '..')
  if (process.argv[2] === '--one') {
    console.log(JSON.stringify(measure(tree, process.argv[3], process.argv[4], process.argv[5])))
  } else {
    const filt = process.argv[2] ? new RegExp(process.argv[2]) : null
    for (const [name] of ROWS) {
      if (filt && !filt.test(name)) continue
      const cells = []
      for (const method of ['validate', 'isValidObject']) for (const which of ['valid', 'invalid']) {
        const r = JSON.parse(execFileSync(process.execPath, [self, '--one', name, method, which], { encoding: 'utf8' }).trim())
        cells.push(`${method} ${which} ${r.ns.toFixed(1)} ns`)
      }
      console.log(name.padEnd(40), cells.join('   '))
    }
  }
}
