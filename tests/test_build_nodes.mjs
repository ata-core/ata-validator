// `ata build --mode nodes`: every input in one ES module of the nodes form,
// its kernel inside, one export a file with validate() and isValid(); an
// input the form does not take is the Validator, named on stderr with the
// reason. The module's answers are held to the Validator's with plain errors
// (verdict, each error's instancePath and message), and it is imported from
// a directory where ata-validator resolves to this checkout.
//
//   node tests/test_build_nodes.mjs
import assert from 'node:assert'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
const ROOT = path.join(import.meta.dirname, '..')
const require = createRequire(import.meta.url)
process.env.ATA_NO_NATIVE = '1'
const { Validator } = require(ROOT)

const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ata-nodes-build-')))
try {
  // ata-validator, as a server's node_modules has it
  fs.mkdirSync(path.join(dir, 'node_modules'))
  fs.symlinkSync(ROOT, path.join(dir, 'node_modules', 'ata-validator'), 'dir')
  const S = {
    Product: { $schema: 'https://json-schema.org/draft/2020-12/schema', type: 'object', properties: { id: { type: 'integer', exclusiveMinimum: 0 }, name: { type: 'string', minLength: 1, maxLength: 64 }, ref: { type: 'string', format: 'email' }, tags: { type: 'array', items: { type: 'string' }, maxItems: 3 } }, required: ['id', 'name'], additionalProperties: false },
    'order-event': { oneOf: [{ type: 'object', properties: { type: { const: 'created' }, at: { type: 'string', format: 'date-time' } }, required: ['type', 'at'], additionalProperties: false }, { type: 'object', properties: { type: { const: 'removed' }, reason: { type: 'string' } }, required: ['type'], additionalProperties: false }] },
    Tree: { $defs: { n: { type: 'object', properties: { v: { type: 'number' }, kids: { type: 'array', items: { $ref: '#/$defs/n' } } }, required: ['v'] } }, $ref: '#/$defs/n' },
    Loose: { type: 'object', unevaluatedProperties: false, properties: { a: { type: 'string' } } },
  }
  fs.mkdirSync(path.join(dir, 'schemas'))
  for (const [n, s] of Object.entries(S)) fs.writeFileSync(path.join(dir, 'schemas', n + '.json'), JSON.stringify(s))
  const out = path.join(dir, 'validators.mjs')
  const r = spawnSync(process.execPath, [path.join(ROOT, 'bin/ata.js'), 'build', path.join(dir, 'schemas/*.json'), '--mode', 'nodes', '-o', out], { encoding: 'utf8', cwd: dir })
  assert.strictEqual(r.status, 0, r.stderr)
  assert.match(r.stdout, /4 schemas -> .*validators\.mjs .* 3 in the nodes form/)
  assert.match(r.stderr, /Loose\.json: on the Validator, not the nodes form: keyword unevaluatedProperties/)
  const text = fs.readFileSync(out, 'utf8')
  assert.ok(!/^export const /m.test(text), 'the kernel is inside, not exported')
  const M = await import(pathToFileURL(out).href)
  assert.deepStrictEqual(Object.keys(M).sort(), ['Loose', 'Product', 'Tree', 'order-event'])
  const DOCS = {
    Product: [{ id: 1, name: 'a' }, { id: 0, name: '', extra: 1 }, { id: 1, name: 'a', ref: 'x', tags: ['a', 1, 'b', 'c'] }, null, []],
    'order-event': [{ type: 'created', at: '2026-12-11T10:00:00Z' }, { type: 'removed' }, { type: 'removed', at: 'x' }, { type: 'x' }, {}],
    Tree: [{ v: 1, kids: [{ v: 2 }, { v: 'x', kids: [{}] }] }, { v: 1 }, {}, 3],
    Loose: [{ a: 'x' }, { a: 1, b: 2 }],
  }
  let n = 0
  for (const [name, docs] of Object.entries(DOCS)) {
    const ref = new Validator(S[name], { richErrors: false })
    for (const d of docs) {
      const want = ref.validate(structuredClone(d)); const got = M[name].validate(structuredClone(d))
      assert.strictEqual(got.valid, want.valid, `${name} ${JSON.stringify(d)}`)
      assert.deepStrictEqual(got.errors.map((e) => [e.instancePath, e.message]), want.errors.map((e) => [e.instancePath, e.message]), `${name} ${JSON.stringify(d)}`)
      assert.strictEqual(M[name].isValid(structuredClone(d)), want.valid)
      n++
    }
  }
  // An option the mode does not take is refused by name.
  const bad = spawnSync(process.execPath, [path.join(ROOT, 'bin/ata.js'), 'build', path.join(dir, 'schemas/*.json'), '--mode', 'nodes', '--one-pass'], { encoding: 'utf8', cwd: dir })
  assert.strictEqual(bad.status, 1)
  assert.match(bad.stderr, /takes -o, --use-defaults, --fast and --pattern-tables only \(got --one-pass\)/)
  // --fast: the same answers, a closed object's verdict in one walk of its keys.
  const outF = path.join(dir, 'validators-fast.mjs')
  const rf = spawnSync(process.execPath, [path.join(ROOT, 'bin/ata.js'), 'build', path.join(dir, 'schemas/*.json'), '--mode', 'nodes', '--fast', '-o', outF], { encoding: 'utf8', cwd: dir })
  assert.strictEqual(rf.status, 0, rf.stderr)
  const MF = await import(pathToFileURL(outF).href)
  for (const [name, docs] of Object.entries(DOCS)) {
    const ref = new Validator(S[name], { richErrors: false })
    for (const d of docs) { assert.strictEqual(MF[name].isValid(structuredClone(d)), ref.validate(structuredClone(d)).valid, `--fast ${name} ${JSON.stringify(d)}`); assert.deepStrictEqual(MF[name].validate(structuredClone(d)).errors.map((e) => e.message), ref.validate(structuredClone(d)).errors.map((e) => e.message)); n++ }
  }
  console.log(`ok: ata build --mode nodes writes one module of 4 schemas (3 in the nodes form, 1 on the Validator with its reason), with and without --fast, ${n} answers as the Validator gives them`)
} finally {
  fs.rmSync(dir, { recursive: true, force: true })
}
