'use strict'

// Both ESM entries export every public name the CommonJS entry does. They
// listed names by hand and fell behind: `import { toTypeScript } from
// 'ata-validator'` threw a SyntaxError under Node ESM, as did compile,
// parseJSON, toOutput, toRetryMessage and describeSchema, all of them in
// index.d.ts, and the browser entry had no defineSchema, which failed a Vite
// build that imported it.

const assert = require('assert')
const fs = require('fs')
const path = require('path')

const INTERNAL = new Set(['attachSuggestions'])
const cjs = Object.keys(require('..')).filter((k) => !INTERNAL.has(k))
// index.browser.mjs and index.edge.mjs export the tools one by one (see
// lib/tools.mjs) and are checked by importing them, below.
for (const file of ['index.mjs', 'index.node.mjs']) {
  const src = fs.readFileSync(path.join(__dirname, '..', file), 'utf8')
  // `export const { a, b } = mod`, `export const a = ...` and `export { a, b }`.
  const names = []
  for (const m of src.matchAll(/export (?:const )?\{([^}]*)\}/g)) names.push(...m[1].split(',').map((s) => s.trim()).filter(Boolean))
  for (const m of src.matchAll(/export const ([\w$]+)\s*=/g)) names.push(m[1])
  assert.deepStrictEqual(cjs.filter((k) => !names.includes(k)), [], `${file} does not export everything index.js does`)
}

;(async () => {
  for (const file of ['index.mjs', 'index.node.mjs', 'index.bundle.mjs', 'index.browser.mjs', 'index.edge.mjs']) {
    const esm = await import(`../${file}`)
    for (const k of cjs) assert.notStrictEqual(esm.default[k], undefined, `${file} default export lacks ${k}`)
    for (const k of cjs) assert.notStrictEqual(esm[k], undefined, `${file} ${k}`)
    // One module instance behind every entry, so a class check holds across them.
    assert.strictEqual(esm.Validator, require('..').Validator, `${file} loads a second copy of index.js`)
  }
  console.log(`ok: the five ESM entries export the ${cjs.length} public names of index.js`)
  // The subpath entries list their names by hand too. build.mjs lacked
  // compiledModuleFor, which 1.35.0 introduced for bundler plugins, and
  // schemaHash, which build.d.ts declares.
  const SUBPATH_INTERNAL = { compat: new Set(['attachDataFrames']) }
  let checked = 0
  for (const sub of ['build', 'compiled', 'aot', 'compat', 't', 'lite']) {
    const skip = SUBPATH_INTERNAL[sub] || new Set()
    const names = Object.keys(require(`../${sub}.js`)).filter((k) => k !== 'default' && !skip.has(k))
    const mod = await import(`../${sub}.mjs`)
    for (const k of names) assert.notStrictEqual(mod[k], undefined, `${sub}.mjs does not export ${k}`)
    checked += names.length
  }
  // The subpaths are reachable through the exports map, not only as files:
  // lite.js sat in the repository for months without an `exports` entry, so
  // `ata-validator/lite` could not be imported by anyone.
  for (const sub of ['build', 'compiled', 'compiled-verdict', 'aot', 'compat', 't', 'lite']) {
    // From 2.0 `ata-validator/lite` is the main entry under every condition
    // (lite.js stays in the package as a file).
    assert.strictEqual(require(`ata-validator/${sub}`), require(sub === 'lite' ? '../index.js' : `../${sub}.js`), `ata-validator/${sub} resolves through the exports map`)
    const mod = await import(`ata-validator/${sub}`)
    assert.ok(mod && typeof mod === 'object', `ata-validator/${sub} imports through the exports map`)
  }
  console.log(`ok: the six subpath ESM entries export the ${checked} names of their CommonJS entries`)
})().catch((e) => { console.error(e); process.exit(1) })
