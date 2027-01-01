'use strict'

// The native byte call has more than one route: the walk over the tokens for
// an object or an array under a schema its plan covers, a parse into a tree
// for a value alone, and, up to 2.0.0-rc.11, an older reader of the plan for a
// document the walk handed back (one nested past 48 containers, or a number
// alone that is an integer past 64 bits) and for the calls that followed it,
// counted with the compiled schema. Validators made from one schema text share
// a compiled schema, so a document given to one validator moved the route of
// the next call on another.
//
// Two routes disagreed on an integer that rounds onto an enum member
// (tests/test_buffer_number_as_double.js), so after one such document
// isValid(Buffer.from('9007199254740993')) under {"enum": [9007199254740992]}
// changed its answer from call to call. Here the documents that were handed
// back are interleaved with ordinary ones across two validators of one
// schema, and every call is held to validate() of the same document: the
// answer to a document is the same whatever came before it and whichever
// validator is asked.

const assert = require('node:assert')
const { Validator } = require('..')
const native = !!require('../lib/native-load')()

const deep = (n, open, close, inner = '') => open.repeat(n) + inner + close.repeat(n)
// Documents the walk handed back: nested deep, or a long integer alone.
const HANDED = [
  deep(60, '[', ']'), deep(49, '[', ']'), deep(60, '{"a":', '}', '1'), deep(50, '[{"n":', '}]', '1'),
  '123456789012345678901234567', '-123456789012345678901234567', '18446744073709551616',
]
const pad = '"pad":"' + 'x'.repeat(40) + '"'
const ORDINARY = [
  '9007199254740993', '9007199254740992', '9007199254740995', '1', '"a"', 'null', '1.0',
  '[9007199254740993]', '[9007199254740992,9007199254740993]', '[1,2]', '[1,"a"]', '[]', `[${' '.repeat(40)}9007199254740993]`,
  '{"n":9007199254740993}', '{"n":9007199254740995}', `{"n":9007199254740993,${pad}}`, `{"n":9007199254740995,${pad}}`, `{${pad},"n":1}`,
  '{"n":1,"n":"a"}', '{"n":"a","n":1}', `{"n":"a","n":9007199254740993,${pad}}`, '{"\\u006e":9007199254740993}', '{}', `{${pad}}`,
  '{"n":123456789012345678901234567}', `{"n":18446744073709551616,${pad}}`, '{"n":1' + '0'.repeat(400) + '}', '{"n":1', '[1,]',
  deep(48, '[', ']'), deep(47, '[', ']', '9007199254740993'),
]
const big = { enum: [9007199254740992, 1, 'a', 1.2345678901234568e+26, 18446744073709551616] }
const SCHEMAS = [
  big,
  { type: 'integer', enum: [9007199254740992, 1] },
  { type: 'array', items: big },
  { type: 'array', items: { type: 'integer', minimum: 2 }, maxItems: 3 },
  { type: 'object', properties: { n: big } },
  { type: 'object', properties: { n: { type: 'integer', enum: [9007199254740992, 1] } }, required: ['n'] },
  { type: 'object', properties: { n: big }, additionalProperties: false },
  { type: 'object', properties: { n: big }, minProperties: 2 },
  { type: 'object', properties: { n: { maximum: 9007199254740992 }, a: { type: 'object' } } },
  { anyOf: [big, { type: 'object', properties: { n: big }, required: ['n'] }] },
  {},
]

let checked = 0; let handedBack = 0
for (const schema of SCHEMAS) {
  const text = JSON.stringify(schema)
  const a = new Validator(schema)
  const b = new Validator(JSON.parse(text))
  const oracle = new Validator(JSON.parse(text))
  const want = (t) => { let d; try { d = JSON.parse(t) } catch { return false } return oracle.validate(d).valid }
  const calls = (v, t) => {
    const u = Buffer.from(t)
    const padded = Buffer.alloc(u.length + 64); u.copy(padded)
    return { isValid: v.isValid(u), isValidPrepadded: v.isValidPrepadded(padded, u.length), isValidNDJSON: v.isValidNDJSON(u)[0], batchIsValid: v.batchIsValid([u]) === 1 }
  }
  const hold = (v, t, when) => {
    const w = want(t)
    for (const [call, g] of Object.entries(calls(v, t))) {
      assert.strictEqual(g, w, `${call} ${when} under ${text} for ${t.length > 90 ? t.slice(0, 60) + '... (' + t.length + ' bytes)' : t}`)
      checked++
    }
  }
  for (const t of ORDINARY) hold(a, t, 'before any other document')
  for (const h of HANDED) {
    for (const times of [1, 2, 3, 5]) {
      for (const t of ORDINARY) {
        // The handed-back document goes to one validator, `times` times over,
        // and the ordinary one to both, for more calls than the count lasts.
        for (let i = 0; i < times; i++) { assert.strictEqual(a.isValid(Buffer.from(h)), want(h), `the handed-back document under ${text}`); handedBack++ }
        for (let i = 0; i < 3; i++) { hold(b, t, `after ${times} of ${h.slice(0, 12)}..., call ${i + 1} on the second validator`); hold(a, t, `after ${times} of ${h.slice(0, 12)}..., call ${i + 1} on the first`) }
      }
    }
  }
}

// The reproduction: the same document, before and after a 27 digit integer.
{
  const v = new Validator({ enum: [9007199254740992] })
  const doc = Buffer.from('9007199254740993')
  const seen = [v.isValid(doc)]
  v.isValid(Buffer.from('123456789012345678901234567'))
  for (let i = 0; i < 8; i++) seen.push(v.isValid(doc))
  assert.deepStrictEqual(seen, Array(9).fill(true))
}

console.log(`ok: ${checked} answers equal validate() on 4 byte calls across two validators of one schema, ${SCHEMAS.length} schemas, ${ORDINARY.length} documents each asked before and after ${handedBack} calls with a document nested deep or a long integer, ${native ? 'with' : 'without'} the native engine`)
