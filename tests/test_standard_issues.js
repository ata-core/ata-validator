'use strict'

// `~standard` hands out issues built where the errors happen once a validator
// is asked often (lib/issue-site.js, issuesOf in lib/codegen-engine.js). Every
// answer has to be the one the plain errors gave before the switch: the same
// issues in the same order. Also the plain and enriched errors of a warm
// validator against a cold one, whose paths come from another place.

const assert = require('assert')
const suite = require('./suite-loader')
const { Validator } = require('..')

// So that the comparison is known to compare something.
const site = require('../lib/issue-site')
let placed = 0
const apIssue = site.apIssue
site.apIssue = (...a) => { placed++; return apIssue(...a) }

const READS = 70
let compared = 0
function same (schema, docs, options, wrap) {
  const make = () => { const v = new Validator(schema, options); return wrap ? wrap(v) : v }
  let warm
  try { warm = make(); warm.validate(null) } catch { return }
  const cold = docs.map((d) => JSON.stringify(make()['~standard'].validate(d)))
  const bad = docs.filter((d, i) => cold[i].startsWith('{"issues"'))
  if (bad.length === 0) return
  for (let i = 0; i < READS; i++) warm['~standard'].validate(bad[i % bad.length])
  // Twice: the second finds its paths kept.
  for (let n = 0; n < 2; n++) docs.forEach((d, i) => { compared++; assert.strictEqual(JSON.stringify(warm['~standard'].validate(d)), cold[i], JSON.stringify(schema).slice(0, 600)) })
  for (const richErrors of [true, false]) {
    const fresh = docs.map((d) => JSON.stringify(new Validator(schema, { ...options, richErrors }).validate(d).errors))
    const v = new Validator(schema, { ...options, richErrors })
    for (let i = 0; i < 5; i++) for (const d of bad) void v.validate(d).errors
    if (!wrap) docs.forEach((d, i) => assert.strictEqual(JSON.stringify(v.validate(d).errors), fresh[i], JSON.stringify(schema).slice(0, 600)))
  }
}

// ---- lists of many errors, in every order the document can give them ----
const image = { type: 'object', properties: { id: { type: 'number' }, type: { enum: ['a', 'b'] }, url: { type: 'string', format: 'url' } }, required: ['id', 'type', 'url'] }
const shapes = [
  { type: 'object', properties: { title: { type: 'string', minLength: 1 }, tags: { type: 'array', items: { type: 'string', maxLength: 3 } }, images: { type: 'array', items: image }, ratings: { type: 'array', items: { type: 'object', properties: { images: { type: 'array', items: image } }, required: ['images'] } } }, required: ['title', 'tags', 'images'] },
  // `required` written first, a reference, a union, keys known at run time.
  { type: 'object', required: ['title', 'images'], $defs: { image }, properties: { images: { type: 'array', items: { $ref: '#/$defs/image' } }, title: { anyOf: [{ type: 'string', minLength: 2 }, { type: 'null' }] }, ratings: { type: 'array', items: { $ref: '#/$defs/image' } }, "it's a/b~c": { type: 'number' } }, additionalProperties: { type: 'array', items: { type: 'integer' } } },
  { type: 'array', items: { type: 'array', items: { type: 'array', items: { type: 'object', properties: { a: { type: 'array', items: { type: 'integer', minimum: 3 } }, b: { type: 'string' } }, required: ['b'] } } } }
]
const bads = [{ id: 1 }, { id: 'x', type: 'c', url: 'no' }, { type: 'a', url: 3 }, 7, null, { id: 1, type: 'a', url: 'https://a.example/b' }]
const docs = [{}, null, 3]
let seed = 7
const pick = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >> 8) % n }
for (let i = 0; i < 120; i++) {
  const list = (n) => Array.from({ length: pick(n) }, () => bads[pick(bads.length)])
  docs.push({ title: ['', 'ok', 1, null][pick(4)], tags: Array.from({ length: pick(40) }, () => ['a', 1, 'long'][pick(3)]), images: list(i % 10 === 0 ? 40 : 5), ratings: [{ images: list(4) }, {}, { images: list(3) }].slice(0, pick(4)), "it's a/b~c": ['x', 1][pick(2)], other: [1, 'x', 2.5].slice(pick(3)) })
}
const deep = Array.from({ length: 40 }, () => [[[{ a: [1, 5, 'x'], b: 1 }, { a: [2] }], [{ a: 3 }]], [[4, { b: 'x', a: [pick(6), pick(6)] }]]])
for (const s of shapes) same(s, docs.concat(deep))

// ---- a check the schema does not carry, beside the schema's errors ----
const checked = (v) => {
  v._extendValidate(() => ({ check: (d) => !(d && d.title === 'ok'), errors: (d) => (d && d.title === 'ok' ? [{ keyword: 'x', instancePath: '/title', schemaPath: '', params: {}, message: 'taken' }] : null) }))
  return v
}
same(shapes[0], docs, undefined, checked)

// ---- issues are the caller's own: editing one leaves the next answer alone ----
{
  const v = new Validator(shapes[0])
  const doc = { title: '', tags: [1, 2], images: [] }
  for (let i = 0; i < READS; i++) v['~standard'].validate(doc)
  const a = v['~standard'].validate(doc)
  const text = JSON.stringify(a)
  a.issues[0].message = 'changed'; a.issues.pop()
  assert.strictEqual(JSON.stringify(v['~standard'].validate(doc)), text)
  assert.deepStrictEqual(Object.keys(v['~standard'].validate(doc).issues[0]), ['message', 'path'])
}

// ---- the official suite ----
for (const dialect of ['draft2020-12', 'draft7', 'v1']) {
  for (const c of suite.cases(dialect, { which: 'all' })) same(c.schema, c.tests.map((t) => t.data), { schemas: suite.registry(c) })
}
assert.ok(compared > 3000, 'compared ' + compared)
assert.ok(placed > 3000, 'issues built in place: ' + placed)
console.log(`ok - standard issues: ${compared} answers the same as the plain errors, ${placed} issues built in place`)
