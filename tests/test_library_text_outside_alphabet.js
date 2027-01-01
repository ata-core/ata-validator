'use strict'
// The alphabet that holds a schema's text while generated code is rewritten
// (lib/schema-text.js) is U+0080 to U+00FF and U+E000 to U+E0FF, and turning
// a text back reads every character of those blocks as a held one. A writer
// puts the library's own source into what it writes: helper functions by
// their text, and whole files in the error runtime. That source is never
// held, so it must have no character of those blocks, or the character comes
// out as another. This reads every packaged source file for one, and checks
// that the error runtime, which is only the library's files, is handed out
// without being turned back.
const assert = require('assert')
const fs = require('fs')
const path = require('path')

const root = path.join(__dirname, '..')
const pkg = require('../package.json')
const found = []
let files = 0
const walk = (p) => {
  let st
  try { st = fs.statSync(p) } catch { return }
  if (st.isDirectory()) { for (const e of fs.readdirSync(p)) walk(path.join(p, e)); return }
  if (!/\.(js|mjs|cjs)$/.test(p)) return
  files++
  const lines = fs.readFileSync(p, 'utf8').split('\n')
  for (let i = 0; i < lines.length; i++) if (/[\x80-\xff\uE000-\uE0FF]/.test(lines[i])) found.push(path.relative(root, p) + ':' + (i + 1))
}
for (const f of pkg.files) if (!f.startsWith('!')) walk(path.join(root, f))
assert.ok(files > 100, 'the packaged source files were not found')
assert.deepStrictEqual(found, [], 'a packaged source file holds a character U+0080 to U+00FF or U+E000 to U+E0FF; write it as an escape, or in ASCII in a comment')

// The error runtime's text is handed out as it is.
const er = require('../lib/error-runtime')
const aot = require('../lib/aot-impl')
const tail = '\n// \u00fc \u00a9 \u00a0 \u0080 \u00ff \ue000 \ue0c1'
const own = er.errorRuntimeSource
er.errorRuntimeSource = function () { return own.apply(this, arguments) + tail }
let asked = 0
try {
  for (const format of ['esm', 'cjs']) {
    for (const schemaMode of [false, true]) {
      for (const schemas of [undefined, [{ type: 'string', format: 'email' }]]) {
        const text = aot.errorRuntimeSource(format, schemas, schemaMode)
        assert.ok(text.endsWith(tail), `errorRuntimeSource(${format}, ${schemaMode}) changed a character of the runtime's own text`)
        asked++
      }
    }
  }
} finally { er.errorRuntimeSource = own }

console.log(`test_library_text_outside_alphabet: ${files} packaged source files hold no character of the alphabet's blocks; ${asked} error runtime texts handed out as written`)
