'use strict'

// Every commit of the 1.x line since this tree last took it, and what this
// tree did with it. 2.0 branched from 1.x master and missed fixes that landed
// there afterwards, with every 2.0 gate passing: the gates compare the paths
// with one another and with the Validator, and a fix none of them has is not
// a difference. This ledger names each 1.x commit, says whether the tree has
// it (and in which commit), and names the tests that prove it. Those tests
// must exist and run in `npm test`.
//
// Where a `master` ref is reachable (a full checkout), every commit on it
// since the merge base that is not a merge must be in the ledger, so a fix
// made on 1.x and not brought here fails this check until someone looks at it
// and records what was done. A checkout without that ref says it skipped.
//
// Run by `npm run release:check`.

const assert = require('node:assert')
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')

const ROOT = path.join(__dirname, '..')

// [1.x commit, how it is here, tests]. `here`: 'present <2.0 commit>' (the
// tree had it before, in that commit or form), 'brought <commit>' (brought
// over), or 'n/a: <why>'.
const LEDGER = [
  ['d2178a5', 'brought dc74da3', ['tests/test_undefined_property.js', 'tests/test_1x_fixes_engines.js']],
  ['b304447', 'brought dc74da3', ['tests/test_undefined_property.js', 'tests/test_ir_table.mjs', 'tests/test_1x_fixes_engines.js']],
  ['251a31a', 'brought 727c3d1', ['tests/test_defaults_undefined.js', 'tests/test_defaults_fast_path.js', 'tests/test_1x_fixes_engines.js']],
  ['d4d3dce', 'brought b9b818f', ['tests/test_unique_items_collisions.js', 'tests/test_1x_fixes_engines.js']],
  ['0297322', 'brought b9b818f', ['tests/test_unique_items_collisions.js']],
  ['bccfae8', 'brought b9b818f', []],
  ['72c4f02', 'brought b9b818f', []],
  ['3379eb6', 'brought b9b818f', ['tests/test_unique_items_collisions.js', 'tests/test_1x_fixes_engines.js']],
  ['188b910', 'brought b9b818f', ['tests/test_unique_items_collisions.js', 'tests/test_1x_fixes_engines.js']],
  ['162be01', 'brought b9b818f', []],
  ['9815280', 'brought b9b818f', ['tests/test_unique_items_collisions.js']],
  ['f96114a', 'brought 6a31c9d', []],
  ['337402f', 'present a93670a', ['tests/test_require_call_statements.js']],
  ['c3315e9', 'present 5e12924', ['tests/test_require_call_statements.js']],
  ['bebfbac', 'present ad28e94', ['tests/test_require_call_statements.js']],
  ['e26f2e9', 'brought 1230e5a', ['tests/test_cold_start_modules.js']],
  ['6c0d990', 'present d3af2f8, toOutput brought 6d867a6', ['tests/test_lone_surrogate_ref.js', 'tests/test_lone_surrogate_pointer.mjs']],
  ['8fcc467', 'brought 53306a7', ['tests/test_output_format.js']],
  ['95b6b98', 'brought 1b5a050', ['tests/test_output_format.js']],
  ['7036c47', 'brought d17d707', []],
  ['b48f81b', 'brought fad2ec7', []],
  ['8ad893d', 'n/a: the 1.x correctness report; this tree writes its own', []],
  ['7235e55', 'n/a: the 1.x correctness report; this tree writes its own', []],
  ['372efbf', 'n/a: the 1.66.1 version bump; this tree is 2.0.0-rc.0', []],
  ['dfe7546', 'n/a: the 1.66.1 changelog date; the 1.66.1 entries are in CHANGELOG.md', []],
  ['6b35f6c', 'n/a: the 1.66.1 native packages in the lockfile; this tree names 2.0.0-rc.0 natives', []],
  // 1.66.2, brought by merging the 2.0 forms of the same fixes.
  ['eb35199', 'brought 2aea125', ['tests/test_unevaluated_recursive.js']],
  ['0313428', 'brought 2aea125', []],
  ['0228a0b', 'brought 2aea125', ['tests/test_unevaluated_branches.js']],
  ['5ea3dbe', 'brought 87a2e12', ['tests/test_validator_own_registry.js']],
  ['856fa5f', 'brought d04a8d8', ['tests/test_non_finite_numbers.js']],
  ['6e9c2f5', 'brought df412f6', ['tests/test_non_finite_numbers.js']],
  ['9c16edb', 'brought 622d5a7', ['tests/test_non_finite_numbers.js']],
  ['4ea938d', 'brought 86adb70', ['tests/test_non_finite_numbers.js']],
  ['cf5ce62', 'brought ea9c674', ['tests/test_frozen_prototype_clone.js']],
  ['602735d', 'brought 6762d92', ['tests/test_enrich_received.js']],
  ['1cb9f59', 'present 40e4552', []],
  ['4e001fc', 'n/a: the 1.x size budgets; this tree measures its own (42cb4c2, d8490c7)', []],
  ['4020d95', 'n/a: the 1.66.2 version bump; this tree is 2.0.0-rc.1', []],
  ['64360e1', 'n/a: the 1.x correctness report; this tree writes its own', []],
  // 1.66.3, whose fixes were made here first.
  ['524c538', 'present 55f53b3', ['tests/test_ref_beside_dynamic_ref.js']],
  ['bb0e0b6', 'present 0e792f8', ['tests/test_empty_name_ref.mjs']],
  ['4449639', 'present d402b39', ['tests/test_native_exports.js']],
  ['a14b92e', 'n/a: the 1.66.3 version bump; this tree is 2.0.0-rc.2', []],
  ['6dd8c13', 'n/a: the 1.x correctness report; this tree writes its own', []],
  ['c08434c', 'n/a: the lockfile of 1.66.3; this tree pins its own version', []],
  // After 1.66.3.
  ['9d97e6c', 'brought 3064495', ['tests/test_bundle_names_uncompiled.js']],
  ['0aec7b3', 'n/a: the 1.x README figures and their benchmark; this tree measures its own', []],
  ['cf70393', 'n/a: 1.x keeps null with a warning; this tree throws and has onMissing. A blocked process throws in both, 6846a4c', ['tests/test_bundle_names_uncompiled.js']],
  ['6e2d3b6', 'brought 36babeb', ['tests/test_enrich_received.js']],
  ['08bc708', 'present b627f56', []],
  ['0202f8a', 'present b627f56', []],
  ['7443a2c', 'present b627f56', []],
  // 1.66.4, the fixes of GHSA-vp8v-675w-9pxm and GHSA-hf6g-ch38-73g4.
  ['b5e6029', 'brought 0d5e1ab', ['tests/test_buffer_bom.js', 'tests/test_advisory_table.js']],
  ['77069e1', 'brought 18bd683', ['tests/test_ndjson_blank_lines.js']],
  ['294b20a', 'brought 770c054', ['tests/test_buffer_trailing_garbage.js', 'tests/test_buffer_path_parity.js']],
  ['8562f68', 'brought 48a8b9c', ['tests/test_buffer_not_json.js', 'tests/test_advisory_table.js']],
  ['5ea96fe', 'brought a97c297', ['tests/test_pattern_engine_bounds.js', 'tests/test_advisory_table.js']],
  ['a3747bd', 'brought 7ba301a', ['tests/test_pattern_engine_bounds.js']],
  ['adafc2a', 'brought df7d24c', ['tests/test_pattern_engine_bounds.js', 'tests/test_advisory_table.js']],
  ['f638184', 'n/a: the 1.x changelog; this tree writes its own entries', []],
  ['e28ac5d', 'present 48a8b9c', ['tests/test_buffer_not_json.js', 'tests/test_strict_utf8.js']],
  ['15ec340', 'n/a: the 1.x bundle budgets; this tree holds its own in a97c297', []],
  ['cc14ed0', 'n/a: the 1.x changelog', []],
  ['7c0ff4e', 'present 72fd56d', ['tests/test_strict_utf8.js', 'tests/test_advisory_table.js']],
  ['8b66d3f', 'n/a: the 1.x changelog', []],
  ['06cf7dd', 'n/a: the 1.x bundle budgets', []],
  ['b27c8fc', 'n/a: the 1.x tarball ceiling; this tree keeps its own, 3199559', []],
  ['073d547', 'n/a: the 1.x buffer path figures; this tree measures its own', []],
  ['dbb8282', 'brought e67dd26', []],
  ['46f1cff', 'n/a: the 1.66.4 version files', []],
  ['2553631', 'n/a: the 1.x lockfile', []],
  ['8e4413e', 'n/a: the 1.x correctness report', []],
  ['e0ae19a', 'n/a: the 1.x correctness report', []],
  ['1ad6569', 'brought 5f4b2e9', ['tests/test_line_calls_nested_counts.js']],
  ['2204408', 'brought d81695b', ['tests/test_line_calls_nested_counts.js']],
  ['d0ca0e5', 'brought 06cbdee', ['tests/test_line_calls_nested_counts.js']],
  ['4f59edf', 'brought 7a3255d', ['tests/test_buffer_gate.js']],
  ['f515158', 'n/a: the 1.66.5 version files', []],
  ['922d9fb', 'n/a: the 1.x lockfile', []],
  ['e79e956', 'n/a: the 1.x correctness report', []],
]

// The test files are there and `npm test` runs them.
const run = fs.readFileSync(path.join(ROOT, 'tests/run.js'), 'utf8')
for (const [c, here, tests] of LEDGER) {
  assert.ok(/^(present [0-9a-f]{7}|brought [0-9a-f]{7}|n\/a: )/.test(here), `${c}: ${here}`)
  for (const t of tests) {
    assert.ok(fs.existsSync(path.join(ROOT, t)), `${c}: ${t} is missing`)
    assert.ok(run.includes(JSON.stringify(t)), `${c}: ${t} is not in tests/run.js`)
  }
}

// f96114a has no test of its own on 1.x: DURATION_RE is exported once.
for (const f of ['lib/formats.js', 'lib/formats-full.js']) {
  const src = fs.readFileSync(path.join(ROOT, f), 'utf8')
  const exp = src.slice(src.lastIndexOf('module.exports'))
  assert.strictEqual((exp.match(/\bDURATION_RE\b/g) || []).length, 1, `${f} exports DURATION_RE once`)
}

// Every 1.x commit since the merge base is in the ledger.
const git = (...a) => execFileSync('git', a, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
// Both refs: a local `master` left behind hid the commits merged since.
const bases = ['master', 'origin/master'].filter((ref) => {
  try { git('rev-parse', '--verify', '--quiet', ref + '^{commit}'); return true } catch { return false }
})
if (bases.length === 0) {
  // Only a shallow clone may go without the ref. release:check runs from a
  // full checkout (no CI job runs it); a full checkout with no master ref
  // would pass a release having compared nothing.
  let shallow = false
  try { shallow = git('rev-parse', '--is-shallow-repository') === 'true' } catch {}
  assert.ok(shallow, 'no master or origin/master ref in this full checkout: fetch master (git fetch origin master:master) so the 1.x commits can be checked')
  console.log('test_1x_fixes_ledger: skipped the 1.x commit check in a shallow clone, no master ref; the ledger itself checked')
} else {
  const base = bases.join(' and ')
  const mb = git('merge-base', 'HEAD', bases[0])
  const commits = git('log', '--no-merges', '--format=%H %s', ...bases, '--not', 'HEAD').split('\n').filter(Boolean)
  const missing = commits.filter((l) => !LEDGER.some(([c]) => l.startsWith(c)))
  assert.deepStrictEqual(missing, [], `1.x commits on ${base} since ${mb.slice(0, 7)} that this ledger does not account for; bring each over or record why not`)
  console.log(`ok: ${commits.length} 1.x commits on ${base} since ${mb.slice(0, 7)} are each accounted for; ${LEDGER.length} ledger entries, their tests in npm test`)
}
