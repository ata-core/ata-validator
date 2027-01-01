'use strict'
// The functions that stay in this process take the constant helpers (the uri
// walker, the email scanner, the own-name tests and the rest, lib/js-compiler.js
// LIVE_RT) from one compile per process, where each compiled function used to
// declare its own copy: the light verdict of compileToJSCodegen and the
// combined program that is not written out. The error function of
// compileToJSCodegenWithErrors keeps its copy, since its closure names go into
// written modules. This holds three things.
//
// 1. Each shared text declares exactly the names it is bound by, has no free
//    name but globals and the names of helpers hoisted before it, and keeps no
//    `let` or `var` binding a generated body could read back.
// 2. The answers are the ones of the text that is written out, on every
//    document of the suite: the light verdict against the full compile's
//    verdict (which keeps the helpers as text), the combined program against
//    the one it writes out, and the error function, unchanged, against its
//    own source.
// 3. Two schemas share one copy, and the written text still carries the
//    helpers.
process.env.ATA_NO_SMALL_TWIN = '1'
const assert = require('assert')
const path = require('path')
const ROOT = path.join(__dirname, '..')
const jc = require(path.join(ROOT, 'lib/js-compiler.js'))
const { compileSafe } = jc._internal
const suite = require('./suite-loader')
const acorn = require('acorn')

const { _live } = jc._internal
const bool = (r) => r === true || !!(r && r.valid)
const errs = (r) => JSON.stringify(r && r.errors)
let schemas = 0, answers = 0
const diffs = []
const run = (f, d) => { try { return f(d) } catch (e) { return 'throw ' + e.constructor.name } }
function compare (schema, docs, where) {
  let light, full, comb, emit, wErr
  try {
    light = jc.compileToJSCodegen(schema, null, null, {})
    full = jc.compileToJSCodegen(schema, null, null, { full: true })
    comb = jc.compileToJSCombined(schema, { valid: true, errors: [] }, null)
    const e = jc.compileToJSCombined(schema, { valid: true, errors: [] }, null, null, { emit: true })
    emit = e && new Function(...e.names, require('../lib/schema-text').plain(e.source))(...e.values) // eslint-disable-line no-new-func
    wErr = jc.compileToJSCodegenWithErrors(schema, null)
  } catch { return }
  schemas++
  // A helper compile that failed would decline the schema to the interpreter,
  // which answers the same: the light verdict and the combined program must
  // compile wherever the written forms do.
  if (!light !== !full) diffs.push(`${where}: the light verdict ${light ? 'compiled' : 'declined'}, the full one did not`)
  if (!comb !== !emit) diffs.push(`${where}: the combined program ${comb ? 'compiled' : 'declined'}, the written one did not`)
  const fromText = wErr && wErr._errSource ? new Function('__ataSafeRe', 'd', '_all', require('../lib/schema-text').plain(wErr._errSource)) : null // eslint-disable-line no-new-func
  for (const d of docs) {
    if (light && full) { answers++; const a = run(light, d), b = run(full, d); if (a !== b) diffs.push(`${where}: verdict ${a} against ${b}`) }
    if (comb && emit) { answers++; const a = run(comb, d), b = run(emit, d); if (bool(a) !== bool(b) || errs(a) !== errs(b)) diffs.push(`${where}: combined`) }
    if (wErr && fromText) { answers++; const a = run((x) => wErr(x, true), d), b = run((x) => fromText(compileSafe, x, true), d); if (bool(a) !== bool(b) || errs(a) !== errs(b)) diffs.push(`${where}: errors`) }
  }
}
for (const dialect of ['draft2020-12', 'draft2019-09', 'draft7']) {
  const sets = [suite.files(dialect, { which: 'all' }), suite.files(dialect, { dir: 'optional', which: 'assertion' })]
  for (const { file, cases } of sets.flat()) for (const g of cases) {
    if (g.externalSchemas || typeof g.schema !== 'object') continue
    compare(g.schema, g.tests.map((t) => t.data), `${dialect}/${file}: ${g.description}`)
  }
}
// Every helper in LIVE_RT reached, beside the suite: each format the
// generators write a helper for, uniqueItems, a closed object's key loop.
const formats = ['email', 'uri', 'uri-reference', 'url', 'date', 'date-time', 'time', 'uuid', 'ipv4', 'ipv6', 'idn-hostname', 'idn-email', 'hostname']
const docs = ['a@b.co', 'not an email', 'http://x.y/z', 'www.example.com', '2020-01-01', '2020-13-01T00:00:00Z', '12:00:00Z', '123e4567-e89b-12d3-a456-426614174000', '1.2.3.4', '::1', 'bücher.example', 'ü@bücher.example', 1, null]
for (const f of formats) compare({ type: 'object', properties: { a: { type: 'string', format: f }, b: { type: 'string', format: f } }, required: ['a'] }, docs.map((x) => ({ a: x, b: x })), `format ${f}`)
compare({ type: 'array', uniqueItems: true }, [[1, 2], [1, 1], [{ a: 1 }, { a: 1 }]], 'uniqueItems')
const closed = { type: 'object', additionalProperties: false, properties: {} }
for (let i = 0; i < 12; i++) closed.properties['k' + i] = { type: 'integer' }
compare(closed, [{ k0: 1 }, { k0: 1, x: 2 }, { k3: 'a' }], 'closed object')

if (diffs.length) { console.error(diffs.slice(0, 10).join('\n')); assert.fail(`${diffs.length} answers differ`) }
assert.ok(schemas > 1000 && answers > 15000, `${schemas} schemas, ${answers} answers`)

// 1. The texts.
const declared = (ast) => ast.body.flatMap((s) => s.type === 'FunctionDeclaration' ? [s.id.name] : s.type === 'VariableDeclaration' ? s.declarations.map((x) => x.id.name) : [])
const walk = (n, f) => { if (!n || typeof n.type !== 'string') return; f(n); for (const k in n) { const v = n[k]; if (Array.isArray(v)) v.forEach((x) => walk(x, f)); else if (v && typeof v.type === 'string') walk(v, f) } }
function freeNames (ast) {
  const decl = new Set(), free = new Set()
  walk(ast, (n) => {
    if ((n.type === 'FunctionDeclaration' || n.type === 'FunctionExpression' || n.type === 'ArrowFunctionExpression')) { if (n.id) decl.add(n.id.name); for (const p of n.params) walk(p, (q) => q.type === 'Identifier' && decl.add(q.name)) }
    if (n.type === 'VariableDeclarator') walk(n.id, (q) => q.type === 'Identifier' && decl.add(q.name))
    if (n.type === 'CatchClause' && n.param) walk(n.param, (q) => q.type === 'Identifier' && decl.add(q.name))
    if (n.type === 'MemberExpression' && !n.computed) n.property.skip = true
    if (n.type === 'Property' && !n.computed) n.key.skip = true
  })
  walk(ast, (n) => { if (n.type === 'Identifier' && !n.skip && !decl.has(n.name) && !(n.name in globalThis) && n.name !== 'Bun') free.add(n.name) })
  return [...free]
}
const OWN = ['_PN', '_OP', '_gp', '_S', '_hop']
const tables = [...Object.values(jc._internal.SHARED_RT), ...Object.values(jc._internal.LIVE_RT)].map((ns) => String(ns).split(',').sort().join(','))
let texts = 0
for (const [code, values] of _live) {
  texts++
  const ast = acorn.parse(code, { ecmaVersion: 2022 })
  const names = declared(ast)
  assert.ok(tables.includes([...names].sort().join(',')), `a shared helper declares ${names.join(',')}, which no table entry binds`)
  assert.strictEqual(values.length, names.length, `values for ${names.join(',')}`)
  for (const s of ast.body) assert.ok(!(s.type === 'VariableDeclaration' && s.kind !== 'const'), `${names.join(',')}: a top-level ${s.kind}`)
  const free = freeNames(ast).filter((x) => !OWN.includes(x))
  assert.deepStrictEqual(free, [], `${names.join(',')}: free names ${free.join(',')}`)
  // A pattern literal inside a function is a new object at each call; one
  // that a top-level declaration holds is shared, so it must keep no lastIndex.
  for (const s of ast.body) if (s.type === 'VariableDeclaration') walk(s, (n) => { if (n.regex) assert.ok(!/[gy]/.test(n.regex.flags), `${names.join(',')}: a shared regular expression with state`) })
}
assert.ok(texts >= 12, `${texts} shared helper texts reached`)

// 3. One copy for two schemas, and the text written out unchanged.
const before = _live.size
const a = jc.compileToJSCodegen({ type: 'string', format: 'email' }, null, null, {})
const b = jc.compileToJSCodegen({ type: 'object', properties: { m: { type: 'string', format: 'email', minLength: 3 } } }, null, null, {})
assert.ok(a('a@b.co') && !a('x') && b({ m: 'a@b.co' }) && !b({ m: 'xyz' }))
assert.strictEqual(_live.size, before, 'a second schema with the same helper compiled it again')
const written = jc.compileToJSCodegen({ type: 'string', format: 'email' }, null, null, { full: true })
assert.ok(/function _em\(/.test(written._preambleSource), 'the written verdict keeps the email helper as text')

// 4. The rule for Bun (on Bun the format helpers are not shared, the own-name ones are), with Bun stood in for.
const bun = JSON.parse(require('child_process').execFileSync(process.execPath, ['-e', `
  globalThis.Bun = {}
  const jc = require(${JSON.stringify(path.join(ROOT, 'lib/js-compiler.js'))})
  const f = jc.compileToJSCodegen({ type: 'object', required: ['m'], properties: { m: { type: 'string', format: 'email' }, u: { type: 'string', format: 'uri' } } }, null, null, {})
  const ok = f({ m: 'a@b.co', u: 'http://x' }) && !f({ m: 'x' }) && !f({}) && !f({ m: 'a@b.co', u: 'no' })
  const l = jc._internal._live
  process.stdout.write(JSON.stringify({ ok, live: l && [...l.keys()] }))`], { env: { ...process.env, ATA_NO_SMALL_TWIN: '1' } }))
assert.ok(bun.ok && bun.live.length > 0, 'on Bun the own-name helpers are shared')
assert.ok(!bun.live.some((c) => /^function _em\(|^const _ufa=/.test(c)), 'on Bun a format helper was shared')
console.log(`ok: shared helpers, ${texts} texts, ${schemas} schemas, ${answers} answers equal to the written text`)
