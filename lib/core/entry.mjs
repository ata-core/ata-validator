// The 2.0 browser and worker entry's Validator: the web engine
// (lib/core/web.mjs) and the eight common format checks (lib/core/web-formats.mjs:
// email, uri, date-time, date, time, uuid, ipv4, hostname) in the first load.
// What only some schemas need is a piece that is registered, each from
// `ata-validator/features/<name>`:
//
//   formats, uri    the other built-in format checks (or one format's file)
//   patterns        the linear pattern engine, for a pattern the platform
//                   RegExp does not run in linear time
//   uniqueItems     the duplicate search
//   defaults        default filling
//   draft7          the older dialects' rewrite, for default filling and the
//                   option features on a schema in one of those spellings
//                   (the engine itself reads them with no piece)
//   metaschemas     the official meta-schemas, for a schema that references one
//
//   Validator.use(formats, uri)     registered by the page, in its first load
//   await load(schema, options)     from `ata-validator/load`: fetched for
//                                   this schema, then the validator, built
//
// A schema that needs a piece that is not registered is refused on its first
// call with an Error whose message starts with "ata2:" and names the piece.
// It is never answered without it. `load` is a file of its own
// (lib/core/load.mjs) because it names every piece behind an import(), and a
// bundle in one file, a Worker's for one, would hold them all.
import { compile } from './web.mjs'
import { onPlatform } from './web-linear.mjs'
import { common } from './web-formats.mjs'

const isArr = Array.isArray
const isStr = (v) => typeof v == 'string'
const no = (what) => { throw new Error('ata2: ' + what) }
// How a refusal says what to add: the call and the import line of the feature.
const how = (f) => ', Validator.use(' + f + ') after import { ' + f + " } from 'ata-validator/features/" + f + "'"
const LOAD = " (or load(schema) from 'ata-validator/load')"

const KNOWN = new Set('coerceTypes removeAdditional useDefaults richErrors abortEarly formats schemas assertFormat baseURI verbose'.split(' '))
// The options that are a feature each, by the feature's name.
const OPTION = ['coerceTypes', 'removeAdditional', 'verbose', 'richErrors', 'useDefaults']
// The features this entry takes. The anyOf and oneOf collapse, which the
// engine has inside it, registers as nothing.
const NAMES = new Set('formats uri patterns uniqueItems defaults metaschemas standardSchema draft7 branchCollapse errorMessage coerceTypes removeAdditional codegen richErrors verbose patternFallback formatsOff'.split(' '))
const F = {}
// What the engine is handed: the checks registered over the common ones, the
// pattern engine, the duplicate search, the meta-schemas. A copy: use()
// assigns into it, and a registered piece's check replaces a common one.
const P = { checks: { ...common } }
// Called with the validator before its engine is built and after, by the
// features that registered them.
const BEFORE = []; const AFTER = []
const PLAIN_NAME = /^#[A-Za-z][\w.:-]*$/
const OLD = /^http:\/\/json-schema\.org\/draft-04\/schema#?$/

const ABORT_EARLY = Object.freeze({
  valid: false,
  errors: Object.freeze([Object.freeze(Object.defineProperty({ code: 'ATA9000', message: 'validation failed', keyword: '__abort_early__', path: '' }, '_s', { value: true }))]),
})

// The engine's refusal of a missing piece, with what registers it.
const HINT = /^ata2: (?:format ((idn-)?\S+)|(patterns|uniqueItems|metaschemas)|(errorMessage))$/
const hinted = (e) => {
  const m = e instanceof Error && HINT.exec(e.message)
  // The four URI formats are the uri feature's, every other format the formats feature's.
  if (m) e.message += m[2] && m[1] in P.checks ? ", import 'ata-validator/idna'" : m[4] ? how('errorMessages') : how(m[3] || (/^[ui]ri(-reference)?$/.test(m[1]) ? 'uri' : 'formats')) + LOAD
  return e
}

// What a feature's own step on this entry is handed (its `web`): the lists
// above and the engine's pattern test, by which a pass sends a
// patternProperties key to the platform RegExp as the engine does.
const API = { KNOWN, BEFORE, AFTER, F, P, onPlatform, how, LOAD }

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
  }

  addSchema (schema) {
    if (this._engine !== null) throw new Error('Cannot add schema after compilation')
    const id = schema && typeof schema == 'object' && schema.$id
    if (!isStr(id) || !id || PLAIN_NAME.test(id)) throw new Error('Schema must have $id')
    ;(this._added ||= []).push(schema)
  }

  _build () {
    const o = this._options
    // Each of these options is a feature. Default filling is one of them:
    // a `default` in a schema is an annotation here, filled in only under
    // `useDefaults: true`.
    for (const k of OPTION) { const f = k == 'useDefaults' ? 'defaults' : k; if (o[k] && !F[f]) no(f + how(f) + (f == 'defaults' ? LOAD : '')) }
    if (o.assertFormat === false && !F.formatsOff) no('formatsOff' + how('formatsOff'))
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
    if (o.baseURI && isStr(o.baseURI) && s && typeof s == 'object' && !isArr(s)) {
      const id = OLD.test(s.$schema) && s.$id === undefined && !isStr(s.$ref) ? s.id : s.$id
      if (!isStr(id)) b.schema = { ...s, $id: o.baseURI }
      else if (PLAIN_NAME.test(id)) b.schema = { ...s, $anchor: s.$anchor === undefined ? id.slice(1) : s.$anchor, $id: o.baseURI }
    }
    for (const f of BEFORE) f(this, b)
    let e
    try { e = compile(b.schema, { ...P, formats: b.formats, schemas: b.schemas }) } catch (x) { throw hinted(x) }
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
      if (!f || typeof f != 'object' || !NAMES.has(f.name)) throw new TypeError('Validator.use: not an ata-validator feature')
      // A feature that changes what a validator answers brings the code that
      // does it here (`web`). One that has none is refused, not ignored.
      // Once per feature: registering it again adds no second step.
      if (f.web && F[f.name] !== f) f.web(API)
      else if (f.name == 'patternFallback') no('patternFallback on the browser entry')
      F[f.name] = f
      // idn-hostname and idn-email are checks only where IDNA2008 is: the
      // engine refuses a schema that names a format it was handed no check for.
      // Any other name is never an accessor here, so it is assigned.
      for (const k of Object.keys(f.checks || {})) { if (k.startsWith('idn-')) Object.defineProperty(P.checks, k, { get: () => { try { f.idna(k) } catch { return } return f.checks[k] }, enumerable: true, configurable: true }); else P.checks[k] = f.checks[k] }
      if (f.compileSafe) P.safe = f.compileSafe
      if (f.duplicatePair) P.dup = f.duplicatePair
      if (f.map) f.add(P.meta = new Map())
    }
    return Validator
  }
}

// For lib/core/load.mjs, which imports the pieces a schema names.
export const registered = F
API.Validator = Validator
