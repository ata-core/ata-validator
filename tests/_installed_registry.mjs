// Run by tests/test_feature_matrix.mjs beside an installed copy of the
// tarball (node_modules/ata-validator), in Node and under the browser
// condition. Every specifier that reaches the browser and worker Validator
// reaches one class with one registry: a piece registered through one is
// there for a validator built through another. Every name featuresFor() can
// answer imports, by its specifier, to a piece (an object with its own `e`).
import assert from 'node:assert'
import { createRequire } from 'node:module'
import { Validator as V2 } from 'ata-validator/v2'
import { Validator as PluginCore } from 'ata-validator/v2/plugin-core'
import { load } from 'ata-validator/v2/load'
import { featuresFor } from 'ata-validator/features'
import { pattern } from 'ata-validator/features/pattern'
const require = createRequire(import.meta.url)
const browser = process.execArgv.includes('--conditions=browser')
// Before the root import, which registers every piece under that condition.
assert.throws(() => new V2({ pattern: '^a' }).validate('a'), { message: "ata2: pattern needs 'ata-validator/features/pattern'" })
PluginCore.use(pattern)
assert.deepStrictEqual([new V2({ pattern: '^a' }).validate('a').valid, new V2({ pattern: '^a' }).validate('b').valid], [true, false])
const root = await import('ata-validator')
if (browser) assert.strictEqual(new V2({ format: 'email' }).validate('x').valid, false)
const same = [PluginCore, require('ata-validator/v2').Validator, require('ata-validator/v2/plugin-core').Validator]
if (browser) same.push(root.Validator, (await import('ata-validator/lite')).Validator)
for (const V of same) assert.strictEqual(V, V2)
if (!browser) assert.notStrictEqual(root.Validator, V2)
const v = await load({ pattern: '^a', uniqueItems: true })
assert.ok(v instanceof V2)
assert.strictEqual(v.validate(['a', 'a']).valid, false)
assert.ok(require('ata-validator/v2/plugin-core').Validator === v.constructor)
// featuresFor() answers by the table of pieces it builds with.
const { PIECES } = await import(new URL('./node_modules/ata-validator/lib/core/table/features.mjs', import.meta.url).href)
const names = Object.keys(PIECES)
for (const n of names) {
  const m = await import('ata-validator/features/' + n)
  assert.ok(m[n] && Object.hasOwn(m[n], 'e'), n + ' is not a piece by its specifier')
}
assert.deepStrictEqual(featuresFor({ pattern: '^a', format: 'email', const: [1] }).sort(), ['deepEqual', 'formatEmail', 'pattern'])
console.log(`ok ${same.length + 1} specifiers reach one Validator and one registry, and the ${names.length} names featuresFor() can answer import to pieces`)
