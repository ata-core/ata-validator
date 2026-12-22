// `ata build` with pattern tables: the modules the CLI writes for a schema
// whose pattern takes the linear engine carry the pattern's table and not the
// engine, and answer as the Validator. Also the flag that turns tables off,
// the nodes form (which refused such a pattern), the shared error runtime,
// and --mode schema, which keeps the engine in its runtime as before.
// Nothing here is timed.
import assert from 'node:assert'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { rng } from './_pattern_table_corpus.mjs'
const require = createRequire(import.meta.url)
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const CLI = path.join(ROOT, 'bin', 'ata.js')
const { Validator } = require('../index.js')

const hasTable = (src) => /[\w$]*patternTable[\w$]*\(/.test(src)
const hasEngineName = (src) => /compileSafe|__ataSafeRe|__ataSafeRegex/.test(src)
const hasEngineText = (src) => /instruction budget/.test(src)

const EMAIL_B = "^(?:[A-Za-z0-9_'+\\-]+\\.)*[A-Za-z0-9_'+\\-]*[A-Za-z0-9_+-]@(?:[A-Za-z0-9][A-Za-z0-9\\-]*\\.)+[A-Za-z]{2,}$"
const NESTED = '^(a+)+$'
const SLUG = '^(?:[a-z0-9]+-?)+[a-z0-9]$'
const s = (o = {}) => ({ type: 'string', ...o })
const LOGIN_B = { type: 'object', properties: { email: s({ pattern: EMAIL_B, minLength: 1 }), password: s({ minLength: 8 }) }, required: ['email', 'password'] }
const THREE = { type: 'object', properties: { a: s({ pattern: NESTED }), b: s({ pattern: SLUG }), c: s({ pattern: EMAIL_B }) } }
const PP = { type: 'object', patternProperties: { [NESTED]: { type: 'number' } } }
const FILL = { type: 'object', patternProperties: { [NESTED]: { type: 'object', properties: { k: { type: 'string', default: 'd' } } } } }

// Documents: strings near each pattern, accepted and refused.
const r = rng(9)
const pick = (xs) => xs[(r() * xs.length) | 0]
const EMAILS = ['joe@example.com', 'a.b@c.de', "o'n+t@mail.example.org", 'a@b', '@b.co', 'a@b.c', 'a@-b.co', 'a..b@c.de', 'a@b.co\n', '']
const AS = ['a', 'aaaa', 'aab', '', 'a\n', 'b']
const SLUGS = ['ab-cd', 'a-b-c9', 'ab-', '-ab', 'a', 'a--b', 'ab']
const DOCS = {
  login: Array.from({ length: 400 }, (_, i) => i % 13 === 0 ? { email: pick(EMAILS) } : { email: pick(EMAILS), password: r() < 0.8 ? 'correct horse' : 'short' }),
  three: Array.from({ length: 400 }, () => ({ a: pick(AS), b: pick(SLUGS), c: pick(EMAILS) })),
  pp: Array.from({ length: 400 }, (_, i) => ({ [pick(AS)]: i % 3 ? 1 : 'one' })),
  fill: Array.from({ length: 400 }, (_, i) => i % 3 === 0 ? { [pick(AS)]: {} } : i % 3 === 1 ? { [pick(AS)]: { k: 'set' } } : { [pick(AS)]: 1 }),
}

const failures = []
const check = async (label, fn) => { try { await fn() } catch (e) { e.message = label + ': ' + e.message; failures.push(e) } }
let compared = 0
const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ata-ptab-cli-'))
const dirs = []
function project (files) {
  const d = tmpDir(); dirs.push(d)
  for (const [name, schema] of Object.entries(files)) fs.writeFileSync(path.join(d, name + '.schema.json'), JSON.stringify(schema))
  return d
}
const ata = (args) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' })
const written = (d) => fs.readdirSync(d).filter((f) => /\.(mjs|cjs|js)$/.test(f)).map((f) => [f, fs.readFileSync(path.join(d, f), 'utf8')])
function agree (label, docs, fn, schema, opts = {}) {
  const v = new Validator(schema, opts)
  for (const d of docs) {
    const a = structuredClone(d); const b = structuredClone(d)
    const w = v.validate(a)
    const g = fn(b)
    assert.strictEqual(typeof g === 'boolean' ? g : g.valid, w.valid, `${label}: verdict on ${JSON.stringify(d)}`)
    if (opts.useDefaults) assert.deepStrictEqual(b, a, `${label}: the document after the call, from ${JSON.stringify(d)}`)
    compared++
  }
}
for (const [k, docs] of Object.entries(DOCS)) {
  const schema = { login: LOGIN_B, three: THREE, pp: PP, fill: FILL }[k]
  const v = new Validator(schema); let yes = 0; for (const d of docs) if (v.validate(structuredClone(d)).valid) yes++
  assert.ok(yes >= 20 && docs.length - yes >= 20, `${k}: ${yes} of ${docs.length} documents accepted`)
}

// The default build: a table, no engine, imports nothing.
await check('ata build', async () => {
  const d = project({ login: LOGIN_B })
  const res = ata(['build', path.join(d, '*.schema.json')])
  assert.strictEqual(res.status, 0, res.stderr)
  const src = fs.readFileSync(path.join(d, 'login.compiled.mjs'), 'utf8')
  assert.ok(hasTable(src), 'no table in the module')
  assert.ok(!hasEngineName(src) && !hasEngineText(src), 'the module carries the engine')
  assert.ok(!/^import |\bimport\(|require\(/m.test(src), 'the module imports something')
  const m = await import(pathToFileURL(path.join(d, 'login.compiled.mjs')).href)
  agree('validate', DOCS.login, (x) => m.validate(x), LOGIN_B)
})

// The way out: the engine, no table. Anything else is an error.
await check('ata build --pattern-tables never', async () => {
  const d = project({ login: LOGIN_B })
  const res = ata(['build', path.join(d, '*.schema.json'), '--pattern-tables', 'never'])
  assert.strictEqual(res.status, 0, res.stderr)
  const src = fs.readFileSync(path.join(d, 'login.compiled.mjs'), 'utf8')
  assert.ok(hasEngineText(src) && !hasTable(src), 'never: the engine and no table')
  const m = await import(pathToFileURL(path.join(d, 'login.compiled.mjs')).href)
  agree('validate', DOCS.login, (x) => m.validate(x), LOGIN_B)
})
await check('ata build --pattern-tables always', () => {
  const d = project({ login: LOGIN_B })
  const res = ata(['build', path.join(d, '*.schema.json'), '--pattern-tables', 'always'])
  assert.strictEqual(res.status, 0, res.stderr)
  const src = fs.readFileSync(path.join(d, 'login.compiled.mjs'), 'utf8')
  assert.ok(hasTable(src) && !hasEngineText(src), 'always: a table and no engine')
})
for (const args of [['yes'], []]) await check('ata build --pattern-tables ' + (args[0] || '(missing)'), () => {
  const d = project({ login: LOGIN_B })
  const res = ata(['build', path.join(d, '*.schema.json'), '--pattern-tables', ...args])
  assert.strictEqual(res.status, 1, `exit ${res.status}`)
  assert.ok(/pattern-tables/.test(res.stderr), `the message names the flag: ${res.stderr}`)
  assert.ok(!fs.existsSync(path.join(d, 'login.compiled.mjs')), 'nothing written')
})

// The nodes form takes these schemas now, with a table, its kernel inside.
// Under --use-defaults it declines a default under patternProperties, a
// limit of its own (lib/ir/nodes.mjs) and not the pattern's: that schema is
// written on the Validator.
for (const [name, schema, docs, extra, declines] of [['login B', LOGIN_B, DOCS.login, []], ['patternProperties', PP, DOCS.pp, []], ['fill under a key', FILL, DOCS.fill, ['--use-defaults'], 'a default under patternProperties']]) {
  await check(`ata build --mode nodes ${extra.join(' ')} ${name}`, async () => {
    const d = project({ x: schema })
    const out = path.join(d, 'validators.mjs')
    const res = ata(['build', path.join(d, '*.schema.json'), '--mode', 'nodes', ...extra, '-o', out])
    assert.strictEqual(res.status, 0, res.stderr)
    assert.ok(!/a pattern that needs the linear engine/.test(res.stdout + res.stderr), `the nodes form declined for the pattern: ${res.stdout}${res.stderr}`)
    const src = fs.readFileSync(out, 'utf8')
    if (declines) assert.ok(res.stderr.includes(declines), `declined for: ${res.stderr}`)
    else {
      assert.ok(hasTable(src) && !hasEngineName(src) && !hasEngineText(src), 'a table and no engine')
      assert.ok(!/ata-validator/.test(src), 'the output names ata-validator')
    }
    // The Validator's own answers, from ata-validator, which this
    // directory does not resolve.
    if (declines) return
    const m = await import(pathToFileURL(out).href)
    const fns = Object.values(m).filter((v) => v && typeof v.validate === 'function')
    const fn = fns.length ? fns[0].validate : Object.values(m).find((v) => typeof v === 'function')
    assert.ok(typeof fn === 'function', 'no validator in the nodes module: ' + Object.keys(m).join(', '))
    agree('validate', docs, (x) => fn(x), schema, extra.includes('--use-defaults') ? { useDefaults: true } : {})
  })
}

// The shared error runtime: the written files hold a table and no engine
// text, or the engine and no table, never both.
await check('ata build --errors shared --no-source', async () => {
  const d = project({ login: LOGIN_B, three: THREE })
  const res = ata(['build', path.join(d, '*.schema.json'), '--errors', 'shared', '--no-source', '--out-dir', path.join(d, 'out')])
  assert.strictEqual(res.status, 0, res.stderr)
  const files = written(path.join(d, 'out'))
  const all = files.map(([, t]) => t).join('\n')
  const table = files.some(([, t]) => hasTable(t)); const engine = hasEngineText(all)
  assert.ok(table !== engine, `tables ${table}, engine ${engine}: ${files.map(([f]) => f).join(', ')}`)
  for (const [name, schema, docs] of [['login', LOGIN_B, DOCS.login], ['three', THREE, DOCS.three]]) {
    const f = files.find(([n]) => n.startsWith(name + '.'))
    assert.ok(f, `no module for ${name}: ${files.map(([n]) => n).join(', ')}`)
    const m = await import(pathToFileURL(path.join(d, 'out', f[0])).href)
    agree(name, docs, (x) => m.validate(x), schema)
  }
  console.log(`test_pattern_table_cli: --errors shared writes ${table ? 'tables and no engine' : 'the engine and no table'} (${files.map(([n, t]) => `${n} ${t.length}`).join(', ')} bytes)`)
})

// --mode schema keeps the engine in its runtime, as before.
await check('ata build --mode schema', async () => {
  const d = project({ login: LOGIN_B })
  const res = ata(['build', path.join(d, '*.schema.json'), '--mode', 'schema', '--no-source', '--out-dir', path.join(d, 'out')])
  assert.strictEqual(res.status, 0, res.stderr)
  const files = written(path.join(d, 'out'))
  assert.ok(files.every(([, t]) => !hasTable(t)), 'a table in a written file')
  const rt = files.find(([n]) => n.startsWith('ata-errors'))
  assert.ok(rt && hasEngineText(rt[1]), 'the engine is not in ata-errors.mjs')
  const f = files.find(([n]) => n.startsWith('login.'))
  const m = await import(pathToFileURL(path.join(d, 'out', f[0])).href)
  agree('validate', DOCS.login, (x) => m.validate(x), LOGIN_B)
})

for (const d of dirs) fs.rmSync(d, { recursive: true, force: true })
if (failures.length) {
  for (const e of failures) console.error(String(e.message).split('\n')[0].slice(0, 300))
  console.error(`test_pattern_table_cli: ${failures.length} failed`)
  process.exit(1)
}
console.log(`test_pattern_table_cli: ${compared} answers from the modules ata build writes, with tables, never, the nodes form, the shared runtime and --mode schema`)
