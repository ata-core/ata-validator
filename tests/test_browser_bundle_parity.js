'use strict'

// The package as a bundler builds it for a page or a worker answers as Node
// does. Two bugs lived only in bundles, where every other test misses them:
// `import 'ata-validator/idna'` was tree-shaken away (#109) and
// `require('ata-validator')` threw "process is not defined" in a page (#110).
// This bundles the main entry with esbuild for the browser (ESM and require,
// with and without the idna import) and for workerd, runs each bundle in a
// context with browser globals only, and compares verdicts and error fields
// with Node's Validator on the official suite, rich errors and plain.
//
// From 2.0 those conditions resolve the 2.0 entry (index.v2.browser.mjs and
// its require form, under the worker conditions too): the Validator on the
// table core from 2.0.0-rc.2, where the rich error fields, the json-schema.org
// meta-schemas, the Validator's anyOf/oneOf details and order of errors, and
// every piece only some schemas need are pieces a page registers by their
// import form. The bundles here register all of them, lax among them (a
// reference that names nothing fails in place, as Node has it), and then every
// group must agree with Node. The bundles by require() register nothing, since
// the require() form of those features is the verdict core's, which the table
// core refuses by name: like the last bundle, which imports and registers
// nothing, their errors must carry the fields of `richErrors: false`, and what
// they lack must be refused by name, never answered without it.
//
// The root import (`ata-validator` under these conditions) registers what
// most pages need and leaves out richErrors, metaschemas, coerceTypes,
// removeAdditional, verbose, errorMessages, IDNA2008 and the formats outside
// the thirteen it has a piece for (the `formats` and `uri` groups: json-pointer,
// relative-json-pointer, uri-template, iri, iri-reference and the idn formats). With those imported
// from their public entries and registered it must agree with Node in every
// group, no group excused. Alone, by import and by require(), its verdicts are
// Node's, each error has Node's code beside the fields of `richErrors: false`
// in Node's order, the errors of an anyOf or oneOf's closest branch among
// them, a reference to a json-schema.org meta-schema and the formats without a
// piece are refused by name, and the options of a piece left out are refused
// by name.
//
// What differs is documented and goes one way only. Without the idna import
// no bundle carries IDNA2008: a schema that asserts `idn-hostname` or
// `idn-email` is refused by name, and `hostname` rejects a name with an
// `xn--` label it cannot verify, where Node accepts the valid ones
// (lib/idna.browser.js, lib/need-idna.js). Those groups are counted, must be
// in the files of those formats, and never hold a value the bundle accepts
// and Node rejects.

const assert = require('assert')
const path = require('path')
const fs = require('fs')
const os = require('os')
const vm = require('vm')
const esbuild = require('esbuild')
const { Validator } = require('..')
const suite = require('./suite-loader')

const root = path.join(__dirname, '..')
const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ata-bundle-parity-')))
fs.mkdirSync(path.join(dir, 'node_modules'))
fs.symlinkSync(root, path.join(dir, 'node_modules', 'ata-validator'), 'junction')

const RICH = ['code', 'keyword', 'instancePath', 'schemaPath', 'params', 'message', 'expected', 'received', 'detail', 'suggestion', 'related', 'rank', 'docUrl']
const PLAIN = ['keyword', 'instancePath', 'schemaPath', 'params', 'message']
const NAMES = ['richErrors', 'metaschemas', 'formats', 'uri', 'patterns', 'uniqueItems', 'defaults', 'draft7', 'pattern', 'deepEqual', 'more', 'unevaluated', 'dynamic', 'resources', 'branches', 'order', 'lax']
const USE = NAMES.map((n) => `import { ${n} } from 'ata-validator/features/${n}'\n`).join('') + `Validator.use(${NAMES.join(', ')})\n`
const ESM = (pre, use = USE, from = 'ata-validator/v2') => `${pre}import { Validator } from '${from}'\n${use}globalThis.__ata = { Validator }\n`
const CJS_OF = (from) => `const { Validator } = require('${from}')\nglobalThis.__ata = { Validator }\n`
const CJS = CJS_OF('ata-validator/v2')
// `formats` and `uri` are the groups that hold the formats outside the
// thirteen the root has a piece for.
const ROOT_NAMES = ['richErrors', 'metaschemas', 'coerceTypes', 'removeAdditional', 'verbose', 'errorMessages', 'formats', 'uri']
const ROOT_USE = ROOT_NAMES.map((n) => `import { ${n} } from 'ata-validator/features/${n}'\n`).join('') + `Validator.use(${ROOT_NAMES.join(', ')})\n`
const CODE = ['code', 'keyword', 'instancePath', 'schemaPath', 'params', 'message']
// The formats the root alone has no piece for, by the suite file that asserts
// each, and the refusal a schema that names one gets. The idn formats need
// IDNA2008 as well, and are asked for the group first.
const ROOT_FORMATS = { 'format-json-pointer.json': ['json-pointer', 'formats'], 'format-relative-json-pointer.json': ['relative-json-pointer', 'formats'], 'format-uri-template.json': ['uri-template', 'formats'], 'format-iri.json': ['iri', 'uri'], 'format-iri-reference.json': ['iri-reference', 'uri'], 'format-idn-hostname.json': ['idn-hostname', 'formats'], 'format-idn-email.json': ['idn-email', 'formats'] }
const WORKERD = { platform: 'neutral', conditions: ['workerd', 'worker', 'browser'], mainFields: ['browser', 'module', 'main'] }
const CONFIGS = [
  // The root import with the pieces it leaves out: Node's answers, no group excused.
  { name: 'browser, the root import with its pieces', src: ESM("import 'ata-validator/idna'\n", ROOT_USE, 'ata-validator'), root: true, idna: true, opts: { platform: 'browser' } },
  { name: 'workerd, the root import with its pieces', src: ESM("import 'ata-validator/idna'\n", ROOT_USE, 'ata-validator'), root: true, idna: true, opts: WORKERD },
  // The root import alone.
  { name: 'browser, the root import', src: ESM('', '', 'ata-validator'), root: true, alone: true, idna: false, opts: { platform: 'browser' } },
  { name: 'browser, the root require', src: CJS_OF('ata-validator'), root: true, alone: true, cjs: true, idna: false, opts: { platform: 'browser' } },
  { name: 'workerd, the root import', src: ESM('', '', 'ata-validator'), root: true, alone: true, idna: false, opts: WORKERD },
  { name: 'workerd, the root require', src: CJS_OF('ata-validator'), root: true, alone: true, cjs: true, idna: false, opts: WORKERD },
  { name: 'browser, import', src: ESM(''), idna: false, opts: { platform: 'browser' } },
  { name: 'browser, import with idna', src: ESM("import 'ata-validator/idna'\n"), idna: true, opts: { platform: 'browser' } },
  { name: 'browser, require, no feature registered', src: CJS, cjs: true, idna: false, bare: true, opts: { platform: 'browser' } },
  { name: 'workerd, import', src: ESM(''), idna: false, opts: WORKERD },
  { name: 'workerd, import with idna', src: ESM("import 'ata-validator/idna'\n"), idna: true, opts: WORKERD },
  { name: 'workerd, platform unset as wrangler builds, import', src: ESM(''), idna: false, opts: { conditions: ['workerd', 'worker', 'browser'] } },
  { name: 'workerd, require, no feature registered', src: CJS, cjs: true, idna: false, bare: true, opts: WORKERD },
  { name: 'browser, import, no feature registered', src: ESM('', ''), idna: false, bare: true, opts: { platform: 'browser' } },
]

// The required cases and the format assertion cases. Cases that refer to an
// external document are left out: no registry goes into the bundle.
const groups = []
for (const dialect of ['draft2020-12', 'draft7']) {
  for (const sel of [{ which: 'all' }, { dir: 'optional', which: 'assertion' }]) {
    for (const g of suite.cases(dialect, sel)) {
      if (g.externalSchemas || JSON.stringify(g.schema).includes('localhost:1234')) continue
      groups.push({ label: `${dialect}/${g.file}: ${g.description}`, file: g.file, schema: g.schema, docs: g.tests.map((t) => t.data) })
    }
  }
}

const RUN = `globalThis.__run = function (schemaJ, docsJ, fieldsJ, optsJ) {
  const schema = JSON.parse(schemaJ), docs = JSON.parse(docsJ), F = JSON.parse(fieldsJ), opts = JSON.parse(optsJ)
  const pick = (e) => F.map((k) => e[k]).concat([Array.isArray(e.branchErrors) ? e.branchErrors.map(pick) : null])
  let v; try { v = new __ata.Validator(schema, opts) } catch (e) { return 'ctor' }
  return JSON.stringify(docs.map((d) => { try { const r = v.validate(d); return [r.valid, v.isValidObject(JSON.parse(JSON.stringify(d))), r.valid ? null : r.errors.map(pick)] } catch (e) { return ['threw', String(e && e.message)] } }))
}`
function inNode (schema, docs, F, opts) {
  const pick = (e) => F.map((k) => e[k]).concat([Array.isArray(e.branchErrors) ? e.branchErrors.map(pick) : null])
  let v; try { v = new Validator(schema, opts) } catch (e) { return 'ctor' }
  return JSON.stringify(docs.map((d) => { try { const r = v.validate(structuredClone(d)); return [r.valid, v.isValidObject(structuredClone(d)), r.valid ? null : r.errors.map(pick)] } catch (e) { return ['threw', String(e && e.message)] } }))
}

;(async () => {
  try {
    for (const c of CONFIGS) {
      const result = esbuild.buildSync({
        stdin: { contents: c.src, resolveDir: dir, sourcefile: c.cjs ? 'entry.cjs' : 'entry.mjs' },
        bundle: true, format: 'iife', write: false, metafile: true, logLevel: 'silent', ...c.opts,
      })
      assert.strictEqual(result.errors.length, 0, c.name + ': bundles')
      const dropped = result.warnings.filter((w) => /side effects|ignor|resolve/i.test(w.text))
      assert.deepStrictEqual(dropped.map((w) => w.text), [], c.name + ': no import dropped or left unresolved')

      const thrown = []
      const g = {
        console, queueMicrotask, structuredClone, TextEncoder, TextDecoder, URL, WeakRef,
        setTimeout: (fn, ms) => setTimeout(() => { try { fn() } catch (e) { thrown.push(e) } }, ms),
        clearTimeout,
      }
      g.self = g
      const ctx = vm.createContext(g)
      vm.runInContext(result.outputFiles[0].text, ctx)
      vm.runInContext(RUN, ctx)
      const which = Object.keys(result.metafile.inputs).filter((k) => /index\.[\w.]+\.m?js$/.test(k)).map((k) => path.basename(k))
      assert.deepStrictEqual(which.filter((f) => f !== 'idna.js' && f !== 'idna.mjs'), [`index.v2.${c.root ? 'browser' : 'small'}.${c.cjs ? 'js' : 'mjs'}`], c.name + ': the entry the condition names')

      let compared = 0
      const hostnameOnly = new Set()
      const idnRefused = new Set()
      const differ = []
      const refused = new Map()
      const shape = new Set()
      // With nothing registered the default errors are the plain ones, and
      // asking for the rich ones is refused.
      // Both fill defaults only under `useDefaults: true`. The bundles that
      // register the defaults feature ask for it on both sides, so filling
      // stays compared; the bare bundle has no defaults feature and asks for
      // none.
      const formatRefused = new Set()
      const MODES = c.alone ? [[CODE, { useDefaults: true }, { useDefaults: true }], [PLAIN, { richErrors: false, useDefaults: true }, { richErrors: false, useDefaults: true }]] : c.bare ? [[PLAIN, {}, { richErrors: false }], [PLAIN, { richErrors: false }, { richErrors: false }]] : [[RICH, { useDefaults: true }, { useDefaults: true }], [PLAIN, { richErrors: false, useDefaults: true }, { richErrors: false, useDefaults: true }]]
      for (const [F, opts, nodeOpts] of MODES) {
        for (const grp of groups) {
          const want = inNode(grp.schema, grp.docs, F, nodeOpts)
          if (want === 'ctor') continue
          compared++
          const got = ctx.__run(JSON.stringify(grp.schema), JSON.stringify(grp.docs), JSON.stringify(F), JSON.stringify(opts))
          if (got === want) continue
          // A schema the bare entry refuses throws the same refusal on every call.
          const rows = got === 'ctor' ? [] : JSON.parse(got)
          // The root alone: a group of a format it has no piece for is refused
          // with that format's message and no other, and counted by format.
          if (c.alone && ROOT_FORMATS[grp.file] && rows.length > 0 && rows.every((r) => r[0] === 'threw' && r[1] === `ata2: format ${ROOT_FORMATS[grp.file][0]} needs 'ata-validator/features/${ROOT_FORMATS[grp.file][1]}'`)) { (/^format-idn-/.test(grp.file) ? idnRefused : formatRefused).add(grp.label); continue }
          if ((c.bare || (c.alone && !ROOT_FORMATS[grp.file])) && rows.length > 0 && rows.every((r) => r[0] === 'threw' && r[1] === rows[0][1] && r[1].startsWith('ata2: '))) { refused.set(rows[0][1], (refused.get(rows[0][1]) || 0) + 1); continue }
          // Excused only as a different answer: a bundle that failed to build
          // the validator or threw on a document is never a documented difference.
          const answered = got !== 'ctor' && JSON.parse(got).every((r) => r[0] !== 'threw')
          const idn = /^format-idn-(hostname|email)\.json$/.exec(grp.file)
          if (!c.idna && idn && rows.length > 0 && rows.every((r) => r[0] === 'threw' && r[1] === "ata2: format idn-" + idn[1] + " needs 'ata-validator/idna'")) { idnRefused.add(grp.label); continue }
          // Without branches and order (a bare bundle) the verdicts are Node's,
          // and a rejection's errors are those of the table core alone: anyOf
          // and oneOf report themselves without the branches' details, and
          // the errors come in the engine's order. Each still has the plain
          // fields and no more.
          if (c.bare && answered) {
            const w = JSON.parse(want)
            if (rows.every((r, i) => r[0] === w[i][0] && r[1] === w[i][1] && (r[0] ? r[2] === null : Array.isArray(r[2]) && r[2].length > 0 && r[2].every((e) => e.length === F.length + 1)))) { shape.add(grp.label); continue }
          }
          // `hostname`: only a value Node accepts and the bundle rejects.
          if (answered && !c.idna && grp.file === 'format-hostname.json') {
            const w = JSON.parse(want)
            if (rows.every((r, i) => (r[0] === w[i][0] && r[1] === w[i][1]) || (w[i][0] === true && w[i][1] === true && r[0] === false && r[1] === false))) { hostnameOnly.add(grp.label); continue }
          }
          differ.push(grp.label)
        }
      }
      await new Promise((r) => setTimeout(r, 20))
      assert.deepStrictEqual(thrown.map((e) => String(e && e.message)), [], c.name + ': no timer threw')
      assert.deepStrictEqual(differ, [], c.name + ': answers as Node does')
      if (c.idna) assert.strictEqual(hostnameOnly.size + idnRefused.size, 0)
      else if (!c.bare) assert.ok(idnRefused.size > 0 && hostnameOnly.size > 0, c.name + ': the idn groups are refused and the xn-- names rejected')
      if (c.alone) {
        // Every file of a format the root has no piece for was refused, in both modes.
        for (const f of Object.keys(ROOT_FORMATS)) { const all = groups.filter((g) => g.file === f).map((g) => g.label); assert.ok(all.length > 0, f); for (const l of all) assert.ok(formatRefused.has(l) || idnRefused.has(l), `${c.name}: ${l} is refused by name`) }
        // Nothing but a reference to a meta-schema is refused beside those formats.
        assert.deepStrictEqual([...refused.keys()].filter((m) => !/^ata2: \$ref \S*json-schema\.org\S* needs 'ata-validator\/features\/metaschemas'$/.test(m)), [], c.name + ': nothing but a missing piece is refused')
        const ask = (src) => vm.runInContext(`(() => { try { ${src}; return "answered" } catch (e) { return e.message } })()`, ctx)
        for (const n of ['richErrors', 'verbose', 'coerceTypes', 'removeAdditional']) assert.strictEqual(ask(`new __ata.Validator({ type: "string" }, { ${n}: true }).validate(1)`), `ata2: option ${n} needs 'ata-validator/features/${n}'`)
        assert.strictEqual(ask('new __ata.Validator({ $ref: "https://json-schema.org/draft/2020-12/schema" }).validate({})'), "ata2: $ref https://json-schema.org/draft/2020-12/schema needs 'ata-validator/features/metaschemas'")
        assert.strictEqual(ask('new __ata.Validator({ type: "string", errorMessage: "x" }).validate(1)'), "ata2: errorMessage needs 'ata-validator/features/errorMessages'")
        assert.strictEqual(ask('new __ata.Validator({ pattern: "^(a+)+$", format: "duration", uniqueItems: true }).validate("a")'), 'answered')
        for (const [f, piece] of Object.values(ROOT_FORMATS)) assert.strictEqual(ask(`new __ata.Validator({ format: "${f}" }).validate("x")`), `ata2: format ${f} needs 'ata-validator/features/${piece}'`)
        for (const f of ['date', 'date-time', 'time', 'duration', 'email', 'hostname', 'ipv4', 'ipv6', 'uri', 'uri-reference', 'regex', 'uuid', 'url']) assert.strictEqual(ask(`new __ata.Validator({ format: "${f}" }).validate("x y")`), 'answered', f)
        const n = [...refused.values()].reduce((a, b) => a + b, 0)
        console.log(`ok: ${c.name}: ${compared - n} group runs give Node's verdicts and Node's errors with their code and the fields of richErrors: false at every depth, ${n} refused for a meta-schema, ${idnRefused.size} idn-hostname and idn-email groups and ${formatRefused.size} groups of the five other formats without a piece refused by name, ${hostnameOnly.size} hostname groups whose xn-- names are rejected; a reference to a meta-schema, richErrors, verbose, coerceTypes, removeAdditional and errorMessage refused by name`)
        continue
      }
      if (c.bare) {
        // Each refusal names the piece the schema needs, the address a page
        // imports it from.
        const PIECE = /^ata2: [^]+ needs 'ata-validator\/(?:features\/\w+|idna)'$/
        assert.deepStrictEqual([...refused.keys()].filter((m) => !PIECE.test(m)), [], c.name + ': nothing but a missing piece is refused')
        for (const [what, piece] of [['format duration', 'formats'], ['format idn-hostname', 'formats'], ['format uri-reference', 'uri'], ['uniqueItems', 'uniqueItems']]) assert.ok([...refused.keys()].some((m) => m === `ata2: ${what} needs 'ata-validator/features/${piece}'`), c.name + ': a schema that needs ' + what + ' is refused')
        const ask = (src) => vm.runInContext(`(() => { try { ${src}; return "answered" } catch (e) { return e.message } })()`, ctx)
        assert.strictEqual(ask('new __ata.Validator({ $ref: "https://json-schema.org/draft/2020-12/schema" }).validate({})'), "ata2: $ref https://json-schema.org/draft/2020-12/schema needs 'ata-validator/features/resources'")
        // With resources registered, the same reference asks for metaschemas.
        assert.strictEqual(ask('new __ata.Validator({ pattern: "^(a+)+$" }).validate("a")'), "ata2: pattern needs 'ata-validator/features/pattern'")
        assert.strictEqual(ask('new __ata.Validator({ type: "string" }, { richErrors: true }).validate(1)'), "ata2: option richErrors needs 'ata-validator/features/richErrors'")
        assert.strictEqual(ask('new __ata.Validator({ type: "string" }, { verbose: true }).validate(1)'), "ata2: option verbose needs 'ata-validator/features/verbose'")
        assert.strictEqual(ask('new __ata.Validator({ type: "string" }, { engine: "interpreter" })'), 'ata2: option engine')
        console.log(`ok: ${c.name}: ${compared - [...refused.values()].reduce((a, b) => a + b, 0)} group runs carry the fields of richErrors: false as Node does, ${[...refused.values()].reduce((a, b) => a + b, 0)} that need a piece are refused by name, as are a reference to a meta-schema, a pattern, richErrors: true, verbose and an unknown option; ${shape.size} groups answer as Node with the errors of the core alone (no branches, no order)`)
        continue
      }
      console.log(`ok: ${c.name}: ${compared} group runs agree with Node${c.idna ? '' : `, but, without the idna import, ${idnRefused.size} idn-hostname and idn-email groups refused by name and ${hostnameOnly.size} hostname groups whose xn-- names are rejected`}`)
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})().catch((e) => { console.error(e); process.exit(1) })
