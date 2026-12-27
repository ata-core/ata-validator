'use strict';

// Tier 0 fast path: shared parametric validator for simple schemas.
// All tier-0 Validators run the same verdict function;
// the per-instance difference is the plan object.
// V8 sees one function with monomorphic hidden classes and JIT-compiles it once.

const T_STRING = 1;
const T_NUMBER = 2;
const T_INTEGER = 4;
const T_BOOLEAN = 8;
const TYPE_MASK = { string: T_STRING, number: T_NUMBER, integer: T_INTEGER, boolean: T_BOOLEAN };

// Count Unicode code points, not UTF-16 code units.
// JSON Schema spec: minLength/maxLength count characters (RFC 8259 = code points).
// Fast path: scan for surrogates first, skip slow iteration for ASCII-only strings.
function codePointLength(s) {
  const len = s.length;
  for (let i = 0; i < len; i++) {
    if (((s.charCodeAt(i) - 0xD800) >>> 0) < 0x400) {
      let c = i; for (let j = i; j < len; j++) { if (((s.charCodeAt(j) - 0xD800) >>> 0) < 0x400 && j + 1 < len && ((s.charCodeAt(j + 1) - 0xDC00) >>> 0) < 0x400) j++; c++ } return c;
    }
  }
  return len;
}

// Numeric constraint flags, packed into constraint.numFlags.
// Using bit flags means the validator does a cheap bitwise-and instead of
// five Number.isNaN() calls per numeric property when only one bound is set.
const F_MIN = 1;
const F_MAX = 2;
const F_EXCL_MIN = 4;
const F_EXCL_MAX = 8;
const F_MULT = 16;

// Build a constraint tuple for one primitive-typed property.
// All fields have the same layout so every constraint shares one hidden class.
// Names found on Object.prototype. For these a read of data[key] finds the
// inherited value on every ordinary object, so presence is asked of the object
// itself; see ownKeyExpr in js-compiler.js.
const PROTO_NAMES = new Set([...Object.getOwnPropertyNames(Object.prototype), '__proto__']);
const _hop = Object.prototype.hasOwnProperty;

// lib/formats.js formatFor, loaded on the first format and held.
let formatFor = null;
// lib/multiple-of.js, loaded on the first multipleOf.
let multiple = null;
const NO_MUL = { M: 0, P: 0, C: 0, B: 0 };

function primConstraint(key, propSchema, userFormats, v1, own) {
  const t = propSchema.type;
  const hasEnum = Array.isArray(propSchema.enum);
  const hasConst = propSchema.const !== undefined;
  let numFlags = 0;
  if (typeof propSchema.minimum === 'number') numFlags |= F_MIN;
  if (typeof propSchema.maximum === 'number') numFlags |= F_MAX;
  if (typeof propSchema.exclusiveMinimum === 'number') numFlags |= F_EXCL_MIN;
  if (typeof propSchema.exclusiveMaximum === 'number') numFlags |= F_EXCL_MAX;
  if (typeof propSchema.multipleOf === 'number') numFlags |= F_MULT;
  const mul = (numFlags & F_MULT) !== 0 ? (multiple || (multiple = require('./multiple-of'))).split(propSchema.multipleOf) : NO_MUL;
  return {
    key,
    protoName: own || PROTO_NAMES.has(key),
    typeMask: TYPE_MASK[t] | 0,
    numFlags,
    hasEnum,
    hasConst,
    // Without NaN: a Set finds it in itself, and no other engine calls NaN
    // equal to anything (lib/interpreter-core.js enumPrims).
    enumSet: hasEnum ? new Set(propSchema.enum.filter((x) => x === x)) : null,
    constVal: hasConst ? propSchema.const : undefined,
    // null is "no bound": -1 is one a schema can hold (maxLength: -1 refuses
    // every string), and as the marker it let every string through.
    minLen: typeof propSchema.minLength === 'number' ? propSchema.minLength : null,
    maxLen: typeof propSchema.maxLength === 'number' ? propSchema.maxLength : null,
    min: typeof propSchema.minimum === 'number' ? propSchema.minimum : 0,
    max: typeof propSchema.maximum === 'number' ? propSchema.maximum : 0,
    exclMin: typeof propSchema.exclusiveMinimum === 'number' ? propSchema.exclusiveMinimum : 0,
    exclMax: typeof propSchema.exclusiveMaximum === 'number' ? propSchema.exclusiveMaximum : 0,
    multipleOf: typeof propSchema.multipleOf === 'number' ? propSchema.multipleOf : 0,
    mulM: mul.M, mulP: mul.P, mulC: mul.C, mulB: mul.B,
    // No format, no lib/formats.js: a schema without one does not load it.
    formatFn: propSchema.type === 'string' && propSchema.format !== undefined ? (formatFor || (formatFor = require('./formats').formatFor))(propSchema.format, userFormats, v1) : null,
  };
}

// `v1`: the dialect is v1, whose `time` differs. `own`: every value read is
// asked of the object itself (engine: 'interpreter'), so that a Proxy which
// answers for a name it does not own is refused.
function buildTier0Plan(schema, userFormats, v1, own) {
  if (schema.type !== 'object') {
    return {
      isPrimitive: true,
      constraints: [primConstraint('__root__', schema, userFormats, v1)],
      requiredMask: 0,
      additionalAllowed: true,
      knownKeys: null,
    };
  }
  const props = schema.properties || {};
  const keys = Object.keys(props);
  const required = schema.required ? new Set(schema.required) : null;
  const constraints = new Array(keys.length);
  const knownKeys = new Map();
  let requiredMask = 0;
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    constraints[i] = primConstraint(k, props[k], userFormats, v1, own);
    knownKeys.set(k, i);
    if (required && required.has(k)) requiredMask |= (1 << i);
  }
  return {
    isPrimitive: false,
    constraints,
    requiredMask,
    additionalAllowed: schema.additionalProperties !== false,
    knownKeys,
  };
}

// multipleOf by the pair of numbers the constraint holds (split in
// lib/multiple-of.js, which says why the test is exact): one function for
// every divisor, because a closure for each, called from the shared sites
// below, ran 1.2 to 1.3 times as long once several schemas reached them.
function multipleOk(c, v) {
  return Math.abs(v) <= c.mulB ? (v * c.mulC + 6755399441055744 - 6755399441055744) * c.mulM / c.mulP === v : multiple.mok(v, c.multipleOf);
}

// checkPrimitive stays exported for Tier 1 reuse.
function checkPrimitive(c, v) {
  const m = c.typeMask;
  if (m === T_STRING) {
    if (typeof v !== 'string') return false;
    const minLen = c.minLen;
    const maxLen = c.maxLen;
    if (minLen !== null) { const l = v.length; if (l < minLen) return false; if (l < minLen * 2 && codePointLength(v) < minLen) return false; }
    if (maxLen !== null) { const l = v.length; if (l > maxLen && codePointLength(v) > maxLen) return false; }
    if (c.formatFn !== null && !c.formatFn(v)) return false;
  } else if (m === T_NUMBER || m === T_INTEGER) {
    if (m === T_NUMBER ? !Number.isFinite(v) : !Number.isInteger(v)) return false;
    const f = c.numFlags;
    if (f !== 0) {
      if ((f & F_MIN) && v < c.min) return false;
      if ((f & F_MAX) && v > c.max) return false;
      if ((f & F_EXCL_MIN) && v <= c.exclMin) return false;
      if ((f & F_EXCL_MAX) && v >= c.exclMax) return false;
      if ((f & F_MULT) && !multipleOk(c, v)) return false;
    }
  } else if (m === T_BOOLEAN) {
    if (typeof v !== 'boolean') return false;
  } else if (m !== 0) {
    return false;
  }
  // m === 0: a node of enum or const alone; the checks below decide.
  if (c.hasEnum && !c.enumSet.has(v)) return false;
  if (c.hasConst && v !== c.constVal) return false;
  return true;
}

// The object verdict as one closure over the plan's fields, read once: the
// bound isValidObject() is then one call into a function whose loop reads
// captured constants, where a plan passed each call cost two calls and a
// field load per use (an empty object 17 ns against 7 for a validator built
// the same way by hand; a number 9 against 4).
function makeExactVerdict(plan) {
  const cs = plan.constraints;
  const n = cs.length;
  const reqMask = plan.requiredMask;
  const known = plan.additionalAllowed ? null : plan.knownKeys;
  return (data) => {
    if (typeof data !== 'object' || data === null || Array.isArray(data)) return false;
    for (let i = 0; i < n; i++) {
      const c = cs[i];
      const v = data[c.key];
      // Presence is an own-property question: a value the object inherits is
      // treated as absent, as the interpreted engine treats it, and a format
      // function, which may be the caller's, is not handed one.
      if (v !== undefined && (c.formatFn === null || owns(data, c))) {
        const ok = checkPrimitive(c, v);
        // A required value that fails is refused whosever it is, and an
        // optional one that passes is taken: whose it is does not matter.
        if (ok === !(reqMask & (1 << i))) { if (ok) continue; return false; }
        if (c.formatFn !== null || owns(data, c)) {
          if (!ok) return false;
          continue;
        }
      }
      // A required key holding undefined is missing, as in every engine.
      if (reqMask & (1 << i)) return false;
    }
    if (known !== null) for (const k in data) if (_hop.call(data, k) && !known.has(k)) return false;
    return true;
  };
}
// The object itself first, one lookup; the rest is for a Proxy that answers
// for a name it does not own, which is read as generated code reads it, unless
// the interpreted engine was asked for (protoName).
function owns(data, c) {
  return _hop.call(data, c.key) || (!c.protoName && Object.getPrototypeOf(data) === Object.prototype && !(c.key in Object.prototype));
}
// A closed object's own keys in one walk: V8 reads a for-in key's value and answers
// whose the key is from the walk itself, where a read by a name from a list and
// the question after it cost 6 to 9 ns a field. What the walk does not account
// for (an inherited name, a hidden own key, a Proxy) is left to the exact
// verdict. An open object stays there too: it needs no walk, and one made a
// tool's arguments ({ path } of three names) 28 to 36 ns.
function makeObjectVerdict(plan) {
  const exact = makeExactVerdict(plan);
  if (plan.additionalAllowed) return exact;
  const cs = plan.constraints;
  const n = cs.length;
  const reqMask = plan.requiredMask;
  const known = plan.knownKeys;
  const all = n === 32 ? -1 : (1 << n) - 1;
  return (data) => {
    if (typeof data !== 'object' || data === null || Array.isArray(data)) return false;
    let miss = all, next = 0;
    for (const k in data) {
      if (!_hop.call(data, k)) return exact(data);
      // Keys mostly come in the schema's order: then no lookup.
      let i = next;
      if ((i >= n || cs[i].key !== k) && (i = known.get(k)) === undefined) return false;
      next = i + 1;
      const v = data[k];
      if (v === undefined) { if (reqMask & (1 << i)) return false; } else if (!checkPrimitive(cs[i], v)) return false;
      miss &= ~(1 << i);
    }
    for (; miss !== 0; miss &= miss - 1) {
      const i = 31 - Math.clz32(miss & -miss);
      if (data[cs[i].key] !== undefined) return exact(data);
      if (reqMask & (1 << i)) return false;
    }
    return true;
  };
}
// The verdict for a plan as one closure, for a validator to bind directly.
function tier0Verdict(plan) {
  if (plan.isPrimitive) { const c = plan.constraints[0]; return (data) => checkPrimitive(c, data); }
  return plan._objectVerdict || (plan._objectVerdict = makeObjectVerdict(plan));
}

module.exports = {
  buildTier0Plan,
  tier0Verdict,
  checkPrimitive,
  TYPE_MASK,
};
