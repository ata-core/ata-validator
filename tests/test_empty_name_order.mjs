// A property may be named "". Its errors stand where the schema declares it,
// as every other's do: the walk that ranks a schemaPath took the empty name
// for no segment, so a list that is sorted put them first.
import assert from 'node:assert'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { specialize } from '../lib/ir/index.mjs'

const require = createRequire(import.meta.url)
const { Validator } = require('../index.js')
const { rankFor } = require('../lib/schema-order.js')
const kernels = pathToFileURL(path.resolve('lib/kernels/index.mjs')).href

assert.deepStrictEqual(rankFor({ a: 1, '': { b: 1, '': 2 } }, '#//'), [1, 1])
assert.deepStrictEqual(rankFor({ a: 1, '': 1 }, '#/'), [1])
assert.deepStrictEqual(rankFor({ a: 1 }, '#'), [])

const text = { type: 'string', minLength: 3 }
const rows = { type: 'array', items: { type: 'object', properties: { x: text, '': text, y: text }, required: ['x', '', 'y'] } }
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ata-empty-'))
let n = 0
try {
  for (const names of [['a', '', 'b'], ['a', 'b', ''], ['', 'a', 'b']]) {
    const schema = { type: 'object', properties: { ...Object.fromEntries(names.map((k) => [k, text])), rows }, required: names }
    const v = new Validator(schema)
    const file = path.join(dir, `m${n}.mjs`)
    fs.writeFileSync(file, specialize(schema, { from: kernels }))
    const module = await import(pathToFileURL(file).href)
    const all = Object.fromEntries(names.map((k) => [k, 'x']))
    const show = (r) => r.errors.map((e) => `${e.instancePath} ${e.keyword} ${e.params.missingProperty ?? ''}`)
    for (const doc of [all, {}, { ...all, rows: [{ x: 'x', '': 'x', y: 'x' }, {}] }]) {
      const got = show(module.validate(doc))
      assert.deepStrictEqual(got, show(v.validate(doc)), JSON.stringify([names, doc]))
      if (doc === all) assert.deepStrictEqual(got, names.map((k) => `/${k} minLength `))
      n++
    }
  }
} finally { fs.rmSync(dir, { recursive: true, force: true }) }
console.log(`test_empty_name_order: ok, ${n} documents`)
