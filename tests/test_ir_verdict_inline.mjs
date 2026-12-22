// The bytecode of the verdict a module of one export writes (`only: 'isValid'`)
// for a small object. V8 inlines a function at a call up to
// --max-inlined-bytecode-size, 460 on Node 24 and 25, and the two larger
// objects below are over it: Object.prototype is asked for each name after the
// name's value is read (tests/test_required_after_caller_code.js), where one
// ask for all of them fits (313 and 365 bytes) and accepts a document whose
// getter puts a required name on Object.prototype. hasOwnProperty per name fits
// too and took 62.8 ns on the first object, against 5.9 for the form held here
// and 3.8 for the one ask (Node 24.19.0). The login form stays under the limit.
// The sizes are held so that they do not grow unseen. Asserted on those majors
// only; another engine or version may draw the line elsewhere.
import assert from 'node:assert'
import { execFileSync } from 'node:child_process'
import { writeFileSync, mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { specialize } from '../lib/ir/emit.mjs'

const major = +process.versions.node.split('.')[0]
if (major !== 24 && major !== 25) { console.log(`skipped: measured on Node 24 and 25, this is ${process.versions.node}`); process.exit(0) }
const limit = +(/--max-inlined-bytecode-size=(\d+)/.exec(execFileSync(process.execPath, ['--v8-options'], { encoding: 'utf8' })) || [])[1]
assert.ok(limit > 0, 'the inlining limit is read from --v8-options')

const kernels = new URL('../lib/kernels/index.mjs', import.meta.url).href
const P = (o, x = {}) => ({ type: 'object', properties: o, required: Object.keys(o), ...x })
const leaves = { number: { type: 'number' }, negNumber: { type: 'number' }, maxNumber: { type: 'number' }, string: { type: 'string' }, longString: { type: 'string' }, boolean: { type: 'boolean' } }
const inner = { foo: { type: 'string' }, num: { type: 'number' }, bool: { type: 'boolean' } }
const SCHEMAS = {
  'seven properties and a nested object': [P({ ...leaves, deeplyNested: P(inner) }), { number: 1, negNumber: -1, maxNumber: 2, string: 's', longString: 'l', boolean: true, deeplyNested: { foo: 'f', num: 1, bool: false } }],
  'the same, both closed': [P({ ...leaves, deeplyNested: P(inner, { additionalProperties: false }) }, { additionalProperties: false }), { number: 1, negNumber: -1, maxNumber: 2, string: 's', longString: 'l', boolean: true, deeplyNested: { foo: 'f', num: 1, bool: false } }],
  'a login form': [P({ email: { type: 'string', minLength: 1, format: 'email' }, password: { type: 'string', minLength: 8 } }), { email: 'a@b.co', password: 'correct horse' }],
}
const MOST = { 'seven properties and a nested object': 670, 'the same, both closed': 800 }
const dir = realpathSync(mkdtempSync(join(tmpdir(), 'ir-inline-')))
for (const [name, [schema, doc]] of Object.entries(SCHEMAS)) {
  const src = specialize(schema, { richErrors: false, smallFormats: true, useDefaults: false, only: 'isValid', from: kernels })
  const fn = /^export\{(\w+) as isValid\}$/m.exec(src)
  assert.ok(fn, `${name}: the verdict is the export`)
  const file = join(dir, fn[1] + '.mjs'); writeFileSync(file, src)
  const driver = join(dir, 'run-' + fn[1] + '.mjs')
  writeFileSync(driver, `import { isValid } from ${JSON.stringify(pathToFileURL(file).href)}\nconst d = ${JSON.stringify(doc)}\nfor (let i = 0; i < 20; i++) if (!isValid(d)) throw new Error('not valid')\n`)
  const out = execFileSync(process.execPath, ['--print-bytecode', `--print-bytecode-filter=${fn[1]}`, driver], { encoding: 'utf8', maxBuffer: 1 << 26 })
  const len = +(/Bytecode length: (\d+)/.exec(out) || [])[1]
  assert.ok(len > 0, `${name}: the verdict's bytecode was printed`)
  const most = MOST[name] || limit
  assert.ok(len <= most, `${name}: the verdict is ${len} bytes of bytecode, over ${most}`)
  console.log(`  ${name}: ${len} bytes`)
}
console.log(`ok: small object verdicts at their sizes, a login form under the inlining limit (${limit}), on Node ${process.versions.node}`)
