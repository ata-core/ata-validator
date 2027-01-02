'use strict'
// The byte calls look a member's name up by the order the schema gives its
// properties, and a name that is not the one expected next in a table of the
// names. Whatever order a document has, and whatever its names are, isValid()
// answers as validate() does on what JSON.parse reads: declared order, the
// other way round, mixed, with members left out, with names the schema does
// not know, with a name twice and with names written with escapes. The names
// are of 0 to 40 bytes, share beginnings and ends around the 8th and 16th
// byte, and hold characters that JSON escapes.
const assert = require('node:assert')
const { Validator } = require('../index')

let seed = 20270102
const ri = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 8) % n }
const pick = (a) => a[ri(a.length)]
const shuffle = (a) => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = ri(i + 1); [a[i], a[j]] = [a[j], a[i]] } return a }

const STEMS = ['', 'a', 'id', 'name', 'created', 'createdA', 'createdAt', 'createdAtDate', 'createdAtDateTi', 'createdAtDateTim', 'createdAtDateTime', 'updatedAtDateTime', 'addressLineNumberOne', 'addressLineNumberTwo', 'x'.repeat(40)]
const TAILS = ['', '', '0', '1', '00', 'A', 'é', '😀', '\\', '"', '/', '\u0000', '\u0001', ' ', '\n']
const names = (n) => { const out = new Set(); while (out.size < n) out.add(pick(STEMS) + pick(TAILS) + (ri(3) ? '' : ri(200))); return [...out].filter((k) => k !== '__proto__') }
const TYPES = [[{ type: 'integer', minimum: 1 }, () => pick([1, 2, 77, 0, -3, 1.5, 'x'])], [{ type: 'string', minLength: 2 }, () => pick(['ab', 'some text', 'a\\b', 'x', '', 4])], [{ type: 'boolean' }, () => pick([true, false, null, 1])], [{ type: 'array', items: { type: 'number' } }, () => pick([[], [1], [1.5, -2, 3e2], [1, 'x'], [[1]], {}])], [{ type: 'object', properties: { b: { type: 'integer' }, a: { type: 'string' } }, required: ['a'] }, () => pick([{ a: 'x', b: 1 }, { b: 1, a: 'x' }, { b: 1 }, { a: 1 }, []])]]
// A name as JSON.stringify writes it, or with one character as \uXXXX.
const written = (k) => {
  if (k === '' || ri(12)) return JSON.stringify(k)
  const at = ri(k.length)
  return '"' + JSON.stringify(k.slice(0, at)).slice(1, -1) + '\\u' + k.charCodeAt(at).toString(16).padStart(4, '0') + JSON.stringify(k.slice(at + 1)).slice(1, -1) + '"'
}
const good = (t) => { for (;;) { const v = t[1](); if (new Validator(t[0], { engine: 'interpreter' }).validate(v).valid) return v } }
const GOOD = TYPES.map((t) => Array.from({ length: 6 }, () => good(t)))

let answers = 0; let accepted = 0
const shapes = { order: 0, reverse: 0, mixed: 0, part: 0 }
for (let round = 0; round < 400; round++) {
  const ks = names(pick([1, 2, 3, 6, 7, 8, 9, 12, 16, 17, 33, 64, 65, 90]))
  const type = new Map(ks.map((k) => [k, ri(TYPES.length)]))
  const properties = {}
  for (const k of ks) properties[k] = TYPES[type.get(k)][0]
  const required = shuffle(ks).slice(0, ri(4))
  if (ri(4) === 0) required.push('only required')
  const schema = { type: 'object', properties, ...(required.length ? { required } : {}), ...(ri(3) ? {} : { additionalProperties: false }), ...(ri(5) ? {} : { minProperties: 1 + ri(3) }) }
  const v = new Validator(schema)
  for (let i = 0; i < 30; i++) {
    const shape = pick(Object.keys(shapes)); shapes[shape]++
    let list = shape === 'order' ? ks.slice() : shape === 'reverse' ? ks.slice().reverse() : shape === 'mixed' ? shuffle(ks) : ks.filter((k) => required.includes(k) || ri(3) === 0)
    if (required.includes('only required') && ri(5)) list.splice(ri(list.length + 1), 0, 'only required')
    if (ri(4) === 0) list.splice(ri(list.length + 1), 0, pick(STEMS) + 'unknown' + ri(9))
    if (ri(6) === 0 && list.length) list.splice(ri(list.length + 1), 0, pick(list))
    if (ri(8) === 0) list = list.filter((k) => k !== required[0])
    const bad = ri(3) === 0 ? ri(list.length || 1) : -1
    const text = '{' + list.map((k, j) => written(k) + ':' + JSON.stringify(!type.has(k) ? 1 : j === bad ? TYPES[type.get(k)][1]() : pick(GOOD[type.get(k)]))).join(',') + '}'
    const want = v.validate(JSON.parse(text)).valid
    assert.strictEqual(v.isValid(Buffer.from(text)), want, `${JSON.stringify(schema)} on ${text}`)
    answers++; if (want) accepted++
  }
}
assert.ok(accepted > answers / 10 && accepted < answers * 0.9, `${accepted} of ${answers} accepted`)
assert.ok(Object.values(shapes).every((n) => n > 1000))
console.log(`ok: ${answers} documents in the schema's order, against it, mixed and in part answer as validate(), ${accepted} accepted`)
