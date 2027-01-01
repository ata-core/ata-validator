'use strict'

// How the fragment of a `$ref` is read, on every entry.
//
// A JSON Pointer in a fragment is percent-decoded whole, once, then split at
// `/`, then `~1` and `~0` are read (RFC 6901, section 6). A fragment that does
// not decode (an escape that is not two hex digits, bytes that are not UTF-8)
// is read as written. Every engine, pass and module writer had a reader of
// its own, and three things followed:
//
// - `{"$defs":{"a%25":{"type":"string"}},"$ref":"#/$defs/a%25"}`: the pointer
//   names `a%`, which is not there. The interpreted engine failed the
//   reference; generated code, JSON text, the buffer entry and a written
//   module compared the text as written, found `a%25` and accepted "x".
//   `#/$defs/a~0b` with a definition named `a~0b` went the same way.
// - `#/$defs/a%zz`, `a%C3`, `a%E0%A4%A`, `a%` and a lone surrogate before `%`:
//   the interpreted engine threw URIError out of validate(), and so did
//   every call of a default Validator where no definition has that name.
// - A definition named `#`, reached by `%23`: a module written with
//   removeAdditional threw `(_ataRm || _ataRm) is not a function` on its first
//   call, because the reader it carries cut the reference at every `#`.
//
// Each row below says where the reference must land, by the rule written out
// here without the package. The interpreted engine is held to that, and every
// other entry to the interpreted engine, errors included where the entry
// gives them. The rows run in child processes: code generation on or blocked,
// the addon or ATA_NO_NATIVE=1, the small twin on or off.
//
//   node tests/test_ref_fragment.js

const assert = require('node:assert')
const { spawnSync } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const Module = require('node:module')

const ROOT = path.join(__dirname, '..')
const J = JSON.stringify

if (process.argv[2] !== 'cell') {
  let rows = 0
  for (const blocked of [false, true]) {
    for (const native of [true, false]) {
      for (const twin of [false, true]) {
        const name = `${blocked ? 'code generation blocked' : 'code generation on'}, ${native ? 'addon' : 'ATA_NO_NATIVE=1'}, small twin ${twin ? 'on' : 'off'}`
        const env = { ...process.env, ATA_NO_SMALL_TWIN: twin ? '' : '1' }
        if (native) delete env.ATA_NO_NATIVE; else env.ATA_NO_NATIVE = '1'
        const r = spawnSync(process.execPath, [...(blocked ? ['--disallow-code-generation-from-strings'] : []), __filename, 'cell', blocked ? 'blocked' : 'eval'], { encoding: 'utf8', env, cwd: ROOT, maxBuffer: 1 << 26 })
        assert.strictEqual(r.status, 0, `${name}: exit ${r.status}, signal ${r.signal}\n${r.stdout.slice(-3000)}${r.stderr.slice(-3000)}`)
        const m = /CELL (\d+) rows, (\d+) answers/.exec(r.stdout)
        assert.ok(m, `${name}: no count\n${r.stdout.slice(-2000)}`)
        rows = Number(m[1])
        console.log(`  ${name}: ${m[1]} schemas, ${m[2]} answers alike`)
      }
    }
  }
  cli()
  console.log(`test_ref_fragment: ok, ${rows} schemas in 8 processes`)
  return
}

const BLOCKED = process.argv[3] === 'blocked'
// What a writer writes does not depend on the addon or on the twin: the
// writers run in the two processes that have the addon and no twin.
const WRITERS = process.env.ATA_NO_SMALL_TWIN === '1' && process.env.ATA_NO_NATIVE !== '1'
const { Validator } = require(ROOT)
const build = require(path.join(ROOT, 'build.js'))

// ---------- the rule, written without the package ----------

const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k)
const NOTHING = Symbol('nothing')
function follow (root, fragment) {
  let text = fragment
  try { text = decodeURIComponent(fragment) } catch { /* as written */ }
  if (text === '') return root
  if (text[0] !== '/') return NOTHING
  let at = root
  for (const raw of text.slice(1).split('/')) {
    const name = raw.replace(/~1/g, '/').replace(/~0/g, '~')
    if (at === null || typeof at !== 'object' || !own(at, name)) return NOTHING
    at = at[name]
  }
  return at
}

// ---------- the rows ----------

// [the reference's last part as written, the definitions there are, a
// definition inside a definition: { a: { <name>: ... } }]
const PARTS = [
  ['n', ['n']],
  ['%23', ['#', '%23']],
  ['a%23b', ['a#b', 'a%23b']],
  ['a%2Fb', ['a/b', 'a%2Fb'], ['a', 'b']],
  ['a%7E1b', ['a/b', 'a~1b', 'a%7E1b']],
  ['a%7E0b', ['a~b', 'a~0b', 'a%7E0b']],
  ['a~0b', ['a~b', 'a~0b']],
  ['a~0b', ['a~0b']],
  ['a~1b', ['a~1b']],
  ['%2525', ['%25', '%', '%2525']],
  ['a%25', ['a%25', 'a%']],
  ['a%25', ['a%25']],
  ['a%25', ['a%']],
  ['a%zz', ['a%zz', 'a%25zz']],
  ['a%zz', ['a%25zz']],
  ['a%C3', ['a%C3', 'a\u00c3']],
  ['a%C3', ['a\u00c3']],
  ['a%E0%A4%A', ['a%E0%A4%A']],
  ['a%E0%A4%A', []],
  ['a%', ['a%', 'a%25']],
  ['a%', ['a%25']],
  ['\udbff%', ['\udbff%', '\udbff%25']],
  ['\udbff%', []],
  ['\udbff%41', ['\udbffA', '\udbff%41']],
  ['a%20b', ['a b', 'a%20b']],
  ['%C3%A9', ['\u00e9', '%C3%A9']],
  ['a%2Fb%25', ['a/b%', 'a%2Fb%25', 'a%2Fb%'], ['a', 'b%']],
  ['a%7E1b%25', ['a/b%', 'a~1b%', 'a%7E1b%25']],
  ['%zz%23', ['%zz%23', '%zz#']],
  ['a%2541', ['a%41', 'aA', 'a%2541']],
]
const copy = (x) => JSON.parse(J(x))
const rows = []
for (const [part, names, inner] of PARTS) {
  for (const d7 of [false, true]) {
    const key = d7 ? 'definitions' : '$defs'
    const ref = '#/' + key + '/' + part
    const head = () => (d7 ? { $schema: 'http://json-schema.org/draft-07/schema#' } : {})
    const marks = names.map((n) => 'at ' + n).concat(inner ? ['at ' + inner.join(', then ')] : [])
    const defs = (leaf) => { const D = {}; for (const n of names) D[n] = leaf('at ' + n); if (inner) D[inner[0]] = { [inner[1]]: leaf('at ' + inner.join(', then ')) }; return D }
    const label = `${J(part)}, definitions ${J(names)}${inner ? ' and ' + J(inner) : ''}${d7 ? ', draft-07' : ''}`
    const plain = (mark) => ({ const: mark })
    const values = [...marks, 'at nothing', 1, null, {}]
    rows.push({ label: label + ', the root', ref, key, schema: { ...head(), [key]: defs(plain), $ref: ref }, docs: values, mark: (d) => d })
    rows.push({ label: label + ', a property', ref, key, schema: { ...head(), [key]: defs(plain), properties: { k: { $ref: ref } } }, docs: values.map((d) => ({ k: d })).concat([{}, 1]), mark: (d) => (d !== null && typeof d === 'object' && 'k' in d ? d.k : undefined) })
    // A definition that refers to itself, with a default to fill, a value to
    // convert and, closed, a key to remove.
    for (const closed of [false, true]) {
      const rec = (mark) => { const o = { type: 'object', properties: { p: { $ref: ref }, t: { const: mark }, d: { type: 'string', default: 'filled' }, n: { type: 'integer' } }, required: ['t'] }; if (closed) o.additionalProperties = false; return o }
      const docs = []
      for (const m of marks.concat(['at nothing'])) docs.push({ t: m }, { t: m, p: { t: m } }, { t: m, p: { t: 'wrong' } }, { t: m, zz: 1 }, { t: m, p: { t: m, zz: 1, n: '5' } }, { t: m, n: '7' }, { t: m, d: 1 })
      docs.push(1, {}, { p: {} })
      const l = label + (closed ? ', closed' : '') + ', recursive'
      rows.push({ label: l + ', the root', ref, key, passes: true, schema: { ...head(), [key]: defs(rec), $ref: ref }, docs })
      rows.push({ label: l + ', a property', ref, key, passes: true, schema: { ...head(), type: 'object', [key]: defs(rec), properties: { k: { $ref: ref } } }, docs: docs.map((d) => ({ k: d })).concat([{}, 1]) })
    }
  }
}

// ---------- the entries ----------

const load = (src) => { const m = new Module(path.join(ROOT, 'tests', '__ref_fragment.cjs')); m.paths = []; m._compile(src, m.id); return m.exports }
const firstOf = (ex) => { const list = Array.isArray(ex) ? ex : ex.validators || ex.default || ex; const v = Array.isArray(list) ? list[0] : list; return (d) => (typeof v === 'function' ? v(d) : v.validate(d)) }
const REFUSAL = /no validator could be generated|cannot be compiled into a standalone module|cannot be written as a module|could not be generated/
// A writer's answer: a module, or null for a refusal (null, or an Error that says so).
const written = (f) => { try { const src = f(); return src === null || src === undefined ? null : load(src) } catch (e) { assert.ok(e instanceof Error && REFUSAL.test(e.message), 'a writer refuses with its own Error, and threw ' + (e && e.stack)); return null } }
const warmed = (v, n, call) => { const ds = [{}, [], null, 1, 'x', { a: 1 }]; for (let i = 0; i < n; i++) call(v, ds[i % ds.length]); return v }
const bytes = (d) => Buffer.from(J(d))

let answers = 0
let refused = 0
function check (row) {
  const S = () => copy(row.schema)
  const at = (what) => `${row.label} | ${J(row.schema)} | ${what}`
  // The interpreted engine, which must not throw, and must land where the rule says.
  let ref
  assert.doesNotThrow(() => { ref = new Validator(S(), { engine: 'interpreter' }) }, at('new Validator, interpreted'))
  const want = row.docs.map((d) => { let r; assert.doesNotThrow(() => { r = ref.validate(copy(d)) }, at('the interpreted engine, ' + J(d))); return r })
  if (row.mark) {
    const landing = follow(row.schema, row.ref.slice(1))
    row.docs.forEach((d, i) => {
      const m = row.mark(d)
      if (m === undefined) return
      const rule = landing !== NOTHING && landing !== null && typeof landing === 'object' && landing.const === m
      assert.strictEqual(want[i].valid, rule, at(`the rule says ${rule} for ${J(d)}, the interpreted engine ${want[i].valid}`))
      if (landing === NOTHING) assert.strictEqual(want[i].errors[0].keyword, '$ref', at('a reference to nothing fails as $ref'))
    })
  }
  const same = (name, make, { errors = true, json = false } = {}) => {
    let p
    assert.doesNotThrow(() => { p = make() }, at(name + ', built'))
    row.docs.forEach((d, i) => {
      if (json && d === undefined) return
      let got
      assert.doesNotThrow(() => { got = p(copy(d)) }, at(`${name}, ${J(d)}`))
      answers++
      if (typeof got === 'boolean') { assert.strictEqual(got, want[i].valid, at(`${name}, ${J(d)}`)); return }
      assert.strictEqual(got.valid, want[i].valid, at(`${name}, ${J(d)}`))
      if (errors) assert.deepStrictEqual(got.errors, want[i].errors, at(`${name}, the errors for ${J(d)}`))
    })
  }
  const V = (o) => new Validator(S(), o)
  same('validate', () => { const v = V(); return (d) => v.validate(d) })
  same('validate, a Validator for each call', () => (d) => V().validate(d))
  same('isValidObject', () => { const v = V(); return (d) => v.isValidObject(d) })
  for (const n of [120, 650]) {
    same(`validate after ${n} calls`, () => { const v = warmed(V(), n, (x, d) => x.validate(d)); return (d) => v.validate(d) })
    same(`isValidObject after ${n} calls`, () => { const v = warmed(V(), n, (x, d) => x.isValidObject(d)); return (d) => v.isValidObject(d) })
  }
  same('the interpreted engine after 1100 calls', () => { const v = warmed(V({ engine: 'interpreter' }), 1100, (x, d) => x.validate(d)); return (d) => v.validate(d) })
  same('the interpreted engine after 1100 calls, isValidObject', () => { const v = warmed(V({ engine: 'interpreter' }), 1100, (x, d) => x.isValidObject(d)); return (d) => v.isValidObject(d) })
  // An error of a JSON text entry also says where in the text it stands, so its verdict and keywords are held.
  const words = (r) => ({ valid: r.valid, errors: r.errors.map((e) => [e.keyword, e.instancePath, e.schemaPath]) })
  const wantWords = want.map(words)
  const sameWords = (name, make) => {
    let p
    assert.doesNotThrow(() => { p = make() }, at(name + ', built'))
    row.docs.forEach((d, i) => { let got; assert.doesNotThrow(() => { got = p(copy(d)) }, at(`${name}, ${J(d)}`)); answers++; assert.deepStrictEqual(words(got), wantWords[i], at(`${name}, ${J(d)}`)) })
  }
  sameWords('validateJSON', () => { const v = V(); return (d) => v.validateJSON(J(d)) })
  sameWords('validateJSON after 650 calls', () => { const v = warmed(V(), 650, (x, d) => x.validateJSON(J(d))); return (d) => v.validateJSON(J(d)) })
  sameWords('validateAndParse', () => { const v = V(); return (d) => v.validateAndParse(bytes(d)) })
  same('isValidJSON', () => { const v = V(); return (d) => v.isValidJSON(J(d)) })
  same('isValidJSON after 650 calls', () => { const v = warmed(V(), 650, (x, d) => x.isValidJSON(J(d))); return (d) => v.isValidJSON(J(d)) })
  same('isValid(Buffer)', () => { const v = V(); return (d) => v.isValid(bytes(d)) })
  same('isValid(Buffer) of 9 KB', () => { const v = V(); return (d) => v.isValid(Buffer.from(J(d) + ' '.repeat(9000))) })
  same('isValid(Buffer) after 650 calls', () => { const v = warmed(V(), 650, (x, d) => x.isValid(bytes(d))); return (d) => v.isValid(bytes(d)) })

  if (!WRITERS) return
  // The writers: a module that answers as the interpreted engine does, or a refusal.
  const moduleOf = (name, f, how) => {
    const m = written(f)
    if (m === null) { refused++; return }
    const call = how(m)
    row.docs.forEach((d, i) => { let got; assert.doesNotThrow(() => { got = call(copy(d)) }, at(`${name}, ${J(d)}`)); answers++; assert.strictEqual(typeof got === 'boolean' ? got : got.valid, want[i].valid, at(`${name}, ${J(d)}`)) })
    return m
  }
  {
    const m = written(() => build.toStandaloneModule(S(), { format: 'cjs' }))
    if (m === null) refused++
    else {
      row.docs.forEach((d, i) => {
        let got; let ok
        assert.doesNotThrow(() => { got = m.validate(copy(d)); ok = m.isValid(copy(d)) }, at(`module, ${J(d)}`))
        answers++
        assert.strictEqual(ok, want[i].valid, at(`module, isValid, ${J(d)}`))
        assert.deepStrictEqual(words(got).errors.map(J).sort(), wantWords[i].errors.map(J).sort(), at(`module, the errors for ${J(d)}`))
      })
    }
  }
  moduleOf('module, plainErrors', () => build.toStandaloneModule(S(), { format: 'cjs', plainErrors: true }), (m) => (d) => m.validate(d))
  moduleOf('module, abortEarly', () => build.toStandaloneModule(S(), { format: 'cjs', abortEarly: true }), (m) => (d) => m.validate(d))
  moduleOf('bundleStandalone', () => build.bundleStandalone([S()], { format: 'cjs' }), firstOf)
  moduleOf('bundleCompact', () => build.bundleCompact([S()], { format: 'cjs' }), firstOf)

  // The passes, where the schema gives them something to do: the module
  // leaves the document as the interpreted engine with the option leaves it.
  if (!row.passes) return
  for (const opt of [{ removeAdditional: true }, { removeAdditional: 'all' }, { removeAdditional: 'failing' }, { useDefaults: true }, { coerceTypes: true }]) {
    const rt = new Validator(S(), { ...opt, engine: 'interpreter' })
    const after = row.docs.map((d) => { const c = copy(d); const r = rt.validate(c); return [r.valid, J(c)] })
    const pass = (name, f, how) => {
      const m = written(f)
      if (m === null) { refused++; return }
      const call = how(m)
      row.docs.forEach((d, i) => { const c = copy(d); let got; assert.doesNotThrow(() => { got = call(c) }, at(`${name} ${J(opt)}, ${J(d)}`)); answers++; assert.deepStrictEqual([got.valid, J(c)], after[i], at(`${name} ${J(opt)}, ${J(d)}: the verdict and the document afterwards`)) })
    }
    pass('module', () => build.toStandaloneModule(S(), { format: 'cjs', ...opt }), (m) => (d) => m.validate(d))
    pass('bundleStandalone', () => build.bundleStandalone([S()], { format: 'cjs', ...opt }), firstOf)
    pass('bundleCompact', () => build.bundleCompact([S()], { format: 'cjs', ...opt }), firstOf)
    const v = new Validator(S(), opt)
    row.docs.forEach((d, i) => { const c = copy(d); const got = v.validate(c); answers++; assert.deepStrictEqual([got.valid, J(c)], after[i], at(`validate ${J(opt)}, ${J(d)}`)) })
  }
}

// The same reference into a document the caller registers: the fragment is
// the one of the row, behind the document's address.
function across (row) {
  if (row.passes) return
  const ID = 'https://e.com/a'
  const doc = () => copy({ ...(row.schema.$schema ? { $schema: row.schema.$schema } : {}), $id: ID, [row.key]: row.schema[row.key] })
  const root = () => { const r = row.schema.$schema ? { $schema: row.schema.$schema } : {}; if (row.schema.$ref) r.$ref = ID + row.ref; else r.properties = { k: { $ref: ID + row.ref } }; return r }
  const at = (what) => `${row.label}, into a registered document | ${J(root())} | ${what}`
  const local = new Validator(copy(row.schema), { engine: 'interpreter' })
  const want = row.docs.map((d) => local.validate(copy(d)).valid)
  const same = (name, make) => {
    let p
    assert.doesNotThrow(() => { p = make() }, at(name + ', built'))
    row.docs.forEach((d, i) => { let got; assert.doesNotThrow(() => { got = p(copy(d)) }, at(`${name}, ${J(d)}`)); answers++; assert.strictEqual(typeof got === 'boolean' ? got : got.valid, want[i], at(`${name}, ${J(d)}`)) })
  }
  const V = (o) => new Validator(root(), { ...o, schemas: [doc()] })
  same('the interpreted engine', () => { const v = V({ engine: 'interpreter' }); return (d) => v.validate(d) })
  same('validate', () => { const v = V(); return (d) => v.validate(d) })
  same('validate after 650 calls', () => { const v = warmed(V(), 650, (x, d) => x.validate(d)); return (d) => v.validate(d) })
  same('isValidObject after 650 calls', () => { const v = warmed(V(), 650, (x, d) => x.isValidObject(d)); return (d) => v.isValidObject(d) })
  same('isValidJSON', () => { const v = V(); return (d) => v.isValidJSON(J(d)) })
  same('isValid(Buffer)', () => { const v = V(); return (d) => v.isValid(bytes(d)) })
  same('addSchema', () => { const v = new Validator(root()); v.addSchema(doc()); return (d) => v.validate(d) })
  if (!WRITERS) return
  const m = written(() => build.toStandaloneModule(root(), { format: 'cjs', schemas: [doc()] }))
  if (m === null) refused++
  else same('module', () => (d) => m.validate(d))
}

// `node tests/test_ref_fragment.js cell eval <text>`: only the rows whose label holds the text.
const ONLY = process.argv[4]
for (const row of rows) { if (ONLY && !row.label.includes(ONLY)) continue; check(row); across(row) }

// ---------- the three reports, by name ----------

const kw = (r) => (r.valid ? 'valid' : r.errors.map((e) => e.keyword).join(','))
{
  // The pointer names `a%`, and only `a%25` is there.
  const s = () => ({ $defs: { 'a%25': { type: 'string' } }, $ref: '#/$defs/a%25' })
  const v = new Validator(s())
  assert.strictEqual(kw(v.validate('x')), '$ref')
  assert.strictEqual(kw(new Validator(s(), { engine: 'interpreter' }).validate('x')), '$ref')
  assert.strictEqual(v.isValidObject('x'), false)
  assert.strictEqual(v.isValidJSON('"x"'), false)
  assert.strictEqual(v.isValid(Buffer.from('"x"')), false)
  assert.strictEqual(kw(warmed(new Validator(s()), 650, (x, d) => x.validate(d)).validate('x')), '$ref')
  assert.strictEqual(build.toStandaloneModule(s(), { format: 'cjs' }), null, 'no module for a reference to nothing')
  // Written correctly, a name that holds `%` is reached.
  const t = () => ({ $defs: { 'a%': { type: 'string' } }, $ref: '#/$defs/a%25' })
  assert.strictEqual(kw(new Validator(t()).validate('x')), 'valid')
  assert.strictEqual(kw(new Validator(t()).validate(1)), 'type')
  if (!BLOCKED) assert.strictEqual(kw(load(build.toStandaloneModule(t(), { format: 'cjs' })).validate(1)), 'type')
  // The same with a tilde: `~0` is `~`, and `a~0b` is not the name.
  const u = () => ({ $defs: { 'a~0b': { type: 'string' } }, $ref: '#/$defs/a~0b' })
  assert.strictEqual(kw(new Validator(u()).validate('x')), '$ref')
  assert.strictEqual(new Validator(u()).isValidJSON('"x"'), false)
  assert.strictEqual(kw(warmed(new Validator(u()), 650, (x, d) => x.validate(d)).validate('x')), '$ref')
}
for (const name of ['a%zz', 'a%C3', 'a%E0%A4%A', 'a%', '\udbff%']) {
  // Read as written: the definition of that name is the one meant.
  for (const s of [() => ({ $defs: { [name]: { type: 'string' } }, $ref: '#/$defs/' + name }), () => ({ $defs: { [name]: { type: 'object', properties: { p: { $ref: '#/$defs/' + name } } } }, properties: { k: { $ref: '#/$defs/' + name } } })]) {
    const one = s().$ref ? ['x', 1] : [{ k: { p: {} } }, { k: { p: 1 } }]
    for (const o of [{}, { engine: 'interpreter' }]) {
      const v = new Validator(s(), o)
      assert.strictEqual(kw(v.validate(one[0])), 'valid', J(name))
      assert.strictEqual(kw(v.validate(one[1])), 'type', J(name))
      for (let i = 0; i < 450; i++) v.validate(i)
      assert.strictEqual(kw(v.validate(one[1])), 'type', J(name))
    }
    if (!BLOCKED) assert.strictEqual(kw(load(build.toStandaloneModule(s(), { format: 'cjs' })).validate(one[1])), 'type', J(name))
  }
  // And with no such definition it is a reference to nothing, as any other.
  const none = new Validator({ $defs: {}, properties: { k: { $ref: '#/$defs/' + name } } })
  assert.strictEqual(kw(none.validate({ k: 1 })), '$ref', J(name))
  assert.strictEqual(kw(none.validate({})), 'valid', J(name))
}
{
  // An `$id` whose fragment does not decode is no reason to throw either.
  assert.doesNotThrow(() => new Validator({ $id: 'https://e.com/a#%zz', type: 'string' }, { engine: 'interpreter' }).validate('x'))
  assert.doesNotThrow(() => new Validator({ $id: 'https://e.com/a#%zz', type: 'string' }).validate('x'))
}
{
  // strictSchema reads the reference as validation does: it compared the
  // text as written, and refused one with an escape.
  const s = (name, ref) => ({ $defs: { [name]: { type: 'string' } }, $ref: '#/$defs/' + ref })
  for (const [name, ref] of [['a b', 'a%20b'], ['a%', 'a%25'], ['a%zz', 'a%zz'], ['a/b', 'a%7E1b']]) assert.strictEqual(kw(new Validator(s(name, ref), { strictSchema: true }).validate('x')), 'valid', J(ref))
  for (const [name, ref] of [['a%25', 'a%25'], ['a%20b', 'a%20b']]) assert.throws(() => new Validator(s(name, ref), { strictSchema: true }).validate('x'), /does not resolve in this document/, J(ref))
}
{
  // ata-validator/compat points a fragment-only key where a document does not
  // hold it, and fills defaults behind a reference.
  const Ajv = require(path.join(ROOT, 'compat.js'))
  const filled = (name, ref) => { const d = { k: {} }; new Ajv({ useDefaults: true, validateSchema: false }).compile({ type: 'object', $defs: { [name]: { type: 'object', properties: { d: { default: 1 } } } }, properties: { k: { $ref: '#/$defs/' + ref } } })(d); return J(d) }
  for (const [name, ref] of [['a%', 'a%25'], ['a%zz', 'a%zz'], ['a b', 'a%20b'], ['n', 'n']]) assert.strictEqual(filled(name, ref), '{"k":{"d":1}}', J(ref))
  const ajv = new Ajv(); ajv.addSchema({ type: 'string' }, '#/$defs/a%25')
  assert.strictEqual(ajv.compile({ $defs: { 'a%': { type: 'number' } }, $ref: '#/$defs/a%25' })(1), true, 'the document holds the definition itself')
  assert.strictEqual(ajv.compile({ $ref: '#/$defs/a%25' })('x'), true, 'the registered one')
}
if (!BLOCKED) {
  // parse() of a module: the copy keeps the names the reference's target
  // declares, and a document that holds `a%25` as well does not lend it its.
  const s = { type: 'object', properties: { k: { $ref: '#/$defs/a%25' } }, additionalProperties: false, $defs: { 'a%': { type: 'object', properties: { x: { type: 'number' } }, additionalProperties: false }, 'a%25': { type: 'object', properties: { y: {} }, additionalProperties: false } } }
  const m = load(build.toStandaloneModule(s, { format: 'cjs', parse: true }))
  assert.strictEqual(J(m.parse({ k: { x: 1 } })), '{"k":{"x":1}}')
}
if (!BLOCKED) {
  // A definition named `#`, and each pass a module carries as a closure.
  const s = () => ({ $defs: { '#': { type: 'object', properties: { x: { $ref: '#/$defs/%23' }, d: { default: 1 }, n: { type: 'integer' } }, additionalProperties: false } }, $ref: '#/$defs/%23' })
  for (const opt of [{ removeAdditional: true }, { removeAdditional: 'all' }, { removeAdditional: 'failing' }, { useDefaults: true }, { coerceTypes: true }]) {
    const m = load(build.toStandaloneModule(s(), { format: 'cjs', ...opt }))
    const a = { zz: 1, n: '3', x: { q: 1, n: '4' } }; const b = copy(a)
    const got = m.validate(a); const want = new Validator(s(), { ...opt, engine: 'interpreter' }).validate(b)
    assert.deepStrictEqual([got.valid, J(a)], [want.valid, J(b)], J(opt))
  }
  assert.strictEqual(J((() => { const d = { zz: 1, x: { q: 1 } }; load(build.toStandaloneModule(s(), { format: 'cjs', removeAdditional: true })).validate(d); return d })()), '{"x":{}}')
  assert.strictEqual(J((() => { const d = { x: {} }; load(build.toStandaloneModule(s(), { format: 'cjs', useDefaults: true })).validate(d); return d })()), '{"x":{"d":1},"d":1}')
  assert.strictEqual(J((() => { const d = { n: '3', x: { n: '4' } }; load(build.toStandaloneModule(s(), { format: 'cjs', coerceTypes: true })).validate(d); return d })()), '{"n":3,"x":{"n":4}}')

  // Where the reader a module carries finds nothing the build's reader found,
  // the pass is not built from the module's own text: the build refuses, and
  // hands out no module that throws on its first call.
  const carried = require(path.join(ROOT, 'lib/local-refs.js'))
  const real = carried.targetsOf
  carried.targetsOf = () => () => null
  try {
    for (const opt of [{ removeAdditional: true }, { removeAdditional: 'failing' }, { useDefaults: true }, { coerceTypes: true }]) {
      for (const [name, f] of [['toStandaloneModule', () => build.toStandaloneModule(s(), { format: 'cjs', ...opt })], ['bundleStandalone', () => build.bundleStandalone([s()], { format: 'cjs', ...opt })], ['bundleCompact', () => build.bundleCompact([s()], { format: 'cjs', ...opt })]]) {
        assert.throws(f, (e) => e instanceof Error && /cannot be compiled into a standalone module for this schema: the pass is not built from the schema text the module carries/.test(e.message), `${name} ${J(opt)}`)
      }
    }
  } finally { carried.targetsOf = real }
  assert.ok(load(build.toStandaloneModule(s(), { format: 'cjs', removeAdditional: true })).validate({ x: {} }).valid)
}

console.log(`CELL ${rows.length} rows, ${answers} answers${BLOCKED ? ', code generation blocked' : ''}, ${refused} refusals by a writer`)

// ---------- the command line ----------

function cli () {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ata-ref-fragment-'))
  const run = (args) => spawnSync(process.execPath, [path.join(ROOT, 'bin/ata.js'), ...args], { cwd: dir, encoding: 'utf8' })
  try {
    const recursive = (name, ref) => ({ $defs: { [name]: { type: 'object', properties: { x: { $ref: '#/$defs/' + ref } }, additionalProperties: false } }, $ref: '#/$defs/' + ref })
    let n = 0
    for (const [name, ref] of [['#', '%23'], ['a%', 'a%25'], ['a%zz', 'a%zz'], ['a%', 'a%']]) {
      const file = `s${n++}.schema.json`
      fs.writeFileSync(path.join(dir, file), J(recursive(name, ref)))
      for (const flag of ['--remove-additional', '--use-defaults', '--coerce-types']) {
        const out = 'o' + n + flag
        const r = run(['build', file, '-f', 'cjs', flag, '--out-dir', out])
        assert.strictEqual(r.status, 0, `ata build ${flag} for a definition named ${J(name)}: ${r.stdout}${r.stderr}`)
        const m = require(path.join(dir, out, file.replace('.schema.json', '.compiled.cjs')))
        const d = { x: {}, zz: 1 }
        assert.strictEqual(m.validate(d).valid, flag === '--remove-additional', `${flag}, ${J(name)}`)
        if (flag === '--remove-additional') assert.strictEqual(J(d), '{"x":{}}')
      }
      const v = run(['validate', file, '-d', '{"x":{"x":{}}}'])
      assert.ok(!/URIError/.test(v.stdout + v.stderr), `ata validate for ${J(ref)}: ${v.stdout}${v.stderr}`)
    }
    // A reference to nothing: no module, and no URIError either.
    fs.writeFileSync(path.join(dir, 'none.schema.json'), J({ $defs: { 'a%25': { type: 'string' } }, $ref: '#/$defs/a%25' }))
    const r = run(['build', 'none.schema.json', '-f', 'cjs', '--out-dir', 'none'])
    assert.ok(/skipped .*does not resolve/.test(r.stdout + r.stderr) && !fs.existsSync(path.join(dir, 'none', 'none.compiled.cjs')), `ata build for a reference to nothing: exit ${r.status} ${r.stdout}${r.stderr}`)
    const b = run(['build', `s2.schema.json`, '-f', 'cjs', '--target', 'bun', '--out-dir', 'bun'])
    assert.ok(!/URIError/.test(b.stdout + b.stderr), `ata build --target bun for a fragment that does not decode: ${b.stdout}${b.stderr}`)
    console.log('  the command line: ata build with each pass, ata validate, --target bun')
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
}
