'use strict'

// `require('ata-validator')` in a page. The package's `browser` condition sends
// a bundler's require to index.js, so that file runs in a page, where there is
// no `process`. Its warm-up timer read process.env.ATA_NO_WARM directly and
// threw "process is not defined" from the timer, an uncaught error in every
// page that built a validator through require. This bundles the require for
// the browser, runs it where only browser globals exist, lets the timers fire
// and checks nothing threw and the validator answers.

const assert = require('assert')
const path = require('path')
const fs = require('fs')
const os = require('os')
const vm = require('vm')
const esbuild = require('esbuild')

const root = path.join(__dirname, '..')
const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ata-browser-require-')))
fs.mkdirSync(path.join(dir, 'node_modules'))
fs.symlinkSync(root, path.join(dir, 'node_modules', 'ata-validator'), 'junction')

const contents = `
const { Validator } = require('ata-validator')
const v = new Validator({ type: 'object', properties: { a: { type: 'integer' } }, required: ['a'] })
globalThis.__out = [v.validate({ a: 1 }).valid, v.validate({ a: 'x' }).valid, v.validate({}).errors[0].keyword]
// From 2.0 the require above is the 2.0 browser entry, which has no buffer
// methods. index.js in a page is require('ata-validator/v1'): it answers the
// same, and its buffer APIs say there is no addon. index.js reaches that
// message through lib/buffer-gate.js, which the browser field maps.
const v1 = new (require('ata-validator/v1').Validator)({ type: 'object', properties: { a: { type: 'integer' } }, required: ['a'] })
globalThis.__out1 = [v1.validate({ a: 1 }).valid, v1.validate({ a: 'x' }).valid, v1.validate({}).errors[0].keyword, typeof v.isValid]
try { v1.isValid(new Uint8Array(2)); globalThis.__buf = 'answered' } catch (e) { globalThis.__buf = e.message }
`

;(async () => {
  try {
    const result = esbuild.buildSync({
      stdin: { contents, resolveDir: dir, sourcefile: 'entry.cjs' },
      bundle: true,
      platform: 'browser',
      format: 'iife',
      write: false,
      logLevel: 'silent',
    })
    assert.strictEqual(result.errors.length, 0, 'the require bundles for the browser')

    const thrown = []
    // Browser globals only: no process, Buffer, require or setImmediate. A
    // timer's error is caught here, as a page would report it.
    const g = {
      console, queueMicrotask, structuredClone, TextEncoder, TextDecoder, URL, WeakRef,
      setTimeout: (fn, ms) => setTimeout(() => { try { fn() } catch (e) { thrown.push(e) } }, ms),
      clearTimeout,
    }
    g.self = g
    const ctx = vm.createContext(g)
    vm.runInContext(result.outputFiles[0].text, ctx)
    await new Promise((r) => setTimeout(r, 50))

    assert.deepStrictEqual(thrown.map((e) => String(e && e.message)), [], 'no timer threw in the page')
    assert.deepStrictEqual(JSON.parse(JSON.stringify(ctx.__out)), [true, false, 'required'], 'the validator answers')
    assert.deepStrictEqual(JSON.parse(JSON.stringify(ctx.__out1)), [true, false, 'required', 'undefined'], 'the 1.x validator answers, and the 2.0 one has no buffer method')
    assert.strictEqual(ctx.__buf, 'Native addon required for isValid(). Use validate(), isValidObject() or validateJSON(), which do not need it.', 'the buffer APIs refuse with their message')
    console.log('ok: require(\'ata-validator\') and require(\'ata-validator/v1\') bundled for the browser run without process, and the 1.x buffer APIs refuse with their message')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})().catch((e) => { console.error(e); process.exit(1) })
