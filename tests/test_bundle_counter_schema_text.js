'use strict'
// bundleStandalone() and bundleCompact() add the code point counter the
// length checks call (`_cpLen`) unless the bundle's text already declares it.
// They looked for the declaration in a text that held the schema's names and
// values as literals, so an `enum` member or a `required` name spelling
// `function _cpLen` was taken for it, the counter was left out, and the
// bundled validator threw `_cpLen is not defined` on the first string its
// fast bounds left open.
//
// The schema's own text is now held in an alphabet of its own while a bundle
// is put together (lib/schema-text.js), so the search meets only code.
const assert = require('assert')
const { Validator } = require('..')

const SPELLED = 'function _cpLen(s, e = s.length) {'
const schemas = [
  { type: 'object', properties: { a: { type: 'string', minLength: 1, maxLength: 3 }, b: { enum: [SPELLED] } } },
  { properties: { a: { minLength: 2 } }, required: [SPELLED] },
  { type: 'object', properties: { [SPELLED]: { type: 'string', minLength: 2, maxLength: 4 } } },
  { type: 'object', properties: { a: { type: 'string', maxLength: 2 }, b: { const: SPELLED } } },
]
const docs = [{ a: 'abcd' }, { a: '\u{1F600}', [SPELLED]: '\u{1F600}' }, { a: '' }, { [SPELLED]: '\u{1F600}\u{1F600}' }, { a: 'ab', b: SPELLED }, {}]

let asked = 0, bundles = 0
for (const schema of schemas) {
  const interpreted = new Validator(JSON.parse(JSON.stringify(schema)), { engine: 'interpreter' })
  for (const writer of ['bundleStandalone', 'bundleCompact']) {
    const src = Validator[writer]([JSON.parse(JSON.stringify(schema))], { format: 'cjs', onMissing: 'null' })
    const m = { exports: {} }
    new Function('module', 'exports', src)(m, m.exports) // eslint-disable-line no-new-func
    const v = m.exports[0]
    // A schema the writers decline is null in the bundle: nothing to ask.
    if (v === null) continue
    bundles++
    for (const d of docs) {
      let got
      try { got = v(d) } catch (e) { assert.fail(`${writer} threw ${e.message}: ${JSON.stringify(schema)} on ${JSON.stringify(d)}`) }
      assert.strictEqual(got.valid, interpreted.validate(d).valid, `${writer}: ${JSON.stringify(schema)} on ${JSON.stringify(d)}`)
      asked++
    }
  }
}
assert.strictEqual(bundles, schemas.length * 2, 'every bundle is written')
console.log(`test_bundle_counter_schema_text: ${bundles} bundles, ${asked} answers agree with the interpreted engine and none throws`)
