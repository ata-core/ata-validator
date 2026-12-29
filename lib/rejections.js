'use strict';

// The rejection objects validate() returns, and the helpers
// that build their errors on first read: declaration-order sorting,
// enrichment, typo correlation and source frames. Shared by the validator core
// and by the wrapper around a compiled module, so both report errors through
// the same code. The one validateJSON() returns is in lib/json-rejections.js.

const { ordinalFor: schemaOrdinal, rankFor: schemaRank } = require('./schema-order');

// Rejection result with errors materialized on first read. The accessor
// lives on the prototype so constructing one is a plain allocation; an
// object-literal getter would create a closure and define an accessor
// property on every rejection, which showed up as the single largest cost
// on the rejection path. `toJSON` keeps JSON.stringify output identical to
// the eager shape. Note for tests: deepStrictEqual against a plain object
// compares prototypes; read `.errors` and compare that.
// What it holds to build them, the document among it, is in private fields:
// as own properties they were what Object.keys, a spread and console.log
// showed of a rejection, the whole document and not the errors.
class LazyRejection {
  #build; #data; #errors = null; #buildRaw; #passed;
  // `passed`: a string the verdict found to be an email before it stopped, or
  // undefined (see RESULT_FALSE in lib/js-compiler.js).
  constructor(build, data, buildRaw, passed) {
    this.valid = false;
    this.#build = build;
    this.#data = data;
    this.#buildRaw = buildRaw;
    this.#passed = passed;
  }
  get errors() {
    if (this.#errors === null) this.#errors = this.#build(this.#data, this.#passed);
    return this.#errors;
  }
  // Which builder answers, for the tests that count the rich generated path.
  get _build() {
    return this.#build;
  }
  toJSON() {
    return { valid: false, errors: this.errors };
  }
  // Raw shape for consumers that carry only message and path, such as the
  // Standard Schema bridge: schema order, no enrichment. Reading `errors`
  // afterwards still enriches through its own build.
  // `issues`: finished issues will do (issuesOf in lib/codegen-engine.js).
  _ataRaw(issues) {
    return this.#buildRaw ? this.#buildRaw(this.#data, issues) : this.errors;
  }
}
// Enumerable, as it was: for-in over a rejection still names `errors`.
Object.defineProperty(LazyRejection.prototype, 'errors', { enumerable: true });

// From here to the end marker, with the require of lib/schema-order.js at the
// top, lib/rejection-core.js and, from the rejection-order marker,
// lib/rejection-order.js are a copy of this file
// (scripts/gen-rejection-core.js): the rejections without the enrichment, for
// the 2.0 Validator, which loads the enrichment only through its richErrors
// feature (lib/features/richErrors.js). Nothing between the markers may name
// lib/enrich-error.js or lib/correlate.js.
// ---- rejection-core: begin ----
// The rejection the rich-errors wrapper returns. `errors` is built on first
// read and cached; `_ataRaw()` is the raw, schema-ordered list for consumers
// that carry only message and path, such as the Standard Schema bridge.
// Prototype accessors, not per-instance ones: see LazyRejection.
class RichRejection {
  #result; #data; #rawInput; #self; #root; #enrich; #cached = null;
  // `rawInput` is the JSON text validateJSON was given, or null for validate(data).
  // The position map it implies is built in the `errors` getter, not here: it is
  // a full walk of the document, it is only ever read through an error's
  // dataFrame, and building it on every rejection cost a caller that reads
  // `.valid` about 460 microseconds on a 50 KB document. Holding the text rather
  // than reading `self._lastRawInput` later also keeps the result independent of
  // what the instance does after this call returns.
  constructor(result, data, rawInput, self, root, enrich) {
    this.valid = false;
    this.#result = result;
    this.#data = data;
    this.#rawInput = rawInput;
    this.#self = self;
    this.#root = root;
    this.#enrich = enrich;
  }
  get errors() {
    if (this.#cached === null) {
      this.#cached = presentErrors(this.#result.errors || [], this.#data, this.#rawInput, this.#self, this.#root, this.#enrich);
    }
    return this.#cached;
  }
  toJSON() {
    return { valid: false, errors: this.errors };
  }
  _ataRaw() {
    let raw = this.#result.errors || [];
    if (needsOrdering(raw)) raw = sortErrorsBySchemaOrder(this.#root, raw);
    return raw;
  }
}
// The position map builder of lib/json-rejections.js, which sets it when it
// loads. Only validateJSON passes JSON text here, and the code that calls it
// loads that module first (were it not, the call below throws, it does not
// skip the frames); validate() and a compiled wrapper without the JSON
// entry points never load it, so their bundles carry neither it nor the
// rejection validateJSON returns (532 bytes gzipped of the wrapper).
let _positionsFor = null;
function _setPositionsFor (fn) { _positionsFor = fn; }

// Orders a raw error list and gives it the shape the caller asked for: the
// legacy key set, or enriched. Shared by both rejection classes below.
function presentErrors(raw, data, rawInput, self, root, enrich) {
  if (needsOrdering(raw)) raw = sortErrorsBySchemaOrder(root, raw);
  // ---- source positions: begin ----
  // The position map, resolved on the first read of an error's frame (see
  // defineLazyFrames in lib/rejections.js): a walk of the document that a
  // caller reading messages and paths never needs.
  const lazyPositions = enrich && raw.length && rawInput != null ? _positionsFor(self, rawInput, raw) : null;
  // One options object for the whole list, not one per error.
  const opts = enrich && raw.length
    ? {
        data,
        attachFrames,
        lazyPositions,
        schemaPositions: self._schemaPositions,
        schemaFile: self._source ? self._source.path : undefined,
      }
    : null;
  // ---- source positions: end ----
  const cached = opts
    ? raw.map((e) => enrich(e, opts))
    // The v0.14 shape is a fixed key set; the ordering key the
    // generated code carries is dropped from it here.
    : raw.map(stripOrdinal);
  // Correlation is published, never applied. Both halves of a typo pair
  // stay in the array; `related` only says they are one mistake, so a
  // wrong pairing costs a sentence rather than a hidden violation.
  // In lib/rejection-core.js the enrichment carries this step as
  // `enrich.related` (scripts/gen-rejection-core.js).
  if (enrich && cached.length > 1) attachRelated(cached);
  // No diagnostic payload here. validate(data) is the library hot path,
  // and attaching one cost about 100 ns per rejection for a consumer
  // that never renders. The text path attaches it, and a renderer given
  // `{ data }` builds frames for object input on request.
  return cached;
}

Object.defineProperty(RichRejection.prototype, 'errors', { enumerable: true });


// A raw error in the legacy shape. The error generator writes `code` and
// `docUrl` into its literals because a standalone module returns them as they
// are; the runtime's legacy shape never had them, and the interpreter leaves
// them out, so they are dropped here with the ordering key `_o`. A collapsed
// oneOf/anyOf error keeps its code, which both engines give it, and its
// branch errors get the same treatment, so the shape does not depend on
// which engine answered.
const COLLAPSE_CODES = new Set(['ATA4001', 'ATA4002', 'ATA4003']);
function stripOrdinal(e) {
  if (e === null || typeof e !== 'object') return e;
  // Generated code keeps errors at a fixed path as frozen literals shared by
  // every call, marked with a non-enumerable `_s` (see sharedErr in
  // lib/js-compiler.js). The caller gets its own copy, as it always has, so an
  // error it edits (a translated message) is its own and editing it does not
  // throw. Those literals hold the five keys of this shape and nothing else
  // enumerable, so a literal of the same shape copies them: spreading one cost
  // twice as much, and Object.isFrozen, which used to pick them out, more than
  // the copy itself.
  if (e._s === true && e.code === undefined && e.docUrl === undefined && e.branchErrors === undefined) {
    return { keyword: e.keyword, instancePath: e.instancePath, schemaPath: e.schemaPath, params: e.params, message: e.message };
  }
  // A collapsed oneOf/anyOf error has one of the two shapes __ataCollapse in
  // lib/branch-collapse.js builds, the only place these codes come from. Its
  // fields are copied by name, in that order, without the ordinal: walking
  // its keys with for-in was most of the cost of reading such an error.
  // One that carries verbose's fields takes the copy of every key below,
  // which keeps them; this one dropped them.
  if (e.path !== undefined && e.docUrl === undefined && COLLAPSE_CODES.has(e.code) && !('parentSchema' in e)) {
    const out = { code: e.code, keyword: e.keyword, instancePath: e.instancePath, path: e.path, schemaPath: e.schemaPath, message: e.message, params: e.params };
    if ('branchErrors' in e) out.branchErrors = Array.isArray(e.branchErrors) ? e.branchErrors.map(stripOrdinal) : e.branchErrors;
    return out;
  }
  if (e._o === undefined && e.docUrl === undefined && (e.code === undefined || COLLAPSE_CODES.has(e.code)) && !e.branchErrors) return e._s === true ? { ...e } : e;
  const out = {};
  for (const k in e) {
    if (k === '_o' || k === 'docUrl') continue;
    if (k === 'code' && !COLLAPSE_CODES.has(e.code)) continue;
    out[k] = k === 'branchErrors' && Array.isArray(e[k]) ? e[k].map(stripOrdinal) : e[k];
  }
  return out;
}

// ---- rejection-order ----
// Errors in schema declaration order. Each error's key is its schemaPath's
// pre-order ordinal in the root schema: written into the literal by the code
// generator (`_o`), looked up once per path otherwise. Errors behind the same
// `$ref` share the ordinal of that `$ref`, and among themselves go by their
// place in the target (rankFor), so they come out in the order they would
// inline, whichever engine produced them. Most rejections come out already
// ordered, and those return without sorting or allocating.
// A list of one can still hold a collapsed error whose branch errors, at any
// depth, need ordering.
function needsOrdering(raw) {
  if (raw.length > 1) return true;
  const e = raw[0];
  return raw.length === 1 && e !== null && typeof e === 'object' && Array.isArray(e.branchErrors) && needsOrdering(e.branchErrors);
}

// A collapsed oneOf/anyOf error carries the closest branch's errors, which
// each engine produces in its own walk order. They go in schema order like the
// list they sit in, so which engine answered cannot be read off them.
function sortBranchErrors(rootSchema, errors) {
  let out = null;
  for (let i = 0; i < errors.length; i++) {
    const e = errors[i];
    const b = e !== null && typeof e === 'object' ? e.branchErrors : undefined;
    if (!Array.isArray(b) || b.length === 0) continue;
    const sb = sortErrorsBySchemaOrder(rootSchema, b);
    if (sb === b) continue;
    if (out === null) out = errors.slice();
    out[i] = Object.assign({}, e, { branchErrors: sb });
  }
  return out === null ? errors : out;
}

function sortErrorsBySchemaOrder(rootSchema, errors) {
  errors = sortBranchErrors(rootSchema, errors);
  const n = errors.length;
  const keys = new Array(n);
  let sorted = true;
  let prev = -1;
  let prevPath = null;
  for (let i = 0; i < n; i++) {
    const e = errors[i];
    let o = typeof e._o === 'number' ? e._o : schemaOrdinal(rootSchema, e.schemaPath);
    // An error with no place in this document (an appended custom-keyword
    // error, a path into another schema) stays next to the error before it,
    // which is where the rank comparison left it too.
    if (o === null) o = prev < 0 ? 0 : prev;
    keys[i] = o;
    if (o < prev || (o === prev && sorted && e.schemaPath !== prevPath && tieOrder(rootSchema, prevPath, e.schemaPath) > 0)) sorted = false;
    prev = o;
    prevPath = e.schemaPath;
  }
  if (sorted) return errors;
  // Error lists are usually short. A stable insertion sort over the integer
  // keys moves the errors in tandem with no index array; equal keys fall back
  // to the rank only when the paths differ. It is quadratic, though: 20000
  // errors out of order took seconds. Past a short list the platform's sort,
  // which is stable, orders an index array by the same comparison.
  if (n > 32) {
    const idx = new Array(n);
    for (let i = 0; i < n; i++) idx[i] = i;
    idx.sort((a, b) => (keys[a] - keys[b]) || (keys[a] === keys[b] && errors[a].schemaPath !== errors[b].schemaPath ? tieOrder(rootSchema, errors[a].schemaPath, errors[b].schemaPath) : 0) || a - b);
    const res = new Array(n);
    for (let i = 0; i < n; i++) res[i] = errors[idx[i]];
    return res;
  }
  const out = errors.slice();
  for (let i = 1; i < n; i++) {
    const k = keys[i];
    const e = out[i];
    let j = i - 1;
    while (j >= 0 && (keys[j] > k || (keys[j] === k && tieOrder(rootSchema, out[j].schemaPath, e.schemaPath) > 0))) {
      keys[j + 1] = keys[j]; out[j + 1] = out[j]; j--;
    }
    keys[j + 1] = k;
    out[j + 1] = e;
  }
  return out;
}

// Order of two paths with the same ordinal: positive when `a` belongs after
// `b`. Zero keeps them as they are, for identical paths and for paths
// outside this document.
function tieOrder(rootSchema, a, b) {
  if (a === b) return 0;
  const ra = schemaRank(rootSchema, a), rb = schemaRank(rootSchema, b);
  if (ra === null || rb === null) return 0;
  const m = Math.min(ra.length, rb.length);
  for (let k = 0; k < m; k++) if (ra[k] !== rb[k]) return ra[k] - rb[k];
  return ra.length - rb.length;
}

// ---- rejection-core: end ----

let _enrichFn = null;
function _enrichLazy(e, opts) {
  if (_enrichFn === null) _enrichFn = require('./enrich-error').enrich;
  return _enrichFn(e, opts);
}

// Resolved once. A require() inside the function was re-resolving the path
// on every rejection, which the profile showed as internalModuleStat at the
// top of the reject path, above the correlation it was loading.
let _correlateTypos = null;
function attachRelated (errors) {
  if (_correlateTypos === null) _correlateTypos = require('./correlate').correlateTypos;
  const pairs = _correlateTypos(errors);
  if (pairs === null) return errors;
  for (const [from, to] of pairs) {
    const e = errors[from];
    if (!e) continue;
    if (e.related) { if (!e.related.includes(to)) e.related.push(to); }
    else e.related = [to];
  }
  return errors;
}

// Only the text and source-aware entries supply positions. Keep frame
// construction here so the table entry need not load these helpers.
function attachFrames (rawErr, out, opts) {
  if (opts.lazyPositions) {
    const params = rawErr.params;
    const named = params && (params.additionalProperty || params.unevaluatedProperty);
    defineLazyFrames(out, out.path, named, opts.lazyPositions);
  }

  // Attach schema source frame when the validator was constructed with a
  // `source` option. schemaPath looks like "#/properties/email/format" — strip
  // the leading "#" before lookup. Fall back to the `#key` variant which the
  // position scanner stores for the keyword name itself.
  if (opts.schemaPositions && rawErr.schemaPath) {
    const sp = rawErr.schemaPath;
    const ptr = sp.startsWith('#') ? sp.slice(1) : sp;
    const hit = opts.schemaPositions[ptr] || opts.schemaPositions[ptr + '#key'];
    if (hit) {
      out.schemaSource = { file: opts.schemaFile, line: hit.line, col: hit.col, text: hit.text };
    }
  }
}

// `dataFrame` and `anchor` as accessors that resolve the position map on the
// first read of either, on any error of the list (the map is shared through
// `lazy`), and then become plain data properties, or go away when the map has
// no entry for the error, which is the shape the eager path gives. Both are
// enumerable, so JSON.stringify and a deep comparison read them as values;
// a write replaces the accessor the way an assignment to a plain field would.
function defineLazyFrames (out, path, named, lazy) {
  let done = false;
  let frames = null;
  const resolve = () => {
    if (done) return frames;
    done = true;
    const positions = lazy();
    const own = positions ? positions[path] : null;
    const dataFrame = own ? { byteOffset: own.byteOffset, length: own.length, line: own.line, col: own.col, text: own.text } : undefined;
    if (dataFrame !== undefined && own.textCol !== undefined) dataFrame.textCol = own.textCol;
    const child = positions && named ? positions[(path === '' ? '' : path) + '/' + named] : null;
    const src = child || own;
    let anchor;
    if (src) {
      anchor = { line: src.line, col: src.col, length: src.length };
      if (src.keyOffset !== undefined) {
        anchor.keyLine = src.keyLine;
        anchor.keyCol = src.keyCol;
        anchor.keyLength = src.keyLength;
      }
    }
    frames = { dataFrame, anchor };
    if (dataFrame !== undefined) Object.defineProperty(out, 'dataFrame', { value: dataFrame, enumerable: true, configurable: true, writable: true });
    else delete out.dataFrame;
    if (anchor !== undefined) Object.defineProperty(out, 'anchor', { value: anchor, enumerable: true, configurable: true, writable: true });
    else delete out.anchor;
    return frames;
  };
  const settable = (name) => (v) => Object.defineProperty(out, name, { value: v, enumerable: true, configurable: true, writable: true });
  Object.defineProperty(out, 'dataFrame', { get () { return resolve().dataFrame; }, set: settable('dataFrame'), enumerable: true, configurable: true });
  Object.defineProperty(out, 'anchor', { get () { return resolve().anchor; }, set: settable('anchor'), enumerable: true, configurable: true });
}

module.exports = { attachFrames, LazyRejection, RichRejection, presentErrors, needsOrdering, _enrichLazy, attachRelated, sortErrorsBySchemaOrder, stripOrdinal, _setPositionsFor };
