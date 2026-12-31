'use strict'

// The byte calls of the native engine answer some schemas from its DOM tree
// walker: anyOf, oneOf, allOf, not, if/then/else, patternProperties,
// propertyNames, contains and the rest the faster readers do not cover. For
// the verdict alone that walk builds no instance path and no message, and a
// branch of anyOf, oneOf, not or if records its errors on the caller's list
// and takes them off again. None of that may change an answer, so every byte
// call is held to validate() here, on documents made at random and on
// documents made to pass and then damaged in one place. Run with the native
// engine where one is built and again without it.

const assert = require('node:assert')
const cp = require('node:child_process')

if (process.argv[2] !== 'run') {
  for (const env of [{}, { ATA_NO_NATIVE: '1' }]) {
    const r = cp.spawnSync(process.execPath, [__filename, 'run'], { encoding: 'utf8', timeout: 300000, env: { ...process.env, ...env } })
    assert.strictEqual(r.status, 0, `${env.ATA_NO_NATIVE ? 'without' : 'with'} the native engine:\n${r.stdout}${r.stderr}`)
    process.stdout.write(r.stdout)
  }
  return
}

const { Validator } = require('..')
const native = !!require('../lib/native-load')()

let seed = 20261231
const rnd = () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
const ri = (n) => Math.floor(rnd() * n)
const pick = (a) => a[ri(a.length)]

const user = {
  type: 'object', required: ['id', 'name'],
  properties: {
    id: { type: 'integer', minimum: 1 }, name: { type: 'string', minLength: 2, pattern: '^[A-Z]' },
    tags: { type: 'array', items: { type: 'string' }, uniqueItems: true, maxItems: 3 }, score: { type: 'number', multipleOf: 0.5, maximum: 10 },
    kind: { enum: ['a', 'b'] }, sub: { type: 'object', additionalProperties: false, properties: { x: { const: 1 } }, minProperties: 1 },
  },
}
const wide = { type: 'object', additionalProperties: false, properties: Object.fromEntries(Array.from({ length: 40 }, (_, i) => ['p' + i, { type: i % 2 ? 'string' : 'integer' }])) }
const SCHEMAS = [
  { anyOf: [{ type: 'string' }, user] },
  { anyOf: [user, { type: 'array', items: user }] },
  { oneOf: [user, { type: 'object', required: ['v'] }, { type: 'string' }] },
  { allOf: [user, { not: { required: ['zz'] } }, { anyOf: [{ required: ['kind'] }, { required: ['score'] }, { maxProperties: 2 }] }] },
  { ...user, not: { anyOf: [{ required: ['zz'] }, { properties: { id: { const: 13 } }, required: ['id'] }] } },
  { if: { required: ['id'] }, then: user, else: { type: 'array', prefixItems: [{ type: 'integer' }, user], items: false } },
  { if: { properties: { kind: { const: 'a' } }, required: ['kind'] }, then: { required: ['score'] }, else: { not: { required: ['score'] } } },
  { type: 'array', items: { anyOf: [{ type: 'string' }, user] }, minItems: 1, contains: { type: 'object', required: ['kind'] } },
  { type: 'object', patternProperties: { '^n': { type: 'number' }, '^(id|v)$': { type: 'integer' } }, additionalProperties: { type: 'string' }, propertyNames: { maxLength: 5 }, dependentRequired: { a: ['b'] } },
  { anyOf: [{ type: 'string' }, wide] },
  { oneOf: [{ anyOf: [{ type: 'integer' }, { type: 'string', minLength: 3 }] }, { not: { type: ['integer', 'string', 'object'] } }, { type: 'object', oneOf: [{ required: ['a'] }, { required: ['b'] }] }] },
  { type: 'object', properties: { sub: { anyOf: [{ type: 'null' }, { type: 'object', properties: { x: { oneOf: [{ const: 1 }, { type: 'string' }] } }, required: ['x'] }] } }, dependentSchemas: { a: { required: ['b'] } }, anyOf: [{ minProperties: 1 }, false] },
]

// A document each schema is likely to accept, to be damaged.
const good = () => ({ id: 1 + ri(50), name: pick(['Ada', 'Bob', 'Zed']), tags: pick([['a'], ['a', 'b'], []]), score: pick([0.5, 2, 7.5, 10]), kind: pick(['a', 'b']), sub: { x: 1 } })
const goodWide = () => Object.fromEntries(Array.from({ length: 1 + ri(40) }, () => { const i = ri(40); return ['p' + i, i % 2 ? 's' : i] }))
const leaf = () => pick([1, 0, -3, 2.5, 7.25, 11, 13, 'Ada', 'a', '', 'b', 'abc', true, null, 'Zed', 1e3])
const any = (d) => {
  const k = ri(d > 2 ? 4 : 7)
  if (k < 4) return leaf()
  if (k === 4) return Array.from({ length: ri(5) }, () => any(d + 1))
  const o = {}
  for (let i = ri(6); i > 0; i--) o[pick(['id', 'name', 'tags', 'score', 'kind', 'sub', 'x', 'n1', 'nn', 'a', 'b', 'v', 'zz', 'p1', 'p2', 'p39', 'longname'])] = any(d + 1)
  return o
}
const damage = (o) => {
  const c = JSON.parse(JSON.stringify(o))
  const keys = Object.keys(c)
  switch (ri(7)) {
    case 0: delete c[pick(keys)]; break
    case 1: c[pick(keys)] = leaf(); break
    case 2: c[pick(['zz', 'x', 'a', 'b', 'v', 'n1', 'q'])] = leaf(); break
    case 3: if (c.sub) c.sub[pick(['x', 'y'])] = leaf(); break
    case 4: if (Array.isArray(c.tags)) c.tags.push(pick(['a', 'c', 5])); break
    default: break
  }
  return c
}
const make = (i) => {
  const k = ri(10)
  if (k < 4) return damage(good())
  if (k === 4) return [damage(good()), pick(['s', damage(good())])]
  if (k === 5) return [ri(9), damage(good())]
  if (k === 6) return damage(goodWide())
  if (k === 7) return pick([{ a: 1 }, { b: 2 }, { a: 1, b: 2 }, { v: 3 }, { nab: 2.5, id: 4, k: 's' }, { sub: null }, { sub: { x: 's' } }, 'abc', 'ab', 7, null, [null]])
  return any(0)
}

const validators = SCHEMAS.map((s) => new Validator(s))
let checked = 0; let accepted = 0; let refused = 0
for (let i = 0; i < 24000; i++) {
  const v = validators[i % validators.length]
  const value = make(i)
  const t = JSON.stringify(value)
  const want = v.validate(value).valid
  const b = Buffer.from(i % 3 === 0 ? ' ' + t + '\n' : t)
  const padded = Buffer.alloc(b.length + 64); b.copy(padded)
  const many = Buffer.from(t + '\n' + t + '\n')
  const got = {
    'isValid(buffer)': v.isValid(b),
    isValidPrepadded: v.isValidPrepadded(padded, b.length),
    'isValidJSON(buffer)': v.isValidJSON(b),
    'isValidJSON(text)': v.isValidJSON(t),
    'validateJSON(buffer)': v.validateJSON(b).valid,
    'countValid, 2 lines': v.countValid(many) === (want ? 2 : 0) ? want : !want,
    'isValidNDJSON, 2 lines': v.isValidNDJSON(many).every((x) => x === want) ? want : !want,
    'isValidParallel, 2 lines': v.isValidParallel(many).every((x) => x === want) ? want : !want,
  }
  for (const [call, g] of Object.entries(got)) { assert.strictEqual(g, want, `${call} under ${JSON.stringify(SCHEMAS[i % SCHEMAS.length])} for ${t}`); checked++ }
  if (want) accepted++; else refused++
}
assert.ok(accepted > 3000 && refused > 3000, `${accepted} accepted and ${refused} refused`)

// The errors a text call reports are whole after any number of verdict calls
// on the same validator: a path and a message for each.
{
  const v = new Validator({ anyOf: [{ type: 'string' }, user] })
  const bad = { id: 0, name: 'ada', tags: ['a', 5] }
  for (let i = 0; i < 200; i++) assert.strictEqual(v.isValid(Buffer.from(JSON.stringify(bad))), false)
  const r = v.validateJSON(JSON.stringify(bad))
  assert.strictEqual(r.valid, false)
  assert.ok(r.errors.length > 0)
  for (const e of r.errors) assert.ok(typeof e.message === 'string' && e.message.length > 0, 'an error with its message')
  assert.deepStrictEqual(v.validate(bad).errors.map((e) => e.message), r.errors.map((e) => e.message))
}

console.log(`ok: ${checked} byte and text answers equal validate() where the tree walker answers, ${SCHEMAS.length} schemas, ${accepted} documents accepted and ${refused} refused, ${native ? 'with' : 'without'} the native engine`)
