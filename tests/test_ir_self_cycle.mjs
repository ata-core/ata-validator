// A schema that reaches itself on the same value (an allOf whose first entry
// refers back to the node holding it, as SchemaStore's cloudify schema does)
// sent the IR's generated module and its closures into unbounded recursion: a
// RangeError where the current engine answers. The current engine cuts a
// reference it meets again with the same value, the inner entry adding no
// error; calls on such a cycle are marked in lib/ir/front.mjs and both
// backends do the same. Each schema here is held to the interpreted engine's
// verdicts and error lists, in the module and in the closures.
//
// With `not`, `oneOf`, `if` or `unevaluated*` on the way round the answer
// depends on which entry is cut, and the procedures cut elsewhere than the
// current engine: some of REFUSED were accepted where it refuses. The front
// end refuses those, so every backend declines them. The table and the nodes
// decline any schema that comes back on the same value: a table written for
// two references to each other never finished, and a node never returned.
import assert from 'node:assert'
import { createRequire } from 'node:module'
import { specialize, functionBody } from '../lib/ir/emit.mjs'
import { compileClosures, tableModule, nodeModule } from '../lib/ir/index.mjs'
import * as K from '../lib/kernels/index.mjs'
const require = createRequire(import.meta.url)
const { Validator } = require('../index.js')

const shape = (r) => JSON.stringify([r.valid, (r.errors || []).map((e) => [e.keyword, e.instancePath, e.schemaPath, e.message])])
const cases = {
  'allOf back to its own node': [{ type: 'object', definitions: { X: { type: 'object', allOf: [{ $ref: '#/definitions/X' }, { properties: { a: { type: 'string' } } }] } }, properties: { x: { $ref: '#/definitions/X' } } }, [{ x: { a: 's' } }, { x: { a: 1 } }, { x: 5 }, {}]],
  'a cycle through anyOf and allOf': [{ $defs: { A: { anyOf: [{ $ref: '#/$defs/B' }, { type: 'string' }] }, B: { allOf: [{ $ref: '#/$defs/A' }], minLength: 2 } }, $ref: '#/$defs/A' }, ['x', 'xy', 3, null]],
}
let checked = 0
for (const [name, [schema, docs]] of Object.entries(cases)) {
  const ref = new Validator(schema, { engine: 'interpreter' })
  const mod = new Function('K', functionBody(specialize(schema, { verdict: true })))(K)
  const clo = compileClosures(schema, {})
  for (const d of docs) {
    const want = shape(ref.validate(d)); const verdict = ref.isValidObject(d)
    for (const [label, m] of [['module', mod], ['closures', clo]]) {
      assert.strictEqual(shape(m.validate(structuredClone(d))), want, `${name}, ${label}, ${JSON.stringify(d)}: errors`)
      assert.strictEqual(m.isValid(structuredClone(d)), verdict, `${name}, ${label}, ${JSON.stringify(d)}: verdict`)
      checked++
    }
  }
}
const r = (n) => ({ $ref: '#/$defs/' + n })
const REFUSED = [
  { $defs: { n: { type: 'object', properties: { c: r('n') }, oneOf: [r('n'), { required: ['z'] }] } }, $ref: '#/$defs/n' },
  { $defs: { n: { not: r('n') } }, $ref: '#/$defs/n' },
  { allOf: [r('b')], $defs: { b: { not: { $ref: '#' } } } },
  { ...r('a'), $defs: { a: { type: 'string', not: { $ref: '#' } } } },
  { ...r('a'), $defs: { a: { required: ['a'], if: { $ref: '#' }, then: { required: ['b'] } } } },
  { ...r('t'), $defs: { t: true }, not: { $ref: '#' } },
  { ...r('a'), $defs: { a: { not: r('b') }, b: r('a') } },
  { type: 'object', properties: { a: r('n') }, $defs: { n: { not: r('m') }, m: { allOf: [r('n')] } } },
  { dependentSchemas: { a: r('d') }, $defs: { d: { oneOf: [{ $ref: '#' }, { required: ['b'] }] } } },
  { properties: { a: true }, allOf: [r('x')], $defs: { x: { anyOf: [{ properties: { b: true }, required: ['b'] }, { $ref: '#' }] } }, unevaluatedProperties: false },
]
const CAUGHT = /^ir: a schema that comes back to itself on the same value/
for (const schema of REFUSED) {
  const at = JSON.stringify(schema)
  assert.throws(() => specialize(schema, { verdict: true }), (e) => CAUGHT.test(e.message), at)
  assert.throws(() => compileClosures(schema, {}), (e) => CAUGHT.test(e.message), at)
}
for (const schema of REFUSED.concat(Object.values(cases).map(([s]) => s), { ...r('a'), $defs: { a: r('b'), b: { ...r('a'), type: 'object' } } })) {
  assert.strictEqual(tableModule(schema, {}), null, 'table: ' + JSON.stringify(schema))
  assert.strictEqual(nodeModule(schema, {}).source, null, 'nodes: ' + JSON.stringify(schema))
}
// The keyword beside the cycle and not on it is no reason to refuse.
for (const schema of [{ $defs: { X: { allOf: [r('X')], not: { type: 'string' } } }, $ref: '#/$defs/X' }, { type: 'object', properties: { next: { oneOf: [{ $ref: '#' }, { type: 'null' }] } } }]) assert.doesNotThrow(() => specialize(schema, { verdict: true }), JSON.stringify(schema))
console.log(`ok: calls on a cycle answer as the current engine in the module and the closures (${checked} checks)`)
