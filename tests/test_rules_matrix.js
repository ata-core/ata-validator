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
const RULES = ['literal', 'pointer'].filter((n) => !['literal', 'pointer'].some((x) => process.argv.includes(x)) || process.argv.includes(n))

// Differences on a path outside lib/ir, as `path | row | document`: printed,
// and the test fails when one is not listed or a listed one is gone. None.
const PENDING = []
const inIr = (name) => /^(?:ir |nodes)/.test(name)

// Where the interpreted engine reads a pointer RFC 6901 does not give a
// target. 1.66.2 reads them so, 2.0 keeps its answers, and every path gives
// the same ones: an array index goes through Number() (`00`, `01`, `1e0`,
// `-0`, ` 1` and the empty string), and a name every object inherits is found
// where the document has no member of that name, which accepts every value.
const RULED = {
  pointer: (row) => /, (?:allOf|prefixItems|items, draft-07), "(?:|00|01|1e0|-0| 1)"$/.test(row) || /, "(?:__proto__|constructor)" \(missing\)$/.test(row),
}
const RULED_ROWS = { literal: 0, pointer: 120 }

;(async () => {
  const env = await load(TWIN)
  const failures = []; const pending = []
  for (const name of RULES) {
    const r = await run(require('./rules/' + name), env)
    for (const d of r.diffs) (inIr(d.path) ? failures : pending).push({ ...d, rule: name })
    for (const [row, l] of r.apart) if (!RULED[name] || !RULED[name](row)) failures.push({ rule: name, path: 'interpreted engine', row, document: '', says: l[0] })
    assert.strictEqual(r.apart.size, RULED_ROWS[name], `${name}: rows where the interpreted engine keeps an answer of its own`)
    console.log(`${name}${TWIN ? ' (small twin on)' : ''}: ${r.schemas} schemas, ${r.documents} documents, ${r.paths} paths, ${r.comparisons} comparisons, ${r.diffs.length} differ; ${r.apart.size} schemas kept as the Validator answers them`)
    if (!TWIN) for (const [p, s] of Object.entries(r.stats)) console.log(`  ${p.padEnd(40)} ${String(s.taken).padStart(4)} schemas (${s.declined} declined), ${s.documents} documents, ${s.refused} refused`)
    // The closure module takes primitive values and no reference, and the
    // Validator beside it takes the rest: it answers little here.
    for (const [p, s] of Object.entries(r.stats)) assert.ok(s.taken > 0 || (p === 'ir closure module' && name === 'pointer'), `${name}: ${p} answered nothing`)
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
  if (RULES.length === 2) assert.deepStrictEqual(pending.map(key).sort(), PENDING.slice().sort(), 'the differences outside lib/ir are the listed ones')
  if (!TWIN) {
    const child = spawnSync(process.execPath, [__filename, 'twin', ...RULES], { encoding: 'utf8', env: { ...process.env, ATA_NO_SMALL_TWIN: '' } })
    assert.strictEqual(child.status, 0, 'the same rows with the small twin on:\n' + child.stdout + child.stderr)
    process.stdout.write(child.stdout)
  }
  console.log(`test_rules_matrix${TWIN ? ' (small twin on)' : ''}: ok`)
})().catch((e) => { console.error(e); process.exit(1) })
