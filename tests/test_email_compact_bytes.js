'use strict'
// The length of the address expression a compact module carries, and the bytes
// of a module that asks for format: email alone. The dotted quad is written
// once in the expression; it was written three times, in 697 characters.
// tests/test_formats_small.js holds its answers. The ceilings are the sizes
// measured when they were set.
const assert = require('node:assert')
const path = require('node:path')
const { buildSync } = require('esbuild')

;(async () => {
  const { fmt_email_b_full: full } = await import('../lib/kernels/formats-small.mjs')
  const { specialize } = await import('../lib/ir/emit.mjs')
  const contents = specialize({ type: 'string', format: 'email' }, { prefer: 'size', only: 'isValid', richErrors: false })
  const page = buildSync({ stdin: { contents, resolveDir: path.join(__dirname, '..') }, bundle: true, minify: true, format: 'esm', platform: 'browser', target: 'esnext', write: false, logLevel: 'silent' }).outputFiles[0].contents.length
  assert.ok(String(full).length <= 489 && page <= 634, `the expression is ${String(full).length} characters (489), the module ${page} bytes (634)`)
  console.log(`ok: the compact email check, ${String(full).length} characters, ${page} bytes as a module`)
})().catch((e) => { console.error(e); process.exit(1) })
