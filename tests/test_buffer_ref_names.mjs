// A schema kept under a name of the author's own. The native walker does not
// look there: it refused { a: 'x' } and, under `not`, accepted { b: 'x' }.
// Without the addon the buffer calls answer through validate() anyway.
import assert from 'node:assert'
import { createRequire } from 'node:module'

const { Validator } = createRequire(import.meta.url)('../index.js')
const Foo = { type: 'string' }
let n = 0
for (const [at, where] of [['#/components/schemas/Foo', { components: { schemas: { Foo } } }], ['#/$defs/x/Foo', { $defs: { x: { Foo } } }], ['#/Foo', { Foo }], ['#/$defs/Foo', { $defs: { Foo } }]]) {
  const v = new Validator({ properties: { a: { $ref: at }, b: { not: { $ref: at } } }, ...where })
  for (const [doc, want] of [[{ a: 'x' }, true], [{ a: 1 }, false], [{ b: 1 }, true], [{ b: 'x' }, false]]) {
    const bytes = Buffer.from(JSON.stringify(doc)); n++
    assert.deepStrictEqual([v.isValid(bytes), v.isValidObject(doc), v.validateJSON(String(bytes)).valid], [want, want, want], at + ' ' + bytes)
  }
}
console.log(`ok: ${n} documents through references to schemas under any name`)
