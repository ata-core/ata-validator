// A pattern valid only without the u flag, and one valid with neither:
// ata-validator/ir refuses the schema with an error that starts `ir:`, which
// is how a caller knows to keep the Validator. The module writer takes the
// first kind, as the Validator does (tests/test_ir_unit_patterns.mjs). It was the platform's bare
// SyntaxError. The writers that decline with null decline it too.
import assert from 'node:assert'
import { specialize, compileClosures, tableModule, closureModule, nodeModule } from '../lib/ir/index.mjs'

const patterns = ['^[\\w-.]+$', '^a{,2}$', '^\\-$', '[']
for (const pattern of patterns) {
  const schema = { type: 'string', pattern }
  for (const build of pattern === '[' ? [specialize, compileClosures] : [compileClosures]) assert.throws(() => build(schema), (e) => /^ir: Invalid regular expression/.test(e.message), `${build.name} on ${pattern}`)
  assert.strictEqual(tableModule(schema), null)
  assert.strictEqual(closureModule(schema, { richErrors: false }), null)
  assert.strictEqual(nodeModule(schema).source, null)
}
console.log(`test_ir_pattern_refusal: ${patterns.length} patterns refused by five writers`)
