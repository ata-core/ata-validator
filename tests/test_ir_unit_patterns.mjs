// A pattern that is valid only without the u flag reads code units. The module
// writer takes it as the Validator does: `\_` is no escape under the flag, so
// `^[\s\S\_]{0,4}$` holds a text to four code units, where maxLength counts
// characters.
import assert from 'node:assert'
import { specialize } from '../lib/ir/emit.mjs'
import { tableModule, tablePlan } from '../lib/ir/table.mjs'
import { closureModule } from '../lib/ir/closures.mjs'
import { nodeModule } from '../lib/ir/nodes.mjs'
import { compile } from './ir-load-module.mjs'
import ata from '../index.js'
const { Validator } = ata

const TEXTS = ['', 'a', 'ab', 'abcd', 'abcde', '😀', '😀😀', '😀😀😀', 'a😀b', '\ud83d', '\ud83d\ud83d\ud83d', 'a\ude00', '____', '\n\n', '\u2028\u2028\u2028\u2028\u2028', '-🐲', '-a', 'a-b.', 1, null]
const CASES = {
  '^[\\s\\S\\_]{0,4}$': (v) => v.length <= 4,
  '^[\\s\\S\\_]{2}': (v) => v.length >= 2,
  '^\\-.$': (v) => /^\-.$/.test(v),
  '^[\\w-.]+$': (v) => /^[\w-.]+$/.test(v),
}
let n = 0
for (const [pattern, says] of Object.entries(CASES)) {
  const schema = { type: 'object', properties: { q: { type: 'string', pattern } } }
  const v = new Validator(schema)
  for (const richErrors of [true, false]) {
    const m = await compile(schema, { richErrors, verdict: true })
    for (const q of TEXTS) {
      const want = typeof q === 'string' && says(q)
      assert.strictEqual(m.isValid({ q }), want, `${pattern} ${JSON.stringify(q)}`)
      assert.strictEqual(m.validate({ q }).valid, want)
      assert.strictEqual(v.validate({ q }).valid, want)
      n++
    }
  }
}
// The other forms run a pattern with the u flag, so they refuse one that is
// valid only without it, wherever it stands, and the caller keeps another form.
const P = Object.keys(CASES)[0]
for (const [where, schema] of Object.entries({
  leaf: { type: 'string', pattern: P },
  property: { type: 'object', properties: { q: { type: 'string', pattern: P } } },
  items: { type: 'array', items: { type: 'string', pattern: P } },
  names: { type: 'object', propertyNames: { pattern: P } },
  patternProperties: { type: 'object', patternProperties: { [P]: { type: 'number' } } },
  beside: { type: 'string', allOf: [{ pattern: '^a' }, { pattern: P }] },
})) {
  assert.strictEqual(tableModule(schema, {}), null, 'table ' + where)
  assert.strictEqual(tablePlan(schema, {}), null, 'plan ' + where)
  assert.strictEqual(closureModule(schema, { richErrors: false }), null, 'closures ' + where)
  assert.strictEqual(nodeModule(schema, {}).source, null, 'nodes ' + where)
}
// The same schemas with a pattern the flag takes are written by the table form.
assert.ok(tableModule({ type: 'string', pattern: '^a' }, {}))
// One the platform would run in more than linear time, and one that is no
// pattern at all, are refused as before.
for (const pattern of ['^(\\_a+)+$', '^(']) assert.throws(() => specialize({ type: 'string', pattern }, {}), /^Error: ir: Invalid/)
console.log(`ok patterns without the u flag in modules: ${n} answers as the Validator's`)
