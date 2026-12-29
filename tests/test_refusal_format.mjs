// The refusals of the keyword-table core and of the use() of the Node 2.0
// Validators have the forms in tests/refusal-format.lock.json. They are read
// by code: lib/core/load.mjs fetches the piece a refusal names, and the build
// plugin tells an option refused by name from one refused for its piece. A
// change of form is a change of that file in the same commit.
//
// Every refusal this test provokes matches exactly one form, every form is
// seen, and a piece or a feature a refusal names is one of the package.
import assert from 'node:assert'
import { readFileSync, readdirSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { compile } from '../lib/core/table/engine.mjs'
import { Validator } from '../lib/core/table/entry.mjs'
import { PIECE, OPTIONS, ALL, registry } from './_table_pieces.mjs'
import { suiteCases } from './_web_corpus.mjs'
const require = createRequire(import.meta.url)
const LOCK = Object.entries(JSON.parse(readFileSync(new URL('./refusal-format.lock.json', import.meta.url), 'utf8'))).map(([k, s]) => [k, new RegExp(s)])
const FEATURES = readdirSync(new URL('../lib/features/', import.meta.url)).filter((f) => f.endsWith('.js')).map((f) => f.slice(0, -3))
const PIECES = new Set([...FEATURES, ...ALL, ...Object.keys(OPTIONS), 'abortEarly', 'formatsOff'])
const seen = new Map(); let count = 0
const take = (e, where) => {
  if (e === undefined) return
  assert.ok(e instanceof Error && !(e instanceof TypeError), `${where}: ${e && e.constructor.name}: ${e && e.message}`)
  if (!/^ata2: /.test(e.message)) return
  const hits = LOCK.filter(([, re]) => re.test(e.message))
  assert.strictEqual(hits.length, 1, `${where}: ${JSON.stringify(e.message)} matches ${hits.length} forms`)
  const [form, re] = hits[0]; const m = re.exec(e.message)
  if (form == 'piece') assert.ok(PIECES.has(m[2]), `${where}: names ${m[2]}`)
  if (form == 'require form') assert.ok(raw.some((f) => f.name == m[1]), `${where}: names ${m[1]}`)
  seen.set(form, (seen.get(form) || 0) + 1); count++
}
const caught = (f) => { try { f() } catch (e) { return e } }

// The official suite, six dialects: the engine with no piece, with every piece but lax, and with every piece.
for (const names of [[], ALL.filter((n) => n != 'lax'), ALL]) {
  for (const c of suiteCases()) take(caught(() => compile(c.schema, { ...registry(names), schemas: c.schemas })), `${names.length} pieces, ${c.label}`)
}
for (const [s, o] of [[{ $ref: '#/$defs/no' }], [{ $ref: 'http://x.test/no' }, { schemas: [] }], [{ $dynamicRef: 'http://x.test/no#a' }], [{ not: { $ref: 'http://x.test/no' } }]]) {
  for (const names of [ALL.filter((n) => n != 'lax'), ALL]) take(caught(() => compile(s, { ...registry(names), ...o })), JSON.stringify(s))
}
// The options of the class, an unknown one, and addSchema, before any piece is registered.
for (const k of ['abortEarly', 'schemas', 'baseURI', 'assertFormat', 'richErrors', 'verbose', 'coerceTypes', 'removeAdditional', 'useDefaults', 'zzz']) take(caught(() => new Validator({}, { [k]: k == 'assertFormat' ? false : k == 'schemas' ? [] : k == 'baseURI' ? 'http://x.test/' : true })), 'option ' + k)
take(caught(() => new Validator({}).addSchema({ $id: 'http://x.test/a' })), 'addSchema')
// An idn format with the formats piece and without IDNA2008, in a process of its own.
const idn = spawnSync(process.execPath, ['--input-type=module', '-e', `import { Validator } from ${JSON.stringify(new URL('../lib/core/table/entry.mjs', import.meta.url).href)}; import { formats } from ${JSON.stringify(new URL('../lib/core/table/pieces/formats.mjs', import.meta.url).href)}; Validator.use(formats); for (const f of ['idn-hostname', 'idn-email']) try { new Validator({ format: f }).isValidObject('a'); console.log('built') } catch (e) { console.log(e.constructor.name + ' ' + e.message) }`], { encoding: 'utf8' })
for (const line of idn.stdout.trim().split('\n')) { const [, name, message] = /^(\w+) ([^]*)$/.exec(line); const e = new (name == 'Error' ? Error : TypeError)(message); take(e, 'idn without IDNA2008') }
// use(): each feature the Node Validators take, on the table core; each piece, on them.
const small = require('../index.v2.core.node.js').Validator; const full = require('../index.v2.node.js').Validator
const raw = FEATURES.flatMap((n) => Object.values(require(`../lib/features/${n}.js`)).flat().filter((f) => f && typeof f == 'object' && typeof f.name == 'string'))
for (const f of raw) take(caught(() => Validator.use(f)), 'table use ' + f.name)
for (const V of [small, full]) for (const f of [...Object.values(PIECE), ...Object.values(OPTIONS)]) take(caught(() => V.use(f)), 'Node use ' + f.name)
for (const [form] of LOCK) assert.ok(seen.has(form), `the form ${form} was not seen`)
console.log(`ok: ${count} refusals, each of one form of the lock: ${[...seen].map(([k, n]) => `${k} ${n}`).join(', ')}`)
