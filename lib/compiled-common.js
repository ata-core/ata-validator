'use strict';

// What the two compiled wrappers share: which Validator options they accept,
// the defaults pass, and JSON parsing. lib/compiled.js answers all four entry
// points; lib/compiled-verdict.js answers only the two that return a boolean,
// so a bundle that never reads errors does not carry the error pipeline.

// A module from 1.58.0 on fills its own defaults (`applyDefaults`, exported
// when the schema has one, the same pass as the runtime's: tests hold the two
// equal), so the wrapper takes that and the defaults engine stays out of a
// bundle that wraps current modules. An older module, or one without the
// version stamp, takes the runtime's pass as before (lib/compiled-defaults.js).
const MODULE_DEFAULTS_SINCE = [1, 58, 0];
function carriesDefaults (mod) {
  const v = typeof mod.ataVersion === 'string' ? mod.ataVersion.split(/[.-]/).slice(0, 3).map(Number) : null;
  if (!v || v.some((n) => !Number.isInteger(n))) return false;
  for (let i = 0; i < 3; i++) if (v[i] !== MODULE_DEFAULTS_SINCE[i]) return v[i] > MODULE_DEFAULTS_SINCE[i];
  return true;
}
function defaultsFor (mod, schema) {
  if (carriesDefaults(mod)) return typeof mod.applyDefaults === 'function' ? mod.applyDefaults : null;
  const d = require('./compiled-defaults');
  return (typeof d === 'function' ? d : d.default)(schema);
}

// The Validator options the wrapper answers the same way as the runtime.
// Anything else changes what the runtime does in a way the wrapper does not
// reproduce, so it is refused rather than ignored.
const COMPILED_OPTIONS = Object.freeze(['useDefaults']);

// The Validator options a build reproduces in the module it writes from the
// schema (lib/ir/emit.mjs specialize), not in the wrapper: `formats` given as
// functions written in the options, each a call in the module that the build
// hands the caller's function (setFormats); `schemas`, the documents read at
// build time and resolved with the same base-URI rules, a reference that
// resolves to nothing refusing the build; `assertFormat`. Kept apart from
// COMPILED_OPTIONS on purpose: a plugin that knows only that list writes
// only useDefaults into the wrapper's options and would drop these, and the
// wrapper cannot tell what a module was built with, so it still refuses them.
const BUILD_OPTIONS = Object.freeze(['assertFormat', 'formats', 'schemas']);

// Under `useDefaults: true` the document is filled in before it is checked,
// on every entry point, as the runtime does. Without it nothing is filled.
function prepare(mod, schema, options, name) {
  if (options !== undefined && (options === null || typeof options !== 'object')) {
    throw new TypeError(`${name} options must be an object`);
  }
  for (const key of Object.keys(options || {})) {
    if (!COMPILED_OPTIONS.includes(key)) {
      throw new TypeError(`${name} does not support the ${key} option; a Validator with it has to stay on the runtime`);
    }
  }
  const fill = options && options.useDefaults === true ? defaultsFor(mod, schema) : null;
  const isValid = fill ? (d) => { fill(d); return mod.isValid(d); } : mod.isValid;
  return { fill, isValid };
}

// Bytes are read as UTF-8, strictly (lib/validator-full.js says why); the
// decoder's TypeError is text that does not parse.
function parse(text) {
  try { return { value: JSON.parse(text instanceof Uint8Array ? new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(text) : text) }; } catch (e) {
    if (!(e instanceof SyntaxError || e instanceof TypeError)) throw e;
    return { error: e };
  }
}

// A frozen stand-in, as the runtime reports, when a document fails and neither
// the schema nor the extension says why (the data changed in between).
const EXT_FALLBACK = Object.freeze({ keyword: 'validation', instancePath: '', schemaPath: '#', params: {}, message: 'schema validation failed' });

// A check the schema does not carry, registered the way @ata-project/keywords
// registers `instanceof` and `typeof` on a Validator: `_extendChecks(resolve)`
// before the first call, where resolve() returns { check, errors } or null.
// The wrapper answers as the runtime does under such a check
// (validator-core.js, _extendValidate and _jsonEntryWrappers): the verdict is
// the schema's and the check's; validate() lists the schema's errors, then
// the check's; the JSON entry points run the check only on text the schema
// accepts. `extend(ext)` returns the wrapper's methods under the check, and is
// called once, on the first call after registering, with the resolved check.
function installExtension(api, schema, extend) {
  let resolvers = null;
  const define = (name, value) => Object.defineProperty(api, name, { value, configurable: true, writable: true, enumerable: false });
  define('_schemaObj', schema);
  define('_initialized', false);
  define('_extendChecks', function (resolve) {
    if (typeof resolve !== 'function') throw new TypeError('_extendChecks expects a function');
    if (resolvers === null) {
      resolvers = [];
      const base = {};
      for (const name of Object.keys(api)) base[name] = api[name];
      // Resolved on the first call to any method, as the runtime resolves at
      // its first compile, and the methods are bound once from then on.
      let bound = null;
      const bind = () => {
        if (bound === null) {
          let ext = null;
          for (const r of resolvers) {
            const x = r();
            if (!x) continue;
            ext = ext === null ? x : combine(ext, x);
          }
          bound = ext === null ? base : extend(base, ext);
          for (const name of Object.keys(base)) api[name] = bound[name];
        }
        return bound;
      };
      for (const name of Object.keys(base)) api[name] = function (arg) { return bind()[name](arg); };
    }
    resolvers.push(resolve);
    return api;
  });
}

function combine(a, b) {
  return {
    check: (d) => a.check(d) && b.check(d),
    errors: (d) => {
      const x = a.errors(d), y = b.errors(d);
      if (!x) return y;
      if (!y) return x;
      return x.concat(y);
    },
  };
}

// The JSON entry points under a check, as the runtime has them. `fill` is
// the wrapper's defaults pass, or null: the check sees the document the
// schema checked, defaults filled, not the raw text.
function extendJSON(base, { check, errors }, fill) {
  const prepared = (text) => {
    const p = parse(text);
    if (!p.error && fill) fill(p.value);
    return p;
  };
  return {
    validateJSON: base.validateJSON && ((text) => {
      const res = base.validateJSON(text);
      if (!res.valid) return res;
      const p = prepared(text);
      if (p.error) return res;
      if (check(p.value)) return res;
      const e = errors(p.value);
      return e && e.length ? { valid: false, errors: e } : { valid: false, errors: [EXT_FALLBACK] };
    }),
    isValidJSON: (text) => {
      if (!base.isValidJSON(text)) return false;
      const p = prepared(text);
      return p.error ? true : check(p.value);
    },
  };
}

module.exports = { COMPILED_OPTIONS, BUILD_OPTIONS, prepare, parse, installExtension, extendJSON, EXT_FALLBACK };
