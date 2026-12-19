// The ./features/format* and ./features/* subpath patterns of package.json
// reach no file that is not already an export target, under any case of a
// name. On a filesystem that ignores case (macOS, Windows) a pattern matches
// a mis-cased name and the loader opens whatever file that path finds, so the
// directories the patterns point into (lib/features, lib/core/table/pieces,
// features) hold public files only: the helpers the pieces share live in
// lib/core/table/helpers and the twins no export names in lib/twins.
//
// For the name of every file in the package that no export names, in its own
// case, lower case, upper case, two alternating cases and with the first
// letter flipped (after "format" too, where ./features/format* takes it), this
// resolves ata-validator/features/<name> under import and require and asserts
// it is not exported, finds no file, or finds a file that is an export target
// under its own name. A mis-cased name of a public file may resolve: 2.0.0-rc.1
// published the same patterns.

import assert from 'node:assert'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(path.join(root, 'package.json'))
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
const real = (p) => fs.realpathSync.native(p)

// Every file the exports name: the targets of the exact keys, and what the
// patterns give for the names that have their declarations in features/.
const targets = new Set()
;(function walk (v) {
  if (typeof v === 'string') { if (!v.includes('*')) targets.add(real(path.join(root, v))) } else if (v) Object.values(v).forEach(walk)
})(pkg.exports)
const declared = fs.readdirSync(path.join(root, 'features')).filter((f) => f.endsWith('.d.ts') && f !== 'index.d.ts').map((f) => f.slice(0, -5))
const resolveBoth = (spec) => {
  const out = []
  try { out.push(fileURLToPath(import.meta.resolve(spec))) } catch (e) { out.push(e.code) }
  try { out.push(require.resolve(spec)) } catch (e) { out.push(e.code) }
  return out
}
for (const n of declared) for (const p of resolveBoth('ata-validator/features/' + n)) if (path.isAbsolute(p) && fs.existsSync(p)) targets.add(real(p))
for (const n of declared) { const d = path.join(root, 'features', n + '.d.ts'); targets.add(real(d)) }

// Every file in the package that is not a target.
const skip = new Set(['node_modules', '.git', 'tests', 'benchmark', 'build', 'src', 'include', 'deps', 'docs', 'scripts', '.github', 'site', 'examples', 'jsr', 'release'])
const internal = []
;(function walk (dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) { if (!skip.has(e.name) && !e.name.startsWith('.')) walk(p) } else if (e.isFile() && !targets.has(real(p))) internal.push(p)
  }
})(root)
assert.ok(internal.some((p) => p.endsWith(path.join('lib', 'core', 'table', 'helpers', 'feature.mjs'))), 'the helpers are among the files no export names')

const flip = (s) => s[0] === s[0].toUpperCase() ? s[0].toLowerCase() + s.slice(1) : s[0].toUpperCase() + s.slice(1)
const alt = (s, up) => [...s].map((c, i) => (i % 2 === 0) === up ? c.toUpperCase() : c.toLowerCase()).join('')
const variants = (n) => {
  const v = [n, n.toLowerCase(), n.toUpperCase(), alt(n, true), alt(n, false), flip(n)]
  if (n.startsWith('format') && n.length > 6) for (const r of variants(n.slice(6))) v.push('format' + r)
  return [...new Set(v)]
}

const names = [...new Set(internal.map((p) => path.basename(p).replace(/\.(d\.ts|d\.mts|mjs|cjs|js|json|ts|md)$/, '')).filter((n) => /^[\w$-]+$/.test(n)))]
let tried = 0, found = 0
const wrong = []
for (const n of names) for (const v of variants(n)) for (const p of resolveBoth('ata-validator/features/' + v)) {
  tried++
  if (!path.isAbsolute(p)) { assert.ok(p === 'ERR_PACKAGE_PATH_NOT_EXPORTED' || p === 'MODULE_NOT_FOUND' || p === 'ERR_MODULE_NOT_FOUND', v + ': ' + p); continue }
  if (!fs.existsSync(p)) continue
  found++
  if (!targets.has(real(p))) wrong.push(`ata-validator/features/${v} -> ${path.relative(root, real(p))}`)
}
assert.deepStrictEqual(wrong, [], 'a name reaches a file no export names')
console.log(`ok: ${names.length} names of files no export names, ${tried} resolutions in every case tried, none reaches such a file (${found} reach a public file under a mis-cased name)`)
