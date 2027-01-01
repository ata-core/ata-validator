'use strict';
let _interpMod = null;
const { compileFunction } = require('./compile-fn')
// The schema's own text in the code written here (lib/schema-text.js).
const { heldValue, heldText, plain } = require('./schema-text')

// The code generator as the validator core takes it (core._registerCodegen):
// the compiler and the paths a Validator installs when it produced a verdict
// function. index.js registers it; the edge entry (index.edge.js), for
// runtimes where generated code cannot run, and ata-validator/lite do not,
// so their bundles leave all of it out.
const core = require('./validator-core.js');

const jsCompiler = require('./js-compiler.js');
const { compileToJSCodegen } = jsCompiler;

// The compiled paths a Validator installs when the code generator produced a
// verdict function: the hybrid and combined forms of validate(), the lazy
// error resolvers, validateJSON() over simdjson and the scanner, abortEarly.
// They live here rather than in Validator#_ensureCompiled so that
// ata-validator/lite, which never has a verdict function, does not carry
// them. Called with the validator as `this` and the locals of
// _ensureCompiled in `ctx`; the error and combined functions are built later
// by the builders, so they are read through ctx.err() and ctx.combined().

// A rejection the native walker decided from the text alone. The errors come
// from parsing and validating in JS, on first read, so a caller that reads
// only `.valid` never parses the document. They are put in schema order here:
// the layer that orders validateJSON's errors with richErrors off acts on a
// document parsed during the call, and this one is parsed later, so its list
// came out in the order the function found it.
class TextRejection {
  #text; #validateText; #root; #errors = null;
  constructor (text, validateText, root) {
    this.valid = false;
    this.#text = text;
    this.#validateText = validateText;
    this.#root = root;
  }

  // As the other rejections serialize: the errors, not the fields that hold
  // the document's text.
  toJSON () {
    return { valid: false, errors: this.errors };
  }

  get errors () {
    if (this.#errors === null) {
      const errs = core._internals._mustReject(this.#validateText(this.#text)).errors;
      this.#errors = _needsOrdering(errs) ? _sortErrors(this.#root, errs) : errs;
    }
    return this.#errors;
  }
}

// Errors built enriched where they fail by the rich combined function (see
// makeRich in lib/enrich-site.js), for a validator whose errors are being read
// with richErrors on. Presenting them is the ordering and the `related` links
// presentErrors applies after enriching. Where the rich function does not
// reject (the data changed under the read), the plain fallback is presented
// the usual way.
const { needsOrdering: _needsOrdering, sortErrorsBySchemaOrder: _sortErrors, attachRelated: _attachRelated, LazyRejection, presentErrors, stripOrdinal, _enrichLazy } = require('./rejections');
const { registerDocuments } = require('./schema-order');
let _enrichFnIdx = null;
function _enrichOne(e, data) {
  if (_enrichFnIdx === null) _enrichFnIdx = require('./enrich-error').enrich;
  return _enrichFnIdx(e, data !== undefined ? { data } : null);
}
function richBuilder(combRich, root, presentFallback, fallback, plain, cleanPlain, extra) {
  // With a check from _extendValidate (every validator withKeywords returns)
  // the schema may accept what the check refused. The function that collects
  // the schema's errors says so itself (null below), so its verdict is not
  // asked first; the check's errors follow the schema's. Such a
  // validator stayed on the first builder for good before: 4.3 µs a read
  // against 1.9 on a document with 13 errors.
  if (extra) {
    const own = richBuilder(combRich, root, (raw, d) => raw === null ? null : presentFallback(raw, d), null, plain, cleanPlain);
    return (data) => {
      const errors = own(data);
      const more = extra(data);
      if (!more || !more.length) return errors || fallback;
      if (errors === null) return more;
      // The list is this read's own, so the check's few errors go onto it.
      for (let i = 0; i < more.length; i++) errors.push(more[i]);
      return errors;
    };
  }
  const { sr, srX } = require('./combined-runtime');
  const byKeys = require('./env').env('ATA_CHECK_SORT') ? srX : sr;
  const sort = (e) => _needsOrdering(e) ? _sortErrors(root, e) : e;
  // `mo`: the list came out in the reader's order (see compileToJSCombined).
  const inOrder = (r) => r.mo === true && byKeys === sr ? r.errors : r.errors.length > 1 && r.ks !== undefined ? byKeys(r.ks, r.errors, sort) : sort(r.errors);
  if (plain) {
    // The runtime-shape combined function writes each error fresh and in the
    // plain shape: no shared literal, no ordinal, no code or docUrl, no
    // collapsed branches (lib/js-compiler.js, compileToJSCombined with
    // runtimeShape). So without enrichment the list is the caller's as it is,
    // once in schema order. Checking each error for those fields instead cost
    // a megamorphic load per field per error across many schemas.
    // tests/test_error_read_paths.js holds every error handed out to being
    // the caller's own.
    return (data) => {
      const r = combRich(data);
      if (r.valid || !r.errors || !r.errors.length) return presentFallback(fallback, data);
      if (cleanPlain) return inOrder(r);
      return presentFallback(r.errors, data);
    };
  }
  // Only a function that says so takes the second argument: in the others it
  // has another meaning.
  const takes = combRich._takesPassed;
  const noPairs = combRich._noPairs === true;
  const { read } = require('./enrich-site');
  return (data, passed) => {
    if (read.container !== null) read.container = null;
    const r = combRich(data, takes ? passed : undefined);
    if (read.container !== null) read.container = null;
    if (r.valid || !r.errors || !r.errors.length) return presentFallback(fallback, data);
    const out = inOrder(r);
    // A collapsed oneOf or anyOf comes out plain (no docUrl) and is enriched
    // here, its branch errors with it, as presentErrors would. `raw` says the
    // list may hold one (see apRaw in lib/enrich-site.js).
    const ks = r.ks;
    const raw = ks === undefined || ks.raw;
    if (raw) {
      if (ks !== undefined) ks.raw = false;
      for (let i = 0; i < out.length; i++) {
        if (out[i].docUrl === undefined) out[i] = _enrichOne(out[i], data);
      }
    }
    if ((raw || !noPairs) && out.length > 1) _attachRelated(out);
    return out;
  };
}

// What `~standard` reads of a rejection, `raw(data)`, handing out finished
// issues once it is asked often: from the 64th read by a function that builds
// them where the errors happen (lib/issue-site.js). Where that function is not
// to be had, does not reject, or cannot say the order, the raw errors answer as
// before, and a schema whose lists keep doing so stops trying.
function issuesOf(compile, raw, extra) {
  let reads = 0;
  let build = null;
  let tries = 16;
  return (data, issues) => {
    if (issues !== true || tries === 0) return raw(data);
    if (build === null) {
      if (++reads < core._internals.HYBRID_TIER_CALLS) return raw(data);
      build = compile();
      if (build === null) { tries = 0; return raw(data); }
    }
    const r = build(data);
    let out = null;
    if (!r.valid) {
      out = r.errors;
      if (!r.mo && out.length > 1) { tries--; return raw(data); }
    }
    const more = extra === null ? null : extra(data);
    if (more && more.length) {
      const { issueOf } = require('./issue-site');
      if (out === null) out = [];
      for (let i = 0; i < more.length; i++) {
        if (!more[i].message) return raw(data);
        out.push(issueOf(more[i]));
      }
    }
    return out === null ? raw(data) : out;
  };
}

// The rejection validate() returns once it is the one-pass combined function
// (resultShape in compileToJSCombined): the errors are already built, plain,
// fresh and in schema order. Serialises as the lazy rejection does.
class EagerRejection {
  constructor(errors) {
    this.valid = false;
    this.errors = errors;
  }
  toJSON() {
    return { valid: false, errors: this.errors };
  }
  _ataRaw() {
    return this.errors;
  }
}

// A generated function run on documents that reach its nested paths (one key
// per declared property, and per property of `if`), {}, null and 0: some
// schemas produce code that throws on some input. Returns it, or null when it
// throws on any of them.
function probed (fn, s) {
  if (!fn) return null;
  try {
    const probe = {};
    if (s && s.properties) for (const k of Object.keys(s.properties)) probe[k] = "";
    if (s && s.if && s.if.properties) for (const k of Object.keys(s.if.properties)) probe[k] = "";
    fn(probe); fn({}); fn(null); fn(0);
    return fn;
  } catch { return null; }
}

function installCodegenPaths (ctx) {
  const { ABORT_EARLY_RESULT, HYBRID_TIER_CALLS, SIMDJSON_THRESHOLD, VALID_RESULT, _bindVerdict, _jsonSyntaxRejection, jsonText, wellFormed, _mustReject, _verboseWrap, getNative, isV1Dialect } = core._internals;
  const { jsFn, preprocess, fusedRemove, options, schemaObj, useSimdjsonForLarge, _buildCombined, _buildErr } = ctx;
  // errFn: the generated error function when it is safe, else the
  // interpreted engine, on every platform alike.
  // The interpreted engine re-validates failing data to produce full errors. If it disagrees with the codegen verdict
  // (it should not), a generic error keeps the result consistent.
  let _interp = null;
  const interp = () => _interp || (_interp = require('./interpreter').createInterpreter(schemaObj, {
    schemaMap: this._schemaMap.size > 0 ? this._schemaMap : null,
    formats: this._userFormats,
    v1: isV1Dialect(schemaObj),
    keywords: this._keywords,
    patternHook: this._patternHook,
  }));
  const jsOnlyFallback = (d) => {
    if (jsFn(d)) return { valid: true, data: d, errors: [] };
    const r = interp().validate(d);
    if (!r.valid) return r;
    return { valid: false, errors: [{ keyword: 'validation', instancePath: '', schemaPath: '', params: {}, message: 'schema validation failed' }] };
  };
  // The error generator declines unevaluated*; the interpreted engine
  // reports those schemas correctly, so failing data is re-validated
  // there. This used to be a placeholder error with no keyword and no
  // path, which hid whatever had actually failed.
  // Resolved on the first rejection rather than at compile time, because
  // building the generator behind it is two thirds of what a first call
  // costs and a caller that never reads an error never needs it. The probe
  // moves here with it: it calls the generated function, so it cannot run
  // before the function exists.
  let _errOnlyImpl = null;
  const errOnly = (d) => {
    if (_errOnlyImpl === null) {
      // Where the generator declines, the interpreted engine answers. It used
      // to be the native addon when one was installed, whose errors carry
      // other wording and no schemaPath, so the same validator reported
      // differently depending on what the platform had installed.
      _errOnlyImpl = errFnIfSafe() || jsOnlyFallback;
    }
    return _mustReject(_errOnlyImpl(d));
  };

  // Best path: combined validator (single pass, validates + collects errors)
  // Valid data: returns VALID_RESULT, no allocation
  // Invalid data: collects errors in one pass (no double validation)
  // Fallback: hybridFn or jsFn + errFn for schemas combined can't handle
  // Test combined at compile time -- some schemas produce broken combined code
  // Test combined at compile time -- some schemas (e.g. if/then/else)
  // produce broken combined code that crashes on certain inputs.
  // We probe with diverse data; if any throws, fall back to hybrid.
  let _combinedProbed = false;
  let _safeCombined = null;
  const combinedIfSafe = () => {
    if (_combinedProbed) return _safeCombined;
    _combinedProbed = true;
    _buildCombined();
    return (_safeCombined = probed(ctx.combined(), schemaObj));
  };

  // The same program in another form, or null.
  const combinedFor = (form) => probed(jsCompiler.compileToJSCombined(schemaObj, VALID_RESULT, this._schemaMap.size > 0 ? this._schemaMap : null, this._userFormats, { runtimeShape: true, local: true, ...form }), schemaObj);

  // The error function on its own, probed the way errOnly probes it, or null.
  const errFnIfSafe = () => {
    _buildErr();
    const efn = ctx.err();
    if (!efn) return null;
    try { efn({}, true); } catch { return null; }
    return (x) => efn(x, true);
  };

  // The rich combined function, built and probed the way the plain one is,
  // and only where the plain one passed its probe.
  let _richProbed = false;
  let _safeRich = null;
  const richIfSafe = () => {
    if (_richProbed) return _safeRich;
    _richProbed = true;
    if (!combinedIfSafe() || !ctx.buildRich) return null;
    return (_safeRich = probed(ctx.buildRich(), schemaObj));
  };

  // What the hybrid path hands to its error slot: the combined function
  // when it is usable, since it validates and collects in one pass, and
  // the error generator otherwise. Same order the eager code chose, just
  // chosen on the first rejection.
  let _errPreferredImpl = null;
  const errPreferCombined = (d) => {
    if (_errPreferredImpl === null) _errPreferredImpl = combinedIfSafe() || errOnly;
    return _mustReject(_errPreferredImpl(d));
  };

  // The boolean engine is the verdict authority for these paths; the
  // final lazy wrapper uses it to skip error construction entirely.
  this._fastVerdict = preprocess ? null : jsFn;
  // With a preprocess pass the verdict runs it first, for the lazy layer in
  // lib/validator-core.js, which then builds the errors only when they are
  // read, from the document as the pass left it.
  if (preprocess && !fusedRemove) { ctx.preVerdict = (data) => { preprocess(data); return jsFn(data) }; ctx.rawVerdict = jsFn; }

  if (options.abortEarly && jsFn) {
    // abortEarly: do NOT enrich. Skip position lookups, suggestions, source maps.
    // This is the perf-critical path for edge gateways. The richErrors wrap
    // below recognises the ATA9000 stub keyword and passes the frozen result
    // through unchanged, so a single shared object is returned per failure.
    const _fn = jsFn;
    this.validate = preprocess
      ? (data) => { preprocess(data); return _fn(data) ? VALID_RESULT : ABORT_EARLY_RESULT; }
      : (data) => (_fn(data) ? VALID_RESULT : ABORT_EARLY_RESULT);
  } else if (jsFn && jsFn._hybridFactory) {
    // Zero-wrapper: hybridFactory bakes VALID_RESULT + errFn into a single function
    // No arrow function wrapper, no ternary, one function call
    // The factory bakes the error function in as an argument and never
    // calls it for a document that passes, so a resolver here costs the
    // accepted path nothing and keeps the compile off the first call.
    // Until the first rejection this is the hybrid: the verdict function,
    // with the error resolver baked in and never called for a document that
    // passes. That keeps the combined function's compile off the first call,
    // which is two thirds of what a first call costs.
    //
    // From the first rejection on, the combined function answers directly.
    // It decides and collects in one pass, so the verdict pass in front of it
    // was validating the document a second time: 134.1 microseconds against
    // its 45.3 on a 1000-user array. Swapping rather than starting there keeps
    // the lazy compile, and swapping at all is only free because the combined
    // function now costs what the verdict function costs on accepted
    // documents (1.02x on that array, 0.99x on a small body) since
    // additionalProperties stopped materialising its key array. The
    // indirection this needs measured inside the noise at both sizes.
    let impl = null;
    const onReject = (data) => {
      const combined = combinedIfSafe();
      if (combined) { impl = combined; return _mustReject(combined(data)); }
      return errOnly(data);
    };
    // Tiered: the first calls go through the verdict function and the
    // resolver, and the hybrid is compiled once the validator is in use.
    // Compiling it up front was a second parse of the whole schema on
    // every validator, most of which answer a handful of requests or only
    // verdicts. A refused compile stays on the first tier.
    let warm = 0;
    const first = (data) => {
      if (++warm >= HYBRID_TIER_CALLS && impl === first) {
        impl = jsFn._hybridFactory(VALID_RESULT, onReject) || ((d) => (jsFn(d) ? VALID_RESULT : onReject(d)));
        return impl(data);
      }
      return jsFn(data) ? VALID_RESULT : onReject(data);
    };
    impl = first;
    const run = (data) => impl(data);
    this.validate = preprocess
      ? (data) => { preprocess(data); return run(data); }
      : run;
    // What validate() returns for a document already known to fail, without
    // deciding again: the lazy layer in lib/validator-core.js has its verdict
    // and used to call validate() to get the errors, which ran the verdict a
    // second time and built a second rejection around it.
    ctx.rejectBase = onReject;
    // The rich combined function, for a validator whose errors are being read
    // with richErrors on. See _ensureCompiled. The builders read the document
    // validate() has already passed through the preprocess pass (defaults,
    // coercion, removal edit it in place), so they hold with one too: a schema
    // with a single `default`, which ata fills without being asked, used to
    // keep its errors on the enrich-afterwards path, 666 against 313 ns for
    // one `required` error on a four-field user. Only the one-pass swap below,
    // which replaces validate() itself, needs the document unprocessed.
    {
      ctx.richBuilder = richBuilder;
      // The plain combined function stands in where no rich one is built
      // (richErrors off, or a schema source to frame errors from): its errors
      // are presented, and enriched when asked, the usual way, without the
      // rejection layers between.
      // Where the plain combined function declines (oneOf, anyOf, an
      // additionalProperties schema), the error function stands in, called
      // directly rather than through the rejection layers. Its errors can be
      // collapsed branches that still need presenting; only the combined
      // function's are already in their final plain shape (isCombined).
      // One that a validator with richErrors on the same schema had compiled
      // comes without the keys of its list (`read` in compileToJSCombined).
      ctx.oneShotRich = ctx.buildRich ? richIfSafe : () => {
        if (combinedIfSafe() && !_safeCombined._read) _safeCombined = combinedFor({ read: true }) || _safeCombined;
        return _safeCombined || errFnIfSafe();
      };
      ctx.oneShotPlain = !ctx.buildRich;
      ctx.oneShotRich.issues = (raw, extra) => issuesOf(() => combinedIfSafe() && combinedFor({ rich: 'issue' }), raw, extra);
      ctx.isCombined = (fn) => fn !== null && fn === _safeCombined;
      // validate() as the combined function in its result shape: built and
      // probed here, null when it declines or throws on the probe.
      ctx.onePassOf = preprocess ? null : (empty, fallback) => {
        // A collapsed branch error is built in its final plain shape here
        // (no ordering key in the runtime shape); its branch errors are put
        // in order with the rest.
        const sort = (errs) => (_needsOrdering(errs) ? _sortErrors(schemaObj, errs) : errs);
        try {
          const fn = jsCompiler.compileToJSCombined(schemaObj, VALID_RESULT, this._schemaMap.size > 0 ? this._schemaMap : null, this._userFormats, { runtimeShape: true, local: true, read: true, resultShape: { Rejection: EagerRejection, empty, sort, fallback, verdict: jsFn } });
          if (!fn) return null;
          fn({}); fn(null); fn(0);
          return fn;
        } catch { return null; }
      };
    }
  } else {
    // No hybrid factory, so the assembly needs the function itself rather
    // than a reference it can call later: build it now.
    const safeCombinedFn = combinedIfSafe();
    if (safeCombinedFn) {
      this.validate = preprocess
        ? (data) => { preprocess(data); return safeCombinedFn(data); }
        : safeCombinedFn;
      ctx.rejectBase = (data) => _mustReject(safeCombinedFn(data));
    } else {
      this.validate = preprocess
        ? (data) => {
            preprocess(data);
            return jsFn(data) ? VALID_RESULT : errOnly(data);
          }
        : (data) => (jsFn(data) ? VALID_RESULT : errOnly(data));
      ctx.rejectBase = errOnly;
    }
  }
  // Verbose mode: populate parentSchema, schema and data on each error, the
  // three fields the default error shape carries under the same option.
  // `data` is the value the error points at; without it a caller has to
  // walk the document by the instance path itself, which is what one
  // migration ended up writing by hand. Errors may be frozen, so clone
  // them with the extra fields.
  if (this._verbose) {
    // The verbose fields are added here, so a path around this layer would
    // miss them.
    ctx.rejectBase = null;
    ctx.oneShotRich = null;
    this.validate = _verboseWrap(this.validate, this._schemaObj);
  }
  // The verdict methods answer validate()'s question without building the
  // error list, so they run the same preprocess pass. Skipping it made the
  // two disagree on input that coercion or a default would have fixed.
  _bindVerdict(this, fusedRemove
    ? (data) => fusedRemove(data) || (preprocess(data), jsFn(data))
    : preprocess
      ? (data) => { preprocess(data); return jsFn(data) }
      : jsFn);
  // Same preference as the object path: the combined function first, since
  // it validates and collects in one pass, and the error generator behind
  // it. `errPreferCombined` is that order, resolved on the first rejection
  // instead of at compile time.
  // Tiered the same way as validate() above.
  let jsonHybrid = null;
  let jsonWarm = 0;
  const jsonValidateTiered = (obj) => {
    if (jsonHybrid !== null) return jsonHybrid(obj);
    if (++jsonWarm >= HYBRID_TIER_CALLS) {
      jsonHybrid = (jsFn._hybridFactory && jsFn._hybridFactory(VALID_RESULT, errPreferCombined))
        || ((o) => (jsFn(o) ? VALID_RESULT : errPreferCombined(o)));
      return jsonHybrid(obj);
    }
    return jsFn(obj) ? VALID_RESULT : errPreferCombined(obj);
  };
  // Parsed text takes the same preprocess pass as a parsed object, so
  // validate(obj) and validateJSON(text) answer the same for the same
  // document. Without it, coercion, removal and defaults applied on one
  // path and not the other.
  // abortEarly holds for the text path too: the stub, not errors, as the
  // scanner below and the interpreted engine already answered.
  const jsonValidateInner = options.abortEarly
    ? (obj) => (jsFn(obj) ? VALID_RESULT : ABORT_EARLY_RESULT)
    : jsonValidateTiered;
  const jsonValidateFn = preprocess
    ? (obj) => { preprocess(obj); return jsonValidateInner(obj) }
    : jsonValidateInner;
  // A document at or above the simdjson threshold is answered by the native
  // walker without being parsed, except for the shapes lib/buffer-gate.js
  // lists, where the walker disagrees with validate(); those schemas never
  // ask it. A rejection's errors come from the same path as a small
  // document's, on first read. The addon's own validateJSON used to supply
  // them and accepted documents validate() rejects, 231 of the official
  // suite's cases once padded past the threshold.
  let nativeText; // undefined until the first large document
  const nativeVerdict = (jsonStr) => {
    if (nativeText === undefined) {
      nativeText = !!getNative() && !require('./buffer-gate.js').bufferNeedsSlowPath(schemaObj, this._schemaMap, this._keywords, this._userFormats);
      if (nativeText) {
        this._ensureNative();
        if (!(this._fastSlot >= 0)) nativeText = false;
      }
    }
    if (!nativeText) return undefined;
    // A string with a surrogate outside a pair has no UTF-8 form: the bytes
    // made of it would be another document's (wellFormed in
    // lib/validator-core.js). The parse below answers it.
    if (typeof jsonStr === 'string' && !wellFormed(jsonStr)) return undefined;
    // null: a document the addon leaves to the JS path (lib/native-attach.js).
    const ok = getNative().rawFastValidate(this._fastSlot, Buffer.from(jsonStr));
    return ok === null ? undefined : ok;
  };
  // The parsed document is left on `_lastParsed` for the rich layer around
  // validateJSON, which hands it to the rejection so reading the errors does
  // not parse the text again (see LazyJsonRejection).
  const validateText = (jsonStr) => {
    let obj;
    try {
      obj = JSON.parse(jsonText(jsonStr));
    } catch (e) {
      if (!(e instanceof SyntaxError)) throw e;
      return _jsonSyntaxRejection(e);
    }
    this._lastParsed = obj;
    return jsonValidateFn(obj);
  };
  this.validateJSON = useSimdjsonForLarge && !preprocess
    ? (jsonStr) => {
        // `_skipNativeFast` is set by the scanner short-circuit below when it
        // has already decided the document is invalid. The encode and the
        // native call would run only to return false.
        if (jsonStr.length >= SIMDJSON_THRESHOLD && this._skipNativeFast !== true) {
          const ok = nativeVerdict(jsonStr);
          if (ok === true) return VALID_RESULT;
          if (ok === false) return options.abortEarly ? ABORT_EARLY_RESULT : new TextRejection(jsonStr, validateText, schemaObj);
        }
        return validateText(jsonStr);
      }
    : validateText;
  // The addon validates the bytes as they are, which is the wrong answer
  // when the schema asks for coercion, removal or defaults: those change
  // what counts as valid. With a preprocess pass configured the text is
  // parsed and run through the same path validate() takes.
  const verdictFromText = (jsonStr) => {
    let parsed;
    try {
      parsed = JSON.parse(jsonText(jsonStr));
    } catch (e) {
      if (!(e instanceof SyntaxError)) throw e;
      return false;
    }
    if (preprocess) preprocess(parsed);
    return jsFn(parsed);
  };
  this.isValidJSON = useSimdjsonForLarge && !preprocess
    ? (jsonStr) => {
        if (jsonStr.length >= SIMDJSON_THRESHOLD) {
          const ok = nativeVerdict(jsonStr);
          if (ok !== undefined) return ok;
        }
        return verdictFromText(jsonStr);
      }
    : verdictFromText;

  // A schema-directed scanner answers the verdict from the JSON text
  // without building the document. Parsing is around three quarters of the
  // cost of a real request, and a caller that only wants yes or no should
  // not pay it; a rejection can also stop at the byte that caused it
  // instead of parsing the rest of a document that is already refused.
  //
  // It is wired only where the verdict IS the answer. On a path that has
  // to produce errors, scanning an invalid document is work thrown away,
  // so those keep parsing. `abortEarly` has no errors to produce, so it
  // counts as a verdict path.
  //
  // Not wired when a preprocess pass is configured: coercion, removal and
  // defaults rewrite the document before it is judged, and the scanner
  // reads what arrived. The compiler declines any schema it cannot answer
  // and a compiled scanner returns BAIL for a document shape it cannot
  // answer, and then the parse path below takes over unchanged.
};

// The verdict function alone, for isValidObject() before a full compile: the
// error and combined generators are left for the first rejection.
installCodegenPaths.compileVerdict = function compileVerdict () {
  const { compileCacheKey, _compileCache, _compileCacheSet, _bindVerdict, _rememberInstance, isV1Dialect } = core._internals;
  if (!this._schemaStr) this._schemaStr = JSON.stringify(this._schemaObj);
  const sm = this._schemaMap.size > 0 ? this._schemaMap : null;
  const mapKey = compileCacheKey(this._schemaStr, this._schemaMap, this._schemaObj);
  // The `_v1Dynamic` test of lib/validator-core.js; keep the two alike. With
  // no verdict generated the caller goes on to the full compile.
  if (isV1Dialect(this._schemaObj) && /"\$dynamic(?:Ref|Anchor)"|"format":"(?:date-)?time"/.test(mapKey)) return;
  // Custom formats are JS functions: skip the shared cache so different
  // validators with the same schema string but different formats don't collide.
  const cached = (this._userFormats || this._usesKeywords) ? null : _compileCache.get(mapKey);
  if (cached && cached.jsFn) {
    this._jsFn = cached.jsFn;
    _bindVerdict(this, cached.jsFn);
    _rememberInstance(this);
    return;
  }
  const uf = this._userFormats;
  // Custom keywords: see the note on the same call in lib/validator-core.js.
  const jsFn = compileToJSCodegen(this._schemaObj, sm, uf, this._keywords ? { keywords: this._keywords } : undefined);
  this._jsFn = jsFn;
  if (jsFn) {
    _bindVerdict(this, jsFn);
    _rememberInstance(this);
    // A partial entry: the verdict function is real, the other two are not
    // built yet rather than declined. `undefined` is the not-built marker
    // the full compile's _buildErr/_buildCombined look for; `null` would read as
    // "the compiler declined" and cost the schema its error function, which
    // is the bug this cache had once already.
    if (!uf && !this._keywords) {
      if (!cached) _compileCacheSet(mapKey, { jsFn, combined: undefined, errFn: undefined, full: false });
      else cached.jsFn = jsFn;
    }
  }
};

// validateJSON and isValidJSON over a schema-directed scanner, which answers
// from the JSON text without building the document.
installCodegenPaths.installScanner = function installScanner (schemaObj, options) {
  const { ABORT_EARLY_RESULT, VALID_RESULT, _bindEntry, _jsonSyntaxRejection } = core._internals;
  let textRejects = 0;
  const self = this;
  // Generating a scanner costs about 20 microseconds, measured, and it
  // saves from around 85 nanoseconds on a small accepted document to
  // several microseconds on a rejected one. Building it on the first
  // call would therefore be a straight loss for a caller that checks one
  // document and exits, so it is built once a caller has asked often
  // enough that it is plainly doing this in a loop. A server passes the
  // line during warm-up and never sees it.
  const SCAN_AFTER = 64;
  let calls = 0;
  // undefined: not built. null: this schema has no scanner. Passing true
  // builds it now, which is how the differential test reaches it.
  this._ensureScanner = (now) => {
    if (self._scanner === undefined) {
      // The scanner reads the schema's own keywords from the text and knows
      // nothing of custom ones, so it would accept what they reject.
      if (self._usesKeywords) { self._scanner = null; return null; }
      if (!now && ++calls < SCAN_AFTER) return undefined;
      const built = require('./scan-compiler').compileScanner(schemaObj, { userFormats: self._userFormats });
      self._scanner = built ? built.scan : null;
    }
    return self._scanner;
  };
  const byParsing = this.isValidJSON;
  // The verdict is a pure function of the text, and the caller a
  // gateway or a drift monitor keeps asking about is usually the same
  // text: a config file re-read on a timer, a heartbeat body. One
  // remembered (text, verdict) pair answers that case with a native
  // string compare, which is a memcmp, instead of a scan. Withheld when
  // user formats or custom keywords are present, since those are user
  // functions and nothing guarantees they are pure.
  const memoizable = !self._userFormats && !self._usesKeywords;
  let _memoText = null;
  let _memoVerdict = false;
  this.isValidJSON = (jsonStr) => {
    const scan = self._ensureScanner();
    if (scan === undefined) return byParsing(jsonStr);
    if (scan === null) { _bindEntry(self, 'isValidJSON', byParsing); return byParsing(jsonStr); }
    _bindEntry(self, 'isValidJSON', memoizable
      ? (text) => {
          if (typeof text !== 'string') return byParsing(text);
          if (text === _memoText) return _memoVerdict;
          const r = scan(text);
          const verdict = r === -1 ? byParsing(text) : r === 1;
          _memoText = text;
          _memoVerdict = verdict;
          return verdict;
        }
      : (text) => {
          if (typeof text !== 'string') return byParsing(text);
          const r = scan(text);
          if (r === -1) return byParsing(text);
          return r === 1;
        });
    return self.isValidJSON(jsonStr);
  };
  // validateJSON gets the same short-circuit isValidJSON has. The verdict is
  // a property of the text, and the scanner reads the text once and
  // allocates nothing; above the simdjson threshold the path underneath
  // encoded the whole document to a Buffer and called the native validator
  // instead, which measured 340 microseconds against the scanner's 191 on a
  // 149 KB config, the same against the published addon as against a local
  // build.
  //
  // An accepted document stops at the scanner. A rejected one still has to
  // produce errors, so it goes on to the path below, which is the
  // rich-errors wrapper and everything under it; the flag only tells that
  // path to skip an encode and a native call that would return false. Doing
  // it the other way, returning errors from the inner function directly,
  // would hand back errors that never passed through enrichment.
  {
    const validateByParsing = this.validateJSON;
    const abortEarly = !!options.abortEarly;
      // A validator whose errors are being read answers validate() with
      // the one-pass function (the switch in lib/validator-core.js), and
      // without richErrors nothing it hands out depends on the text. A
      // rejected text is then parsed and given to that function directly,
      // instead of to the layers below, which parsed it, decided again and
      // wrapped a rejection whose errors are built on first read: a 1.7 KB
      // rejected body took 9.2 microseconds through those layers.
      // The scanner itself is the other half of that cost on a rejected
      // text (2.7 of the 9.2 on that body) and all the saving on an accepted
      // one, which it answers without parsing. So the scan runs while the
      // texts a validator sees are mostly accepted, and is skipped while
      // they are mostly rejected: `bias` counts rejections against
      // acceptances, from either path, and the mode follows its sign with
      // some room, so a mixed stream does not flip on every document.
      const onePassText = (text) => {
        let op = self._onePass;
        // A validator rejecting text only never reads through the object
        // path's switch; the second rejected text makes it.
        if (op === undefined && self._tierOnePass !== undefined && ++textRejects >= 2) { op = self._tierOnePass() || undefined; if (op === undefined) self._tierOnePass = undefined; }
        if (op === undefined) return undefined;
        let obj;
        try { obj = JSON.parse(text); } catch (e) { if (!(e instanceof SyntaxError)) throw e; return _jsonSyntaxRejection(e); }
        return op(obj);
      };
    this.validateJSON = (jsonStr) => {
      const scan = self._ensureScanner();
      if (scan === undefined) return validateByParsing(jsonStr);
      if (scan === null) {
        // No scanner for this schema: the one-pass function still answers a
        // lean validator's texts directly once it is installed.
        _bindEntry(self, 'validateJSON', self._richErrors ? validateByParsing : (text) => {
          if (typeof text === 'string') { const o = onePassText(text); if (o !== undefined) return o; }
          return validateByParsing(text);
        });
        return self.validateJSON(jsonStr);
      }
      let bias = 0;
      _bindEntry(self, 'validateJSON', (text) => {
        if (typeof text === 'string') {
          if (bias > 16 && !self._richErrors && self._onePass !== undefined) {
            const r = onePassText(text);
            if (r !== undefined) { if (r.valid) { if (--bias < -32) bias = -32; } else if (bias < 64) bias++; return r; }
          }
          const r = scan(text);
          if (r === 1) { if (--bias < -32) bias = -32; return VALID_RESULT; }
          if (r === 0) {
            if (bias < 64) bias++;
            if (abortEarly) return ABORT_EARLY_RESULT;
            if (!self._richErrors) {
              const o = onePassText(text);
              if (o !== undefined) return o;
            }
            self._skipNativeFast = true;
            try {
              return validateByParsing(text);
            } finally {
              self._skipNativeFast = false;
            }
          }
        }
        // The scanner could not decide (a shape it does not read): the
        // one-pass function answers a lean validator here too.
        if (!self._richErrors && typeof text === 'string') { const o = onePassText(text); if (o !== undefined) return o; }
        return validateByParsing(text);
      });
      return self.validateJSON(jsonStr);
    };
  }
};

// The defaults, coercion and removal pass as generated source, which runs
// about twelve times faster than the closure mutators in validator-core.js.
// ata-validator/lite takes the closures.
// Emit the in-place strip for one schema node and everything the closure
// pass (lib/remove-additional.js) reaches from it: `properties`, `items` and
// `prefixItems` elements, a `$ref` into the same document and `allOf`
// members, in the same order, so the two paths keep the same answer. Returns
// false where this pass cannot follow: a recursive reference to a closed
// object, a closed object with patternProperties (whose keys need the
// pattern engine this pass does not carry), or a closed object below
// patternProperties, additionalProperties or dependentSchemas. The caller
// then hands the schema to the closure pass.
// Each level's code sits inside the guard for that level. A child used to be
// guarded only on itself, so its access expression read through a parent
// that could be absent or null: `{ c: { properties: { d: {
// additionalProperties: false } } } }` threw a TypeError from validate({})
// whenever the optional `c` was missing.
const REMOVAL_MAX_NODES = 2000;
function emitRemovals(node, access, lines, rs, stack, own) {
  if (!node || typeof node !== 'object') return true;
  const ra = require('./remove-additional');
  const reaches = (n) => ra.reachesClosed(n, rs.root, rs.memo, rs.target, rs.mode);
  if (!reaches(node)) return true;
  if (stack.has(node)) return false;
  // Which branch the value leaves is asked by the closure pass.
  if ([node.anyOf, node.oneOf].some((l) => Array.isArray(l) && l.some(reaches))) return false;
  // A schema reached on many paths (an allOf chain repeating a reference at
  // each level) is emitted once per path, which can double at every level.
  // Past this many nodes the closure pass, which applies a shared schema once
  // per value, takes the schema.
  if (++rs.count > REMOVAL_MAX_NODES) return false;
  const shut = ra.closed(rs.mode)(node);
  const pp = node.patternProperties && typeof node.patternProperties === 'object' ? Object.values(node.patternProperties) : [];
  if (shut && pp.length > 0) return false;
  if (pp.some(reaches) || (!shut && reaches(node.additionalProperties))) return false;
  if (node.dependentSchemas && typeof node.dependentSchemas === 'object' && Object.values(node.dependentSchemas).some(reaches)) return false;
  stack.add(node);
  const n = rs.n++;
  const props = node.properties && typeof node.properties === 'object' && !Array.isArray(node.properties) ? node.properties : null;
  const keys = props ? Object.keys(props) : [];
  const obj = [];
  const arr = [];
  const also = [];
  let ok = true;
  // With no declared property every key is additional.
  if (shut) {
    const kv = '_k' + n;
    const checks = keys.map((k) => `${kv}!==${heldValue(k)}`).join('&&');
    obj.push(keys.length > 0
      ? `for(var ${kv} in ${access})if(${checks})delete ${access}[${kv}]`
      : `for(var ${kv} in ${access})delete ${access}[${kv}]`);
  }
  // Into own keys only: a nested object the document inherits is not part
  // of it, and deleting from it would strip a shared object.
  for (const key of keys) ok = ok && emitRemovals(props[key], `${access}[${heldValue(key)}]`, obj, rs, stack, `Object.hasOwn(${access},${heldValue(key)})`);
  const tuple = Array.isArray(node.prefixItems) ? node.prefixItems : [];
  for (let i = 0; ok && i < tuple.length; i++) {
    if (!reaches(tuple[i])) continue;
    const ev = `_p${n}_${i}`;
    const inner = [];
    ok = emitRemovals(tuple[i], ev, inner, rs, stack, '');
    if (inner.length) arr.push(`if(${access}.length>${i}){const ${ev}=${access}[${i}];${inner.join('\n')}}`);
  }
  if (ok && node.items && typeof node.items === 'object' && !Array.isArray(node.items) && reaches(node.items)) {
    const iv = `_i${n}`, ev = `_e${n}`;
    const inner = [];
    ok = emitRemovals(node.items, ev, inner, rs, stack, '');
    if (inner.length) arr.push(`for(let ${iv}=${tuple.length};${iv}<${access}.length;${iv}++){const ${ev}=${access}[${iv}];${inner.join('\n')}}`);
  }
  if (ok && typeof node.$ref === 'string') {
    const t = rs.target(node);
    if (t !== null) ok = emitRemovals(t, access, also, rs, stack, '');
  }
  if (ok && Array.isArray(node.allOf)) for (const s of node.allOf) ok = ok && emitRemovals(s, access, also, rs, stack, '');
  stack.delete(node);
  if (!ok) return false;
  const parts = [];
  // An array is not the object this node describes: its indices are not
  // additional properties.
  if (obj.length) parts.push(`if(${access}!==null&&typeof ${access}==='object'&&!Array.isArray(${access})){${obj.join('\n')}}`);
  if (arr.length) parts.push(`if(Array.isArray(${access})){${arr.join('\n')}}`);
  parts.push(...also);
  if (parts.length === 0) return true;
  lines.push(own ? `if(${own}){${parts.join('\n')}}` : parts.join('\n'));
  return true;
}

// The coerceTypes pass as source, read off the schema with the functions of the
// closure pass (lib/mutators.js, which says where it goes and why), so the two
// leave the same document (tests/test_coercion_reach.js).
let _coercionMod = null;
const coercion = () => _coercionMod || (_coercionMod = require('./mutators'));
const FITS = {
  null: (v) => `${v}===null`,
  array: (v) => `Array.isArray(${v})`,
  object: (v) => `(typeof ${v}==='object'&&${v}!==null&&!Array.isArray(${v}))`,
  integer: (v) => `Number.isInteger(${v})`,
  number: (v) => `Number.isFinite(${v})`,
  string: (v) => `typeof ${v}==='string'`,
  boolean: (v) => `typeof ${v}==='boolean'`,
};
const fitsSource = (v, types) => types.map((t) => FITS[t] ? FITS[t](v) : 'false').join('||') || 'false';
// Statements that set `w` to what coerceTo makes of `v`, and leave it
// undefined where the value stays. Run only for a `v` no type fits.
function convertSource(v, w, types, wrap) {
  const out = [];
  let u = v, n = '';
  if (wrap) {
    u = v + 'u';
    out.push(`let ${u}=${v};if(Array.isArray(${v})&&${v}.length===1&&${v}[0]!==undefined){${u}=${v}[0];if(${fitsSource(u, types)})${w}=${u}}`);
  }
  const steps = wrap ? [[`${w}!==undefined`, null]] : [];
  for (const t of types) {
    if (t === 'number' || t === 'integer') {
      // A string first, parsed once: what a query or a form holds.
      if (n === '') { n = v + 'n'; out.unshift(`let ${n};`); }
      steps.push([`typeof ${u}==='string'&&${u}!==''&&${t === 'number' ? 'Number.isFinite' : 'Number.isInteger'}(${n}=+${u})`, n], [`typeof ${u}==='boolean'||${u}===null`, '+' + u]);
    }
    else if (t === 'string') steps.push([`typeof ${u}==='number'||typeof ${u}==='boolean'`, `''+${u}`], [`${u}===null`, "''"]);
    else if (t === 'boolean') steps.push([`${u}==='true'||${u}===1`, 'true'], [`${u}==='false'||${u}===0||${u}===null`, 'false']);
    else if (t === 'null') steps.push([`${u}===''||${u}===0||${u}===false`, 'null']);
    else if (t === 'array' && wrap) steps.push([`${u}===null||/^(string|number|boolean)$/.test(typeof ${u})`, `[${u}]`]);
  }
  if (types.includes('boolean')) steps.push([`${u}==='1'||${u}==='0'`, `${u}==='1'`]);
  if (wrap && types.includes('array')) steps.push([FITS.object(u), `[${u}]`]);
  if (steps.length === 0) return '';
  out.push(steps.map(([test, value]) => `if(${test}){${value === null ? '' : `${w}=${value}`}}`).join('else '));
  return out.join('');
}
const coercibleTypes = (types, wrap) => wrap ? types.length > 0 : types.some((t) => t !== 'object' && t !== 'array');
const typesOf = (node) => typeof node.type === 'string' ? [node.type] : Array.isArray(node.type) ? node.type : null;
const converts = (node, st) => coercibleTypes(typesOf(node) || [], st.arrayMode);
// The usual request schema, a tree with no reference and no applicator beside
// `properties` and `items`, is answered by a walk of its own: the closure
// pass's module and the defaults' take 0.7 ms of a process's first validator.
const BESIDE = ['$ref', 'allOf', 'anyOf', 'oneOf', 'prefixItems', 'patternProperties', 'dependentSchemas'];
const plainNode = (node) => !BESIDE.some((k) => node[k] !== undefined);
function plainTree(node, st) {
  if (!node || typeof node !== 'object') return true;
  const known = st.plain.get(node);
  if (known !== undefined) return known;
  const ok = !Array.isArray(node) && plainNode(node) && entriesOf(node.properties).every((e) => plainTree(e[1], st)) && plainTree(node.items, st) && plainTree(node.additionalProperties, st);
  st.plain.set(node, ok);
  return ok;
}
function reachesCoercion(node, st) {
  if (!node || typeof node !== 'object') return false;
  if (plainTree(st.root, st) && plainTree(node, st)) {
    let yes = st.coerceReach.get(node);
    if (yes === undefined) {
      yes = converts(node, st) || entriesOf(node.properties).some((e) => reachesCoercion(e[1], st)) || reachesCoercion(node.items, st) || reachesCoercion(node.additionalProperties, st);
      st.coerceReach.set(node, yes);
    }
    return yes;
  }
  return defaultsMod().reachGraph(node, st.root, st.coerceReach, st.reach.target, (n) => converts(n, st), true);
}
function admitsSource(f, v) {
  if (f === null) return 'false';
  const among = (x, l) => '(' + (l.map((c) => `${x}===${heldValue(c)}`).join('||') || 'false') + ')';
  const tests = f.types.map((l) => `(${fitsSource(v, l)})`).concat(f.values.map((l) => among(v, l)));
  const tags = f.tags.map(([key, l]) => {
    const p = `${v}[${heldValue(key)}]`;
    return `(!Object.hasOwn(${v},${heldValue(key)})||${p}===undefined||${among(p, l)})`;
  });
  if (tags.length > 0) tests.push(`(typeof ${v}!=='object'||${v}===null||Array.isArray(${v})||${tags.join('&&')})`);
  return tests.join('&&') || 'true';
}
// The pass for the value of `a`, an expression that can be assigned, under
// `node`. `own`: what has to hold for the value to be the document's own, or
// ''. `fixed`: the value itself stays, only what is inside it is converted.
function emitCoercions(node, a, lines, st, own, fixed) {
  if (!reachesCoercion(node, st)) return;
  if (st.seen.has(node) || lines.length > DEFAULTS_MAX_LINES) { st.cycle = true; return; }
  st.seen.add(node);
  const flat = plainNode(node) ? [node] : coercion().inPlace(node, st.reach.target);
  const guard = own ? '&&' + own : '';
  if (!fixed) {
    for (const n of flat) {
      const types = typesOf(n);
      if (types === null || !coercibleTypes(types, st.arrayMode)) continue;
      const v = '_v' + st.n++, w = v + 'w';
      const conv = convertSource(v, w, types, st.arrayMode);
      if (conv) lines.push(`{const ${v}=${a};if(!(${fitsSource(v, types)})&&${v}!==undefined${guard}){let ${w};${conv}if(${w}!==undefined)${a}=${w}}}`);
    }
  }
  for (const n of flat) {
    for (const l of [n.anyOf, n.oneOf]) {
      if (!Array.isArray(l) || l.length < 2 || !l.some((b) => reachesCoercion(b, st))) continue;
      if (l.length > 30) { st.cycle = true; continue; }
      const facts = l.map((b) => coercion().branchFacts(b, st.reach.target));
      const x = '_x' + st.n++, m = x + 'm', w = x + 'w';
      lines.push(`{let ${x}=${a};if(${x}!==undefined${guard}){let ${m}=${facts.map((f, i) => `(${admitsSource(f, x)}?${1 << i}:0)`).join('|')};`);
      if (!fixed) {
        lines.push(`if(${m}===0){let ${w};`);
        facts.forEach((f, i) => {
          if (f === null || f.types.length === 0) return;
          const conv = convertSource(x, w, f.types[0], st.arrayMode);
          if (conv) lines.push(`if(${m}===0&&!(${fitsSource(x, f.types[0])})){${w}=undefined;${conv}if(${w}!==undefined&&${admitsSource(f, w)}){${a}=${w};${m}=${1 << i}}}`);
        });
        lines.push('}');
      }
      l.forEach((b, i) => {
        if (!reachesCoercion(b, st)) return;
        lines.push(`if(${m}===${1 << i}){`);
        emitCoercions(b, a, lines, st, '', fixed);
        lines.push('}');
      });
      lines.push('}}');
    }
  }
  const c = '_c' + st.n++;
  const inner = [];
  for (const n of flat) emitCoercionsInside(n, c, inner, st);
  // Pushed by the element: a spread of thousands of lines can exceed the stack.
  if (inner.length > 0) {
    lines.push(`{const ${c}=${a};if(typeof ${c}==='object'&&${c}!==null${guard}){`);
    for (const line of inner) lines.push(line);
    lines.push('}}');
  }
  st.seen.delete(node);
}
// What one schema says of the values inside the object or array `ov`.
function emitCoercionsInside(node, ov, lines, st) {
  const has = (x) => reachesCoercion(x, st);
  // The keys patterns match, and with a pattern the keys that are left, need
  // the pattern engine: the closure pass takes the schema.
  const pp = entriesOf(node.patternProperties);
  if (pp.some((e) => has(e[1])) || (pp.length > 0 && has(node.additionalProperties))) { st.cycle = true; return; }
  // Assignment to a key named __proto__ rewrites the prototype instead: the
  // raw value goes through validation as it is.
  const props = entriesOf(node.properties).filter(([key, p]) => key !== '__proto__' && has(p));
  const dependent = entriesOf(node.dependentSchemas).filter(([key, p]) => key !== '__proto__' && has(p));
  const extra = has(node.additionalProperties);
  if (props.length > 0 || dependent.length > 0 || extra) {
    // Own properties only: a value the object inherits belongs to some other
    // object, and `k in o` once wrapped Object.prototype's own `constructor`
    // into an own array key. On a plain object (prototype Object.prototype) a
    // read that gives a value is own for every key but the ones
    // Object.prototype has, so the flag settles the common case and hasOwn is
    // asked otherwise. Object.prototype is asked where the pass runs: a name
    // put on it after the code was written is inherited too.
    const pk = '_pk' + st.n++;
    lines.push(`if(!Array.isArray(${ov})){const ${pk}=Object.getPrototypeOf(${ov})===Object.prototype;`);
    for (const [key, prop] of props) {
      const k = heldValue(key);
      emitCoercions(prop, `${ov}[${k}]`, lines, st, key in Object.prototype ? `Object.hasOwn(${ov},${k})` : `(${pk}&&!(${k} in ${st.op})||Object.hasOwn(${ov},${k}))`, false);
    }
    if (extra) {
      const k = '_k' + st.n++;
      const skip = ['__proto__', ...Object.keys(node.properties || {})].filter((d, i, l) => l.indexOf(d) === i);
      lines.push(`for(const ${k} of Object.keys(${ov})){if(${skip.map((d) => `${k}===${heldValue(d)}`).join('||')})continue;`);
      emitCoercions(node.additionalProperties, `${ov}[${k}]`, lines, st, '', false);
      lines.push('}');
    }
    for (const [key, dep] of dependent) {
      const k = heldValue(key);
      lines.push(`if(Object.hasOwn(${ov},${k})&&${ov}[${k}]!==undefined){`);
      emitCoercions(dep, ov, lines, st, '', true);
      lines.push('}');
    }
    lines.push('}');
  }
  const tuple = Array.isArray(node.prefixItems) ? node.prefixItems : [];
  if (tuple.some(has) || has(node.items)) {
    lines.push(`if(Array.isArray(${ov})){`);
    tuple.forEach((s, i) => {
      if (!has(s)) return;
      lines.push(`if(${ov}.length>${i}){`);
      emitCoercions(s, `${ov}[${i}]`, lines, st, '', false);
      lines.push('}');
    });
    if (has(node.items)) {
      const i = '_i' + st.n++;
      lines.push(`for(let ${i}=${tuple.length};${i}<${ov}.length;${i}++){`);
      emitCoercions(node.items, `${ov}[${i}]`, lines, st, '', false);
      lines.push('}');
    }
    lines.push('}');
  }
}
const entriesOf = (m) => m && typeof m === 'object' && !Array.isArray(m) ? Object.entries(m) : [];
// From the closure pass, on the first reference a defaults walk meets: loaded
// with this module it joined every process's cold start.
// A `$ref` is read against the resource its node belongs to (an embedded
// `$id`), as validation and the closure pass read it.
let _defaultsMod = null;
const defaultsMod = () => _defaultsMod || (_defaultsMod = require('./defaults'));
const pointed = (t) => require('./remove-additional').pointed(t);
const targetsOf = (root) => { let t = null; return (node) => (t || (t = require('./interpreter')._refInternals.targetsOf(root)))(node); };
// Whether a default is reachable from a schema through the places the pass
// goes: lib/defaults.js reachesDefault, which this pass is held to, worked
// out once per schema in linear time and kept in `memo`.
function reachState(root) { return { root, memo: new Map(), target: targetsOf(root) }; }
function hasDefaultsInside(node, rs) {
  if (!node || typeof node !== 'object') return false;
  return defaultsMod().reachesDefault(node, rs.root, rs.memo, rs.target);
}
// Which keys `additionalProperties` covers depends on the patterns of
// `patternProperties`, which this pass does not test (a RegExp built on
// every call would cost more than the pass): a schema whose defaults depend
// on one is left to the closure pass.
function defaultsNeedPatterns(node, rs) {
  const pp = node.patternProperties;
  if (!pp || typeof pp !== 'object' || Object.keys(pp).length === 0) return false;
  for (const k of Object.keys(pp)) if (hasDefaultsInside(pp[k], rs)) return true;
  return hasDefaultsInside(node.additionalProperties, rs);
}
// The defaults of `schema` filled into the value of `expr`, when it holds an
// object or an array (whose elements may hold objects), as the closure pass
// fills them.
function emitDefaultsAt(schema, expr, lines, st) {
  const n = '_d' + st.n++;
  lines.push(`{const ${n}=${expr};if(typeof ${n}==='object'&&${n}!==null){`);
  emitDefaults(schema, n, lines, st);
  lines.push('}}');
}
// A pass that would expand to more than this many lines (references written
// out again at every use) is left to the closure pass.
const DEFAULTS_MAX_LINES = 4000;
// The most default-value source the generated pass writes, in characters.
const DEFAULTS_MAX_BYTES = 256 * 1024;
// How many schema objects emitDefaults would write out, references expanded
// at every use, or Infinity where it would decline (a cycle, or defaults
// under patternProperties). Each writes at least one line, so a count over
// DEFAULTS_MAX_LINES declines where emitDefaults would, before writing
// anything: SARIF's schema wrote 4000 lines in 2.7 ms and threw them away.
function defaultsVisits(node, st, stack) {
  const known = st.visits.get(node);
  if (known !== undefined) return known;
  if (stack.has(node)) return Infinity;
  stack.add(node);
  let n = 1;
  const add = (x) => { if (n <= DEFAULTS_MAX_LINES && hasDefaultsInside(x, st.reach)) n += defaultsVisits(x, st, stack); };
  if (defaultsNeedPatterns(node, st.reach)) n = Infinity;
  for (const prop of Object.values(node.properties || {})) if (prop && typeof prop === 'object') add(prop);
  if (Array.isArray(node.prefixItems)) node.prefixItems.forEach(add);
  add(node.items);
  add(node.additionalProperties);
  if (node.dependentSchemas && typeof node.dependentSchemas === 'object') Object.values(node.dependentSchemas).forEach(add);
  if (typeof node.$ref === 'string') add(st.reach.target(node));
  if (Array.isArray(node.allOf)) node.allOf.forEach(add);
  stack.delete(node);
  if (n > DEFAULTS_MAX_LINES) n = Infinity;
  st.visits.set(node, n);
  return n;
}
// A default as source that rebuilds it fresh on every fill. An object
// literal reads a "__proto__" key as the prototype slot, so a default that
// holds one (own, as JSON.parse writes it) is rebuilt by JSON.parse from its
// text instead: as a literal the filled value had no such key and inherited
// from the default's inner object.
function defaultLiteral(v) {
  const text = JSON.stringify(v);
  return v !== null && typeof v === 'object' && text.includes('"__proto__"') ? `JSON.parse(${heldValue(text)})` : heldText(text);
}
function emitDefaults(node, ov, lines, st) {
  if (st.seen.has(node) || lines.length > DEFAULTS_MAX_LINES) { st.cycle = true; return; }
  st.seen.add(node);
  // A default is written where the key is not an own property, or is one
  // holding undefined (absent, as `required` reads it), and the own-property
  // test used to be Object.hasOwn for every default on every call: on a
  // configuration schema of 82 defaults that was 820 ns a call for a
  // document that already carried every key, against 12 ns with the pass
  // off. For a plain object (prototype Object.prototype) a key the prototype
  // does not have is absent exactly when reading it gives undefined, so the
  // read, an inline-cached load, settles it alone. Keys Object.prototype does
  // have (constructor, toString, __proto__) ask hasOwn first, since the read
  // would find the inherited one; so does any object with another prototype,
  // where a read may find an inherited value of the same name.
  // `properties` applies to objects, not to arrays (as lib/defaults.js).
  const pk = '_pk' + st.n++;
  lines.push(`const ${pk}=Object.getPrototypeOf(${ov})===Object.prototype;if(!Array.isArray(${ov})){`);
  for (const [key, prop] of Object.entries(node.properties || {})) {
    if (!prop || typeof prop !== 'object') continue;
    const k = heldValue(key);
    const inherited = key in Object.prototype;
    // Whether Object.prototype has the key is asked again at the call: one
    // put there after the code was written is inherited by every plain object.
    const absent = inherited ? `(!Object.hasOwn(${ov},${k})||${ov}[${k}]===undefined)` : `(${ov}[${k}]===undefined||!(${pk}&&!(${k} in ${st.op}))&&!Object.hasOwn(${ov},${k}))`;
    if (prop.default !== undefined) {
      const def = defaultLiteral(prop.default);
      // A shared definition is written out at every reference to it, its
      // defaults with it: 200 references to a 50 KB default made 10 MB of
      // source. Past the budget the closure pass, which holds each default
      // once, takes the schema.
      st.defaultBytes = (st.defaultBytes || 0) + def.length;
      if (st.defaultBytes > DEFAULTS_MAX_BYTES) { st.cycle = true; st.seen.delete(node); return; }
      // Assignment to a key named __proto__ hits the prototype setter
      // instead of creating a property; defineProperty writes an own key.
      lines.push(key === '__proto__'
        ? `if(${absent})Object.defineProperty(${ov},${k},{value:${def},writable:true,enumerable:true,configurable:true})`
        : `if(${absent})${ov}[${k}]=${def}`);
    }
    // Into an own property that holds an object or an array, as the closure
    // pass walks it. Object.prototype's own properties are functions
    // apart from the __proto__ accessor, so on a plain object a read that
    // gives an object is an own property for every other key.
    if (hasDefaultsInside(prop, st.reach)) {
      const n = '_d' + st.n++;
      const own = inherited ? `Object.hasOwn(${ov},${k})` : `(${pk}&&!(${k} in ${st.op})||Object.hasOwn(${ov},${k}))`;
      lines.push(`{const ${n}=${ov}[${k}];if(typeof ${n}==='object'&&${n}!==null&&${own}){`);
      emitDefaults(prop, n, lines, st);
      lines.push('}}');
    }
  }
  lines.push('}');
  if (defaultsNeedPatterns(node, st.reach)) { st.cycle = true; st.seen.delete(node); return; }
  // Elements of an array: `prefixItems` by position, `items` after them.
  const has = (x) => hasDefaultsInside(x, st.reach);
  const tuple = Array.isArray(node.prefixItems) ? node.prefixItems : [];
  const tupleHas = tuple.map(has);
  const itemsHas = has(node.items);
  if (tupleHas.some(Boolean) || itemsHas) {
    lines.push(`if(Array.isArray(${ov})){`);
    for (let i = 0; i < tuple.length; i++) {
      if (!tupleHas[i]) continue;
      lines.push(`if(${ov}.length>${i})`);
      emitDefaultsAt(tuple[i], `${ov}[${i}]`, lines, st);
    }
    if (itemsHas) {
      const i = '_i' + st.n++;
      lines.push(`for(let ${i}=${tuple.length};${i}<${ov}.length;${i}++)`);
      emitDefaultsAt(node.items, `${ov}[${i}]`, lines, st);
    }
    lines.push('}');
  }
  // Keys of an object that `properties` does not name (no patterns here,
  // see defaultsNeedPatterns).
  if (has(node.additionalProperties)) {
    const k = '_k' + st.n++;
    const declared = Object.keys(node.properties || {});
    lines.push(`if(!Array.isArray(${ov}))for(const ${k} of Object.keys(${ov})){`);
    if (declared.length) lines.push(`if(${declared.map((d) => `${k}===${heldValue(d)}`).join('||')})continue;`);
    emitDefaultsAt(node.additionalProperties, `${ov}[${k}]`, lines, st);
    lines.push('}');
  }
  // A schema for the same object, for each key present.
  if (node.dependentSchemas && typeof node.dependentSchemas === 'object') {
    for (const key of Object.keys(node.dependentSchemas)) {
      const dep = node.dependentSchemas[key];
      if (!has(dep)) continue;
      lines.push(`if(!Array.isArray(${ov})&&Object.hasOwn(${ov},${heldValue(key)})&&${ov}[${heldValue(key)}]!==undefined){`);
      emitDefaults(dep, ov, lines, st);
      lines.push('}');
    }
  }
  // The schemas applied to the same value: a `$ref` into the same document,
  // written out here (one back into what is being written is a cycle, left
  // to the closure pass), then each `allOf` member, in the closure pass's order.
  if (typeof node.$ref === 'string') {
    const target = st.reach.target(node);
    if (target && hasDefaultsInside(target, st.reach)) emitDefaults(target, ov, lines, st);
  }
  if (Array.isArray(node.allOf)) {
    for (const sub of node.allOf) if (hasDefaultsInside(sub, st.reach)) emitDefaults(sub, ov, lines, st);
  }
  st.seen.delete(node);
}

// The source of the preprocess pass, or null when there is nothing to do or
// the closure passes must take the schema. A module written ahead of time
// embeds it as applyDefaults (lib/aot-impl.js), so it runs the runtime's code.
// `preprocessHeld` is the text as it is put together here, with the schema's
// names and values in the alphabet of lib/schema-text.js, for a writer that
// turns its whole text back (lib/aot-impl.js, buildPreprocess below).
// `preprocessSource` is the text itself, for a caller outside them.
function preprocessSource(schema, options, op) { return plain(preprocessHeld(schema, options, op)); }
function preprocessHeld(schema, options, op) {
  if (typeof schema !== 'object' || schema === null) return null;
  // Every part of the pass reaches through `$ref`, `allOf` and array elements
  // from the root too.
  const reach = reachState(schema);
  const removes = !!options.removeAdditional && require('./remove-additional').reachesClosed(schema, schema, new Map(), pointed(reach.target), options.removeAdditional);
  // Which keys 'failing' removes is a verdict's to say: the closure pass asks.
  if (removes && options.removeAdditional === 'failing') return null;
  if (!removes && !options.coerceTypes && !(options.useDefaults === true && hasDefaultsInside(schema, reach))) return null;
  const lines = [];

  // removeAdditional: strip unknown keys at every level the schema describes,
  // not just the top one. The closure path (lib/remove-additional.js) always
  // recursed; this one did not, so the same schema and the same document got
  // opposite verdicts depending on whether the runtime allowed code
  // generation, and the codegen answer was the one that disagreed with both
  // the interpreter and the default validator this aims to match.
  if (removes) {
    const rs = { root: schema, mode: options.removeAdditional, memo: new Map(), target: pointed(reach.target), n: 0, count: 0 };
    if (!emitRemovals(schema, 'd', lines, rs, new Set(), '')) return null;
  }

  // Coercion and defaults reach every depth the closure passes in
  // validator-core.js reach, with the same rules in the same order, so the
  // interpreted engine, which uses those passes, gives the same answer. Both
  // used to stop at the top-level properties. A schema object that contains
  // itself declines here, and the closure passes, which carry a guard for it,
  // take the schema.
  const st = { n: 0, seen: new Set(), cycle: false, arrayMode: options.coerceTypes === 'array', memo: new Map(), root: schema, reach, visits: new Map(), coerceReach: new Map(), plain: new Map(), op: op || 'Object.prototype' };
  if (options.coerceTypes) emitCoercions(schema, 'd', lines, st, '', true);
  // hasDefaultsInside answers without emitting; most schemas have no default,
  // and the emitting walk allocates for every property it visits.
  if (options.useDefaults === true && hasDefaultsInside(schema, reach)) {
    if (defaultsVisits(schema, st, new Set()) > DEFAULTS_MAX_LINES) return null;
    emitDefaults(schema, 'd', lines, st);
  }
  if (st.cycle) return null;

  if (lines.length === 0) return null;
  // Data may legitimately be null or a non-object (e.g. a `['object','null']`
  // schema), so the per-property mutations must not run on it.
  lines.unshift(`if(d===null||typeof d!=='object')return`);
  return lines.join('\n');
}

// Generate a fast preprocess function via codegen instead of closure arrays
function buildPreprocessCodegen(schema, options) {
  // On Bun the pass asks a frozen empty object which names Object.prototype
  // has, as the verdict does (_S in lib/js-compiler.js).
  const bun = typeof Bun !== 'undefined';
  const src = preprocessHeld(schema, options, bun ? '_S' : null);
  if (src === null) return null;
  // The pass depends on property names, types, defaults and which objects
  // are closed, not on the constraints the verdict checks, so routes that
  // take the same shape with different limits (a page/limit querystring, an
  // id param) emit the same source. Compiling it is most of what building the
  // pass costs, so the function is kept by its source and compiled once. It
  // holds no state: it rewrites the object it is given and nothing else.
  let fn = _preprocessBySource.get(src);
  if (fn === undefined) {
    try {
      fn = bun ? compileFunction('_S', `return function(d){${src}\n}`)(Object.freeze({})) : compileFunction('d', src);
    } catch {
      fn = null;
    }
    if (_preprocessBySource.size >= PREPROCESS_SOURCE_LIMIT) _preprocessBySource.clear();
    _preprocessBySource.set(src, fn);
  }
  return fn;
}
const _preprocessBySource = new Map();
const PREPROCESS_SOURCE_LIMIT = 4096;


// parse() for the full package: a generated function that copies the keys the
// schema declares, behind the generated verdict. The refusals every build
// shares stay in validator-core.js; this is the part that needs the code
// generator.
function buildParse (self, decline, extended) {
  // The expression with the schema's names in the alphabet of
  // lib/schema-text.js: compileFunction below turns it back.
  const { cloneExprHeld } = require('./clone-emit');
  const expr = cloneExprHeld(self._schemaObj, (self._options || 0).useDefaults);
  if (!expr) return decline('the set of keys to keep cannot be proven from the schema');
  // Without a preprocess pass, the function that checks and then copies is
  // compiled for this validator. An arrow around the two is one function for
  // every validator, and from the second one on it calls what it was given
  // instead of inlining it: 16 to 18 ns against 13 on a ten-field document.
  // The copy stays a function of its own: written into the caller it made
  // parse() of a large document 8 percent slower. _ensureCompiled sets the
  // pass, so it comes first.
  self._ensureCompiled();
  const filled = typeof self._preprocess === 'function';
  const body = `(function(data){return ${expr}})`;
  let build;
  try {
    // eslint-disable-next-line no-new-func
    build = compileFunction('_v', '_r', filled ? `return ${body}` : `const c=${body};return (function(data){if(!_v(data))_r(data);return c(data)})`);
  } catch {
    return decline('code generation is not allowed here');
  }
  const verdict = extended ? (d) => self.isValidObject(d) : self._jsFn;
  if (typeof self._jsFn !== 'function') return decline('the schema has no generated verdict function');
  // With a preprocess pass (defaults, removeAdditional), validate() checks
  // the document after the pass has run, and a check of the raw input can
  // answer the other way: a default can make a conditional apply. The
  // verdict is then taken on a filled clone of the input, the caller's
  // object left alone, and the copy handed back is checked as well, so
  // parse() never returns a value validate() would refuse.
  const fill = self._preprocess;
  const reject = (data) => {
      const e = new Error('validation failed');
      e.name = 'AtaValidationError';
      let target = data;
      if (self._mutatesInput) {
        try { target = structuredClone(data); } catch { target = data; }
      }
      // The errors are worked out when first read, as validate() works them
      // out: building every error with its enrichment before throwing made a
      // rejected parse() cost about 12 µs on a document with 16 violations,
      // most of it for callers that only catch. Read once, the list stays.
      const rejection = self.validate(target);
      Object.defineProperty(e, 'errors', {
        configurable: true,
        enumerable: true,
        get () {
          const errors = rejection.errors;
          Object.defineProperty(e, 'errors', { value: errors, writable: true, configurable: true, enumerable: true });
          return errors;
        },
        set (v) { Object.defineProperty(e, 'errors', { value: v, writable: true, configurable: true, enumerable: true }); },
      });
      throw e;
  };
  const copy = build(verdict, reject);
  if (!filled) return copy;
  return (data) => {
    let doc;
    try { doc = structuredClone(data); } catch { doc = undefined; }
    if (doc === undefined && data !== undefined) {
      throw new TypeError('parse() is not available for this value: it cannot be copied to fill its defaults before the check. Use validate() instead.');
    }
    if (doc !== null && typeof doc === 'object') fill(doc);
    if (!verdict(doc)) reject(data);
    // The copy is built from the input, filling its defaults as written, as
    // it is without a preprocess pass.
    const out = copy(data);
    if (!verdict(out)) {
      throw new TypeError('parse() is not available for this value: the copy that keeps the declared properties is not one the schema accepts. Use validate() instead.');
    }
    return out;
  };
}

// Everything that turns a schema into JavaScript source, registered with the
// core: the three code generators and the paths above, the generated
// preprocess pass, the JSON-text scanner, the parse() copy and the
// ahead-of-time bundle methods. parse() and the bundle methods load on first
// use.
// Cold start. A validator's first COLD_CALLS calls are answered by an
// interpreted twin, built from the same schema and options with
// `engine: 'interpreter'`, which the test suite holds to the same answers and
// errors as the generated code. Generating code and having V8 compile it is
// the largest part of a first call on a large schema: from process start to
// one rejection with its error read, SchemaStore's SARIF schema took 87 ms
// with code generated at the first call and 31 ms with the twin answering.
// A validator still in use after that compiles as before, so a server reaches
// the generated code's speed within its first requests, and a command line
// tool or a short-lived function never pays to compile. Only where compiling
// costs enough to matter: a schema whose size with its references followed
// passes COLD_MIN characters (expandedChars in lib/js-compiler.js). A small
// schema compiles in about a millisecond and is generated at its first call
// as before, which also keeps every test that compares the generated code
// with the interpreter comparing the generated code. Not for a validator with
// an extension (_extendValidate, _extendChecks), which the twin would not
// carry. Returns the twin to answer this call, or null to compile.
const COLD_CALLS = 64;
const COLD_MIN = 16 * 1024;
const MANY_SCHEMAS = 16;
const SMALL_TWIN_OFF = typeof process !== 'undefined' && process.env !== undefined && process.env.ATA_NO_SMALL_TWIN === '1';
let _firstCalls = 0;
let _canGenerate = null;
function canGenerate () {
  if (_canGenerate === null) { try { _canGenerate = require('./compile-fn').compileFunction('return 1')() === 1; } catch { _canGenerate = false; } }
  return _canGenerate;
}
let _core = null;
let _keySelf = null; let _key = null;
// The compile cache key compileCached just built for this validator, once.
// Not under `assertFormat: false`: its compile registers the meta-schemas
// without their formats, and this key was built before they were in it.
function keyFor (self) { if (_keySelf !== self) return null; const k = self._options.assertFormat === false ? null : _key; _keySelf = null; _key = null; return k; }
const core_ = () => _core || (_core = require('./validator-core')._internals);
function compileCached (self) {
  if (self._userFormats || self._usesKeywords) return false;
  const { _compileCache, compileCacheKey } = core_();
  const str = self._schemaStr || (self._schemaStr = JSON.stringify(self._schemaObj));
  const key = compileCacheKey(str, self._schemaMap, self._schemaObj) + '\u0000' + (typeof jsCompiler.targetEngine === 'function' ? jsCompiler.targetEngine() : 'v8');
  // Kept for the compile that follows in the same call (keyFor), which would
  // build and hash the same key again.
  _keySelf = self; _key = key;
  const c = _compileCache.get(key);
  return c !== undefined && c.jsFn !== undefined && c.jsFn !== null;
}
// A small schema's twin, once the process has met MANY_SCHEMAS schemas (an
// agent's tools, a registry of thousands): the interpreted engine alone. A
// JSON-text call, or the call after COLD_CALLS, compiles the validator, which
// answers as always. A new five-property schema's first check took 72 us
// compiled and 13 on it, and its memory is about the compiled validator's
// (8.37 against 8.57 KB). A server with a few routes compiles them at their
// first call as before, and neither a cached schema nor a realm without code
// generation takes it. ATA_NO_SMALL_TWIN=1 turns it off, for tests of the
// generated code.
//
// A document that fails gets a LazyRejection, the rejection the compiled
// validator returns at first, and the twin keeps answering. Nothing is compiled until its
// errors are read; then the one-pass function alone is built and probed as
// combinedIfSafe probes it, and its list is presented as _plainBuilders in
// lib/validator-core.js presents it. The function goes into the compile cache
// under the key _compile uses, in an entry with no verdict, where other twins
// of the same schema find it and where the validator's compile, at a JSON call
// or past COLD_CALLS, takes it instead of generating it again. The first
// rejection of a validator thus compiles one program where it compiled two:
// the verdict first, then the one-pass function when the errors were read. Where the compiled validator
// would take its errors from somewhere else (`errorMessage`, a forced or v1
// interpreter, unevaluated keywords), where the function declines or fails
// its probe, or once the validator has compiled, the errors come from the
// compiled validator, as they did. A declined function is never read as a
// list without errors.
//
// Where this differs from a compiled validator, until the validator compiles:
// - With `richErrors: false` a rejection stays a LazyRejection. The compiled
//   validator returns an EagerRejection from its third error read on, whose
//   own keys (Object.keys, spread) differ. The errors are the same.
// - An accepted result carries a fresh, unfrozen `errors` array.
// - The interpreted engine gives the verdict for every call up to call
//   COLD_CALLS, rejections included, where the validator used to compile at
//   its first rejection.
// The verdict compile moves to the call that hands over (the JSON-text call
// or the one after COLD_CALLS). Up to call 64 a validator that rejected costs
// well under what it did; summed over calls 1 to 200 on 258 schemas it costs
// 1.01 to 1.06 of what it did, the bet COLD_CALLS already makes for a
// validator that never rejects.
class SmallTwin {
  constructor (self, interp) { this.v = self; this.i = interp; }
  compile () { this.v._coldCalls = COLD_CALLS; this.v._twin = null; return this.v; }
  isValidObject (d) { return this.i.isValid(d); }
  validate (d) {
    if (this.i.isValid(d)) return { valid: true, data: d, errors: [] };
    if (this.e === null) return this.compile().validate(d);
    return new LazyRejection((x) => this.errorsOf(x), d, (x) => this.errorsOf(x, 1));
  }
  validateJSON (t) { return this.compile().validateJSON(t); }
  isValidJSON (t) { return this.compile().isValidJSON(t); }
  errorsOf (d, raw) {
    const b = this.v._initialized ? null : this.e === undefined ? this.build() : this.e;
    if (b) return b(d, raw);
    const r = core._internals._mustReject(this.compile().validate(d));
    return raw && r._ataRaw ? r._ataRaw() : r.errors;
  }
  build () {
    const v = this.v;
    const { VALID_RESULT, _mustReject, isV1Dialect, compileCacheKey, _compileCache, _compileCacheSet } = core._internals;
    this.e = null;
    v._ensureVocabularies();
    const s = v._schemaObj;
    const str = v._schemaStr || JSON.stringify(s);
    const sm = v._schemaMap.size > 0 ? v._schemaMap : null;
    if (/"(?:errorMessage|unevaluated\w+)"/.test(str) || require('./env').env('ATA_FORCE_NAPI') || (isV1Dialect(s) && (sm || /"format":"(?:date-)?time"/.test(str)))) return null;
    // An entry of its own when there is none; a compiled validator's entry
    // that has no one-pass function yet takes it, as _upgradeCacheEntry does.
    const key = compileCacheKey(str, v._schemaMap, s) + '\u0000' + jsCompiler.targetEngine() + (Object.isExtensible(Object.prototype) ? '' : '\u0000frozen');
    // A compiled sibling whose verdict both generators declined takes its
    // errors from the interpreted engine.
    const c = _compileCache.get(key);
    if (c && c.jsFn === null) return null;
    let raw = c && c.combined;
    if (raw === undefined) {
      raw = jsCompiler.compileToJSCombined(s, VALID_RESULT, sm, null, { runtimeShape: true, local: true }) || null;
      if (c) c.combined = raw; else _compileCacheSet(key, { combined: raw });
    }
    const fn = probed(raw, s);
    if (!fn) return null;
    if (sm) registerDocuments(s, sm);
    const fallback = [{ keyword: 'validation', instancePath: '', schemaPath: '#', params: {}, message: 'schema validation failed' }];
    return (this.e = (x, raw) => {
      let e = _mustReject(fn(x)).errors;
      if (!e || !e.length) e = fallback;
      return raw ? (_needsOrdering(e) ? _sortErrors(s, e) : e).map(stripOrdinal) : presentErrors(e, x, null, v, s, v._richErrors ? _enrichLazy : null);
    });
  }
}
// The twin is made before the validator compiles, so it has none of what the
// compile prepares: the vendored meta-schemas a reference to json-schema.org
// resolves against, vocabularies, and the reading of an `$id` fragment as an
// anchor where the dialect is not named. A schema that needs any of these
// compiles at its first call as before: a reference other than a JSON pointer
// into the document itself, an identifier or anchor, or a `$schema` outside
// json-schema.org. With them the twin answered false where the compiled
// validator answers true, so isValidObject and validate() disagreed after a
// process had met sixteen schemas.
const TWIN_DECLINES = /"\$(?:id|anchor|dynamicAnchor|recursiveAnchor|dynamicRef|recursiveRef|vocabulary)"|"\$ref":"(?!#\/|#")|"\$schema":"(?!https?:\/\/json-schema\.org\/)/;
function smallTwin (self) {
  const { _interpArgs } = core_();
  // The module held after its first load: a require() per schema cost
  // about 115 ns of the first check.
  _interpMod = _interpMod || require('./interpreter');
  const t = new SmallTwin(self, _interpMod.createInterpreter(self._schemaObj, _interpArgs(self, self._schemaObj)));
  // The schema's text has decided what it decides for a twin. A compile that
  // follows makes it again; most of thousands never do.
  self._schemaStr = null;
  return t;
}
// Whether the schema may expand past `limit`, answered from its text where
// that settles it. Without a `$ref` nothing expands, and expandedChars counts
// at most 8 for each character of the text, so a short schema is decided
// without walking it. The text is the one _ensureCompiled needs anyway. Walking
// every small route schema here cost a Fastify boot of ten routes 0.15 ms.
function mayExpandPast (self, limit) {
  const str = self._schemaStr || (self._schemaStr = JSON.stringify(self._schemaObj));
  if (str === undefined) return false;
  if (str.length * 8 <= limit && !str.includes('"$ref"')) return false;
  return jsCompiler.expandedChars(self._schemaObj, limit) > limit;
}

function coldTwin (self, Validator) {
  const n = self._coldCalls === undefined ? 0 : self._coldCalls;
  // Past COLD_CALLS the validator compiles, and the twin is let go: it was
  // kept for the life of the validator, an interpreted copy of every large
  // schema in memory beside its generated code.
  if (n >= COLD_CALLS || self._validateTail !== null || self._verdictTail !== null) { self._twin = null; return null; }
  let t = self._twin;
  if (t === undefined) {
    t = null;
    if (!self._interpretOnly && !self._initialized && !SMALL_TWIN_OFF && ++_firstCalls > MANY_SCHEMAS && !self._usesKeywords && !self._userFormats && !self._verbose && !self._options.abortEarly && canGenerate() && !compileCached(self) && !self._needsPreprocess() && !mayExpandPast(self, COLD_MIN) && !TWIN_DECLINES.test(self._schemaStr)) {
      try { t = smallTwin(self); } catch { t = null; }
    } else if (!self._interpretOnly && !self._initialized && mayExpandPast(self, COLD_MIN)) {
      try {
        t = new Validator(self._rawSchema, Object.assign({}, self._options, { engine: 'interpreter' }));
        // The registry as it is now, not as the constructor options had it:
        // a schema registered with addSchema() after construction is in the
        // live map only, and a twin without it answered against the schema
        // the registry had replaced.
        if (self._schemaMap && self._schemaMap.size > 0) {
          t._schemaMap = new Map(self._schemaMap);
          t._schemaMapShared = false;
        }
      } catch { t = null; }
    }
    self._twin = t;
    // A key kept for a compile that does not follow now would go stale (a
    // registry changed before the validator compiles).
    if (t !== null) { _keySelf = null; _key = null; }
  }
  if (t === null) return null;
  self._coldCalls = n + 1;
  return t;
}

const { validateOnce } = require('./validate-once.js');
validateOnce(core.Validator);

module.exports = {
  jsCompiler,
  keyFor,
  coldTwin,
  // The native locator for error frames, loaded with the first frame.
  nativePositions: () => require('./native-positions').nativeTargeted,
  installPaths: installCodegenPaths,
  compileVerdict: installCodegenPaths.compileVerdict,
  installScanner: installCodegenPaths.installScanner,
  buildPreprocess: buildPreprocessCodegen,
  preprocessSource,
  preprocessHeld,
  buildParse,
  aot: () => require('./aot.js'),
  standalone: () => require('./aot.browser.js'),
};
