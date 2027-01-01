// The bytes of three pages on ata-validator/v2, each bundled and
// minified by esbuild and gzipped at level 9: the entry alone, a login form
// with the one format it names and its errors read, and a page that takes any
// schema (every keyword and format, with the 2.0 Validator's errors). A budget is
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
// ata-validator/v2 (index.v2.small.mjs), the table core from
// 2.0.0-rc.2. Any schema: every keyword, with the errors of the 2.0 Validator
// (lax, branches, order). On 2.0.0-rc.1's entry the three pages were 10107,
// 11320 and 19320 bytes, its any-schema page with fewer keywords than this.
const ANY = ['pattern', 'deepEqual', 'more', 'unevaluated', 'dynamic', 'draft7', 'uniqueItems', 'patterns', 'lax', 'branches', 'order'].map((n) => `import { ${n} } from './lib/core/table/pieces/${n}.mjs'\n`).join('') + `import { formats } from './lib/core/table/pieces/formats.mjs'
import { uri } from './lib/features/uri.mjs'
Validator.use(pattern, deepEqual, more, unevaluated, dynamic, draft7, uniqueItems, patterns, lax, branches, order, formats, uri)
globalThis.V = Validator`
// +63, +60 and +65 for refusing bytes that are not UTF-8.
// +127, +130 and +165: the exact multipleOf rule in place of a quotient with a tolerance, which
// passed 8.75000000000001 for 0.25: a wrong accept, not a speed trade.
// +145, +150 and +340: the object walk answers a value whose schema is a type alone, and `required`
// asks only whose a declared name is; of the 340, 185 are the uniqueItems verdict, which stops at the
// first duplicate (tests/test_table_walk_shortcuts.mjs).
// +12, +13 and +21: a `$ref` fragment that does not decode is taken as written (tests/test_ref_fragment.js).
// 6170, 7426 and 20690: a format check's `why` is read where an error is written (the
// hostname check's, lib/features/formatHostname.js).
check('ata-validator/v2', "import { Validator } from './index.v2.small.mjs'", { entry: PAGES.entry, 'login form': PAGES['login form'], 'any schema': ANY }, { entry: 6170, 'login form': 7426, 'any schema': 20690 })
