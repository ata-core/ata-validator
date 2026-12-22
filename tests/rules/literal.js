'use strict'

// The rule `literal`: a value the schema holds (const, enum, default) reaches
// the check as the value JSON.parse built. A module writes that value into
// its text, and a member named `__proto__` written in an object literal sets
// the prototype of the object rather than a member of it.
//
// `reference` is written from the rule and calls nothing of the package:
// equality over Object.getOwnPropertyNames.

const J = JSON.stringify
const P = JSON.parse
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const own = (o) => Object.getOwnPropertyNames(o)
function equal (a, b) {
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((x, i) => equal(x, b[i]))
  if (!isObj(a) || !isObj(b)) return a === b
  const names = own(a)
  return names.length === own(b).length && names.every((k) => Object.prototype.hasOwnProperty.call(b, k) && equal(a[k], b[k]))
}

const VALUES = [
  '{"__proto__":1}', '{"__proto__":null}', '{"__proto__":{"a":1}}', '{"a":{"__proto__":1}}', '[{"__proto__":1}]',
  '{"constructor":1}', '{"toString":1}', J('a\u2028b\u2029c'), J({ 'k\u2028': '\u2029' }), '-0', '1e21', '{"":1}',
  // The name as a value, which an object literal holds as it is.
  '"__proto__"', '{"a":"__proto__"}', '["__proto__"]', '{"\\"__proto__":1}', '{"a":1,"__proto__":{"__proto__":2}}',
]

// The same members on an object without a prototype, however deep.
const bare = (v) => {
  if (Array.isArray(v)) return v.map(bare)
  if (!isObj(v)) return v
  const o = Object.create(null)
  for (const k of own(v)) Object.defineProperty(o, k, { value: bare(v[k]), enumerable: true, writable: true, configurable: true })
  return o
}
// What an object literal made of the text: a `__proto__` member lost.
const lost = (v) => {
  if (Array.isArray(v)) return v.map(lost)
  if (!isObj(v)) return v
  const o = {}
  for (const k of own(v)) if (k !== '__proto__') o[k] = lost(v[k])
  return o
}
// A value of that shape, told without a constant: the member names and how
// many there are. A filled default is held to it, so that a default and a
// const written wrong the same way do not agree with each other.
const shape = (v) => {
  if (Array.isArray(v)) return { type: 'array', minItems: v.length, ...(v.length ? { items: shape(v[0]) } : {}) }
  if (!isObj(v)) return typeof v === 'string' ? { type: 'string', minLength: v.length } : v === null ? { type: 'null' } : { type: 'number' }
  const s = { type: 'object', required: own(v), minProperties: own(v).length }
  const kids = own(v).filter((k) => k !== '__proto__' && typeof v[k] === 'object' && v[k] !== null)
  if (kids.length) s.properties = Object.fromEntries(kids.map((k) => [k, shape(v[k])]))
  return s
}
const hasShape = (v, d) => {
  if (Array.isArray(v)) return Array.isArray(d) && d.length >= v.length && (!v.length || d.every((x) => hasShape(v[0], x)))
  if (!isObj(v)) return typeof v === 'string' ? typeof d === 'string' && [...d].length >= v.length : v === null ? d === null : typeof d === 'number'
  return isObj(d) && own(d).length >= own(v).length && own(v).every((k) => Object.prototype.hasOwnProperty.call(d, k) && (k === '__proto__' || typeof v[k] !== 'object' || v[k] === null || hasShape(v[k], d[k])))
}

// A document is made anew for every call: a structured clone would give each
// one the ordinary prototype.
const values = (text) => [
  ['{}', () => ({})],
  ['the value, from JSON.parse', () => P(text)],
  ['the value without a prototype', () => bare(P(text))],
  ['the value with its __proto__ members lost', () => lost(P(text))],
  ['an empty object over {a:1}', () => Object.create({ a: 1 })],
  ['another value', () => [7]],
]

const inPlace = {
  root: [(leaf) => leaf, (d) => d],
  'under properties': [(leaf) => ({ type: 'object', properties: { p: leaf }, required: ['p'] }), (d) => ({ p: d })],
  'behind $ref': [(leaf) => ({ $defs: { x: leaf }, properties: { p: { $ref: '#/$defs/x' } }, required: ['p'] }), (d) => ({ p: d })],
  'in an anyOf branch': [(leaf) => ({ anyOf: [leaf, { type: 'boolean' }] }), (d) => d],
}
const COUNT = 20
const many = (d) => Object.fromEntries(Array.from({ length: COUNT }, (_, i) => ['k' + i, d]))

const schemas = []
for (const text of VALUES) {
  const v = P(text)
  const add = (label, schema, documents, says) => schemas.push({ label: `${label} of ${text}`, schema, documents, says })
  for (const [place, [wrap, at]] of Object.entries(inPlace)) {
    const docs = values(text).map(([n, make]) => [n, () => at(make())])
    const inner = (d) => (at({}).p === undefined ? d : d.p)
    add(`const, ${place}`, wrap({ const: v }), docs, (d) => equal(v, inner(d)))
    add(`enum, ${place}`, wrap({ enum: ['one', v] }), docs, (d) => equal(v, inner(d)))
    // An annotation, which decides nothing.
    add(`examples, ${place}`, wrap({ examples: [v] }), docs, () => true)
  }
  // A default: with useDefaults it stands where the member is missing, and
  // the shape beside it is asked of what was filled.
  const leaf = { default: v, ...shape(v) }
  const holds = (d, fill) => (Object.prototype.hasOwnProperty.call(d, 'a') ? hasShape(v, d.a) : fill)
  const node = { type: 'object', properties: { a: leaf }, required: ['a'] }
  const docs = [['{}', () => ({})], ...values(text).slice(1, 4).map(([n, make]) => ['a: ' + n, () => ({ a: make() })])]
  const under = (k) => docs.map(([n, make]) => [`${k}: ${n}`, () => ({ [k]: make() })])
  add('default', node, docs, holds)
  add('default, behind $ref', { $defs: { x: node }, properties: { p: { $ref: '#/$defs/x' } } }, under('p'), (d, fill) => holds(d.p, fill))
  // The places the specialized fill leaves to the shared pass, which reads
  // the whole schema from the module's text.
  add('default, under additionalProperties', { type: 'object', additionalProperties: node }, under('p'), (d, fill) => holds(d.p, fill))
  add('default, in a recursive schema', { ...node, properties: { a: leaf, next: { $ref: '#' } } }, docs.concat(docs.map(([n, make]) => ['next: ' + n, () => ({ ...make(), next: make() })])), (d, fill) => holds(d, fill) && (d.next === undefined || holds(d.next, fill)))
  // Many defaults on one object take another way of writing them.
  add('default, many on one object', { type: 'object', properties: many(leaf), required: Object.keys(many(0)) }, [['{}', () => ({})], ['all given', () => many(P(text))]], (d, fill) => own(d).length === COUNT || fill)
}

module.exports = {
  name: 'literal',
  schemas,
  documents: (row) => row.documents,
  reference: (row, document, fill) => row.says(document, fill),
}
