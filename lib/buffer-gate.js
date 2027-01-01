'use strict';

const { schemaUsesKeywords } = require('./keywords');
const { installSlowBufferApis } = require('./buffer-slow.js');

// The buffer APIs (isValid, countValid, batchIsValid, isValidNDJSON,
// isValidParallel, isValidPrepadded, and isValidJSON above the simdjson
// threshold) answer from the native engine's own walker, which is not the
// engine validate() uses. Measured over the official suite, the two disagreed
// on 245 of 2222 cases, and 195 of those were the native walker accepting a
// document validate() rejects. A buffer API that is faster and sometimes
// wrong in the accepting direction is not a fast path, it is a hole.
//
// This module decides, once per schema, whether the native walker can be
// trusted for it. When it cannot, the buffer APIs are replaced with versions
// that parse the bytes and call validate(), so every entry point gives the
// same verdict. The list below is the set of shapes where the suite showed
// the walker disagreeing, each with the reason. It is deliberately a list of
// shapes rather than a count: a new disagreement is a new entry here, with
// tests/test_buffer_path_parity.js holding the total at zero.

// Keywords the native walker does not implement, or implements differently
// enough to disagree on the suite.
const UNSUPPORTED_KEYWORDS = new Set([
  'contains', 'minContains', 'maxContains',
  'unevaluatedProperties', 'unevaluatedItems',
  'dependencies', 'dependentSchemas', 'dependentRequired',
  'propertyNames', 'patternProperties', 'propertyDependencies',
]);

// Count bounds the native engine reads only as whole numbers from zero: it
// skips any other value (src/ata.cpp read_count), so `minLength: 1.5` or
// `maxLength: -1` was no check at all there, while validate() compares the
// count with the number as written and rejects "a" under the first and every
// string under the second.
const COUNT_KEYWORDS = new Set([
  'minLength', 'maxLength', 'minItems', 'maxItems', 'minProperties', 'maxProperties', 'minContains', 'maxContains',
]);

// Formats the native engine checks by the same rules as lib/formats.js,
// held to the same answers by tests/test_native_formats.js. Every other
// format name goes through validate(): the native engine has no check for
// it and would let any string pass. This was a list of the divergent ones,
// which missed every format the engine does not know (json-pointer, iri,
// uri-template, regex and the rest) and a caller's own formats.
// `hostname` left in 1.64.0: lib/formats.js holds its `xn--` labels to
// IDNA2008, which the native check does not.
const NATIVE_FORMATS = new Set(['email', 'date', 'uri', 'uuid', 'ipv4', 'ipv6']);

const SUBSCHEMA_MAPS = ['properties', 'patternProperties', '$defs', 'definitions', 'dependentSchemas', 'dependencies'];
const SUBSCHEMA_NODES = [
  'items', 'additionalItems', 'additionalProperties', 'contains', 'propertyNames', 'not',
  'if', 'then', 'else', 'unevaluatedProperties', 'unevaluatedItems',
  'allOf', 'anyOf', 'oneOf', 'prefixItems',
];

// Where RE2 and ECMA-262 give different answers for the same pattern. RE2's
// `\s` is the ASCII whitespace alone, so it misses U+00A0, U+2028, U+3000 and
// U+FEFF, which ECMA-262 counts, and its `.` matches a carriage return and the
// line and paragraph separators, which ECMA-262's does not. `^\S+$` accepted
// "a\u2028b" on the native text path while validate() rejected it. Any `\s`
// or `\S`, and any `.` outside a class that is not escaped, sends the schema to
// the JS path.
function re2Diverges(pattern) {
  let inClass = false;
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (c === '\\') {
      const e = pattern[i + 1];
      if (e === 's' || e === 'S') return true;
      i++;
      continue;
    }
    if (inClass) { if (c === ']') inClass = false; continue; }
    if (c === '[') { inClass = true; continue; }
    if (c === '.') return true;
  }
  return false;
}

// Whether validate() and the native engine read this pattern as the same
// expression. validate() compiles a pattern with the `u` flag and, where that
// is a syntax error, without it. Everything the `u` flag refuses is something
// the two engines can take apart differently: RE2 reads `\pL`, `\x{41}`,
// `[[:alpha:]]`, `\A`, `\z`, `\a`, `\C` and `\Q...\E` as its own syntax
// where ECMA-262 without the flag reads plain letters, and `^[[:alpha:]]+$`
// accepted "xyz" on the native path while validate() refused it. Without the
// flag a character past U+FFFF is also two units to validate() and one to
// RE2, so `^[^x]\_?$` accepted one such character.
//
// A backslash before ASCII punctuation (`\-`, `\_`, `\:`) is the one thing
// both engines read as that character, so a pattern the flag refuses for that
// alone stays on the native path unless it can see the two units: a negated
// class, `\W`, `\D`, a character outside ASCII or a `\u` escape.
const PUNCT_ESCAPE = /\\([\s\S])/g;
//
// Two shapes the flag takes are read differently as well. `[]` and `[^]` are
// a class of nothing and of everything to ECMA-262, and to RE2 the start of a
// class whose first member is `]`. `[:digit:]` inside a class is a POSIX
// class to RE2 and the characters `[`, `:`, `d`, `i`, `g`, `t` to ECMA-262,
// so `^[[:digit:][]$` accepted "8" on the native path. A pattern with either
// text in it is answered through validate(), also where a backslash before
// the bracket would have made the two agree.
//
// So are the inline modifiers, `(?i:k)` and `(?m:^a)`. RE2 folds case by
// Unicode where a pattern read without the flag does not, and ends a line at
// "\n" alone where ECMA-262 also ends it at "\r", U+2028 and U+2029.
const CLASS_TEXT = /\[\^?\]|\[:|\(\?[a-z-]/i;
function readDifferently(pattern) {
  if (CLASS_TEXT.test(pattern)) return true;
  try { new RegExp(pattern, 'u'); return false; } catch {}
  const plain = pattern.replace(PUNCT_ESCAPE, (m, c) => (/[!"#%&',\-:;<=>@_`~]/.test(c) ? '\\x' + c.charCodeAt(0).toString(16) : m));
  try { new RegExp(plain, 'u'); } catch { return true; }
  return /\[\^|\\[WDSu]|[^\x00-\x7f]/.test(pattern);
}

// The walker gives up past a depth of its own (100 schema frames, about 50
// levels of data under a recursive schema) and rejects the document there. A
// schema that refers back into itself, or that is nested that deep, can reach
// it with a document validate() accepts, so it is answered through validate(),
// which has no such limit.
const NATIVE_DEPTH = 40;

// Whether the walker finds what a pointer names (walk_json_pointer in
// src/ata.cpp). It follows the places it keeps a schema in and nothing else,
// so a schema under a name of the author's own (`#/components/schemas/Order`,
// `#/`) is missing there: it refused every document that reached the
// reference, and under `not` accepted every one. Nor is it asked for
// `__proto__`, an encoded `/`, or a list's member by anything but its index.
const NAMED = new Set(['properties', '$defs', 'definitions', 'allOf', 'anyOf', 'oneOf', 'prefixItems']);
const SINGLE = new Set(['items', 'not', 'if', 'then', 'else', 'additionalProperties', 'contains', 'propertyNames']);
function walked(ref) {
  if (ref[1] !== '/') return ref === '#';
  if (/%2f|__proto__|\/(allOf|anyOf|oneOf|prefixItems)\/(?!(0|[1-9]\d*)(\/|$))/i.test(ref)) return false;
  const segs = ref.slice(2).split('/');
  for (let i = 0; i < segs.length; i++) {
    if (NAMED.has(segs[i])) { if (++i === segs.length) return false; } else if (!SINGLE.has(segs[i])) return false;
  }
  return true;
}

// Whether a `$ref` into this document leads back to a schema it is inside,
// or names nothing.
function refersBack(root) {
  const target = require('./interpreter-core')._refInternals.targetsOf(root);
  const done = new Set();
  const onPath = new Set();
  const visit = (node) => {
    if (node === null || typeof node !== 'object') return false;
    if (onPath.has(node)) return true;
    if (done.has(node)) return false;
    onPath.add(node);
    let back = false;
    for (const key of Object.keys(node)) {
      const v = node[key];
      // A local reference that names nothing routes too: the JS engines end
      // the validation where failing it could be inverted, and the walker
      // fails it in place and would accept there.
      if ((key === '$ref' || key === '$dynamicRef') && typeof v === 'string' && v.startsWith('#')) { const t = walked(v) ? target({ $ref: v }) : null; back = t === null || Array.isArray(t) || visit(t); }
      // Under a map from names to schemas (`properties`, a definition
      // container) every key is a name, and `default` or `const` there has a
      // schema behind it, not a value to skip: each member is visited as a
      // schema. Read as this node's keys, a reference that names nothing
      // under a property called `const` was not seen, and the walker accepted.
      else if (key !== 'enum' && key !== 'const' && key !== 'default' && key !== 'examples' && v !== null && typeof v === 'object') back = SUBSCHEMA_MAPS.includes(key) ? Object.values(v).some(visit) : visit(v);
      if (back) break;
    }
    onPath.delete(node);
    done.add(node);
    return back;
  };
  return visit(root);
}

function walk(schema, depth, userFormats) {
  if (depth > NATIVE_DEPTH) return true;
  if (schema === true || schema === false) {
    // A boolean root is answered wrong by the walker; nested booleans are
    // handled where they appear (items and prefixItems below).
    return depth === 0;
  }
  if (schema === null || typeof schema !== 'object') return false;
  if (Array.isArray(schema)) {
    for (const s of schema) if (walk(s, depth + 1, userFormats)) return true;
    return false;
  }
  for (const key of Object.keys(schema)) {
    const v = schema[key];
    if (UNSUPPORTED_KEYWORDS.has(key)) return true;
    if (COUNT_KEYWORDS.has(key) && !(Number.isInteger(v) && v >= 0)) return true;
    // The native engine keeps `uniqueItems` only as a boolean and `required`
    // only its strings; validate() reads any value that is not falsy, and any
    // name.
    if (key === 'uniqueItems' && typeof v !== 'boolean') return true;
    if (key === 'required' && Array.isArray(v) && v.some((n) => typeof n !== 'string')) return true;
    // Cross-document references: the native engine has no registry of
    // external schemas, and embedded $id changes the base URI in ways its
    // resolver gets wrong.
    if (key === '$ref' && typeof v === 'string' && !v.startsWith('#')) return true;
    // v1 writes $dynamicRef as a bare anchor name ("items"), which the walker
    // reads as a document it cannot find and rejects.
    if (key === '$dynamicRef' && typeof v === 'string' && !v.startsWith('#')) return true;
    if (key === '$id' && depth > 0) return true;
    // An empty enum rejects everything; the walker accepts everything.
    if (key === 'enum' && Array.isArray(v) && v.length === 0) return true;
    if (key === 'format' && (!NATIVE_FORMATS.has(v) || (userFormats && Object.prototype.hasOwnProperty.call(userFormats, v)))) return true;
    // Unicode property escapes: RE2 cannot parse them and the walker then
    // skips the pattern instead of failing.
    if (key === 'pattern' && typeof v === 'string' && /\\[pP]\{/.test(v)) return true;
    if (key === 'pattern' && typeof v === 'string' && re2Diverges(v)) return true;
    if (key === 'pattern' && typeof v === 'string' && readDifferently(v)) return true;
    // The walker keeps `$defs` and `definitions` in one map, so a name in
    // both finds the `definitions` schema for either pointer.
    if (key === '$defs' && v && typeof v === 'object' && schema.definitions && typeof schema.definitions === 'object') {
      for (const name of Object.keys(v)) if (Object.prototype.hasOwnProperty.call(schema.definitions, name)) return true;
    }
    // Tuple forms: prefixItems and the draft-07 array form of items are
    // checked against the wrong positions by the walker.
    if (key === 'prefixItems') return true;
    if ((key === 'items' || key === 'additionalItems') && (typeof v === 'boolean' || Array.isArray(v))) return true;

    if (SUBSCHEMA_MAPS.includes(key)) {
      if (v && typeof v === 'object' && !Array.isArray(v)) {
        for (const k of Object.keys(v)) if (walk(v[k], depth + 1, userFormats)) return true;
      }
    } else if (SUBSCHEMA_NODES.includes(key)) {
      if (walk(v, depth + 1, userFormats)) return true;
    }
  }
  return false;
}

// True when the buffer APIs must answer through validate() for this schema.
// `keywords` is the validator's normalized custom keyword map, if any: the
// native walker knows nothing about those, so a schema using one is routed
// through validate() like the other shapes here. `userFormats` is the
// validator's `formats` option: a format it defines, even under a built-in
// name, is a check only the JS engines run.
function bufferNeedsSlowPath(schema, schemaMap, keywords, userFormats) {
  if (keywords && schemaUsesKeywords(schema, keywords)) return true;
  if (walk(schema, 0, userFormats)) return true;
  if (refersBack(schema)) return true;
  if (schemaMap && schemaMap.size > 0) {
    for (const s of schemaMap.values()) if (walk(s, 1, userFormats)) return true;
  }
  return false;
}

// The buffer APIs of a compiled validator (Validator#_installBufferApis), so
// the answers below never run ahead of validate(). The shapes this file
// lists, and a validator the addon had no fast slot left for, answer through
// validate() instead of the native walker: the same answers, slower. A
// negative slot must never reach rawFastValidate, whose bounds check would
// report a valid document as invalid.
// `keepsVerdict`: lib/defaults-safety.js's, where the entry set it on the
// core; where it did not, the answer is no.
function installBufferApis(self, name, native, keepsVerdict) {
  // Without the addon the buffer APIs answer through validate(), as they do
  // for the shapes the gate routes: the same answers, slower. They threw
  // before, which made the addon a requirement for these five methods where
  // everywhere else it is an accelerator. Without Buffer, in a browser, there
  // is nothing to decode with and the error stays.
  if (!native && typeof Buffer === 'undefined') throw new Error(`Native addon required for ${name}(). Use validate(), isValidObject() or validateJSON(), which do not need it.`);
  // A preprocess pass (defaults, coerceTypes, removeAdditional) changes the
  // document before it is judged, and the native walker judges the bytes as
  // they came: a default that fills a required name, or one that does not
  // match its own type, gave isValid(buffer) the opposite answer to
  // validate(). The text path past the simdjson threshold already keeps
  // such a validator off the walker.
  if (!native || (self._preprocess && !(keepsVerdict && keepsVerdict(self)))) return installSlowBufferApis(self);
  const attach = require('./native-attach.js');
  attach.installFast(self, native, bufferNeedsSlowPath, installSlowBufferApis);
}

module.exports = { bufferNeedsSlowPath, installSlowBufferApis, installBufferApis };
