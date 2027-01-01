'use strict'

// A JavaScript string may hold a surrogate outside a pair. JSON.parse reads
// it, and validate() sees a string of that one code unit. Such a string has
// no UTF-8 form: on the way to the native engine the conversion wrote U+FFFD
// in the surrogate's place, and the engine answered for that other document.
// Under {"enum": ["\ufffd"]} the text "\ud800" (as a JSON string value) was
// accepted by isValid(string), the line calls and, from 8,192 characters,
// isValidJSON(), while validate() refuses it; and ["\ud800","\udc00"] was
// refused under uniqueItems as two equal items.
//
// The calls that hand a string to the addon now ask whether it is well
// formed and leave one that is not to the JS path. Every string entry is
// held to validate(JSON.parse(text)) here, short and padded past 8,192
// characters, with the native engine where one is built and without it.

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
const { wellFormed } = require('../lib/validator-core')._internals

const HI = '\ud800'; const LO = '\udc00'; const FFFD = '\ufffd'
const VALUES = [HI, LO, LO + HI, HI + HI, 'a' + HI, HI + 'a', HI + LO, '\ud83d\ude00', FFFD, FFFD + FFFD, 'a', '']
const q = (s) => '"' + s + '"'
const DOCS = []
for (const a of VALUES) {
  DOCS.push(q(a), `[${q(a)}]`, `{"a":${q(a)}}`, `{${q(a)}:1}`, `{"a":${q(a)},"pad":"${'x'.repeat(40)}"}`)
  for (const b of [HI, LO, FFFD, 'a']) DOCS.push(`[${q(a)},${q(b)}]`, `{${q(a)}:1,${q(b)}:2}`)
}
const SCHEMAS = [
  { enum: [FFFD] }, { enum: [FFFD, FFFD + FFFD, 'a'] }, { const: FFFD + FFFD }, { type: 'string', maxLength: 1 }, { type: 'string', minLength: 2 }, { type: 'string', pattern: '^\\uFFFD+$' },
  { type: 'array', uniqueItems: true }, { type: 'array', items: { enum: [FFFD, 'a'] } }, { type: 'array', items: { type: 'string', maxLength: 1 }, uniqueItems: true },
  { type: 'object', properties: { a: { enum: [FFFD, 'a'] } } }, { type: 'object', properties: { [FFFD]: { type: 'string' } }, additionalProperties: false },
  { type: 'object', maxProperties: 1 }, { type: 'object', minProperties: 2 }, { type: 'object', propertyNames: { maxLength: 1 } }, {},
]

assert.strictEqual(wellFormed(HI), false)
assert.strictEqual(wellFormed(LO + HI), false)
assert.strictEqual(wellFormed(HI + LO), true)
assert.strictEqual(wellFormed('plain text, é and 日本'), true)
// The form used where String.prototype.isWellFormed is missing.
for (const s of [HI, LO, LO + HI, HI + HI, 'a' + HI + 'b', HI + LO, '\ud83d\ude00', FFFD, '', 'a']) assert.strictEqual(!/\p{Cs}/u.test(s), s.isWellFormed(), JSON.stringify(s))

let checked = 0; let refused = 0; let accepted = 0; let illFormed = 0
for (const schema of SCHEMAS) {
  const v = new Validator(schema)
  for (const t of DOCS) {
    const want = v.validate(JSON.parse(t)).valid
    if (!t.isWellFormed()) illFormed++
    const long = t + ' '.repeat(8192 - t.length)
    const many = Array(64).fill(t).join('\n') + '\n'
    const got = {
      'isValid(text)': v.isValid(t),
      'isValid(text of 8,192)': v.isValid(long),
      isValidJSON: v.isValidJSON(t),
      'isValidJSON, 8,192 characters': v.isValidJSON(long),
      validateJSON: v.validateJSON(t).valid,
      'validateJSON, 8,192 characters': v.validateJSON(long).valid,
      'validateAndParse, 8,192 characters': v.validateAndParse(long).valid,
      'isValidNDJSON, 64 lines': v.isValidNDJSON(many).length === 64 && v.isValidNDJSON(many).every((x) => x === want) ? want : !want,
      'isValidParallel, 64 lines': v.isValidParallel(many).length === 64 && v.isValidParallel(many).every((x) => x === want) ? want : !want,
      'countValid, 64 lines': v.countValid(many) === (want ? 64 : 0) ? want : !want,
    }
    for (const [call, g] of Object.entries(got)) {
      assert.strictEqual(g, want, `${call} under ${JSON.stringify(schema)} for ${JSON.stringify(t)}`)
      checked++
    }
    if (want) accepted++; else refused++
  }
}

// One line with a lone surrogate among lines without: each line has its own answer.
{
  const v = new Validator({ type: 'array', items: { enum: [FFFD, 'a'] } })
  const lines = []; const want = []
  for (let i = 0; i < 200; i++) { const k = i % 4; lines.push(k === 0 ? `["${HI}"]` : k === 1 ? `["${FFFD}"]` : k === 2 ? '["a"]' : '["b"]'); want.push(k === 1 || k === 2) }
  const text = lines.join('\n')
  assert.deepStrictEqual(v.isValidNDJSON(text), want)
  assert.deepStrictEqual(v.isValidParallel(text), want)
  assert.strictEqual(v.countValid(text), 100)
}

// The reproduction.
assert.strictEqual(new Validator({ enum: [FFFD] }).isValid(q(HI)), false)
assert.strictEqual(new Validator({ enum: [FFFD] }).isValid(q(FFFD)), true)
assert.strictEqual(new Validator({ type: 'array', uniqueItems: true }).isValid(`["${HI}","${LO}"]`), true)
assert.ok(refused > 300 && accepted > 300 && illFormed > 300, `${refused} refused, ${accepted} accepted, ${illFormed} not well formed`)

console.log(`ok: ${checked} answers for strings with and without a surrogate outside a pair equal validate() on 10 string calls, ${SCHEMAS.length} schemas, ${DOCS.length} documents each (${illFormed} askings of a string that is not well formed), ${native ? 'with' : 'without'} the native engine`)
