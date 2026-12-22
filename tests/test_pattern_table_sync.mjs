// The pattern-table runner has one text. ata-validator/kernels exports it
// (lib/kernels/pattern-table.mjs, generated from lib/pattern-table-runner.js
// by scripts/gen-kernels-cjs.js), and the modules `ata build` writes inline
// it from the same file; both copies hold the runner's text as written.
// And `patternTables: 'auto'` compares sizes the writers cannot measure
// (lib has no minifier): the constants it compares with, the minified bytes
// of the engine and of the runner, are held here against esbuild.
import assert from 'node:assert'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { transform, build } from 'esbuild'
const require = createRequire(import.meta.url)
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const runner = require('../lib/pattern-table-runner.js')
const PT = require('../lib/pattern-table.js')
const SR = require('../lib/safe-regex.js')
const aot = require('../lib/aot')
const gen = require('../scripts/gen-kernels-cjs.js')
const { Validator } = require('../index.js')

// One text: the kernels copy is the generated one, and it holds the runner.
const text = runner.runnerSource()
assert.ok(typeof text === 'string' && /patternTable/.test(text), 'runnerSource() is the runner\'s text')
const copy = gen.COPIES.find((c) => c.from === 'pattern-table-runner.js')
assert.ok(copy, 'scripts/gen-kernels-cjs.js does not write the runner')
const kernels = fs.readFileSync(gen.file(copy), 'utf8')
assert.strictEqual(kernels, gen.render(copy), 'lib/kernels/pattern-table.mjs differs from its source: run node scripts/gen-kernels-cjs.js')
assert.ok(kernels.includes(text), 'the kernels copy does not hold the runner\'s text')
const KERNELS = await import('../lib/kernels/index.mjs')
for (const name of copy.exports) assert.strictEqual(typeof KERNELS[name], 'function', `ata-validator/kernels does not export ${name}`)

// The copy `ata build` inlines is the same text.
const EMAIL_B = "^(?:[A-Za-z0-9_'+\\-]+\\.)*[A-Za-z0-9_'+\\-]*[A-Za-z0-9_+-]@(?:[A-Za-z0-9][A-Za-z0-9\\-]*\\.)+[A-Za-z]{2,}$"
const leaf = { type: 'string', pattern: EMAIL_B }
for (const [label, src] of [
  ['toStandaloneModule', aot.toStandaloneModule(new Validator(leaf), { format: 'cjs', patternTables: 'always' })],
  ['toStandaloneModule plainErrors', aot.toStandaloneModule(new Validator(leaf), { format: 'esm', plainErrors: true, source: false, patternTables: 'always' })],
  ['bundleStandalone', aot.bundleStandalone(Validator, [leaf], { format: 'cjs', patternTables: 'always' })],
  ['bundleCompact', aot.bundleCompact(Validator, [leaf], { format: 'cjs', patternTables: 'always' })],
]) assert.ok(src.includes(text), `${label}: the inlined runner is not the runner's text`)

// The constants `auto` compares with, within 1% of what esbuild writes: the
// runner's declaration and the engine as `ata build` embeds them, and what
// each adds to a bundled page from ata-validator/kernels.
const min = async (code) => (await transform(code, { minify: true, loader: 'js' })).code.length
const K = JSON.stringify(path.join(ROOT, 'lib', 'kernels', 'index.mjs'))
const page = async (code) => (await build({ stdin: { contents: code, resolveDir: ROOT, loader: 'js' }, bundle: true, minify: true, format: 'esm', platform: 'neutral', write: false, logLevel: 'error' })).outputFiles[0].contents.length
const base = await page(`import {isObj} from ${K}\nglobalThis.x=[isObj]`)
const sizes = PT.SIZES
const measured = {
  runner: await min(text),
  engine: await min(`const __ataSafeRe = (${SR.engineSource()})().compileSafe;`),
  runnerKernel: (await page(`import {isObj,patternTable} from ${K}\nglobalThis.x=[isObj,patternTable]`)) - base,
  engineKernel: (await page(`import {isObj,compileSafe} from ${K}\nglobalThis.x=[isObj,compileSafe]`)) - base,
}
for (const k of Object.keys(measured)) {
  assert.ok(Number.isInteger(sizes[k]), `lib/pattern-table.js SIZES has no ${k}`)
  const off = Math.abs(sizes[k] - measured[k]) / measured[k]
  assert.ok(off <= 0.01, `SIZES.${k} is ${sizes[k]}, esbuild writes ${measured[k]}: update lib/pattern-table.js`)
}
console.log(`test_pattern_table_sync: one runner text in the kernels and in ata build's modules; SIZES ${Object.keys(measured).map((k) => `${k} ${sizes[k]} (esbuild ${measured[k]})`).join(', ')}`)
