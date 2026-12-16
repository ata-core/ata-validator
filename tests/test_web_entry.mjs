// The 2.0 browser and worker entry (index.v2.browser.mjs, the Validator of
// lib/core/entry.mjs on the web engine) against the Validator it replaced
// there (index.v2.full.mjs, lib/validator-full.js), which carries every
// schema-decided group.
//
// - With every piece registered, the entry answers each method as the full
//   Validator does, on the official suite and on documents made for it:
//   verdicts, every field of every error in order, and the document after the
//   passes. Under each option, and with each option feature registered.
// - A schema either side refuses is refused by both.
// - With nothing registered, a schema that needs a piece is refused by name,
//   on every call, a format among them, and a schema that needs none answers.
// - ata-validator/load fetches what a schema names and nothing else.
//
// scripts/gate.js holds the same entry to the 1.x Validator from a bundle
// (the `v2 entry` paths). This file runs with the unit suite.
import assert from 'node:assert'
import { createRequire } from 'node:module'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
const require = createRequire(import.meta.url)
const suite = require('./suite-loader.js')
// IDNA2008 registered, as scripts/gate.js does for files it loads by path.
require('../idna.js')
const F = (n, k = n) => require('../lib/features/' + n + '.js')[k]
const PIECES = [F('formats'), F('uri'), F('patterns'), F('uniqueItems'), F('defaults'), F('metaschemas'), F('draft7')]
const OPTION = [F('verbose'), F('coerceTypes'), F('removeAdditional'), F('formatsOff'), F('errorMessages')]

// Two copies of each class: plain errors by default, and rich ones. A feature
// is registered for every validator of a class, so the rich pair is a second
// instance of each module.
const { Validator: Web } = await import('../lib/core/entry.mjs')
const { Validator: WebRich } = await import('../lib/core/entry.mjs?rich')
const { Validator: Bare } = await import('../lib/core/entry.mjs?bare')
const Full = require('../index.v2.full.js').Validator
const fullPath = require.resolve('../lib/validator-full.js')
const fresh = () => { const keep = require.cache[fullPath]; delete require.cache[fullPath]; const V = require(fullPath).Validator; require.cache[fullPath] = keep; return V }
const FullRich = fresh()
Web.use(...PIECES, ...OPTION); Full.use(F('metaschemas'), ...OPTION)
WebRich.use(...PIECES, ...OPTION, F('richErrors')); FullRich.use(F('metaschemas'), ...OPTION, F('richErrors'))
assert.notStrictEqual(Web, WebRich); assert.notStrictEqual(Full, FullRich)

const clone = (d) => { try { return structuredClone(d) } catch { return d } }
const text = (d) => { const t = JSON.stringify(d); return t === undefined ? 'null' : t }
const refusal = (e) => (e && /^ata2:/.test(String(e.message)) ? String(e.message) : null)
// Every method on a fresh copy of the document, and the document as the
// passes left it.
function answers (v, d) {
  const out = []
  for (const m of ['validate', 'isValidObject']) {
    const c = clone(d)
    try { const r = v[m](c); out.push(m === 'validate' ? [r.valid, r.valid ? [] : r.errors] : r, c) } catch (e) { out.push('threw ' + e.constructor.name + ' ' + e.message) }
  }
  try { const r = v.validateJSON(text(d)); out.push([r.valid, r.valid ? r.data : r.errors]) } catch (e) { out.push('threw ' + e.constructor.name + ' ' + e.message) }
  try { out.push(v.isValidJSON(text(d))) } catch (e) { out.push('threw ' + e.constructor.name + ' ' + e.message) }
  return JSON.stringify(out, (k, x) => (typeof x === 'number' && !Number.isFinite(x) ? String(x) : x === undefined ? '__undefined' : x))
}
const extra = [[], [{}], {}, null, 0, 'x', true, { a: 1, b: '2', c: [3] }, ['1', 2, null]]

const BASE = 'https://example.com/base/root.json'
// The option sets, each with how the registry reaches the validator.
const MODES = [
  ['default', () => ({})],
  ['useDefaults: false', () => ({ useDefaults: false })],
  ['useDefaults: true', () => ({ useDefaults: true })],
  ['richErrors: false', () => ({ richErrors: false })],
  ['abortEarly', () => ({ abortEarly: true })],
  ['baseURI', () => ({ baseURI: BASE })],
  ['verbose', () => ({ verbose: true })],
  ['verbose, abortEarly', () => ({ verbose: true, abortEarly: true })],
  ['coerceTypes', () => ({ coerceTypes: true })],
  ['coerceTypes: array', () => ({ coerceTypes: 'array' })],
  ['removeAdditional', () => ({ removeAdditional: true })],
  ['removeAdditional, coerceTypes', () => ({ removeAdditional: true, coerceTypes: true })],
  ['assertFormat: false', () => ({ assertFormat: false })],
  ['assertFormat: false, verbose', () => ({ assertFormat: false, verbose: true })],
  ['formats given', () => ({ formats: { date: (x) => /^\d{4}-\d\d-\d\d$/.test(x), uri: (x) => x.includes(':'), email: (x) => x.includes('@') } })],
]
const st = { groups: 0, runs: 0, refused: 0, docs: 0 }
function compare (A, B, label, schema, docs, opts, reg, added) {
  // Both fill defaults only under `useDefaults: true`, so each side gets
  // exactly the options the mode gives.
  const make = (V) => { const v = new V(schema, reg && !added ? { ...opts, schemas: reg } : opts); if (reg && added) for (const s of Object.values(reg)) { try { v.addSchema(s) } catch (e) { if (e.message !== 'Schema must have $id') throw e } } v.isValidObject(null); return v }
  let a, b, ea, eb
  try { a = make(A) } catch (e) { ea = e }
  try { b = make(B) } catch (e) { eb = e }
  st.runs++
  if (ea || eb) {
    assert.ok(ea && eb, `${label}: the entry ${ea ? 'threw ' + ea.message : 'built'}, the full Validator ${eb ? 'threw ' + eb.message : 'built'}`)
    assert.ok((refusal(ea) === null) === (refusal(eb) === null) && (refusal(ea) !== null || ea.message === eb.message), `${label}: the entry threw ${ea.message}, the full Validator ${eb.message}`)
    st.refused++
    return
  }
  for (const d of docs) { st.docs++; assert.strictEqual(answers(a, d), answers(b, d), `${label}: ${text(d).slice(0, 120)}`) }
}

if (suite.HAVE_SUITE) {
  for (const dialect of Object.keys(suite.DIALECTS)) {
    for (const sel of [{ which: 'all' }, { dir: 'optional', which: 'assertion' }]) {
      for (const g of suite.cases(dialect, sel)) {
        st.groups++
        const reg = g.externalSchemas ? suite.registry(g) : undefined
        const docs = g.tests.map((t) => t.data).concat(extra)
        const label = `${dialect}/${g.file}: ${g.description}`
        for (const [name, opts] of MODES) {
          compare(Web, Full, `${label} [${name}]`, g.schema, docs, opts(), reg, false)
          compare(WebRich, FullRich, `${label} [${name}, rich]`, g.schema, docs, opts(), reg, false)
        }
        if (reg) compare(Web, Full, `${label} [addSchema]`, g.schema, docs, {}, reg, true)
      }
    }
  }
  assert.ok(st.groups > 2000 && st.docs > 400000, 'the suite was read: ' + JSON.stringify(st))
  console.log(`ok: ${st.groups} suite groups under ${MODES.length} option sets, plain and rich, and by addSchema: ${st.runs} validators (${st.refused} refused by both), ${st.docs} documents answered alike by every method`)
} else console.log('skip: the official suite is not checked out')

// ---- made for the entry
{
  const same = (label, schema, docs, opts, reg, added) => compare(Web, Full, label, schema, docs, opts || {}, reg, added)
  // The schema as JSON text.
  { const a = new Web('{"type":"integer"}'), b = new Full('{"type":"integer"}'); assert.strictEqual(answers(a, 1.5), answers(b, 1.5)) }
  // An option the Validator does not know, and a value of undefined.
  for (const V of [Web, Full]) { assert.throws(() => new V({}, { engine: 'interpreter' }), /^Error: ata2: option engine$/); new V({}, { engine: undefined }) }
  // addSchema: what it takes, and that it is refused after the first call.
  for (const V of [Web, Full]) {
    const v = new V({ $ref: 'https://e.com/a.json' })
    for (const bad of [{}, { $id: '' }, { $id: 3 }, { $id: '#name' }, { id: 'https://e.com/a.json' }, null, 'x']) assert.throws(() => v.addSchema(bad), /^Error: Schema must have \$id$/, V.name + ' ' + JSON.stringify(bad))
    v.addSchema({ $id: 'https://e.com/a.json', type: 'string' })
    assert.strictEqual(v.validate(1).valid, false)
    assert.throws(() => v.addSchema({ $id: 'https://e.com/b.json' }), /^Error: Cannot add schema after compilation/)
    assert.throws(() => new V({}, { schemas: [{}] }).validate(1), /^Error: Schema in schemas option must have \$id$/)
  }
  // An id that is a pointer fragment is taken, as the full Validator takes it,
  // beside documents given as a list and by name.
  for (const given of [undefined, [{ $id: 'https://e.com/a.json', type: 'string' }], { a: { type: 'string' } }]) {
    const out = [Web, Full].map((V) => { const v = new V({ properties: { p: { $ref: '#/definitions/x' }, q: { $ref: 'https://e.com/a.json' } } }, given ? { schemas: given } : undefined); v.addSchema({ $id: '#/definitions/x', type: 'integer' }); return [{ p: 'a' }, { p: 1 }, { q: 1 }].map((d) => { try { return JSON.stringify(v.validate(d)) } catch (e) { return 'threw ' + e.message } }) })
    assert.deepStrictEqual(out[0], out[1], 'addSchema with a pointer-fragment $id, schemas ' + JSON.stringify(given))
  }
  // A document registered twice: the later one stands, by `schemas` and by addSchema.
  const A1 = { $id: 'https://e.com/a.json', type: 'string' }; const A2 = { $id: 'https://e.com/a.json', type: 'number' }
  for (const V of [Web, Full]) {
    const v = new V({ $ref: 'https://e.com/a.json' }, { schemas: [A1] }); v.addSchema(A2)
    assert.deepStrictEqual([v.isValidObject(1), v.isValidObject('a')], [true, false], V.name)
    const w = new V({ $ref: 'a' }, { schemas: { a: A1 } }); w.addSchema({ $id: 'a', type: 'number' })
    assert.deepStrictEqual([w.isValidObject(1), w.isValidObject('a')], [true, false], V.name)
  }
  // baseURI where the schema names itself in each older way, and where it does not.
  const D4 = 'http://json-schema.org/draft-04/schema#'; const D7 = 'http://json-schema.org/draft-07/schema#'
  const R = { $id: 'https://example.com/base/other.json', type: 'integer' }
  for (const [label, s] of Object.entries({
    'no id': { properties: { a: { $ref: 'other.json' } } },
    'an id of its own': { $id: 'https://example.com/else/root.json', properties: { a: { $ref: 'https://example.com/base/other.json' }, b: { $ref: 'other.json' } } },
    'a plain-name id': { $id: '#top', properties: { a: { $ref: 'other.json' }, b: { $ref: '#top' } } },
    'a plain-name id and an anchor': { $id: '#top', $anchor: 'mine', properties: { a: { $ref: 'other.json' }, b: { $ref: '#mine' } } },
    'draft-04 id': { $schema: D4, id: 'https://example.com/else/root.json', properties: { a: { $ref: 'https://example.com/base/other.json' }, b: { $ref: 'other.json' } } },
    'draft-04 without id': { $schema: D4, properties: { a: { $ref: 'other.json' } } },
    'draft-04 plain-name id': { $schema: D4, id: '#top', properties: { a: { $ref: 'other.json' } } },
    'draft-04 $id beside id': { $schema: D4, id: 'https://example.com/else/root.json', $id: 'https://example.com/third/root.json', properties: { a: { $ref: 'other.json' } } },
    'draft-07 id is no keyword': { $schema: D7, id: 'https://example.com/else/root.json', properties: { a: { $ref: 'other.json' } } },
    'a number for $id': { $id: 3, properties: { a: { $ref: 'other.json' } } },
    'an array': [1],
    'true': true,
  })) {
    for (const baseURI of [BASE, '', 3]) same(`baseURI ${JSON.stringify(baseURI)}, ${label}`, s, [{ a: 1 }, { a: 'x' }, { b: 1 }, { b: 'x' }, { a: 1, b: { a: 'x' } }], { baseURI }, [R], false)
  }
  // Defaults: in the schema, behind a reference into a registered document,
  // under a pattern, in an older dialect's tuple, and switched off.
  const DOC = { $id: 'https://e.com/d.json', type: 'object', properties: { n: { type: 'integer', default: 7 }, s: { default: 'x' } } }
  for (const [label, s, reg] of [
    ['a default', { properties: { a: { default: 1 }, b: { type: 'string', default: 2 } } }],
    ['behind a root reference', { $ref: 'https://e.com/d.json' }, [DOC]],
    ['behind a property reference', { properties: { p: { $ref: 'https://e.com/d.json' } } }, [DOC]],
    ['in a draft-07 tuple', { $schema: D7, items: [{ properties: { a: { default: 1 } } }, { default: 2 }], additionalItems: { properties: { z: { default: 0 } } } }],
    ['under dependencies', { $schema: D7, dependencies: { a: { properties: { b: { default: 1 } } } } }],
    ['nullable beside a default', { properties: { a: { type: 'string', nullable: true, default: null } } }],
    ['a reference to a meta-schema', { $ref: 'http://json-schema.org/draft-07/schema#' }],
  ]) {
    for (const opts of [{}, { useDefaults: false }, { useDefaults: true }]) same(`defaults, ${label}, ${JSON.stringify(opts)}`, s, [{}, { a: 5 }, { p: {} }, [{}, undefined, {}], [{}], { a: 1 }, { type: 'x' }], opts, reg, false)
  }
  // The passes in the Validator's order, removeAdditional, coerceTypes, then
  // defaults: a default is filled in after coercion and is not coerced.
  for (const opts of [{ coerceTypes: true, useDefaults: true }, { coerceTypes: true, removeAdditional: true, useDefaults: true }, { removeAdditional: true, useDefaults: true }]) same('pass order ' + JSON.stringify(opts), { type: 'object', properties: { a: { type: 'integer', default: '5' }, b: { type: 'number' } }, additionalProperties: false }, [{}, { a: '7', z: 1 }, { b: '2' }, { z: '1' }], opts)
  assert.strictEqual(new Web({ properties: { a: { type: 'integer', default: '5' } } }, { coerceTypes: true, useDefaults: true }).validate({}).valid, false)
  // errorMessage, with the feature registered on both.
  const EM = { type: 'object', properties: { a: { type: 'string', minLength: 3, errorMessage: { minLength: 'too short' } }, b: { type: 'number', errorMessage: 'not a number' } }, required: ['a'], errorMessage: { required: { a: 'a is needed' } } }
  for (const opts of [{}, { verbose: true }, { abortEarly: true }]) same('errorMessage ' + JSON.stringify(opts), EM, [{}, { a: 'x', b: 'q' }, { a: 1 }, { a: 'long' }], opts)
  compare(WebRich, FullRich, 'errorMessage, rich', EM, [{}, { a: 'x', b: 'q' }, { a: 1 }, { a: 'long' }], {})
  console.log('ok: the schema as text, unknown options, addSchema, a document registered twice, baseURI over each way a schema names itself, defaults and errorMessage answer as the full Validator does')
}

// ---- the result of a rejection
{
  const r = new Bare({ type: 'string' }).validate(1)
  assert.deepStrictEqual(Object.keys(r), ['valid', 'errors'])
  assert.deepStrictEqual(r, { valid: false, errors: [{ keyword: 'type', instancePath: '', schemaPath: '#/type', params: { type: 'string' }, message: 'must be string' }] })
  const ok = new Bare({ type: 'string' }).validate('a')
  assert.deepStrictEqual(ok, { valid: true, data: 'a', errors: [] })
  const ab = new Bare({ type: 'string' }, { abortEarly: true })
  assert.strictEqual(ab.validate(1), ab.validate(2)); assert.ok(Object.isFrozen(ab.validate(1)))
  assert.deepStrictEqual(JSON.parse(JSON.stringify(ab.validate(1))), { valid: false, errors: [{ code: 'ATA9000', message: 'validation failed', keyword: '__abort_early__', path: '' }] })
  assert.deepStrictEqual(new Bare({}).validateJSON('{').errors[0].keyword, '__parse__')
  assert.strictEqual(new Bare({}).isValidJSON('{'), false)
}

// ---- nothing registered: refused by name, never answered without the piece
{
  const USE = (f) => `, Validator.use(${f}) after import { ${f} } from 'ata-validator/features/${f}'`
  const HOW = (f) => USE(f) + " (or load(schema) from 'ata-validator/load')"
  const call = (f) => { try { return f() } catch (e) { return e.message } }
  const cases = [
    ['a format', { type: 'string', format: 'email' }, 'x', 'ata2: format email' + HOW('formats')],
    ['another format', { type: 'string', format: 'duration' }, 'x', 'ata2: format duration' + HOW('formats')],
    ['an idn format', { format: 'idn-hostname' }, 'x', 'ata2: format idn-hostname' + HOW('formats')],
    ['a format behind a reference', { properties: { a: { $ref: '#/$defs/d' } }, $defs: { d: { format: 'ipv6' } } }, {}, 'ata2: format ipv6' + HOW('formats')],
    ['a date format behind a reference', { properties: { a: { $ref: '#/$defs/d' } }, $defs: { d: { format: 'date' } } }, {}, 'ata2: format date' + HOW('formats')],
    ['a URI format under not', { not: { format: 'uri' } }, 1, 'ata2: format uri' + HOW('uri')],
    ['a URI reference under not', { not: { format: 'uri-reference' } }, 1, 'ata2: format uri-reference' + HOW('uri')],
    ['an IRI reference', { format: 'iri-reference' }, 'x', 'ata2: format iri-reference' + HOW('uri')],
    ['uniqueItems', { uniqueItems: true }, [1, 1], 'ata2: uniqueItems' + HOW('uniqueItems')],
    ['a pattern for the linear engine', { pattern: '^(a+)+$' }, 'aaa', 'ata2: patterns' + HOW('patterns')],
    ['a patternProperties name for it', { patternProperties: { '^(a+)+$': {} } }, {}, 'ata2: patterns' + HOW('patterns')],
    ['useDefaults: true', { properties: { a: { default: 1 } } }, {}, 'ata2: defaults' + HOW('defaults'), { useDefaults: true }],
    ['useDefaults: true on a schema with no default', { type: 'object' }, {}, 'ata2: defaults' + HOW('defaults'), { useDefaults: true }],
    ['a reference to a meta-schema', { $ref: 'https://json-schema.org/draft/2020-12/schema' }, {}, 'ata2: metaschemas' + HOW('metaschemas')],
    ['a reference to a meta-schema, defaults off', { $ref: 'http://json-schema.org/draft-07/schema#' }, {}, 'ata2: metaschemas' + HOW('metaschemas'), { useDefaults: false }],
    ['errorMessage', { type: 'string', errorMessage: 'no' }, 1, 'ata2: errorMessage' + USE('errorMessages')],
    ['richErrors: true', { type: 'string' }, 1, 'ata2: richErrors' + USE('richErrors'), { richErrors: true }],
    ['verbose', { type: 'string' }, 1, 'ata2: verbose' + USE('verbose'), { verbose: true }],
    ['coerceTypes', { type: 'string' }, 1, 'ata2: coerceTypes' + USE('coerceTypes'), { coerceTypes: true }],
    ['removeAdditional', { type: 'string' }, 1, 'ata2: removeAdditional' + USE('removeAdditional'), { removeAdditional: true }],
    ['assertFormat: false', { type: 'string' }, 1, 'ata2: formatsOff' + USE('formatsOff'), { assertFormat: false }],
  ]
  for (const [label, schema, doc, want, opts] of cases) {
    const v = new Bare(schema, opts)
    // On every call and by every method: a refused validator never answers.
    for (let i = 0; i < 2; i++) for (const m of ['validate', 'isValidObject']) assert.strictEqual(call(() => v[m](doc)), want, `${label}, ${m}`)
    assert.strictEqual(call(() => v.validateJSON(JSON.stringify(doc))), want, label)
    assert.strictEqual(call(() => v.isValidJSON(JSON.stringify(doc))), want, label)
  }
  // The same words as data name no piece.
  assert.strictEqual(new Bare({ const: { format: 'duration', uniqueItems: true } }).isValidObject({ format: 'duration', uniqueItems: true }), true)
  // A `default` is an annotation: answered with no piece and the document
  // left as it came, with the option left out or false. So are a pattern the
  // platform runs in linear time, uniqueItems: false, and a format the
  // caller gave a function for.
  for (const o of [undefined, {}, { useDefaults: false }]) { const d = {}; assert.strictEqual(new Bare({ properties: { a: { default: 1 } } }, o).validate(d).valid, true); assert.deepStrictEqual(d, {}) }
  { const d = {}; assert.strictEqual(new Bare({ $ref: 'https://e.com/d.json' }, { schemas: [{ $id: 'https://e.com/d.json', properties: { n: { default: 'x', type: 'integer' } } }] }).validate(d).valid, true); assert.deepStrictEqual(d, {}) }
  assert.strictEqual(new Bare({ pattern: '^[a-z]+$' }).isValidObject('A'), false)
  assert.strictEqual(new Bare({ uniqueItems: false }).isValidObject([1, 1]), true)
  assert.strictEqual(new Bare({ format: 'email' }, { formats: { email: (s) => s === 'me' } }).isValidObject('you'), false)
  // An unknown format is an annotation, as on the full Validator.
  assert.strictEqual(new Bare({ format: 'no-such-format' }).isValidObject('x'), new Full({ format: 'no-such-format' }).isValidObject('x'))
  // A feature that is not one, and the one this entry does not take.
  assert.throws(() => Bare.use({ name: 'nope' }), /^TypeError: Validator\.use: not an ata-validator feature$/)
  assert.throws(() => Bare.use(F('patternFallback')), /^Error: ata2: patternFallback on the browser entry$/)
  assert.throws(() => new Bare({}, { patternFallback: 'linear' }), /^Error: ata2: option patternFallback$/)
  // Standard Schema is in the entry: the same answers as the full Validator's.
  for (const [schema, docs] of [[{ type: 'object', properties: { a: { type: 'array', items: { type: 'integer' } }, 'b/c': { type: 'string' }, '01': { type: 'string' } }, required: ['z'] }, [{ z: 1 }, {}, { z: 1, a: [1, 'x', 2.5], 'b/c': 1, '01': 2 }, 3]], [true, [1]], [false, [1]], [{ $schema: 'http://json-schema.org/draft-07/schema#', type: 'string' }, ['a', 1]]]) {
    const a = new Bare(schema)['~standard'], b = new Full(schema)['~standard']
    assert.deepStrictEqual([a.version, a.vendor, Object.isFrozen(a), Object.keys(a)], [b.version, b.vendor, Object.isFrozen(b), Object.keys(b)])
    for (const d of docs) assert.deepStrictEqual(a.validate(d), b.validate(d), JSON.stringify(d))
    for (const target of ['draft-2020-12', 'draft-07', 'openapi-3.0', undefined]) for (const k of ['input', 'output']) assert.deepStrictEqual(call(() => a.jsonSchema[k]({ target })), call(() => b.jsonSchema[k]({ target })), String(target))
  }
  { const v = new Bare({}); assert.strictEqual(v['~standard'], v['~standard']) }
  // The feature a refusal names is the one that ends it.
  {
    const { Validator: ByHint } = await import('../lib/core/entry.mjs?byhint')
    for (const name of ['email', 'date-time', 'uuid', 'uri', 'uri-reference', 'iri', 'iri-reference', 'hostname', 'regex', 'json-pointer', 'uri-template', 'url', 'relative-json-pointer', 'date', 'time', 'duration', 'ipv4', 'ipv6']) {
      const { Validator: One } = await import('../lib/core/entry.mjs?hint-' + name)
      const piece = /Validator\.use\((\w+)\)/.exec(call(() => new One({ format: name }).isValidObject('x')))[1]
      One.use(F(piece))
      assert.strictEqual(typeof new One({ format: name }).isValidObject('x'), 'boolean', `${name}: registering ${piece}, as the refusal says, answers`)
    }
    // Registered more than once, by several modules of a page: one step, not one per registration.
    const d = F('defaults'); const calls = { n: 0 }
    const text = JSON.stringify; JSON.stringify = function (...a) { calls.n++; return text.apply(this, a) }
    try {
      ByHint.use(d); new ByHint({ properties: { a: { default: 1 } } }, { useDefaults: true }).validate({}); const once = calls.n
      ByHint.use(d, d); ByHint.use(d); calls.n = 0; const doc = {}; new ByHint({ properties: { a: { default: 1 } } }, { useDefaults: true }).validate(doc)
      assert.strictEqual(calls.n, once, 'registering a feature again adds no work to a build')
      assert.deepStrictEqual(doc, { a: 1 })
    } finally { JSON.stringify = text }
  }
  // The idn formats by their own files, as featuresFor() names them: checked
  // with IDNA2008 registered (it is, in this process).
  {
    const { Validator: Idn } = await import('../lib/core/entry.mjs?idn')
    Idn.use(F('formatIdnHostname'), F('formatIdnEmail'))
    assert.deepStrictEqual([new Idn({ format: 'idn-hostname' }).isValidObject('m\u00fcnchen.de'), new Idn({ format: 'idn-hostname' }).isValidObject('a..b'), new Idn({ format: 'idn-email' }).isValidObject('a@m\u00fcnchen.de')], [true, false, true])
  }
  // The eight common formats are pieces too: with nothing registered each is
  // refused on the first call, also behind a reference and in a document
  // under `schemas`, and on every later call: never answered without it.
  {
    const { Validator: None } = await import('../lib/core/entry.mjs?none')
    for (const name of ['email', 'uri', 'date-time', 'date', 'time', 'uuid', 'ipv4', 'hostname']) {
      const want = 'ata2: format ' + name + HOW(name == 'uri' ? 'uri' : 'formats')
      assert.strictEqual(call(() => new None({ format: name }).isValidObject('x')), want, name)
      assert.strictEqual(call(() => new None({ $ref: '#/$defs/d', $defs: { d: { format: name } } }).validate('x')), want, name + ' behind a reference')
      assert.strictEqual(call(() => new None({ $ref: 'https://e.x/d' }, { schemas: [{ $id: 'https://e.x/d', format: name }] }).isValidObject('x')), want, name + ' in an added document')
      const v = new None({ format: name })
      for (let i = 0; i < 2; i++) assert.strictEqual(call(() => v.isValidObject(1)), want, name + ' refused again')
    }
  }
  // One format's file registers that format and no other.
  Bare.use(F('formatDuration'))
  assert.strictEqual(new Bare({ format: 'duration' }).isValidObject('nope'), false)
  assert.strictEqual(call(() => new Bare({ format: 'ipv6' }).isValidObject('x')), 'ata2: format ipv6' + HOW('formats'))
  // An idn format whose own piece is missing names the formats feature, not
  // IDNA2008, whichever other format pieces are registered.
  for (const n of ['idn-hostname', 'idn-email']) assert.strictEqual(call(() => new Bare({ format: n }).isValidObject('x')), 'ata2: format ' + n + HOW('formats'), n)
  {
    const { Validator: Host } = await import('../lib/core/entry.mjs?idnhost')
    Host.use(F('formatIdnHostname'))
    assert.strictEqual(new Host({ format: 'idn-hostname' }).isValidObject('m\u00fcnchen.de'), true)
    assert.strictEqual(call(() => new Host({ format: 'idn-email' }).isValidObject('x')), 'ata2: format idn-email' + HOW('formats'))
  }
  // Default filling registered and the older dialects' rewrite not: a schema
  // in the 2020-12 spelling is filled, and one the pass must read rewritten
  // is refused by name. The engine itself needs no rewrite for either.
  {
    const { Validator: NoRewrite } = await import('../lib/core/entry.mjs?norewrite')
    NoRewrite.use(F('defaults'), F('verbose'))
    const d = {}; assert.strictEqual(new NoRewrite({ properties: { a: { default: 1 } } }, { useDefaults: true }).validate(d).valid, true); assert.deepStrictEqual(d, { a: 1 })
    const D7 = 'http://json-schema.org/draft-07/schema#'
    const WANT = 'ata2: draft7' + HOW('draft7')
    for (const [label, schema, opts] of [
      ['a draft-07 tuple with a default', { $schema: D7, items: [{ properties: { a: { default: 1 } } }] }],
      ['nullable beside a default', { properties: { a: { type: 'string', nullable: true, default: null } } }],
      ['a draft-04 schema with a default', { $schema: 'http://json-schema.org/draft-04/schema#', properties: { a: { default: 1 } } }],
      ['verbose on a draft-07 tuple', { $schema: D7, items: [{ type: 'string' }] }, { verbose: true }],
    ]) {
      const v = new NoRewrite(schema, opts || { useDefaults: true })
      for (const m of ['validate', 'isValidObject']) assert.strictEqual(call(() => v[m]([{}])), WANT, `${label}, ${m}`)
      // With filling off and no option feature, the engine answers it.
      if (!opts) assert.strictEqual(typeof new NoRewrite(schema).isValidObject([{}]), 'boolean', label)
    }
    assert.strictEqual(new NoRewrite({ $schema: D7, items: [{ type: 'string' }] }).isValidObject([1]), false)
  }
  console.log(`ok: with nothing registered, ${cases.length} schemas and options that need a piece are refused by name on every call, and what needs none answers`)
}

// ---- ata-validator/load, each in a process of its own: nothing is registered there
{
  const dir = fileURLToPath(new URL('..', import.meta.url))
  const run = (body) => {
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', `import { load } from './lib/core/load.mjs'\nimport { Validator, registered } from './lib/core/entry.mjs'\nconst out = async (f) => { try { return await f() } catch (e) { return 'threw ' + e.message } }\n${body}`], { cwd: dir, encoding: 'utf8' })
    assert.strictEqual(r.status, 0, r.stderr)
    return JSON.parse(r.stdout)
  }
  const one = (schema, docs, opts) => run(`const v = await out(() => load(${JSON.stringify(schema)}, ${JSON.stringify(opts)}))\nconsole.log(JSON.stringify([typeof v === 'string' ? v : ${JSON.stringify(docs)}.map((d) => { const r = v.validate(d); return [r.valid, d] }), Object.keys(registered).sort()]))`)
  assert.deepStrictEqual(one({ type: 'object', required: ['a'] }, [{}, { a: 1 }]), [[[false, {}], [true, { a: 1 }]], []], 'a schema that names no piece loads none')
  assert.deepStrictEqual(one({ format: 'email' }, ['a@b.co', 'no']), [[[true, 'a@b.co'], [false, 'no']], ['formats', 'uri']])
  assert.deepStrictEqual(one({ format: 'duration' }, ['P1D', 'no']), [[[true, 'P1D'], [false, 'no']], ['formats', 'uri']])
  assert.deepStrictEqual(one({ properties: { a: { default: 1 } } }, [{}], { useDefaults: true }), [[[true, { a: 1 }]], ['defaults']])
  assert.deepStrictEqual(one({ properties: { a: { default: 1 } } }, [{}]), [[[true, {}]], []], 'a default alone is an annotation and loads nothing')
  assert.deepStrictEqual(one({ uniqueItems: true }, [[1, 1], [1, 2]]), [[[false, [1, 1]], [true, [1, 2]]], ['uniqueItems']])
  assert.deepStrictEqual(one({ pattern: '^(a+)+$' }, ['aaa', 'b']), [[[true, 'aaa'], [false, 'b']], ['patterns']])
  assert.deepStrictEqual(one({ pattern: '^[a-z]+$' }, ['aaa', 'B']), [[[true, 'aaa'], [false, 'B']], []], 'a pattern the platform runs loads no engine')
  assert.deepStrictEqual(one({ $ref: 'https://json-schema.org/draft/2020-12/schema' }, [{ type: 'string' }, { type: 3 }]), [[[true, { type: 'string' }], [false, { type: 3 }]], ['formats', 'metaschemas', 'uniqueItems', 'uri']], 'the meta-schemas, and the formats and the duplicate search they name')
  assert.deepStrictEqual(one({ format: 'idn-hostname' }, ['münchen.de', 'a..b']), [[[true, 'münchen.de'], [false, 'a..b']], ['formats', 'uri']], 'IDNA2008 is fetched for an idn format')
  assert.deepStrictEqual(one({ type: 'object', properties: { e: { format: 'email' }, t: { type: 'array', uniqueItems: true }, n: { default: 1 } } }, [{ e: 'no' }, { t: [1, 1] }, {}], { useDefaults: true }), [[[false, { e: 'no', n: 1 }], [false, { t: [1, 1], n: 1 }], [true, { n: 1 }]], ['defaults', 'formats', 'uniqueItems', 'uri']])
  assert.deepStrictEqual(one({ $schema: 'http://json-schema.org/draft-07/schema#', items: [{ properties: { a: { default: 1 } } }], additionalItems: false }, [[{}], [{}, 1]], { useDefaults: true }), [[[true, [{ a: 1 }]], [false, [{ a: 1 }, 1]]], ['defaults', 'draft7']], 'the rewrite is fetched for a default in an older spelling')
  assert.deepStrictEqual(one({ $schema: 'http://json-schema.org/draft-07/schema#', items: [{ type: 'string' }] }, [['a'], [1]]), [[[true, ['a']], [false, [1]]], []], 'and not for a schema the engine reads alone')
  // The idn formats by their own files with no IDNA2008 in the process: refused, naming the import.
  assert.deepStrictEqual(run(`const { createRequire } = await import('node:module'); const req = createRequire(import.meta.url + '/../lib/x.js')\nValidator.use(req('./features/formatIdnHostname.js').formatIdnHostname, req('./features/formatIdnEmail.js').formatIdnEmail)\nconst t = (n) => { try { return new Validator({ format: n }).isValidObject('a') } catch (e) { return e.message } }\nconsole.log(JSON.stringify([t('idn-hostname'), t('idn-email')]))`), ["ata2: format idn-hostname, import 'ata-validator/idna'", "ata2: format idn-email, import 'ata-validator/idna'"])
  // Without IDNA2008, the idn format whose piece is registered names the import, the other the formats feature.
  assert.deepStrictEqual(run(`const { createRequire } = await import('node:module'); const req = createRequire(import.meta.url + '/../lib/x.js')\nValidator.use(req('./features/formatIdnHostname.js').formatIdnHostname)\nconst t = (n) => { try { return new Validator({ format: n }).isValidObject('a') } catch (e) { return e.message } }\nconsole.log(JSON.stringify([t('idn-hostname'), t('idn-email')]))`), ["ata2: format idn-hostname, import 'ata-validator/idna'", "ata2: format idn-email, Validator.use(formats) after import { formats } from 'ata-validator/features/formats' (or load(schema) from 'ata-validator/load')"])
  // A format piece registered beforehand does not stop load() from fetching an idn format's.
  assert.deepStrictEqual(run(`const { createRequire } = await import('node:module'); const req = createRequire(import.meta.url + '/../lib/x.js')\nValidator.use(req('./features/formatDuration.js').formatDuration)\nconst v = await out(() => load({ format: 'idn-hostname' }))\nconsole.log(JSON.stringify(typeof v === 'string' ? v : [v.validate('m\u00fcnchen.de').valid, v.validate('a..b').valid]))`), [true, false])
  // What no piece answers stays refused, and an error that is no refusal is the caller's.
  assert.ok(one({ type: 'string' }, [], { verbose: true })[0].startsWith('threw ata2: verbose, Validator.use(verbose) after import { verbose }'))
  assert.ok(one({ type: 'string', errorMessage: 'no' }, [])[0].startsWith('threw ata2: errorMessage, Validator.use(errorMessages)'))
  assert.deepStrictEqual(one({ enum: 3 }, [])[0], 'threw invalid schema: "enum" must be an array')
  // On Node the same import builds the Validator there, which carries every piece.
  const node = spawnSync(process.execPath, ['--input-type=module', '-e', `import { load } from './load.mjs'\nconst v = await load({ type: 'object', properties: { e: { format: 'email' }, n: { default: 1 } } }, { useDefaults: true })\nconst d = { e: 'no' }\nconsole.log(JSON.stringify([v.validate(d).valid, d, (await import('./index.mjs')).Validator === v.constructor]))`], { cwd: dir, encoding: 'utf8' })
  assert.strictEqual(node.status, 0, node.stderr)
  assert.deepStrictEqual(JSON.parse(node.stdout), [false, { e: 'no', n: 1 }, true])
  const cjs = spawnSync(process.execPath, ['-e', `require('./load.js').load({ format: 'email' }).then((v) => console.log(JSON.stringify([v.validate('no').valid, v.constructor === require('./index.js').Validator])))`], { cwd: dir, encoding: 'utf8' })
  assert.deepStrictEqual(JSON.parse(cjs.stdout), [false, true])
  console.log('ok: ata-validator/load fetches the pieces a schema names and no other, IDNA2008 among them, leaves a refusal no piece answers as it is, and on Node builds the Validator there')
}
