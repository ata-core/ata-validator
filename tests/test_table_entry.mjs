// The Validator over the keyword-table core (lib/core/table/entry.mjs), which
// nothing public reaches yet: what is missing is refused in the constructor,
// and a reference that waits for a document is refused by every method at the
// first call, whether or not the document gets there.
import assert from 'node:assert'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import { Validator } from '../lib/core/table/entry.mjs'
import { Validator as Today } from '../index.v2.browser.mjs'
import { PIECE } from './_table_pieces.mjs'
const require = createRequire(import.meta.url)
const refused = (f, piece, label) => assert.throws(f, (e) => e.message.startsWith('ata2: ') && e.message.endsWith(` needs 'ata-validator/features/${piece}'`), label)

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
  ]) refused(() => new Validator(schema), piece, JSON.stringify(schema))
  for (const [o, piece] of [[{ coerceTypes: true }, 'coerceTypes'], [{ removeAdditional: true }, 'removeAdditional'], [{ verbose: true }, 'verbose'], [{ richErrors: true }, 'richErrors'], [{ useDefaults: true }, 'defaults'], [{ assertFormat: false }, 'formatsOff'], [{ schemas: { 'http://x.test/a': {} } }, 'resources']]) refused(() => new Validator({}, o), piece, JSON.stringify(o))
  assert.throws(() => new Validator({}, { nope: 1 }), /^Error: ata2: option nope$/)
  // Every option of the entry's own table is refused by a piece's name, or is one this class carries itself.
  {
    const src = fs.readFileSync(new URL('../lib/core/table/entry.mjs', import.meta.url), 'utf8')
    const options = /const KNOWN = new Set\('([^']+)'/.exec(src)[1].split(' ')
    const VALUE = { assertFormat: false, schemas: { 'http://x.test/a': {} }, formats: { even: (s) => s.length % 2 === 0 }, baseURI: 'http://x.test/b' }
    const OWN = ['abortEarly', 'baseURI', 'formats']
    for (const o of options) {
      const make = () => new Validator({ format: 'even' }, { [o]: VALUE[o] ?? true })
      if (!OWN.includes(o)) assert.throws(make, /^Error: ata2: .* needs 'ata-validator\/features\/\w+'$/, o)
      else assert.strictEqual(make().isValidObject('abc'), o !== 'formats', o)
    }
  }
  refused(() => new Validator({}).addSchema({ $id: 'http://x.test/a' }), 'resources', 'addSchema')
  for (const s of [{ $ref: '#/$defs/no' }, { properties: { a: { $ref: '#/$defs/no' } } }]) assert.throws(() => new Validator(s), /^Error: ata2: cannot resolve \$ref #\/\$defs\/no$/, 'no document can bring it: refused at once')
  for (const f of [null, {}, { name: 'x' }, { checks: {} }]) assert.throws(() => Validator.use(f), TypeError)
  console.log('ok: a keyword, an option or a reference that needs a piece is refused in the constructor, by its name')
}

// ---- the resources registered: a reference waits for addSchema, and only that
Validator.use(PIECE.resources)
{
  const DOC = { $id: 'http://x.test/a', type: 'string' }
  const S = { properties: { a: { $ref: 'http://x.test/a' } } }
  const METHODS = { validate: (v, d) => v.validate(d), isValidObject: (v, d) => v.isValidObject(d), validateJSON: (v, d) => v.validateJSON(JSON.stringify(d)), isValidJSON: (v, d) => v.isValidJSON(JSON.stringify(d)), '~standard': (v, d) => v['~standard'].validate(d) }
  const own = Object.getOwnPropertyNames(Validator.prototype).filter((k) => k !== 'constructor' && k !== 'addSchema' && k[0] !== '_')
  assert.deepStrictEqual(own.sort(), Object.keys(METHODS).sort(), 'every method that answers is tried')
  for (const [name, call] of Object.entries(METHODS)) {
    const v = new Validator(S)
    // {} never reaches the reference. Twice: the refusal is not used up.
    for (const d of [{}, { a: 1 }, {}, 1]) assert.throws(() => call(v, d), /^Error: ata2: cannot resolve \$ref http:\/\/x\.test\/a$/, `${name} of ${JSON.stringify(d)}`)
    v.addSchema(DOC)
    const valid = (r) => r === true || r.valid === true || 'value' in Object(r)
    assert.deepStrictEqual([valid(call(v, {})), valid(call(v, { a: 1 })), valid(call(v, { a: 'x' }))], [true, false, true], name)
    assert.throws(() => v.addSchema(DOC), /Cannot add schema after compilation/)
  }
  refused(() => new Validator({ properties: { a: { $ref: 'http://x.test/a' }, b: { pattern: 'x' } } }), 'pattern', 'another piece is still refused in the constructor')
  refused(() => { const v = new Validator(S); v.addSchema({ ...DOC, pattern: 'x' }); v.isValidObject({}) }, 'pattern', 'a piece only the added document needs, at the first call')
  // A reference that resolves in place to nothing the schema holds may be brought by a document too, and a built validator takes one.
  const w = new Validator({ $ref: '#/$defs/a', $defs: { a: { type: 'number' } } }); w.addSchema(DOC); assert.strictEqual(w.isValidObject(1), true)
  console.log('ok: with the resources registered an unresolved reference is refused at the first call by every method, also for a document that never reaches it')
}

// ---- lax registered, as lib/core/table/index.mjs does and the entry that
// ships has built in: the reference fails where it stands
Validator.use(PIECE.lax)
{
  const S = { properties: { a: { $ref: 'http://x.test/a' } } }
  for (const V of [Today, Validator]) {
    const v = new V(S)
    assert.deepStrictEqual([v.isValidObject({}), v.isValidObject({ a: 1 }), v.validate({ a: 1 }).errors.map((e) => e.message)], [true, false, ['cannot resolve $ref http://x.test/a']])
    const w = new V(S); w.addSchema({ $id: 'http://x.test/a', type: 'number' }); assert.strictEqual(w.isValidObject({ a: 1 }), true)
    assert.throws(() => new V({ not: S }).isValidObject({}), /^Error: ata2: cannot resolve/, 'where the failure could accept')
  }
  console.log('ok: with lax registered it fails in place, as the entry that ships does')
}

// ---- the option features that ship, on this class
{
  const f = (n) => require(`../lib/features/${n}.js`)[n]
  const names = ['defaults', 'coerceTypes', 'removeAdditional', 'richErrors', 'verbose', 'errorMessages', 'formatsOff', 'draft7']
  const load = (n) => Object.values(require(`../lib/features/${n}.js`))[0]
  const old = names.map(load)
  Today.use(...old, f('formats'))
  Validator.use(...Object.values(PIECE), ...old.filter((x) => x.name !== 'draft7'))
  const S = { type: 'object', properties: { n: { type: 'integer', default: 3 }, s: { type: 'string', format: 'email' }, m: { type: 'string', minLength: 2, errorMessage: 'two or more' } }, patternProperties: { '^x': { type: 'number' } }, additionalProperties: false, required: ['n'] }
  const docs = () => [{}, { n: '4' }, { n: 'x' }, { s: 'q' }, { m: 'a' }, { xa: '1', y: 2 }, { y: 1 }, 5, { n: 1.5, m: 1, s: 1 }]
  let n = 0
  for (const o of [{}, { useDefaults: true }, { coerceTypes: true }, { removeAdditional: true }, { richErrors: true }, { verbose: true }, { assertFormat: false }, { abortEarly: true }, { baseURI: 'http://x.test/b' }, { useDefaults: true, coerceTypes: true, removeAdditional: true, richErrors: true, verbose: true }]) {
    const a = new Today(S, o); const b = new Validator(S, o)
    const x = docs(); const y = docs()
    for (let i = 0; i < x.length; i++) { n++; const p = a.validate(x[i]); const q = b.validate(y[i]); assert.deepStrictEqual(JSON.parse(JSON.stringify([q.valid, q.errors, y[i]])), JSON.parse(JSON.stringify([p.valid, p.errors, x[i]])), `${JSON.stringify(o)} on ${JSON.stringify(docs()[i])}`) }
  }
  console.log(`ok: the option features answer ${n} documents as on the entry that ships`)
}
