// The bytes of three pages on the 2.0 browser entry, each bundled and
// minified by esbuild and gzipped at level 9: the entry alone, a login form
// with the one format it names and its errors read, and a page that takes any
// schema (every format, the linear pattern engine, uniqueItems). A budget is
// the size measured when it was set, so it only moves by an edit here.
import assert from 'node:assert'
import { createRequire } from 'node:module'
import { gzipSync } from 'node:zlib'
import { fileURLToPath } from 'node:url'
const { buildSync } = createRequire(import.meta.url)('esbuild')

const resolveDir = fileURLToPath(new URL('..', import.meta.url))
const gz = (contents) => gzipSync(buildSync({ stdin: { contents, resolveDir, sourcefile: 'page.mjs' }, bundle: true, minify: true, format: 'esm', platform: 'browser', target: 'esnext', write: false, logLevel: 'silent' }).outputFiles[0].contents, { level: 9 }).length
const LOGIN = { type: 'object', properties: { email: { type: 'string', minLength: 1, format: 'email' }, password: { type: 'string', minLength: 8 } }, required: ['email', 'password'] }
const PAGES = {
  entry: 'globalThis.V = Validator',
  'login form': `import { formatEmail } from './lib/features/formatEmail.mjs'
Validator.use(formatEmail)
const v = new Validator(${JSON.stringify(LOGIN)})
export const login = (d) => { const r = v.validate(d); return r.valid ? null : r.errors.map((e) => e.instancePath + ' ' + e.message) }`,
  'any schema': `import { formats } from './lib/features/formats.mjs'
import { uri } from './lib/features/uri.mjs'
import { patterns } from './lib/features/patterns.js'
import { uniqueItems } from './lib/features/uniqueItems.js'
Validator.use(formats, uri, uniqueItems, patterns)
globalThis.V = Validator`,
}
const check = (label, head, pages, budget) => {
  const out = []
  for (const [name, page] of Object.entries(pages)) {
    const n = gz(head + '\n' + page + '\n')
    assert.ok(n <= budget[name], `${label}, ${name}: ${n} bytes gzipped, over ${budget[name]}`)
    out.push(`${name} ${n}`)
  }
  console.log(`ok: ${label}, bytes gzipped: ${out.join(', ')}`)
}
check('the 2.0 browser entry', "import { Validator } from './index.v2.browser.mjs'", PAGES, { entry: 10107, 'login form': 11320, 'any schema': 19320 })
// The keyword-table core, which nothing public reaches yet, on the same pages.
// Any schema: every keyword, with the errors the entry that ships gives.
check('the table core', "import { Validator } from './lib/core/table/index.mjs'", {
  entry: PAGES.entry,
  'login form': PAGES['login form'],
  'any schema': ['pattern', 'deepEqual', 'more', 'unevaluated', 'dynamic', 'draft7', 'uniqueItems', 'patterns', 'lax', 'branches', 'order'].map((n) => `import { ${n} } from './lib/core/table/pieces/${n}.mjs'\n`).join('') + `import { formats } from './lib/core/table/pieces/formats.mjs'
import { uri } from './lib/features/uri.mjs'
Validator.use(pattern, deepEqual, more, unevaluated, dynamic, draft7, uniqueItems, patterns, lax, branches, order, formats, uri)
globalThis.V = Validator`,
}, { entry: 6327, 'login form': 7552, 'any schema': 19804 })
