'use strict'

// The root import of a browser or worker bundle with the pieces it leaves out
// (richErrors, coerceTypes, removeAdditional, verbose, errorMessages,
// metaschemas, IDNA2008) imported from their public entries and registered, as
// esbuild writes that page, held to the Node Validator on the official suite's
// six dialects (scripts/gate.js): no schema refused, the same verdicts, every
// field of every error, the same document afterwards. The root import alone
// is held to this set in tests/test_root_common_set.mjs.

const assert = require('node:assert')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ata-gate-entry-'))
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }))
const outfile = path.join(dir, 'entry.mjs')
const PIECES = ['formats', 'uri', 'richErrors', 'coerceTypes', 'removeAdditional', 'verbose', 'errorMessages', 'metaschemas']
const PAGE = PIECES.map((n) => `import { ${n} } from 'ata-validator/features/${n}'\n`).join('') + `import 'ata-validator/idna'\nimport { Validator } from 'ata-validator'\nValidator.use(${PIECES})\nexport { Validator }`
require('esbuild').buildSync({ stdin: { contents: PAGE, resolveDir: path.join(__dirname, '..') }, bundle: true, minify: true, format: 'esm', platform: 'browser', outfile, logLevel: 'error' })
process.env.ATA_V2_RICH_BUNDLE = outfile
const { run, summary } = require('../scripts/gate.js')

const NAMES = ['', ', defaults', ', coerce', ', remove', ', JSON text'].map((n) => 'v2 entry, rich errors' + n)
run({ paths: NAMES }).then((r) => {
  const paths = Object.entries(r.stats.paths)
  assert.deepStrictEqual(paths.map(([n]) => n).sort(), [...NAMES].sort(), 'every path ran')
  for (const [name, s] of paths) assert.ok(s.taken === r.stats.schemas && s.docs > 10000, `${name} took ${s.taken} of ${r.stats.schemas} schemas, ${s.docs} documents`)
  assert.strictEqual(paths.reduce((n, [, s]) => n + s.diffs + s.threw, 0), 0, '\n' + summary(r))
  console.log(`ok: the browser entry with the pieces it leaves out took ${r.stats.schemas} of ${r.stats.schemas} schemas on ${paths.length} paths, ${paths.reduce((n, [, s]) => n + s.docs, 0)} documents, 0 differences from Node`)
}).catch((e) => { console.error(e); process.exit(1) })
