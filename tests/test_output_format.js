'use strict'

// The official suite shipped tests for the specification's own output format
// under `tests/suite/output-tests/`, separate from the validation tests. They
// check what a validator reports, not what it decides: the JSON Pointers in
// `keywordLocation` and `instanceLocation`, and which annotations survive.
//
// Nothing here ran them before. The first case in the 2020-12 set is a
// property key `~a/b` that has to come back as `/~0a~1b`, which is the bug
// this repo fixed by hand the same week it wired this file up. The suite had
// the test all along.
//
// Each case carries a schema that the produced output must satisfy, so the
// check is a validation of ata's output by ata, against a schema written by
// the specification. The output schema for the release is registered first,
// since the cases $ref it by URI.
//
// The unified suite layout dropped output-tests (upstream 8ef5253, #1221).
// They are kept under tests/fixtures/output-tests as they were at 245a45a,
// with the suite's license, so the checks below keep running.

const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert')
const { Validator } = require('..')
const { toOutput } = require('../lib/output-format')

const SUITE = path.join(__dirname, 'fixtures', 'output-tests')

// `basic` is defined for these two. The v1 `list` format is deliberately not
// run: it is still changing, and v1's own output schema does not define `list`
// yet, so there is nothing stable to hold an implementation to.
const DIALECTS = ['draft2019-09', 'draft2020-12']

let passed = 0
const failures = []

for (const dialect of DIALECTS) {
  const dir = path.join(SUITE, dialect, 'content')
  if (!fs.existsSync(dir)) continue

  const outputSchema = JSON.parse(fs.readFileSync(path.join(SUITE, dialect, 'output-schema.json'), 'utf8'))
  const registry = { [outputSchema.$id]: outputSchema }

  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.json'))) {
    for (const group of JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'))) {
      for (const test of group.tests) {
        const where = `${dialect}/${file} :: ${group.description} :: ${test.description}`
        const expected = test.output && test.output.basic
        if (!expected) continue
        let produced
        try {
          produced = toOutput(new Validator(group.schema), test.data, { format: 'basic' })
        } catch (e) {
          failures.push(`${where}\n    producing output threw: ${e.message}`)
          continue
        }
        let verdict
        try {
          verdict = new Validator(expected, { schemas: registry }).validate(produced)
        } catch (e) {
          failures.push(`${where}\n    checking output threw: ${e.message}`)
          continue
        }
        if (verdict.valid) {
          passed++
        } else {
          failures.push(
            `${where}\n    produced: ${JSON.stringify(produced)}\n    ` +
            verdict.errors.map((e) => `${e.keyword} at ${e.instancePath || '/'}: ${e.message}`).join('\n    '),
          )
        }
      }
    }
  }
}

const total = passed + failures.length
if (failures.length) {
  console.error(`FAIL output format: ${passed} of ${total} cases produce conforming output\n`)
  for (const f of failures) console.error('  ' + f + '\n')
  process.exit(1)
}

// lib/tools.mjs imports lib/output-format.js statically, so importing
// index.bundle.mjs or index.browser.mjs in Node reads it. The annotation walk
// (lib/output-format-impl.js) loads on the first toOutput call, not then.
{
  const { spawnSync } = require('node:child_process')
  const { pathToFileURL } = require('node:url')
  const root = path.resolve(__dirname, '..')
  for (const entry of ['index.bundle.mjs', 'index.browser.mjs']) {
    const src = `import { createRequire } from 'node:module'
      const { Validator, toOutput } = await import(${JSON.stringify(pathToFileURL(path.join(root, entry)).href)})
      const cache = createRequire(import.meta.url).cache
      const loaded = () => Object.keys(cache).some((f) => f.endsWith('output-format-impl.js'))
      const before = loaded()
      const out = toOutput(new Validator({ type: 'object', title: 't' }), {})
      console.log(JSON.stringify({ before, after: loaded(), out }))`
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', src], { encoding: 'utf8' })
    assert.strictEqual(r.status, 0, r.stderr)
    const { before, after, out } = JSON.parse(r.stdout.trim().split('\n').pop())
    assert.strictEqual(before, false, `importing ${entry} loaded the output format's annotation walk`)
    assert.strictEqual(after, true, `toOutput through ${entry} did not load lib/output-format-impl.js`)
    assert.deepStrictEqual(out, { valid: true, annotations: [{ valid: true, keywordLocation: '/title', instanceLocation: '', annotation: 't' }] })
  }
}

assert.ok(total > 0, 'no output tests were found to run')
console.log(`output format: ${passed} of ${total} suite output cases produce conforming basic output`)
