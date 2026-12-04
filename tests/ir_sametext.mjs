// Without the page options (only, fields, parse) the module writer writes the
// text an earlier tree writes: every suite group, six dialects, keywords and
// format assertion, five option sets. Run by hand against a checkout of the
// earlier tree: node tests/ir_sametext.mjs <path to that tree>
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { specialize as now } from '../lib/ir/emit.mjs'
const base = process.argv[2]
if (!base) { console.log('usage: node tests/ir_sametext.mjs <earlier tree>'); process.exit(2) }
const { specialize: then } = await import(pathToFileURL(resolve(base, 'lib/ir/emit.mjs')).href)
const require = createRequire(import.meta.url)
const suite = require('./suite-loader.js')
const { METASCHEMAS } = require('../lib/metaschemas.js')
const { defaultsSource } = require('../lib/aot-build.js')
const SETS = [{}, { verdict: true }, { richErrors: false, useDefaults: false }, { richErrors: false, verdict: true, smallFormats: true, useDefaults: false }, { verdict: true, fillSource: defaultsSource }]
let texts = 0, differ = 0, refusedBoth = 0, refusedOne = 0
for (const dialect of Object.keys(suite.DIALECTS)) for (const [files, assertFormat] of [[suite.files(dialect), false], [['', 'optional'].flatMap((d) => suite.files(dialect, { dir: d, which: 'assertion' })), true]]) for (const { file, cases } of files) for (const g of cases) for (const o of SETS) {
  const opts = { assertFormat, schemas: suite.registry(g), metaschemas: METASCHEMAS, ...o }
  let a, b, ea = null, eb = null
  // A default is filled only under useDefaults: true since 2.0; the earlier
  // tree filled without the option, so this side asks for it where the set
  // does not say.
  try { a = now(g.schema, { useDefaults: true, ...opts }) } catch (e) { ea = e.message }
  try { b = then(g.schema, opts) } catch (e) { eb = e.message }
  if (ea !== null || eb !== null) { if (ea === eb) refusedBoth++; else { refusedOne++; if (refusedOne <= 5) console.log('REFUSAL DIFFERS', dialect, file, g.description, JSON.stringify(o), ea, '|', eb) } continue }
  texts++; if (a !== b) { differ++; if (differ <= 5) console.log('TEXT DIFFERS', dialect, file, g.description, JSON.stringify(o)) }
}
console.log(`${texts} module texts, ${differ} differ; refused by both ${refusedBoth}, by one ${refusedOne}`)
if (differ || refusedOne) process.exit(1)
