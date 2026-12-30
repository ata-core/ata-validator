'use strict'

// A hostname rejected for want of IDNA2008 says which import it needs.
//
// On the browser and worker entries a `hostname` with hyphens in the third
// and fourth places of a label, which is every `xn--` label, is rejected
// where `ata-validator/idna` is not imported, valid or not (lib/formats.js
// hostname, lib/idna.browser.js). The message of that rejection, and of no
// other, ends with the import: the reason sits beside the hostname check a
// Validator registers (scripts/gen-group-copies.js HOST_WHY) and the table
// engine reads it as the check's `why` (lib/core/table/kw.mjs format).
//
// Held here on bundles esbuild writes for a page and for a worker: the bare
// root import, `ata-validator/v2` with the formatHostname piece, and
// `ata-validator/v2` with the formats group. Each bundle runs in a realm of
// its own, since IDNA2008 registers on the realm.
//   - without the import: the hint on such names, the plain message on every
//     other rejected name, keyword, instancePath, schemaPath, params and code
//     as before, the same answer from validate(), isValidObject() and
//     validateJSON(), and from errors read after eight unread rejections;
//   - with the import, before or after the first validator: no hint, and the
//     verdicts and messages of the Node Validator;
//   - a bundle without the hostname check holds none of the reason's text.

const assert = require('assert')
const path = require('path')
const vm = require('vm')
const { Validator: NodeValidator } = require('..')

let esbuild
try { esbuild = require('esbuild') } catch { console.log('skip: esbuild is not installed'); process.exit(0) }

const resolveDir = path.join(__dirname, '..')
const PLAIN = 'must match format "hostname"'
const HINT = PLAIN + ": an xn-- name needs import 'ata-validator/idna'"
const BUILDS = { browser: { platform: 'browser' }, workerd: { conditions: ['workerd', 'worker', 'browser'] } }
const bundle = (contents, o) => esbuild.buildSync({ stdin: { contents, resolveDir, sourcefile: 'page.mjs' }, bundle: true, minify: true, format: 'iife', write: false, logLevel: 'silent', ...o }).outputFiles[0].text
const realm = (code) => { const g = {}; vm.runInContext(code, vm.createContext(g)); return g }

// `late`: a function that registers IDNA2008 after the page has validated.
const PAGES = {
  'the root import': (idna) => `${idna === 'first' ? "import 'ata-validator/idna'\n" : ''}import { Validator } from 'ata-validator'\nglobalThis.V = Validator\n${idna === 'late' ? "globalThis.late = () => import('ata-validator/idna')\n" : ''}`,
  'ata-validator/v2 with formatHostname': (idna) => `${idna === 'first' ? "import 'ata-validator/idna'\n" : ''}import { Validator } from 'ata-validator/v2'\nimport { formatHostname } from 'ata-validator/features/formatHostname'\nimport { errorCode } from 'ata-validator/features/errorCode'\nglobalThis.V = Validator.use(formatHostname, errorCode)\n${idna === 'late' ? "globalThis.late = () => import('ata-validator/idna')\n" : ''}`,
  'ata-validator/v2 with the formats group': (idna) => `${idna === 'first' ? "import 'ata-validator/idna'\n" : ''}import { Validator } from 'ata-validator/v2'\nimport { formats } from 'ata-validator/features/formats'\nimport { errorCode } from 'ata-validator/features/errorCode'\nglobalThis.V = Validator.use(formats, errorCode)\n${idna === 'late' ? "globalThis.late = () => import('ata-validator/idna')\n" : ''}`,
}

// Names with hyphens in the third and fourth places of a label that are
// otherwise letters, digits and hyphens: rejected for want of IDNA2008.
const LABELS = ['xn--mnchen-3ya.de', 'ab--cd.example', 'xn--X', 'a.xn--bcher-kva.example', 'Xn--bcher-kva.example']
// Rejected for a reason of their own, with or without such a label.
const OTHER = ['-bad.example', 'a..b', 'a'.repeat(300), 'm\u00fcnchen.de', '', 'xn--a-.de', 'xn--a..b', '.xn--a', 'ab--cd.exa mple', 'xn--' + 'a'.repeat(64)]
const FINE = ['ok.example', 'a-b.example', 'a--b.example', 'abc--d.example']
const SCHEMA = { type: 'object', properties: { host: { type: 'string', format: 'hostname' } } }
const WANT = (message) => ({ keyword: 'format', instancePath: '/host', schemaPath: '#/properties/host/format', params: { format: 'hostname' }, message, code: 'ATA3010' })
const plainOf = (e) => ({ keyword: e.keyword, instancePath: e.instancePath, schemaPath: e.schemaPath, params: e.params, message: e.message, code: e.code })

// Compared as text: what a bundle hands back was made in its own realm.
const same = (got, want, what) => assert.strictEqual(JSON.stringify(got), JSON.stringify(want), what)
let checked = 0
for (const [build, o] of Object.entries(BUILDS)) {
  for (const [page, src] of Object.entries(PAGES)) {
    const at = `${build}, ${page}`
    // Without the import.
    {
      const code = bundle(src(), o)
      assert.ok(code.includes("needs import 'ata-validator/idna'"), `${at}: the bundle holds the reason`)
      const { V } = realm(code)
      const v = new V(SCHEMA)
      const ask = (name) => {
        const r = v.validate({ host: name })
        assert.strictEqual(v.isValidObject({ host: name }), r.valid, `${at}: isValidObject, ${JSON.stringify(name)}`)
        assert.strictEqual(v.isValidJSON(JSON.stringify({ host: name })), r.valid, `${at}: isValidJSON, ${JSON.stringify(name)}`)
        const j = v.validateJSON(JSON.stringify({ host: name }))
        assert.strictEqual(JSON.stringify([j.valid, j.valid ? [] : j.errors.map(plainOf)]), JSON.stringify([r.valid, r.valid ? [] : r.errors.map(plainOf)]), `${at}: validateJSON, ${JSON.stringify(name)}`)
        checked++
        return r
      }
      for (const name of LABELS) { const r = ask(name); assert.strictEqual(r.valid, false, `${at}: ${name}`); same(r.errors.map(plainOf), [WANT(HINT)], `${at}: ${name}`) }
      for (const name of OTHER) { const r = ask(name); assert.strictEqual(r.valid, false, `${at}: ${JSON.stringify(name)}`); same(r.errors.map(plainOf), [WANT(PLAIN)], `${at}: ${JSON.stringify(name)}`) }
      for (const name of FINE) assert.strictEqual(ask(name).valid, true, `${at}: ${name}`)
      // The email check reads its domain with the same function and has no reason of its own.
      // Where the page has it: the formatHostname page has no email check.
      if (!page.includes('formatHostname')) {
        const m = new V({ type: 'string', format: 'email' })
        for (const mail of ['a@xn--mnchen-3ya.de', 'a@ab--cd.example', 'a@-bad.example', 'a@']) { const r = m.validate(mail); assert.ok(r.valid || r.errors.every((e) => e.message === 'must match format "email"'), `${at}: the message of the email ${mail}`); checked++ }
      }
      // Errors read late: past eight unread rejections the entry only decides,
      // and collects when the list is read (lib/core/post.js).
      const w = new V(SCHEMA)
      for (let i = 0; i < 12; i++) w.validate({ host: LABELS[0] }).valid
      same(w.validate({ host: LABELS[0] }).errors.map(plainOf), [WANT(HINT)], `${at}: read late`)
      same(w.validate({ host: OTHER[0] }).errors.map(plainOf), [WANT(PLAIN)], `${at}: read late, another reason`)
      // Every error at once keeps the hint on the one it belongs to.
      const all = new V({ type: 'array', items: { type: 'string', format: 'hostname' } }).validate([LABELS[0], OTHER[0], FINE[0], LABELS[1]])
      same(all.errors.map((e) => [e.instancePath, e.message]), [['/0', HINT], ['/1', PLAIN], ['/3', HINT]], `${at}: a list of names`)
    }
    // With the import ahead of the Validator: Node's answers, never the hint.
    {
      const { V } = realm(bundle(src('first'), o))
      const v = new V(SCHEMA), n = new NodeValidator(SCHEMA, { richErrors: false })
      for (const name of [...LABELS, ...OTHER, ...FINE]) {
        const r = v.validate({ host: name }), want = n.validate({ host: name })
        assert.strictEqual(r.valid, want.valid, `${at}, idna first: ${JSON.stringify(name)}`)
        if (!r.valid) { same(r.errors.map(plainOf), [WANT(PLAIN)], `${at}, idna first: ${JSON.stringify(name)}`); assert.strictEqual(want.errors[0].message, PLAIN) }
        checked++
      }
      assert.strictEqual(v.validate({ host: 'xn--mnchen-3ya.de' }).valid, true, `${at}, idna first: a valid A-label`)
    }
  }
}

// The import after the first validator: the hint until it lands, none after,
// on the validator built before it and on one built after.
const late = (async () => {
  for (const [page, src] of Object.entries(PAGES)) {
    const code = bundle(src('late'), { ...BUILDS.browser, format: 'iife' })
    const g = realm(code)
    const v = new g.V(SCHEMA)
    same(v.validate({ host: 'xn--mnchen-3ya.de' }).errors.map(plainOf), [WANT(HINT)], `${page}: before the late import`)
    await g.late()
    for (const w of [v, new g.V(SCHEMA)]) {
      assert.strictEqual(w.validate({ host: 'xn--mnchen-3ya.de' }).valid, true, `${page}: after the late import`)
      same(w.validate({ host: 'xn--X' }).errors.map(plainOf), [WANT(PLAIN)], `${page}: an invalid A-label after the late import`)
      same(w.validate({ host: '-bad.example' }).errors.map(plainOf), [WANT(PLAIN)], `${page}: another reason after the late import`)
      checked += 3
    }
  }
})()

late.then(() => {
  // A page without the hostname check carries none of the reason: the email
  // piece shares the function and not its `why`.
  for (const [name, src] of [['ata-validator/v2 alone', "import { Validator } from 'ata-validator/v2'\nglobalThis.V = Validator"], ['ata-validator/v2 with formatEmail', "import { Validator } from 'ata-validator/v2'\nimport { formatEmail } from 'ata-validator/features/formatEmail'\nglobalThis.V = Validator.use(formatEmail)"]]) {
    assert.ok(!bundle(src, BUILDS.browser).includes('xn-- name'), `${name}: holds the reason`)
  }
  // The reason by itself, as the feature file a Node 2.0 Validator takes has
  // it: given only while IDNA2008 is not registered in the process, which a
  // Node entry does before its first check.
  const { formatHostname } = require('../lib/features/formatHostname.js')
  const why = formatHostname.checks.hostname.why
  for (const name of LABELS) assert.strictEqual(why(name, PLAIN), HINT, `the reason alone: ${JSON.stringify(name)}`)
  for (const name of OTHER) assert.strictEqual(why(name, PLAIN), PLAIN, `the reason alone: ${JSON.stringify(name)}`)
  require('../idna.js')
  for (const name of [...LABELS, ...OTHER]) assert.strictEqual(why(name, PLAIN), PLAIN, `the reason alone, IDNA2008 registered: ${JSON.stringify(name)}`)
  console.log(`ok: ${checked} answers on ${Object.keys(BUILDS).length} builds of ${Object.keys(PAGES).length} pages: a hostname rejected for want of IDNA2008 names the import, every other rejection and every answer with the import is as before`)
}).catch((e) => { console.error(e); process.exit(1) })
