// The page modes of the module writer (only: 'isValid', only: 'validate', the knobs) against the official suite,
// every dialect, keywords and format assertion: the verdict against the suite and the Validator, and for
// 'validate' every error, every field, in order, against the Validator with plain errors.
// node tests/test_ir_page_modes.mjs [options as JSON]
import { createRequire } from 'node:module'
import { writeFileSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { specialize } from '../lib/ir/emit.mjs'
const require = createRequire(import.meta.url)
const { Validator } = require('../index.js')
const suite = require('./suite-loader.js')
const { METASCHEMAS } = require('../lib/metaschemas.js')
const kernels = pathToFileURL(fileURLToPath(new URL('../lib/kernels/index.mjs', import.meta.url))).href
const KNOBS = JSON.parse(process.argv[2] || '{}')
const dir = mkdtempSync(join(tmpdir(), 'ir-page-')); let n = 0
const load = async (schema, o) => { const f = join(dir, 'm' + (++n) + '.mjs'); const src = specialize(schema, { from: kernels, richErrors: false, smallFormats: true, ...o, ...KNOBS }); writeFileSync(f, src); return [await import(pathToFileURL(f).href), src] }
const shape = (r) => JSON.stringify([r.valid, (r.errors || []).map((e) => Object.keys(e).map((k) => [k, e[k] === undefined ? '<undef>' : e[k]]))])
let failed = 0; const fail = (m) => { failed++; if (failed <= 15) console.log('  FAIL ' + m) }
const T = { groups: 0, refused: 0, cases: 0, verdictDiff: 0, errorDiff: 0, bareVerdict: 0, collected: 0 }
for (const dialect of Object.keys(suite.DIALECTS)) {
  for (const [files, assertFormat] of [[suite.files(dialect), false], [['', 'optional'].flatMap((d) => suite.files(dialect, { dir: d, which: 'assertion' })), true]]) {
    for (const { file, cases: list } of files) for (const g of list) {
      T.groups++
      const opts = { assertFormat, useDefaults: false, schemas: suite.registry(g), metaschemas: METASCHEMAS }
      let v, c
      try { v = await load(g.schema, { ...opts, only: 'isValid' }); c = await load(g.schema, { ...opts, only: 'validate' }) } catch (e) { if (!/^ir: /.test(e.message)) fail(`${dialect} ${file} "${g.description}": threw ${e.message}`); T.refused++; continue }
      if (/^export\{\w+ as isValid\}/m.test(v[1])) T.bareVerdict++
      if (c[1].includes('(e??=[]).push(')) T.collected++
      const ata = new Validator(g.schema, { assertFormat, useDefaults: false, schemas: suite.registry(g), richErrors: false })
      for (const t of g.tests) {
        T.cases++
        const want = ata.validate(structuredClone(t.data))
        const iv = v[0].isValid(structuredClone(t.data)); const got = c[0].validate(structuredClone(t.data))
        if (iv !== want.valid || (want.valid === t.valid && iv !== t.valid)) { T.verdictDiff++; fail(`${dialect} ${file} "${g.description}" / "${t.description}": isValid ${iv}, the Validator ${want.valid}, the suite ${t.valid}`) }
        if (shape(got) !== shape(want)) { T.errorDiff++; fail(`${dialect} ${file} "${g.description}" / "${t.description}": validate differs from the Validator`) }
      }
    }
  }
}
console.log(JSON.stringify(KNOBS), JSON.stringify(T))
if (failed) { console.log(failed + ' failed'); process.exit(1) }
console.log('ok')
