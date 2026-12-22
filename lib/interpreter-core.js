'use strict';

// Interpreted draft 2020-12 engine. This is the correctness fallback for
// schemas the JS codegen cannot represent when the native engine is absent
// (browser, edge workers, ATA_NO_NATIVE). It walks the schema directly with
// full annotation tracking (unevaluatedProperties/Items), $id/$anchor
// resolution, and $dynamicRef dynamic-scope semantics. Each schema node is
// resolved once into a fixed-shape Plan (type bitmask, compiled pattern,
// looked-up format, a flag per keyword group) so the walk itself reads no
// schema properties; codegen and the native engine remain the fast paths.

// ---- engine-shared: begin ----
// What the interpreted engines share: the resource index and reference
// resolution, and how a pattern becomes a matcher. The small engine that
// answers a page's first calls (lib/engine-small.js) reads the same code from
// lib/engine-shared.js, which scripts/gen-engine-shared.js writes from the
// lines between these markers, so the two cannot resolve a reference or match
// a pattern differently. It is written here rather than required from there:
// as a module of its own it cost a browser bundle 173 bytes gzipped.

// Read on the first pattern (see lib/js-compiler.js for why).
let _safeRe = null;
const compileSafe = (src) => (_safeRe || (_safeRe = require('./safe-regex'))).compileSafe(src);

// A pattern with no alternation outside one level of group, few bounded
// choices in all, and at most one unbounded repeat, on one character or class
// and only when the pattern starts with `^`, runs in linear time on a
// backtracking RegExp, so it takes the platform's: built in about a
// microsecond where the linear engine's automaton took 40 to 100, and faster
// to test. Every pattern accepted here also gets a RegExp from the code
// generator (lib/regex-linear.js), so both engines answer with the same
// matcher; tests/test_regex_plain_linear.js holds that and the answers.
//
// One pass over the characters. An atom is an escape (`\d`, `\.`, ...), a
// class whose members are characters and the escapes `\d \w \s` and
// punctuation, or any other character but `\ [ ] ( ) { } | * + ? ^ $` and a
// surrogate; then `?`, `*`, `+`, `{n}` or `{n,m}` (one to three digits each).
// `$` only as the last character. It was a sticky RegExp, whose first call in
// a process cost 100 to 160 microseconds; tests/test_plain_linear_scan.js
// holds this to that RegExp's answers. A group, or a `\uXXXX` escape, goes
// to plainGroupLinear,
// written apart so that a process whose patterns have none never compiles it:
// in this function it cost every first pattern 6 to 10 microseconds more.
function plainLinear(src) {
  const n = src.length;
  if (n > 256) return false;
  const anchored = n > 0 && src.charCodeAt(0) === 94;
  let i = anchored ? 1 : 0, choices = 1, loops = 0, c = 0;
  while (i < n) {
    c = src.charCodeAt(i);
    if (c === 36 && i === n - 1) return true;
    if (c === 92) {
      if (++i >= n) return false;
      if (!'dDwWsS\\/.^$|?*+()[]{}-'.includes(src[i])) return src[i] === 'u' && plainGroupLinear(src);
      i++;
    } else if (c === 91) {
      if (++i < n && src.charCodeAt(i) === 94) i++;
      const from = i;
      for (;;) {
        if (i >= n) return false;
        c = src.charCodeAt(i);
        if (c === 93) { if (i === from) return false; i++; break; }
        if (c === 92) {
          if (++i >= n) return false;
          if (!'dws\\/.^$[]-'.includes(src[i])) return src[i] === 'u' && plainGroupLinear(src);
        } else if (c === 91 || (c >= 0xd800 && c <= 0xdfff) || (c === 94 && i === from)) return false;
        i++;
      }
    } else if (c === 40) {
      return plainGroupLinear(src);
    } else if ((c >= 0xd800 && c <= 0xdfff) || '](){}|*+?^$'.includes(src[i])) {
      return false;
    } else i++;
    if (i < n) {
      c = src.charCodeAt(i);
      if (c === 63) { i++; choices *= 2; }
      else if (c === 42 || c === 43) { i++; if (!anchored || ++loops > 1) return false; }
      else if (c === 123) {
        let j = i + 1, lo = 0, hi = 0, k = 0;
        while (k < 3 && j < n && (c = src.charCodeAt(j)) >= 48 && c <= 57) { lo = lo * 10 + c - 48; j++; k++; }
        if (k === 0) return false;
        hi = lo;
        if (j < n && src.charCodeAt(j) === 44) {
          j++; hi = 0; k = 0;
          while (k < 3 && j < n && (c = src.charCodeAt(j)) >= 48 && c <= 57) { hi = hi * 10 + c - 48; j++; k++; }
          if (k === 0) return false;
        }
        if (j >= n || src.charCodeAt(j) !== 125 || hi < lo) return false;
        choices *= hi - lo + 1;
        i = j + 1;
      }
    }
    if (choices > 64) return false;
  }
  return true;
}

// plainLinear's rule, read again from the start, with one level of group:
// `(` or `(?:`, alternatives of atoms without a quantifier, `)`, and nothing
// after it but an optional `?`, as in `^(/|\./|[A-Za-z]:\\)?[^/]+$`. Each
// alternative is one more way through, counted with the other choices, and
// the optional group twice that. No group inside a group, no lookaround.
// Also `\uXXXX`, in a class or out of one, for any code unit but a
// surrogate, as in `[^\u0000]`: both engines read it as that one character.
// A character read past the end is NaN, which matches nothing below.
function plainGroupLinear(src) {
  const n = src.length, anchored = src.charCodeAt(0) === 94;
  let i = anchored ? 1 : 0, choices = 1, loops = 0, c = 0, alts = 0, len = -1, from = 0;
  while (i < n) {
    c = src.charCodeAt(i++);
    if (len < 0) {
      if (c === 36 && i === n) return true;
      if (c === 40) { if (src.startsWith('?:', i)) i += 2; alts = 1; len = 0; continue; }
    } else if (c === 124 || c === 41) {
      if (len === 0) return false;
      len = 0;
      if (c === 124) { alts++; continue; }
      if (src.charCodeAt(i) === 63) { i++; alts *= 2; }
      len = -1;
      if ((choices *= alts) > 64) return false;
      continue;
    }
    if (c === 92) {
      if (src.charCodeAt(i) === 117) {
        c = Number('0x' + src.slice(i + 1, i + 5));
        if (i + 5 > n || !(c >= 0) || (c & 0xf800) === 0xd800) return false;
        i += 5;
      } else if (!'dDwWsS\\/.^$|?*+()[]{}-'.includes(src[i++])) return false;
    } else if (c === 91) {
      if (src.charCodeAt(i) === 94) i++;
      from = i;
      while ((c = src.charCodeAt(i++)) !== 93 || i - 1 === from) {
        if (c === 92) {
          if (src.charCodeAt(i) === 117) {
            c = Number('0x' + src.slice(i + 1, i + 5));
            if (i + 5 > n || !(c >= 0) || (c & 0xf800) === 0xd800) return false;
            i += 5;
          } else if (!'dws\\/.^$[]-'.includes(src[i++])) return false;
        } else if (c !== c || c === 91 || c === 93 || (c & 0xf800) === 0xd800 || (c === 94 && i - 1 === from)) return false;
      }
    } else if ((c & 0xf800) === 0xd800 || '](){}|*+?^$'.includes(src[i - 1])) return false;
    // An atom in a group takes no quantifier: the next character, if it is
    // one, is refused above.
    if (len >= 0) { len++; continue; }
    c = src.charCodeAt(i);
    if (c === 63) { i++; choices *= 2; }
    else if (c === 42 || c === 43) { i++; if (!anchored || ++loops > 1) return false; }
    else if (c === 123) {
      let lo = -1, v = 0, k = 0;
      while ((c = src.charCodeAt(++i)) !== 125 || k === 0) {
        if (c >= 48 && c <= 57 && k < 3) { v = v * 10 + c - 48; k++; }
        else if (c === 44 && lo < 0 && k > 0) { lo = v; v = 0; k = 0; }
        else return false;
      }
      i++;
      if (lo < 0) lo = v;
      if (v < lo) return false;
      choices *= v - lo + 1;
    }
    if (choices > 64) return false;
  }
  return len < 0;
}

const SCHEMA_KEYWORDS = {
  single: ['additionalProperties', 'contains', 'propertyNames', 'if', 'then', 'else', 'not', 'items', 'unevaluatedItems', 'unevaluatedProperties'],
  maps: ['$defs', 'definitions', 'properties', 'patternProperties', 'dependentSchemas'],
  lists: ['allOf', 'anyOf', 'oneOf', 'prefixItems'],
};

const FALLBACK_BASE = 'ata://root';

function resolveUri(base, ref) {
  try {
    return new URL(ref, base || FALLBACK_BASE).href;
  } catch {
    return ref;
  }
}

function splitFragment(uri) {
  const hash = uri.indexOf('#');
  if (hash < 0) return [uri, ''];
  return [uri.slice(0, hash), decodeURIComponent(uri.slice(hash + 1))];
}

// ---------- resource index ----------

// `flat`: the caller knows the schema holds no embedded resource and no
// anchor (the shared error runtime is told so by the build), so only the root
// is registered and the walk over every node is skipped. Every node then
// resolves against the root's base, which is what the walk would record.
function indexSchemas(rootSchema, schemaMap, flat) {
  const state = {
    resources: new Map(), // baseUri -> schema node of the resource root
    anchors: new Map(), // baseUri -> Map(anchorName -> node)
    dynamicAnchors: new Map(), // baseUri -> Map(anchorName -> node)
    nodeBase: new Map(), // schema node -> baseUri of its enclosing resource
    rootBase: FALLBACK_BASE,
  };

  const rootBase =
    typeof rootSchema === 'object' && rootSchema !== null && typeof rootSchema.$id === 'string'
      ? resolveUri(FALLBACK_BASE, splitFragment(rootSchema.$id)[0])
      : FALLBACK_BASE;
  state.rootBase = rootBase;
  if (flat === true && !schemaMap && typeof rootSchema === 'object' && rootSchema !== null) {
    state.resources.set(rootBase, rootSchema);
    state.nodeBase.set(rootSchema, rootBase);
    return state;
  }
  indexResource(rootSchema, rootBase, state);

  if (schemaMap) {
    for (const [id, schema] of schemaMap) {
      const base = resolveUri(FALLBACK_BASE, splitFragment(id)[0]);
      if (!state.resources.has(base)) indexResource(schema, base, state);
      // Also register under the raw key so non-URI ids stay addressable.
      if (!state.resources.has(id)) state.resources.set(id, schema);
    }
  }
  return state;
}

function anchorMap(maps, baseUri) {
  let m = maps.get(baseUri);
  if (m === undefined) maps.set(baseUri, (m = new Map()));
  return m;
}

function indexResource(node, baseUri, state) {
  if (typeof node !== 'object' || node === null) return;
  if (!state.resources.has(baseUri)) state.resources.set(baseUri, node);
  walkSchema(node, baseUri, state, true);
}

function walkSchema(node, baseUri, state, isResourceRoot) {
  if (typeof node !== 'object' || node === null) return;
  if (state.nodeBase.has(node)) return; // cycle guard
  state.nodeBase.set(node, baseUri);

  if (!isResourceRoot && typeof node.$id === 'string') {
    // Embedded resource: new base URI, indexed as its own resource.
    const newBase = splitFragment(resolveUri(baseUri, node.$id))[0];
    state.nodeBase.delete(node); // re-register under the new base
    indexResource(node, newBase, state);
    return;
  }

  // A resource's anchor maps are made at its first anchor: most schemas have
  // none, and two empty maps per resource were a sixth of a small schema's
  // interpreter. Every reader takes a missing map as no anchor.
  if (typeof node.$anchor === 'string') anchorMap(state.anchors, baseUri).set(node.$anchor, node);
  if (typeof node.$dynamicAnchor === 'string') {
    anchorMap(state.dynamicAnchors, baseUri).set(node.$dynamicAnchor, node);
    // A $dynamicAnchor is also addressable as a plain anchor.
    anchorMap(state.anchors, baseUri).set(node.$dynamicAnchor, node);
  }

  for (const kw of SCHEMA_KEYWORDS.single) {
    if (node[kw] !== undefined) walkSchema(node[kw], baseUri, state, false);
  }
  for (const kw of SCHEMA_KEYWORDS.maps) {
    const map = node[kw];
    if (map && typeof map === 'object' && !Array.isArray(map)) {
      for (const key of Object.keys(map)) walkSchema(map[key], baseUri, state, false);
    }
  }
  for (const kw of SCHEMA_KEYWORDS.lists) {
    const list = node[kw];
    if (Array.isArray(list)) for (const sub of list) walkSchema(sub, baseUri, state, false);
  }
  // propertyDependencies nests one level deeper than the other maps:
  // property name -> property value -> schema.
  const propDeps = node.propertyDependencies;
  if (propDeps && typeof propDeps === 'object' && !Array.isArray(propDeps)) {
    for (const choices of Object.values(propDeps)) {
      if (choices && typeof choices === 'object' && !Array.isArray(choices)) {
        for (const sub of Object.values(choices)) walkSchema(sub, baseUri, state, false);
      }
    }
  }
}

// ---------- ref resolution ----------

// The schema a JSON Pointer names, or undefined. `pointer` is the fragment,
// already percent-decoded. The one source of the rule: the generators read it
// through _refInternals, and scripts/rules.manifest.js lists the copies and
// the places that write it another way.
//
// A schema may be a class instance or stand on another object, and what it
// inherits by design is found. A name Object.prototype has is found only where
// the node holds it itself: `#/$defs/constructor` with no such definition
// named the function every object inherits, and the reference then accepted
// every value.
function walkPointer(root, pointer) {
  let node = root;
  for (const raw of pointer.split('/').slice(1)) {
    const part = raw.replace(/~1/g, '/').replace(/~0/g, '~');
    if (node === null || typeof node !== 'object') return undefined;
    // draft-07 normalization renames `definitions` to `$defs` and the array
    // form of `items` to `prefixItems`; pointers written against the original
    // document still land.
    node = Array.isArray(node) ? node[Number(part)]
      : (part in {} ? Object.hasOwn(node, part) : part in node) ? node[part]
        : (part === 'definitions' ? node.$defs : part === '$defs' ? node.definitions : part === 'items' && Array.isArray(node.prefixItems) && node.prefixItems) || undefined;
  }
  return node;
}

function resolveRef(ref, fromBase, state) {
  const abs = resolveUri(fromBase, ref);
  // The fragment is read from the reference as written: resolving against a
  // base never changes it, and the URL parser would turn a lone surrogate
  // into U+FFFD and drop a tab, so the name it points to is not found.
  const [rawUri, fragment] = splitFragment(ref), uri = splitFragment(abs)[0];
  let resource = state.resources.get(uri);
  let resourceBase = uri;
  if (resource === undefined && (uri === FALLBACK_BASE || uri === '')) {
    resource = state.resources.get(state.rootBase);
    resourceBase = state.rootBase;
  }
  if (resource === undefined) {
    // Raw-id registration (schemaMap keys that are not URIs).
    if (state.resources.has(rawUri)) {
      resource = state.resources.get(rawUri);
      resourceBase = rawUri;
      if (fragment === '') return { node: resource, base: resourceBase };
      if (fragment.startsWith('/')) return { node: walkPointer(resource, fragment), base: resourceBase };
      return { node: state.anchors.get(resourceBase)?.get(fragment), base: resourceBase };
    }
    return { node: undefined, base: resourceBase };
  }
  if (fragment === '') return { node: resource, base: resourceBase };
  if (fragment.startsWith('/')) {
    const node = walkPointer(resource, fragment);
    // A pointer can land inside an embedded resource; its recorded base wins.
    return { node, base: state.nodeBase.get(node) ?? resourceBase };
  }
  return { node: state.anchors.get(resourceBase)?.get(fragment), base: resourceBase };
}

// For the defaults and removeAdditional passes (lib/defaults.js): the schema
// object the `$ref` of a node names, as validation resolves it within the
// document, or null. Indexed at the first reference.
function targetsOf(root) {
  let state = null;
  return (node) => {
    state = state || indexSchemas(root);
    try {
      const t = resolveRef(node.$ref, state.nodeBase.get(node) || state.rootBase, state);
      // A target under a name no keyword reads is not indexed yet.
      walkSchema(t.node, t.base, state, false);
      return typeof t.node === 'object' ? t.node : null;
    } catch { return null; }
  };
}

// ---------- patterns ----------

// Unicode mode where the pattern is valid in it (reFlags in lib/js-compiler.js).
function uRe(src) {
  try { return new RegExp(src, 'u'); } catch { return new RegExp(src); }
}

// The matcher for a `pattern` or a patternProperties name: the platform
// RegExp in unicode mode for a plain linear pattern or a property escape, the
// linear engine otherwise, and the platform RegExp for what that engine cannot
// represent. Shared with the removeAdditional pass, which asks the same
// question of a key. `hook`, set by the 1.x Validator's patternFallback option
// (lib/pattern-fallback.js), is handed every pattern bound for the RegExp, and
// that RegExp, and returns what runs it; the RegExp is built first, so an
// invalid pattern fails as before. scripts/gen-engine-shared.js writes the
// copies for the 2.0 engines without the hook, which their patternFallback
// feature does not use (lib/features/patternFallback.js).
function compilePattern(src, hook) {
  let re;
  if (/\\[pP]\{/.test(src) || plainLinear(src)) {
    // Unicode property escapes need a real RegExp in unicode mode; the
    // linear engine does not understand them (compileSafe refuses them),
    // so the RegExp answers whether or not it runs this pattern in linear
    // time. Asking lib/regex-linear.js would change no answer and would
    // add it to lite. A nested loop around a property escape can
    // backtrack here; SECURITY.md says so. A plainLinear pattern runs in
    // linear time there. Unicode mode where the pattern is valid in it, as
    // the generators write it (reFlags in lib/js-compiler.js), so a
    // character above U+FFFF is one character (issue #94).
    re = uRe(src);
  } else {
    try {
      return compileSafe(src);
    } catch (e) {
      // A parse failure means the engine cannot represent the pattern
      // (a backreference, a lookaround, an escape it does not implement,
      // a repeat past its instruction budget) and the platform RegExp
      // takes it.
      // The stub of a shared error runtime built without the engine
      // (lib/error-runtime.js) throws too, and that one is rethrown: a
      // module whose runtime lacks the engine must fail, not quietly
      // match on a RegExp that can backtrack.
      if (e && typeof e.message === 'string' && e.message.includes('built without the pattern engine')) throw e;
      re = uRe(src);
    }
  }
  return hook ? hook(src, re) : re;
}
// A copy of a JSON value. The 2.0 Validator normalizes a copy of the schema
// made here, and a node's `type`, `enum` or `const` as its errors hold it is
// one: the errors of the node share it, so an edit of an error reaches neither
// the schema nor the answer. An own key named __proto__ stays an own key.
function clone(v) {
  if (v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map(clone);
  let out = {};
  for (const k of Object.keys(v)) {
    if (k === '__proto__') out = { ...out, [k]: clone(v[k]) };
    else out[k] = clone(v[k]);
  }
  return out;
}
// ---- engine-shared: end ----

// Loaded on the first collapsed anyOf/oneOf error, not with the engine.
let _collapse = null;
const collapseBranches = (args) => (_collapse || (_collapse = require('./branch-collapse').collapseBranches))(args);

// ---------- value helpers ----------

// uniqueItems: the functions the code generator emits as _uq and _uqp
// (lib/unique-items.js), so both engines run the same code.
const { allDistinct, duplicatePair, _deq } = require('./unique-items');

// v1 writes `$dynamicRef` as the bare name of a `$dynamicAnchor` ("items"),
// 2020-12 as a URI reference with the name as its fragment ("#items"). The v1
// core specification requires the value to be a plain name, so under v1 a
// value without '#' is read as that fragment. ata-validator/ir has the same
// rule in lib/ir/front.mjs; tests/test_v1_dynamic_ref.js holds the two to the
// same answers.
function dynamicRefUri(ref, v1) {
  return v1 && ref !== '' && ref.indexOf('#') === -1 ? '#' + ref : ref;
}

// Whether `data` deep-equals one of the node's enum values (see enumPrims).
function enumMember(P, data) {
  if (data === null || typeof data !== 'object') return P.enumPrims.has(data);
  const objs = P.enumObjs;
  for (let i = 0; i < objs.length; i++) if (deepEqual(objs[i], data)) return true;
  return false;
}

// JSON equality: the same function the code generator emits as `_deq`, so the
// engines agree on what equal means (an object's own keys, in any order).
const deepEqual = _deq;
const propEnum = Object.prototype.propertyIsEnumerable;

// Whether s holds at least k surrogate pairs (k below 1 answers at once).
// A high surrogate followed by a low one is one code point (wraparound tests,
// one compare each); a lone surrogate is its own, so the code point count is
// the length less the pairs. The scan stops once k are found, or once the
// units left are too few to hold the rest, which also keeps i + 1 in range.
function hasPairs(s, k) {
  if (k < 1) return true;
  for (let i = 0, e = s.length - 2 * k + 1; i < e; i++) {
    if (((s.charCodeAt(i) - 0xd800) >>> 0) < 0x400) {
      // From the first high surrogate on: in a well-formed string every high
      // surrogate opens a pair, so the low half is skipped unread. Otherwise,
      // or where isWellFormed is missing, each pair is checked.
      if (s.isWellFormed && s.isWellFormed()) {
        for (; i < e; i++) if (((s.charCodeAt(i) - 0xd800) >>> 0) < 0x400) { if (--k === 0) return true; i++; e += 2; }
      } else {
        for (; i < e; i++) if (((s.charCodeAt(i) - 0xd800) >>> 0) < 0x400 && ((s.charCodeAt(i + 1) - 0xdc00) >>> 0) < 0x400) { if (--k === 0) return true; i++; e += 2; }
      }
      return false;
    }
  }
  return false;
}

// The code point count of a UTF-16 string sits between ceil(length / 2) and
// length, so most length bounds are decided without counting anything. The
// rest scan for pairs only until the answer is known.
function cpAtLeast(s, min) {
  const n = s.length;
  if ((n + 1) >> 1 >= min) return true;
  if (n < min) return false;
  return !hasPairs(s, Math.floor(n - min) + 1);
}

function cpAtMost(s, max) {
  const n = s.length;
  if (n <= max) return true;
  if ((n + 1) >> 1 > max) return false;
  return hasPairs(s, Math.ceil(n - max));
}

// The numeric keywords apply to every value of type number, finite or not.
// The comparisons are written negated, so NaN fails them, and a value that is
// not finite is no multiple of anything. The multipleOf check for a plan's
// divisor comes from lib/multiple-of.js, loaded with the first plan that has
// one.
let _multipleOf = null;
function multipleOfCheck(m) {
  return (_multipleOf || (_multipleOf = require('./multiple-of'))).multipleOfCheck(m);
}

// The built-in format checks come from lib/formats.js (formatChecks), loaded
// on the first schema that names a format: the engine loads without it, which
// schemas without `format` never need.

// ---------- evaluation ----------

// Sink for subschema results whose annotations the caller never reads
// (properties, items, propertyNames and friends). eval() skips the merge when
// it sees this object, so it is never mutated.
const DISCARD = { props: null, items: null };

// Verdict-only error sink. When eval() sees this identity it neither builds
// error objects nor formats messages; every push site is guarded on it. The
// array is frozen so a missed guard throws in tests instead of hiding.
const NOERRORS = Object.freeze([]);

function mergeAnnotations(target, from) {
  if (from.props && from.props.size) {
    if (!target.props) target.props = new Set();
    for (const p of from.props) target.props.add(p);
  }
  if (from.items && from.items.size) {
    if (!target.items) target.items = new Set();
    for (const i of from.items) target.items.add(i);
  }
}

// ---------- plans ----------

// Type bits, one per JSON Schema type. `integer` data also sets the `number`
// bit so a `number` constraint accepts it.
const T_STRING = 1;
const T_NUMBER = 2;
const T_INTEGER = 4;
const T_BOOLEAN = 8;
const T_NULL = 16;
const T_OBJECT = 32;
const T_ARRAY = 64;
const T_ANY = 127;

function typeBit(name) {
  switch (name) {
    case 'string': return T_STRING;
    case 'number': return T_NUMBER;
    case 'integer': return T_INTEGER;
    case 'boolean': return T_BOOLEAN;
    case 'null': return T_NULL;
    case 'object': return T_OBJECT;
    case 'array': return T_ARRAY;
    default: return T_ANY; // unknown type names match everything
  }
}

function dataBits(d) {
  switch (typeof d) {
    case 'string': return T_STRING;
    case 'number':
      if (!isFinite(d)) return 0;
      return Number.isInteger(d) ? T_NUMBER | T_INTEGER : T_NUMBER;
    case 'boolean': return T_BOOLEAN;
    case 'object':
      if (d === null) return T_NULL;
      return Array.isArray(d) ? T_ARRAY : T_OBJECT;
    default: return 0;
  }
}

function isObjectMap(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

// Whether an object has a name the way `required` reads it: an own key
// holding a value other than undefined. dependentRequired and
// dependentSchemas ask it of their trigger and of each name they require.
function present(data, key) {
  return Object.hasOwn(data, key) && data[key] !== undefined;
}

// A plan is the schema node with every keyword resolved once: the type list
// folded to a bitmask, the format looked up, patterns compiled, and a flag
// per section so eval() can skip whole blocks without touching the schema
// object. Plans have a fixed shape, which keeps eval() monomorphic where the
// raw schema objects are not.
// The keyword values of a schema node, from one pass over its enumerable
// names (its own, as JSON gives them), in a record of one shape for link().
const KEYWORD_RECORD = () => ({ '$ref': undefined, '$dynamicRef': undefined, type: undefined, enum: undefined, const: undefined, minimum: undefined, maximum: undefined, exclusiveMinimum: undefined, exclusiveMaximum: undefined, multipleOf: undefined, minLength: undefined, maxLength: undefined, pattern: undefined, format: undefined, minItems: undefined, maxItems: undefined, uniqueItems: undefined, prefixItems: undefined, items: undefined, contains: undefined, minContains: undefined, maxContains: undefined, required: undefined, minProperties: undefined, maxProperties: undefined, dependentRequired: undefined, propertyNames: undefined, properties: undefined, patternProperties: undefined, additionalProperties: undefined, dependentSchemas: undefined, propertyDependencies: undefined, allOf: undefined, anyOf: undefined, oneOf: undefined, not: undefined, if: undefined, then: undefined, else: undefined, unevaluatedProperties: undefined, unevaluatedItems: undefined });
function readKeywords (schema) {
  const S = KEYWORD_RECORD();
  for (const k in schema) {
    const v = schema[k];
    switch (k) {
      case '$ref': S['$ref'] = v; break;
      case '$dynamicRef': S['$dynamicRef'] = v; break;
      case 'type': S.type = v; break;
      case 'const': S.const = v; break;
      case 'minimum': S.minimum = v; break;
      case 'maximum': S.maximum = v; break;
      case 'exclusiveMinimum': S.exclusiveMinimum = v; break;
      case 'exclusiveMaximum': S.exclusiveMaximum = v; break;
      case 'multipleOf': S.multipleOf = v; break;
      case 'minLength': S.minLength = v; break;
      case 'maxLength': S.maxLength = v; break;
      case 'pattern': S.pattern = v; break;
      case 'format': S.format = v; break;
      case 'minItems': S.minItems = v; break;
      case 'maxItems': S.maxItems = v; break;
      case 'uniqueItems': S.uniqueItems = v; break;
      case 'prefixItems': S.prefixItems = v; break;
      case 'items': S.items = v; break;
      case 'contains': S.contains = v; break;
      case 'minContains': S.minContains = v; break;
      case 'maxContains': S.maxContains = v; break;
      // `enum` and `required` must be arrays (JSON Schema Validation 6.1.2,
      // 6.5.3): one clear schema error, the code generator's text, instead
      // of a failure inside the engine or a `required` that was skipped.
      // null reads as absent, as before.
      case 'enum': case 'required':
        if (v !== null && !Array.isArray(v)) throw new TypeError(`invalid schema: "${k}" must be an array`);
        S[k] = v; break;
      case 'minProperties': S.minProperties = v; break;
      case 'maxProperties': S.maxProperties = v; break;
      case 'dependentRequired': S.dependentRequired = v; break;
      case 'propertyNames': S.propertyNames = v; break;
      case 'properties': S.properties = v; break;
      case 'patternProperties': S.patternProperties = v; break;
      case 'additionalProperties': S.additionalProperties = v; break;
      case 'dependentSchemas': S.dependentSchemas = v; break;
      case 'propertyDependencies': S.propertyDependencies = v; break;
      case 'allOf': S.allOf = v; break;
      case 'anyOf': S.anyOf = v; break;
      case 'oneOf': S.oneOf = v; break;
      case 'not': S.not = v; break;
      case 'if': S.if = v; break;
      case 'then': S.then = v; break;
      case 'else': S.else = v; break;
      case 'unevaluatedProperties': S.unevaluatedProperties = v; break;
      case 'unevaluatedItems': S.unevaluatedItems = v; break;
    }
  }
  return S;
}

let formatFor = null;

class Plan {
  // The plan is registered in the cache before `link` runs, so a schema
  // object that contains itself structurally resolves to the same plan
  // instead of recursing without end.
  constructor(schema) {
    this.schema = schema;
  }

  // S: the node's keyword record (readKeywords), read once by plan() to
  // choose the class. A LeafPlan writes none of the fields its prototype
  // holds, which are the values link() would have written for a node
  // without those keywords.
  link(interp, S) {
    const schema = this.schema;
    const full = this.full;
    // Children are linked as plans (or booleans) up front, so a visit never
    // goes back through the plan cache. Reference targets are resolved at
    // evaluation time and cached per base URI.
    const child = (sub) => interp.node(sub);
    if (full) {
      this.refCache = null;
      this.refBase0 = undefined;
      this.refRes0 = null;
      this.dynCache = null;
      this.ref = typeof S.$ref === 'string' ? S.$ref : null;
      this.dynamicRef = typeof S.$dynamicRef === 'string' ? dynamicRefUri(S.$dynamicRef, !interp.bookending) : null;
      this.tracked = this.ref !== null || this.dynamicRef !== null;
    }

    this.typeMask = 0;
    // `shown`: what its errors hold, made at the first one (shown() below).
    this.typeNames = this.shown = null;
    if (S.type !== undefined) {
      const types = Array.isArray(S.type) ? S.type : [S.type];
      let mask = 0;
      for (const t of types) mask |= typeBit(t);
      this.typeMask = mask;
      this.typeNames = types;
    }
    this.hasType = S.type !== undefined;
    this.enum = S.enum !== undefined ? S.enum : null;
    // Membership for enumMember(): the primitive values in a Set, so a long
    // enum answers in one lookup, and the object and array values, which only
    // deepEqual can compare, in a list. Scanning every value with deepEqual
    // was a fifth to a third of what validating SchemaStore's samples cost.
    // NaN stays out of the Set: deepEqual never matches it, and a Set would.
    this.enumPrims = null;
    this.enumObjs = null;
    if (Array.isArray(this.enum)) {
      this.enumPrims = new Set();
      this.enumObjs = [];
      for (const v of this.enum) {
        if (v !== null && typeof v === 'object') this.enumObjs.push(v);
        else if (!(typeof v === 'number' && v !== v)) this.enumPrims.add(v);
      }
    }
    this.hasConst = S.const !== undefined;
    this.const = S.const;

    this.minimum = typeof S.minimum === 'number' ? S.minimum : undefined;
    this.maximum = typeof S.maximum === 'number' ? S.maximum : undefined;
    this.exclusiveMinimum = typeof S.exclusiveMinimum === 'number' ? S.exclusiveMinimum : undefined;
    this.exclusiveMaximum = typeof S.exclusiveMaximum === 'number' ? S.exclusiveMaximum : undefined;
    this.multipleOf = typeof S.multipleOf === 'number' ? S.multipleOf : undefined;
    // Only on a node that has one: the field on every node made a compile
    // read 8 percent slower on JavaScriptCore.
    if (this.multipleOf !== undefined) this.multipleOfCheck = multipleOfCheck(this.multipleOf);
    this.hasNumber = this.minimum !== undefined || this.maximum !== undefined || this.exclusiveMinimum !== undefined || this.exclusiveMaximum !== undefined || this.multipleOf !== undefined;

    this.minLength = S.minLength;
    this.maxLength = S.maxLength;
    this.pattern = S.pattern !== undefined ? interp.pattern(S.pattern) : null;
    this.patternSource = S.pattern;
    this.format = S.format;
    this.formatFn = null;
    if (S.format !== undefined) {
      // Loaded on the first format node, then held: a require() per node
      // resolved the module again each time.
      this.formatFn = (formatFor || (formatFor = require('./formats').formatFor))(S.format, interp.userFormats, !interp.bookending);
    }
    this.hasString = this.minLength !== undefined || this.maxLength !== undefined || this.pattern !== null || this.formatFn !== null;
    // A format compat registered for numbers (`type: 'number'`), checked on
    // numbers as the reference checks it.
    const nf = interp.numberFormats;
    this.numFormatFn = S.format !== undefined && nf !== null && typeof nf[S.format] === 'function' ? nf[S.format] : null;
    if (this.numFormatFn !== null) this.hasNumber = true;

    this.minItems = S.minItems;
    this.maxItems = S.maxItems;
    this.uniqueItems = S.uniqueItems === true;
    if (full) this.prefixItems = Array.isArray(S.prefixItems) ? S.prefixItems.map(child) : null;
    this.items = S.items !== undefined ? child(S.items) : undefined;
    if (full) {
      this.contains = S.contains !== undefined ? child(S.contains) : undefined;
      this.minContains = S.minContains;
      this.maxContains = S.maxContains;
    }
    this.hasArray = this.minItems !== undefined || this.maxItems !== undefined || this.uniqueItems || this.prefixItems !== null || this.items !== undefined || this.contains !== undefined;

    this.required = Array.isArray(S.required) ? S.required : null;
    if (full) {
      this.minProperties = S.minProperties;
      this.maxProperties = S.maxProperties;
      this.dependentRequired = isObjectMap(S.dependentRequired) ? Object.entries(S.dependentRequired) : null;
      this.propertyNames = S.propertyNames !== undefined ? child(S.propertyNames) : undefined;
    }
    this.properties = null;
    if (isObjectMap(S.properties)) {
      this.properties = new Map();
      for (const key of Object.keys(S.properties)) {
        // The escaped key alone: the two paths an error under it needs,
        // `/key` and `/properties/key`, are joined where an error is built
        // (and once by the closure tree's compile), not for every property
        // of every schema. escapePointer returns the key itself unless it
        // holds `~` or `/`.
        this.properties.set(key, { node: child(S.properties[key]), ek: escapePointer(key) });
      }
    }
    // A required key holding undefined is missing. Where the key is also a
    // declared property, the property walk, which reads the value anyway,
    // finds that (requiredInProps); the required check reads the value only
    // for the other keys (requiredUndef), so a valid object pays no second
    // read of each required value.
    this.requiredInProps = null;
    this.requiredUndef = null;
    if (this.required !== null) {
      const undef = this.required.map((k) => this.properties === null || !this.properties.has(k));
      if (undef.includes(true)) this.requiredUndef = undef;
      if (this.properties !== null) {
        const inProps = this.required.filter((k) => this.properties.has(k));
        // An array, not a Set: the lists are short and a Set cost 276 bytes.
        // Without repeats, which `required` may hold: the closure tree counts
        // the names it meets against this length.
        if (inProps.length > 0) this.requiredInProps = inProps.filter((k, i) => inProps.indexOf(k) === i);
      }
    }
    if (full) {
      this.patternProperties = null;
      if (isObjectMap(S.patternProperties)) {
        this.patternProperties = Object.keys(S.patternProperties).map((src) => ({ src, re: interp.pattern(src), node: child(S.patternProperties[src]) }));
      }
    }
    this.additionalProperties = S.additionalProperties !== undefined ? child(S.additionalProperties) : undefined;
    if (full) {
      this.dependentSchemas = isObjectMap(S.dependentSchemas) ? Object.entries(S.dependentSchemas).map(([k, v]) => [k, child(v)]) : null;
      this.propertyDependencies = null;
      if (isObjectMap(S.propertyDependencies)) {
        this.propertyDependencies = Object.entries(S.propertyDependencies)
          .filter(([, choices]) => isObjectMap(choices))
          .map(([k, choices]) => [k, new Map(Object.keys(choices).map((v) => [v, child(choices[v])]))]);
      }
    }
    this.hasObject = this.required !== null || this.minProperties !== undefined || this.maxProperties !== undefined || this.dependentRequired !== null || this.propertyNames !== undefined || this.properties !== null || this.patternProperties !== null || this.additionalProperties !== undefined || this.dependentSchemas !== null || this.propertyDependencies !== null;

    if (full) {
      this.allOf = Array.isArray(S.allOf) ? S.allOf.map(child) : null;
      this.anyOf = Array.isArray(S.anyOf) ? S.anyOf.map(child) : null;
      this.oneOf = Array.isArray(S.oneOf) ? S.oneOf.map(child) : null;
      // Asking anyOf's and oneOf's branches for their verdict before their
      // errors saves the errors of the branches beside one that passes, and
      // walks every branch twice where none passes. After four such misses
      // in a row it is not asked first, until a walk for errors finds a
      // passing branch again: the misses, counted down from 0.
      this.bva = 0;
      this.bvo = 0;
      this.not = S.not !== undefined ? child(S.not) : undefined;
      this.if = S.if !== undefined ? child(S.if) : undefined;
      this.then = S.then !== undefined ? child(S.then) : undefined;
      this.else = S.else !== undefined ? child(S.else) : undefined;
      // Macro keywords: the schema the macro returns is applied in place, the
      // way the reference validator does it, so its errors carry the keyword's
      // path and the keyword adds an error of its own when that schema fails.
      this.macros = null;
      if (interp.keywords !== null) {
        for (const key of Object.keys(schema)) {
          const def = interp.keywords[key];
          if (def === undefined || def.macro === null) continue;
          const expanded = def.macro(schema[key], schema);
          if (expanded === undefined) continue;
          if (this.macros === null) this.macros = [];
          this.macros.push({ keyword: key, node: child(expanded) });
        }
      }
      this.hasApplicators = this.allOf !== null || this.anyOf !== null || this.oneOf !== null || this.not !== undefined || this.if !== undefined || this.macros !== null;

      this.unevaluatedProperties = S.unevaluatedProperties !== undefined ? child(S.unevaluatedProperties) : undefined;
      this.unevaluatedItems = S.unevaluatedItems !== undefined ? child(S.unevaluatedItems) : undefined;
      // A `false` here rejects the member outright, and the error belongs to this
      // keyword on this object, not to a boolean schema that happens to sit
      // under it. Recorded at compile time so the check below is one test.
      this.unevaluatedPropertiesFalse = S.unevaluatedProperties === false;
      this.unevaluatedItemsFalse = S.unevaluatedItems === false;
      this.hasUnevaluated = this.unevaluatedProperties !== undefined || this.unevaluatedItems !== undefined;

      // Custom keywords present on this node, in schema order. Each op holds
      // the per-value check, built once here for the compile form, and the
      // type mask it applies to (T_ANY when the definition names no type).
      this.custom = null;
      if (interp.keywords !== null) {
        for (const key of Object.keys(schema)) {
          const def = interp.keywords[key];
          if (def === undefined || def.macro !== null) continue;
          const value = schema[key];
          let mask = T_ANY;
          if (def.types !== null) {
            mask = 0;
            for (const t of def.types) mask |= typeBit(t);
          }
          let fn;
          if (def.compile !== null) {
            fn = def.compile(value, schema);
            if (typeof fn !== 'function') throw new Error(`keyword "${key}": compile must return a function`);
          } else {
            const validate = def.validate;
            fn = def.dataContext ? (data, ctx) => validate(value, data, schema, ctx) : (data) => validate(value, data, schema);
            // Errors written by the validate function land on the function
            // itself, which is where the check reads them from below.
            fn.source = validate;
          }
          if (this.custom === null) this.custom = [];
          this.custom.push({ keyword: key, fn, mask, ctx: def.dataContext === true, before: def.before || null, post: def.post === true });
        }
        if (this.custom !== null && this.custom.length > 1) this.custom = orderCustom(this.custom);
      }
      this.hasCustom = this.custom !== null;
      // Keywords declared `post` run after everything else at the node, the
      // subschemas included (see eval).
      this.hasPost = this.custom !== null && this.custom.some((op) => op.post);
    }

    // Resource bookkeeping, read once instead of two Map lookups per visit.
    // Only a resource root changes the base: a node inside a resource is
    // reached with its resource's base already, by descent from the root or
    // through a reference, whose resolution hands over the target's base. The
    // index records a base for every node, and carrying it here made every
    // plan a resource boundary, so no plan was ever a leaf and every value
    // check went through the whole eval() prologue.
    const nodeBase = interp.state.nodeBase.get(schema);
    this.isResourceRoot = nodeBase !== undefined && interp.state.resources.get(nodeBase) === schema;
    this.nodeBase = this.isResourceRoot ? nodeBase : null;

    // A leaf plan checks only value-level keywords: no references, no
    // subschemas, no annotations, no resource boundary. Those skip the whole
    // eval() prologue (cycle guard, scope, annotation sinks) and run through
    // evalLeaf(). Most schemas are mostly leaves.
    this.leaf = !this.tracked && !this.hasApplicators && !this.hasUnevaluated &&
      this.properties === null && this.patternProperties === null &&
      this.additionalProperties === undefined && this.propertyNames === undefined &&
      this.dependentSchemas === null && this.propertyDependencies === null &&
      this.prefixItems === null && this.items === undefined && this.contains === undefined &&
      this.nodeBase === null &&
      // The verdict-only leaf check carries no path, which a keyword reading
      // its data's context needs.
      !(this.custom !== null && this.custom.some((op) => op.ctx));
  }
}


// The plan of a node without any of the keywords below, which is most nodes
// of most schemas (on 1000 tool-like schemas 7.4 nodes a schema, 72 fields a
// node, 47 of them never set). The fields those keywords fill are held once
// on this prototype with the value link() writes when the keyword is absent,
// so every reader sees the same value and a node carries only the fields it
// can use. A node has one of two shapes, Plan or LeafPlan.
Plan.prototype.full = true;
class LeafPlan extends Plan {}
LeafPlan.prototype.full = false;
// Field names by the value link() writes when their keyword is absent.
for (const [v, names] of [
  [null, 'refCache refRes0 dynCache ref dynamicRef prefixItems dependentRequired patternProperties dependentSchemas propertyDependencies allOf anyOf oneOf macros custom'],
  [undefined, 'refBase0 contains minContains maxContains minProperties maxProperties propertyNames not if then else unevaluatedProperties unevaluatedItems'],
  [false, 'tracked hasApplicators unevaluatedPropertiesFalse unevaluatedItemsFalse hasUnevaluated hasCustom hasPost'],
]) for (const n of names.split(' ')) LeafPlan.prototype[n] = v;
// A node holding any of these keywords is a full Plan. Each read by name on
// the record, whose shape is one: the same test as a loop over the names
// was a computed read V8 could not cache, 21 of them a node, 38% of
// building a tool-like schema's nodes.
function hasRare(S) {
  return S.$ref !== undefined ||
        S.$dynamicRef !== undefined ||
        S.prefixItems !== undefined ||
        S.contains !== undefined ||
        S.minContains !== undefined ||
        S.maxContains !== undefined ||
        S.minProperties !== undefined ||
        S.maxProperties !== undefined ||
        S.dependentRequired !== undefined ||
        S.propertyNames !== undefined ||
        S.patternProperties !== undefined ||
        S.dependentSchemas !== undefined ||
        S.propertyDependencies !== undefined ||
        S.allOf !== undefined ||
        S.anyOf !== undefined ||
        S.oneOf !== undefined ||
        S.not !== undefined ||
        S.if !== undefined ||
        S.then !== undefined ||
        S.else !== undefined ||
        S.unevaluatedProperties !== undefined ||
        S.unevaluatedItems !== undefined;
}


// Verdict-only twin of evalLeaf: no error objects, no path strings, first
// failure returns. Kept adjacent so the two cannot drift.
function evalLeafV(P, data) {
  const bits = dataBits(data);
  if (P.hasType && (bits & P.typeMask) === 0) return false;
  if (P.enum !== null) {
    if (!enumMember(P, data)) return false;
  }
  if (P.hasConst && !deepEqual(P.const, data)) return false;
  if (P.hasNumber && typeof data === 'number') {
    if (P.minimum !== undefined && !(data >= P.minimum)) return false;
    if (P.maximum !== undefined && !(data <= P.maximum)) return false;
    if (P.exclusiveMinimum !== undefined && !(data > P.exclusiveMinimum)) return false;
    if (P.exclusiveMaximum !== undefined && !(data < P.exclusiveMaximum)) return false;
    if (P.multipleOf !== undefined && !P.multipleOfCheck(data)) return false;
    if (P.numFormatFn !== null && Number.isFinite(data) && !P.numFormatFn(data)) return false;
  }
  if (P.hasString && bits === T_STRING) {
    if (P.minLength !== undefined && !cpAtLeast(data, P.minLength)) return false;
    if (P.maxLength !== undefined && !cpAtMost(data, P.maxLength)) return false;
    if (P.pattern !== null && !P.pattern.test(data)) return false;
    if (P.formatFn !== null && !P.formatFn(data)) return false;
  }
  if (P.hasArray && bits === T_ARRAY) {
    if (P.minItems !== undefined && data.length < P.minItems) return false;
    if (P.maxItems !== undefined && data.length > P.maxItems) return false;
    if (P.uniqueItems && !allDistinct(data)) return false;
  }
  if (P.hasObject && bits === T_OBJECT) {
    if (P.required !== null) {
      const req = P.required;
      for (let i = 0; i < req.length; i++) {
        // A key holding undefined is missing, as in the default validator.
        if (!Object.hasOwn(data, req[i]) || (P.requiredUndef !== null && P.requiredUndef[i] && data[req[i]] === undefined)) return false;
      }
    }
    if (P.minProperties !== undefined && Object.keys(data).length < P.minProperties) return false;
    if (P.maxProperties !== undefined && Object.keys(data).length > P.maxProperties) return false;
    if (P.dependentRequired !== null) {
      for (const [key, deps] of P.dependentRequired) {
        if (present(data, key)) {
          for (const dep of deps) if (!present(data, dep)) return false;
        }
      }
    }
  }
  if (P.hasCustom && !runCustomV(P, data, bits)) return false;
  return true;
}

// Custom keyword checks for one node. The verdict variant stops at the first
// failing keyword; the collecting variant runs them all and reports each,
// taking the error objects the keyword's function left on itself when it
// wrote any (`fn.errors`, the same convention as the default validator's
// custom keywords) and a fixed message otherwise.
// Custom keywords of one node in the order they declare: schema order, then
// each one with `before` moved ahead of the keyword it names (when that is
// one of them), then those marked `post` after the rest. A keyword that
// rewrites its value (serializing a Date to a string, say) declares that it
// runs before the one that checks the result.
function orderCustom(ops) {
  const out = ops.filter((op) => !op.post);
  for (const op of ops.slice()) {
    if (op.before === null) continue;
    const at = out.indexOf(op);
    const target = out.findIndex((o) => o.keyword === op.before);
    if (at < 0 || target < 0 || at < target) continue;
    out.splice(at, 1);
    out.splice(target, 0, op);
  }
  for (const op of ops) if (op.post) out.push(op);
  return out;
}

// The interpreter whose validate() is running a context-reading keyword, and
// the context it is given: where the value sits, read from the root by path.
let ctxInterp = null;
function dataCtx(instancePath, schemaPath, keyword) {
  const root = ctxInterp !== null ? ctxInterp._ctxRoot : undefined;
  if (instancePath === '') return { instancePath, parentData: undefined, parentDataProperty: undefined, rootData: root, schemaPath: schemaPath + '/' + keyword };
  const cut = instancePath.lastIndexOf('/');
  let parent = root;
  if (cut > 0) {
    const segs = instancePath.slice(1, cut).split('/');
    for (let i = 0; i < segs.length && parent !== null && typeof parent === 'object'; i++) parent = parent[segs[i].replace(/~1/g, '/').replace(/~0/g, '~')];
  }
  let key = instancePath.slice(cut + 1).replace(/~1/g, '/').replace(/~0/g, '~');
  if (Array.isArray(parent) && /^(0|[1-9][0-9]*)$/.test(key)) key = +key;
  return { instancePath, parentData: parent, parentDataProperty: key, rootData: root, schemaPath: schemaPath + '/' + keyword };
}

// After a context-reading keyword, the value is read again from where it sits:
// the keyword may have replaced it (a date deserialized, a value serialized),
// and the keywords after it check what it left, as the default validator's
// do after a modifying keyword.
function reread(ctx, data) {
  const p = ctx.parentData;
  return p !== null && typeof p === 'object' && ctx.parentDataProperty !== undefined ? p[ctx.parentDataProperty] : data;
}

// Every branch's result, kept on a collapsed anyOf or oneOf error when the
// schema has keywords that read their data's context. Such a keyword may have
// changed the data, so the errors of each branch cannot be had afterwards by
// validating it again; compat reads them from here (see compat-errors.js).
function keepBranches(error, branches) {
  Object.defineProperty(error, '_branches', { value: branches });
}

function runCustomV(P, data, bits, instancePath, schemaPath) {
  const ops = P.custom;
  for (let i = 0; i < ops.length; i++) {
    const op = ops[i];
    if ((bits & op.mask) === 0) continue;
    const fn = op.fn;
    let ok;
    if (op.ctx) {
      const ctx = dataCtx(instancePath || '', schemaPath || '#', op.keyword);
      ok = fn(data, ctx);
      const now = reread(ctx, data);
      if (now !== data) { data = now; bits = dataBits(data); }
    } else ok = fn(data);
    const holder = fn.source || fn;
    if (holder.errors) holder.errors = null;
    if (!ok) return false;
  }
  return true;
}

// `post`: undefined runs every keyword, false those not declared post, true
// only those.
function runCustom(P, data, bits, errors, instancePath, schemaPath, post) {
  const ops = P.custom;
  let valid = true;
  for (let i = 0; i < ops.length; i++) {
    const op = ops[i];
    if ((bits & op.mask) === 0) continue;
    if (post !== undefined && op.post !== post) continue;
    const fn = op.fn;
    let ok;
    if (op.ctx) {
      const ctx = dataCtx(instancePath, schemaPath, op.keyword);
      ok = fn(data, ctx);
      const now = reread(ctx, data);
      if (now !== data) { data = now; bits = dataBits(data); }
    } else ok = fn(data);
    const holder = fn.source || fn;
    const own = holder.errors;
    if (own) holder.errors = null;
    if (ok) continue;
    valid = false;
    if (errors === NOERRORS) return false;
    const kwPath = schemaPath + '/' + op.keyword;
    if (Array.isArray(own) && own.length > 0) {
      for (let j = 0; j < own.length; j++) {
        const e = own[j];
        // A context-reading keyword writes the path it was given, as the
        // default validator's keywords do; the others write one relative to it.
        errors.push(err(e.keyword || op.keyword,
          e.instancePath !== undefined ? (op.ctx ? e.instancePath : instancePath + e.instancePath) : instancePath,
          e.schemaPath !== undefined ? e.schemaPath : kwPath,
          e.params !== undefined ? e.params : {},
          e.message !== undefined ? e.message : `must pass "${op.keyword}" keyword validation`));
      }
    } else {
      errors.push(err(op.keyword, instancePath, kwPath, { keyword: op.keyword }, `must pass "${op.keyword}" keyword validation`));
    }
  }
  return valid;
}

// The node's `type`, `enum` and `const` as its errors hold them (a clone()),
// made at its first error.
function shown(P) {
  return P.shown ??= clone({ type: P.schema.type, enum: P.enum, const: P.const });
}

// Value-level checks only; the caller guarantees P.leaf. The bodies mirror
// the corresponding sections of eval() exactly, minus the prologue.
function evalLeaf(P, data, errors, instancePath, schemaPath) {
  let valid = true;
  const bits = dataBits(data);
  if (P.hasType && (bits & P.typeMask) === 0) {
    errors === NOERRORS || errors.push(err('type', instancePath, schemaPath + '/type', { type: shown(P).type }, `must be ${P.typeNames.join(', ')}`));
    valid = false;
  }
  if (P.enum !== null) {
    if (!enumMember(P, data)) {
      errors === NOERRORS || errors.push(err('enum', instancePath, schemaPath + '/enum', { allowedValues: shown(P).enum }, 'must be equal to one of the allowed values'));
      valid = false;
    }
  }
  if (P.hasConst && !deepEqual(P.const, data)) {
    errors === NOERRORS || errors.push(err('const', instancePath, schemaPath + '/const', { allowedValue: shown(P).const }, 'must be equal to constant'));
    valid = false;
  }
  if (P.hasNumber && typeof data === 'number') {
    if (P.minimum !== undefined && !(data >= P.minimum)) { errors === NOERRORS || errors.push(err('minimum', instancePath, schemaPath + '/minimum', { comparison: '>=', limit: P.minimum }, `must be >= ${P.minimum}`)); valid = false; }
    if (P.maximum !== undefined && !(data <= P.maximum)) { errors === NOERRORS || errors.push(err('maximum', instancePath, schemaPath + '/maximum', { comparison: '<=', limit: P.maximum }, `must be <= ${P.maximum}`)); valid = false; }
    if (P.exclusiveMinimum !== undefined && !(data > P.exclusiveMinimum)) { errors === NOERRORS || errors.push(err('exclusiveMinimum', instancePath, schemaPath + '/exclusiveMinimum', { comparison: '>', limit: P.exclusiveMinimum }, `must be > ${P.exclusiveMinimum}`)); valid = false; }
    if (P.exclusiveMaximum !== undefined && !(data < P.exclusiveMaximum)) { errors === NOERRORS || errors.push(err('exclusiveMaximum', instancePath, schemaPath + '/exclusiveMaximum', { comparison: '<', limit: P.exclusiveMaximum }, `must be < ${P.exclusiveMaximum}`)); valid = false; }
    if (P.multipleOf !== undefined && !P.multipleOfCheck(data)) { errors === NOERRORS || errors.push(err('multipleOf', instancePath, schemaPath + '/multipleOf', { multipleOf: P.multipleOf }, `must be multiple of ${P.multipleOf}`)); valid = false; }
    if (P.numFormatFn !== null && Number.isFinite(data) && !P.numFormatFn(data)) { errors === NOERRORS || errors.push(err('format', instancePath, schemaPath + '/format', { format: P.format }, `must match format "${P.format}"`)); valid = false; }
  }
  if (P.hasString && bits === T_STRING) {
    if (P.minLength !== undefined && !cpAtLeast(data, P.minLength)) { errors === NOERRORS || errors.push(err('minLength', instancePath, schemaPath + '/minLength', { limit: P.minLength }, `must NOT have fewer than ${P.minLength} characters`)); valid = false; }
    if (P.maxLength !== undefined && !cpAtMost(data, P.maxLength)) { errors === NOERRORS || errors.push(err('maxLength', instancePath, schemaPath + '/maxLength', { limit: P.maxLength }, `must NOT have more than ${P.maxLength} characters`)); valid = false; }
    if (P.pattern !== null && !P.pattern.test(data)) { errors === NOERRORS || errors.push(err('pattern', instancePath, schemaPath + '/pattern', { pattern: P.patternSource }, `must match pattern "${P.patternSource}"`)); valid = false; }
    if (P.formatFn !== null && !P.formatFn(data)) { errors === NOERRORS || errors.push(err('format', instancePath, schemaPath + '/format', { format: P.format }, `must match format "${P.format}"`)); valid = false; }
  }
  if (P.hasArray && bits === T_ARRAY) {
    if (P.minItems !== undefined && data.length < P.minItems) { errors === NOERRORS || errors.push(err('minItems', instancePath, schemaPath + '/minItems', { limit: P.minItems }, `must NOT have fewer than ${P.minItems} items`)); valid = false; }
    if (P.maxItems !== undefined && data.length > P.maxItems) { errors === NOERRORS || errors.push(err('maxItems', instancePath, schemaPath + '/maxItems', { limit: P.maxItems }, `must NOT have more than ${P.maxItems} items`)); valid = false; }
    if (P.uniqueItems) {
      const pair = duplicatePair(data);
      if (pair !== null) {
        const i = pair[0], j = pair[1];
        errors === NOERRORS || errors.push(err('uniqueItems', instancePath, schemaPath + '/uniqueItems', { i, j }, `must NOT have duplicate items (items ## ${j} and ${i} are identical)`));
        valid = false;
      }
    }
  }
  if (P.hasObject && bits === T_OBJECT) {
    const keys = Object.keys(data);
    if (P.required !== null) {
      const req = P.required;
      for (let i = 0; i < req.length; i++) {
        const key = req[i];
        if (!Object.hasOwn(data, key) || (((P.requiredUndef !== null && P.requiredUndef[i]) || (errors !== NOERRORS && P.requiredInProps !== null)) && data[key] === undefined)) { errors === NOERRORS || errors.push(err('required', instancePath, schemaPath + '/required', { missingProperty: key }, `must have required property '${key}'`)); valid = false; }
      }
    }
    if (P.minProperties !== undefined && keys.length < P.minProperties) { errors === NOERRORS || errors.push(err('minProperties', instancePath, schemaPath + '/minProperties', { limit: P.minProperties }, `must NOT have fewer than ${P.minProperties} properties`)); valid = false; }
    if (P.maxProperties !== undefined && keys.length > P.maxProperties) { errors === NOERRORS || errors.push(err('maxProperties', instancePath, schemaPath + '/maxProperties', { limit: P.maxProperties }, `must NOT have more than ${P.maxProperties} properties`)); valid = false; }
    if (P.dependentRequired !== null) {
      for (const [key, deps] of P.dependentRequired) {
        if (present(data, key)) {
          for (const dep of deps) {
            if (!present(data, dep)) { errors === NOERRORS || errors.push(err('required', instancePath, schemaPath + '/dependentRequired', { missingProperty: dep }, `must have required property '${dep}'`)); valid = false; }
          }
        }
      }
    }
  }
  if (P.hasCustom && !runCustom(P, data, bits, errors, instancePath, schemaPath)) valid = false;
  return valid;
}

class Interpreter {
  constructor(rootSchema, options) {
    const opts = options || {};
    this.root = rootSchema;
    this.state = indexSchemas(rootSchema, opts.schemaMap, opts.flat === true);
    this.userFormats = opts.formats || null;
    this.numberFormats = opts.numberFormats && Object.keys(opts.numberFormats).length > 0 ? opts.numberFormats : null;
    // Custom keywords, already normalized by lib/keywords.js.
    this.keywords = opts.keywords || null;
    // 2020-12 requires bookending for `$dynamicRef`; v1 removes the
    // requirement. See the `$dynamicRef` branch in eval().
    this.bookending = !opts.v1;
    // Made at the first pattern.
    this.patternCache = null;
    this.patternHook = opts.patternHook;
    // Plans are built on first visit; a schema node is never re-read after.
    this.plans = new Map();
    this.rootNode = this.node(rootSchema);
    // Compiled closure tree: undefined = not attempted, null = out of scope.
    this._fast = undefined;
    // How many keywords that can invert a failure (not, an if condition, a
    // oneOf branch, contains with maxContains, a node with unevaluated*) the
    // walk is under, and the first reference that resolves to nothing it
    // met under one (see the $ref branch of eval()).
    this._inv = 0;
    this._abort = null;
    this._calls = 0;
    this._tier = typeof opts.tier === 'number' ? opts.tier : TIER;
    // A keyword that asks for its data's context (parentData and the rest)
    // needs every value's path, which only the collecting walk builds: the
    // verdict comes from that walk too, and the closure tree is not used.
    this.dataContext = false;
    if (this.keywords !== null) for (const k of Object.keys(this.keywords)) if (this.keywords[k].dataContext) { this.dataContext = true; break; }
    // Type coercion where each `type` is checked, the reference's way, which
    // reaches a value behind allOf, anyOf, oneOf and $ref (the pass that runs
    // before validation reaches `properties` and `items` only). It writes the
    // coerced value where the value sits, so it takes the same walk.
    this.coerce = opts.coerce === 'array' ? 'array' : opts.coerce === true;
    if (this.coerce !== false) this.dataContext = true;
    // OpenAPI's discriminator, read the reference's way under its
    // `discriminator` option: the tag picks the one oneOf branch to apply.
    this.discriminator = opts.discriminator === true;
    this._discr = null;
    // Both come from compat, which installs the code for them (see
    // lib/interpreter-compat.js), so a bundle without compat carries none of it.
    this.ext = this.coerce !== false || this.discriminator ? compatExt() : null;
    // The compiled closures know none of these.
    if (this.dataContext || this.discriminator || this.numberFormats !== null) this._fast = null;
    this._ctxRoot = undefined;
  }

  // The closure-tree compiler covers every schema the interpreter accepts;
  // eval() stays as the reference the compiled tree is diffed against.
  // Compiled lazily so construction stays cheap for schemas that never
  // validate.
  _fastRoot() {
    if (this._fast === undefined) {
      const compile = planCompiler();
      // Still on its way (the browser build loads it after the page's first
      // checks, lib/interpreter.browser.js): the plain walk answers, and the
      // next call asks again.
      if (compile === null) { if (planPending) return null; this._fast = null; }
      else {
        try { this._fast = compile(this); } catch (e) {
          // The plain walk answers instead, which tests cannot tell apart;
          // tests/test_plan_compiles.js holds the compiler to the suite.
          if (typeof process === 'object' && process !== null && process.env && process.env.ATA_DEBUG) console.error('ata: plan compiler failed, plain walk used:', e && e.message);
          this._fast = null;
        }
      }
    }
    return this._fast;
  }
  // The closure tree once the schema has been used TIER times, the plain walk
  // before that (null).
  _tiered() {
    if (this._fast !== undefined) return this._fast;
    return ++this._calls > this._tier ? this._fastRoot() : null;
  }
  // The plain walk takes more stack per level of data than the closure tree,
  // which answered every call before calls were tiered: data deep enough to
  // overflow it goes to the closure tree, compiled now, and answers as it did.
  // Without a plan compiler (the shared error runtime) the overflow is
  // rethrown for the caller to handle.
  // The reference a validation that ended on one reports: the first the
  // verdict walk meets, which goes in the schema's order whatever earlier
  // calls taught the closure tree, and meets every one the tree can.
  _negAt(data) {
    this._abort = null;
    try {
      this.eval(this.rootNode, data, this.state.rootBase, [this.state.rootBase], NOERRORS, '', '#', [], DISCARD);
      return this._abort;
    } finally {
      this._abort = null;
      this._inv = 0;
    }
  }

  _deep(e) {
    // A walk that threw leaves its count of inverting keywords behind.
    this._inv = 0;
    this._abort = null;
    if (!(e instanceof RangeError) || this._fast !== undefined) throw e;
    const fast = this._fastRoot();
    if (fast === null) throw e;
    return fast;
  }

  pattern(src) {
    if (this.patternCache === null) this.patternCache = new Map();
    let re = this.patternCache.get(src);
    if (!re) {
      re = compilePattern(src, this.patternHook);
      this.patternCache.set(src, re);
    }
    return re;
  }

  plan(schema) {
    let p = this.plans.get(schema);
    if (p === undefined) {
      const S = readKeywords(schema);
      p = this.keywords !== null || hasRare(S) ? new Plan(schema) : new LeafPlan(schema);
      this.plans.set(schema, p);
      p.link(this, S);
    }
    return p;
  }

  // $ref resolution depends on the base URI in effect, which can differ
  // between visits of the same node; cache per (plan, base). Nearly every
  // plan only ever sees one base, so the last resolution lives in two plain
  // fields and the Map exists only for the rare second base. The cached
  // entry carries the already-planned child, so a visit does no Map lookups.
  resolveRefCached(P, base) {
    if (P.refBase0 === base) return P.refRes0;
    let cache = P.refCache;
    let r = cache !== null ? cache.get(base) : undefined;
    if (r === undefined) {
      const raw = resolveRef(P.ref, base, this.state);
      r = { child: raw.node === undefined ? undefined : this.node(raw.node), base: raw.base };
      if (P.refBase0 === undefined) { P.refBase0 = base; P.refRes0 = r; }
      else { if (cache === null) cache = P.refCache = new Map(); cache.set(base, r); }
    }
    return r;
  }

  // The static half of $dynamicRef (initial target and fragment) per base;
  // the dynamic-scope search still runs on every visit.
  resolveDynamicRefCached(P, base) {
    let cache = P.dynCache;
    if (cache === null) cache = P.dynCache = new Map();
    let r = cache.get(base);
    if (r === undefined) {
      const { node, base: refBase } = resolveRef(P.dynamicRef, base, this.state);
      const fragment = splitFragment(P.dynamicRef)[1];
      r = { node, base: refBase, fragment, byAnchor: Boolean(fragment) && !fragment.startsWith('/') };
      cache.set(base, r);
    }
    return r;
  }

  // Maps any schema value to what eval() accepts: a boolean or a Plan.
  // Non-object, non-boolean values validate everything, as before.
  node(schema) {
    if (schema === true || schema === false) return schema;
    if (typeof schema !== 'object' || schema === null) return true;
    return this.plan(schema);
  }

  // Verdict only: same walk as validate(), no error construction at all.
  isValid(data) {
    if (this.dataContext) return this.validate(data).valid;
    const fast = this._fast !== undefined ? this._fast : this._tiered();
    if (fast !== null) return fast.v(data, fast.cyclic ? [] : null);
    const dynScope = [this.state.rootBase];
    try {
      const ok = this.eval(this.rootNode, data, this.state.rootBase, dynScope, NOERRORS, '', '#', [], DISCARD);
      if (this._abort === null) return ok;
      // The walk met a reference that resolves to nothing where failing it
      // could be inverted. It evaluates every subschema; the closure tree
      // stops once the answer no longer depends on the reference, which is
      // the right answer (not{allOf:[failing, missing]} is valid), so the
      // tree answers, built now, and every later call. Where none can be
      // built the walk's answer stands: invalid.
      this._abort = null;
      const t = this._fastRoot();
      return t !== null && t.v(data, t.cyclic ? [] : null);
    } catch (e) {
      const deep = this._deep(e);
      return deep.v(data, deep.cyclic ? [] : null);
    }
  }

  // The value at `instancePath` as it is now, after a subschema may have
  // coerced it.
  here(instancePath, data) {
    if (instancePath === '') return this._ctxRoot;
    const ctx = dataCtx(instancePath, '', '');
    return ctx.parentData !== null && typeof ctx.parentData === 'object' ? ctx.parentData[ctx.parentDataProperty] : data;
  }

  validate(data) {
    const fast = this._fast !== undefined ? this._fast : this._tiered();
    if (fast !== null) {
      const errors = [];
      const valid = fast.c(data, errors, '', '#', fast.cyclic ? [] : null);
      return valid ? { valid: true, data, errors: [] } : { valid: false, errors };
    }
    let errors = [];
    const dynScope = [this.state.rootBase];
    let valid;
    // The root a context-reading keyword resolves its parent from; kept
    // across a nested validate() its own function might make.
    const outerRoot = this._ctxRoot;
    if (this.dataContext) { this._ctxRoot = data; ctxInterp = this; }
    try {
      // Nothing reads the root's annotations, so they are discarded from the start.
      valid = this.eval(this.rootNode, data, this.state.rootBase, dynScope, errors, '', '#', [], DISCARD);
      if (this._abort !== null) {
        const t = this._fastRoot();
        if (t === null) { const a = this._abort; errors = [this._negAt(data) || a]; valid = false; } else { errors = []; valid = t.c(data, errors, '', '#', t.cyclic ? [] : null); }
        this._abort = null;
      }
    } catch (e) {
      if (this.dataContext) { this._inv = 0; this._abort = null; throw e; }
      const deep = this._deep(e);
      errors = [];
      valid = deep.c(data, errors, '', '#', deep.cyclic ? [] : null);
    } finally {
      if (this.dataContext) this._ctxRoot = outerRoot;
    }
    return valid ? { valid: true, data, errors: [] } : { valid: false, errors };
  }

  // oneOf's verdict alone: true when exactly one branch passes, after merging
  // that branch's annotations.
  oneOfOnce(P, data, base, dynScope, stack, collect, local) {
    let count = 0, winner = null;
    this._inv++;
    for (let i = 0; i < P.oneOf.length; i++) {
      const sub = collect ? { props: null, items: null } : DISCARD;
      if (this.eval(P.oneOf[i], data, base, dynScope, NOERRORS, '', '', stack, sub)) { if (++count > 1) break; winner = sub; }
    }
    this._inv--;
    if (count !== 1) return false;
    if (collect) mergeAnnotations(local, winner);
    return true;
  }

  // Evaluates `schema` against `data`. Collected annotations for data are
  // written into `sink` ({props, items}); errors append to `errors`.
  // `stack` breaks infinite $ref recursion on identical (schema, data) pairs.
  eval(P, data, base, dynScope, errors, instancePath, schemaPath, stack, sink) {
    // Paths are built only while errors are collected; a verdict walk never
    // reads them, and concatenating two per child was most of its cost. A
    // keyword that reads its data's context needs them on every walk.
    const E = errors !== NOERRORS || this.dataContext;
    // Collecting errors, a keyword whose subschemas' errors are never
    // reported unless it fails (anyOf, oneOf) is asked for its verdict first,
    // and those whose subschemas' errors are never reported at all (contains,
    // not, if) only for verdicts: the branches a passing oneOf rejects built
    // an error for every element they walked, 0.68 ms a rejected GeoJSON
    // collection with code generation blocked. Not where a keyword reads its
    // data's context or the walk coerces, since those write to the data.
    const V = errors !== NOERRORS && !this.dataContext;
    if (P === true) return true;
    if (P === false) {
      errors === NOERRORS || errors.push(err('not', instancePath, schemaPath, {}, 'boolean schema is false'));
      return false;
    }
    // The leaf check cannot coerce: it neither knows the value's place nor
    // hands a coerced value on.
    if (P.leaf && this.coerce === false) return evalLeaf(P, data, errors, instancePath, schemaPath);
    const schema = P.schema;

    // Only a reference can lead evaluation back to a schema it is already
    // inside of, so the cycle guard is maintained on reference nodes alone.
    // The frame is pushed in place and popped on the way out; the array is
    // created per validate() call, so a throw leaves nothing to clean up.
    const tracked = P.tracked;
    if (tracked) {
      for (let i = stack.length - 2; i >= 0; i -= 2) {
        if (stack[i] === schema && stack[i + 1] === data) return true; // fixed point
      }
      stack.push(schema, data);
    }
    const unev = P.hasUnevaluated;
    if (unev) this._inv++;

    if (P.nodeBase !== null && P.nodeBase !== base) base = P.nodeBase;
    // Entering a schema resource extends the dynamic scope, whether evaluation
    // lands on the resource's root or on a subschema inside it: a reference
    // to first#/$defs/stuff still passes through resource `first`. The scope
    // is pushed in place and popped on the way out; evaluation is depth-first
    // and nothing retains the array.
    let scopePushed = false;
    if (dynScope[dynScope.length - 1] !== base) {
      dynScope.push(base);
      scopePushed = true;
    }

    let valid = true;
    // Annotations only matter if this node or an ancestor reads them. When
    // nobody does, in-place children get the discard sink too and `local`
    // stays unallocated.
    const collect = sink !== DISCARD || P.hasUnevaluated;
    const local = collect ? { props: null, items: null } : DISCARD;

    // Coercion first, before anything reads the value, as the reference does it.
    if (this.coerce !== false && P.hasType && (dataBits(data) & P.typeMask) === 0) data = this.ext.coerceAt(this, P, data, instancePath);

    // $ref / $dynamicRef: in-place applicators, annotations flow through
    if (P.ref !== null) {
      const { child, base: refBase } = this.resolveRefCached(P, base);
      if (child === undefined) {
        // Its verdict is unknown: failing in place is sound where a failure
        // can only reject. Under a keyword that can invert it the validation
        // ends as invalid, its error at the root: which walk meets the
        // reference first depends on earlier calls.
        if (this._inv > 0 && this._abort === null) this._abort = err('$ref', '', '#', { ref: P.ref }, `cannot resolve $ref ${P.ref}`);
        errors === NOERRORS || errors.push(err('$ref', instancePath, schemaPath + '/$ref', { ref: P.ref }, `cannot resolve $ref ${P.ref}`));
        valid = false;
      } else {
        const sub = collect ? { props: null, items: null } : DISCARD;
        if (!this.eval(child, data, refBase, dynScope, errors, instancePath, schemaPath, stack, sub)) valid = false;
        else if (collect) mergeAnnotations(local, sub);
      }
    }

    if (P.dynamicRef !== null) {
      // As written, for the errors: under v1 P.dynamicRef holds the fragment.
      const ref = P.schema.$dynamicRef;
      const initial = this.resolveDynamicRefCached(P, base);
      let node = initial.node;
      let refBase = initial.base;
      const fragment = initial.fragment;
      if (initial.byAnchor) {
        // Under 2020-12 the initial target must itself carry the matching
        // $dynamicAnchor before the dynamic scope is consulted (bookending);
        // otherwise the keyword behaves like $ref. v1 removes that
        // requirement, so the scope is searched whether or not the initial
        // target carries the anchor, and also when the reference does not
        // resolve on its own, which is the shape the suite uses: a
        // `$dynamicRef` in a resource that declares no anchor of that name.
        const initialDyn = this.state.dynamicAnchors.get(refBase);
        const bookended = node !== undefined && initialDyn && initialDyn.get(fragment) === node;
        if (bookended || !this.bookending) {
          // Outermost scope first: the first matching $dynamicAnchor
          // encountered while evaluating wins.
          for (const scopeBase of dynScope) {
            const dyn = this.state.dynamicAnchors.get(scopeBase);
            if (dyn && dyn.has(fragment)) {
              node = dyn.get(fragment);
              refBase = scopeBase;
              break;
            }
          }
        }
      }
      if (node === undefined) {
        if (this._inv > 0 && this._abort === null) this._abort = err('$dynamicRef', '', '#', { ref }, `cannot resolve $dynamicRef ${ref}`);
        errors === NOERRORS || errors.push(err('$dynamicRef', instancePath, schemaPath + '/$dynamicRef', { ref }, `cannot resolve $dynamicRef ${ref}`));
        valid = false;
      } else {
        const sub = collect ? { props: null, items: null } : DISCARD;
        if (!this.eval(this.node(node), data, refBase, dynScope, errors, instancePath, schemaPath, stack, sub)) valid = false;
        else if (collect) mergeAnnotations(local, sub);
      }
    }
    if (this.coerce !== false) data = this.here(instancePath, data);

    const bits = dataBits(data);

    // type / enum / const
    if (P.hasType && (bits & P.typeMask) === 0) {
      errors === NOERRORS || errors.push(err('type', instancePath, schemaPath + '/type', { type: shown(P).type }, `must be ${P.typeNames.join(', ')}`));
      valid = false;
    }
    if (P.enum !== null) {
      if (!enumMember(P, data)) {
        errors === NOERRORS || errors.push(err('enum', instancePath, schemaPath + '/enum', { allowedValues: shown(P).enum }, 'must be equal to one of the allowed values'));
        valid = false;
      }
    }
    if (P.hasConst && !deepEqual(P.const, data)) {
      errors === NOERRORS || errors.push(err('const', instancePath, schemaPath + '/const', { allowedValue: shown(P).const }, 'must be equal to constant'));
      valid = false;
    }

    // numbers
    if (P.hasNumber && typeof data === 'number') {
      if (P.minimum !== undefined && !(data >= P.minimum)) { errors === NOERRORS || errors.push(err('minimum', instancePath, schemaPath + '/minimum', { comparison: '>=', limit: P.minimum }, `must be >= ${P.minimum}`)); valid = false; }
      if (P.maximum !== undefined && !(data <= P.maximum)) { errors === NOERRORS || errors.push(err('maximum', instancePath, schemaPath + '/maximum', { comparison: '<=', limit: P.maximum }, `must be <= ${P.maximum}`)); valid = false; }
      if (P.exclusiveMinimum !== undefined && !(data > P.exclusiveMinimum)) { errors === NOERRORS || errors.push(err('exclusiveMinimum', instancePath, schemaPath + '/exclusiveMinimum', { comparison: '>', limit: P.exclusiveMinimum }, `must be > ${P.exclusiveMinimum}`)); valid = false; }
      if (P.exclusiveMaximum !== undefined && !(data < P.exclusiveMaximum)) { errors === NOERRORS || errors.push(err('exclusiveMaximum', instancePath, schemaPath + '/exclusiveMaximum', { comparison: '<', limit: P.exclusiveMaximum }, `must be < ${P.exclusiveMaximum}`)); valid = false; }
      if (P.multipleOf !== undefined && !P.multipleOfCheck(data)) { errors === NOERRORS || errors.push(err('multipleOf', instancePath, schemaPath + '/multipleOf', { multipleOf: P.multipleOf }, `must be multiple of ${P.multipleOf}`)); valid = false; }
      if (P.numFormatFn !== null && Number.isFinite(data) && !P.numFormatFn(data)) { errors === NOERRORS || errors.push(err('format', instancePath, schemaPath + '/format', { format: P.format }, `must match format "${P.format}"`)); valid = false; }
    }

    // strings
    if (P.hasString && bits === T_STRING) {
      if (P.minLength !== undefined && !cpAtLeast(data, P.minLength)) { errors === NOERRORS || errors.push(err('minLength', instancePath, schemaPath + '/minLength', { limit: P.minLength }, `must NOT have fewer than ${P.minLength} characters`)); valid = false; }
      if (P.maxLength !== undefined && !cpAtMost(data, P.maxLength)) { errors === NOERRORS || errors.push(err('maxLength', instancePath, schemaPath + '/maxLength', { limit: P.maxLength }, `must NOT have more than ${P.maxLength} characters`)); valid = false; }
      if (P.pattern !== null && !P.pattern.test(data)) { errors === NOERRORS || errors.push(err('pattern', instancePath, schemaPath + '/pattern', { pattern: P.patternSource }, `must match pattern "${P.patternSource}"`)); valid = false; }
      if (P.formatFn !== null && !P.formatFn(data)) { errors === NOERRORS || errors.push(err('format', instancePath, schemaPath + '/format', { format: P.format }, `must match format "${P.format}"`)); valid = false; }
    }

    // Custom keywords, where the plan compiler runs them: with the other
    // value-level checks (evalLeaf), before any subschema. Only evalLeaf ran
    // them, so on a node that was not a leaf this walk skipped them and
    // accepted what they reject; the plan compiler, which answered every call
    // until calls were tiered, hid it.
    if (P.hasCustom && !runCustom(P, data, bits, errors, instancePath, schemaPath, P.hasPost ? false : undefined)) valid = false;

    // arrays
    if (P.hasArray && bits === T_ARRAY) {
      if (P.minItems !== undefined && data.length < P.minItems) { errors === NOERRORS || errors.push(err('minItems', instancePath, schemaPath + '/minItems', { limit: P.minItems }, `must NOT have fewer than ${P.minItems} items`)); valid = false; }
      if (P.maxItems !== undefined && data.length > P.maxItems) { errors === NOERRORS || errors.push(err('maxItems', instancePath, schemaPath + '/maxItems', { limit: P.maxItems }, `must NOT have more than ${P.maxItems} items`)); valid = false; }
      if (P.uniqueItems) {
        const pair = duplicatePair(data);
        if (pair !== null) {
          const i = pair[0], j = pair[1];
          errors === NOERRORS || errors.push(err('uniqueItems', instancePath, schemaPath + '/uniqueItems', { i, j }, `must NOT have duplicate items (items ## ${j} and ${i} are identical)`));
          valid = false;
        }
      }
      const prefix = P.prefixItems;
      if (prefix !== null) {
        const n = Math.min(prefix.length, data.length);
        for (let i = 0; i < n; i++) {
          if (!this.eval(prefix[i], data[i], base, dynScope, errors, E ? instancePath + '/' + i : '', E ? schemaPath + '/prefixItems/' + i : '', stack, DISCARD)) valid = false;
          if (collect) { if (!local.items) local.items = new Set(); local.items.add(i); }
        }
      }
      if (P.items !== undefined) {
        const start = prefix !== null ? prefix.length : 0;
        for (let i = start; i < data.length; i++) {
          if (!this.eval(P.items, data[i], base, dynScope, errors, E ? instancePath + '/' + i : '', E ? schemaPath + '/items' : '', stack, DISCARD)) valid = false;
          if (collect) { if (!local.items) local.items = new Set(); local.items.add(i); }
        }
      }
      if (P.contains !== undefined) {
        const matched = [];
        const inv = P.maxContains !== undefined;
        this._inv += inv;
        for (let i = 0; i < data.length; i++) {
          const scratch = errors === NOERRORS || V ? NOERRORS : [];
          if (this.eval(P.contains, data[i], base, dynScope, scratch, E && !V ? instancePath + '/' + i : '', E && !V ? schemaPath + '/contains' : '', stack, DISCARD)) matched.push(i);
        }
        this._inv -= inv;
        const minC = P.minContains !== undefined ? P.minContains : 1;
        if (matched.length < minC) { errors === NOERRORS || errors.push(err('contains', instancePath, schemaPath + '/contains', { minContains: minC }, `must contain at least ${minC} valid item(s)`)); valid = false; }
        if (P.maxContains !== undefined && matched.length > P.maxContains) { errors === NOERRORS || errors.push(err('contains', instancePath, schemaPath + '/contains', { minContains: minC, maxContains: P.maxContains }, `must NOT contain more than ${P.maxContains} valid item(s)`)); valid = false; }
        if (collect && matched.length) {
          if (!local.items) local.items = new Set();
          for (const i of matched) local.items.add(i);
        }
      }
    }

    // objects. The object's own names, enumerable or not: a declared
    // property is read by name, as the generated code reads it, so one
    // hidden under its name is checked; patternProperties, propertyNames
    // and additionalProperties see the names for-in sees, as there too, and
    // minProperties and maxProperties count those.
    if (P.hasObject && bits === T_OBJECT) {
      const keys = Object.getOwnPropertyNames(data);
      let hidden = 0;
      if (P.minProperties !== undefined || P.maxProperties !== undefined) for (let k = 0; k < keys.length; k++) if (!propEnum.call(data, keys[k])) hidden++;
      if (P.required !== null) {
        const req = P.required;
        for (let i = 0; i < req.length; i++) {
          const key = req[i];
          if (!Object.hasOwn(data, key) || (((P.requiredUndef !== null && P.requiredUndef[i]) || (errors !== NOERRORS && P.requiredInProps !== null)) && data[key] === undefined)) { errors === NOERRORS || errors.push(err('required', instancePath, schemaPath + '/required', { missingProperty: key }, `must have required property '${key}'`)); valid = false; }
        }
      }
      if (P.minProperties !== undefined && keys.length - hidden < P.minProperties) { errors === NOERRORS || errors.push(err('minProperties', instancePath, schemaPath + '/minProperties', { limit: P.minProperties }, `must NOT have fewer than ${P.minProperties} properties`)); valid = false; }
      if (P.maxProperties !== undefined && keys.length - hidden > P.maxProperties) { errors === NOERRORS || errors.push(err('maxProperties', instancePath, schemaPath + '/maxProperties', { limit: P.maxProperties }, `must NOT have more than ${P.maxProperties} properties`)); valid = false; }
      if (P.dependentRequired !== null) {
        for (const [key, deps] of P.dependentRequired) {
          if (present(data, key)) {
            for (const dep of deps) {
              if (!present(data, dep)) { errors === NOERRORS || errors.push(err('required', instancePath, schemaPath + '/dependentRequired', { missingProperty: dep }, `must have required property '${dep}'`)); valid = false; }
            }
          }
        }
      }
      if (P.propertyNames !== undefined) {
        for (const key of keys) {
          if (!propEnum.call(data, key)) continue;
          if (!this.eval(P.propertyNames, key, base, dynScope, errors, instancePath, E ? schemaPath + '/propertyNames' : '', stack, DISCARD)) valid = false;
        }
      }
      const props = P.properties;
      const patterns = P.patternProperties;
      for (let k = 0; k < keys.length; k++) {
        const key = keys[k];
        let evaluated = false;
        const prop = props !== null ? props.get(key) : undefined;
        const seen = prop !== undefined && patterns === null && P.additionalProperties === undefined || propEnum.call(data, key);
        if (prop !== undefined) {
          // A declared property whose value is undefined is not checked, as the
          // generated code does not check it: no JSON document carries one, and
          // serialized the key is not there. Required, it is missing (see
          // requiredInProps).
          const value = data[key];
          if (value !== undefined) {
            if (!this.eval(prop.node, value, base, dynScope, errors, E ? instancePath + '/' + prop.ek : '', E ? schemaPath + '/properties/' + prop.ek : '', stack, DISCARD)) valid = false;
          // Collecting errors, the required check above has reported it, in
          // its place among the other missing names (it came after them here,
          // where generated code reports the names in the order `required`
          // lists them).
          } else if (P.requiredInProps !== null && P.requiredInProps.includes(key)) valid = false;
          evaluated = true;
        }
        if (patterns !== null && seen) {
          for (let pi = 0; pi < patterns.length; pi++) {
            const pp = patterns[pi];
            if (pp.re.test(key)) {
              if (!this.eval(pp.node, data[key], base, dynScope, errors, E ? instancePath + '/' + escapePointer(key) : '', E ? schemaPath + '/patternProperties/' + escapePointer(pp.src) : '', stack, DISCARD)) valid = false;
              evaluated = true;
            }
          }
        }
        if (!evaluated && seen && P.additionalProperties !== undefined) {
          // `additionalProperties: false` keeps its own keyword and names the
          // property it turned away. Running it as a plain false subschema
          // reported `not` at the key's path, which drops both.
          if (P.additionalProperties === false) {
            valid = false;
            errors === NOERRORS || errors.push(err('additionalProperties', instancePath, schemaPath + '/additionalProperties', { additionalProperty: key }, 'must NOT have additional properties'));
          } else if (!this.eval(P.additionalProperties, data[key], base, dynScope, errors, E ? instancePath + '/' + escapePointer(key) : '', E ? schemaPath + '/additionalProperties' : '', stack, DISCARD)) valid = false;
          evaluated = true;
        }
        if (evaluated && collect) {
          if (!local.props) local.props = new Set();
          local.props.add(key);
        }
      }
      if (P.dependentSchemas !== null) {
        for (const [key, dep] of P.dependentSchemas) {
          if (present(data, key)) {
            const sub = collect ? { props: null, items: null } : DISCARD;
            if (!this.eval(dep, data, base, dynScope, errors, instancePath, E ? schemaPath + '/dependentSchemas/' + escapePointer(key) : '', stack, sub)) valid = false;
            else if (collect) mergeAnnotations(local, sub);
          }
        }
      }
      // propertyDependencies: like dependentSchemas but keyed on the property's
      // value rather than its presence. Only string values can match, since the
      // inner keys are object keys. Equivalent to
      // `if: { properties: { p: { const: v } }, required: [p] }, then: <schema>`.
      if (P.propertyDependencies !== null) {
        for (const [key, choices] of P.propertyDependencies) {
          if (!Object.hasOwn(data, key)) continue;
          const value = data[key];
          if (typeof value !== 'string') continue;
          const choice = choices.get(value);
          if (choice === undefined) continue;
          const sub = collect ? { props: null, items: null } : DISCARD;
          const branchPath = schemaPath + '/propertyDependencies/' + escapePointer(key) + '/' + escapePointer(value);
          if (!this.eval(choice, data, base, dynScope, errors, instancePath, branchPath, stack, sub)) valid = false;
          else if (collect) mergeAnnotations(local, sub);
        }
      }
    }

    // in-place applicators
    if (P.hasApplicators) {
      if (P.allOf !== null) {
        for (let i = 0; i < P.allOf.length; i++) {
          const sub = collect ? { props: null, items: null } : DISCARD;
          if (!this.eval(P.allOf[i], data, base, dynScope, errors, instancePath, E ? schemaPath + '/allOf/' + i : '', stack, sub)) valid = false;
          else if (collect) mergeAnnotations(local, sub);
          if (this.coerce !== false) data = this.here(instancePath, data);
        }
      }
      if (P.macros !== null) {
        for (let i = 0; i < P.macros.length; i++) {
          const m = P.macros[i];
          const sp = schemaPath + '/' + m.keyword;
          const sub = collect ? { props: null, items: null } : DISCARD;
          if (!this.eval(m.node, data, base, dynScope, errors, instancePath, sp, stack, sub)) {
            valid = false;
            errors === NOERRORS || errors.push(err(m.keyword, instancePath, sp, { keyword: m.keyword }, `must pass "${m.keyword}" keyword validation`));
          } else if (collect) mergeAnnotations(local, sub);
        }
      }
      let pre = false;
      if (P.anyOf !== null && V && P.bva > -4) {
        for (let i = 0; i < P.anyOf.length; i++) {
          const sub = collect ? { props: null, items: null } : DISCARD;
          if (this.eval(P.anyOf[i], data, base, dynScope, NOERRORS, '', '', stack, sub)) {
            pre = true;
            if (!collect) break;
            mergeAnnotations(local, sub);
          }
        }
        P.bva = pre ? 0 : P.bva - 1;
      }
      if (P.anyOf !== null && !pre) {
        let any = false;
        const scratch = errors === NOERRORS ? NOERRORS : [];
        // Per-branch errors, taken as a slice of the shared scratch rather than
        // an array each, so a branch that passes costs nothing extra.
        const branches = errors === NOERRORS ? null : [];
        for (let i = 0; i < P.anyOf.length; i++) {
          const sub = collect ? { props: null, items: null } : DISCARD;
          const mark = branches === null ? 0 : scratch.length;
          const ok = this.eval(P.anyOf[i], data, base, dynScope, scratch, instancePath, E ? schemaPath + '/anyOf/' + i : '', stack, sub);
          if (branches !== null) branches.push({ valid: ok, errors: scratch.slice(mark), title: branchTitle(P.anyOf[i]) });
          if (ok) {
            any = true;
            if (collect) mergeAnnotations(local, sub);
          }
          // The branches after the first that passes are not tried: coercing,
          // as the reference does not try them (each could coerce the value),
          // and otherwise when nothing reads their annotations, since the
          // verdict is settled.
          if (this.coerce !== false) data = this.here(instancePath, data);
          if (ok && !collect) break;
        }
        if (any) P.bva = 0;
        if (!any) {
          if (branches !== null) {
            const collapsed = collapseBranches({ keyword: 'anyOf', branchResults: branches, parentPath: instancePath, parentSchemaPath: schemaPath + '/anyOf' });
            if (collapsed !== null && this.dataContext) keepBranches(collapsed, branches);
            if (collapsed !== null) errors.push(collapsed);
          }
          valid = false;
        }
      }
      if (P.oneOf !== null && this.discriminator && this.ext.isDiscriminated(schema)) {
        if (bits === T_OBJECT && !this.ext.discriminate(this, P, data, base, dynScope, errors, instancePath, schemaPath, stack, collect ? local : DISCARD)) valid = false;
      } else if (P.oneOf !== null && V && P.bvo > -4 && ((P.bvo = this.oneOfOnce(P, data, base, dynScope, stack, collect, local) ? 0 : P.bvo - 1) === 0)) {
        // One branch passed: nothing to report, its annotations are merged.
      } else if (P.oneOf !== null) {
        let count = 0;
        let winner = null;
        const scratch = errors === NOERRORS ? NOERRORS : [];
        // Per-branch results, so a failing oneOf collapses to the branch that
        // came closest instead of every branch's complaints at once.
        const branches = errors === NOERRORS ? null : [];
        this._inv++;
        for (let i = 0; i < P.oneOf.length; i++) {
          const sub = collect ? { props: null, items: null } : DISCARD;
          const mark = branches === null ? 0 : scratch.length;
          const ok = this.eval(P.oneOf[i], data, base, dynScope, scratch, instancePath, E ? schemaPath + '/oneOf/' + i : '', stack, sub);
          if (this.coerce !== false) data = this.here(instancePath, data);
          if (branches !== null) branches.push({ valid: ok, errors: scratch.slice(mark), title: branchTitle(P.oneOf[i]) });
          if (ok) {
            count++;
            winner = sub;
          }
        }
        this._inv--;
        if (count === 1) { if (collect) mergeAnnotations(local, winner); P.bvo = 0; }
        else {
          if (branches !== null) {
            const collapsed = collapseBranches({ keyword: 'oneOf', branchResults: branches, parentPath: instancePath, parentSchemaPath: schemaPath + '/oneOf' });
            if (collapsed !== null && this.dataContext) keepBranches(collapsed, branches);
            if (collapsed !== null) errors.push(collapsed);
          }
          valid = false;
        }
      }
      if (P.not !== undefined) {
        const scratch = errors === NOERRORS || V ? NOERRORS : [];
        this._inv++;
        const no = this.eval(P.not, data, base, dynScope, scratch, instancePath, E && !V ? schemaPath + '/not' : '', stack, DISCARD);
        this._inv--;
        if (no) {
          errors === NOERRORS || errors.push(err('not', instancePath, schemaPath + '/not', {}, 'must NOT be valid'));
          valid = false;
        }
        if (this.coerce !== false) data = this.here(instancePath, data);
      }
      if (P.if !== undefined) {
        const ifSub = collect ? { props: null, items: null } : DISCARD;
        const ifScratch = errors === NOERRORS || V ? NOERRORS : [];
        this._inv++;
        const ifOk = this.eval(P.if, data, base, dynScope, ifScratch, instancePath, E && !V ? schemaPath + '/if' : '', stack, ifSub);
        this._inv--;
        if (this.coerce !== false) data = this.here(instancePath, data);
        if (ifOk) {
          if (collect) mergeAnnotations(local, ifSub);
          if (P.then !== undefined) {
            const sub = collect ? { props: null, items: null } : DISCARD;
            if (!this.eval(P.then, data, base, dynScope, errors, instancePath, E ? schemaPath + '/then' : '', stack, sub)) valid = false;
            else if (collect) mergeAnnotations(local, sub);
          }
        } else if (P.else !== undefined) {
          const sub = collect ? { props: null, items: null } : DISCARD;
          if (!this.eval(P.else, data, base, dynScope, errors, instancePath, E ? schemaPath + '/else' : '', stack, sub)) valid = false;
          else if (collect) mergeAnnotations(local, sub);
        }
      }
    }

    // unevaluated*: run last, against annotations from everything above
    if (P.hasUnevaluated) {
      if (P.unevaluatedProperties !== undefined && bits === T_OBJECT) {
        for (const key of Object.keys(data)) {
          if (local.props && local.props.has(key)) continue;
          if (P.unevaluatedPropertiesFalse) {
            // The name is what is wrong, so the error names it and sits on the
            // object holding it. Descending instead reported a false boolean
            // schema at the member's own path, which says nothing about which
            // key was unexpected and left `params` empty.
            valid = false;
            errors === NOERRORS || errors.push(err('unevaluatedProperties', instancePath, schemaPath + '/unevaluatedProperties', { unevaluatedProperty: key }, 'must NOT have unevaluated properties'));
          } else if (!this.eval(P.unevaluatedProperties, data[key], base, dynScope, errors, E ? instancePath + '/' + escapePointer(key) : '', E ? schemaPath + '/unevaluatedProperties' : '', stack, DISCARD)) valid = false;
          if (!local.props) local.props = new Set();
          local.props.add(key);
        }
      }
      if (P.unevaluatedItems !== undefined && bits === T_ARRAY) {
        for (let i = 0; i < data.length; i++) {
          if (local.items && local.items.has(i)) continue;
          if (P.unevaluatedItemsFalse) {
            // One error for the array, not one per trailing element: what the
            // array got wrong is its length past the last evaluated position.
            valid = false;
            errors === NOERRORS || errors.push(err('unevaluatedItems', instancePath, schemaPath + '/unevaluatedItems', { limit: i }, 'must NOT have more than ' + i + ' items'));
            break;
          }
          if (!this.eval(P.unevaluatedItems, data[i], base, dynScope, errors, E ? instancePath + '/' + i : '', E ? schemaPath + '/unevaluatedItems' : '', stack, DISCARD)) valid = false;
          if (!local.items) local.items = new Set();
          local.items.add(i);
        }
      }
    }

    if (P.hasPost) {
      if (this.dataContext) data = this.here(instancePath, data);
      if (!runCustom(P, data, dataBits(data), errors, instancePath, schemaPath, true)) valid = false;
    }

    if (scopePushed) dynScope.pop();
    if (tracked) stack.length -= 2;
    if (unev) this._inv--;
    if (valid && collect && sink !== DISCARD) mergeAnnotations(sink, local);
    return valid;
  }
}

// One branch title, for the collapsed anyOf/oneOf error. The compiled node
// keeps the schema it came from, which is where a `title` lives.
function branchTitle (node) {
  return node && node.schema && typeof node.schema.title === 'string' ? node.schema.title : '';
}

function escapePointer(s) {
  if (typeof s !== 'string') s = String(s);
  // Keys almost never contain `~` or `/`; skip the two regex passes when so.
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c === 0x7e || c === 0x2f) return s.replace(/~/g, '~0').replace(/\//g, '~1');
  }
  return s;
}

function err(keyword, instancePath, schemaPath, params, message) {
  return { keyword, instancePath, schemaPath, params, message };
}

// The plan compiler (closure trees for the verdict and for errors) is wired in
// by lib/interpreter.js. This file works without it, walking the plans
// directly with the same answers, so the error runtime compiled modules share
// (lib/error-runtime-entry.js) can carry the interpreter without it.
//
// It is loaded and run only for a schema that has been used often (TIER
// calls): building the closure tree for a whole schema costs about as much as
// a few thousand plain walks, measured on SchemaStore schemas, so a page or a
// short-lived worker that checks a handful of documents never pays for it, or
// for parsing its source.
const TIER = 1000;
let loadPlanCompiler = null;
let compileInterpreter = null;
// True while a plan compiler is being loaded and none is set yet.
let planPending = false;
function setPlanCompiler(load, pending) {
  loadPlanCompiler = load;
  compileInterpreter = null;
  planPending = load === null && pending === true;
}
function planCompiler() {
  if (compileInterpreter === null && loadPlanCompiler !== null) {
    compileInterpreter = loadPlanCompiler()({
      Plan, NOERRORS, err, evalLeaf, evalLeafV, runCustomV, dataBits, escapePointer,
      deepEqual, enumMember, allDistinct, cpAtLeast, cpAtMost,
      T_STRING, T_NUMBER, T_INTEGER, T_BOOLEAN, T_NULL, T_ARRAY, T_OBJECT, resolveRef, splitFragment,
    }).compileInterpreter;
  }
  return compileInterpreter;
}

let installCompat = null;
let compatInstalled = null;
function setCompat(install) {
  // esm.sh hands over a module of one function as { default: fn }.
  installCompat = typeof install === 'function' ? install : install && install.default;
  compatInstalled = null;
}
function compatExt() {
  if (compatInstalled === null) {
    if (installCompat === null) throw new Error('coercion where each type is checked and the discriminator are installed by ata-validator/compat');
    compatInstalled = installCompat({ NOERRORS, DISCARD, err, mergeAnnotations, dataCtx });
  }
  return compatInstalled;
}

function createInterpreter(schema, options) {
  return new Interpreter(schema, options);
}

module.exports = { createInterpreter };
// For tests/test_v1_dynamic_ref.js.
Object.defineProperty(module.exports, '_dynamicRefUri', { value: dynamicRefUri, enumerable: false });
module.exports._compilePattern = compilePattern;
Object.defineProperty(module.exports, '_setPlanCompiler', { value: setPlanCompiler, enumerable: false });
Object.defineProperty(module.exports, '_setCompat', { value: setCompat, enumerable: false });
// The resolver, for the code generator: it resolves references at compile
// time the way this engine does at run time (normalizeRefs in js-compiler).
Object.defineProperty(module.exports, '_refInternals', {
  value: { indexSchemas, resolveRef, targetsOf, walkPointer, splitFragment, resolveUri, FALLBACK_BASE },
  enumerable: false,
});
// Read by tests/test_custom_keyword_codegen.js, for the type bits.
Object.defineProperty(module.exports, '_planInternals', {
  value: { Plan, deepEqual, cpAtLeast, cpAtMost, dataBits, typeBit, T_STRING, T_NUMBER, T_INTEGER, T_BOOLEAN, T_NULL, T_OBJECT, T_ARRAY, T_ANY },
  enumerable: false,
});
