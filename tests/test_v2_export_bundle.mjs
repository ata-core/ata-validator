// ata-validator/v2 in a bundle for Node is the 2.0 entry a page gets: the
// same files of the package, the same bytes as the browser bundle of the root
// import, and it runs from a directory where Node finds no node_modules. The
// export is an export-map entry to the files the browser, workerd and
// edge-light conditions name, so anything else here means the map changed.
//
// Paths are built from URLs and handed to import() as file URLs, as Windows
// needs.

import assert from 'node:assert'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const require = createRequire(import.meta.url)
let esbuild
try { esbuild = require('esbuild') } catch { console.log('skip: esbuild is not installed'); process.exit(0) }

const S = "{ type: 'object', properties: { a: { type: 'integer' } }, required: ['a'] }"
const PROGRAM = (spec) => `import { Validator } from ${JSON.stringify(spec)}\nconst v = new Validator(${S})\nconsole.log(JSON.stringify([v.validate({ a: 1 }).valid, v.validate({ a: 'x' }).valid]))\n`
const build = (code, opts) => esbuild.buildSync({ stdin: { contents: code, resolveDir: ROOT, sourcefile: 'in.mjs' }, bundle: true, minify: true, format: 'esm', write: false, metafile: true, logLevel: 'silent', ...opts })
const files = (r) => Object.entries(Object.values(r.metafile.outputs)[0].inputs).filter(([, v]) => v.bytesInOutput > 0).map(([k]) => k.split(path.sep).join('/')).filter((k) => k !== 'in.mjs').sort()
const gz = (r) => zlib.gzipSync(r.outputFiles[0].contents, { level: 9 }).length

const node = build(PROGRAM('ata-validator/v2'), { platform: 'node' })
const page = build(PROGRAM('ata-validator'), { platform: 'browser' })

// The 2.0 entry's files: the web engine, its pattern test and the Validator
// over them. Nothing of the Node entry (index.js, index.bundle.mjs, the code
// generators), which is what `import { Validator } from 'ata-validator'`
// gives a bundle for Node.
const ENTRY = ['lib/core/table/engine.mjs', 'lib/core/table/entry.mjs', 'lib/core/table/kw.mjs', 'lib/core/table/table.mjs']
assert.deepStrictEqual(files(node), ENTRY, 'ata-validator/v2 in a bundle for Node reads the 2.0 entry and nothing else')
assert.deepStrictEqual(files(page), ENTRY)
assert.ok(Object.keys(node.metafile.inputs).some((k) => /index\.v2\.browser\.mjs$/.test(k)), 'through index.v2.browser.mjs')

// The same bytes as the page. The budget is the browser entry's
// (tests/test_edge_entry.js holds the root import at under 10,110 bytes with
// a program that only names the class; this one builds a validator and calls
// it, 10,159 measured on 2.0.0-rc.0 with this export, esbuild 0.28.2; the
// export of defineSchema beside it left that figure where it was; 10,157
// measured on the 2.0.0-rc.1 tree, with the numeric keywords applied to
// every number, finite or not; 10,160 with the name of the url format).
const size = gz(node)
assert.strictEqual(size, gz(page), `ata-validator/v2 for Node and the root import for a browser are one size (${size} and ${gz(page)})`)
const BUDGET = 10160
assert.ok(size <= BUDGET, `ata-validator/v2 bundled for Node is ${size} bytes gzipped, over its ${BUDGET} byte budget`)

// Run where Node finds no node_modules: the bundle carries all it needs.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ata-v2-export-'))
try {
  const f = path.join(dir, 'main.mjs')
  fs.writeFileSync(f, node.outputFiles[0].contents)
  const out = execFileSync(process.execPath, [f], { cwd: dir, encoding: 'utf8' }).trim()
  assert.strictEqual(out, '[true,false]')
} finally { fs.rmSync(dir, { recursive: true, force: true }) }

// The require form in a bundle for Node: index.v2.browser.js and the same engine.
const req = esbuild.buildSync({ stdin: { contents: `const { Validator } = require('ata-validator/v2')\nglobalThis.V = Validator\n`, resolveDir: ROOT, sourcefile: 'in.cjs' }, bundle: true, minify: true, format: 'cjs', platform: 'node', write: false, metafile: true, logLevel: 'silent' })
assert.deepStrictEqual(Object.keys(req.metafile.inputs).filter((k) => k !== 'in.cjs').map((k) => k.split(path.sep).join('/')).sort(), ['index.v2.browser.js', ...ENTRY].sort())

// defineSchema costs an importing page nothing.
// The same program with the schema written through defineSchema: the page
// carries a one-line function and its call, a few bytes at most.
const both = build(PROGRAM('ata-validator/v2').replace('import { Validator }', 'import { Validator, defineSchema }').replace(`new Validator(${S})`, `new Validator(defineSchema(${S}))`), { platform: 'node' })
const used = gz(both) - size
assert.ok(used >= 0 && used <= 16, `defineSchema called once adds ${used} bytes`)

console.log(`ok: ata-validator/v2 bundled for Node is the 2.0 entry's ${ENTRY.length} files, ${size} bytes gzipped as in a browser bundle (budget ${BUDGET}), runs with no node_modules in reach, and a call of defineSchema adds ${used}`)
