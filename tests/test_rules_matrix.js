'use strict'

// Each rule of tests/rules, on every path scripts/gate.js knows and on the
// calls beside them, held to the interpreted engine. A rule that is written
// in more than one place parts there first, on schemas neither corpus holds:
// a `const` holding a member named `__proto__` and an absolute `$ref` with
// `%2F` in its fragment were both answered the wrong way round by
// ata-validator/ir, and accepted what the Validator refuses.
//
// The same rows run again in a child process with the small twin on.
//
//   node tests/test_rules_matrix.js          every rule
//   node tests/test_rules_matrix.js pointer  one rule

const assert = require('node:assert')
const { spawnSync } = require('node:child_process')
const { load, run } = require('./rules/harness')

const TWIN = process.argv.includes('twin')
const ALL = ['literal', 'pointer', 'bounds']
const RULES = ALL.filter((n) => !ALL.some((x) => process.argv.includes(x)) || process.argv.includes(n))

// Differences on a path outside lib/ir, as `path | row | document`: printed,
// and the test fails when one is not listed or a listed one is gone. None.
const PENDING = []
const inIr = (name) => /^(?:ir |nodes)/.test(name)
// For a value the meta-schema refuses (rule `bounds`) every call of a
// Validator and every module of `ata build` answers as the rule does. The
// engines beside them may refuse the document or the schema where the rule
// accepts, and none may accept where it refuses.
const beside = (name) => inIr(name) || /^(?:v2 core|table |small engine|closure tree)/.test(name)
const stricter = (d) => d.accepts === false || d.says.startsWith('building threw: ')

// Where the interpreted engine finds a target RFC 6901 does not give. 1.66.2
// answers the same, and so does every path here.
const APART = {
  literal: [],
  bounds: [],
  pointer: [
    // An array index goes through Number(). Decided: 2.0 keeps 1.66.2's answer.
    { what: 'an array index written another way, kept', rows: 126, is: (row) => /, (?:allOf|prefixItems|items, draft-07), "(?:|00|01|1e0|-0| 1)"$/.test(row) },
  ],
}

;(async () => {
  const env = await load(TWIN)
  const failures = []; const pending = []
  for (const name of RULES) {
    const r = await run(require('./rules/' + name), env)
    if (name === 'bounds') {
      const before = r.diffs.length
      r.diffs = r.diffs.filter((d) => !(beside(d.path) && stricter(d)))
      console.log(`  refused by an engine beside the Validator: ${before - r.diffs.length} documents`)
      // Lower it when one of them comes to answer as the Validator does.
      assert.strictEqual(before - r.diffs.length, TWIN ? 0 : 6848, 'bounds: documents an engine beside the Validator refuses and the rule accepts')
    }
    // A reference the interpreted engine threw for was one whose fragment
    // does not decode; it is read as written, and nothing throws.
    if (name === 'pointer') assert.strictEqual(r.threw, 0, 'pointer: the interpreted engine throws for a schema of the matrix')
    for (const d of r.diffs) (inIr(d.path) ? failures : pending).push({ ...d, rule: name })
    for (const [row, l] of r.apart) if (!APART[name].some((a) => a.is(row))) failures.push({ rule: name, path: 'interpreted engine', row, document: '', says: l[0] })
    console.log(`${name}${TWIN ? ' (small twin on)' : ''}: ${r.schemas} schemas, ${r.documents} documents, ${r.paths} paths, ${r.comparisons} comparisons, ${r.diffs.length} differ`)
    for (const a of APART[name]) {
      const n = [...r.apart.keys()].filter(a.is).length
      console.log(`  apart from RFC 6901: ${n} schemas, ${a.what}`)
      assert.strictEqual(n, a.rows, `${name}: ${a.what}`)
    }
    if (!TWIN) for (const [p, s] of Object.entries(r.stats)) console.log(`  ${p.padEnd(40)} ${String(s.taken).padStart(4)} schemas (${s.declined} declined), ${s.documents} documents, ${s.refused} refused`)
    // The closure module takes primitive values and no reference, and the
    // Validator beside it takes the rest: it answers little here. The rows of
    // `literal` register no document, so addSchema() has none to add.
    const silent = { pointer: ['ir closure module'], literal: ['addSchema', 'addSchema, warm'], bounds: ['addSchema', 'addSchema, warm'] }
    for (const [p, s] of Object.entries(r.stats)) assert.ok(s.taken > 0 || silent[name].includes(p), `${name}: ${p} answered nothing`)
  }
  env.cleanup()

  const key = (d) => `${d.path} | ${d.row} | ${d.document}`
  for (const d of pending) console.log('  pending: ' + key(d) + ': ' + d.says)
  if (failures.length) {
    const by = new Map()
    for (const d of failures) { const k = d.rule + ', ' + d.path; if (!by.has(k)) by.set(k, []); by.get(k).push(d) }
    for (const [k, l] of by) console.log(`${k}: ${l.length} documents of ${new Set(l.map((d) => d.row)).size} schemas, the first: ${key(l[0])}: ${l[0].says}`)
  }
  assert.strictEqual(failures.length, 0, 'a path of lib/ir, or the interpreted engine, answers otherwise than the rule')
  if (RULES.length === ALL.length) assert.deepStrictEqual(pending.map(key).sort(), PENDING.slice().sort(), 'the differences outside lib/ir are the listed ones')
  if (!TWIN) {
    const child = spawnSync(process.execPath, [__filename, 'twin', ...RULES], { encoding: 'utf8', env: { ...process.env, ATA_NO_SMALL_TWIN: '' } })
    assert.strictEqual(child.status, 0, 'the same rows with the small twin on:\n' + child.stdout + child.stderr)
    process.stdout.write(child.stdout)
  }
  console.log(`test_rules_matrix${TWIN ? ' (small twin on)' : ''}: ok`)
})().catch((e) => { console.error(e); process.exit(1) })
