// The web run-time engine (lib/core/web.mjs) under schema mutation. For every
// group of the official suite, six dialects, with a document the 2.0 browser
// entry's class accepts: each schema is changed one keyword at a time, in
// every subschema (tests/_schema_mutations.js), and every document whose
// verdict the change flips for the entry must flip the same way for the
// engine. An engine that ignores a keyword where it sits (behind a $ref, in a
// branch, beside unevaluated*) passes the unchanged suite and fails here.
// A schema either side refuses is counted, never passed. Verdicts only, from
// isValid and validate both; the errors are held by tests/test_web_engine.mjs
// and the gate.
import assert from 'node:assert'
import { createRequire } from 'node:module'
import { compile as web } from '../lib/core/web.mjs'
import { compile as table } from '../lib/core/table/engine.mjs'
import { ALL, registry } from './_table_pieces.mjs'
const require = createRequire(import.meta.url)
const suite = require('./suite-loader.js')
const { run, CONTEXTS } = require('./_schema_mutations.js')
const { Validator } = require('../index.v2.full.js')
const { metaschemas } = require('../lib/features/metaschemas.js')
Validator.use(metaschemas)
const meta = new Map(); metaschemas.add(meta)
const PIECES = { meta, checks: { ...require('../lib/features/formats.js').formats.checks, ...require('../lib/features/uri.js').uri.checks }, safe: require('../lib/safe-regex.js').compileSafe, dup: require('../lib/unique-dup.js').duplicatePair }

if (!suite.HAVE_SUITE) { console.log('skip: tests/suite is not checked out'); process.exit(0) }

const build = (compile, PIECES) => (schema) => {
  let v
  try { v = new Validator(schema, { richErrors: false, useDefaults: false }); v.isValidObject(null) } catch { return null }
  let e
  try { e = compile(schema, PIECES); e.isValid(null) } catch (err) { if (/^ata2:/.test(String(err && err.message))) return { oracle: (d) => v.isValidObject(d), candidate: null }; e = { isValid: () => { throw err } } }
  // validate's verdict comes from its own collecting walk, so it is held to isValid's on every mutant.
  return { oracle: (d) => v.isValidObject(d), candidate: (d) => { const a = e.isValid(d); return e.validate && e.validate(d).valid !== a ? 'isValid and validate disagree' : a } }
}
function * groups () {
  for (const dialect of Object.keys(suite.DIALECTS)) {
    for (const dir of ['', 'optional']) {
      for (const g of suite.cases(dialect, { dir, which: 'all' })) {
        if (g.externalSchemas !== null) continue
        yield { label: `${dialect}/${g.file}: ${g.description}`, schema: g.schema, docs: g.tests.map((t) => t.data) }
      }
    }
  }
}
const show = (d) => { try { return JSON.stringify(d).slice(0, 100) } catch { return String(d) } }
for (const [engine, make] of [['lib/core/web.mjs', build(web, PIECES)], ['lib/core/table', build(table, registry(ALL))]]) {
  const st = run(groups(), make)
  for (const f of st.failures.slice(0, 20)) console.log(`  ${f.label} | ${f.pointer} ${f.what} | [${f.contexts.join(', ')}] | ${show(f.doc)}: entry ${f.oracle}, engine ${f.candidate}`)
  assert.strictEqual(st.failures.length, 0, `${st.failures.length} mutated verdicts differ`)
  assert.ok(st.groups > 1500 && st.checked > 9000, `${st.groups} groups, ${st.checked} flips checked`)
  for (const c of ['top level', 'through $ref', 'in allOf', 'in anyOf', 'in oneOf', 'in not', 'in if/then/else']) assert.ok(st.contexts[c].checked > 50, `${c}: ${st.contexts[c].checked} flips checked`)
  const per = CONTEXTS.map((c) => `${c} ${st.contexts[c].checked}/${st.contexts[c].flips}`).join(', ')
  console.log(`test_web_engine_mutation: ok, ${engine}, ${st.groups} groups, ${st.mutants} mutants, ${st.checked} of ${st.flips} flipped verdicts checked (${st.declinedDocs} on schemas the engine refuses); by context, checked/flipped: ${per}`)
}
