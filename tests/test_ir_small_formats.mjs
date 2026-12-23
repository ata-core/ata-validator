// specialize(schema, { smallFormats: true }) names the smaller check of a
// format where lib/kernels/formats-small.mjs has one. The module has to
// answer as the Validator does, with the same errors, and a module written
// without the option has to stay as it was.
import assert from 'node:assert'
import { createRequire } from 'node:module'
import { specialize } from '../lib/ir/index.mjs'
const require = createRequire(import.meta.url)
const { Validator } = require('..')
const suite = require('./suite-loader.js')
const kernels = new URL('../lib/kernels/index.mjs', import.meta.url).href
const load = (src) => import('data:text/javascript,' + encodeURIComponent(src.replace(/(['"])ata-validator\/kernels\1/g, `'${kernels}'`)))

const SMALL = ['email', 'uri', 'uri-reference']
const extra = ['', 'a', 'a@b', 'a@b.co', '"quoted"@example.com', 'a@[IPv6:::1]', 'a@[1.2.3.4]', 'a..b@example.com', 'http://example.com', 'http://[::1]:80/x?y#z', 'http://exa mple.com', '//host/path', '../a/b', '#frag', 'a b', 'mailto:x@y.z', 'urn:isbn:0451450523', '%zz', 'http://a/%41']
let schemas = 0; let docs = 0; let refused = 0
for (const dialect of ['draft2020-12', 'draft2019-09', 'draft7']) {
  for (const format of SMALL) {
    for (const group of suite.formatCases(dialect, format)) {
      for (const richErrors of [true, false]) {
        const opts = { richErrors, assertFormat: true }
        const want = new Validator(group.schema, opts)
        const src = specialize(group.schema, { ...opts, smallFormats: true })
        const fn = 'fmt_' + format.replace(/-/g, '_')
        assert.ok(new RegExp('\\b' + fn + '_s\\b').test(src), `${format}: the module names ${fn}_s`)
        assert.ok(!new RegExp('\\b' + fn + '\\b(?!_s)').test(src.split('\n')[0]), `${format}: the module does not import ${fn}`)
        assert.ok(!specialize(group.schema, opts).includes(fn + '_s'), `${format}: without the option the module names the scanner`)
        const mod = await load(src)
        schemas++
        for (const d of [...group.tests.map((t) => t.data), ...extra]) {
          const w = want.validate(d)
          const r = mod.validate(d)
          assert.strictEqual(r.valid, w.valid, `${dialect} ${format} valid on ${JSON.stringify(d)}`)
          assert.strictEqual(mod.isValid(d), w.valid, `${dialect} ${format} isValid on ${JSON.stringify(d)}`)
          assert.deepStrictEqual(JSON.parse(JSON.stringify(r.errors)), JSON.parse(JSON.stringify(w.errors)), `${dialect} ${format} errors on ${JSON.stringify(d)}`)
          docs++; if (!w.valid) refused++
        }
      }
    }
  }
}
assert.ok(schemas >= 18, `only ${schemas} schemas were read; is tests/suite checked out?`)
assert.ok(refused > docs / 4, `only ${refused} of ${docs} documents were refused; is the format asserted?`)
console.log(`ok: modules with smallFormats answer as the Validator, ${schemas} modules, ${docs} documents, ${refused} refused`)

// A size-first module must count code points, including lone surrogates,
// and still require own properties on plain and non-plain objects.
for (const n of [1, 2, 8, 60, 255, 256, 257, 1024]) {
  const schema = { type: 'object', required: ['key'], properties: {
    key: { type: 'string', minLength: n, maxLength: n + 1 },
    other: { type: 'string', format: 'email' }
  } }
  const want = new Validator(schema)
  const src = specialize(schema, { only: 'isValid', prefer: 'size' })
  assert.ok(src.includes('fmt_email_b'))
  const { isValid } = await load(src)
  const docs = [null, {}, Object.create({ key: 'a'.repeat(n) }), { key: 2 }]
  for (const c of ['a', '\n', '\u2028', '\ud800', '\udc00', '𐀀']) {
    for (let i = n - 1; i <= n + 2; i++) docs.push({ key: c.repeat(i) })
  }
  docs.push(Object.defineProperty({}, 'key', { value: 'a'.repeat(n) }))
  const quick = await load(specialize(schema, { only: 'isValid' }))
  for (const d of docs) {
    const expected = want.validate(d).valid
    assert.equal(isValid(d), expected)
    assert.equal(quick.isValid(d), expected)
  }
}

// Measure the bundled code, including the imports a page actually keeps.
{
  const { build } = require('esbuild')
  const { gzipSync } = require('node:zlib')
  const schema = { type: 'object', properties: {
    email: { type: 'string', minLength: 1, format: 'email' },
    password: { type: 'string', minLength: 8 }
  }, required: ['email', 'password'] }
  for (const only of ['isValid', 'validate']) {
    const options = { only, richErrors: false, fields: ['instancePath', 'message'] }
    const bytes = async (opts) => {
      const contents = specialize(schema, { ...options, ...opts })
      const result = await build({ stdin: { contents, resolveDir: process.cwd() }, bundle: true, format: 'esm', minify: true, write: false })
      return gzipSync(result.outputFiles[0].contents).length
    }
    const compact = await bytes({ prefer: 'size' })
    const baseline = await bytes({ smallFormats: true })
    assert.ok(compact < baseline, `${only}: ${compact} gzip bytes against ${baseline}`)
  }
}

// A shortcut for short addresses must agree with the full scanner, and
// registering a custom format must bypass the shortcut as well as the scanner.
{
  const schema = { type: 'string', format: 'email' }
  const reference = new Validator(schema, { assertFormat: true })
  const docs = [...extra, 'a_b@9.a', 'a_b@9.1', 'A@b.C', 'a@b_c.d', 'a..b@c.d',
    'a@b.c\n', 'a@b.K', 'a@b.ſ', 'a@b.-c', null, 1, ['a@b.c']]
  for (const length of [59, 60, 61, 63, 64, 65]) {
    docs.push('a'.repeat(length) + '@b.c', 'a@' + 'b'.repeat(length) + '.c')
  }
  for (const smallFormats of [true, false]) {
    const options = { only: 'isValid', smallFormats, assertFormat: true }
    const { isValid } = await load(specialize(schema, options))
    for (const d of docs) assert.equal(isValid(d), reference.validate(d).valid, JSON.stringify(d))
    const formats = { email: s => s === 'custom' }
    const mod = await load(specialize(schema, { ...options, formats, holes: true }))
    mod.setFormats(formats)
    assert.equal(mod.isValid('a@b.c'), false)
    assert.equal(mod.isValid('custom'), true)
  }
}

// Direct required checks must still distinguish own and inherited fields.
{
  const required = ['sku', 'qty', 'constructor', 'hasOwnProperty', 'toString']
  const schema = { type: 'object', required, properties: { sku: { type: 'string', pattern: '^[A-Z]{3}-[0-9]{4}$' } } }
  const { isValid } = await load(specialize(schema, { only: 'isValid', prefer: 'size' }))
  const doc = { sku: 'ABC-1234', qty: 1, constructor: 0, hasOwnProperty: 0, toString: 0 }
  assert.ok(isValid(doc))
  assert.ok(isValid(Object.assign(Object.create(null), doc)))
  assert.ok(!isValid({ ...doc, sku: 'ABC-123' }))
  for (const key of required) {
    const inherited = Object.assign(Object.create(doc), doc)
    delete inherited[key]
    assert.ok(!isValid(inherited), key)
  }
}

// A compact verdict may join adjacent bounds but still counts Unicode code
// points, rejects inherited constants, and leaves custom email rules alone.
{
  const schema = { type: 'object', required: ['name', 'terms', 'region'], properties: {
    name: { type: 'string', minLength: 2, maxLength: 4 },
    terms: { const: true }, region: { enum: ['A', 'B'] }
  } }
  const want = new Validator(schema)
  const { isValid } = await load(specialize(schema, { only: 'isValid', prefer: 'size' }))
  for (const name of ['a','a\n','𐀀𐀀','𐀀𐀀𐀀𐀀','𐀀𐀀𐀀𐀀𐀀',null]) {
    const ok = { name, terms: true, region: 'B' }
    for (const d of [ok, { ...ok, terms: undefined }, { ...ok, region: undefined }, Object.assign(Object.create(ok), { name })]) {
      assert.equal(isValid(d), want.validate(d).valid)
    }
  }
  const email = { type: 'string', format: 'email', minLength: 1 }
  const custom = await load(specialize(email, { only: 'isValid', prefer: 'size', holes: true, formats: { email: () => true } }))
  custom.setFormats({ email: () => true })
  assert.equal(custom.isValid(''), false)
  assert.equal((await load(specialize(email, { only: 'isValid', assertFormat: false }))).isValid(''), false)
  const ordered = await load(specialize(email, { only: 'validate', richErrors: false, prefer: 'size' }))
  assert.deepEqual(ordered.validate('').errors.map(e => e.keyword), ['format','minLength'])
}

// A compact verdict writes a read into the test that follows it, and the email
// check into its one call. Each property is still read once, in the same
// order, whatever the read returns or throws, and a name or value of the
// schema that spells the module's own text is left as it is.
{
  const email = { type: 'string', format: 'email' }
  const schema = { type: 'object', required: ['terms', 'leaf', 'box', 'list'], properties: {
    terms: { const: true }, leaf: email, role: { enum: ['leaf', 'x75'] },
    box: { type: 'object', required: ['n'], properties: { n: { type: 'integer', minimum: 1 } } },
    list: { type: 'array', minItems: 1, items: { type: 'object', properties: { on: { type: 'boolean' } } } }
  } }
  const want = new Validator(schema)
  const one = specialize(schema, { only: 'isValid', prefer: 'size' })
  assert.ok(one.includes('fmt_email_b_full.test(') && !one.includes('import {fmt_email_b}'))
  const { isValid } = await load(one)
  const ok = { terms: true, leaf: 'a@b.c', role: 'x75', box: { n: 1 }, list: [{ on: true }, {}] }
  const reads = (doc, stop) => {
    const log = []
    const d = Object.defineProperties({}, Object.fromEntries(Object.keys(doc).map((k) => [k, { enumerable: true, get () { log.push(k); if (k === stop) throw new RangeError(k); return doc[k] } }])))
    try { log.push(isValid(d)) } catch (e) { log.push(e.message) }
    return log
  }
  assert.deepEqual(reads(ok), ['terms', 'leaf', 'role', 'box', 'list', true])
  assert.deepEqual(reads({ ...ok, terms: 1 }), ['terms', false])
  assert.deepEqual(reads(ok, 'box'), ['terms', 'leaf', 'role', 'box', 'box'])
  for (const d of [ok, { ...ok, role: 'leaf' }, { ...ok, role: 'x' }, { ...ok, role: undefined }, { ...ok, leaf: 'a@' }, { ...ok, box: [] }, { ...ok, box: null }, { ...ok, box: { n: 1.5 } }, { ...ok, list: {} }, { ...ok, list: [null] }, { ...ok, list: [[]] }, Object.create(ok), [], null, 0]) assert.equal(isValid(d), want.validate(d).valid, JSON.stringify(d))
  const two = specialize({ type: 'object', properties: { a: email, b: email } }, { only: 'isValid', prefer: 'size' })
  assert.ok(two.includes('import {fmt_email_b}'), 'two calls share one function')
  const named = await load(specialize({ type: 'object', properties: { a: email, b: { enum: ['fmt_email_b(leaf)'] } } }, { only: 'isValid', prefer: 'size' }))
  assert.equal(named.isValid({ a: 'a@b.c', b: 'fmt_email_b(leaf)' }), true)
  assert.equal(named.isValid({ a: 'a@', b: 'fmt_email_b(leaf)' }), false)
}
