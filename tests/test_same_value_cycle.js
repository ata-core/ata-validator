'use strict'

// A schema that comes back to itself without moving to another value, such
// as {"not": {"$ref": "#"}}, has no answer of its own. The interpreted
// engine defines one: a (schema, value) pair met again while it is being
// checked counts as satisfied, so the schema is evaluated as f(f(true)).
// The plain walk answers that way. The closure tree, which takes over after
// the walk's first 1000 calls, kept its guard in another place and counted
// 64 ways back before looking, so {"not": {"$ref": "#"}, "type": "object"}
// answered {} valid for 1000 calls and invalid from then on, on every entry,
// and {"allOf": [{"$ref": "#"}, {"$ref": "#"}]} never returned.
//
// Here every entry of a validator is called past 3000 times on such schemas
// and each answer, the verdict and the whole error list, is held to a new
// interpreted validator's first call. A schema whose closure tree could come
// back to itself on one value, past a keyword that can turn a failure into a
// pass, keeps the plain walk; without such a keyword the tree gives the
// verdict and the walk the errors (lib/plan-compiler.js, `reenters`).

const assert = require('node:assert')
const { spawnSync } = require('node:child_process')
const { Validator } = require('..')
const { createInterpreter } = require('../lib/interpreter.js')

const CALLS = 3100
const ref = (n) => ({ $ref: '#/$defs/' + n })
const D2020 = 'https://json-schema.org/draft/2020-12/schema'

const SCHEMAS = {
  'not on itself': { not: { $ref: '#' }, type: 'object' },
  'if on itself': { if: { $ref: '#' }, then: false },
  'oneOf on itself': { oneOf: [{ $ref: '#' }, { type: 'string' }] },
  'oneOf, two ways back': { oneOf: [{ $ref: '#' }, { $ref: '#' }, { type: 'array' }] },
  'if, then and else': { if: { type: 'object' }, then: { not: { $ref: '#' } }, else: { $ref: '#' } },
  'else on itself': { if: { required: ['a'] }, then: { type: 'object' }, else: { not: { $ref: '#' } } },
  'two steps, not on the first': { not: ref('b'), $defs: { b: { allOf: [{ $ref: '#' }] } } },
  'two steps, not on the second': { allOf: [ref('b')], $defs: { b: { not: { $ref: '#' } } } },
  'two steps, two inversions': { not: ref('b'), $defs: { b: { not: { $ref: '#' } } } },
  'two steps, three inversions': { not: ref('b'), $defs: { b: { not: { not: { $ref: '#' } } } } },
  'three steps, one inversion': { ...ref('a'), $defs: { a: { allOf: [ref('b')] }, b: { not: ref('c') }, c: { anyOf: [ref('a'), { type: 'number' }] } } },
  'entered from outside': { ...ref('a'), $defs: { a: { not: ref('b') }, b: ref('a') } },
  'entered from a property': { type: 'object', properties: { a: ref('n') }, $defs: { n: { not: ref('m') }, m: { allOf: [ref('n')] } } },
  'a failing keyword beside the way in': { ...ref('a'), $defs: { a: { type: 'string', not: { $ref: '#' } } } },
  'required beside the way in': { ...ref('a'), $defs: { a: { required: ['a'], if: { $ref: '#' }, then: { required: ['b'] } } } },
  'a reference with the not beside it': { ...ref('t'), $defs: { t: true }, not: { $ref: '#' } },
  'allOf alone, a type beside it': { ...ref('a'), $defs: { a: { type: 'string', allOf: [{ $ref: '#' }] } } },
  'references alone': { ...ref('a'), $defs: { a: ref('b'), b: { ...ref('a'), type: 'object' } } },
  'then on itself': { ...ref('a'), $defs: { a: { type: 'object', if: { required: ['a'] }, then: { $ref: '#' }, else: { required: ['b'] } } } },
  'dynamic reference': { $schema: D2020, $id: 'https://e.com/dyn', $dynamicAnchor: 'm', not: { $dynamicRef: '#m' }, type: 'object' },
  'dynamic reference, two steps': { $schema: D2020, $id: 'https://e.com/dyn2', $dynamicAnchor: 'm', allOf: [ref('b')], $defs: { b: { oneOf: [{ $dynamicRef: '#m' }, { type: 'string' }] } } },
  'an anchor': { $schema: D2020, $id: 'https://e.com/anc', not: { $ref: '#top' }, $defs: { x: { $anchor: 'top', allOf: [{ $ref: 'https://e.com/anc' }] } } },
  'dependentSchemas': { dependentSchemas: { a: { not: { $ref: '#' } } } },
  'dependentSchemas, two steps': { dependentSchemas: { a: ref('d') }, $defs: { d: { oneOf: [{ $ref: '#' }, { required: ['b'] }] } } },
  'unevaluatedProperties': { properties: { a: true }, allOf: [ref('x')], $defs: { x: { anyOf: [{ properties: { b: true }, required: ['b'] }, { $ref: '#' }] } }, unevaluatedProperties: false },
  'unevaluatedProperties under not': { properties: { a: true }, not: ref('x'), $defs: { x: { properties: { b: true }, allOf: [{ $ref: '#' }], unevaluatedProperties: false } } },
  'maxContains beside not': { type: 'array', contains: { type: 'number' }, maxContains: 1, not: { $ref: '#' } },
  'draft 7 definitions': { $schema: 'http://json-schema.org/draft-07/schema#', not: { $ref: '#/definitions/b' }, definitions: { b: { allOf: [{ $ref: '#' }] } } },
  'two references under allOf': { allOf: [{ $ref: '#' }, { $ref: '#' }] },
  'two references under allOf, with a type': { type: 'object', allOf: [{ $ref: '#' }, { $ref: '#' }, { $ref: '#' }] },
}

// One document of each JSON type, and objects that do and do not hold the
// names the schemas read.
const DOCS = [{}, { a: 1 }, { a: 1, b: 2 }, { b: 'x' }, { a: { a: 1 } }, [], [1], [1, 2], ['x'], 1, 1.5, 'x', '', null, true, false]

const text = (d) => JSON.stringify(d)
const whole = (r) => JSON.stringify([r.valid, r.errors])
const ENTRIES = {
  'validate': [{}, (v, d) => whole(v.validate(d))],
  'isValidObject': [{}, (v, d) => String(v.isValidObject(d))],
  'validateJSON': [{}, (v, d) => whole(v.validateJSON(text(d)))],
  'validateJSON(Buffer)': [{}, (v, d) => whole(v.validateJSON(Buffer.from(text(d))))],
  'isValidJSON': [{}, (v, d) => String(v.isValidJSON(text(d)))],
  'isValid(Buffer)': [{}, (v, d) => String(v.isValid(Buffer.from(text(d))))],
  'validateAndParse': [{}, (v, d) => { const r = v.validateAndParse(text(d)); return JSON.stringify([r.valid, r.valid ? null : r.errors]) }],
  'validate, plain errors': [{ richErrors: false }, (v, d) => whole(v.validate(d))],
  'validate, abortEarly': [{ abortEarly: true }, (v, d) => whole(v.validate(d))],
}
const copy = (s) => JSON.parse(JSON.stringify(s))

function stable (names) {
  let answers = 0
  for (const name of names) {
    const schema = SCHEMAS[name]
    // What each entry owes each document: a new interpreted validator's
    // first call.
    const want = {}
    for (const [entry, [opts, call]] of Object.entries(ENTRIES)) {
      want[entry] = DOCS.map((d) => call(new Validator(copy(schema), { ...opts, engine: 'interpreter' }), d))
    }
    // The verdict of every entry is the plain walk's.
    const plain = createInterpreter(copy(schema), { tier: Infinity })
    DOCS.forEach((d, i) => {
      const ok = plain.isValid(d)
      for (const entry of Object.keys(ENTRIES)) {
        const w = want[entry][i]
        assert.strictEqual(w === 'true' || w.startsWith('[true'), ok, `${name}: ${entry} on ${text(d)}, first call against the plain walk`)
      }
    })
    for (const engine of ['interpreter', undefined]) {
      for (const [entry, [opts, call]] of Object.entries(ENTRIES)) {
        const v = new Validator(copy(schema), engine ? { ...opts, engine } : opts)
        for (let i = 0; i < CALLS; i++) {
          const k = i % DOCS.length
          const got = call(v, DOCS[k])
          if (got !== want[entry][k]) assert.fail(`${name}: ${entry}${engine ? ', interpreted' : ''}, call ${i + 1} on ${text(DOCS[k])}\n  want ${want[entry][k]}\n  got  ${got}`)
          answers++
        }
      }
      // Every entry of one validator in turn.
      const v = new Validator(copy(schema), engine ? { engine } : {})
      const mixed = Object.entries(ENTRIES).filter(([, [opts]]) => Object.keys(opts).length === 0)
      for (let i = 0; i < CALLS; i++) {
        const k = (i * 7) % DOCS.length
        const [entry, [, call]] = mixed[i % mixed.length]
        const got = call(v, DOCS[k])
        if (got !== want[entry][k]) assert.fail(`${name}: entries in turn${engine ? ', interpreted' : ''}, call ${i + 1} (${entry}) on ${text(DOCS[k])}\n  want ${want[entry][k]}\n  got  ${got}`)
        answers++
      }
    }
  }
  return answers
}

// A value JSON cannot carry: an object that holds itself, under a schema
// that recurses through a property. The tree finds the pair again only
// there, and hands that document to the plain walk. The verdict is the
// walk's at every call; so is the error list, on these schemas. Interpreted
// engine only: generated code settles such an object by a guard of its own
// and answers some of these schemas otherwise, at every call alike.
const LOOPS = {
  'not around the way down': { type: 'object', properties: { v: { type: 'number' }, next: { not: { $ref: '#' } } } },
  'oneOf around the way down': { type: 'object', properties: { next: { oneOf: [{ $ref: '#' }, { type: 'object', required: ['v'] }] }, v: { type: 'number' } } },
  'if around the way down': { type: 'object', properties: { next: { if: { $ref: '#' }, then: { required: ['v'] } } } },
  'two ways down': { type: 'object', properties: { left: { $ref: '#' }, right: { $ref: '#' }, v: { type: 'number' } } },
  'two ways down, one inverted': { type: 'object', properties: { left: { $ref: '#' }, right: { not: { $ref: '#' } } } },
  'a keyword beside the reference': { ...ref('n'), required: ['v'], $defs: { n: { type: 'object', properties: { next: { $ref: '#' }, v: { type: 'number' } } } } },
  'items': { type: 'array', items: { not: { $ref: '#' } } },
}
function loops () {
  const one = (own) => { const o = { ...own }; o.next = o; o.left = o; o.right = o; return o }
  const two = (a, b) => { const x = { ...a }, y = { ...b }; x.next = y; y.next = x; x.left = y; x.right = x; y.left = x; y.right = y; return x }
  const arr = () => { const a = []; a.push(a); return a }
  const arr2 = () => { const a = [1], b = [a]; a.push(b); return a }
  const make = [() => one({}), () => one({ v: 1 }), () => one({ v: 'x' }), () => two({ v: 1 }, { v: 2 }), () => two({ v: 1 }, { v: 'x' }), () => two({}, { v: 1 }), arr, arr2]
  let answers = 0
  for (const [name, schema] of Object.entries(LOOPS)) {
    make.forEach((mk, k) => {
      const first = new Validator(copy(schema), { engine: 'interpreter' })
      const want = whole(first.validate(mk())), ok = first.isValidObject(mk())
      assert.strictEqual(want.startsWith('[true'), ok, `${name}, object ${k}: validate() and isValidObject() of one validator`)
      const v = new Validator(copy(schema), { engine: 'interpreter' })
      const e = new Validator(copy(schema), { engine: 'interpreter' })
      const d = mk()
      for (let i = 0; i < CALLS; i++) {
        assert.strictEqual(v.isValidObject(d), ok, `${name}, object ${k}: isValidObject() call ${i + 1}`)
        const got = whole(e.validate(d))
        if (got !== want) assert.fail(`${name}, object ${k}: validate() call ${i + 1}\n  want ${want}\n  got  ${got}`)
        answers += 2
      }
    })
  }
  return answers
}

if (process.argv[2] === 'child') {
  const names = process.argv[3] === 'all' ? Object.keys(SCHEMAS) : process.argv.slice(3)
  const n = stable(names) + (process.argv[3] === 'all' ? loops() : 0)
  console.log(String(n))
  process.exit(0)
}

// In processes of their own, so that a schema that never returns fails the
// test instead of holding it.
const run = (args, env) => {
  const r = spawnSync(process.execPath, [__filename, 'child', ...args], { env: { ...process.env, ...env }, encoding: 'utf8', timeout: 240000 })
  if (r.error || r.status !== 0) {
    console.error(r.stdout + r.stderr)
    assert.fail(r.error && r.error.code === 'ETIMEDOUT' ? `did not return: ${args.join(', ')}` : `failed: ${args.join(', ')}`)
  }
  return Number(r.stdout.trim().split('\n').pop())
}
const withNative = !!require('../lib/native-load')()
let total = run(['all'], {})
const bytes = run(['not on itself', 'if on itself', 'two steps, three inversions', 'a failing keyword beside the way in', 'dynamic reference', 'two references under allOf'], { ATA_NO_NATIVE: '1' })
total += bytes
console.log(`ok: a schema that comes back to itself on one value answers the same at every call, ${Object.keys(SCHEMAS).length} schemas and ${Object.keys(LOOPS).length} with objects that hold themselves, ${total} answers (${bytes} of them with ATA_NO_NATIVE=1${withNative ? '' : ', and no native addon in the first run either'})`)
