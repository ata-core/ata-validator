'use strict';

const { ap } = require('./combined-runtime');
const { CODES, codeFor } = require('./error-codes');
const { suggestFor, suggestRequiredTypo, suggestEnumTypo, suggestCoercion, suggestFormat } = require('./suggestions');
const { reprValue, expectedFor, detailFor, typeNameOfValue, rankFor, MISSING, DOC_BASE } = require('./enrich-error');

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
// a head and the name of the value's type for `type`. Neither when the params
// are not fixed.
const DETAIL_AT_RUN = 0;
const DETAIL_FIXED = 1;
const DETAIL_HEAD = 2;
const DETAIL_TYPE = 3;
const RANGE_KEYWORDS = new Set(['minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'minLength', 'maxLength']);
function siteDetail (keyword, params, expected) {
  if (params === undefined) return [DETAIL_AT_RUN, undefined];
  if (keyword === 'type') return [DETAIL_TYPE, `expected ${params.type}, found `];
  switch (keyword) {
    case 'required': return [DETAIL_FIXED, `missing required property "${params.missingProperty}"`];
    case 'additionalProperties': return [DETAIL_FIXED, `unknown property "${params.additionalProperty}"`];
    case 'unevaluatedProperties': return [DETAIL_FIXED, `unevaluated property "${params.unevaluatedProperty}"`];
    case 'format': return [DETAIL_HEAD, `not a valid ${params.format}: `];
  }
  if (RANGE_KEYWORDS.has(keyword) || expected) return [DETAIL_HEAD, `expected ${expected}, found `];
  return [DETAIL_FIXED, undefined];
}

// Whether the path the source `pathExpr` writes ends in `name`: read off its
// last literal, or off the array index it ends in. Undefined when the end is
// only known at run time. Asked at run time, the question made V8 flatten a
// path that is otherwise only ever carried.
function endsIn (pathExpr, name) {
  if (!pathExpr || pathExpr === '""') return false;
  if (/\+_j\d+$/.test(pathExpr)) return /^\d+$/.test(name) ? undefined : false;
  const m = /'(\/[^'\\/~]+)'$/.exec(pathExpr);
  return m === null || /[~\\/']/.test(name) ? undefined : m[1] === '/' + name;
}

// Whether an error with this keyword and these params could ever carry a
// suggestion, whatever the document holds: false is a proof, true a maybe. The
// generated code knows both where it is written and asks once there.
function canSuggest (keyword, params) {
  if (params === undefined || params === null) return keyword === 'type' || keyword === 'required' || keyword === 'format' || keyword === 'enum';
  switch (keyword) {
    case 'type': return params.type === 'integer' || params.type === 'number' || params.type === 'boolean';
    case 'required': return typeof params.missingProperty !== 'string' || params.missingProperty.length > 2;
    case 'format': return HINTED[params.format] !== undefined;
    case 'enum': return true;
    default: return false;
  }
}
// The formats suggestFormat has something to say about. Read as it reads its
// own table, inherited names included.
const HINTED = { email: 1, date: 1, uuid: 1, ipv4: 1 };

function errorSite (keyword, schemaPath, params, format, pathExpr) {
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
    // Whether makeRich can answer without makeRichAny.
    plain: params !== undefined && detail !== undefined,
    // Whether suggestFor (lib/suggestions.js) can have an answer here: never
    // for a missing name of one or two letters, or a type nothing coerces to.
    suggests: canSuggest(keyword, params),
    coerces: keyword === 'type' && params ? coercionText(params.type) : null,
    ends: keyword === 'enum' && params && Array.isArray(params.allowedValues) ? endLetters(params.allowedValues) : -1,
    far: NO_KEYS,
    tries: FAR_TRIES,
    ownPath: keyword === 'required' && params ? endsIn(pathExpr, params.missingProperty) : undefined,
  };
}

// reprValue() of a value, the text an error shows for it, with the common
// answers worked out from less than the whole value. The answers are
// reprValue's own; tests/test_received_text.js holds the two together.
function received (v) {
  if (typeof v === 'string') return textOf(v);
  if (typeof v !== 'object' || v === null) return reprValue(v);
  if (v !== read.container) { read.text = containerText(v); read.container = v; }
  return read.text;
}

// A string with no quote, backslash, control character or surrogate is its own
// JSON between quotes, and JSON.stringify was three quarters of what an error
// cost. Past 58 units reprValue shows the first 56 and three dots, and what an
// escape adds only makes the text longer, so only those 56 are looked at: a
// string of a megabyte was serialised whole for them.
const ESCAPED = /["\\\u0000-\u001f\ud800-\udfff]/;
function textOf (v) {
  const long = v.length > 58;
  const shown = long ? v.slice(0, 56) : v;
  if (shown.length > 20) { if (ESCAPED.test(shown)) return reprValue(v); }
  else {
    for (let i = 0; i < shown.length; i++) {
      const c = shown.charCodeAt(i);
      if (c < 32 || c === 34 || c === 92 || (c >= 0xd800 && c < 0xe000)) return reprValue(v);
    }
  }
  return long ? '"' + shown + '..."' : '"' + v + '"';
}

// An object is shown as JSON when that fits 60 characters and by its number of
// keys when it does not. Adding up the least each value can take settles most
// objects as too long within a few keys; the rest go to reprValue. The keys are
// kept for the typo hint on the same object.
function containerText (v) {
  read.keys = null;
  if (Array.isArray(v)) return reprValue(v);
  let keys;
  try { keys = Object.keys(v); } catch { return reprValue(v); }
  read.keys = keys;
  const n = keys.length;
  if (n > 64) return reprValue(v);
  if (n <= 12) {
    // What its own toJSON writes can be short whatever the keys hold.
    if (typeof v.toJSON === 'function') return reprValue(v);
    let least = 1;
    // Names left to see: at zero after the walk, every one was the object's own
    // and held a string, a number, a boolean or null.
    let left = n;
    // for-in, not the list of keys: V8 then reads the values by the object's
    // own layout, 19 against 33 ns for an object of five. An inherited key
    // makes the object one reprValue shows by its keys as well.
    for (const k in v) {
      const c = v[k];
      const t = typeof c;
      if (t === 'string') { least += k.length + 6 + c.length; left--; }
      else if (t === 'number' || t === 'boolean' || t === 'object') { least += k.length + 5; if (c === null || t !== 'object') left--; }
      else left = -1;
      if (least > 60) break;
    }
    if (least <= 60) {
      if (left !== 0 || Object.getPrototypeOf(v) !== Object.prototype) return reprValue(v);
      const s = JSON.stringify(v);
      if (s.length <= 60) return s;
    }
  }
  return KEY_COUNTS[n] || (KEY_COUNTS[n] = n === 1 ? '[object, 1 key]' : `[object, ${n} keys]`);
}
const KEY_COUNTS = [];

// Each missing name of one object names that object, whose text is then
// written once in a read. The reader (richBuilder in lib/codegen-engine.js)
// clears `container` before the generated function, so an object changed
// between two reads is written again, and after it, so that nothing is held on
// to.
const read = { container: null, text: '', keys: null };

// Nearly every error: fixed params, a document that is there, no definition
// around it. What is left then is the value's text, the hint and
// one literal; the rest of this file's cases are makeRichAny's. The two give
// one answer (tests/test_received_text.js).
function makeRich (site, path, params, message, value, root, spPrefix) {
  if (!site.plain || !message || spPrefix !== undefined || (!root && root !== 0 && root !== false)) return makeRichAny(site, path, params, message, value, root, spPrefix);
  const found = received(value);
  const kind = site.detailKind;
  let detail = site.detail;
  if (kind === DETAIL_HEAD) detail += found;
  else if (kind === DETAIL_TYPE) {
    const name = typeNameOfValue(value);
    if (name === null) return makeRichAny(site, path, params, message, value, root, spPrefix);
    detail += name;
  }
  if (site.suggests) {
    const suggestion = hint(site, path, params, value, root, found);
    if (suggestion !== null) return { code: site.code, message, keyword: site.keyword, path, expected: site.expected, received: found, schemaPath: site.schemaPath, docUrl: site.docUrl, instancePath: path, dataPath: path, params, parentSchema: undefined, suggestion, detail, rank: site.rank };
  }
  return { code: site.code, message, keyword: site.keyword, path, expected: site.expected, received: found, schemaPath: site.schemaPath, docUrl: site.docUrl, instancePath: path, dataPath: path, params, parentSchema: undefined, detail, rank: site.rank };
}

// suggestFor's sources, asked directly. The object a name is missing from is
// the one just written, unless the path ends in the name itself, which
// suggestFor reads as the name's own place.
function hint (site, path, params, value, root, found) {
  const keyword = site.keyword;
  // suggestFor reads the text 'undefined' where there is no value.
  if (value === undefined) return suggestFor({ keyword, params, path, expected: site.expected, received: found }, root, value);
  if (keyword === 'type') {
    if (typeof value !== 'string' || site.coerces === null) return null;
    return (params.type === 'boolean' ? value === 'true' || value === 'false' : digits(value, params.type === 'number')) ? { text: site.coerces, kind: 'coercion' } : null;
  }
  if (keyword === 'enum') {
    if (typeof value !== 'string') return null;
    const n = value.length;
    // As nearKey, from what the site knows of the values.
    if (n < 5 && (n < 3 || (site.ends & (1 << (value.charCodeAt(0) & 31) | 1 << (value.charCodeAt(n - 1) & 31))) === 0)) return null;
    return suggestEnumTypo(value, params.allowedValues);
  }
  if (keyword === 'format') return suggestFormat(params.format, value);
  if (site.ownPath === false && value === read.container && read.keys !== null) return missingHint(site, params.missingProperty, read.keys);
  return suggestFor({ keyword, params, path, expected: site.expected, received: found }, root, value);
}

// The hint for a name missing beside `keys`. The names of the object this site
// last found without a near one are kept: documents that leave a name out tend
// to hold the same others, and the same names have no near one again. A site
// whose documents differ each time stops keeping them (`tries`).
function missingHint (site, name, keys) {
  if (site.tries !== 0) {
    const far = site.far;
    let i = keys.length - 1;
    if (far.length === keys.length) while (i >= 0 && far[i] === keys[i]) i--;
    if (i < 0) { site.tries = FAR_TRIES; return null; }
    const found = nearKey(name, keys) ? suggestRequiredTypo(name, keys) : null;
    if (--site.tries === 0) site.far = NO_KEYS;
    else if (found === null) site.far = keys;
    return found;
  }
  return nearKey(name, keys) ? suggestRequiredTypo(name, keys) : null;
}
const FAR_TRIES = 16;
const NO_KEYS = [];

// What suggestCoercion says of a text that would coerce to `type`.
function coercionText (type) {
  const hint = suggestCoercion(type, type === 'boolean' ? 'true' : '1');
  return hint === null ? null : hint.text;
}

// suggestCoercion's /^-?\d+$/, and /^-?\d+(\.\d+)?$/ with a fraction: most text
// is out at its first character, where the expression cost its call.
function digits (s, fraction) {
  const n = s.length;
  let i = s.charCodeAt(0) === 45 ? 1 : 0;
  // Where the digits being read have to have one.
  let from = i;
  for (; i < n; i++) {
    const c = s.charCodeAt(i);
    if (c > 47 && c < 58) continue;
    if (c !== 46 || !fraction || i === from) return false;
    fraction = false;
    from = i + 1;
  }
  return i > from;
}

// The letters the strings of an enum start and end with, as bits.
function endLetters (values) {
  let bits = 0;
  for (const x of values) if (typeof x === 'string' && x !== '') bits |= 1 << (x.charCodeAt(0) & 31) | 1 << (x.charCodeAt(x.length - 1) & 31);
  return bits;
}

// A name of three or four letters is offered a key one edit away, and one edit
// leaves the first letter or the last: false when no key has either.
function nearKey (name, keys) {
  const n = name.length;
  if (n < 3 || n > 4) return true;
  const first = name.charCodeAt(0);
  const last = name.charCodeAt(n - 1);
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    const m = k.length;
    if (m >= n - 1 && m <= n + 1 && (k.charCodeAt(0) === first || k.charCodeAt(m - 1) === last)) return true;
  }
  return false;
}

function makeRichAny (site, path, params, message, value, root, spPrefix) {
  // As resolveAt: a root that is null, undefined, '' or NaN resolves nothing.
  const at = (!root && root !== 0 && root !== false) ? MISSING : value;
  const { code, keyword, docUrl, detailKind: kind, rank } = site;
  const expected = site.expected === NO_EXPECTED ? expectedFor({ keyword, params }) : site.expected;
  const found = at === MISSING ? undefined : received(at);
  const schemaPath = spPrefix === undefined ? site.schemaPath : spPrefix + site.schemaPath;
  const suggestion = site.suggests ? suggestFor({ keyword, params, path, expected, received: found }, root, at === MISSING ? undefined : at) : null;
  const detail = kind === DETAIL_FIXED ? site.detail
    : kind === DETAIL_HEAD ? site.detail + found
      : detailFor({ keyword, params }, { expected, received: found }, at);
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

// `ap` of lib/combined-runtime.js for an error makeRich built. One that comes
// after errors it belongs before is put in its place at once, a few steps back
// as a rule; sorting the finished list went over all of it again.
function apRich (S, e, x, o) {
  if (o < 0 || o < S.lo || !S.mo) return place(S, e, x, o);
  S.lo = o;
  S.os[S.on++] = o;
  if (e === undefined) return [x];
  e.push(x);
  return e;
}
// Only in a short list, and while `e` is the one the keys are of (a definition's
// function keeps its own). A key below zero is not passed: the reader sorts then.
function place (S, e, x, o) {
  let i = S.on;
  if (o < 0 || !S.mo || i > 15 || e === undefined || e.length !== i) return ap(S, e, x, o);
  const os = S.os;
  S.on = i + 1;
  let k = 0;
  while (i > 0 && (k = os[i - 1]) > o) { os[i] = k; e[i] = e[i - 1]; i--; }
  if (k < 0) S.mo = false;
  os[i] = o;
  e[i] = x;
  return e;
}

// `ap` for an error makeRich did not build: `raw` tells the reader to enrich it.
// The reader puts it back; left behind by a throw, it only costs a look.
function apRaw (S, e, x, o) {
  S.raw = true;
  return ap(S, e, x, o);
}

module.exports = { errorSite, makeRich, makeRichAny, apRich, apRaw, read };
