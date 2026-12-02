'use strict';

// Tier 0 fast path: shared parametric validator for simple schemas.
// All tier-0 Validators call the same tier0Validate() function;
// the per-instance difference is the plan object.
// V8 sees one function with monomorphic hidden classes and JIT-compiles it once.

// The same exact decimal reading of `multipleOf` every engine uses
// (lib/multiple-of.js). A remainder test on the doubles called 1 not a
// multiple of 0.1, because 1 % 0.1 is 0.09999999999999995; the decimal
// reading calls it one. The module is loaded when a plan with `multipleOf` is
// built, so a schema without one never reads it, and multipleOfCheck builds
// that constraint's check there, once, specialised for its divisor.
// Measured on Node 25: with one schema the call is at master's cost; once a
// second schema's check has reached the same site, later rows measured 1.14
// to 1.32 of master in whole-script runs. Storing the pair on the constraint
// and testing it in one function for all schemas measured worse: run alone,
// the same rows were 1.02 to 1.23 of master, and in whole-script runs the
// worst row was 1.27 (the function in lib/multiple-of.js) or 1.20 (a copy in
// this file). So the closure is kept.
let multipleOfCheck = null;

const TYPE_MASK = {
  string: 1,
  number: 2,
  integer: 4,
  boolean: 8,
};

const T_STRING = TYPE_MASK.string;
const T_NUMBER = TYPE_MASK.number;
const T_INTEGER = TYPE_MASK.integer;
const T_BOOLEAN = TYPE_MASK.boolean;

// Count Unicode code points, not UTF-16 code units.
// JSON Schema spec: minLength/maxLength count characters (RFC 8259 = code points).
// Fast path: scan for surrogates first, skip slow iteration for ASCII-only strings.
function codePointLength(s) {
  const len = s.length;
  for (let i = 0; i < len; i++) {
    if (s.charCodeAt(i) >= 0xD800 && s.charCodeAt(i) <= 0xDBFF) {
      let n = 0; for (const _ of s) n++; return n;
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
// Deno removes the __proto__ accessor; read the prototype another way there.
const _PN = typeof Bun === 'undefined' && ({}).__proto__ === Object.prototype; // JavaScriptCore goes through Object.getPrototypeOf, see js-compiler's _PN

// lib/formats.js formatFor, loaded on the first format and held.
let formatFor = null;

function primConstraint(key, propSchema, userFormats, v1) {
  const t = propSchema.type;
  const hasEnum = Array.isArray(propSchema.enum);
  const hasConst = propSchema.const !== undefined;
  let numFlags = 0;
  if (typeof propSchema.minimum === 'number') numFlags |= F_MIN;
  if (typeof propSchema.maximum === 'number') numFlags |= F_MAX;
  if (typeof propSchema.exclusiveMinimum === 'number') numFlags |= F_EXCL_MIN;
  if (typeof propSchema.exclusiveMaximum === 'number') numFlags |= F_EXCL_MAX;
  if (typeof propSchema.multipleOf === 'number') numFlags |= F_MULT;
  return {
    key,
    protoName: PROTO_NAMES.has(key),
    typeMask: TYPE_MASK[t] | 0,
    numFlags,
    hasEnum,
    hasConst,
    enumSet: hasEnum ? new Set(propSchema.enum) : null,
    constVal: hasConst ? propSchema.const : undefined,
    // null is "no bound": -1 is one a schema can hold (maxLength: -1 refuses
    // every string), and as the marker it let every string through.
    minLen: typeof propSchema.minLength === 'number' ? propSchema.minLength : null,
    maxLen: typeof propSchema.maxLength === 'number' ? propSchema.maxLength : null,
    min: typeof propSchema.minimum === 'number' ? propSchema.minimum : 0,
    max: typeof propSchema.maximum === 'number' ? propSchema.maximum : 0,
    exclMin: typeof propSchema.exclusiveMinimum === 'number' ? propSchema.exclusiveMinimum : 0,
    exclMax: typeof propSchema.exclusiveMaximum === 'number' ? propSchema.exclusiveMaximum : 0,
    multipleOf: (numFlags & F_MULT) ? (multipleOfCheck || (multipleOfCheck = require('./multiple-of').multipleOfCheck))(propSchema.multipleOf) : null,
    // No format, no lib/formats.js: a schema without one does not load it.
    formatFn: propSchema.type === 'string' && propSchema.format !== undefined ? (formatFor || (formatFor = require('./formats').formatFor))(propSchema.format, userFormats, v1) : null,
  };
}

// `v1`: the dialect is v1, whose `time` differs.
function buildTier0Plan(schema, userFormats, v1) {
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
  const knownKeys = new Set();
  let requiredMask = 0;
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    constraints[i] = primConstraint(k, props[k], userFormats, v1);
    knownKeys.add(k);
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
  } else if (m === T_INTEGER) {
    if (typeof v !== 'number' || !Number.isInteger(v)) return false;
    const f = c.numFlags;
    if (f !== 0) {
      if ((f & F_MIN) && v < c.min) return false;
      if ((f & F_MAX) && v > c.max) return false;
      if ((f & F_EXCL_MIN) && v <= c.exclMin) return false;
      if ((f & F_EXCL_MAX) && v >= c.exclMax) return false;
      if ((f & F_MULT) && !c.multipleOf(v)) return false;
    }
  } else if (m === T_NUMBER) {
    if (!Number.isFinite(v)) return false;
    const f = c.numFlags;
    if (f !== 0) {
      if ((f & F_MIN) && v < c.min) return false;
      if ((f & F_MAX) && v > c.max) return false;
      if ((f & F_EXCL_MIN) && v <= c.exclMin) return false;
      if ((f & F_EXCL_MAX) && v >= c.exclMax) return false;
      if ((f & F_MULT) && !c.multipleOf(v)) return false;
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

// Inlined object validator. Separating the primitive path removes a dead
// branch from the hot object path.
// The object verdict as one closure over the plan's fields, read once: the
// bound isValidObject() is then one call into a function whose loop reads
// captured constants, where a plan passed each call cost two calls and a
// field load per use (an empty object 17 ns against 7 for a validator built
// the same way by hand; a number 9 against 4).
function makeObjectVerdict(plan) {
  const P_additionalAllowed = plan.additionalAllowed;
  const P_constraints = plan.constraints;
  const P_knownKeys = plan.knownKeys;
  const P_requiredMask = plan.requiredMask;
  return function tier0ObjectVerdict(data) {
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return false;
  const cs = P_constraints;
  const n = cs.length;
  const reqMask = P_requiredMask;
  // Whether the object is an ordinary one, read once: then a defined value
  // under a name Object.prototype lacks is the object's own. Read for each
  // present field, it was one test per field on a valid document.
  const plain = (_PN ? data.__proto__ : Object.getPrototypeOf(data)) === Object.prototype;
  let seenMask = 0;
  for (let i = 0; i < n; i++) {
    const c = cs[i];
    let v = data[c.key];
    // Presence is an own-property question: a value the object inherits is
    // treated as absent, as the interpreted engine treats it.
    if (v !== undefined && (c.protoName || !plain) && !_hop.call(data, c.key)) v = undefined;
    if (v === undefined) {
      // A required key holding undefined is missing, as in every engine.
      if (reqMask & (1 << i)) return false;
      continue;
    }
    seenMask |= (1 << i);
    // Inlined type + constraint check
    const m = c.typeMask;
    if (m === T_STRING) {
      if (typeof v !== 'string') return false;
      const minLen = c.minLen;
      const maxLen = c.maxLen;
      if (minLen !== null) { const l = v.length; if (l < minLen) return false; if (l < minLen * 2 && codePointLength(v) < minLen) return false; }
      if (maxLen !== null) { const l = v.length; if (l > maxLen && codePointLength(v) > maxLen) return false; }
      if (c.formatFn !== null && !c.formatFn(v)) return false;
    } else if (m === T_INTEGER) {
      if (typeof v !== 'number' || !Number.isInteger(v)) return false;
      const f = c.numFlags;
      if (f !== 0) {
        if ((f & F_MIN) && v < c.min) return false;
        if ((f & F_MAX) && v > c.max) return false;
        if ((f & F_EXCL_MIN) && v <= c.exclMin) return false;
        if ((f & F_EXCL_MAX) && v >= c.exclMax) return false;
        if ((f & F_MULT) && !c.multipleOf(v)) return false;
      }
    } else if (m === T_NUMBER) {
      if (!Number.isFinite(v)) return false;
      const f = c.numFlags;
      if (f !== 0) {
        if ((f & F_MIN) && v < c.min) return false;
        if ((f & F_MAX) && v > c.max) return false;
        if ((f & F_EXCL_MIN) && v <= c.exclMin) return false;
        if ((f & F_EXCL_MAX) && v >= c.exclMax) return false;
        if ((f & F_MULT) && !c.multipleOf(v)) return false;
      }
    } else if (m === T_BOOLEAN) {
      if (typeof v !== 'boolean') return false;
    } else if (m !== 0) {
      return false;
    }
    // m === 0: a node of enum or const alone; the checks below decide.
    if (c.hasEnum && !c.enumSet.has(v)) return false;
    if (c.hasConst && v !== c.constVal) return false;
  }
  if ((seenMask & reqMask) !== reqMask) return false;
  if (!P_additionalAllowed) {
    const known = P_knownKeys;
    for (const k in data) {
      if (!Object.prototype.hasOwnProperty.call(data, k)) continue;
      if (!known.has(k)) return false;
    }
  }
  return true;
  };
}
function tier0ValidateObject(plan, data) {
  let f = plan._objectVerdict;
  if (f === undefined) f = plan._objectVerdict = makeObjectVerdict(plan);
  return f(data);
}
// The verdict for a plan as one closure, for a validator to bind directly.
function tier0Verdict(plan) {
  if (plan.isPrimitive) { const c = plan.constraints[0]; return (data) => checkPrimitive(c, data); }
  let f = plan._objectVerdict;
  if (f === undefined) f = plan._objectVerdict = makeObjectVerdict(plan);
  return f;
}

function tier0Validate(plan, data) {
  if (plan.isPrimitive) return checkPrimitive(plan.constraints[0], data);
  return tier0ValidateObject(plan, data);
}

module.exports = {
  buildTier0Plan,
  tier0Validate,
  tier0Verdict,
  tier0ValidateObject,
  checkPrimitive,
  TYPE_MASK,
};
