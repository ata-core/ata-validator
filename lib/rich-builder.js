'use strict';

// Errors built enriched where they fail by the rich combined function (see
// makeRich in lib/enrich-site.js), for a validator whose errors are being read
// with richErrors on. Presenting them is the ordering and the `related` links
// presentErrors applies after enriching. Where the rich function does not
// reject (the data changed under the read), the plain fallback is presented
// the usual way.
// Apart from the generator, so that a compiled module's wrapper
// (lib/compiled-server.js) reads its program the same way without it.
const { needsOrdering: _needsOrdering, sortErrorsBySchemaOrder: _sortErrors, attachRelated: _attachRelated } = require('./rejections');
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
  // validator stayed on the first builder for good before: 4.3 microseconds a read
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

module.exports = { richBuilder };
