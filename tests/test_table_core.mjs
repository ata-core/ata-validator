// The keyword-table core (lib/core/table) against the 2.0 browser entry that
// ships (index.v2.browser.mjs), every piece registered on both: the same
// schemas refused, and for every document the same verdict from
// isValidObject and validate and the same errors, every field, in order. On
// the official suite, six dialects, and on SchemaStore where a checkout is
// given:
//
//   node tests/test_table_core.mjs [--schemastore <dir>]
import assert from 'node:assert'
import { createRequire } from 'node:module'
import { Validator as Today } from '../index.v2.browser.mjs'
import { Validator } from '../lib/core/table/index.mjs'
import { PIECE } from './_table_pieces.mjs'
import { attempt, answer, show, extraDocs, suiteCases, schemaStoreCases, schemaStoreDir } from './_web_corpus.mjs'
const require = createRequire(import.meta.url)
const { formats } = require('../lib/features/formats.js'); const { uri } = require('../lib/features/uri.js')
Today.use(formats, uri, require('../lib/features/patterns.js').patterns, require('../lib/features/uniqueItems.js').uniqueItems, require('../lib/features/metaschemas.js').metaschemas)
Validator.use(...Object.values(PIECE))
const make = (V, c) => { const v = new V(c.schema, { schemas: c.schemas }); v.isValidObject(null); return { validate: (d) => v.validate(d), isValid: (d) => v.isValidObject(d) } }
// A property named errorMessage, or the word in a description: today's entry
// looks for the keyword in the schema's text, the table where a node is built.
const MENTION = 'ata2: errorMessage'
const run = (label, cases, extra, floor) => {
  const st = { schemas: 0, refused: 0, mention: 0, docs: 0, rejected: 0 }; const wrong = []; const mentions = []
  for (const c of cases) {
    st.schemas++
    const a = attempt(() => make(Today, c)); const b = attempt(() => make(Validator, c))
    if (a.e || b.e) {
      if (a.e && b.e && /^ata2:/.test(a.e.message) && /^ata2:/.test(b.e.message)) st.refused++
      else if (a.e && a.e.message.startsWith(MENTION) && !b.e) { st.mention++; mentions.push(c.label) } else wrong.push(`${c.label}: today ${a.e ? a.e.message : 'built'}, table ${b.e ? b.e.message : 'built'}`)
      continue
    }
    for (const d of c.docs.concat(extra ? extraDocs(c.schema) : [])) {
      const x = answer(a.v, d); const y = answer(b.v, d)
      st.docs++; if (x.startsWith('[false')) st.rejected++
      if (x !== y) wrong.push(`${c.label} on ${show(d)}\n    today ${x.slice(0, 300)}\n    table ${y.slice(0, 300)}`)
    }
  }
  for (const w of wrong.slice(0, 20)) console.log('  ' + w)
  assert.strictEqual(wrong.length, 0, `${label}: ${wrong.length} differences`)
  assert.ok(floor(st), JSON.stringify(st))
  console.log(`ok: ${label}, ${st.schemas} schemas (${st.refused} refused by both), ${st.docs} documents, ${st.rejected} rejections, 0 differ in verdict or errors${st.mention ? `; ${st.mention} schemas only today's entry refuses, for the word errorMessage: ${mentions.join(', ')}` : ''}`)
}
run('official suite', suiteCases(), true, (st) => st.schemas > 2000 && st.refused < 10 && st.rejected > 10000 && st.mention === 0)
const dir = schemaStoreDir()
if (dir) run('SchemaStore', schemaStoreCases(dir), false, (st) => st.schemas > 900)
