'use strict'

// A statement of the form `require('./x').f(a)` whose result is not used
// disappears from a default `vite build`. Vite's CommonJS plugin writes the
// require as `/* @__PURE__ */ requireX()`, and both Rollup and the minifier
// read the annotation as covering the whole call that starts there,
// `requireX().f(a)`: a pure call with an unused result is dead code. The
// buffer path of the edge entry, the diagnostic source, the compat hook and
// the AOT mark were such statements. Each is now a binding and a call on it
// (`const x = require('./x'); x.f(a)`), which the annotation does not reach.
// Checked here: no file the package ships holds the statement form.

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
  assert.ok(files.length > 200, 'shipped files read: ' + files.length)
  // The scan sees the form where it is written.
  const probe = path.join(os.tmpdir(), `ata-require-statement-${process.pid}.js`)
  fs.writeFileSync(probe, "if (a) require('./x').f(1)\nrequire('./y').g()\nconst k = require('./z').h()\nfoo(require('./w').i())\nfor (const n of l) if (n) require('./v').j(n);\nrequire('./u')(1)\nconst q = require('./t')(2)\nrequire('./s').a.b(3)\n/*\nrequire('./r').c()\n*/\n/* note */ require('./q').d()\n")
  try { assert.deepStrictEqual(statements(probe).map((x) => x.slice(x.lastIndexOf(':') + 1)), ['1', '2', '5', '6', '8', '12']) } finally { fs.rmSync(probe, { force: true }) }
  const found = files.flatMap(statements)
  assert.deepStrictEqual(found, [], "a require('...').f(...) statement with an unused result: bind the module first")
  console.log(`ok: none of ${files.length} shipped files calls a method on a require() as a statement`)
}
