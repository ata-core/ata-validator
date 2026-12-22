'use strict'

// The gate's pattern table paths (scripts/gate.js): modules written with a
// table for every pattern that takes the linear engine (patternTables:
// 'always'), held to the Validator on the official suite's six dialects,
// and on SchemaStore where a checkout is found (ATA_SCHEMASTORE, or
// ../schemastore beside the repository). A pattern the construction refuses
// keeps the engine in its module, and that answer is the module's. The
// paths must take the suite's schemas, carry a table in some modules (a run
// where none did would hold nothing), never a table and the engine in one
// module (SchemaStore's refused patterns are the real mixed case), and
// differ nowhere. The nodes form, which refused every such pattern, refuses
// none of the suite's now. The same modules with patternTables: 'never'
// carry the engine and no table, as every module did before tables.

const assert = require('node:assert')
const fs = require('node:fs')
const path = require('node:path')
const { run, summary, patternTabled, patternMixed, patternLinear, patternEngine, nodesRefused } = require('../scripts/gate.js')

const PATHS = ['ir module, pattern tables', 'module, pattern tables', 'ir module, pattern engine', 'module, pattern engine', 'nodes']
const TABLES = PATHS.slice(0, 2)
const ENGINE = PATHS.slice(2, 4)
const store = process.env.ATA_SCHEMASTORE || path.join(__dirname, '..', '..', 'schemastore')
const withStore = fs.existsSync(path.join(store, 'src', 'schemas', 'json'))
const clear = () => { for (const o of [patternTabled, patternMixed, patternLinear, patternEngine, nodesRefused]) for (const k of Object.keys(o)) delete o[k] }
const n = (o, k) => o[k] || 0

;(async () => {
  // The suite alone first: the nodes refusals are counted on it.
  const r = await run({ paths: PATHS })
  for (const name of PATHS) {
    const s = r.stats.paths[name]
    assert.ok(s, `${name} did not run`)
    assert.ok(s.taken > 500 && s.docs > 10000, `${name} took ${s.taken} schemas and ${s.docs} documents`)
    assert.strictEqual(s.diffs + s.threw, 0, '\n' + summary(r))
  }
  // Every module written for a schema with such a pattern has a table: the
  // suite's patterns are all taken.
  for (const name of TABLES) {
    assert.ok(n(patternLinear, name) > 0, `${name}: no module for a schema with a linear-engine pattern\n${summary(r)}`)
    assert.strictEqual(n(patternTabled, name), n(patternLinear, name), `${name}: ${n(patternTabled, name)} modules with a table of ${n(patternLinear, name)} for a schema with a linear-engine pattern\n${summary(r)}`)
    assert.strictEqual(n(patternMixed, name), 0, `${name}: modules with a table and the engine together\n${summary(r)}`)
  }
  for (const name of ENGINE) {
    assert.strictEqual(n(patternTabled, name), 0, `${name}: a module with a table under 'never'`)
    assert.strictEqual(n(patternEngine, name), n(patternLinear, name), `${name}: ${n(patternEngine, name)} modules with the engine of ${n(patternLinear, name)}`)
  }
  const linear = (nodesRefused.nodes || {})['a pattern that needs the linear engine'] || 0
  assert.strictEqual(linear, 0, `the nodes form refused ${linear} suite schemas for a pattern that needs the linear engine`)
  const suiteLine = TABLES.map((k) => `${k} ${r.stats.paths[k].taken} schemas, ${n(patternTabled, k)} with a table`).join('; ')
  let storeLine = 'SchemaStore not found'
  if (withStore) {
    clear()
    const s = await run({ paths: [...TABLES, 'nodes'], suite: false, schemastore: store })
    for (const name of [...TABLES, 'nodes']) {
      const st = s.stats.paths[name]
      assert.strictEqual(st.diffs + st.threw, 0, '\n' + summary(s))
    }
    for (const name of TABLES) {
      assert.ok(n(patternTabled, name) > 0, `${name}: no SchemaStore module carried a pattern table`)
      assert.strictEqual(n(patternMixed, name), 0, `${name}: SchemaStore modules with a table and the engine together`)
      assert.strictEqual(n(patternTabled, name) + n(patternEngine, name), n(patternLinear, name), `${name}: SchemaStore, ${n(patternTabled, name)} with a table and ${n(patternEngine, name)} with the engine of ${n(patternLinear, name)}`)
    }
    const nl = (nodesRefused.nodes || {})['a pattern that needs the linear engine'] || 0
    storeLine = 'SchemaStore: ' + TABLES.map((k) => `${k} ${s.stats.paths[k].taken} schemas, ${n(patternTabled, k)} with a table, ${n(patternEngine, k)} with the engine`).join('; ') + `; nodes ${s.stats.paths.nodes.taken} schemas, ${nl} refused for a pattern without a table`
  }
  console.log(`test_pattern_table_gate: ${suiteLine}; 0 differences. ${storeLine}`)
})().catch((e) => { console.error(e); process.exit(1) })
