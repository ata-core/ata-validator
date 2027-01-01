'use strict'
// A schema that comes back to a node on the same value, as a definition whose
// `$ref` is `#` does, has no answer of its own. The interpreted engine defines
// one: a (schema, value) pair met again while it is being checked counts as
// satisfied. Its plain walk holds the pair for all of a node's keywords. The
// closure tree that takes over after 1000 walks held it for the reference
// alone and first looked for it 64 references deep, and under not, oneOf or
// if the two come to opposite answers. On 1.66.5
//
//   {"$ref":"#/$defs/a","allOf":[{"$ref":"#/$defs/a"}],"$defs":{"a":{"not":{"$ref":"#"}}}}
//
// refused {} for its first 500 to 1000 calls and accepted it from then on, on
// validate(), validateJSON(), isValidObject(), isValidJSON() and isValid(), and {"allOf":[{"$ref":"#"},{"$ref":"#"}]} did not return. The
// tree now guards such references where the walk does (`loops` in
// lib/plan-compiler.js).
//
// The tree is held to the walk, verdict and error list, and each entry to its
// own first answer. In a child process, so that a schema that does not return
// fails the test instead of holding it.
const assert = require('node:assert')
const { spawnSync } = require('node:child_process')

if (process.argv[2] !== 'child') {
  for (const env of [{}, { ATA_NO_NATIVE: '1' }]) {
    const r = spawnSync(process.execPath, [...process.execArgv, __filename, 'child'], { env: { ...process.env, ...env }, encoding: 'utf8', timeout: 180000 })
    process.stdout.write(r.stdout)
    if (r.status !== 0) { console.error(r.stderr); assert.fail(r.error ? String(r.error) : 'exit ' + r.status + ' ' + r.signal) }
  }
  process.exit(0)
}

const { Validator } = require('..')
const { createInterpreter } = require('../lib/interpreter.js')
const D2020 = 'https://json-schema.org/draft/2020-12/schema'
const ref = (n) => ({ $ref: '#/$defs/' + n })
const root = { $ref: '#' }
const copy = (x) => JSON.parse(JSON.stringify(x))
const DOCS = [{}, { a: 1 }, { a: { a: 1 }, b: 'x' }, { b: 2 }, [], [1], [[1], {}], 1, 'x', null]

// One schema or more for each keyword that hands its own value on.
const SCHEMAS = {
  'the reported shape': { $ref: '#/$defs/a', allOf: [ref('a')], $defs: { a: { not: root } } },
  'not beside a reference': { ...ref('t'), not: root, $defs: { t: true } },
  'not on the root': { not: root, type: 'object' },
  'oneOf': { oneOf: [root] },
  'oneOf, a way in from outside': { ...ref('a'), $defs: { a: { oneOf: [ref('a'), { type: 'object' }] } } },
  'two definitions': { ...ref('a'), $defs: { a: { not: ref('b') }, b: { allOf: [ref('a')] } } },
  'two definitions, below a property': { properties: { a: ref('a') }, $defs: { a: { not: ref('b') }, b: { allOf: [ref('a')] } } },
  'anyOf': { ...ref('a'), $defs: { a: { allOf: [ref('b')] }, b: { not: ref('c') }, c: { anyOf: [ref('a'), { type: 'number' }] } } },
  'if': { ...ref('a'), $defs: { a: { if: ref('a'), then: { type: 'object' }, else: { type: 'array' } } } },
  'then': { ...ref('a'), $defs: { a: { if: { type: 'object' }, then: { not: ref('a') } } } },
  'else': { ...ref('a'), $defs: { a: { if: { type: 'object' }, else: { not: ref('a') } } } },
  'dependentSchemas': { ...ref('a'), $defs: { a: { dependentSchemas: { a: { not: ref('a') } } } } },
  'propertyDependencies': { ...ref('a'), $defs: { a: { propertyDependencies: { b: { x: { not: ref('a') } } } } } },
  '$dynamicRef': { $schema: D2020, $id: 'https://e.com/d', $ref: '#n', $defs: { a: { $dynamicAnchor: 'n', not: { $dynamicRef: '#n' } } } },
  '$anchor': { $schema: D2020, $ref: '#t', $defs: { a: { $anchor: 't', not: { $ref: '#t' } } } },
  'unevaluatedProperties': { ...ref('a'), $defs: { a: { properties: { a: true }, anyOf: [ref('a'), { properties: { b: true } }], unevaluatedProperties: false } } },
  'two references': { allOf: [root, root] },
  'two references, three times': { type: 'object', allOf: [root, root, root], anyOf: [root, root] },
}

let asked = 0
function treeAsWalk (schema, name) {
  const walk = createInterpreter(copy(schema), { tier: Infinity })
  const tree = createInterpreter(copy(schema), { tier: 0 })
  assert.ok(tree._fastRoot() !== null, name + ': a tree')
  for (const d of DOCS) {
    const where = `${name}: ${JSON.stringify(schema)} on ${JSON.stringify(d)}`
    assert.strictEqual(tree.isValid(d), walk.isValid(d), 'verdict: ' + where)
    assert.strictEqual(JSON.stringify(tree.validate(d)), JSON.stringify(walk.validate(d)), 'errors: ' + where)
    asked += 2
  }
}
for (const [name, schema] of Object.entries(SCHEMAS)) treeAsWalk(schema, name)

// Every pair of a small root and a small definition that refer to each other.
const ROOTS = []
for (const r of [ref('a'), root, {}]) {
  for (const x of [ref('a'), root, { type: 'object' }, { not: ref('a') }]) {
    ROOTS.push({ ...r, not: x }, { ...r, if: x, then: false })
    for (const list of ['allOf', 'anyOf', 'oneOf']) for (const y of [ref('a'), { not: root }, true]) ROOTS.push({ ...r, [list]: [x] }, { ...r, [list]: [x, y] })
  }
}
let made = 0
for (const r of ROOTS) {
  for (const a of [root, { not: root }, { oneOf: [root] }, { type: 'object', allOf: [root] }, { properties: { a: root }, not: ref('a') }]) {
    treeAsWalk({ ...r, $defs: { a } }, 'made')
    made++
  }
}

// Every entry answers as it did on its first call, past the switch.
const ENTRIES = {
  validate: (v, d) => v.validate(d),
  isValidObject: (v, d) => v.isValidObject(d),
  validateJSON: (v, d) => v.validateJSON(JSON.stringify(d)),
  isValidJSON: (v, d) => v.isValidJSON(JSON.stringify(d)),
  'isValid(buffer)': (v, d) => v.isValid(Buffer.from(JSON.stringify(d))),
}
const text = (r) => JSON.stringify(typeof r === 'boolean' ? r : [r.valid, r.errors])
for (const [name, schema] of Object.entries(SCHEMAS)) {
  const plain = createInterpreter(copy(schema), { tier: Infinity })
  for (const engine of [undefined, 'interpreter']) {
    for (const [entry, call] of Object.entries(ENTRIES)) {
      const v = new Validator(copy(schema), engine ? { engine } : {})
      const first = DOCS.map((d) => text(call(v, d)))
      DOCS.forEach((d, i) => assert.strictEqual(/^(?:\[)?true/.test(first[i]), plain.isValid(d), `${name}: ${entry} on ${JSON.stringify(d)}`))
      for (let i = 0; i < 1100; i++) {
        const k = i % DOCS.length
        const got = text(call(v, DOCS[k]))
        if (got !== first[k]) assert.fail(`${name}: ${entry}, call ${DOCS.length + i + 1} on ${JSON.stringify(DOCS[k])}\n  first ${first[k]}\n  now   ${got}`)
        asked++
      }
    }
  }
}

// Ordinary recursion, which moves to a child on each way round.
const ORDINARY = [
  { type: 'object', properties: { v: { type: 'integer' }, next: root } },
  { ...ref('n'), $defs: { n: { type: 'object', properties: { v: { type: 'integer' }, kids: { type: 'array', items: ref('n') } }, required: ['v'] } } },
]
const list = (n, v) => { let d = { v }; for (let i = 0; i < n; i++) d = { v: i, next: d }; return d }
const tree = (n, v) => (n === 0 ? { v } : { v: n, kids: [{ v: 1 }, tree(n - 1, v)] })
for (const s of ORDINARY) {
  const t = createInterpreter(s, { tier: 0 })
  assert.ok(t._fastRoot() !== null, 'ordinary recursion compiles')
  for (const n of [1, 70, 500]) {
    const at = s.properties ? list : tree
    assert.strictEqual(t.isValid(at(n, 1)), true)
    assert.strictEqual(t.isValid(at(n, 'x')), false)
    assert.strictEqual(t.validate(at(n, 'x')).errors.length, 1)
  }
}
console.log(`ok: a schema that comes back to itself on one value answers the same at every call, ${Object.keys(SCHEMAS).length} schemas by keyword and ${made} made ones, ${asked} answers${process.env.ATA_NO_NATIVE ? ', without the addon' : ''}`)
process.exit(0)
