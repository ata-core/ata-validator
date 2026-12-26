'use strict'

// Where the process blocks code generation from strings, bundleStandalone() and
// bundleCompact() compiled nothing and wrote `null` for every schema: the build
// passed and the first call threw a TypeError (issue #172). The build throws.
// A schema the compiler does not support keeps its `null`, which callers look
// for, and a warning names it unless `onMissing: 'null'` says it is expected.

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

// What a call warns about, read where it is emitted.
const warned = (f) => {
  const { emitWarning } = process
  const out = []
  process.emitWarning = (text, how) => { out.push([text, how.code]) }
  try { return [f(), out] } finally { process.emitWarning = emitWarning }
}
const email = { type: 'object', properties: { e: { type: 'string', minLength: 2, pattern: '^a' }, m: { type: 'string', format: 'email' } }, required: ['e'] }
const mixed = [bad, email, bad, email, bad]
for (const label of ['bundleStandalone', 'bundleCompact']) {
  for (const write of [build[label], Validator[label]]) {
    const [src, none] = warned(() => write([good, good]))
    assert.deepStrictEqual(load(src).map((f) => [f('a').valid, f(1).valid]), [[true, false], [true, false]], label)
    assert.deepStrictEqual(none, [], label)
    for (const format of ['cjs', 'esm']) {
      const [text, out] = warned(() => write([good, bad], { format }))
      assert.strictEqual(out.length, 1, 'one warning a call')
      assert.strictEqual(out[0][1], 'ATA_BUNDLE_MISSING')
      assert.ok(out[0][0].startsWith(`${label}: `) && out[0][0].includes('the schema at index 1:') && out[0][0].includes('does not support it'), out[0][0])
      if (format === 'cjs') assert.deepStrictEqual(load(text).map((f) => f === null), [false, true])
    }
    assert.match(warned(() => write([{ ...bad, $id: 'urn:a' }, { ...good, $id: 'urn:g' }, { ...bad, $id: 'urn:b' }]))[1][0][0], /schemas at index 0 \("urn:a"\), 2 \("urn:b"\):/, label)
    assert.match(warned(() => write(Array(12).fill(bad)))[1][0][0], /8, 9 and 2 more:/, label)
    // Every other validator is as it would be alone, and the option changes
    // the warning, not the bundle.
    for (const list of [mixed, mixed.map((s, i) => ({ ...s, $id: 'urn:' + i }))]) for (const opts of [{}, { abortEarly: true }, { order: true }]) {
      if (opts.order && label === 'bundleCompact') continue
      const [text, quiet] = warned(() => write(list, { ...opts, onMissing: 'null' }))
      assert.deepStrictEqual(quiet, [], label)
      const [same, loud] = warned(() => write(list, opts))
      assert.strictEqual(same, text, label)
      assert.strictEqual(loud.length, 1, label)
      const got = load(text)
      assert.deepStrictEqual(got.map((f) => f === null), [true, false, true, false, true], label)
      const alone = load(write([email], opts))[0]
      for (const d of [{ e: 'ab' }, { e: 'ab', m: 'x' }, { e: 'b' }, {}, 1]) for (const f of [got[1], got[3]]) assert.strictEqual(JSON.stringify(f(d)), JSON.stringify(alone(d)), label)
    }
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
  const asked = run(`require('./build').${label}([{ type: 'string' }], { onMissing: 'null' })`)
  assert.match(asked.stderr, /this process blocks code generation/, 'the option is about a schema, not the process')
  const warns = spawnSync(process.execPath, ['-e', `require('./build').${label}([${JSON.stringify(bad)}])`], { cwd: root, encoding: 'utf8' })
  assert.strictEqual(warns.status, 0, warns.stderr)
  assert.match(warns.stderr, /\[ATA_BUNDLE_MISSING\]/)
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
