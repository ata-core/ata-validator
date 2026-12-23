// The Validator over the keyword-table core (lib/core/table/engine.mjs), which
// ata-validator/v2 exports as it is (index.v2.small.mjs) and the browser and
// worker conditions of the package with every piece (index.v2.browser.mjs over
// whole.mjs). Its surface is the 2.0 Validator's, but for these:
//
// - A schema that needs a piece which is not registered, or names what cannot
//   be found, is refused at the first call, with an Error that starts with
//   "ata2:" and names the piece: by every method, whatever the document, and
//   again at every call until the piece is there. Until that call the schema
//   is not read, so it is read as it is then.
// - An option whose piece is not registered is refused in the constructor.
// - A piece hands the engine its handlers and hooks in one object (`e`).
import { compile, isStr, no, miss, how, RES } from './engine.mjs'
import { K } from './table.mjs'

// Each option, and the piece it is: one of its own name where 0, none where 1.
// patternFallback is refused as an unknown option until its piece is
// registered, whatever its value. It is listed so that one the caller's object
// inherits or does not enumerate is refused too, never passed over.
export const OPT = { __proto__: null, coerceTypes: 0, removeAdditional: 0, useDefaults: 'defaults', richErrors: 0, verbose: 0, abortEarly: 0, patternFallback: undefined, schemas: RES, baseURI: RES, assertFormat: 'formatsOff', formats: 1 }
const OPTIONS = Object.keys(OPT)
const F = {}
// What the engine is handed: the keyword table, the checks registered, the
// hooks of the pieces. The table is a copy, so that what this registry takes
// is not seen by compile() of ata-validator/v2/web, which copies the table of
// table.mjs per call.
// Not a spread after `__proto__: null`: Rspack's minifier writes the table's own
// `__proto__: null` in the spread's place, a literal with two, which does not parse.
const P = { K: Object.assign({ __proto__: null }, K), checks: {}, pre: [] }
// Called with the validator before its engine is built and after, by the
// features that registered them.
const BEFORE = []; const AFTER = []

// What a feature's own step on this entry is handed (its `web`): the lists
// above and the pattern test the pattern piece brings, by which a pass sends a
// patternProperties key to the platform RegExp as the engine does. The
// options that change a document are set up by their pieces (helpers/passes.mjs).
const API = { OPT, BEFORE, AFTER, F, P, onPlatform: (p) => (P.onPlatform || miss('patternProperties', 'pattern'))(p), how, LOAD: '' }

// An instance path as Standard Schema's path: one { key } per segment, a
// number for an array index. Kept per path, as errors repeat their paths.
const PATHS = new Map()
const STD_PATH = (p) => {
  let out = PATHS.get(p)
  if (!out) {
    out = Object.freeze(p.split('/').slice(1).map((x) => ({ key: /^(0|[1-9]\d*)$/.test(x) ? +x : x.replace(/~1/g, '/').replace(/~0/g, '~') })))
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

// Bytes are read as UTF-8, strictly: RFC 8259 requires it, and JSON.parse on
// a Buffer decoded it lossily, so a byte that is not UTF-8 was validated as
// U+FFFD; a Uint8Array was read as the text of its numbers. The decoder's
// TypeError is reported as text that does not parse. A byte order mark stays,
// as Buffer#toString kept it, and is refused by JSON.parse.
const utf8 = (t) => t instanceof Uint8Array ? new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(t) : t

export class Validator {
  constructor (schema, opts) {
    const o = opts || {}
    if (opts) asked(o, Object.keys(o))
    // Under the name the Node entry has it: a package that adds checks,
    // @ata-project/keywords, reads the schema here, and added none where it
    // found nothing.
    this._schemaObj = isStr(schema) ? JSON.parse(schema) : schema
    this._options = o
    this._engine = null
    this._added = null
  }

  addSchema (schema) {
    (P.add || miss('addSchema', RES))(this, schema)
  }

  _build () {
    const o = this._options
    asked(o, OPTIONS)
    // b: what is built, which a feature may put another schema or other
    // documents into before the engine reads them, with what the pieces hand
    // the engine. `rx`, where the patternFallback piece sets one, is what this
    // validator compiles its patterns with.
    const b = { ...P, schema: this._schemaObj, schemas: o.schemas, formats: o.formats }
    // The resources piece puts in what addSchema was given, and the caller's address.
    if (P.merge) P.merge(this, b)
    for (const f of BEFORE) f(this, b)
    this._engine = compile(b.schema, b)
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
      data = JSON.parse(utf8(text))
    } catch (e) {
      if (!(e instanceof SyntaxError || e instanceof TypeError)) throw e
      return { valid: false, errors: [{ keyword: '__parse__', instancePath: '', schemaPath: '', params: {}, message: 'invalid JSON: ' + e.message }] }
    }
    return this.validate(data)
  }

  isValidJSON (text) {
    let data
    try {
      data = JSON.parse(utf8(text))
    } catch (e) {
      if (!(e instanceof SyntaxError || e instanceof TypeError)) throw e
      return false
    }
    return this.isValidObject(data)
  }

  // Standard Schema V1, with the JSON Schema converters: the schema itself
  // for the dialect it is written in, and no other.
  get '~standard' () {
    const schema = this._schemaObj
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
      // A piece has its own `e`: handlers and hooks for the engine, and
      // perhaps format checks or a step of its own (web). Of the features the
      // Node 2.0 Validators take, which have none, only format checks are read
      // here, and not those that check an idn format (helpers/idn.mjs): any
      // other is refused by name.
      if (!f || !isStr(f.name)) throw new TypeError('Validator.use: not an ata-validator feature')
      if (!('e' in f) && (f.idna || !f.checks || f.web)) no(`feature ${f.name} is the require() form, import it`)
      if (f.web && F[f.name] !== f) f.web(API)
      F[f.name] = f
      // As they are defined: a check may be one only where what it needs is
      // loaded (helpers/idn.mjs).
      Object.defineProperties(P.checks, Object.getOwnPropertyDescriptors(f.checks || {}))
      for (const k in f.e) k == 'K' ? Object.assign(P.K, f.e.K) : k == 'pre' ? P.pre.push(f.e.pre) : P[k] = f.e[k]
    }
    return Validator
  }
}

// For the loader, which imports the pieces a schema names.
export const registered = F
API.Validator = Validator
