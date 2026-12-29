// The official suite, six dialects, on the table core with every piece but
// lax (tests/_table_full.mjs), as tests/run_suite.js runs it on the Node root:
// the required cases with format as an annotation, the format-assertion cases
// with format asserted, each with its own documents. Every verdict is the
// suite's and the Node root's. A schema the core refuses is listed with the
// refusal, by the name it gives. Once as it is, and
// once more in a process with code generation blocked. Where the Node root
// and the suite part (tests/run_suite.js lists those as known failures) the
// core is held to the Node root, and the cases are counted.
import assert from 'node:assert'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { Validator } from './_table_full.mjs'
const require = createRequire(import.meta.url)
const suite = require('./suite-loader.js')
const { Validator: Root } = require('../index.js')
const CHILD = process.argv.includes('--child')
const counts = {}; const wrong = []; const refused = new Map(); let known = 0
for (const dialect of Object.keys(suite.DIALECTS)) {
  const c0 = counts[dialect] = { required: 0, assertion: 0, refused: 0 }
  for (const [which, opts] of [['required', { assertFormat: false, useDefaults: false }], ['assertion', { assertFormat: true, useDefaults: false }]]) {
    for (const { file, cases } of suite.files(dialect, { which })) {
      for (const c of cases) {
        const o = { ...opts, schemas: suite.registry(c) }
        let v; let root
        try { v = new Validator(c.schema, o); v.isValidObject(null) } catch (e) { v = e }
        try { root = new Root(c.schema, o) } catch (e) { root = e }
        for (const t of c.tests) {
          const where = `${dialect} ${file}: ${c.description}: ${t.description}`
          if (v instanceof Error) { assert.match(v.message, /^ata2: /, where); refused.set(`${dialect} ${file}: ${c.description}`, v.message); c0.refused++; continue }
          const got = [v.validate(t.data).valid, v.isValidObject(t.data)]
          const want = root instanceof Error ? null : root.validate(t.data).valid
          if (got[0] !== want || got[1] !== want) wrong.push(`${where}: ${got}, the suite ${t.valid}, the Node root ${want}`)
          else { c0[which]++; if (want !== t.valid) known++ }
        }
      }
    }
  }
}
for (const w of wrong.slice(0, 30)) console.log('  ' + w)
if (!CHILD) for (const [k, m] of refused) console.log(`  refused: ${k}: ${m}`)
assert.strictEqual(wrong.length, 0, `${wrong.length} differences`)
// The four schemas the core refuses: a meta-schema of the case's own with a
// $vocabulary, which the core does not read.
assert.deepStrictEqual([...refused].map(([k, m]) => k.replace(/:.*/, '') + ' ' + m), [
  'draft2019-09 vocabulary.json ata2: vocabularies', 'draft2019-09 vocabulary.json ata2: vocabularies', 'draft2019-09 vocabulary.json ata2: vocabularies',
  'draft2020-12 vocabulary.json ata2: vocabularies', 'draft2020-12 vocabulary.json ata2: vocabularies', 'draft2020-12 vocabulary.json ata2: vocabularies',
])
// A format named like a method of Object is a format the core does not
// know, as the Node root has it, asserted or not.
for (const format of ['hasOwnProperty', 'isPrototypeOf', 'toString', 'constructor', '__proto__', 'valueOf']) {
  for (const assertFormat of [true, false]) {
    for (const d of ['x', 1]) assert.strictEqual(new Validator({ format }, { assertFormat }).validate(d).valid, new Root({ format }, { assertFormat }).validate(d).valid, format)
  }
}
const line = `${known} where the Node root parts from the suite; ` + Object.entries(counts).map(([d, c]) => `${d} ${c.required} and ${c.assertion} format-assertion${c.refused ? `, ${c.refused} in refused schemas` : ''}`).join(', ')
if (CHILD) { console.log(line); process.exit(0) }
const blocked = spawnSync(process.execPath, ['--disallow-code-generation-from-strings', fileURLToPath(import.meta.url), '--child'], { encoding: 'utf8' })
assert.strictEqual(blocked.status, 0, blocked.stdout + blocked.stderr)
assert.strictEqual(blocked.stdout.trim(), line, 'the same with code generation blocked')
console.log(`ok: the table core with every piece answers the official suite as the Node root, 0 differences, ${refused.size} schemas refused by name: ${line}; the same with code generation blocked`)

// assertFormat: false reaches the meta-schemas the core adds itself: their
// formats are annotations too, as on the Node root's interpreted engine.
{
  let n = 0
  for (const $ref of ['http://json-schema.org/draft-07/schema#', 'http://json-schema.org/draft-06/schema#', 'http://json-schema.org/draft-04/schema#', 'https://json-schema.org/draft/2019-09/schema', 'https://json-schema.org/draft/2020-12/schema']) {
    for (const d of [{ $id: 'a b' }, { pattern: '(' }, { $ref: 'a b' }, { properties: { a: { $id: 'a b' } } }, { type: 'string' }]) {
      for (const o of [{ assertFormat: false }, {}]) {
        assert.strictEqual(new Validator({ $ref }, o).validate(d).valid, new Root({ $ref }, { ...o, engine: 'interpreter' }).validate(d).valid, `${$ref} ${JSON.stringify(d)} ${JSON.stringify(o)}`)
        n++
      }
    }
  }
  if (!CHILD) console.log(`ok: ${n} documents against an official meta-schema, with formats asserted and not, as the Node root`)
}
