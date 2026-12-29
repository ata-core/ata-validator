// The sizes and times docs/ir.md quotes for ata-validator/ir modules, from
// this checkout. Pages are bundled with esbuild (minified, ESM, browser
// platform) and gzipped at level 9; times are the median of 21 batches on a
// valid document after warm-up. Run: node scripts/ir-doc-sizes.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const esbuild = createRequire(import.meta.url)('esbuild')
const ir = await import(pathToFileURL(path.join(root, 'lib/ir/index.mjs')).href)
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ir-doc-sizes-'))
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }))
const KERNELS = JSON.stringify(path.join(root, 'lib/kernels/index.mjs'))
let n = 0
const write = (src) => { const f = path.join(dir, `m${n++}.mjs`); fs.writeFileSync(f, src.replaceAll('"ata-validator/kernels"', KERNELS)); return f }
const gz = (entry) => zlib.gzipSync(esbuild.buildSync({ entryPoints: [entry], bundle: true, minify: true, format: 'esm', platform: 'browser', write: false, logLevel: 'error' }).outputFiles[0].contents, { level: 9 }).length
// A page that imports the one export it calls from each module.
const page = (files, name) => write(files.map((f, i) => `import { ${name} as f${i} } from ${JSON.stringify('./' + path.basename(f))}\n`).join('') + `globalThis.r = [${files.map((_, i) => `f${i}(globalThis.d)`).join(', ')}]\n`)

// The login form: two strings, an email format and two minLength.
const login = { type: 'object', required: ['email', 'password'], properties: { email: { type: 'string', format: 'email', minLength: 3 }, password: { type: 'string', minLength: 8 } } }
const loginNoFormat = { type: 'object', required: ['email', 'password'], properties: { email: { type: 'string', minLength: 3 }, password: { type: 'string', minLength: 8 } } }
const loginMessages = { ...login, required: ['email', 'password'], errorMessage: { required: { email: 'Enter your email', password: 'Enter a password' } }, properties: { email: { ...login.properties.email, errorMessage: { format: 'That is not an email address' } }, password: { ...login.properties.password, errorMessage: { minLength: 'At least 8 characters' } } } }
const plain = { richErrors: false, smallFormats: true }
console.log('login form, plain errors, smallFormats, no defaults (page / module alone):')
for (const [label, s] of [['email format', login], ['no format', loginNoFormat]]) {
  const both = write(ir.specialize(s, plain))
  const verdict = write(ir.specialize(s, { ...plain, verdict: true }))
  const onlyV = write(ir.specialize(s, { ...plain, only: 'validate' }))
  const onlyI = write(ir.specialize(s, { ...plain, only: 'isValid' }))
  console.log(`  validate, ${label}: ${gz(page([both], 'validate'))} B, only ${gz(page([onlyV], 'validate'))} B (alone ${gz(onlyV)})`)
  console.log(`  isValid, ${label}: ${gz(page([verdict], 'isValid'))} B, only ${gz(page([onlyI], 'isValid'))} B (alone ${gz(onlyI)})`)
}
console.log(`  four errorMessage messages: validate page ${gz(page([write(ir.specialize(loginMessages, plain))], 'validate'))} B, fields ['message'] ${gz(page([write(ir.specialize(loginMessages, { ...plain, fields: ['message'] }))], 'validate'))} B`)

// The median ns of validate() on valid documents doc(0..999).
const time = (fn, doc) => {
  const docs = Array.from({ length: 1000 }, (_, i) => doc(i))
  let sink = 0
  for (const end = Date.now() + 300; Date.now() < end;) for (const d of docs) sink += fn(d).valid ? 1 : 0
  const t = []
  for (let b = 0; b < 21; b++) { const t0 = process.hrtime.bigint(); for (let r = 0; r < 20; r++) for (const d of docs) sink += fn(d).valid ? 1 : 0; t.push(Number(process.hrtime.bigint() - t0) / 20000) }
  if (sink === -1) console.log(sink)
  return t.sort((a, b) => a - b)[10].toFixed(0)
}
// Six-field order forms, each with its own property names: the bytes one more
// form adds to a page of table modules and to one of written modules.
const order = (i) => ({ type: 'object', required: ['sku' + i, 'qty', 'email'], properties: { ['sku' + i]: { type: 'string', pattern: '^[A-Z]{3}-[0-9]{4}$' }, qty: { type: 'integer', minimum: 1, maximum: 99 }, email: { type: 'string', format: 'email' }, note: { type: 'string', maxLength: 200 }, ship: { enum: ['standard', 'express'] }, gift: { type: 'boolean' } } })
const perForm = (make) => { const at = (k) => gz(page(Array.from({ length: k }, (_, i) => write(make(order(i)))), 'validate')); return Math.round((at(20) - at(10)) / 10) }
console.log(`six-field order forms, bytes one more form adds: table ${perForm((s) => ir.tableModule(s, { richErrors: false }))} B, written ${perForm((s) => ir.specialize(s, { richErrors: false }))} B`)
const orderDoc = (i) => ({ sku0: 'ABC-1234', qty: 1 + (i % 50), email: 'ada@example.com', note: 'leave at the door', ship: 'express', gift: false })
const orderTable = await import(pathToFileURL(write(ir.tableModule(order(0), { richErrors: false }))).href)
const orderWritten = await import(pathToFileURL(write(ir.specialize(order(0), { richErrors: false }))).href)
console.log(`a valid order form, validate(): table ${time(orderTable.validate, orderDoc)} ns, written ${time(orderWritten.validate, orderDoc)} ns`)

// Twenty signup-like forms: a name, an email, an age, a plan from a list, a
// two-letter country and an accepted terms flag, each with its own name key.
const signup = (i) => ({ type: 'object', required: ['name' + i, 'email', 'age', 'tos'], properties: { ['name' + i]: { type: 'string', minLength: 2, maxLength: 40 }, email: { type: 'string', format: 'email' }, age: { type: 'integer', minimum: 13 }, plan: { enum: ['free', 'pro', 'team'] }, country: { type: 'string', minLength: 2, maxLength: 2 }, tos: { const: true } } })
const forms = Array.from({ length: 20 }, (_, i) => signup(i))
const kinds = { closures: (s) => ir.closureModule(s, { richErrors: false }), plans: (s) => ir.tableModule(s, { richErrors: false }), written: (s) => ir.specialize(s, { richErrors: false }) }
const loaded = {}
const sizes = []
for (const [k, make] of Object.entries(kinds)) {
  const files = forms.map((s) => write(make(s)))
  sizes.push(`${k} ${gz(page(files, 'validate'))} B`)
  loaded[k] = await import(pathToFileURL(files[0]).href)
}
console.log(`twenty signup-like forms, plain errors, one page: ${sizes.join(', ')}`)
const valid = { name0: 'Ada', email: 'ada@example.com', age: 36, plan: 'pro', country: 'GB', tos: true }
console.log(`a valid signup form, validate(): ${Object.entries(loaded).map(([k, m]) => `${k} ${time(m.validate, (i) => ({ ...valid, age: 20 + (i % 50) }))} ns`).join(', ')} (Node ${process.versions.node})`)
