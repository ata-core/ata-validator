'use strict';

// The full package: the validator core with the code generator registered,
// plus the tools no Validator calls (TypeScript generation, renderers, output
// formats). The core lives in lib/validator-core.js and the code generator in
// lib/codegen-engine.js, so that the edge entry (index.edge.js) and
// ata-validator/lite can load the core without it.
const core = require('./lib/validator-core.js');
// The 2.0 entries of a browser or worker bundle register features with
// Validator.use(). This Validator carries every one, so code shared with a
// page calls it here to no effect. Assigned in the Node entries only: on the
// class it would be bytes in the 1.x edge and lite bundles.
core.Validator.use = function use () { return this; };
// What differs by platform, as lib/host.js has it. Written out here so a
// process that requires the package reads one file less.
const callable = (m) => (typeof m === 'function' ? m : m.default);
core._internals.host = {
  native: () => callable(require('./lib/native-load'))(),
  attach: (self, native) => callable(require('./lib/native-attach.js'))(self, native),
  installBufferApis: (self, name, native, keepsVerdict) => require('./lib/buffer-gate.js').installBufferApis(self, name, native, keepsVerdict),
  interpreter: () => require('./lib/interpreter'),
};
const { env } = require('./lib/env');
const { isV1Dialect } = require('./lib/dialect');

// Validation as the body arrives: `v.stream(opts)` is a record stream over the
// validator (lib/stream.js), loaded on first use. Defined here, on the Node
// entry, and not in the core: the lite, edge and browser builds are measured
// to the byte and a static require from the core would put the stream into
// every one of them; there `ata-validator/stream` is imported where it is used.
Object.defineProperty(core.Validator.prototype, 'stream', {
  configurable: true, writable: true,
  value: function stream (opts) { return require('./lib/stream.js').streamValidator(this, opts); },
});
// The code generator loads on first need, or once the event loop is free,
// not with the package: it is most of what requiring the package parsed. The
// timer is unref'd, so a script that has finished does not stay to load it.
// The loader lives here rather than in the core, which the browser build
// shares and which has no use for it there.
// On V8 a closed object's walk asks who owns a key before it compares names
// (lib/v8-forms.js, which has the reasons and does the same for a written
// module; the expression is here too, so a process reads one file less). The
// functions of a process are made again for each validator of a schema: the
// shared name `_hop` is then a variable to V8 and each key became a call, 82
// against 28 ns from the sixth validator on, so they read hasOwnProperty where
// it lives. A bundle without `process` keeps the text as it came.
const ON_V8 = typeof Bun === 'undefined' && !!globalThis.process?.versions?.v8;
const ownFirst = (compileFn) => {
  const { compileFunction } = compileFn;
  // A name is the schema's text, which the generators write in an alphabet
  // of its own (lib/schema-text.js): no ASCII character, so the expression
  // reads it without knowing what is in it.
  const walk = /for\(var _k in ([^()]+)\)if\(((?:_k!==[^\x00-\x7f]+&&)+)_hop\.call\(\1,_k\)\)(return false|break _no)/g;
  compileFn.compileFunction = (...args) => {
    const last = args.length - 1;
    if (last >= 0 && args[last].includes('&&_hop.call(')) args[last] = args[last].replace(walk, (m, v, names, out) => `for(var _k in ${v})if(Object.prototype.hasOwnProperty.call(${v},_k)&&${names.slice(0, -2)})${out}`);
    return compileFunction(...args);
  };
};
let engine = null;
const loadCodegen = () => {
  if (engine === null) {
    if (ON_V8) ownFirst(require('./lib/compile-fn.js'));
    core._registerCodegen(engine = require('./lib/codegen-engine.js'));
  }
  return engine;
};
core._setCodegenLoader(loadCodegen);
const { validateOnce } = require('./lib/validate-once.js');
validateOnce(core.Validator);
// A flat schema's first isValidObject(), while the generator is not loaded, is
// answered by its tier-0 plan: loading the generator took about 3 of that
// call's 5 ms (Node 24), for a verdict the plan gives. The next call goes the
// usual way and loads it, so a process that checks one document and exits does
// not. Only for the first validator of the process: the ones after it are
// counted at their first call (coldTwin in lib/codegen-engine.js), and past
// sixteen start on an interpreted twin. Here and not in the core, which the
// lite and edge bundles carry.
let first = true;
const coldTwin = core.Validator.prototype._coldTwin;
core.Validator.prototype._coldTwin = function (verdict) {
  if (verdict === 1 && first && engine === null && !this._interpretOnly && this._verdictTail === null && this._validateTail === null &&
      !this._usesKeywords && !this._needsPreprocess() && !env('ATA_FORCE_NAPI')) {
    first = false;
    const schema = this._schemaObj;
    if (require('./lib/shape-classifier').classify(schema).tier === 0) {
      const { buildTier0Plan, tier0Verdict } = require('./lib/tier0');
      return { isValidObject: tier0Verdict(buildTier0Plan(schema, this._userFormats, isV1Dialect(schema), false)) };
    }
  }
  return coldTwin.call(this);
};
// The patternFallback option, read when a validator asks for it.
core._internals.pf = () => require('./lib/pattern-fallback.js');
// Whether a preprocess pass can be left out of a buffer verdict.
core._internals.kv = (v) => require('./lib/defaults-safety.js').keepsVerdict(v, core.Validator);
const warm = setTimeout(loadCodegen, 0);
if (typeof warm === 'object' && typeof warm.unref === 'function') warm.unref();

// A process whose first check comes after the event loop has turned, a
// server's first request, pays on that check for V8 compiling the generator's
// functions and the error builders: on a four-field schema 5 ms for the
// verdict and 7 to 10 ms for the first error list, measured with the
// generator already loaded. One check of a small schema, accepted and
// rejected, run once the loop is free, moves that off the request: 0.5 and
// 0.7 ms after it (the same warm-up as the browser build's, lib/tiering.js).
// It runs only where a validator was built and is still uncompiled when the
// loop turns: a script that builds one and checks in the same tick never runs
// it, and the timer is unref'd, so a finished script does not stay for it.
// ATA_NO_WARM=1 turns it off.
let built = null;
core._registerBuiltHook((v) => {
  if (built === null) {
    built = [];
    const t = setTimeout(warmUp, 0);
    if (typeof t === 'object' && typeof t.unref === 'function') t.unref();
  }
  if (built.length < 8) built.push(new WeakRef(v));
});
function warmUp () {
  const list = built;
  built = [];
  core._registerBuiltHook(null);
  // Through lib/env: the browser field's `require` condition points a page's
  // bundler here, and a page has no `process`.
  if (env('ATA_NO_WARM') === '1') return;
  // Untouched: neither compiled for validate() nor a verdict or validate
  // method read off it (the prototype's accessors bind the method on the
  // instance at the first read, a verdict-only compile sets no other mark).
  const untouched = (v) => !v._initialized && !v._early && !Object.prototype.hasOwnProperty.call(v, 'isValidObject') && !Object.prototype.hasOwnProperty.call(v, 'validate');
  if (!list.some((r) => { const v = r.deref(); return v !== undefined && untouched(v); })) return;
  try {
    const v = new core.Validator({
      type: 'object',
      properties: {
        a: { type: 'string', minLength: 2, maxLength: 9, pattern: '^[a-z]+$', format: 'email' },
        b: { type: 'integer', minimum: 1, maximum: 9 },
        c: { type: 'array', items: { type: 'string' }, maxItems: 3 },
        d: { const: true },
        e: { type: 'object', properties: { f: { type: 'string' } }, required: ['f'] },
      },
      required: ['a', 'b'],
    });
    v.isValidObject({ a: 'ab@c.de', b: 2, c: ['x'], d: true, e: { f: 'x' } });
    void v.validate({ a: '1', b: 0, c: [1], d: false, e: {} }).errors.length;
  } catch { /* a warm-up never reaches the caller */ }
}

// The public names. lib/public-api.js holds the same for index.edge.js; they
// are written out here rather than required so that loading the package in
// Node reads one file fewer (tests/test_edge_entry.js and
// tests/test_esm_exports.js hold the two to the same names).




// The parts no Validator calls: TypeScript generation, the error renderers,
// the spec output format, the retry message for language models, the schema
// description and the suggestion helper. ata-validator/lite leaves them out.
// Each loads its module on first call. None of them is on the path to a first
// validated request, and together they were about a sixth of what requiring
// the package cost.
function toTypeScript (...a) { return require('./lib/ts-gen').toTypeScript(...a); }
function renderPretty (...a) { return require('./lib/render-pretty').renderPretty(...a); }
function renderCompact (...a) { return require('./lib/render-compact').renderCompact(...a); }
function toOutput (...a) { return require('./lib/output-format').toOutput(...a); }
function toRetryMessage (...a) { return require('./lib/retry-message').toRetryMessage(...a); }
function describeSchema (...a) { return require('./lib/describe-schema').describeSchema(...a); }
function renderJSON (...a) { return require('./lib/render-json').renderJSON(...a); }

// Walk a JSON pointer (RFC 6901 escapes) into a data tree. Mirrors the helper
// inside lib/suggestions.js, kept local to avoid exporting an internal.
function _walkPointer (root, pointer) {
  if (!pointer) return root;
  const parts = pointer.replace(/^\//, '').split('/').map(s => s.replace(/~1/g, '/').replace(/~0/g, '~'));
  let cur = root;
  for (const p of parts) { if (cur == null) return undefined; cur = cur[p]; }
  return cur;
}

// Post-hoc suggestion enrichment for AOT-compiled validators. The standalone
// modules do not embed the suggestion engine, so consumers who want
// suggestions pass the error array through this after validation.
function attachSuggestions (errors, data) {
  if (!errors) return errors;
  const { suggestFor } = require('./lib/suggestions');
  const { reprValue } = require('./lib/enrich-error');
  for (const e of errors) {
    if (!e || e.suggestion) continue;
    let received = e.received;
    if (received === undefined && data !== undefined) {
      const ptr = e.instancePath != null ? e.instancePath : (e.path || '');
      const raw = _walkPointer(data, ptr);
      if (raw !== undefined || ptr === '') received = reprValue(raw);
    }
    const probe = received !== undefined && e.received === undefined
      ? Object.assign({}, e, { received })
      : e;
    const s = suggestFor(probe, data);
    if (s) e.suggestion = s;
  }
  // AOT modules import nothing, so this is their only route to a frame. The
  // caller holds the original object and ran no preprocessing through here.
  const source = require('./lib/diagnostic-source');
  source.setDiagnosticSource(errors, { data, mutatesInput: false });
  return errors;
}

// Loaded on first call, like the tools: a process that never calls them does
// not read the file.
function defineSchema (schema) { return require('./lib/schema-helpers.js').defineSchema(schema); }
function schemaOf (...a) { return require('./lib/schema-helpers.js').schemaOf(...a); }

module.exports = {
  Validator: core.Validator,
  compile: core.compile,
  validate: core.validate,
  validateAsync: core.validateAsync,
  parseAsync: core.parseAsync,
  version: core.version,
  createPaddedBuffer: core.createPaddedBuffer,
  SIMDJSON_PADDING: core.SIMDJSON_PADDING,
  parseJSON: core.parseJSON,
  toTypeScript,
  defineSchema,
  schemaOf,
  renderPretty,
  renderCompact,
  toOutput,
  toRetryMessage,
  describeSchema,
  renderJSON,
  attachSuggestions, // internal: used by the renderers; not public API
};
