'use strict';

// One walk of a schema, answering in a single integer the questions that are
// currently answered by doing work and looking at the result.
//
// `_normalizeCallerSchema` decides whether a schema needs normalizing by
// serializing it, cloning it, normalizing the clone and serializing again to
// compare. Two serializations and a deep copy, on every schema, to find out
// that a modern schema needs nothing. The questions the normalizers actually
// ask are all of the form "does this key appear anywhere in the tree", and one
// traversal answers all of them at once. Daniel Lemire's rule from the C++
// side, a layer up: do not do the work to find out whether the work is needed.
//
// The walk deliberately descends through **every** object-valued key, not the
// list of subschema keywords the normalizers recurse through. That makes it a
// superset of what they visit, so it can report work where there is none, but
// never miss work there is. A false positive costs one clone. A false negative
// would hand an un-normalized schema to the engines, which is the silent
// acceptance this codebase treats as its worst failure. `tests/test_schema_scan.js`
// pins the direction of that error against the whole suite.

// One bit per question. Kept small and explicit; a schema which trips none of
// them scans to 0 and can skip normalization entirely.
const NULLABLE = 1 << 0;         // `nullable`, which normalizeNullable folds into `type`
const REF_SIBLINGS = 1 << 1;     // a draft-07 `$ref` carrying keywords which are ignored
const ANCHOR_ID = 1 << 2;        // a fragment-only `$id`, which is an anchor in draft-07
const DEFINITIONS = 1 << 3;      // `definitions`, renamed to `$defs`
const DEPENDENCIES = 1 << 4;     // `dependencies`, split into two keywords
const TUPLE_ITEMS = 1 << 5;      // array-valued `items`, split into `prefixItems`
const EXCLUSIVE_BOOL = 1 << 6;   // draft-04's boolean `exclusiveMinimum`/`exclusiveMaximum`
const ENCODED_REF = 1 << 7;      // a fragment `$ref` holding a percent escape, decoded by normalizeNullable's walk
// A value JSON.stringify writes as null: NaN, Infinity, and in an array
// undefined, a hole or a function. The compile cache keys schemas by their
// text, so such a schema gets a key of its own (compileCacheKey).
const UNFAITHFUL = 1 << 8;
// A schema keyword that listing the node does not find.
const HIDDEN = 1 << 9;
const RESERVED = new Set(['$id', '$schema', '$ref', '$defs', '$anchor', '$dynamicRef', '$dynamicAnchor', '$vocabulary', '$comment', 'definitions', 'type', 'enum', 'const', 'properties', 'patternProperties', 'additionalProperties', 'required', 'items', 'prefixItems', 'additionalItems', 'contains', 'allOf', 'anyOf', 'oneOf', 'not', 'if', 'then', 'else', 'format', 'pattern', 'unevaluatedProperties', 'unevaluatedItems', 'dependentSchemas', 'dependentRequired', 'dependencies', 'propertyNames', 'propertyDependencies', 'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'multipleOf', 'minLength', 'maxLength', 'minItems', 'maxItems', 'uniqueItems', 'minContains', 'maxContains', 'minProperties', 'maxProperties']);

// What a key's value is, for `assertFormat: false` (cloneSchema below): 2 a map of names that holds schemas, 0 data, which
// keeps a `format` of its own. A key not listed may hold a schema. Every
// custom keyword registered in the process is data: its value is the
// caller's parameters, and a `format` among them is not the keyword.
const KIND = new Map();
for (const n of ['properties', 'patternProperties', '$defs', 'definitions', 'dependentSchemas', 'dependentRequired', 'dependencies', 'propertyDependencies']) KIND.set(n, 2);
for (const n of ['enum', 'const', 'default', 'examples']) KIND.set(n, 0);

// The keywords of a schema node that Object.keys leaves out: own ones that are
// not enumerable, and those a class or another prototype gives. A name
// Object.prototype has is no keyword of the node's. `count`: how many names
// Object.keys gave. Asked of every node of a schema once (lib/schema-scan.js),
// so a plain object with nothing hidden is answered by the first test, and one
// with hidden names of another kind (a schema builder's marks) by its own names.
const KEYS = new Set([...RESERVED, '$recursiveRef', '$recursiveAnchor', 'nullable', 'id', 'default', 'errorMessage']);
function unlisted(node, count) {
  const names = Object.getOwnPropertyNames(node), p = Object.getPrototypeOf(node), O = Object.prototype;
  const plain = p === O || p === null;
  return plain && names.length === count ? [] : (plain ? names : [...KEYS]).filter((k) => !O.propertyIsEnumerable.call(node, k) && KEYS.has(k) && k in node && !(k in O));
}

// Deep-clone a value, copying own symbol keys by reference at every level.
// Arrays and plain objects are cloned recursively; primitives, RegExp,
// functions, and other non-plain values are returned as-is. Symbol values
// (e.g. refinement lists, OPTIONAL markers) are owned by the caller's builder
// and sharing them is correct — they are never mutated by normalization.
function cloneSchema(v, off) {
  if (v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) {
    const a = new Array(v.length);
    for (let i = 0; i < v.length; i++) a[i] = cloneSchema(v[i], off);
    return a;
  }
  // Only clone plain objects (skip RegExp, Date, etc.).
  const proto = Object.getPrototypeOf(v);
  const keys = Object.keys(v);
  if (off & 1) keys.push(...unlisted(v, keys.length));
  if (proto !== Object.prototype && proto !== null && (!off || keys.length === 0)) return v;
  // An object literal, filled by assignment: building it without a prototype
  // and setting one at the end left every copy in V8's slow dictionary mode,
  // which made the copy and every walk over it slower. A key that
  // Object.prototype also carries needs defineProperty to stay an own
  // property: `__proto__` would set the prototype, and an assignment to a
  // name Object.prototype holds read-only (all of them, once it is frozen)
  // does nothing, which dropped that subschema from the copy.
  const out = {};
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    // `off`: 1 or 3 where a schema may be, so a keyword listing does not give
    // is copied too, and with 1 (assertFormat: false) a string `format` is
    // left out; 2 or 4 in a map of names; 0 in data, copied whole.
    if (off === 1 && k === 'format' && typeof v[k] === 'string') continue;
    const c = cloneSchema(v[k], off & 1 ? KIND.has(k) ? KIND.get(k) && off + 1 : off : off && off - 1);
    if (k in Object.prototype) Object.defineProperty(out, k, { value: c, writable: true, enumerable: true, configurable: true });
    else out[k] = c;
  }
  // With the symbols goes a hidden name that is no keyword, as it is: a
  // pointer can name it.
  const own = off && new Set(keys);
  for (const k of off ? Reflect.ownKeys(v).filter((k) => !own.has(k)) : Object.getOwnPropertySymbols(v)) Object.defineProperty(out, k, Object.getOwnPropertyDescriptor(v, k));
  return out;
}



// Questions compat asks of a schema it is about to compile, read on the same
// walk so that a document is not walked again for them. compat sets the keys
// and their bits (setExtraKeys); without compat the walk reads none.
let EXTRA = null;

// Everything only draft-07 normalization acts on. A schema of another dialect
// can carry these without them meaning anything, so they are read together
// with whether the document is draft-07 at all.
const DRAFT7_WORK = REF_SIBLINGS | ANCHOR_ID | DEFINITIONS | DEPENDENCIES | TUPLE_ITEMS;

// Copied from the normalizer rather than shared, so that a change there which
// forgets this file shows up as a differential test failure rather than as a
// silently wider scan. The test asserts the two agree.
const REF_SIBLINGS_KEPT = new Set([
  '$ref', '$defs', 'definitions', '$schema', '$comment',
  'title', 'description', 'examples', 'default', 'readOnly', 'writeOnly',
]);
const ANCHOR_ID_RE = /^#[A-Za-z][A-Za-z0-9_.:-]*$/;
// The walk without a record of seen nodes stops past these and starts again
// with one. Deeper than any schema in the suite or SchemaStore; a node count
// a shared subtree reached many times over would pass long before a tree did.
const FAST_DEPTH = 512, FAST_NODES = 200000;
const BAIL = {};

// The answer depends only on the object, so it is remembered against it. A
// server building one validator per route over a shared registry hands the
// same registry objects to every one of them: fifty routes over twenty shared
// schemas scanned those twenty a thousand times. Identity caching is what
// `_identityCache` already does for whole compiled validators.
//
// This assumes a schema is not mutated after being handed to a Validator,
// which is already true of everything else here: the compile cache, the
// identity cache and the schema map would all be stale too.
let CACHE = new WeakMap();

function scan(schema) {
  if (typeof schema !== 'object' || schema === null) return 0;
  const hit = CACHE.get(schema);
  if (hit !== undefined) return hit;

  let bits = 0;
  // The first walk keeps no record of the nodes it has seen: the answer is
  // an OR of bits, so a node met twice adds nothing, and a schema written as
  // JSON or as object literals is a tree that meets each node once. The set
  // was a third of the scan. A schema that shares or contains its own nodes
  // runs out of the walk's depth or node budget, and is walked again with
  // the set, as every schema was before.
  let seen = null, budget = FAST_NODES, depth = 0;

  const walk = (node) => {
    if (seen === null) {
      if (--budget < 0 || ++depth > FAST_DEPTH) throw BAIL;
    }
    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i++) {
        const e = node[i];
        if (typeof e === 'object' && e !== null) walk(e);
        else if (e === undefined || (typeof e === 'number' && e - e !== 0) || typeof e === 'function' || typeof e === 'symbol') bits |= UNFAITHFUL;
      }
      depth--;
      return;
    }
    if (seen !== null) {
      if (seen.has(node)) return;
      seen.add(node);
    }

    // `Object.keys` rather than `for...in`: the prototype chain has nothing
    // to contribute here, and walking it is the slower path in V8.
    const keys = Object.keys(node);
    const more = unlisted(node, keys.length);
    if (more.length > 0) { bits |= HIDDEN; keys.push(...more); }
    // One pass over the node's own names answers every question, each value
    // read once and walked from the same read. The questions were asked by
    // name, ten reads a node that missed on an object of yet another shape:
    // the scan was 17% of a small schema's compile and first check. A node
    // with another prototype is also asked by name, as before, so a keyword
    // it inherits is still seen.
    let defs = false, definitions = false, ref;
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      const v = node[k];
      switch (k) {
        case 'nullable': bits |= NULLABLE; break;
        case 'definitions': if (v !== undefined) definitions = true; break;
        case '$defs': if (v !== undefined) defs = true; break;
        case 'dependencies': if (v !== undefined) bits |= DEPENDENCIES; break;
        case 'items': if (Array.isArray(v)) bits |= TUPLE_ITEMS; break;
        case 'exclusiveMinimum': case 'exclusiveMaximum': if (typeof v === 'boolean') bits |= EXCLUSIVE_BOOL; break;
        case '$id': if (typeof v === 'string' && ANCHOR_ID_RE.test(v)) bits |= ANCHOR_ID; break;
        case '$ref': ref = v; break;
      }
      // Every key, not just the subschema keywords, so this cannot miss a
      // place the normalizers would reach.
      if (EXTRA !== null) {
        const b = EXTRA.get(k);
        if (b !== undefined) bits |= b;
      }
      if (typeof v === 'object' && v !== null) walk(v);
      else if (typeof v === 'number' && v - v !== 0) bits |= UNFAITHFUL;
    }
    if (definitions && !defs) bits |= DEFINITIONS;
    if (typeof ref === 'string') {
      if (ref[0] === '#' && ref.includes('%')) bits |= ENCODED_REF;
      for (let i = 0; i < keys.length; i++) {
        if (!REF_SIBLINGS_KEPT.has(keys[i])) { bits |= REF_SIBLINGS; break; }
      }
    }
    depth--;
  };

  try {
    walk(schema);
  } catch (e) {
    if (e !== BAIL) throw e;
    bits = 0;
    seen = new Set();
    walk(schema);
  }
  CACHE.set(schema, bits);
  return bits;
}

// Would normalization change this schema? `isDraft7` says whether the draft-07
// rules apply at all, which the caller already knows.
function needsNormalization(schema, isDraft7) {
  const bits = scan(schema);
  // The boolean form of the exclusive bounds is draft-04's, and it is
  // unambiguous wherever it appears: no later dialect gives a boolean any
  // meaning there. Percent-encoded fragments mean the same in every dialect
  // too. A fragment-only `$id` is folded into `$anchor` in every dialect, by
  // the walk that folds `nullable`. None is gated on the declared dialect.
  if (bits & (NULLABLE | EXCLUSIVE_BOOL | ENCODED_REF | ANCHOR_ID)) return true;
  return isDraft7 ? (bits & DRAFT7_WORK) !== 0 : false;
}

module.exports = {
  scan,
  needsNormalization,
  NULLABLE,
  REF_SIBLINGS,
  ANCHOR_ID,
  DEFINITIONS,
  DEPENDENCIES,
  TUPLE_ITEMS,
  EXCLUSIVE_BOOL,
  ENCODED_REF,
  UNFAITHFUL,
  HIDDEN,
  DRAFT7_WORK,
  RESERVED, KEYS, KIND, unlisted, cloneSchema,
};

// A schema scanned before the keys were set is scanned again: what was
// remembered for it does not answer the new questions.
function setExtraKeys(map) {
  EXTRA = map;
  CACHE = new WeakMap();
}
Object.defineProperty(module.exports, '_setExtraKeys', { value: setExtraKeys, enumerable: false });
