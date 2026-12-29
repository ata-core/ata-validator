// The list of messages a node carries when `errorMessage` names keywords
// (lib/ir/nodes.mjs). The text form leaves out the absent entries at the end
// of the list and keeps the ones before a message; the data form (`tree`)
// writes each absent entry as null. A message is kept as written, commas at
// its end included.
//
// The list is trimmed with a regular expression over the joined text. It
// read a long run of commas inside a message once from each of its commas:
// 80,000 of them took 3.5 s, 400,000 took 91 s. It now starts each run once.
// The last check holds the time of such a message.
//
//   node tests/test_nodes_message_list.mjs
import assert from 'node:assert'
import { nodeModule, nodeChunk } from '../lib/ir/nodes.mjs'

const base = { type: 'string', minLength: 2, maxLength: 9, pattern: '^a' }
const text = (errorMessage) => {
  const src = nodeModule({ ...base, errorMessage }).source
  const at = src.indexOf('V([0,1,1,2,2,9,3,"^a"]')
  assert.ok(at >= 0, 'the node is written as one V() call')
  return src.slice(at, src.indexOf('))', at) + 1)
}
const data = (errorMessage) => nodeChunk([{ ...base, errorMessage }], { tree: true }).nodes[0][1]

// absent entries after the last message are left out, those before it stay
assert.strictEqual(text({ minLength: 'short' }), 'V([0,1,1,2,2,9,3,"^a"],[,"short"])')
assert.strictEqual(text({ pattern: 'p', type: 't' }), 'V([0,1,1,2,2,9,3,"^a"],["t",,,"p"])')
// a message that ends in commas keeps them
assert.strictEqual(text({ maxLength: 'a,b,,' }), 'V([0,1,1,2,2,9,3,"^a"],[,,"a,b,,"])')
// the data form holds every entry
assert.deepStrictEqual(data({ minLength: 'short' }), [null, 'short', null, null])
assert.deepStrictEqual(data({ maxLength: 'a,b,,' }), [null, null, 'a,b,,', null])
assert.deepStrictEqual(data({ pattern: 'p', type: 't' }), ['t', null, null, 'p'])

// a message of many commas: written whole, in time that grows with its length
const long = ','.repeat(400000) + 'x'
const t = performance.now()
const src = nodeModule({ ...base, errorMessage: { minLength: long, maxLength: 'b' } }).source
const ms = performance.now() - t
assert.ok(src.includes(JSON.stringify(long)), 'the long message is in the text as written')
assert.ok(ms < 5000, `a message of 400,000 commas took ${ms.toFixed(0)} ms to write`)

console.log('test_nodes_message_list: ok')
