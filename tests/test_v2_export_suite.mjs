// ata-validator/v2 on the official suite, six dialects, through Node's own
// resolution. The export names the files of the browser entry, so its
// Validator is that module (tests/test_pack_exports.js asserts the identity);
// what this test adds is the answers. Each case is held against three
// references:
//
// - the suite's expectation,
// - the Node entry's Validator (the 1.x Validator), wherever /v2 answers,
// - a second instance of the 2.0 entry, the root import bundled by esbuild
//   for a browser and loaded from a file of its own, which must give the same
//   answer or the same refusal on every case.
//
// Two runs, each in a process of its own, since Validator.use() registers for
// the whole process: one with every piece registered, as a server that
// imports the pieces its schemas need, and one with nothing registered, where
// a schema that needs a piece is refused by name and never answered without
// it. The counts are pinned, so a run that refused everything, or answered
// nothing, fails here. The 5 refusals in 2020-12 and in 2019-09 are the cases
// that declare a meta-schema with `$vocabulary`, which the 2.0 entries refuse
// (`ata2: vocabularies`); the Node entry answers them. The 8 wrong rejects
// under v1 are RFC 9557 date-time cases the Node entry rejects too.
//
//   node tests/test_v2_export_suite.mjs            both runs, asserted
//   node tests/test_v2_export_suite.mjs --print    the counts, not asserted

import assert from 'node:assert'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = fileURLToPath(import.meta.url)
const ROOT = fileURLToPath(new URL('..', import.meta.url))
const require = createRequire(import.meta.url)
const DIALECTS = ['draft2020-12', 'draft2019-09', 'draft7', 'draft6', 'draft4', 'v1']
const mode = process.argv[2]

// Every piece the verdict can need, and lax, so that a reference that names
// nothing fails in place as the Node entry has it.
const PIECES = ['formats', 'uri', 'patterns', 'uniqueItems', 'defaults', 'metaschemas', 'draft7', 'formatsOff', 'pattern', 'deepEqual', 'more', 'unevaluated', 'dynamic', 'resources', 'lax']
const register = (spec) => PIECES.map((p) => `import { ${p} } from 'ata-validator/features/${p}';`).join('') + "import 'ata-validator/idna';" + `import { Validator } from ${JSON.stringify(spec)};Validator.use(${PIECES.join(', ')});export { Validator };`

if (mode === 'registered' || mode === 'bare') {
  let esbuild
  try { esbuild = require('esbuild') } catch { console.log(JSON.stringify({ skip: 'esbuild is not installed' })); process.exit(0) }
  const suite = require(path.join(ROOT, 'tests', 'suite-loader.js'))
  const Root = require(ROOT).Validator
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ata-v2-suite-'))
  const load = async (code, name, opts) => {
    const f = path.join(dir, name)
    fs.writeFileSync(f, code)
    return (await import(pathToFileURL(f).href)).Validator
  }
  let V, B
  try {
    if (mode === 'registered') {
      // A module of the test's own, so the imports resolve through the
      // package's export map from inside it, as an application's would.
      const f = path.join(ROOT, 'tests', '.v2-export-suite-entry.mjs')
      fs.writeFileSync(f, register('ata-validator/v2'))
      try { V = (await import(pathToFileURL(f).href)).Validator } finally { fs.rmSync(f, { force: true }) }
    } else {
      V = (await import('ata-validator/v2')).Validator
    }
    const src = mode === 'registered' ? register('ata-validator') : "import { Validator } from 'ata-validator';export { Validator };"
    const b = esbuild.buildSync({ stdin: { contents: src, resolveDir: ROOT, sourcefile: 'in.mjs' }, bundle: true, format: 'esm', platform: 'browser', write: false, logLevel: 'silent' })
    B = await load(b.outputFiles[0].text, 'browser.mjs')
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
  assert.notStrictEqual(V, B, 'two instances')

  const out = {}
  for (const dialect of DIALECTS) {
    const st = { required: [0, 0], format: [0, 0], refused: 0, refusals: {}, wrongAccept: 0, wrongReject: 0, differRoot: 0, differBrowser: 0, threw: 0 }
    for (const [sel, options] of [['required', mode === 'bare' ? {} : { assertFormat: false, useDefaults: false }], ['assertion', { assertFormat: true, useDefaults: false }]]) {
      for (const { cases } of suite.files(dialect, { which: sel })) {
        for (const c of cases) {
          // With nothing registered there is no resources piece, which the
          // schemas option needs: a reference to another document is refused.
          const mk = (C) => { try { return new C(c.schema, mode === 'bare' ? options : { ...options, schemas: suite.registry(c) }) } catch (e) { return e } }
          const v = mk(V); const b = mk(B); const r = mk(Root)
          for (const t of c.tests) {
            const ans = (x) => { if (x instanceof Error) return 'E:' + x.message; try { return x.validate(structuredClone(t.data)).valid } catch (e) { return 'E:' + e.message } }
            const x = ans(v)
            if (ans(b) !== x) st.differBrowser++
            const bucket = sel === 'required' ? st.required : st.format
            bucket[1]++
            if (typeof x === 'string') {
              if (x.startsWith('E:ata2: ')) {
                st.refused++
                const k = x.slice(8).replace(/^format .*/, 'format').replace(/[,( ].*$/, '')
                st.refusals[k] = (st.refusals[k] || 0) + 1
              } else st.threw++
              continue
            }
            if (x === t.valid) bucket[0]++
            else if (x) st.wrongAccept++
            else st.wrongReject++
            if (x !== ans(r)) st.differRoot++
          }
        }
      }
    }
    out[dialect] = st
  }
  console.log(JSON.stringify(out))
  process.exit(0)
}

// The parent: one process a run.
const run = (m) => JSON.parse(execFileSync(process.execPath, [HERE, m], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 24 }).trim().split('\n').pop())
const reg = run('registered')
if (reg.skip) { console.log('skip: ' + reg.skip); process.exit(0) }
const bare = run('bare')
if (process.argv.includes('--print')) { console.log(JSON.stringify({ registered: reg, bare }, null, 1)); process.exit(0) }

// Every piece registered: [answered as the suite expects, cases] for the
// required selection with formats as annotations and for the format-assertion
// selection, the refusals, and the wrong rejects.
const EXPECT = {
  'draft2020-12': { required: [1314, 1319], format: [763, 763], refusals: { vocabularies: 5 }, wrongReject: 0 },
  'draft2019-09': { required: [1287, 1292], format: [751, 751], refusals: { vocabularies: 5 }, wrongReject: 0 },
  draft7: { required: [972, 972], format: [683, 683], refusals: {}, wrongReject: 0 },
  draft6: { required: [878, 878], format: [340, 340], refusals: {}, wrongReject: 0 },
  draft4: { required: [672, 672], format: [239, 239], refusals: {}, wrongReject: 0 },
  v1: { required: [1290, 1290], format: [737, 745], refusals: {}, wrongReject: 8 },
}
// Nothing registered, formats asserted throughout, and no schemas option (it
// needs the resources piece): the refusals by name, each keyword that needs a
// piece, and `this` for a schema in an older spelling, which needs draft7.
const EXPECT_BARE = {
  'draft2020-12': { format: 896, unevaluatedProperties: 117, '$ref': 97, contains: 81, uniqueItems: 65, unevaluatedItems: 52, patternProperties: 50, dependentSchemas: 28, propertyNames: 26, dependentRequired: 20, enum: 20, const: 19, pattern: 15, '$id': 11, '$dynamicRef': 6, '$dynamicAnchor': 3 },
  'draft2019-09': { format: 884, unevaluatedProperties: 115, uniqueItems: 65, contains: 64, '$ref': 63, items: 61, patternProperties: 47, propertyNames: 30, dependentSchemas: 28, unevaluatedItems: 26, dependentRequired: 20, enum: 20, '$recursiveRef': 20, const: 19, '$recursiveAnchor': 12, pattern: 9, '$id': 8 },
  draft7: { format: 802, uniqueItems: 65, '$ref': 54, dependencies: 40, patternProperties: 39, items: 29, contains: 26, propertyNames: 24, enum: 20, const: 19, '$id': 12, pattern: 9 },
  draft6: { this: 1200 },
  draft4: { this: 911 },
  v1: { this: 2017 },
}
const lines = []
for (const d of DIALECTS) {
  const s = reg[d]; const e = EXPECT[d]
  assert.deepStrictEqual(s.required, e.required, `${d}: required selection`)
  assert.deepStrictEqual(s.format, e.format, `${d}: format-assertion selection`)
  assert.deepStrictEqual(s.refusals, e.refusals, `${d}: refused by name, every piece registered`)
  assert.strictEqual(s.refused, Object.values(e.refusals).reduce((a, n) => a + n, 0))
  assert.strictEqual(s.threw, 0, `${d}: a throw that is not a refusal`)
  assert.strictEqual(s.wrongAccept, 0, `${d}: wrong accepts`)
  assert.strictEqual(s.wrongReject, e.wrongReject, `${d}: wrong rejects`)
  assert.strictEqual(s.differRoot, 0, `${d}: answers that differ from the Node entry`)
  assert.strictEqual(s.differBrowser, 0, `${d}: answers or refusals that differ from the browser bundle`)
  const b = bare[d]
  assert.deepStrictEqual(b.refusals, EXPECT_BARE[d], `${d}: refused by name, nothing registered`)
  assert.strictEqual(b.threw, 0, `${d}: a throw that is not a refusal, nothing registered`)
  assert.strictEqual(b.wrongAccept, 0, `${d}: wrong accepts, nothing registered`)
  // The two cases whose meta-schema has no validation vocabulary: without
  // the schemas option that document is not there, and the Node entry given
  // the same options rejects them too.
  assert.strictEqual(b.wrongReject, d === 'draft2020-12' || d === 'draft2019-09' ? 1 : 0, `${d}: wrong rejects, nothing registered`)
  assert.strictEqual(b.differRoot, 0, `${d}: nothing registered, an answer that differs from the Node entry`)
  assert.strictEqual(b.differBrowser, 0, `${d}: nothing registered, the browser bundle differs`)
  const answered = b.required[1] + b.format[1] - b.refused
  lines.push(`${d} ${s.required[0]}/${s.required[1]} answered, ${s.refused} refused; bare ${b.refused} refused, ${answered} answered as the Node entry`)
}
console.log('ok: ata-validator/v2 through Node resolution, six dialects, 0 answers that differ from the Node entry or from the browser bundle:\n  ' + lines.join('\n  '))
