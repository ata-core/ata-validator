// The format checks of the root import in a browser or worker bundle.
//
// The root registers one piece per format for the thirteen that schemas in
// the wild name: date, date-time, time, duration, email, hostname, ipv4,
// ipv6, uri, uri-reference, regex, uuid, url. The other seven are not in the
// bundle: json-pointer, relative-json-pointer, uri-template, iri,
// iri-reference, idn-hostname, idn-email.
//
// What this holds:
//   1. A schema that names one of the seven is refused by name on the first
//      call, in every position a format can sit and with every method.
//      Never is a document answered without the check.
//   2. With the format's own piece registered, the root answers the suite's
//      documents for that format as Node does. The two idn pieces need
//      ata-validator/idna imported as well, and refuse by that name without.
//   3. The piece the refusal names works too: features/formats (and
//      features/uri for the two iri formats). For the two idn formats that
//      piece refuses once more, naming ata-validator/idna, and with that
//      import they are checked.
//   4. The thirteen kept formats answer the suite's documents as Node does.
//   5. The group module that holds every check is not in the root bundle.
import assert from 'node:assert'
import vm from 'node:vm'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { Validator as Node } from '../index.mjs'
const require = createRequire(import.meta.url)
const { buildSync } = require('esbuild')
const suite = require('./suite-loader')

const resolveDir = fileURLToPath(new URL('..', import.meta.url))
const ROOT = "import { Validator } from './index.v2.browser.mjs'\n"
const TAIL = 'globalThis.__ata = { Validator }\n'
function page (src) {
  const r = buildSync({ stdin: { contents: src + TAIL, resolveDir, sourcefile: 'page.mjs' }, bundle: true, minify: true, format: 'iife', platform: 'browser', write: false, metafile: true, logLevel: 'silent' })
  assert.deepStrictEqual(r.warnings, [], 'the page builds without a warning')
  const ctx = vm.createContext({ TextDecoder, TextEncoder, URL, console })
  vm.runInContext(r.outputFiles[0].text, ctx)
  vm.runInContext(`globalThis.__run = function (schemaJ, optsJ, docJ, method, extraJ) {
    try {
      const v = new __ata.Validator(JSON.parse(schemaJ), optsJ ? JSON.parse(optsJ) : undefined)
      if (extraJ) v.addSchema(JSON.parse(extraJ))
      const d = JSON.parse(docJ)
      const r = method === 'validate' ? v.validate(d).valid : method === 'isValidObject' ? v.isValidObject(d) : method === 'validateJSON' ? v.validateJSON(docJ).valid : v.isValidJSON(docJ)
      return JSON.stringify(r)
    } catch (e) { return 'threw ' + (e && e.message) }
  }`, ctx)
  const files = Object.entries(Object.values(r.metafile.outputs)[0].inputs).filter(([, v]) => v.bytesInOutput > 0).map(([k]) => k)
  return { files, run: (schema, doc, method = 'validate', opts, extra) => ctx.__run(JSON.stringify(schema), opts ? JSON.stringify(opts) : null, JSON.stringify(doc), method, extra ? JSON.stringify(extra) : null) }
}
const METHODS = ['validate', 'isValidObject', 'validateJSON', 'isValidJSON']
const DIALECTS = ['draft4', 'draft6', 'draft7', 'draft2019-09', 'draft2020-12', 'v1']

// name: [the piece of its own, the piece the refusal names]
const OUT = {
  'json-pointer': ['formatJsonPointer', 'formats'],
  'relative-json-pointer': ['formatRelativeJsonPointer', 'formats'],
  'uri-template': ['formatUriTemplate', 'formats'],
  iri: ['formatIri', 'uri'],
  'iri-reference': ['formatIriReference', 'uri'],
  'idn-hostname': ['formatIdnHostname', 'formats'],
  'idn-email': ['formatIdnEmail', 'formats'],
}
const KEPT = ['date', 'date-time', 'time', 'duration', 'email', 'hostname', 'ipv4', 'ipv6', 'uri', 'uri-reference', 'regex', 'uuid']
const refusal = (name) => `threw ata2: format ${name} needs 'ata-validator/features/${OUT[name][1]}'`
const withPiece = (piece) => `${ROOT}import { ${piece} } from 'ata-validator/features/${piece}'\nValidator.use(${piece})\n`
const IDNA = "import 'ata-validator/idna'\n"

// The suite's documents for one format in every dialect that has them, and
// how many the page answered as Node does. Any difference fails.
function sameAsNode (p, name, label) {
  let n = 0
  for (const dialect of DIALECTS) {
    let cases
    try { cases = suite.formatCases(dialect, name) } catch (e) { if (/^no format-/.test(e.message)) continue; throw e }
    for (const c of cases) {
      const node = new Node(c.schema)
      for (const t of c.tests) {
        const want = JSON.stringify(node.validate(t.data).valid)
        for (const m of METHODS) assert.strictEqual(p.run(c.schema, t.data, m), want, `${label}: ${name}, ${dialect}, ${c.description}, ${t.description}, ${m}`)
        n++
      }
    }
  }
  assert.ok(n > 0, `the suite has documents for ${name}`)
  return n
}

const root = page(ROOT)

// 5. The group module is not in the root bundle. (lib/fmt/idna.mjs is: the
// hostname check asks it whether IDNA2008 is loaded.)
{
  for (const f of ['lib/twins/formats.mjs', 'lib/fmt/jsonPointer.mjs', 'lib/fmt/uriTemplate.mjs', 'lib/core/table/helpers/idn.mjs']) assert.ok(!root.files.some((k) => k.endsWith(f)), `${f} is not in the root bundle`)
  assert.ok(root.files.some((k) => k.endsWith('lib/features/formatEmail.mjs')), 'the root holds the email piece')
  console.log('ok: the root bundle holds no group module of format checks')
}

// 1. Refused by name, wherever the format sits. `not` and `if` are the ones
// to watch: a refusal swallowed there would turn into an answer.
{
  const D7 = 'http://json-schema.org/draft-07/schema#'
  const places = (f) => [
    ['root', { format: f }, 'x'],
    ['typed root', { type: 'string', format: f }, 'x'],
    ['properties', { type: 'object', properties: { a: { format: f } } }, { a: 'x' }],
    ['properties, key absent', { type: 'object', properties: { a: { format: f } } }, {}],
    ['items', { items: { format: f } }, ['x']],
    ['prefixItems', { prefixItems: [{ format: f }] }, ['x']],
    ['additionalProperties', { additionalProperties: { format: f } }, { a: 'x' }],
    ['$ref', { $ref: '#/$defs/a', $defs: { a: { format: f } } }, 'x'],
    ['anyOf', { anyOf: [{ type: 'number' }, { format: f }] }, 'x'],
    ['anyOf, first branch takes it', { anyOf: [{ type: 'string' }, { format: f }] }, 'x'],
    ['oneOf', { oneOf: [{ type: 'number' }, { format: f }] }, 'x'],
    ['allOf', { allOf: [{ format: f }] }, 'x'],
    ['not', { not: { format: f } }, 'x'],
    ['not, document not a string', { not: { format: f } }, 1],
    ['if', { if: { format: f }, then: { minLength: 1 } }, 'x'],
    ['then', { if: { type: 'string' }, then: { format: f } }, 'x'],
    ['else', { if: { type: 'number' }, else: { format: f } }, 'x'],
    ['contains', { contains: { format: f } }, ['x']],
    ['propertyNames', { propertyNames: { format: f } }, { a: 1 }],
    ['unevaluatedProperties', { unevaluatedProperties: { format: f } }, { a: 'x' }],
    ['draft-07 definitions', { $schema: D7, definitions: { a: { format: f } }, properties: { a: { $ref: '#/definitions/a' } } }, { a: 'x' }],
    ['draft-07 items list', { $schema: D7, items: [{ format: f }] }, ['x']],
  ]
  let n = 0
  for (const f of Object.keys(OUT)) {
    for (const [where, schema, doc] of places(f)) {
      for (const m of METHODS) {
        for (const opts of [undefined, { abortEarly: true }, { abortEarly: false }]) {
          assert.strictEqual(root.run(schema, doc, m, opts), refusal(f), `${f} in ${where}, ${m}, ${JSON.stringify(opts)}`)
          n++
        }
      }
    }
    // Reached only through a reference into a registered document: refused by
    // the call that reaches it.
    assert.strictEqual(root.run({ $ref: 'https://example.test/other' }, 'x', 'validate', undefined, { $id: 'https://example.test/other', format: f }), refusal(f), `${f} in a registered document`)
    // A format is an annotation with assertFormat off: nothing is refused.
    assert.strictEqual(root.run({ format: f }, 'x', 'validate', { assertFormat: false }), 'true', `${f} with assertFormat off`)
    n += 2
  }
  // A name no draft defines stays an annotation, as on Node.
  assert.strictEqual(root.run({ format: 'no-such-format' }, 'x'), 'true')
  console.log(`ok: the seven formats are refused by name on the root (${n} calls)`)
}

// 2. With the format's own piece, as Node. An idn piece is the check only
// where the page imports ata-validator/idna too, and refuses by that name
// without it.
{
  for (const [f, [piece]] of Object.entries(OUT)) {
    const idnFormat = /^idn-/.test(f)
    if (idnFormat) for (const m of METHODS) assert.strictEqual(page(withPiece(piece)).run({ format: f }, 'x', m), `threw ata2: format ${f} needs 'ata-validator/idna'`, `${piece} without IDNA2008, ${m}`)
    const p = page((idnFormat ? IDNA : '') + withPiece(piece))
    const n = sameAsNode(p, f, 'own piece')
    // The piece brings its own format and no other.
    for (const g of Object.keys(OUT)) if (g !== f) assert.strictEqual(p.run({ format: g }, 'x'), refusal(g), `${piece} does not bring ${g}`)
    console.log(`ok: ${f} with ata-validator/features/${piece} answers as Node (${n} documents)`)
  }
}

// 3. With the piece the refusal names.
{
  const p = page(withPiece('formats'))
  for (const f of ['json-pointer', 'relative-json-pointer', 'uri-template']) console.log(`ok: ${f} with ata-validator/features/formats answers as Node (${sameAsNode(p, f, 'formats piece')} documents)`)
  for (const f of ['idn-hostname', 'idn-email']) for (const m of METHODS) assert.strictEqual(p.run({ format: f }, 'x', m), `threw ata2: format ${f} needs 'ata-validator/idna'`, `${f} with the formats piece and no IDNA2008, ${m}`)
  console.log('ok: the formats piece without IDNA2008 refuses the two idn formats, naming ata-validator/idna')
  const q = page(IDNA + withPiece('formats'))
  for (const f of ['idn-hostname', 'idn-email']) console.log(`ok: ${f} with the formats piece and ata-validator/idna answers as Node (${sameAsNode(q, f, 'formats piece and idna')} documents)`)
  const u = page(withPiece('uri'))
  for (const f of ['iri', 'iri-reference']) console.log(`ok: ${f} with ata-validator/features/uri answers as Node (${sameAsNode(u, f, 'uri piece')} documents)`)
}

// 4. The kept formats, as Node. `hostname` is compared with IDNA2008
// imported: without it a name with an xn-- label is rejected whether or not
// it is valid (tests/test_v2_idna_refusal.js). The suite has no file for url.
{
  let n = 0
  for (const f of KEPT) if (f !== 'hostname') n += sameAsNode(root, f, 'root')
  n += sameAsNode(page(IDNA + ROOT), 'hostname', 'root and idna')
  for (const [doc, want] of [['https://a.b/c', 'true'], ['no', 'false']]) assert.strictEqual(root.run({ format: 'url' }, doc), want, `url, ${doc}`)
  // hostname without IDNA2008: a plain name passes, and a name with an xn--
  // label is rejected, valid or not, as before the format set changed.
  for (const [doc, want] of [['example.com', 'true'], ['xn--bcher-kva.example', 'false'], ['xn--a', 'false'], ['a..b', 'false']]) assert.strictEqual(root.run({ format: 'hostname' }, doc), want, `hostname without IDNA2008, ${doc}`)
  // ata-validator/idna alone does not bring the idn formats to the root.
  assert.strictEqual(page(IDNA + ROOT).run({ format: 'idn-hostname' }, 'x'), refusal('idn-hostname'))
  console.log(`ok: the twelve kept formats the suite covers answer as Node (${n} documents), and url is checked`)
}

console.log('root format set: ok')
