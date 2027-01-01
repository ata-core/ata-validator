// The root browser entry (lib/core/table/whole.mjs) against the same class
// with every piece registered, over every schema and document of the official
// suite, six dialects:
//   - where the root answers, its verdict is the whole set's, and each error
//     has the whole set's code, keyword, instancePath, schemaPath, params and
//     message, in the whole set's order; one kind of hostname is the
//     exception, towards rejecting, and is counted;
//   - where it does not, it throws an Error that starts with `ata2:` and names
//     a piece, and the whole set answers. It never answers without a piece.
// Validator.use registers on the one class, so the whole set is answered in
// a second process (this file with --whole) and read back.
// The pieces left out of the root are named here once; a piece that goes in or
// out changes this list in the same commit.
import assert from 'node:assert'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Validator as Root } from '../index.v2.browser.mjs'
import { suiteCases, clone } from './_web_corpus.mjs'
import { rootFeatures } from '../features/index.mjs'

// `formats` and `uri` are the group pieces a format outside the thirteen of the
// root is refused for: json-pointer, relative-json-pointer, uri-template, iri,
// iri-reference, and the two idn formats, which need 'ata-validator/idna' as well.
const OUT = ['metaschemas', 'idna', 'coerceTypes', 'removeAdditional', 'verbose', 'errorMessages', 'richErrors', 'features/formats', 'features/uri']
// The errors of the branches an anyOf or oneOf tried are held to the same, at every depth.
const shared = (e) => e === null || typeof e !== 'object' ? e : [e.code, e.keyword, e.instancePath, e.schemaPath, e.params, e.message, ...(e.branchErrors ? [e.branchErrors.map(shared)] : [])]
const run = (V, schema, schemas, doc) => { try { const r = new V(schema, schemas ? { schemas } : undefined).validate(clone(doc)); return { valid: r.valid, errors: r.valid ? [] : r.errors.map(shared) } } catch (e) { return { threw: String(e && e.message) } } }
// JSON cannot hold undefined, NaN or a function: an answer is compared as text both sides wrote the same way.
const text = (a) => JSON.stringify(a, (k, v) => v === undefined ? '\u0000undefined' : typeof v === 'number' && !Number.isFinite(v) ? '\u0000' + v : typeof v === 'bigint' || typeof v === 'function' || typeof v === 'symbol' ? '\u0000' + typeof v : v)

if (process.argv.includes('--whole')) {
  const { metaschemas } = await import('../lib/core/table/pieces/metaschemas.mjs')
  const { coerceTypes } = await import('../lib/core/table/pieces/coerceTypes.mjs')
  const { removeAdditional } = await import('../lib/core/table/pieces/removeAdditional.mjs')
  const { richErrors } = await import('../lib/core/table/pieces/richErrors.mjs')
  await import('../idna.mjs')
  const { formats } = await import('../lib/core/table/pieces/formats.mjs')
  const { uri } = await import('../lib/features/uri.mjs')
  Root.use(formats, uri, metaschemas, coerceTypes, removeAdditional, richErrors)
  const out = []
  for (const c of suiteCases()) for (const doc of c.docs) out.push(text(run(Root, c.schema, c.schemas, doc)))
  writeFileSync(process.argv[process.argv.indexOf('--whole') + 1], JSON.stringify(out))
  process.exit(0)
}
const dir = mkdtempSync(path.join(tmpdir(), 'ata-root-')), file = path.join(dir, 'whole.json')
let whole
try { execFileSync(process.execPath, [fileURLToPath(import.meta.url), '--whole', file], { stdio: ['ignore', 'ignore', 'inherit'], env: { ...process.env, ATA_NO_SMALL_TWIN: '1' } }); whole = JSON.parse(readFileSync(file, 'utf8')) } finally { rmSync(dir, { recursive: true, force: true }) }

let answered = 0, refused = 0, errors = 0, at = 0, hosts = 0, hinted = 0
const HINT = ": this name needs import 'ata-validator/idna'"
const named = new Map()
for (const c of suiteCases()) {
  for (const doc of c.docs) {
    const a = run(Root, c.schema, c.schemas, doc), b = JSON.parse(whole[at]), at0 = at++
    assert.ok(b !== undefined, 'the whole set gave fewer answers')
    if (a.threw !== undefined) {
      if (b.threw !== undefined) { assert.strictEqual(a.threw, b.threw, c.label); continue }
      assert.ok(a.threw.startsWith('ata2: '), `${c.label}: the root threw something other than a refusal: ${a.threw}`)
      const piece = OUT.find((n) => a.threw.includes(n))
      assert.ok(piece, `${c.label}: the refusal names none of the pieces left out: ${a.threw}`)
      named.set(piece, (named.get(piece) || 0) + 1); refused++
      continue
    }
    assert.strictEqual(b.threw, undefined, `${c.label}: the whole set threw where the root answered: ${b.threw}`)
    // The one verdict that differs, and only towards rejecting: a hostname with
    // hyphens in the third and fourth places of a label (every xn-- label)
    // is rejected without IDNA2008, which alone can tell a valid one from an
    // invalid one (docs/migration-2.0.md). Never accepted where the whole set rejects.
    if (a.valid !== b.valid) {
      assert.ok(a.valid === false && typeof doc === 'string' && doc.split('.').some((l) => l[2] === '-' && l[3] === '-') && a.errors.every((e) => e[1] === 'format' && /hostname/.test(e[4].format)), `${c.label}: verdict ${a.valid} against ${b.valid} for ${JSON.stringify(doc)}`)
      hosts++; continue
    }
    // Where both reject such a name the root's message names the import it
    // lacks, and the whole set, which has IDNA2008, gives the plain one
    // (tests/test_hostname_idna_hint.js). Nothing else of the error differs.
    let mine = text(a)
    if (mine !== whole[at0] && typeof doc === 'string' && doc.split('.').some((l) => l[2] === '-' && l[3] === '-')) {
      const plain = { valid: a.valid, errors: a.errors.map((e) => e[1] === 'format' && e[4].format === 'hostname' && e[5] === 'must match format "hostname"' + HINT ? [...e.slice(0, 5), 'must match format "hostname"', ...e.slice(6)] : e) }
      if (text(plain) === whole[at0]) { mine = whole[at0]; hinted++ }
    }
    assert.strictEqual(mine, whole[at0], `${c.label}: errors`)
    answered++; errors += a.errors.length
  }
}
assert.strictEqual(at, whole.length, 'the two runs read a different number of documents')
assert.ok(answered > 6000, 'answered: ' + answered)
// rootFeatures (ata-validator/features) is what a build tool reads to know which
// pieces a page need not register: the names whole.mjs registers, in its order,
// each an export of the package, and none of those left out.
const use = /Table\.use\(([^]*)\)\s*$/.exec(readFileSync(new URL('../lib/core/table/whole.mjs', import.meta.url), 'utf8'))[1]
assert.deepStrictEqual([...rootFeatures], use.replace(/\{ name: '(\w+)'[^}]*\}/g, '$1').split(',').map((n) => n.trim()), 'lib/core/table/root-features.mjs against whole.mjs')
const exported = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).exports
for (const n of rootFeatures) assert.ok(`./features/${n}` in exported || './features/*' in exported, `ata-validator/features/${n}`)
for (const n of OUT) assert.ok(!rootFeatures.includes(n.replace('features/', '')), n)
// An option whose piece is left out is refused by name at construction.
for (const [o, n] of [[{ coerceTypes: true }, 'coerceTypes'], [{ removeAdditional: true }, 'removeAdditional'], [{ verbose: true }, 'verbose'], [{ richErrors: true }, 'richErrors']]) {
  assert.throws(() => new Root({ type: 'object' }, o).validate({}), (e) => e.message.startsWith('ata2: ') && e.message.includes(n), JSON.stringify(o))
}
// A reference to a metaschema the caller did not hand over, and an idn format.
for (const [schema, n] of [[{ $ref: 'https://json-schema.org/draft/2020-12/schema' }, 'metaschemas'], [{ $ref: 'http://json-schema.org/draft-07/schema#' }, 'metaschemas'], [{ format: 'idn-hostname' }, 'features/formats'], [{ format: 'idn-email' }, 'features/formats'], [{ format: 'json-pointer' }, 'features/formats'], [{ format: 'iri' }, 'features/uri'], [{ type: 'string', errorMessage: 'text' }, 'errorMessages'], [{ properties: { a: { type: 'string', errorMessage: { type: 'text' } } } }, 'errorMessages']]) {
  assert.throws(() => new Root(schema).validate('x'), (e) => e.message.startsWith('ata2: ') && e.message.includes(n), JSON.stringify(schema))
}
console.log(`ok: ${answered} documents answered as with every piece (${errors} errors, code and five fields each), ${refused} refused by name, ${hosts} hostnames with an xn-- label rejected without IDNA2008, ${hinted} more rejected by both where the root's message names the import (${[...named].map(([k, v]) => k + ' ' + v).join(', ')})`)
