'use strict'

// A bundle has no slot without a validator. bundleStandalone() and
// bundleCompact() wrote `null` for a schema they could not compile: the build
// passed and the program that loaded the file threw a TypeError on its first
// call (issue #172). The build throws, and says which schema and why.
// Validator.bundle() keeps its null, which loadBundle() answers with a
// Validator of its own, and `onMissing: 'null'` asks the two for theirs.

const assert = require('node:assert')
const { spawnSync } = require('node:child_process')
const path = require('node:path')
const { Validator } = require('..')
const build = require('../build')

const root = path.join(__dirname, '..')
const good = { type: 'string' }
// The compiler declines this one: a $dynamicRef with no anchor to reach.
const bad = { type: 'object', unevaluatedProperties: { type: 'string' }, patternProperties: { '(?<!a)b': { $dynamicRef: '#x' } } }
assert.strictEqual(build.toStandaloneModule(new Validator(bad)), null, 'the schema this test relies on is still declined')

const load = (src) => { const m = { exports: {} }; new Function('module', 'exports', 'require', src)(m, m.exports, require); return m.exports }

for (const label of ['bundleStandalone', 'bundleCompact']) {
  for (const write of [build[label], Validator[label]]) {
    const fns = load(write([good, good]))
    assert.deepStrictEqual(fns.map((f) => [f('a').valid, f(1).valid]), [[true, false], [true, false]], label)
    for (const format of ['cjs', 'esm']) {
      assert.throws(() => write([good, bad], { format }), (e) => e.message.startsWith(`${label}: `) && e.message.includes('the schema at index 1:') && e.message.includes('does not support'), label)
    }
    assert.throws(() => write([{ ...bad, $id: 'urn:a' }, { ...good, $id: 'urn:g' }, { ...bad, $id: 'urn:b' }]), /schemas at index 0 \("urn:a"\), 2 \("urn:b"\):/, label)
    assert.throws(() => write(Array(12).fill(bad)), /8, 9 and 2 more:/, label)
    // Asked for by name, the place is null and every other validator is as it
    // would be alone, with ids, with shared helpers and under each option that
    // writes a wrapper of its own.
    const email = { type: 'object', properties: { e: { type: 'string', minLength: 2, pattern: '^a' } }, required: ['e'] }
    for (const list of [[bad, email, bad, email, bad], [bad, email, bad, email, bad].map((s, i) => ({ ...s, $id: 'urn:' + i }))]) for (const opts of [{}, { abortEarly: true }, { order: true }]) {
      if (opts.order && label === 'bundleCompact') continue
      const got = load(write(list, { ...opts, onMissing: 'null' }))
      assert.deepStrictEqual(got.map((f) => f === null), [true, false, true, false, true], label)
      const alone = load(write([email], opts))[0]
      for (const d of [{ e: 'ab' }, { e: 'b' }, {}, 1]) for (const f of [got[1], got[3]]) assert.deepStrictEqual(JSON.stringify(f(d)), JSON.stringify(alone(d)), label)
    }
    assert.deepStrictEqual(load(write([bad], { onMissing: 'null' })), [null], label)
  }
}
assert.strictEqual(load(Validator.bundle([bad]))[0], null)
assert.strictEqual(Validator.loadBundle(load(Validator.bundle([bad])), [bad])[0].validate({}).valid, true)

// Built where code generation from strings is blocked, and run there.
const run = (script) => spawnSync(process.execPath, ['--disallow-code-generation-from-strings', '-e', script], { cwd: root, encoding: 'utf8' })
for (const label of ['bundleStandalone', 'bundleCompact']) {
  const r = run(`require('./build').${label}([{ type: 'string' }])`)
  assert.notStrictEqual(r.status, 0, label)
  assert.match(r.stderr, new RegExp(`${label}: no validator could be generated for the schema at index 0: this process blocks code generation`))
  assert.match(run(`require('./build').${label}([{ type: 'string' }], { onMissing: 'null' })`).stderr, /this process blocks code generation/, 'the option is about a schema, not the process')
  const src = build[label]([good])
  const ok = run(`${src}\nif (!module.exports[0]('hello').valid || module.exports[0](1).valid) process.exit(3)`)
  assert.strictEqual(ok.status, 0, `${label}: the bundle runs where code generation is blocked: ${ok.stderr}`)
}
// The command line gives the same reason, and writes no file.
{
  const fs = require('node:fs')
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'ata-blocked-'))
  const file = path.join(dir, 's.json')
  fs.writeFileSync(file, '{"type":"string"}')
  const r = spawnSync(process.execPath, ['--disallow-code-generation-from-strings', path.join(root, 'bin/ata.js'), 'compile', file, '-o', path.join(dir, 'out.js')], { encoding: 'utf8' })
  assert.notStrictEqual(r.status, 0)
  assert.match(r.stderr + r.stdout, /this process blocks code generation from strings/)
  assert.ok(!fs.existsSync(path.join(dir, 'out.js')))
  const b = spawnSync(process.execPath, ['--disallow-code-generation-from-strings', path.join(root, 'bin/ata.js'), 'build', file], { encoding: 'utf8' })
  assert.strictEqual(b.status, 1)
  assert.match(b.stderr, /this process blocks code generation from strings/)
  assert.deepStrictEqual(fs.readdirSync(dir), ['s.json'])
  fs.rmSync(dir, { recursive: true })
}
console.log('ok: a bundle names the schemas it cannot compile')
