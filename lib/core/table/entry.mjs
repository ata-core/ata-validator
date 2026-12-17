// The Validator over the keyword-table core (lib/core/table/engine.mjs). Not
// shipped yet: the browser and worker entry is lib/core/entry.mjs until every
// unit of the table core has landed, and nothing public reaches this file.
//
// The public surface is that entry's. What differs:
//
// - A schema that needs a piece which is not registered, or names what cannot
//   be found, is refused at the first call, with an Error that starts with
//   "ata2:" and names the piece: by every method, whatever the document, and
//   again at every call until the piece is there. Until that call the schema
//   is not read, so it is read as it is then.
// - An option whose piece is not registered is refused in the constructor.
// - A piece hands the engine its handlers and hooks in one object (`e`).
import { compile, isArr, isObj, isStr, no, miss, how, RES } from './engine.mjs'
import { K } from './table.mjs'

// Each option, and the piece it is: one of its own name where 0, none where 1.
const OPT = { __proto__: null, coerceTypes: 0, removeAdditional: 0, useDefaults: 'defaults', richErrors: 0, verbose: 0, abortEarly: 1, schemas: RES, baseURI: 1, assertFormat: 'formatsOff', formats: 1 }
const OPTIONS = Object.keys(OPT)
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
const API = { OPT, BEFORE, AFTER, F, P, onPlatform: (p) => (P.onPlatform || miss('patternProperties', 'pattern'))(p), how, LOAD: '' }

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

// The options, refused where one is unknown or is a piece that is not
// registered: in the constructor those the caller's object lists, and at the
// first call every option there is, so that one it does not list (inherited,
// not enumerable) or has been given since is not passed over.
const asked = (o, ks) => {
  for (const k of ks) {
    const f = OPT[k]
    if (o[k] === undefined || f == 1) continue
    if (f === undefined) no('option ' + k)
    if ((k == 'assertFormat' ? o[k] === false : o[k]) && !(f == RES ? P.res : F[f || k])) miss('option ' + k, f || k)
  }
}

export class Validator {
  constructor (schema, opts) {
    const o = opts || {}
    this._rawSchema = isStr(schema) ? JSON.parse(schema) : schema
    this._options = o
    this._engine = null
    this._added = null
    if (opts) asked(o, Object.keys(o))
  }

  addSchema (schema) {
    P.res || miss('addSchema', RES)
    if (this._engine !== null) throw new Error('Cannot add schema after compilation')
    const id = schema && typeof schema == 'object' && schema.$id
    if (!isStr(id) || !id || PLAIN_NAME.test(id)) throw new Error('Schema must have $id')
    ;(this._added ||= []).push(schema)
  }

  _build () {
    const o = this._options
    asked(o, OPTIONS)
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
