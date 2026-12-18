// Every public feature name, taken by import and by require(), registered on
// the three Validators a feature path can meet: the table core (the browser
// and worker entry), the verdict core (ata-validator/v2/verdict-core) and the
// Node root. Each cell answers as the Node root does, or throws an Error that
// starts with "ata2:". No TypeError, and no other error, anywhere.
//
// By file path: the import form of a name is its piece under lib/core/table/pieces;
// the require() form is lib/features/<name>.js for the names of 2.0.0-rc.1, and
// the piece's own CommonJS file for the names it did not have.
import assert from 'node:assert'
import { readdirSync } from 'node:fs'
import { execFile } from 'node:child_process'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { availableParallelism } from 'node:os'
const require = createRequire(import.meta.url)
const at = (p) => fileURLToPath(new URL(p, import.meta.url))
const RC1 = readdirSync(at('../lib/features/')).filter((f) => f.endsWith('.js')).map((f) => f.slice(0, -3))
const NEW = ['pattern', 'deepEqual', 'more', 'unevaluated', 'dynamic', 'resources', 'lax', 'branches', 'order', 'abortEarly']
const ENGINES = { 'table core': at('../lib/core/table/index.mjs'), 'verdict core': at('../index.v2.edge.mjs'), 'Node root': at('../index.js') }
const D7 = 'http://json-schema.org/draft-07/schema#'
const BASE = [[{ type: 'object', properties: { a: { type: 'integer' } }, required: ['a'] }, undefined, [{ a: 1 }, { a: 'x' }, {}]]]
const FORMAT = { formatDate: 'date', formatDateTime: 'date-time', formatDuration: 'duration', formatEmail: 'email', formatHostname: 'hostname', formatIdnEmail: 'idn-email', formatIdnHostname: 'idn-hostname', formatIpv4: 'ipv4', formatIpv6: 'ipv6', formatIri: 'iri', formatIriReference: 'iri-reference', formatJsonPointer: 'json-pointer', formatRegex: 'regex', formatRelativeJsonPointer: 'relative-json-pointer', formatTime: 'time', formatUri: 'uri', formatUriReference: 'uri-reference', formatUriTemplate: 'uri-template', formatUrl: 'url', formatUuid: 'uuid' }
const FDOCS = ['2020-01-01', 'a@b.co', 'http://x.test/a', 'x', '1', '::1', '/a', '12:00:00Z', 'P1D', '00000000-0000-0000-0000-000000000000', 'a.b', 'é@b.co', '^a']
const PROBES = {
  pattern: [[{ pattern: '^a' }, undefined, ['a', 'b', 1]], [{ patternProperties: { '^a': { type: 'number' } } }, undefined, [{ a: 1 }, { a: 'x' }]]],
  patterns: [[{ pattern: '^(a+)+$' }, undefined, ['aaa', 'aab']]],
  patternFallback: [[{ pattern: '^(a+)+$' }, undefined, ['aaa', 'aab']]],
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
const fileOf = (n, form) => form == 'import' ? at(`../lib/core/table/pieces/${n}.mjs`) : RC1.includes(n) ? at(`../lib/features/${n}.js`) : at(`../lib/core/table/pieces/${n}.js`)
const cell = (engine, form, n) => new Promise((resolve) => execFile(process.execPath, [at('./_feature_cell.mjs'), ENGINES[engine], form, fileOf(n, form), exportOf(n), JSON.stringify([...BASE, ...PROBES[n]])], { encoding: 'utf8' }, (err, stdout, stderr) => resolve(err ? { crash: String(stderr).slice(0, 400) } : JSON.parse(stdout))))
// The Node root's verdicts, with nothing registered: its use() adds nothing.
const { Validator: Root } = require('../index.js')
const want = (n) => [...BASE, ...PROBES[n]].map(([s, o, docs]) => { try { const v = new Root(s, o); return docs.map((d) => [v.validate(structuredClone(d)).valid, v.isValidObject(structuredClone(d))]) } catch (e) { return [e.constructor.name, e.message] } })
const jobs = []; for (const n of NAMES) for (const form of ['import', 'require']) for (const engine of Object.keys(ENGINES)) jobs.push([engine, form, n])
const results = []; let next = 0
await Promise.all(Array.from({ length: Math.max(2, availableParallelism() - 4) }, async () => { while (next < jobs.length) { const j = jobs[next++]; results.push([j, await cell(...j)]) } }))
const tally = {}; const bad = []
for (const [[engine, form, n], r] of results) {
  const where = `${engine}, ${form} ${n}`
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
for (const [e, t] of Object.entries(tally)) console.log(`  ${e}: ${Object.entries(t).map(([k, v]) => `${k} ${v.length}`).join(', ')}`)
if (process.argv.includes('--list')) console.log(JSON.stringify(tally, null, 1))
console.log(`ok: ${NAMES.length} feature names by import and require() on three Validators, ${results.length} cells: each answers as the Node root or refuses with ata2:`)
