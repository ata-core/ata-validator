'use strict'
// docs/COMPOSITION.md: which engine answers each way of composing six parts,
// and the time per validate(). node benchmark/bench_composition_shapes.js [tree] [time]
const tree = process.argv.slice(2).find((a) => a !== 'time')
const root = require('path').resolve(tree || require('path').join(__dirname, '..')), timing = process.argv.includes('time')
const { Validator } = require(root)
const jc = require(root + '/lib/js-compiler.js')
const D = 'https://json-schema.org/draft/2020-12/schema'
const NAMES = ['identity', 'pricing', 'dimensions', 'seo', 'media', 'stock']
const body = () => ({ type: 'object', properties: { a: { type: 'string' }, b: { type: 'integer' }, c: { type: 'string', minLength: 1 }, d: { type: 'boolean' } }, required: ['a', 'b'], additionalProperties: false })
const mod = (n, o) => ({ ...(o.schema ? { $schema: D } : {}), ...(o.id ? { $id: o.id === 'rel' ? n + '.json' : 'https://example.com/' + n } : {}), ...body() })
const inline = (o) => ({ $schema: D, type: 'object', properties: Object.fromEntries(NAMES.map((n) => [n, mod(n, o)])), required: NAMES, additionalProperties: false })
const defs = (o) => ({ $schema: D, type: 'object', $defs: Object.fromEntries(NAMES.map((n) => [n, mod(n, o)])), properties: Object.fromEntries(NAMES.map((n) => [n, { $ref: '#/$defs/' + n }])), required: NAMES, additionalProperties: false })
const byId = (o) => ({ $schema: D, type: 'object', $defs: Object.fromEntries(NAMES.map((n) => [n, mod(n, { ...o, id: 'abs' })])), properties: Object.fromEntries(NAMES.map((n) => [n, { $ref: 'https://example.com/' + n }])), required: NAMES, additionalProperties: false })
const registered = () => [{ $schema: D, type: 'object', properties: Object.fromEntries(NAMES.map((n) => [n, { $ref: 'https://example.com/' + n }])), required: NAMES, additionalProperties: false }, { schemas: NAMES.map((n) => mod(n, { id: 'abs', schema: true })) }]
const V = {
  'inline, plain': [inline({})],
  'inline, $schema on each': [inline({ schema: true })],
  'inline, absolute $id on each': [inline({ id: 'abs' })],
  'inline, $id and $schema on each': [inline({ id: 'abs', schema: true })],
  'inline, relative $id on each': [inline({ id: 'rel' })],
  '$defs + $ref by pointer': [defs({})],
  '$defs + $ref by pointer, $id on each def': [defs({ id: 'abs' })],
  '$defs with $id, $ref by $id': [byId({})],
  'schemas option, $ref by $id': registered(),
}
const doc = Object.fromEntries(NAMES.map((k) => [k, { a: 'x', b: 1, c: 'y', d: true }]))
const bad = { ...doc, pricing: { a: 'x', b: 1, zz: 1 } }
for (const [name, [schema, opts]] of Object.entries(V)) {
  const v = new Validator(schema, opts)
  const map = opts ? new Map(opts.schemas.map((s) => [s.$id, s])) : undefined
  const cg = jc.compileToJSCodegen(schema, map) ? 'code' : 'declined'
  const e = v.validate(bad).errors[0]
  let ns = ''
  if (timing) {
    for (let i = 0; i < 50000; i++) v.validate(doc)
    const xs = []; for (let r = 0; r < 9; r++) { const t = process.hrtime.bigint(); for (let i = 0; i < 200000; i++) v.validate(doc); xs.push(Number(process.hrtime.bigint() - t) / 200000) }
    xs.sort((a, b) => a - b); ns = xs[4].toFixed(1) + ' ns'
  }
  console.log(name.padEnd(42), 'engine', v.engine().padEnd(11), 'compileToJSCodegen', cg.padEnd(8), 'valid', v.validate(doc).valid, '|', e.instancePath, e.keyword, JSON.stringify(e.params), ns)
}
