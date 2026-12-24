'use strict';

const { CODES, codeFor } = require('./error-codes');
const { suggestFor } = require('./suggestions');
const { reprValue, expectedFor, detailFor, rankFor, MISSING, DOC_BASE } = require('./enrich-error');

// Enrichment done where the error happens. The combined generator, once a
// validator's errors are being read, calls `makeRich` at each failure with a
// site record built at compile time by `errorSite` and the value it was
// checking, and gets the same object `enrich` would build from the raw error:
// same keys, same order, same values. What depends only on the site (code,
// docUrl, rank, and `expected` when the params are fixed) is worked out once,
// and the value comes from the generated code instead of a pointer walk. It is
// for validate(data) without positions or a schema source; those reads keep
// `enrich`. tests/test_rich_errors_generated.js holds the two to the same
// output. A module of its own because only the code generator reaches it, and
// ata-validator/lite, which enriches through `enrich`, should not carry it.
const NO_EXPECTED = {};
// `detail` (see detailFor in lib/enrich-error.js), worked out at the site as
// far as the site allows: the whole string when it depends only on the
// params, its fixed head when only the received value is left to append, and
// neither when it depends on the value (type) or the params are not fixed.
const DETAIL_AT_RUN = 0;
const DETAIL_FIXED = 1;
const DETAIL_HEAD = 2;
const RANGE_KEYWORDS = new Set(['minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'minLength', 'maxLength']);
function siteDetail (keyword, params, expected) {
  if (params === undefined || keyword === 'type') return [DETAIL_AT_RUN, undefined];
  switch (keyword) {
    case 'required': return [DETAIL_FIXED, `missing required property "${params.missingProperty}"`];
    case 'additionalProperties': return [DETAIL_FIXED, `unknown property "${params.additionalProperty}"`];
    case 'unevaluatedProperties': return [DETAIL_FIXED, `unevaluated property "${params.unevaluatedProperty}"`];
    case 'format': return [DETAIL_HEAD, `not a valid ${params.format}: `];
  }
  if (RANGE_KEYWORDS.has(keyword) || expected) return [DETAIL_HEAD, `expected ${expected}, found `];
  return [DETAIL_FIXED, undefined];
}

function errorSite (keyword, schemaPath, params, format) {
  const dependent = keyword === 'required' && typeof schemaPath === 'string' && schemaPath.endsWith('/dependentRequired');
  const code = (dependent && 'ATA7005') || codeFor(keyword, format) || 'ATA9001';
  const expected = params === undefined ? NO_EXPECTED : expectedFor({ keyword, params });
  const [detailKind, detail] = siteDetail(keyword, params, expected);
  return {
    code,
    keyword,
    schemaPath,
    docUrl: DOC_BASE + code,
    rank: rankFor(keyword),
    headline: (CODES[code] && CODES[code].headline) || 'validation failed',
    expected,
    detailKind,
    detail,
    // The keywords suggestFor (lib/suggestions.js) has an answer for.
    suggests: /^(type|required|format|enum)$/.test(keyword),
  };
}

// reprValue() of a short string: JSON.stringify's answer without the call,
// which was three quarters of what an error cost (31 of 42 ns on Node 24). A
// quote, a backslash, a control character or a surrogate goes to reprValue,
// and so does a string past 20 units, where the call is the faster of the two.
function received (v) {
  if (typeof v === 'string') {
    if (v.length > 20) return reprValue(v);
    for (let i = 0; i < v.length; i++) {
      const c = v.charCodeAt(i);
      if (c < 32 || c === 34 || c === 92 || (c >= 0xd800 && c < 0xe000)) return reprValue(v);
    }
    return '"' + v + '"';
  }
  if (typeof v !== 'object' || v === null) return reprValue(v);
  if (v !== read.container) { read.text = reprValue(v); read.container = v; }
  return read.text;
}

// Each missing name of one object names that object, whose text is then
// written once in a read. The reader (richBuilder in lib/codegen-engine.js)
// clears `container` before the generated function, so an object changed
// between two reads is written again, and after it, so that nothing is held on
// to.
const read = { container: null, text: '' };

function makeRich (site, path, params, message, value, root, spPrefix) {
  // As resolveAt: a root that is null, undefined, '' or NaN resolves nothing.
  const at = (!root && root !== 0 && root !== false) ? MISSING : value;
  const { code, keyword, docUrl, detailKind: kind, rank } = site;
  const expected = site.expected === NO_EXPECTED ? expectedFor({ keyword, params }) : site.expected;
  const found = at === MISSING ? undefined : received(at);
  const schemaPath = spPrefix === undefined ? site.schemaPath : spPrefix + site.schemaPath;
  const seen = { keyword, params, path, expected, received: found };
  const suggestion = site.suggests ? suggestFor(seen, root, at === MISSING ? undefined : at) : null;
  const detail = kind === DETAIL_FIXED ? site.detail
    : kind === DETAIL_HEAD ? site.detail + found
      : detailFor(seen, seen, at);
  if (!message) message = site.headline;
  // One literal for each set of keys: a key added to a finished object moved
  // its values to a second allocation. A suggestion or a detail that is not
  // there is a key that is not there, as enrich() has it.
  if (detail !== undefined) {
    return suggestion
      ? { code, message, keyword, path, expected, received: found, schemaPath, docUrl, instancePath: path, dataPath: path, params, parentSchema: undefined, suggestion, detail, rank }
      : { code, message, keyword, path, expected, received: found, schemaPath, docUrl, instancePath: path, dataPath: path, params, parentSchema: undefined, detail, rank };
  }
  const out = { code, message, keyword, path, expected, received: found, schemaPath, docUrl, instancePath: path, dataPath: path, params, parentSchema: undefined };
  if (suggestion) out.suggestion = suggestion;
  out.rank = rank;
  return out;
}

module.exports = { errorSite, makeRich, read };
