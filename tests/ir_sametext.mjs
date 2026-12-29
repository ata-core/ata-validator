// Without the page options (only, fields, parse) the module writer writes the
// text an earlier tree writes: every suite group, six dialects, keywords and
// format assertion, five option sets, and five form schemas under
// `verdict: true`, the inlining forms of `only: 'isValid'` in none of them. Run by hand against a checkout of the
// earlier tree: node tests/ir_sametext.mjs <path to that tree>
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { specialize as now } from '../lib/ir/emit.mjs'
const base = process.argv[2]
if (!base) { console.log('usage: node tests/ir_sametext.mjs <earlier tree>'); process.exit(2) }
const { specialize: then } = await import(pathToFileURL(resolve(base, 'lib/ir/emit.mjs')).href)
const require = createRequire(import.meta.url)
const suite = require('./suite-loader.js')
const { METASCHEMAS } = require('../lib/metaschemas.js')
const { defaultsSource } = require('../lib/aot-build.js')
const SETS = [{}, { verdict: true }, { richErrors: false, useDefaults: false }, { richErrors: false, verdict: true, smallFormats: true, useDefaults: false }, { verdict: true, fillSource: defaultsSource }]
let texts = 0, differ = 0, refusedBoth = 0, refusedOne = 0
for (const dialect of Object.keys(suite.DIALECTS)) for (const [files, assertFormat] of [[suite.files(dialect), false], [['', 'optional'].flatMap((d) => suite.files(dialect, { dir: d, which: 'assertion' })), true]]) for (const { file, cases } of files) for (const g of cases) for (const o of SETS) {
  const opts = { assertFormat, schemas: suite.registry(g), metaschemas: METASCHEMAS, ...o }
  let a, b, ea = null, eb = null
  // A default is filled only under useDefaults: true since 2.0; the earlier
  // tree filled without the option, so this side asks for it where the set
  // does not say.
  try { a = now(g.schema, { useDefaults: true, ...opts }) } catch (e) { ea = e.message }
  try { b = then(g.schema, opts) } catch (e) { eb = e.message }
  if (ea !== null || eb !== null) { if (ea === eb) refusedBoth++; else { refusedOne++; if (refusedOne <= 5) console.log('REFUSAL DIFFERS', dialect, file, g.description, JSON.stringify(o), ea, '|', eb) } continue }
  texts++; if (a !== b) { differ++; if (differ <= 5) console.log('TEXT DIFFERS', dialect, file, g.description, JSON.stringify(o)) }
}
// Form schemas of the shapes a page's build writes with `verdict: true` (the
// build plugin's call): open and closed objects, required names, enums,
// bounds and the email format. With no `default` in them, the text is the
// earlier tree's with no option added on this side.
const s = (o = {}) => ({ type: 'string', ...o })
const FORMS = {
  login: { type: 'object', properties: { email: s({ minLength: 1, format: 'email' }), password: s({ minLength: 8 }) }, required: ['email', 'password'] },
  signup: { type: 'object', properties: { name: s({ minLength: 2, maxLength: 60 }), email: s({ format: 'email' }), password: s({ minLength: 8, maxLength: 72 }), age: { type: 'integer', minimum: 13, maximum: 120 }, terms: { const: true }, newsletter: { type: 'boolean' } }, required: ['name', 'email', 'password', 'age', 'terms'] },
  contact: { type: 'object', properties: { name: s({ minLength: 1, maxLength: 80 }), email: s({ format: 'email' }), topic: { enum: ['sales', 'support', 'billing', 'other'] }, message: s({ minLength: 10, maxLength: 2000 }), phone: s({ maxLength: 20 }) }, required: ['name', 'email', 'topic', 'message'] },
  address: { type: 'object', additionalProperties: false, properties: { fullName: s({ minLength: 1, maxLength: 80 }), line1: s({ minLength: 3, maxLength: 80 }), line2: s({ maxLength: 80 }), city: s({ minLength: 2, maxLength: 60 }), postalCode: s({ minLength: 3, maxLength: 10 }), country: { enum: ['TR', 'US', 'GB', 'DE', 'FR'] }, saveAddress: { type: 'boolean' } }, required: ['fullName', 'line1', 'city', 'postalCode', 'country'] },
  profile: { type: 'object', properties: { username: s({ minLength: 3, maxLength: 20 }), bio: s({ maxLength: 160 }), theme: { enum: ['light', 'dark', 'system'] }, notifications: { type: 'object', additionalProperties: false, properties: { email: { type: 'boolean' }, push: { type: 'boolean' } }, required: ['email', 'push'] } }, required: ['username', 'theme', 'notifications'] },
}
for (const [name, schema] of Object.entries(FORMS)) for (const o of [{ verdict: true }, { verdict: true, richErrors: false }, { verdict: true, richErrors: false, smallFormats: true }, { richErrors: false, smallFormats: true }]) {
  texts++
  if (now(schema, o) !== then(schema, o)) { differ++; console.log('TEXT DIFFERS', 'form', name, JSON.stringify(o)) }
}
console.log(`${texts} module texts, ${differ} differ; refused by both ${refusedBoth}, by one ${refusedOne}`)
if (differ || refusedOne) process.exit(1)
