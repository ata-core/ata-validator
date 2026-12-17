// The pieces of the web engine (lib/core/web.mjs): a schema that needs one
// that was not handed over is refused by its name, and with the pieces the
// refusals name every document has the verdict the engine gives with every
// piece. On the official suite, and on SchemaStore where a checkout is given:
//
//   node tests/test_web_pieces.mjs [--schemastore <dir>]
import assert from 'node:assert'
import { createRequire } from 'node:module'
import { compile } from '../lib/core/web.mjs'
import { account, suiteCases, schemaStoreCases, schemaStoreDir } from './_web_corpus.mjs'
const require = createRequire(import.meta.url)
// IDNA2008 registered, so that idn-hostname and idn-email are checks.
require('../idna.js')
const meta = new Map(); require('../lib/features/metaschemas.js').metaschemas.add(meta)
const { formats } = require('../lib/features/formats.js'); const { uri } = require('../lib/features/uri.js')
const PIECE = {
  formats: { checks: formats.checks },
  uri: { checks: uri.checks },
  patterns: { safe: require('../lib/safe-regex.js').compileSafe },
  uniqueItems: { dup: require('../lib/unique-dup.js').duplicatePair },
  metaschemas: { meta },
}
const build = (c, names) => {
  const opt = { schemas: c.schemas, checks: {} }
  for (const n of names) { const { checks, ...rest } = PIECE[n]; Object.assign(opt.checks, checks); Object.assign(opt, rest) }
  return compile(c.schema, opt)
}
const named = (m) => { const x = /^ata2: (?:(patterns|uniqueItems|metaschemas)$|format (\S+)$)/.exec(m); return x === null ? null : x[1] || (x[2] in uri.checks ? 'uri' : 'formats') }
const run = (label, cases, floor) => {
  const { st, wrong } = account(cases, { full: (c) => build(c, Object.keys(PIECE)), build, named })
  for (const w of wrong.slice(0, 20)) console.log('  ' + w)
  assert.strictEqual(wrong.length, 0, `${label}: ${wrong.length} refusals or verdicts are not exact`)
  assert.ok(floor(st), JSON.stringify(st))
  console.log(`ok: ${label}, ${st.schemas} schemas: ${st.alone} build on the engine alone, ${st.refused} refused by the name of a piece, ${st.still} refused with every piece; ${st.docs} documents; schemas by piece ${JSON.stringify(st.pieces)}`)
}
run('official suite', suiteCases(), (st) => st.schemas > 2000 && st.docs > 9000 && st.still < 10 && ['formats', 'uri', 'patterns', 'uniqueItems'].every((n) => st.pieces[n] > 10))
// The suite hands the meta-schemas over as documents, so this piece has a case of its own.
run('a reference to a meta-schema', [{ label: 'meta', schema: { properties: { s: { $ref: 'http://json-schema.org/draft-07/schema#' } } }, docs: [{ s: { type: 'object' } }, { s: { type: 5 } }, { s: { minLength: -1 } }] }], (st) => st.pieces.metaschemas === 1 && st.docs === 3)
const dir = schemaStoreDir()
if (dir) run('SchemaStore', schemaStoreCases(dir), (st) => st.schemas > 900)
