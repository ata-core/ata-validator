'use strict'

// Object.prototype that cannot be extended (Object.preventExtensions or
// Object.freeze before the validators are built). A name it lacks then stays
// absent, so the functions the process calls drop the question generated code
// asks about it (`"k" in _OP`), in validate()'s forms and the error path as in
// isValidObject(). Text that can leave the process keeps the question: a
// module written here may load where Object.prototype is open, and without the
// question it accepts a document whose required name is inherited.
//
// Every state runs in a process of its own, since closing Object.prototype
// cannot be undone.

const assert = require('node:assert')
const { spawnSync } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const ROOT = process.env.ATA_ROOT || path.join(__dirname, '..')

const S = { type: 'string' }
const I = { type: 'integer' }
const part = { type: 'object', properties: { a: S, b: I }, required: ['a', 'b'] }
const SCHEMAS = {
  open: { type: 'object', properties: { id: I, name: S, note: S }, required: ['id', 'name'] },
  closed: { type: 'object', properties: { id: I, name: S, note: S }, required: ['id', 'name'], additionalProperties: false },
  untyped: { type: 'object', properties: { id: {}, name: {} }, required: ['id', 'name'], dependentRequired: { id: ['extra'] } },
  nested: { type: 'object', properties: { list: { type: 'array', items: part }, one: part }, required: ['list', 'one'] },
  refs: { $defs: { part }, type: 'object', properties: { x: { $ref: '#/$defs/part' }, y: { $ref: '#/$defs/part' } }, required: ['x', 'y'] },
  recursive: { $defs: { node: { type: 'object', properties: { v: I, next: { $ref: '#/$defs/node' } }, required: ['v'] } }, type: 'object', properties: { head: { $ref: '#/$defs/node' } }, required: ['head'] },
  anyOf: { $defs: { part }, type: 'object', properties: { p: { anyOf: [{ $ref: '#/$defs/part' }, { type: 'object', properties: { c: S }, required: ['c'] }] } }, required: ['p'] },
  oneOf: { oneOf: [part, { type: 'object', properties: { c: S, d: I }, required: ['c'] }] },
  uneval: { type: 'object', properties: { id: I }, required: ['id'], anyOf: [{ properties: { a: S }, required: ['a'] }, { properties: { b: I }, required: ['b'] }], unevaluatedProperties: false },
  deps: { type: 'object', properties: { id: I, k: S }, dependentSchemas: { k: { required: ['z'], properties: { z: S } } }, if: { required: ['id'] }, then: { required: ['k'] } },
}
const VALID = {
  open: { id: 1, name: 'n' },
  closed: { id: 1, name: 'n' },
  untyped: { id: 1, name: 2, extra: 3 },
  nested: { list: [{ a: 'a', b: 1 }], one: { a: 'a', b: 2 } },
  refs: { x: { a: 'a', b: 1 }, y: { a: 'b', b: 2 } },
  recursive: { head: { v: 1, next: { v: 2 } } },
  anyOf: { p: { c: 'c' } },
  oneOf: { c: 'c', d: 1 },
  uneval: { id: 1, b: 2 },
  deps: { id: 1, k: 'k', z: 'z' },
}
// One required or listed name left out, or of the wrong type.
const INVALID = {
  open: [{ id: 1 }, { id: 1, name: 2 }],
  closed: [{ id: 1 }, { id: 1, name: 'n', other: 1 }],
  untyped: [{ id: 1 }, { id: 1, name: 2 }],
  nested: [{ list: [{ a: 'a' }], one: { a: 'a', b: 2 } }, { list: [{ a: 'a', b: 1 }] }],
  refs: [{ x: { a: 'a' }, y: { a: 'b', b: 2 } }, { x: { a: 'a', b: 1 } }],
  recursive: [{ head: { v: 1, next: {} } }, {}],
  anyOf: [{ p: {} }, {}],
  oneOf: [{ a: 'a' }, {}],
  uneval: [{ id: 1, b: 2, c: 3 }, { id: 1 }],
  deps: [{ id: 1, k: 'k' }, { id: 1 }],
}
const QUOTED = /"((?:[^"\\]|\\.)+)" in _S/g
// A text the generators hand out keeps the schema's names in an alphabet of
// its own (lib/schema-text.js); `plain` is the text itself.
const asked = (text) => [...require('../lib/schema-text').plain(String(text)).matchAll(QUOTED)].map((m) => m[1])

// ---- what runs in the child processes ---------------------------------------

const close = (mode) => { if (mode === 'pe') Object.preventExtensions(Object.prototype); else if (mode === 'freeze') Object.freeze(Object.prototype) }
function intercept () {
  const srcs = []
  const F = Function
  globalThis.Function = new Proxy(F, {
    construct (t, a) { srcs.push(a[a.length - 1]); return new t(...a) },
    apply (t, th, a) { srcs.push(a[a.length - 1]); return t(...a) },
  })
  return srcs
}
// Through every form validate() takes: the first calls, the form past the
// tier, and the one-pass function the third error read brings.
const use = (v, name) => {
  for (let i = 0; i < 200; i++) v.validate(VALID[name])
  for (let i = 0; i < 6; i++) for (const d of INVALID[name]) { const r = v.validate(d); assert.strictEqual(r.valid, false, name); assert(r.errors.length > 0, name) }
  for (let i = 0; i < 200; i++) v.validate(VALID[name])
  assert.strictEqual(v.validate(VALID[name]).valid, true, name)
  v.validateJSON(JSON.stringify(INVALID[name][0])).errors
}
const JOBS = {
  // The generated sources each validator's functions are made from.
  forms (mode) {
    close(mode)
    const srcs = intercept()
    const { Validator } = require(ROOT)
    const out = {}
    for (const name of Object.keys(SCHEMAS)) {
      for (const richErrors of [true, false]) {
        const v = new Validator(SCHEMAS[name], { richErrors })
        srcs.length = 0
        use(v, name)
        out[`${name} rich ${richErrors}`] = { n: srcs.length, forms: srcs.filter((t) => /new __ataLR|_ER\(|_ap\(_A/.test(t)).length, asked: srcs.flatMap(asked) }
      }
    }
    return out
  },
  // Every text that can be written out of the process, for each target
  // engine, before the validator is used and after.
  texts (mode) {
    close(mode)
    const { Validator } = require(ROOT)
    const aot = require(path.join(ROOT, 'lib/aot.js'))
    const jc = require(path.join(ROOT, 'lib/js-compiler.js'))
    const out = {}
    const write = (key, f) => { let t; try { t = f() } catch (e) { t = 'throws ' + e.message } out[key] = t === null || t === undefined ? 'none' : typeof t === 'string' ? t : JSON.stringify(t, (k, x) => (x instanceof RegExp || typeof x === 'function' ? String(x) : x instanceof Set ? [...x] : x)) }
    for (const engine of ['v8', 'jsc', 'jsc-aot']) {
      jc.setTargetEngine(engine)
      for (const name of Object.keys(SCHEMAS)) {
        for (const when of ['before use', 'after use', 'another validator']) {
          // 'another validator' takes the compile the used one left in the
          // cache; the title keeps the first two from sharing one.
          const schema = { ...SCHEMAS[name], title: when === 'before use' ? 'b' : 'a' }
          const v = new Validator(schema)
          if (when === 'after use') use(v, name)
          v._ensureCompiled()
          const k = (what) => `${engine} | ${name} | ${when} | ${what}`
          for (const p of ['_source', '_preambleSource', '_preambleGuard', '_preambleParts', '_sharedHelpers', '_hybridSource', '_formatClosures', '_closures']) write(k(p), () => v._jsFn[p])
          write(k('toStandalone'), () => aot.toStandalone(v))
          for (const [label, o] of Object.entries({ cjs: { format: 'cjs' }, esm: {}, abortEarly: { abortEarly: true }, onePass: { onePass: true }, plainErrors: { plainErrors: true }, order: { order: true } })) write(k('toStandaloneModule ' + label), () => aot.toStandaloneModule(v, o))
          write(k('toCompactModule'), () => aot.toCompactModule(v, { errorRuntime: './rt.js' }))
          write(k('toSchemaModule'), () => aot.toSchemaModule(v, { runtime: './rt.js' }))
          write(k('bundle'), () => aot.bundle(Validator, [schema]))
          for (const [label, o] of Object.entries({ plain: {}, order: { order: true }, verbose: { verbose: true } })) write(k('bundleStandalone ' + label), () => aot.bundleStandalone(Validator, [schema], o))
          write(k('bundleCompact'), () => aot.bundleCompact(Validator, [schema], {}))
        }
      }
    }
    return out
  },
  // The entry points asked directly: a caller that does not say the result
  // stays in the process gets text that asks, and so does one that says both
  // that it stays and that it is written.
  entries (mode) {
    close(mode)
    const srcs = intercept()
    const jc = require(path.join(ROOT, 'lib/js-compiler.js'))
    const VALID_RESULT = Object.freeze({ valid: true, errors: [] })
    const count = (f) => { srcs.length = 0; const r = f(); return { asked: srcs.flatMap(asked).length, text: r && r._errSource !== undefined ? asked(r._errSource).length : r && typeof r.source === 'string' ? asked(r.source).length : null, has: !!r && (r._errSource !== undefined || r._errFactory !== undefined) } }
    const rs = { Rejection: class {}, empty: [], sort: (e) => e, fallback: () => null, verdict: null }
    const out = {}
    for (const name of ['open', 'nested', 'refs', 'anyOf']) {
      const s = SCHEMAS[name]
      out[name] = {
        errWritten: count(() => jc.compileToJSCodegenWithErrors(s, null, null, { runtimeShape: true })),
        errLocal: count(() => jc.compileToJSCodegenWithErrors(s, null, null, { runtimeShape: true, local: true })),
        combWritten: count(() => jc.compileToJSCombined(s, VALID_RESULT, null, null, { runtimeShape: true })),
        combLocal: count(() => jc.compileToJSCombined(s, VALID_RESULT, null, null, { runtimeShape: true, local: true })),
        combEmit: count(() => jc.compileToJSCombined(s, VALID_RESULT, null, null, { runtimeShape: true, local: true, emit: true, moduleShape: true, noCounting: true, resultShape: rs })),
        verdictFull: count(() => jc.compileToJSCodegen(s, null, null, { full: true })),
      }
    }
    return out
  },
  // How many functions are compiled when the written text is asked for after
  // the tier, and how many when the tier comes after the text.
  compiles (mode) {
    close(mode)
    const srcs = intercept()
    const { Validator } = require(ROOT)
    // A title of its own, so neither run takes the other's compile from the cache.
    const run = (title, first, second) => {
      const v = new Validator({ ...SCHEMAS.open, title }, { richErrors: false })
      v._ensureCompiled()
      first(v)
      srcs.length = 0
      second(v)
      return { n: srcs.length, tiered: srcs.flatMap(asked).length, asked: asked(v._jsFn._source).length }
    }
    const tier = (v) => { for (let i = 0; i < 100; i++) v.validate(VALID.open) }
    const text = (v) => { assert(v._jsFn._source.length > 0) }
    return { textAfterTier: run('a', tier, text), tierAfterText: run('b', text, tier) }
  },
  // Names put on Object.prototype before it is closed are inherited by every
  // document, so the question about them stays, and they are never own.
  named (mode, when) {
    if (when === 'after load') require(path.join(ROOT, 'lib/js-compiler.js'))
    Object.prototype.name = 'inherited'
    Object.defineProperty(Object.prototype, 'b', { value: 7, enumerable: false, configurable: true, writable: true })
    Object.prototype.stray = 1
    close(mode)
    const srcs = intercept()
    const { Validator } = require(ROOT)
    const out = { rows: [], kept: [], lost: [] }
    const put = (o) => { const r = {}; for (const k of Object.keys(o)) Object.defineProperty(r, k, { value: o[k] !== null && typeof o[k] === 'object' && !Array.isArray(o[k]) ? put(o[k]) : Array.isArray(o[k]) ? o[k].map(put) : o[k], enumerable: true, configurable: true, writable: true }); return r }
    for (const name of Object.keys(SCHEMAS)) {
      for (const richErrors of [true, false]) {
        const v = new Validator(SCHEMAS[name], { richErrors })
        const ref = new Validator(SCHEMAS[name], { richErrors, engine: 'interpreter' })
        srcs.length = 0
        const ok = put(VALID[name])
        const bad = INVALID[name].map(put)
        for (let round = 0; round < 3; round++) {
          for (let i = 0; i < 100; i++) v.validate(ok)
          for (const d of [ok, ...bad]) {
            const r = v.validate(d); const q = ref.validate(d)
            const list = (x) => (x.valid ? [] : x.errors.map((e) => `${e.keyword} ${e.instancePath} ${JSON.stringify(e.params)}`).sort())
            out.rows.push([`${name} rich ${richErrors} ${JSON.stringify(d)}`, r.valid, q.valid, v.isValidObject(d), list(r), list(q), d === ok])
          }
        }
        const names = new Set(srcs.flatMap(asked))
        for (const n of names) (n === 'name' || n === 'b' || n === 'stray' ? out.kept : out.lost).push(`${name}:${n}`)
      }
    }
    return out
  },
  // Writes the modules a later, open process loads.
  write (mode, dir) {
    close(mode)
    const { Validator } = require(ROOT)
    const aot = require(path.join(ROOT, 'lib/aot.js'))
    for (const name of Object.keys(SCHEMAS)) {
      const v = new Validator(SCHEMAS[name])
      use(v, name)
      fs.writeFileSync(path.join(dir, `${name}.module.cjs`), aot.toStandaloneModule(v, { format: 'cjs' }))
      fs.writeFileSync(path.join(dir, `${name}.onepass.cjs`), aot.toStandaloneModule(v, { format: 'cjs', onePass: true }))
      fs.writeFileSync(path.join(dir, `${name}.bundle.cjs`), aot.bundleStandalone(Validator, [SCHEMAS[name]]))
      fs.writeFileSync(path.join(dir, `${name}.compact.cjs`), aot.bundleCompact(Validator, [SCHEMAS[name]]))
    }
    const preload = path.join(dir, '_close.cjs')
    fs.writeFileSync(preload, `Object.${mode === 'pe' ? 'preventExtensions' : 'freeze'}(Object.prototype)`)
    const b = spawnSync(process.execPath, ['-r', preload, path.join(ROOT, 'bin/ata.js'), 'build', path.join(dir, '*.schema.json'), '--out-dir', dir, '--format', 'cjs'], { encoding: 'utf8' })
    return { build: b.status, log: b.stdout + b.stderr }
  },
  // Loads them with Object.prototype open and puts the missing names on it.
  load (mode, dir) {
    const out = []
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.cjs') && !f.startsWith('_'))
    const runs = []
    for (const f of files) {
      const name = f.split('.')[0]
      if (!SCHEMAS[name]) continue
      const m = require(path.join(dir, f))
      const validate = Array.isArray(m) ? m[0] : m.validate
      if (typeof validate !== 'function') throw new Error('no validate in ' + f)
      runs.push([f, name, (d) => validate(d).valid, m.isValid])
    }
    const inherited = { id: 1, name: 'n', extra: 1, a: 'a', b: 1, c: 'c', d: 1, k: 'k', z: 'z', v: 1, x: { a: 'a', b: 1 }, y: { a: 'a', b: 1 }, one: { a: 'a', b: 1 }, list: [], p: { c: 'c' }, head: { v: 1 } }
    const docs = {}
    for (const name of Object.keys(SCHEMAS)) docs[name] = INVALID[name].map((d) => JSON.stringify(d))
    for (const k of Object.keys(inherited)) Object.defineProperty(Object.prototype, k, { value: inherited[k], enumerable: false, configurable: true, writable: true })
    const answers = []
    for (const [f, name, validate, isValid] of runs) for (const t of docs[name]) answers.push([f, t, validate(JSON.parse(t)), typeof isValid === 'function' ? isValid(JSON.parse(t)) : null])
    for (const k of Object.keys(inherited)) delete Object.prototype[k]
    out.push(...answers)
    return out
  },
}

if (process.argv[2] === '--child') {
  const r = JOBS[process.argv[3]](...process.argv.slice(4))
  fs.writeSync(1, '\n@@' + JSON.stringify(r).replace(/\n/g, '\\n') + '\n')
  process.exit(0)
}

// ---- the checks ------------------------------------------------------------

const child = (job, ...args) => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ata-closed-')), 'out')
  const fd = fs.openSync(file, 'w')
  try {
    const r = spawnSync(process.execPath, [__filename, '--child', job, ...args], { stdio: ['ignore', fd, 'pipe'], encoding: 'utf8', env: { ...process.env, ATA_ROOT: ROOT, ATA_NO_NATIVE: '1', ATA_NO_SMALL_TWIN: '1' } })
    if (r.status !== 0) throw new Error(`${job} ${args.join(' ')}: ${r.stderr}`)
    const text = fs.readFileSync(file, 'utf8')
    return JSON.parse(text.slice(text.lastIndexOf('\n@@') + 3))
  } finally {
    fs.closeSync(fd)
    fs.rmSync(path.dirname(file), { recursive: true, force: true })
  }
}
const fails = []
const check = (what, f) => { try { f(); console.log('ok: ' + what) } catch (e) { fails.push(what); console.error(`FAIL: ${what}\n  ${e.message.split('\n').slice(0, 12).join('\n  ')}`) } }

const open = child('forms', 'open')
check('with Object.prototype open every form asks', () => {
  for (const [k, r] of Object.entries(open)) { assert(r.forms > 0, k + ': the tiered forms were not reached'); assert(r.asked.length > 0, k) }
})
const plainTexts = child('texts', 'open')
const entriesOpen = child('entries', 'open')
for (const mode of ['pe', 'freeze']) {
  check(`${mode}: the forms validate() and the error path run ask nothing about a name Object.prototype lacks`, () => {
    const r = child('forms', mode)
    for (const k of Object.keys(open)) {
      assert(r[k].forms > 0, k)
      assert.deepStrictEqual([...new Set(r[k].asked)], [], k)
    }
  })
  check(`${mode}: every written text is the text of an open process`, () => {
    const r = child('texts', mode)
    assert.deepStrictEqual(Object.keys(r), Object.keys(plainTexts))
    const diff = Object.keys(r).filter((k) => r[k] !== plainTexts[k])
    assert.deepStrictEqual(diff, [])
    const asks = Object.keys(r).filter((k) => asked(r[k].replace(/\\"/g, '"')).length > 0).length
    assert(asks > 500, 'texts that ask: ' + asks)
    console.log(`  ${Object.keys(r).length} texts, ${asks} of them ask`)
  })
  check(`${mode}: the three entry points ask unless told the result stays here, and always when it is written`, () => {
    const r = child('entries', mode)
    for (const [k, e] of Object.entries(r)) {
      const o = entriesOpen[k]
      // combWritten and combEmit hold a verdict per anyOf branch as a function
      // of its own, which runs here and does not ask; its text does (texts).
      for (const w of ['errWritten', 'verdictFull']) assert.deepStrictEqual(e[w], o[w], `${k} ${w}`)
      assert.strictEqual(e.combEmit.text, o.combEmit.text, k + ' combEmit')
      assert(e.combWritten.asked > 0, k + ' combWritten')
      assert(o.errWritten.text > 0 && o.combEmit.text > 0 && o.combWritten.asked > 0 && o.verdictFull.asked > 0, k)
      assert.deepStrictEqual(o.errLocal, o.errWritten, k + ': an open process writes the same error function either way')
      assert.deepStrictEqual(o.combLocal, o.combWritten, k)
      assert.strictEqual(e.errLocal.asked, 0, k + ' errLocal')
      assert.strictEqual(e.combLocal.asked, 0, k + ' combLocal')
      assert.strictEqual(e.errLocal.has, false, k + ': an error function that does not ask carries no text')
    }
  })
  check(`${mode}: text after the tier and the tier after the text, each its own compile`, () => {
    const r = child('compiles', mode)
    assert(r.textAfterTier.asked > 0 && r.tierAfterText.asked > 0)
    assert.strictEqual(r.tierAfterText.tiered, 0)
  })
  for (const when of ['before load', 'after load']) check(`${mode}: a name put on Object.prototype ${when} and before it was closed keeps its test`, () => {
    const r = child('named', mode, when)
    for (const [k, valid, ref, verdict, errors, refErrors, good] of r.rows) {
      assert.strictEqual(valid, good, k)
      assert.strictEqual(ref, good, k + ' (interpreted)')
      assert.strictEqual(verdict, good, k + ' (isValidObject)')
      assert.deepStrictEqual(errors, refErrors, k)
    }
    // A name there when the generator loads is checked with hasOwnProperty.
    if (when === 'after load') assert(['open:name', 'nested:b', 'refs:b', 'uneval:b'].every((x) => r.kept.includes(x)), 'kept: ' + r.kept.join(' '))
    // One question can name several properties; it stays whole when one of
    // them is there, so a name beside a kept one may be asked about too.
    else assert.deepStrictEqual([...new Set(r.lost)], [])
  })
  check(`${mode}: modules written here refuse an inherited name in a process that pollutes Object.prototype`, () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ata-closed-mod-'))
    try {
      for (const name of Object.keys(SCHEMAS)) fs.writeFileSync(path.join(dir, `${name}.schema.json`), JSON.stringify(SCHEMAS[name]))
      const w = child('write', mode, dir)
      assert.strictEqual(w.build, 0, w.log)
      const rows = child('load', 'open', dir)
      const built = new Set(rows.map(([f]) => f.slice(f.indexOf('.'))))
      assert(built.size >= 5, 'module kinds: ' + [...built].join(' '))
      for (const [f, doc, valid, is] of rows) {
        assert.strictEqual(valid, false, `${f} accepted ${doc}`)
        assert(is === null || is === false, `${f} isValid accepted ${doc}`)
      }
      console.log(`  ${rows.length} answers from ${new Set(rows.map(([f]) => f)).size} modules, ${[...built].join(' ')}`)
    } finally { fs.rmSync(dir, { recursive: true, force: true }) }
  })
}
check('open: the text after the tier compiles nothing more', () => {
  const r = child('compiles', 'open')
  assert.strictEqual(r.textAfterTier.n, 0)
  assert(r.tierAfterText.tiered > 0)
})

if (fails.length) { console.error(`${fails.length} failed`); process.exit(1) }
