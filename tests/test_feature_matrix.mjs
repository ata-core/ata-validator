// Every public feature name, taken by import and by require(), registered on
// the three Validators a feature path can meet: the table core (the browser
// and worker entry), the verdict core (ata-validator/v2/verdict-core) and the
// Node root. Each cell answers as the Node root does, or throws an Error that
// starts with "ata2:". No TypeError, and no other error, anywhere.
//
// Twice: by file path in this tree, and by package specifier in a copy of the
// tarball installed under node_modules (ata-validator/v2, .../v2/verdict-core,
// ata-validator, ata-validator/features/<name>). By path, the import form of
// a name is its piece under lib/core/table/pieces, or the twin under
// lib/features that carries the piece's marks; the require() form is
// lib/features/<name>.js for the names of 2.0.0-rc.1, and
// lib/core/table/pieces/require.js for the names it did not have. The two
// runs give the same cells.
//
// In the installed copy, every specifier the Validators can be reached by
// holds one registry, and every name featuresFor() can answer imports to a
// piece (an object with its own `e`).
import assert from 'node:assert'
import { readdirSync, existsSync, mkdtempSync, mkdirSync, renameSync, copyFileSync, rmSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFile } from 'node:child_process'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { availableParallelism } from 'node:os'
const require = createRequire(import.meta.url)
const at = (p) => fileURLToPath(new URL(p, import.meta.url))
const RC1 = readdirSync(at('../lib/features/')).filter((f) => f.endsWith('.js')).map((f) => f.slice(0, -3))
const NEW = ['pattern', 'deepEqual', 'more', 'unevaluated', 'dynamic', 'resources', 'lax', 'branches', 'order', 'abortEarly']
// The verdict core as Node resolves ata-validator/v2/verdict-core: its Node
// file, which registers IDNA2008 (index.v2.edge.mjs is the same class without).
const ENGINES = { 'table core': at('../lib/core/table/entry.mjs'), 'verdict core': at('../index.v2.node.js'), 'Node root': at('../index.js') }
const D7 = 'http://json-schema.org/draft-07/schema#'
const BASE = [[{ type: 'object', properties: { a: { type: 'integer' } }, required: ['a'] }, undefined, [{ a: 1 }, { a: 'x' }, {}]]]
const FORMAT = { formatDate: 'date', formatDateTime: 'date-time', formatDuration: 'duration', formatEmail: 'email', formatHostname: 'hostname', formatIdnEmail: 'idn-email', formatIdnHostname: 'idn-hostname', formatIpv4: 'ipv4', formatIpv6: 'ipv6', formatIri: 'iri', formatIriReference: 'iri-reference', formatJsonPointer: 'json-pointer', formatRegex: 'regex', formatRelativeJsonPointer: 'relative-json-pointer', formatTime: 'time', formatUri: 'uri', formatUriReference: 'uri-reference', formatUriTemplate: 'uri-template', formatUrl: 'url', formatUuid: 'uuid' }
const FDOCS = ['2020-01-01', 'a@b.co', 'http://x.test/a', 'x', '1', '::1', '/a', '12:00:00Z', 'P1D', '00000000-0000-0000-0000-000000000000', 'a.b', 'é@b.co', '^a']
const PROBES = {
  pattern: [[{ pattern: '^a' }, undefined, ['a', 'b', 1]], [{ patternProperties: { '^a': { type: 'number' } } }, undefined, [{ a: 1 }, { a: 'x' }]]],
  patterns: [[{ pattern: '^(a+)+$' }, undefined, ['aaa', 'aab']]],
  patternFallback: [[{ pattern: '^(a+)+$' }, undefined, ['aaa', 'aab']], [{ pattern: '^(a+)+$' }, { patternFallback: 'reject' }, ['aaa', 'aab']], [{ pattern: '^a+$' }, { patternFallback: 'reject' }, ['aaa', 'aab']], [{ type: 'string' }, { patternFallback: 'reject' }, ['a', 1]]],
  deepEqual: [[{ const: { a: [1] } }, undefined, [{ a: [1] }, { a: [2] }]], [{ enum: [{ a: 1 }, 2] }, undefined, [{ a: 1 }, 2, 3]]],
  more: [[{ contains: { type: 'number' }, minContains: 2 }, undefined, [[1, 2], [1]]], [{ propertyNames: { maxLength: 1 }, dependentRequired: { a: ['b'] } }, undefined, [{ a: 1, b: 1 }, { a: 1 }, { ab: 1 }]]],
  unevaluated: [[{ properties: { a: {} }, unevaluatedProperties: false }, undefined, [{ a: 1 }, { b: 1 }]], [{ prefixItems: [{}], unevaluatedItems: false }, undefined, [[1], [1, 2]]]],
  dynamic: [[{ $id: 'http://x.test/r', $dynamicAnchor: 'n', type: ['object', 'string'], properties: { a: { $dynamicRef: '#n' } } }, undefined, [{ a: 'x' }, { a: 1 }]]],
  resources: [[{ $defs: { a: { $id: 'http://x.test/a', type: 'string' } }, $ref: 'http://x.test/a' }, undefined, ['a', 1]], [{ $ref: 'http://x.test/b' }, { schemas: [{ $id: 'http://x.test/b', type: 'number' }] }, [1, 'a']], [{ $defs: { s: { $anchor: 's', type: 'string' } }, $ref: '#s' }, undefined, ['a', 1]]],
  lax: [[{ $defs: { a: { type: 'string' } }, properties: { a: { $ref: '#/$defs/a' } } }, undefined, [{ a: 'x' }, { a: 1 }]]],
  branches: [[{ anyOf: [{ type: 'string' }, { type: 'number', minimum: 5 }] }, undefined, ['a', 6, 1, null]]],
  order: [[{ properties: { b: { type: 'string' }, a: { type: 'string' } }, required: ['c'] }, undefined, [{ a: 1, b: 1 }, { c: 1 }]]],
  abortEarly: [[{ type: 'object', required: ['a'] }, { abortEarly: true }, [{ a: 1 }, {}]]],
  branchCollapse: [[{ oneOf: [{ type: 'string' }, { type: 'string', maxLength: 1 }] }, undefined, ['a', 'ab', 1]]],
  codegen: BASE,
  coerceTypes: [[{ type: 'object', properties: { n: { type: 'number' } } }, { coerceTypes: true }, [{ n: '1' }, { n: 'x' }]]],
  defaults: [[{ type: 'object', properties: { a: { type: 'number', default: 1 } }, required: ['a'] }, { useDefaults: true }, [{}, { a: 'x' }]]],
  draft7: [[{ $schema: D7, items: [{ type: 'string' }], additionalItems: false }, undefined, [['a'], [1], ['a', 'b']]], [{ type: 'string', nullable: true }, undefined, [null, 1]], [{ $schema: 'http://json-schema.org/draft-04/schema#', maximum: 5, exclusiveMaximum: true }, undefined, [4, 5]]],
  errorMessages: [[{ type: 'string', errorMessage: 'a string' }, undefined, ['a', 1]]],
  formats: [[{ format: 'email' }, undefined, FDOCS], [{ format: 'date' }, undefined, FDOCS], [{ format: 'idn-email' }, undefined, FDOCS]],
  formatsOff: [[{ format: 'email' }, { assertFormat: false }, ['x', 'a@b.co']]],
  groups: [[{ $schema: D7, items: [{ format: 'email', pattern: '@' }], uniqueItems: true }, undefined, [['a@b.co'], ['x'], ['a@b.co', 'a@b.co']]]],
  metaschemas: [[{ $ref: D7 }, undefined, [{}, { type: 1 }]]],
  removeAdditional: [[{ type: 'object', properties: { a: {} }, additionalProperties: false }, { removeAdditional: true }, [{ a: 1, b: 2 }]]],
  richErrors: [[{ type: 'string' }, { richErrors: true }, ['a', 1]]],
  errorCode: [[{ type: 'string' }, undefined, ['a', 1]], [{ anyOf: [{ type: 'string' }, { type: 'number', minimum: 5 }] }, undefined, ['a', 1]]],
  standardSchema: BASE,
  uniqueItems: [[{ uniqueItems: true }, undefined, [[1, 2], [1, 1], [{ a: 1 }, { a: 1 }]]]],
  uri: [[{ format: 'uri' }, undefined, FDOCS], [{ format: 'iri-reference' }, undefined, FDOCS]],
  verbose: [[{ type: 'string' }, { verbose: true }, ['a', 1]]],
}
for (const [n, f] of Object.entries(FORMAT)) PROBES[n] = [[{ format: f }, undefined, FDOCS]]
const NAMES = [...RC1, ...NEW]
for (const n of NAMES) assert.ok(PROBES[n], `no probe for ${n}`)
// What each name is exported as: its name, but `all` for groups.
const exportOf = (n) => n == 'groups' ? 'all' : n
const piece = (n) => existsSync(at(`../lib/core/table/pieces/${n}.mjs`)) ? at(`../lib/core/table/pieces/${n}.mjs`) : at(`../lib/features/${n}.mjs`)
const fileOf = (n, form) => form == 'import' ? piece(n) : RC1.includes(n) ? at(`../lib/features/${n}.js`) : at('../lib/core/table/pieces/require.js')
const BY_PATH = { cell: at('./_feature_cell.mjs'), engines: ENGINES, file: fileOf }
const SPECIFIERS = { 'table core': 'ata-validator/v2', 'verdict core': 'ata-validator/v2/verdict-core', 'Node root': 'ata-validator' }
const cell = (how, engine, form, n) => new Promise((resolve) => execFile(process.execPath, [how.cell, how.engines[engine], form, how.file(n, form), exportOf(n), JSON.stringify([...BASE, ...PROBES[n]])], { encoding: 'utf8', cwd: how.cwd }, (err, stdout, stderr) => resolve(err ? { crash: String(stderr).slice(0, 400) } : JSON.parse(stdout))))
// The Node root's verdicts, with nothing registered: its use() adds nothing.
const { Validator: Root } = require('../index.js')
const want = (n) => [...BASE, ...PROBES[n]].map(([s, o, docs]) => { try { const v = new Root(s, o); return docs.map((d) => [v.validate(structuredClone(d)).valid, v.isValidObject(structuredClone(d))]) } catch (e) { return [e.constructor.name, e.message] } })
async function matrix (how) {
  const jobs = []; for (const n of NAMES) for (const form of ['import', 'require']) for (const engine of Object.keys(ENGINES)) jobs.push([engine, form, n])
  const results = []; let next = 0
  await Promise.all(Array.from({ length: Math.max(2, availableParallelism() - 4) }, async () => { while (next < jobs.length) { const j = jobs[next++]; results.push([j, await cell(how, ...j)]) } }))
  const tally = {}; const bad = []; const cells = {}
  for (const [[engine, form, n], r] of results) {
    const where = `${engine}, ${form} ${n}`
    cells[where] = JSON.stringify(r)
    if (r.crash) { bad.push(`${where}: crashed ${r.crash}`); continue }
    const [use, ...rest] = r; const w = want(n)
    const refused = (x) => Array.isArray(x) && x[0] == 'Error' && /^ata2: /.test(x[1])
    const thrown = (x) => Array.isArray(x) && typeof x[0] == 'string'
    let kind
    if (use !== 'ok') { kind = refused(use) ? 'refused at use()' : null; if (!kind) bad.push(`${where}: use() threw ${JSON.stringify(use)}`) } else {
      kind = 'answers'
      rest.forEach((x, i) => {
        if (refused(x)) { kind = kind == 'answers' ? 'refused at the first call' : kind; return }
        if (thrown(x)) { bad.push(`${where}, probe ${i}: threw ${JSON.stringify(x)}`); return }
        // The Node root threw: any answer is not compared.
        if (!thrown(w[i]) && JSON.stringify(x) != JSON.stringify(w[i])) bad.push(`${where}, probe ${i}: ${JSON.stringify(x)}, the Node root ${JSON.stringify(w[i])}`)
      })
    }
    ;((tally[engine] ||= {})[`${form} ${kind}`] ||= []).push(n)
  }
  for (const b of bad.slice(0, 40)) console.log('  ' + b)
  assert.strictEqual(bad.length, 0, `${bad.length} cells neither answer as the Node root nor refuse with ata2:`)
  return { tally, cells, n: results.length }
}

const byPath = await matrix(BY_PATH)
for (const [e, t] of Object.entries(byPath.tally)) console.log(`  ${e}: ${Object.entries(t).map(([k, v]) => `${k} ${v.length}`).join(', ')}`)
if (process.argv.includes('--list')) console.log(JSON.stringify(byPath.tally, null, 1))
console.log(`ok: ${NAMES.length} feature names by import and require() on three Validators, ${byPath.n} cells by file path: each answers as the Node root or refuses with ata2:`)

// The same by specifier, in the tarball installed.
const { packRelease, unpack } = require('../scripts/pack-release')
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'ata-matrix-')))
try {
  const tarball = process.argv.find((a) => a.endsWith('.tgz')) || packRelease(tmp, { dense: false }).file
  mkdirSync(join(tmp, 'node_modules'))
  renameSync(unpack(tarball, join(tmp, 'unpacked')), join(tmp, 'node_modules', 'ata-validator'))
  copyFileSync(at('./_feature_cell.mjs'), join(tmp, 'cell.mjs'))
  const installed = await matrix({ cell: join(tmp, 'cell.mjs'), engines: SPECIFIERS, file: (n) => 'ata-validator/features/' + n, cwd: tmp })
  const differ = Object.keys(byPath.cells).filter((k) => byPath.cells[k] !== installed.cells[k])
  assert.deepStrictEqual(differ.map((k) => `${k}: by path ${byPath.cells[k]}, installed ${installed.cells[k]}`), [], 'the installed tarball answers as the tree')
  console.log(`ok: the same ${installed.n} cells by specifier in the installed tarball`)
  // One registry behind every specifier, and featuresFor() naming pieces.
  copyFileSync(at('./_installed_registry.mjs'), join(tmp, 'registry.mjs'))
  for (const flags of [[], ['--conditions=browser']]) {
    const r = await new Promise((resolve) => execFile(process.execPath, [...flags, join(tmp, 'registry.mjs')], { encoding: 'utf8', cwd: tmp }, (err, stdout, stderr) => resolve(err ? String(stderr) : stdout)))
    assert.match(r, /^ok /, r)
    console.log(`ok: ${flags.length ? 'under the browser condition' : 'in Node'}, ${r.slice(3).trim()}`)
  }
} finally { rmSync(tmp, { recursive: true, force: true }) }
