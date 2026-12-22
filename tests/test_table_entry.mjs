// The Validator over the keyword-table core (lib/core/table/entry.mjs), the
// 2.0 browser and worker Validator from 2.0.0-rc.2: a schema that needs what is not registered is
// refused at the first call and at every call after it, by every method and
// whatever the document, until the piece is there. An option that needs a
// piece is refused in the constructor.
import assert from 'node:assert'
import fs from 'node:fs'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { Validator } from '../lib/core/table/entry.mjs'
import { Validator as Today } from '../lib/core/entry.mjs'
import { PIECE, OPTIONS } from './_table_pieces.mjs'
const require = createRequire(import.meta.url)
const load1 = (n) => Object.values(require(`../lib/features/${n}.js`))[0]
const refused = (f, piece, label) => assert.throws(f, (e) => e.message.startsWith('ata2: ') && e.message.endsWith(` needs 'ata-validator/features/${piece}'`), label)

// Every method that answers for a document.
const METHODS = { validate: (v, d) => v.validate(d), isValidObject: (v, d) => v.isValidObject(d), validateJSON: (v, d) => v.validateJSON(JSON.stringify(d)), isValidJSON: (v, d) => v.isValidJSON(JSON.stringify(d)), '~standard': (v, d) => v['~standard'].validate(d) }
for (const V of [Validator, Today]) assert.deepStrictEqual(Object.getOwnPropertyNames(V.prototype).filter((k) => k !== 'constructor' && k !== 'addSchema' && k[0] !== '_').sort(), Object.keys(METHODS).sort(), 'every method that answers is tried')
const valid = (r) => r === true || r.valid === true || !!r && typeof r === 'object' && 'value' in r
// Constructed without a word, then refused by each method, twice over: {} reaches no keyword below a property.
const refusedAtCalls = (schema, piece) => {
  const label = JSON.stringify(schema)
  for (const [name, call] of Object.entries(METHODS)) { const v = new Validator(schema); for (const d of [{}, { a: 1 }, 1, {}]) refused(() => call(v, d), piece, `${label}, ${name} of ${JSON.stringify(d)}`) }
}

// ---- nothing registered
{
  const plain = { type: 'object', properties: { a: { type: 'string' } }, required: ['a'] }
  const v = new Validator(plain)
  assert.deepStrictEqual([v.isValidObject({ a: 'x' }), v.isValidObject({}), v.validate({}).errors.length, v.isValidJSON('{"a":"x"}'), v.isValidJSON('{'), v.validateJSON('{"a":1}').valid, v.validateJSON('{').errors[0].keyword, v['~standard'].validate({ a: 1 }).issues.length], [true, false, 1, true, false, false, '__parse__', 1])
  assert.strictEqual(new Validator(JSON.stringify(plain)).isValidObject({ a: 'x' }), true, 'a schema as JSON text')
  for (const s of [true, {}]) assert.strictEqual(new Validator(s).isValidObject(1), true)
  assert.strictEqual(new Validator(false).isValidObject(1), false)
  for (const [schema, piece] of [
    [{ pattern: 'a' }, 'pattern'], [{ properties: { a: { items: { uniqueItems: true } } } }, 'uniqueItems'], [{ format: 'email' }, 'formats'], [{ format: 'uri' }, 'uri'],
    [{ properties: { a: { $ref: '#/$defs/a' } }, $defs: { a: { unevaluatedItems: false } } }, 'unevaluated'],
    [Object.create({ pattern: 'a' }), 'pattern'], [Object.defineProperty({}, 'pattern', { value: 'a' }), 'pattern'],
    // the message keyword, where no document has reached and behind a reference
    [{ errorMessage: 'no' }, 'errorMessages'], [{ properties: { a: { items: { errorMessage: 'no' } } } }, 'errorMessages'], [{ properties: { a: { $ref: '#/$defs/a' } }, $defs: { a: { errorMessage: 'no' } } }, 'errorMessages'],
  ]) refusedAtCalls(schema, piece)
  // Text that is no JSON is no document: it is answered as invalid, as by the entry of 2.0.0-rc.1, and the engine is not asked.
  for (const V of [Today, Validator]) { const v = new V({ format: 'email' }); assert.deepStrictEqual([v.isValidJSON('{'), v.validateJSON('{').valid, v.validateJSON('{').errors[0].keyword], [false, false, '__parse__']) }
  for (const [o, piece] of [[{ coerceTypes: true }, 'coerceTypes'], [{ removeAdditional: true }, 'removeAdditional'], [{ verbose: true }, 'verbose'], [{ richErrors: true }, 'richErrors'], [{ useDefaults: true }, 'defaults'], [{ assertFormat: false }, 'formatsOff'], [{ schemas: { 'http://x.test/a': {} } }, 'resources'], [{ baseURI: 'http://x.test/b' }, 'resources'], [{ abortEarly: true }, 'abortEarly']]) refused(() => new Validator({}, o), piece, JSON.stringify(o))
  assert.throws(() => new Validator({}, { nope: 1 }), /^Error: ata2: option nope$/)
  // One the caller's object does not list, inherited or not enumerable, is refused by the first call, and so is it by the entry of 2.0.0-rc.1.
  for (const how of [(o) => Object.create(o), (o) => Object.defineProperties({}, Object.fromEntries(Object.entries(o).map(([k, value]) => [k, { value }])))]) for (const o of [{ coerceTypes: true }, { removeAdditional: true }, { useDefaults: true }, { assertFormat: false }]) {
    for (const call of Object.values(METHODS)) { for (const d of [{}, 1, {}]) assert.throws(() => call(new Validator({}, how(o)), d), /^Error: ata2: option \w+ needs 'ata-validator\/features\/\w+'$/, JSON.stringify(o)); assert.throws(() => call(new Today({}, how(o)), {}), /^Error: ata2: /) }
  }
  // Set after the constructor, an option is refused by the first call.
  for (const [k, text] of [['removeAdditional', /features\/removeAdditional'$/], ['coerceTypes', /features\/coerceTypes'$/], ['schemas', /features\/resources'$/]]) for (const [name, call] of Object.entries(METHODS)) { const o = {}; const v = new Validator({}, o); o[k] = true; for (const d of [{}, 1]) assert.throws(() => call(v, d), text, name) }
  // Every option of the entry's own table is refused by a piece's name, or is one this class carries itself.
  {
    const src = fs.readFileSync(new URL('../lib/core/table/entry.mjs', import.meta.url), 'utf8')
    const options = [.../const OPT = \{ __proto__: null, ([^}]+)\}/.exec(src)[1].matchAll(/(\w+):/g)].map((m) => m[1])
    const VALUE = { assertFormat: false, schemas: { 'http://x.test/a': {} }, formats: { even: (s) => s.length % 2 === 0 }, baseURI: 'http://x.test/b' }
    assert.strictEqual(options.length, 11)
    // patternFallback is refused as an unknown option, whatever its value (tests/test_pattern_fallback_v2.js).
    assert.throws(() => new Validator({}, { patternFallback: 'reject' }), { message: 'ata2: option patternFallback' })
    options.splice(options.indexOf('patternFallback'), 1)
    const OWN = ['formats']
    for (const o of options) {
      const make = () => new Validator({ format: 'even' }, { [o]: VALUE[o] ?? true })
      if (!OWN.includes(o)) assert.throws(make, /^Error: ata2: .* needs 'ata-validator\/features\/\w+'$/, o)
      else assert.strictEqual(make().isValidObject('abc'), o !== 'formats', o)
    }
  }
  refused(() => new Validator({}).addSchema({ $id: 'http://x.test/a' }), 'resources', 'addSchema')
  for (const s of [{ $ref: '#/$defs/no' }, { properties: { a: { $ref: '#/$defs/no' } } }]) for (const [name, call] of Object.entries(METHODS)) for (const v = new Validator(s), ds = [{}, { a: 1 }, {}]; ds.length;) assert.throws(() => call(v, ds.pop()), /^Error: ata2: cannot resolve \$ref #\/\$defs\/no: add its schema by addSchema\(\) or the schemas option, with 'ata-validator\/features\/resources', or 'ata-validator\/features\/lax' beside it$/, name)
  for (const f of [null, {}, { checks: {} }]) assert.throws(() => Validator.use(f), TypeError)
  // An object with a name and no piece's `e` is taken for a feature of the Node Validators, and refused by its name.
  assert.throws(() => Validator.use({ name: 'x' }), { name: 'Error', message: 'ata2: feature x is the require() form, import it' })
  console.log('ok: a keyword or a reference that needs a piece is refused by every method at every call, and an option in the constructor, by its name')
}

// ---- a schema changed after the constructor: read at the first call, as it is
// then, and not after it. The same answers as the entry of 2.0.0-rc.1.
{
  const make = () => ({ properties: { a: { type: 'string' }, b: { properties: { c: { type: 'string' } } } } })
  const DOCS = [{ a: 1 }, { a: 'x' }, {}, { b: { c: 1 } }, { b: { c: 'x' } }, 1]
  const CHANGES = {
    'a type': (s) => { s.properties.a.type = 'number' },
    'a node replaced': (s) => { s.properties.b = { properties: { c: { enum: [1] } } } },
    'a node replaced further in': (s) => { s.properties.b.properties.c = { minimum: 1, type: 'number' } },
    'a keyword dropped': (s) => { delete s.properties.a.type },
    'a keyword added': (s) => { s.required = ['b'] },
    'a reference': (s) => { s.properties.a = { $ref: '#/$defs/n' }; s.$defs = { n: { type: 'number' } } },
  }
  for (const [what, change] of Object.entries(CHANGES)) for (const [name, call] of Object.entries(METHODS)) {
    const before = (V) => { const s = make(); const v = new V(s); change(s); return DOCS.map((d) => valid(call(v, d))) }
    const after = (V) => { const s = make(); const v = new V(s); call(v, {}); change(s); return DOCS.map((d) => valid(call(v, d))) }
    const never = (V) => { const v = new V(make()); return DOCS.map((d) => valid(call(v, d))) }
    assert.deepStrictEqual(before(Validator), before(Today), `${what} before the first call, ${name}`)
    assert.notDeepStrictEqual(before(Validator), never(Validator), `${what}: the documents do not tell it apart`)
    assert.deepStrictEqual(after(Validator), after(Today), `${what} after the first call, ${name}`)
    assert.deepStrictEqual(after(Validator), never(Validator), `${what} after the first call, ${name}`)
  }
  // `pattern` is built into the entry of 2.0.0-rc.1 and a piece here: where that
  // entry reads it, this one refuses, and where it does not, neither does this.
  for (const [name, call] of Object.entries(METHODS)) for (const at of [(s) => s.properties.a, (s) => s.properties.b.properties.c]) {
    const s = make(); const t = make(); const v = new Validator(s); const w = new Today(t); at(s).pattern = at(t).pattern = '^y'
    assert.deepStrictEqual([{ a: 'x', b: { c: 'x' } }, { a: 'y', b: { c: 'y' } }].map((d) => valid(call(w, d))), [false, true], name)
    for (const d of [{}, { a: 'x' }, {}]) refused(() => call(v, d), 'pattern', `pattern added before the first call, ${name}`)
    const s2 = make(); const t2 = make(); const v2 = new Validator(s2); const w2 = new Today(t2); call(v2, {}); call(w2, {}); at(s2).pattern = at(t2).pattern = '^y'
    for (const d of [{ a: 'x' }, { b: { c: 'x' } }]) assert.deepStrictEqual([valid(call(v2, d)), valid(call(w2, d))], [true, true], `pattern added after the first call, ${name}`)
  }
  console.log('ok: a schema changed before the first call is read as it is then, and one changed after it is not read again, as by the entry of 2.0.0-rc.1')
}

// ---- a piece registered late: after the constructor, and after a call that
// was refused. The next call answers, on both.
{
  const { uniqueItems } = require('../lib/features/uniqueItems.js'); const { uri } = require('../lib/features/uri.js')
  for (const [V, late] of [[Today, [uniqueItems, uri]], [Validator, [PIECE.uniqueItems, PIECE.uri]]]) {
    const S = [[{ properties: { a: { uniqueItems: true } } }, { a: [1, 1] }, { a: [1] }], [{ properties: { a: { format: 'uri' } } }, { a: 'no' }, { a: 'http://x.test/' }]]
    const waiting = S.flatMap(([s, bad, good]) => Object.values(METHODS).flatMap((call) => [0, 1].map((asked) => { const v = new V(s); const std = v['~standard']; if (asked) for (let i = 0; i < 2; i++) assert.throws(() => call(v, {}), /^Error: ata2: /); return { v, std, call, bad, good } })))
    V.use(...late)
    for (const { v, std, call, bad, good } of waiting) assert.deepStrictEqual([valid(call(v, {})), valid(call(v, bad)), valid(call(v, good)), valid(std.validate(bad)), valid(std.validate(good))], [true, false, true, false, true])
  }
  console.log('ok: a piece registered after the constructor, or after a refused call, serves the next call, as on the entry of 2.0.0-rc.1')
}

// ---- the resources registered: a reference waits for addSchema, and only that
Validator.use(PIECE.resources)
{
  const DOC = { $id: 'http://x.test/a', type: 'string' }
  const S = { properties: { a: { $ref: 'http://x.test/a' } } }
  for (const [name, call] of Object.entries(METHODS)) {
    const v = new Validator(S)
    // {} never reaches the reference. Twice: the refusal is not used up.
    for (const d of [{}, { a: 1 }, {}, 1]) assert.throws(() => call(v, d), /^Error: ata2: cannot resolve \$ref http:\/\/x\.test\/a: add its schema by addSchema\(\) or the schemas option, with 'ata-validator\/features\/resources', or 'ata-validator\/features\/lax' beside it$/, `${name} of ${JSON.stringify(d)}`)
    v.addSchema(DOC)
    assert.deepStrictEqual([valid(call(v, {})), valid(call(v, { a: 1 })), valid(call(v, { a: 'x' }))], [true, false, true], name)
    assert.throws(() => v.addSchema(DOC), /Cannot add schema after compilation/)
  }
  refused(() => { const v = new Validator(S); v.addSchema({ ...DOC, pattern: 'x' }); v.isValidObject({}) }, 'pattern', 'a piece only the added document needs, at the first call')
  // A reference that resolves in place to nothing the schema holds may be brought by a document too, and a built validator takes one.
  const w = new Validator({ $ref: '#/$defs/a', $defs: { a: { type: 'number' } } }); w.addSchema(DOC); assert.strictEqual(w.isValidObject(1), true)
  console.log('ok: with the resources registered an unresolved reference is refused at the first call by every method, also for a document that never reaches it')
}

// ---- lax registered: the reference fails where it stands
Validator.use(PIECE.lax)
{
  const S = { properties: { a: { $ref: 'http://x.test/a' } } }
  for (const V of [Today, Validator]) {
    const v = new V(S)
    assert.deepStrictEqual([v.isValidObject({}), v.isValidObject({ a: 1 }), v.validate({ a: 1 }).errors.map((e) => e.message)], [true, false, ['cannot resolve $ref http://x.test/a']])
    const w = new V(S); w.addSchema({ $id: 'http://x.test/a', type: 'number' }); assert.strictEqual(w.isValidObject({ a: 1 }), true)
    assert.throws(() => new V({ not: S }).isValidObject({}), /^Error: ata2: cannot resolve/, 'where the failure could accept')
  }
  console.log('ok: with lax registered it fails in place, as the entry of 2.0.0-rc.1 does')
}

// ---- every option, alone and together, on this class and on the entry of 2.0.0-rc.1
{
  const names = ['defaults', 'coerceTypes', 'removeAdditional', 'richErrors', 'verbose', 'errorMessages', 'formatsOff', 'draft7', 'patterns', 'metaschemas', 'formats', 'uniqueItems', 'uri']
  Today.use(...names.map(load1))
  Validator.use(...Object.values(PIECE), ...Object.values(OPTIONS), (await import('../lib/core/table/pieces/formatsOff.mjs')).formatsOff)
  const S = { type: 'object', properties: { n: { type: 'integer', default: 3 }, s: { type: 'string', format: 'email' }, m: { type: 'string', minLength: 2, errorMessage: 'two or more' } }, patternProperties: { '^x': { type: 'number' } }, additionalProperties: false, required: ['n'] }
  const D7 = 'http://json-schema.org/draft-07/schema#'; const D4 = 'http://json-schema.org/draft-04/schema#'
  const SCHEMAS = {
    plain: S,
    'a key on the linear engine': { ...S, patternProperties: { '^(x+)+$': { type: 'number', default: 1 } } },
    'draft-07': { ...S, $schema: D7, properties: { ...S.properties, l: { items: [{ type: 'integer', default: 1 }], additionalItems: false } }, dependencies: { s: ['m'] } },
    'draft-04': { ...S, $schema: D4, id: 'http://x.test/r', properties: { ...S.properties, n: { type: 'integer', default: 3, minimum: 3, exclusiveMinimum: true } } },
    '2019-09': { ...S, $schema: 'https://json-schema.org/draft/2019-09/schema', properties: { ...S.properties, l: { items: [{ type: 'integer' }], additionalItems: false } } },
    nullable: { ...S, properties: { ...S.properties, n: { type: 'integer', nullable: true, default: 3 } } },
    'a document': { ...S, properties: { ...S.properties, d: { $ref: 'http://x.test/d' }, l: { $ref: 'rel' } } },
  }
  const DOCS = { 'http://x.test/d': { $id: 'http://x.test/d', type: 'object', properties: { k: { type: 'integer', default: 1 }, e: { format: 'email' } }, additionalProperties: false } }
  const ADDED = { $id: 'http://x.test/rel', items: { type: 'integer' } }
  const docs = () => [{}, { n: '4' }, { n: 'x' }, { n: null }, { n: 3 }, { n: 1, s: 'q' }, { n: 4, s: 'a@b.co', m: 'ab' }, { m: 'a' }, { xa: '1', y: 2 }, { xx: '1', x: 'q' }, { y: 1 }, 5, '5', { n: 1.5, m: 1, s: 1 }, { n: 4, l: ['1', 2] }, { n: 4, l: [1] }, { n: 4, d: { k: '1', z: 1, e: 'q' } }, { n: 4, d: {} }]
  const ONE = { useDefaults: true, coerceTypes: true, removeAdditional: true, richErrors: true, verbose: true, assertFormat: false, abortEarly: true, baseURI: 'http://x.test/b' }
  const keys = Object.keys(ONE); let n = 0; const seen = new Set()
  for (const [label, schema] of Object.entries(SCHEMAS)) for (let bits = 0; bits < 1 << keys.length; bits++) {
    const o = Object.fromEntries(keys.filter((_, i) => bits >> i & 1).map((k) => [k, ONE[k]]))
    if (label === 'a document') o.schemas = DOCS
    const make = (V) => { const v = new V(schema, { ...o }); if (label === 'a document') v.addSchema(ADDED); return v }
    const a = make(Today); const b = make(Validator); const x = docs(); const y = docs()
    for (let i = 0; i < x.length; i++) {
      const say = `${label}, ${JSON.stringify(o)} on ${JSON.stringify(docs()[i])}`
      const p = a.validate(x[i]); const q = b.validate(y[i]); n++
      const P = JSON.stringify([p.valid, p.errors, x[i]]); seen.add(P)
      assert.strictEqual(JSON.stringify([q.valid, q.errors, y[i]]), P, say)
      const z = docs()[i]; const w = docs()[i]
      assert.strictEqual(b.isValidObject(z), a.isValidObject(w), say); assert.deepStrictEqual(z, w, say)
    }
  }
  assert.ok(seen.size > 300, `${seen.size} different answers`)
  console.log(`ok: every set of ${keys.length} options answers ${n} documents as on the entry of 2.0.0-rc.1, ${seen.size} different answers, in six spellings and with documents`)
}

// ---- a shipped feature that changes the document, without the step the
// pieces share, is refused by its name
{
  const src = `import { Validator } from ${JSON.stringify(new URL('../lib/core/table/entry.mjs', import.meta.url).href)}
import f from ${JSON.stringify(new URL('../lib/features/coerceTypes.js', import.meta.url).href)}
let r; try { Validator.use(f.coerceTypes); r = new Validator({ type: 'number' }, { coerceTypes: true }).validate('1') } catch (e) { r = e.message } console.log(r)`
  assert.strictEqual(execFileSync(process.execPath, ['--input-type=module', '-e', src], { encoding: 'utf8' }).trim(), 'ata2: feature coerceTypes is the require() form, import it')
}

// ---- idn-hostname and idn-email: checks only where IDNA2008 is
{
  const at = (p) => JSON.stringify(new URL(p, import.meta.url).href)
  for (const piece of ['formats', 'formatIdnEmail', 'formatIdnHostname']) for (const idna of [false, true]) {
    const src = `${idna ? `import ${at('../idna.mjs')}\n` : ''}import { Validator } from ${at('../lib/core/table/entry.mjs')}
import { ${piece} as f } from ${at(`../lib/core/table/pieces/${piece}.mjs`)}
Validator.use(f)
console.log(JSON.stringify(['idn-email', 'idn-hostname'].map((format) => { try { const v = new Validator({ format }); return [v.isValidObject('a@b.co'), v.isValidObject('b.co')] } catch (e) { return e.message } })))`
    // A format the piece has no check for needs the formats piece; one it has needs IDNA2008.
    const no = (f) => piece == 'formats' || piece == (f == 'idn-email' ? 'formatIdnEmail' : 'formatIdnHostname') ? `ata2: format ${f} needs 'ata-validator/idna'` : `ata2: format ${f} needs 'ata-validator/features/formats'`
    const want = [idna && piece !== 'formatIdnHostname' ? [true, false] : no('idn-email'), idna && piece !== 'formatIdnEmail' ? [false, true] : no('idn-hostname')]
    assert.deepStrictEqual(JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', src], { encoding: 'utf8' })), want, `${piece}, IDNA2008 ${idna ? 'loaded' : 'not loaded'}`)
  }
  // The shipped features under those pieces ask nobody for IDNA2008 here, so they are refused by name, the name each
  // carries, which is formats for one format's own file too.
  for (const n of ['formats', 'formatIdnEmail', 'formatIdnHostname']) assert.throws(() => Validator.use(load1(n)), { message: 'ata2: feature formats is the require() form, import it' }, n)
  console.log('ok: an idn format is refused until IDNA2008 is loaded')
}

// ---- codegen: a hot validator goes over to generated code, with the same answers
{
  Validator.use((await import('../lib/core/table/pieces/codegen.mjs')).codegen)
  const v = new Validator({ type: 'object', properties: { n: { type: 'integer' } }, required: ['n'] }, { coerceTypes: true })
  const w = new Today({ type: 'object', properties: { n: { type: 'integer' } }, required: ['n'] }, { coerceTypes: true })
  const before = v.isValidObject({ n: 1 }) && v._engine
  assert.strictEqual(await v._tierUp(), true)
  assert.notStrictEqual(v._engine, before)
  for (const d of [() => ({ n: 1 }), () => ({ n: '1' }), () => ({ n: 'x' }), () => ({}), () => 1]) { const x = d(); const y = d(); assert.strictEqual(JSON.stringify([v.validate(x).valid, v.validate(x).errors, x]), JSON.stringify([w.validate(y).valid, w.validate(y).errors, y])); assert.strictEqual(v.isValidObject(d()), w.isValidObject(d())) }
  console.log('ok: the codegen feature takes a hot validator over, with the same answers')
}
