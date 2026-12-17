// The Validator over the keyword-table core (lib/core/table/engine.mjs). Not
// shipped yet: the browser and worker entry is lib/core/entry.mjs until every
// unit of the table core has landed, and nothing public reaches this file.
//
// The public surface is that entry's. What differs:
//
// - A keyword, a spelling or an option whose piece is not registered is
//   refused in the constructor, with an Error that starts with "ata2:" and
//   names the piece. A reference that names nothing is too, unless the
//   resources piece is registered: addSchema may still bring its document, so
//   that one refusal is made at the first call, by every method.
// - A piece hands the engine its handlers and hooks in one object (`e`).
import { compile, isArr, isObj, isStr, no, miss, how, RES } from './engine.mjs'
import { K } from './table.mjs'

const KNOWN = new Set('coerceTypes removeAdditional useDefaults richErrors abortEarly formats schemas assertFormat baseURI verbose'.split(' '))
// The options that are a feature each, by the feature's name.
const OPTION = ['coerceTypes', 'removeAdditional', 'verbose', 'richErrors', 'useDefaults']
const F = {}
// What the engine is handed: the keyword table, the checks registered, the
// hooks of the pieces.
const P = { K, checks: {}, pre: [] }
// Called with the validator before its engine is built and after, by the
// features that registered them.
const BEFORE = []; const AFTER = []
const PLAIN_NAME = /^#[A-Za-z][\w.:-]*$/
const OLD = /^http:\/\/json-schema\.org\/draft-04\/schema#?$/

const ABORT_EARLY = Object.freeze({
  valid: false,
  errors: Object.freeze([Object.freeze(Object.defineProperty({ code: 'ATA9000', message: 'validation failed', keyword: '__abort_early__', path: '' }, '_s', { value: true }))]),
})

// What a feature's own step on this entry is handed (its `web`): the lists
// above and the pattern test the pattern piece brings, by which a pass sends a
// patternProperties key to the platform RegExp as the engine does.
const API = { KNOWN, BEFORE, AFTER, F, P, onPlatform: (p) => (P.onPlatform || miss('patternProperties', 'pattern'))(p), how, LOAD: '' }

// An instance path as Standard Schema's path: one { key } per segment, a
// number for an array index. Kept per path, as errors repeat their paths.
const PATHS = new Map()
const STD_PATH = (p) => {
  let out = PATHS.get(p)
  if (!out) {
    out = Object.freeze(p.slice(1).split('/').filter((x) => x).map((x) => ({ key: /^(0|[1-9]\d*)$/.test(x) ? +x : x.replace(/~1/g, '/').replace(/~0/g, '~') })))
    if (PATHS.size < 4096) PATHS.set(p, out)
  }
  return out
}

export class Validator {
  constructor (schema, opts) {
    const o = opts || {}
    for (const k of Object.keys(o)) if (o[k] !== undefined && !KNOWN.has(k)) no('option ' + k)
    this._rawSchema = isStr(schema) ? JSON.parse(schema) : schema
    this._options = o
    this._engine = null
    this._added = null
    // Built here, so that what is missing is refused here, and put in place by
    // the first call: until then addSchema may bring a document.
    this._ready = null
    try { this._ready = this._make() } catch (e) { if (!P.res || !/^ata2: cannot resolve/.test(e.message)) throw e }
    this._engine = null
  }

  addSchema (schema) {
    P.res || miss('addSchema', RES)
    if (this._engine !== null) throw new Error('Cannot add schema after compilation')
    const id = schema && typeof schema == 'object' && schema.$id
    if (!isStr(id) || !id || PLAIN_NAME.test(id)) throw new Error('Schema must have $id')
    ;(this._added ||= []).push(schema)
    this._ready = null
  }

  _build () {
    return (this._engine = this._ready || this._make())
  }

  _make () {
    const o = this._options
    for (const k of OPTION) { const f = k == 'useDefaults' ? 'defaults' : k; if (o[k] && !F[f]) miss('option ' + k, f) }
    if (o.assertFormat === false && !F.formatsOff) miss('assertFormat: false', 'formatsOff')
    // b: what is built, which a feature may put another schema or other
    // documents into before the engine reads them.
    const b = { schema: this._rawSchema, schemas: o.schemas, formats: o.formats, pass: [] }
    const s = b.schema
    if (this._added !== null) {
      // By name, so that a document added under an id the engine reads no
      // name from (a pointer fragment) is registered under it all the same.
      const all = Object.create(null)
      if (isArr(b.schemas)) for (const d of b.schemas) { const id = d && (isStr(d.$id) ? d.$id : d.id); if (!isStr(id) || !id) throw new Error('Schema in schemas option must have $id'); all[id] = d } else Object.assign(all, b.schemas)
      for (const a of this._added) all[a.$id] = a
      b.schemas = all
    }
    // A schema that declares no id of its own takes the caller's.
    if (o.baseURI && isStr(o.baseURI) && isObj(s)) {
      const id = OLD.test(s.$schema) && s.$id === undefined && !isStr(s.$ref) ? s.id : s.$id
      if (!isStr(id)) b.schema = { ...s, $id: o.baseURI }
      else if (PLAIN_NAME.test(id)) b.schema = { ...s, $anchor: s.$anchor === undefined ? id.slice(1) : s.$anchor, $id: o.baseURI }
    }
    for (const f of BEFORE) f(this, b)
    let e = compile(b.schema, { ...P, formats: b.formats, schemas: b.schemas })
    // The passes over the document before the engine sees it, in the
    // Validator's order: removeAdditional, coerceTypes, defaults.
    const run = b.pass.filter(Boolean)
    const fill = run.length < 2 ? run[0] : (d) => { for (const f of run) f(d) }
    const { isValid } = e
    if (o.abortEarly) e = { isValid, validate: (d) => isValid(d) ? { valid: true, data: d, errors: [] } : ABORT_EARLY }
    if (fill) { const { isValid, validate } = e; e = { isValid: (d) => (fill(d), isValid(d)), validate: (d) => (fill(d), validate(d)) } }
    this._engine = e
    // A feature that refuses here leaves the validator unbuilt: it refuses
    // again on every later call.
    try { for (const f of AFTER) f(this, b) } catch (x) { this._engine = null; throw x }
    return this._engine
  }

  validate (data) {
    return (this._engine || this._build()).validate(data)
  }

  isValidObject (data) {
    return (this._engine || this._build()).isValid(data)
  }

  validateJSON (text) {
    let data
    try {
      data = JSON.parse(text)
    } catch (e) {
      if (!(e instanceof SyntaxError)) throw e
      return { valid: false, errors: [{ keyword: '__parse__', instancePath: '', schemaPath: '', params: {}, message: 'invalid JSON: ' + e.message }] }
    }
    return this.validate(data)
  }

  isValidJSON (text) {
    let data
    try {
      data = JSON.parse(text)
    } catch (e) {
      if (!(e instanceof SyntaxError)) throw e
      return false
    }
    return this.isValidObject(data)
  }

  // Standard Schema V1, with the JSON Schema converters: the schema itself
  // for the dialect it is written in, and no other.
  get '~standard' () {
    const schema = this._rawSchema
    const convert = (o) => {
      if (schema === true) return {}
      if (schema === false) return { not: {} }
      const d = isStr(schema.$schema) ? schema.$schema : ''
      const dialect = d === '' || d.includes('draft/2020-12/schema') ? 'draft-2020-12' : d.includes('draft-07/schema') ? 'draft-07' : d
      if ((o && o.target) !== dialect) throw new TypeError(`ata-validator cannot provide a ${dialect} schema as ${String(o && o.target)}; it does not convert between dialects`)
      return JSON.parse(JSON.stringify(schema))
    }
    const std = Object.freeze({
      version: 1,
      vendor: 'ata-validator',
      jsonSchema: Object.freeze({ input: convert, output: convert }),
      validate: (value) => {
        const r = this.validate(value)
        return r.valid ? { value } : { issues: (r._ataRaw ? r._ataRaw() : r.errors).map((e) => ({ message: e.message, path: STD_PATH(e.instancePath ?? (e.path || '')) })) }
      },
    })
    Object.defineProperty(this, '~standard', { value: std })
    return std
  }

  static use (...list) {
    for (const f of list) {
      // A feature brings what the entry reads: handlers and hooks for the
      // engine (e), format checks, or a step of its own (web).
      if (!f || !isStr(f.name) || !(f.e || f.web || f.checks)) throw new TypeError('Validator.use: not an ata-validator feature')
      if (f.web && F[f.name] !== f) f.web(API)
      F[f.name] = f
      // idn-hostname and idn-email are checks only where IDNA2008 is: the
      // engine refuses a schema that names a format it was handed no check for.
      for (const k of Object.keys(f.checks || {})) { if (k.startsWith('idn-')) Object.defineProperty(P.checks, k, { get: () => { try { f.idna(k) } catch { return } return f.checks[k] }, enumerable: true, configurable: true }); else P.checks[k] = f.checks[k] }
      for (const k in f.e) k == 'K' ? Object.assign(K, f.e.K) : k == 'pre' ? P.pre.push(f.e.pre) : P[k] = f.e[k]
      // The errorMessages feature rewrites the messages of a schema with that keyword.
      if (P.em) K.errorMessage = () => {}
    }
    return Validator
  }
}

// For the loader, which imports the pieces a schema names.
export const registered = F
API.Validator = Validator
