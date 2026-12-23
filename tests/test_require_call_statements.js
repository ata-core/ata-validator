'use strict'

// A statement of the form `require('./x').f(a)` whose result is not used
// disappears from a default `vite build`. Vite's CommonJS plugin writes the
// require as `/* @__PURE__ */ requireX()`, and both Rollup and the minifier
// read the annotation as covering the whole call that starts there,
// `requireX().f(a)`: a pure call with an unused result is dead code. The
// refusal of idn-hostname and idn-email where IDNA2008 is absent was four such
// statements (lib/validator-full.js, lib/engine-full.js, lib/core/), so a page
// built that way was not refused: it rejected every idn-hostname value.
// registerDocuments(), the buffer path of the edge entry and the diagnostic
// source had the same form.
//
// Each is now a binding and a call on it (`const x = require('./x');
// x.f(a)`), which the annotation does not reach. Three checks:
//
// 1. No file the package ships holds the statement form.
// 2. The 2.0 entries bundled by esbuild with every require annotated as the
//    plugin annotates it, minified: the refusal comes from each site.
// 3. The same page through Vite itself, where one is installed here or
//    ATA_VITE names its directory. Skipped otherwise, and said so.

const assert = require('assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const vm = require('vm')

const root = path.join(__dirname, '..')

// 1. The statement form, in every shipped file. bin/ is the CLI, which Node
// runs and nothing bundles.
function statements (file) {
  // Block comments become spaces of the same shape, newlines kept, so a call
  // written inside one is not counted and one after it is classified by the
  // code before the comment.
  const src = fs.readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '))
  const found = []
  // require('./x').f(...), require('./x').a.f(...) and require('./x')(...)
  const re = /\brequire\((['"])[^'"]+\1\)\s*(?:\.\s*[\w$]+\s*)*\(/g
  let m
  while ((m = re.exec(src))) {
    const lineStart = src.lastIndexOf('\n', m.index) + 1
    const lead = src.slice(lineStart, m.index)
    if (/^\s*(\/\/|\*)/.test(lead)) continue
    let statement
    if (/^\s*$/.test(lead)) {
      // At the start of a line: a statement unless the code before it leaves
      // an expression open.
      const prev = src.slice(0, lineStart).replace(/\/\/[^\n]*\n/g, '\n').replace(/\s+$/, '')
      statement = !/[=(,[?:&|+\-*/<>!]$/.test(prev)
    } else {
      const t = /(\S+)\s*$/.exec(src.slice(Math.max(0, m.index - 200), m.index))[1]
      statement = /[;{})]$/.test(t) || t === 'else'
    }
    if (statement) found.push(`${path.relative(root, file)}:${src.slice(0, m.index).split('\n').length}`)
  }
  return found
}
{
  const pkg = require(path.join(root, 'package.json'))
  const files = []
  const walk = (p) => {
    const st = fs.statSync(p)
    if (st.isDirectory()) { for (const f of fs.readdirSync(p)) walk(path.join(p, f)); return }
    if (/\.(js|mjs|cjs)$/.test(p)) files.push(p)
  }
  for (const f of pkg.files) { if (f.startsWith('!') || f.startsWith('bin')) continue; const p = path.join(root, f); if (fs.existsSync(p)) walk(p) }
  assert.ok(files.length > 250, 'shipped files read: ' + files.length)
  // The scan sees the form where it is written.
  const probe = path.join(os.tmpdir(), `ata-require-statement-${process.pid}.js`)
  fs.writeFileSync(probe, "if (a) require('./x').f(1)\nrequire('./y').g()\nconst k = require('./z').h()\nfoo(require('./w').i())\nfor (const n of l) if (n) require('./v').j(n);\nrequire('./u')(1)\nconst q = require('./t')(2)\nrequire('./s').a.b(3)\n/*\nrequire('./r').c()\n*/\n/* note */ require('./q').d()\n")
  try { assert.deepStrictEqual(statements(probe).map((x) => x.slice(x.lastIndexOf(':') + 1)), ['1', '2', '5', '6', '8', '12']) } finally { fs.rmSync(probe, { force: true }) }
  const found = files.flatMap(statements)
  assert.deepStrictEqual(found, [], "a require('...').f(...) statement with an unused result: bind the module first")
  console.log(`ok: none of ${files.length} shipped files calls a method on a require() as a statement`)
}

let esbuild
try { esbuild = require('esbuild') } catch { console.log('skip: esbuild is not installed'); process.exit(0) }

const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ata-require-statements-')))
fs.mkdirSync(path.join(dir, 'node_modules'))
fs.symlinkSync(root, path.join(dir, 'node_modules', 'ata-validator'), 'junction')

// What each site answers. The first three are the refusal by the schema's
// text (lib/validator-full.js), behind a reference, and for a keyword the
// text does not show, where the engine asks (lib/engine-full.js, lib/core/).
// The last is registerDocuments(): the errors found in a registered document
// come in that document's order (/b before /a) only when it ran, and in the
// value's order (/a /b) when the statement was dropped.
// ata-validator/v2 is the Validator on the table core, where the format checks
// and registered documents are pieces the page registers (and order, for the
// Validator's order of errors): with them and without IDNA2008 the idn formats are refused at each site, in its form.
const PAGE = (spec) => `import { Validator } from '${spec}'
${spec === 'ata-validator/v2' ? "import { formats } from 'ata-validator/features/formats'\nimport { resources } from 'ata-validator/features/resources'\nimport { order } from 'ata-validator/features/order'\nValidator.use(formats, resources, order)" : ''}
const out = []
const t = (f) => { try { out.push(f()) } catch (e) { out.push('threw ' + e.message) } }
t(() => new Validator({ format: 'idn-hostname' }).validate('a').valid)
t(() => new Validator({ type: 'object', properties: { h: { $ref: '#/$defs/x' } }, $defs: { x: { format: 'idn-email' } } }).isValidObject({ h: 'a' }))
t(() => { const s = { type: 'string' }; Object.defineProperty(s, 'format', { value: 'idn-hostname' }); return new Validator(s).validate('a').valid })
t(() => new Validator({ $ref: 'https://e.com/d.json' }, { schemas: [{ $id: 'https://e.com/d.json', properties: { b: { type: 'integer' }, a: { type: 'integer' } } }] }).validate({ a: 'x', b: 'y' }).errors.map((e) => e.instancePath).join(' '))
globalThis.__out = out
`
const REFUSED = (n, table) => table ? `threw ata2: format ${n} needs 'ata-validator/idna'` : `threw ata2: format ${n}, import 'ata-validator/idna'`
const WANTS = (t) => [REFUSED('idn-hostname', t), REFUSED('idn-email', t), REFUSED('idn-hostname', t), '/b /a']
const WANT_OF = { 'ata-validator/v2': WANTS(true), 'ata-validator/v2/verdict-core': WANTS(false) }
const run = (code) => {
  const g = { console, queueMicrotask, structuredClone, TextEncoder, TextDecoder, URL, WeakRef, setTimeout, clearTimeout }
  g.self = g
  const ctx = vm.createContext(g)
  vm.runInContext(code, ctx)
  return JSON.parse(JSON.stringify(ctx.__out))
}

;(async () => {
  try {
    // 2. Every require of the package's files annotated, as the plugin
    // leaves them, then esbuild's minifier.
    const pure = {
      name: 'annotate-requires',
      setup (b) {
        b.onLoad({ filter: /\.js$/ }, (a) => a.path.startsWith(root + path.sep) && !a.path.includes(`${path.sep}node_modules${path.sep}`)
          ? { contents: fs.readFileSync(a.path, 'utf8').replace(/\brequire\((['"][^'"]+['"])\)/g, '/* @__PURE__ */ require($1)'), loader: 'js' }
          : undefined)
      },
    }
    for (const spec of ['ata-validator/v2', 'ata-validator/v2/verdict-core']) {
      const plain = await esbuild.build({ stdin: { contents: PAGE(spec), resolveDir: dir, sourcefile: 'in.mjs' }, bundle: true, format: 'iife', minify: true, write: false, logLevel: 'silent', platform: 'browser' })
      assert.deepStrictEqual(run(plain.outputFiles[0].text), WANT_OF[spec], spec + ', minified')
      const r = await esbuild.build({ stdin: { contents: PAGE(spec), resolveDir: dir, sourcefile: 'in.mjs' }, bundle: true, format: 'iife', minify: true, write: false, logLevel: 'silent', platform: 'browser', plugins: [pure] })
      assert.ok(r.outputFiles[0].text.length > 20000)
      assert.deepStrictEqual(run(r.outputFiles[0].text), WANT_OF[spec], spec + ', every require annotated pure, minified')
    }
    console.log('ok: with every require annotated pure and the bundle minified, ata-validator/v2 and ata-validator/v2/verdict-core still refuse idn-hostname and idn-email at each site and register their documents')

    // 3. Vite itself. It applies its CommonJS plugin to files under
    // node_modules only, so the package is packed and extracted there.
    const viteDir = [process.env.ATA_VITE, path.join(root, 'node_modules', 'vite')].find((p) => p && fs.existsSync(path.join(p, 'package.json')))
    if (!viteDir) { console.log('skip: Vite is not installed (set ATA_VITE to its directory); the Vite build was not run'); return }
    const { execSync } = require('child_process')
    const tgz = execSync(`npm pack --ignore-scripts --silent --pack-destination ${JSON.stringify(dir)}`, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim().split('\n').pop()
    const proj = path.join(dir, 'proj')
    fs.mkdirSync(path.join(proj, 'node_modules'), { recursive: true })
    execSync(`tar -xzf ${JSON.stringify(path.join(dir, tgz))} -C ${JSON.stringify(path.join(proj, 'node_modules'))}`)
    fs.renameSync(path.join(proj, 'node_modules', 'package'), path.join(proj, 'node_modules', 'ata-validator'))
    const viteEntry = require(path.join(viteDir, 'package.json')).exports['.']
    const { build } = await import(require('url').pathToFileURL(path.join(viteDir, typeof viteEntry === 'string' ? viteEntry : (viteEntry.import && (viteEntry.import.default || viteEntry.import)) || viteEntry.default)).href)
    for (const spec of ['ata-validator/v2', 'ata-validator/v2/verdict-core']) {
      fs.writeFileSync(path.join(proj, 'main.js'), PAGE(spec))
      for (const minify of [true, false]) {
        const out = await build({ root: proj, logLevel: 'silent', configFile: false, build: { write: false, minify: minify ? undefined : false, rollupOptions: { input: path.join(proj, 'main.js') } } })
        const code = (Array.isArray(out) ? out[0] : out).output.find((o) => o.type === 'chunk').code
        assert.ok(!/^\s*(import|export)\s/m.test(code.replace(/^export\s*\{[^}]*\};?\s*$/m, '')), 'one chunk with no import')
        assert.deepStrictEqual(run(code.replace(/^export\s*\{[^}]*\};?\s*$/m, '')), WANT_OF[spec], `${spec}, vite build${minify ? '' : ', not minified'}`)
      }
    }
    console.log(`ok: a default vite build (Vite ${require(path.join(viteDir, 'package.json')).version}) of both entries, minified and not, refuses at each site and registers its documents`)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})().catch((e) => { console.error(e); process.exit(1) })
