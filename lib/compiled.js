'use strict';

// A Validator-shaped object around a module the code generator wrote ahead of
// time: what a bundler plugin puts in place of `new Validator(schema)` when the
// schema is known at build time, so the runtime compiler does not ship. It
// answers validate(), isValidObject(), validateJSON() and isValidJSON() the way
// a Validator built with default options answers them, down to the error
// objects, which come from the same rejection classes the validator core uses.
// tests/test_compiled_parity.js holds that over the official suite.
//
// Only for a schema compiledEligible() accepts, and with the schema
// compiledSchemaFor() returns: the one the runtime reads, after normalization.
// Custom error messages stay on the runtime, and so does every option except
// the ones COMPILED_OPTIONS lists. Under `useDefaults: true` defaults are
// applied as the runtime applies them, before any check, with the same code;
// without it the input is left as it is, as the runtime then leaves it.

const { LazyRejection, RichRejection, _enrichLazy } = require('./rejections');
const { LazyJsonRejection } = require('./json-rejections');
const { COMPILED_OPTIONS, prepare, parse, installExtension, extendJSON, EXT_FALLBACK } = require('./compiled-common');
const { installStandard } = require('./standard-schema');

const VALID_RESULT = Object.freeze({ valid: true, errors: Object.freeze([]) });

const EMPTY_ERRORS = Object.freeze([]);
const VERDICT_DISAGREES = Object.freeze({
  valid: false,
  errors: Object.freeze([Object.freeze({ keyword: 'validation', instancePath: '', schemaPath: '#', params: Object.freeze({}), message: 'schema validation failed' })]),
});

function syntaxRejection(e) {
  return { valid: false, errors: [{ keyword: '__parse__', instancePath: '', schemaPath: '', params: {}, message: 'invalid JSON: ' + e.message }] };
}

// The fields of a Validator the rejection classes read.
class CompiledState {
  constructor(schema) {
    this._schemaObj = schema;
    this._schemaPositions = undefined;
    this._source = undefined;
    this._mutatesInput = false;
    this._preprocess = null;
    this._posCache = null;
  }
  _pos() {
    return this._posCache || (this._posCache = require('./data-position-cache').createCache());
  }
}

function fromCompiled(mod, schema, options) {
  const { fill, isValid } = prepare(mod, schema, options, 'fromCompiled');
  const self = new CompiledState(schema);
  if (fill) {
    self._mutatesInput = true;
    self._preprocess = fill;
  }
  const errFn = mod.validate;
  // The generated function's own result, rejected: if it says valid where the
  // verdict said no, the disagreement is reported rather than turned into an
  // acceptance, as the core does.
  const raw = (data) => {
    const r = errFn(data);
    return r && r.valid === false ? r : VERDICT_DISAGREES;
  };
  const rich = (data) => new RichRejection(raw(data), data, null, self, schema, _enrichLazy);
  const buildErrors = (data) => rich(data).errors;
  const buildRawErrors = (data) => rich(data)._ataRaw();
  const api = {
    validate(data) {
      if (isValid(data)) return { valid: true, data, errors: EMPTY_ERRORS };
      // The runtime returns the rich rejection directly when it rewrites input.
      if (fill) return rich(data);
      return new LazyRejection(buildErrors, data, buildRawErrors);
    },
    isValidObject(data) {
      return isValid(data);
    },
    validateJSON(text) {
      const p = parse(text);
      if (p.error) return new LazyJsonRejection(syntaxRejection(p.error), text, self, _enrichLazy);
      if (isValid(p.value)) return VALID_RESULT;
      return new LazyJsonRejection(raw(p.value), text, self, _enrichLazy);
    },
    isValidJSON(text) {
      const p = parse(text);
      return p.error ? false : isValid(p.value);
    },
  };
  installExtension(api, schema, (base, ext) => {
    const json = extendJSON(base, ext, fill);
    return {
      // The verdict is the schema's and the check's. A failure lists the
      // schema's errors, then the check's, read when somebody asks.
      validate(data) {
        const r = base.validate(data);
        if (r.valid && ext.check(data)) return r;
        return new ExtendedRejection(r, data, ext.errors);
      },
      isValidObject: (d) => base.isValidObject(d) && ext.check(d),
      validateJSON: json.validateJSON,
      isValidJSON: json.isValidJSON,
    };
  });
  // Standard Schema V1, as the runtime Validator hands it out, so a validator
  // the build compiled away still works where the runtime one did (a form
  // library, a router, an RPC layer). The schema it publishes is the one the
  // module was built from, as the runtime reads it.
  installStandard(api, () => schema, (self, value) => self.validate(value));
  return api;
}

// validate() under a check, as the runtime reports it (ExtendedRejection in
// validator-core.js): the inner result's errors, then the check's.
class ExtendedRejection {
  #inner; #data; #collect; #errors = null;
  constructor(inner, data, collect) {
    this.valid = false;
    this.#inner = inner;
    this.#data = data;
    this.#collect = collect;
  }
  get errors() {
    if (this.#errors === null) {
      const inner = this.#inner;
      const more = this.#collect(this.#data) || [];
      const all = inner.valid ? more : inner.errors.concat(more);
      this.#errors = all.length ? all : [EXT_FALLBACK];
    }
    return this.#errors;
  }
  toJSON() {
    return { valid: false, errors: this.errors };
  }
  _ataRaw() {
    const inner = this.#inner;
    const more = this.#collect(this.#data) || [];
    const raw = inner.valid ? more : (typeof inner._ataRaw === 'function' ? inner._ataRaw() : inner.errors).concat(more);
    return raw.length ? raw : [EXT_FALLBACK];
  }
}
Object.defineProperty(ExtendedRejection.prototype, 'errors', { enumerable: true });

module.exports = { fromCompiled, COMPILED_OPTIONS };
