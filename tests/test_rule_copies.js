'use strict'

// A rule listed in scripts/rules.manifest.js is written in one place. This
// fails when its text appears in another file the rule covers, and when an exception listed there is gone.

const assert = require('node:assert')
const fs = require('node:fs')
const path = require('node:path')
const RULES = require('../scripts/rules.manifest.js')

const ROOT = path.join(__dirname, '..')
const files = (dir) => /\.js$/.test(dir) ? [dir] : fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(dir + '/' + e.name) : /\.(?:js|mjs|cjs)$/.test(e.name) ? [dir + '/' + e.name] : []))

// The lines of `text` that hold the rule and are not listed.
function found (rule, file, text, seen) {
  if (file === rule.source || rule.copies.includes(file)) return []
  const counted = rule.elsewhere.find((e) => e.file === file && e.lines)
  const lines = text.split('\n').flatMap((line, i) => {
    if (/^\s*(?:\/\/|\*)/.test(line) || !rule.text.some((r) => r.test(line))) return []
    const known = rule.elsewhere.find((e) => e.file === file && e.line && line.includes(e.line))
    if (known) { seen.add(known); return [] }
    return [`${file}:${i + 1}: ${line.trim().slice(0, 140)}`]
  })
  if (counted === undefined || lines.length === 0) return lines
  seen.add(counted)
  return lines.length === counted.lines ? [] : [`${file}: ${lines.length} lines, ${counted.lines} listed`, ...lines]
}

let read = 0
for (const rule of RULES) {
  for (const f of [rule.source, ...rule.copies, rule.matrix]) assert.ok(fs.existsSync(path.join(ROOT, f)), `${rule.name}: ${f} is there`)
  const seen = new Set()
  const copies = rule.scope.flatMap(files).flatMap((f) => { read++; return found(rule, f, fs.readFileSync(path.join(ROOT, f), 'utf8'), seen) })
  assert.deepStrictEqual(copies, [], `${rule.name}: written again outside ${rule.source}; import it, or list the place in scripts/rules.manifest.js with the reason`)
  assert.deepStrictEqual(rule.elsewhere.filter((e) => !seen.has(e)), [], `${rule.name}: a listed exception is no longer there`)
}

// The lines this step took out are caught if they come back.
const rule = (name) => RULES.find((r) => r.name === name)
for (const [name, line] of [
  ['literal', "const lit = (v) => v === undefined ? 'void 0' : JSON.stringify(v)"],
  ['literal', 'const lit = JSON.stringify'],
  ['literal', 'consts.push(`const FILL=buildDefaultsApplier(${JSON.stringify(ir.fillSchema)})`)'],
  ['pointer', '  if (local) return !!(rootDefs && rootDefs[local[1]])'],
  ['pointer', "const segm = decodeURIComponent(raw).replace(/~1/g, '/').replace(/~0/g, '~')"],
]) assert.strictEqual(found(rule(name), 'lib/ir/new.mjs', line, new Set()).length, 1, `${name}: ${line}`)

console.log(`test_rule_copies: ${RULES.length} rules, ${read} files read, no copy outside the list`)
