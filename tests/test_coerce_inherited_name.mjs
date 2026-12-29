// coerceTypes with a name on Object.prototype that the document lacks: plain
// data pollution, no getter, no Proxy. The pass written as code asked
// Object.prototype when the code was written, not when it ran, so a name put
// there later counted as the document's own: `Object.prototype.size = "5"`
// made `{ a: 1 }` valid under `required: ['size']` and wrote `size: 5` onto
// it, and a nested object was coerced inside Object.prototype's own value.
// The interpreter refused. Every place coercion runs is held to that here.
import assert from 'node:assert'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const blocked = process.execArgv.includes('--disallow-code-generation-from-strings')

const CASES = [
  ['a required scalar', { type: 'object', properties: { size: { type: 'integer' } }, required: ['size'] }, 'size', () => '5', { size: '1' }, true],
  ['a required array', { type: 'object', properties: { tags: { type: 'array' } }, required: ['tags'] }, 'tags', () => 'x', { tags: ['y'] }, 'array'],
  ['a required object', { type: 'object', properties: { o: { type: 'object', properties: { n: { type: 'integer' } }, required: ['n'] } }, required: ['o'] }, 'o', () => ({ n: '5' }), { o: { n: '1' } }, true],
  ['an optional scalar', { type: 'object', properties: { size: { type: 'integer' }, a: { type: 'integer' } }, required: ['a'] }, 'size', () => '5', { size: '1', a: 1 }, true],
]

const makers = []
const add = (name, make) => makers.push([name, make])
const { Validator } = require('../index.js')
add('Node entry, validate()', (s, c) => { const v = new Validator(s, { coerceTypes: c }); return (d) => v.validate(d).valid })
add('Node entry, isValidObject()', (s, c) => { const v = new Validator(s, { coerceTypes: c }); return (d) => v.isValidObject(d) })
add('Node entry, interpreter', (s, c) => { const v = new Validator(s, { coerceTypes: c, engine: 'interpreter' }); return (d) => v.validate(d).valid })
add('lite', (s, c) => { const v = new (require('../lite.js').Validator)(s, { coerceTypes: c }); return (d) => v.validate(d).valid })
for (const f of ['index.browser.mjs', 'index.edge.mjs']) {
  const { Validator: V } = await import('../' + f)
  add(f, (s, c) => { const v = new V(s, { coerceTypes: c }); return (d) => v.validate(d).valid })
}
const { coerceTypes: tablePiece } = await import('../lib/core/table/pieces/coerceTypes.mjs')
for (const f of ['index.v2.browser.mjs', 'index.v2.core.mjs']) {
  const { Validator: V } = await import('../' + f)
  V.use(tablePiece)
  add(f, (s, c) => { const v = new V(s, { coerceTypes: c }); return (d) => v.validate(d).valid })
}
{
  const { Validator: V } = await import('../index.v2.edge.mjs')
  V.use(require('../lib/features/coerceTypes.js').coerceTypes)
  add('ata-validator/v2/verdict-core', (s, c) => { const v = new V(s, { coerceTypes: c }); return (d) => v.validate(d).valid })
}
{
  const Compat = require('../compat.js')
  add('compat', (s, c) => { const v = new Compat({ coerceTypes: c, strict: false }).compile(s); return (d) => v(d) })
}
{
  const { compileClosures } = await import('../lib/ir/index.mjs')
  add('ata-validator/ir compileClosures', (s, c) => { const v = compileClosures(s, { coerceTypes: c }); return (d) => v.validate(d).valid })
}
// A standalone bundle writes the same pass into the module. Bundling needs
// code generation.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ata-coerce-inherited-'))
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }))
let n = 0
if (!blocked) {
  add('bundleStandalone', (s, c) => {
    const f = path.join(dir, `b${n++}.cjs`)
    fs.writeFileSync(f, Validator.bundleStandalone([s], { coerceTypes: c }))
    const fn = require(f)[0]
    return (d) => { const r = fn(d); return typeof r === 'boolean' ? r : r.valid }
  })
}

let checked = 0
for (const [name, make] of makers) {
  for (const [label, schema, key, value, good, mode] of CASES) {
    const check = make(structuredClone(schema), mode)
    // Warmed, so an engine that moves to generated code has moved.
    for (let i = 0; i < 50; i++) assert.strictEqual(check(structuredClone(good)), true, `${name}, ${label}: the document with its own name is valid`)
    const doc = { a: 1 }
    Object.prototype[key] = value()
    let valid, after
    try { valid = check(doc) } finally { after = JSON.stringify(Object.prototype[key]); delete Object.prototype[key] }
    assert.ok(!Object.hasOwn(doc, key), `${name}, ${label}: Object.prototype.${key} was written onto the document as its own`)
    assert.strictEqual(after, JSON.stringify(value()), `${name}, ${label}: the value on Object.prototype was coerced`)
    if (label !== 'an optional scalar') assert.strictEqual(valid, false, `${name}, ${label}: a document without ${key} passed required because Object.prototype has it`)
    checked++
  }
}
console.log(`ok: coerceTypes leaves a name only Object.prototype has alone, ${checked} cases${blocked ? ' with code generation blocked' : ''}`)
if (!blocked) {
  const { spawnSync } = require('node:child_process')
  const r = spawnSync(process.execPath, ['--disallow-code-generation-from-strings', fileURLToPath(import.meta.url)], { stdio: 'inherit' })
  assert.strictEqual(r.status, 0, 'with code generation blocked')
}
