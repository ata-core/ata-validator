'use strict'

// The one engine (lib/core/engine.js) under schema mutation. For every group
// of the official suite, six dialects, with a document the small engine
// accepts: each schema is changed one keyword at a time, in every subschema
// (tests/_schema_mutations.js), and every document whose verdict the change
// flips for the small engine must flip the same way for the engine, both in
// isValid and in validate().valid.
//
// The engine runs as a test build with the shadow on: every verdict also
// runs the walker with the forms off, and a difference throws, which counts
// as a failure here. The schema and arguments are what lib/validator-small.js
// hands its engine. A schema the engine declines is counted, never passed.

const assert = require('node:assert')
const suite = require('./suite-loader')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const small = require('../lib/validator-small.js')
const { createSmall } = require('../lib/engine-small.js')
const { run, CONTEXTS } = require('./_schema_mutations.js')
small.Validator.use(require('../lib/features/errorMessages.js').errorMessages, require('../lib/features/metaschemas.js').metaschemas)
// Every schema-decided group (lib/groups.js), as the full 2.0 entries register them.
require('../lib/validator-small.js').Validator.use(...require('../lib/features/groups.js').all)

// The test build: the engine's source with its TEST constant set, requires
// made absolute, written to a temporary file.
const src = fs.readFileSync(path.join(__dirname, '../lib/core/engine.js'), 'utf8')
assert.ok(src.includes('\nconst TEST = false\n'), 'engine.js has its TEST constant')
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ata-core-engine-'))
const file = path.join(dir, 'engine-shadow.js')
fs.writeFileSync(file, src.replace('\nconst TEST = false\n', '\nconst TEST = { shadow: true, faults: 0, generic: 0 }\n').replace(/require\('\.\.\//g, `require(${JSON.stringify(path.join(__dirname, '../lib') + '/')} + '`))
const E = require(file)
fs.rmSync(dir, { recursive: true, force: true })
const T = E._t.TEST

let last = null
class Capture extends small.Validator {}
Capture.prototype.core = (schema, args) => {
  if (args === undefined) return JSON.stringify(schema) || ''
  last = { schema, args }
  return createSmall(schema, args)
}
function capture (schema) {
  last = null
  try { new Capture(schema)._build() } catch { return null }
  return last
}

function build (schema) {
  const cap = capture(schema)
  if (cap === null) return null
  const oracle = createSmall(cap.schema, cap.args)
  if (oracle === null) return null
  let e
  try { e = E.createEngine(cap.schema, cap.args) } catch (err) { return { oracle: (d) => oracle.isValid(d), candidate: () => 'factory threw: ' + err.message } }
  return {
    oracle: (d) => oracle.isValid(d),
    candidate: e === null ? null : (d) => {
      const a = e.isValid(structuredClone(d))
      const r = e.validate(structuredClone(d))
      return r.valid === a ? a : `isValid ${a}, validate ${r.valid}`
    },
  }
}

function * groups () {
  // Every case of every dialect, the format-assertion ones included. A case
  // with external documents is left out, as one that named a remote was.
  for (const dialect of Object.keys(suite.DIALECTS)) {
    for (const dir of ['', 'optional']) {
      for (const g of suite.cases(dialect, { dir, which: 'all' })) {
        if (g.externalSchemas !== null) continue
        yield { label: `${dialect}/${g.file}: ${g.description}`, schema: g.schema, docs: g.tests.map((t) => t.data) }
      }
    }
  }
}

const st = run(groups(), build)
const show = (d) => { try { return JSON.stringify(d).slice(0, 100) } catch { return String(d) } }
for (const f of st.failures.slice(0, 20)) console.log(`  ${f.label} | ${f.pointer} ${f.what} | [${f.contexts.join(', ')}] | ${show(f.doc)}: small engine ${f.oracle}, engine ${f.candidate}`)
assert.strictEqual(st.failures.length, 0, `${st.failures.length} mutated verdicts differ`)
assert.strictEqual(T.faults, 0, `${T.faults} shadow differences`)
assert.strictEqual(T.generic, 0, `${T.generic} generic rejections`)
assert.strictEqual(st.declinedDocs, 0, `${st.declinedDocs} flips on declined schemas`)
assert.ok(st.groups > 1800 && st.checked > 13000, `${st.groups} groups, ${st.checked} flips checked`)
for (const c of CONTEXTS) assert.ok(st.contexts[c].checked > 100, `${c}: ${st.contexts[c].checked} flips checked`)
const per = CONTEXTS.map((c) => `${c} ${st.contexts[c].checked}/${st.contexts[c].flips}`).join(', ')
console.log(`test_core_engine_mutation: ok, ${st.groups} groups, ${st.mutants} mutants, ${st.checked} of ${st.flips} flipped verdicts checked, 0 declined; by context, checked/flipped: ${per}`)
