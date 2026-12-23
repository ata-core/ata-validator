'use strict';

// The coerceTypes pass, used where no generated pass is loaded: the full Validator in the browser and on the
// interpreted engine, and the 2.0 Validator (lib/validator-small.js). The generated pass in
// lib/codegen-engine.js is written from the same reading of the schema
// (inPlace, typesOf, branchFacts) and held to this one by
// tests/test_coercion_reach.js.
//
// The pass runs before the check and converts a value only where the document
// would be rejected as it stands, so it never turns an accepted document into
// a rejected one. That decides where it goes: into the schemas validation
// applies to a value whatever the value is (`properties`, `items`,
// `prefixItems`, `patternProperties`, `additionalProperties`,
// `dependentSchemas` for the keys present, a `$ref`, each `allOf` member), and
// into `anyOf` and `oneOf` only as far as the value settles the branch. A
// branch is ruled out by its `type`, by a `const` or `enum`, or by a property
// whose `const` or `enum` the value's own differs from. With one branch left
// the pass goes on into it; with none left the value is converted to the first
// branch that takes it; with several left it is not touched. `not`,
// `if`/`then`/`else` and `contains` are not followed.
const { isObj, entriesOf, reachGraph, MAX_DEPTH } = require('./defaults-core');

// The first type in the list the value converts to, as the reference orders
// them, or undefined. `wrap`: a lone value becomes an array.
function convertTo(v, types, wrap) {
  const kind = v === null ? "null" : typeof v;
  for (const t of types) {
    if (t === "number" || t === "integer") {
      if (kind === "boolean" || kind === "null") return +v;
      if (kind === "string" && v !== "" && (t === "number" ? isFinite(v) : Number.isInteger(+v))) return +v;
    } else if (t === "string") {
      if (kind === "number" || kind === "boolean") return "" + v;
      if (kind === "null") return "";
    } else if (t === "boolean") {
      if (v === "false" || v === 0 || v === null) return false;
      if (v === "true" || v === 1) return true;
    } else if (t === "null") {
      if (v === "" || v === 0 || v === false) return null;
    } else if (t === "array" && wrap && /^(string|number|boolean|null)$/.test(kind)) return [v];
  }
}

function fitsType(v, t) {
  return t === "null" ? v === null
    : t === "array" ? Array.isArray(v)
    : t === "object" ? isObj(v) && !Array.isArray(v)
    : t === "integer" ? Number.isInteger(v)
    : t === "number" ? Number.isFinite(v)
    : typeof v === t;
}

// The value as one of `types`, or as it is where none takes it. Beside the
// reference's conversions, "1" and "0" give a boolean, and under
// coerceTypes: 'array' an object is wrapped as a scalar is.
function coerceTo(v, types, wrap) {
  if (types.some((t) => fitsType(v, t))) return v;
  let u = v;
  if (wrap && Array.isArray(v) && v.length === 1 && v[0] !== undefined) {
    u = v[0];
    if (types.some((t) => fitsType(u, t))) return u;
  }
  const w = convertTo(u, types, wrap);
  if (w !== undefined) return w;
  if ((u === "1" || u === "0") && types.includes("boolean")) return u === "1";
  return wrap && isObj(u) && !Array.isArray(u) && types.includes("array") ? [u] : v;
}

function typesOf(node) {
  return typeof node.type === "string" ? [node.type] : Array.isArray(node.type) ? node.type : null;
}

// The schemas applied to the same value as `node` whatever the value is, each
// once, in the order they are applied: itself, its `$ref`, its `allOf` members
// and the branch of an `anyOf` or `oneOf` that has only one.
function inPlace(node, target, out = []) {
  if (!isObj(node) || out.includes(node)) return out;
  out.push(node);
  if (typeof node.$ref === "string") inPlace(target(node), target, out);
  for (const l of [node.allOf, node.anyOf, node.oneOf]) {
    if (Array.isArray(l) && (l === node.allOf || l.length === 1)) for (const s of l) inPlace(s, target, out);
  }
  return out;
}

// The values a `const` or an `enum` of scalars leaves, or null.
function scalarsOf(node) {
  const l = !isObj(node) ? null : node.const !== undefined ? [node.const] : node.enum;
  return Array.isArray(l) && !l.some(isObj) ? l : null;
}

// What a value must hold to for a branch to take it: `types`, one list for each
// schema that has one, `values`, and `tags`, the properties with a fixed value.
// Null for the schema `false`, which takes nothing.
function branchFacts(node, target) {
  if (node === false) return null;
  const f = { types: [], values: [], tags: [] };
  for (const n of inPlace(node, target)) {
    if (typesOf(n)) f.types.push(typesOf(n));
    if (scalarsOf(n)) f.values.push(scalarsOf(n));
    for (const [key, p] of entriesOf(n.properties)) if (scalarsOf(p)) f.tags.push([key, scalarsOf(p)]);
  }
  return f;
}

// A property that is not there rules nothing out: defaults are filled later.
function admits(f, v) {
  return f !== null && f.types.every((l) => l.some((t) => fitsType(v, t))) && f.values.every((l) => l.includes(v)) &&
    (!isObj(v) || Array.isArray(v) || f.tags.every(([key, l]) => !Object.hasOwn(v, key) || v[key] === undefined || l.includes(v[key])));
}

// Whether the pass has anything to do at a schema or below it.
function reachesCoercion(node, ctx) {
  return reachGraph(node, ctx.root, ctx.reach, ctx.target, (n) => (typesOf(n) || []).some((t) => ctx.wrap || (t !== "object" && t !== "array")), true);
}

// Build a function that converts, in place, the values in a document to the
// types its schema asks for, or null when there is nothing to convert.
// `target` answers what the `$ref` of a node names, `patternOf` compiles a
// `patternProperties` pattern as the caller's engine matches keys.
function buildCoercer(schema, arrayMode, target, patternOf) {
  if (!isObj(schema)) return null;
  const ctx = { root: schema, wrap: arrayMode === true, target, patternOf, memo: new Map(), reach: new Map(), visits: null };
  const fn = coercePlace(schema, ctx);
  return fn === null ? null : (data) => { try { if (isObj(data)) fn(data, 0, true, []); } finally { ctx.visits = null; } };
}

// The pass for a value at `node`, giving back the value to put in its place.
// `fixed`: the value stays (the document itself, or one a `dependentSchemas`
// entry applies to). `seen`: the branches already applied to this value.
function coercePlace(node, ctx) {
  if (!isObj(node)) return null;
  const { memo, target, wrap } = ctx;
  let fn = memo.get(node);
  if (fn !== undefined) { if (fn !== null) fn.shared = true; return fn; }
  if (!reachesCoercion(node, ctx)) { memo.set(node, null); return null; }
  let types, unions, inner;
  fn = (v, depth, fixed, seen) => {
    if (v === undefined) return v;
    if (fn.shared === true && isObj(v)) {
      // A schema applied twice to a value converts nothing new; a chain of
      // them would cost 2^n. One that came deeper may have stopped at the
      // depth bound, so only an application at this depth or above counts.
      const visits = ctx.visits || (ctx.visits = new Map());
      let done = visits.get(v);
      if (done === undefined) visits.set(v, (done = new Map()));
      if (done.get(fn) <= depth) return v;
      done.set(fn, depth);
    }
    if (!fixed) for (let i = 0; i < types.length; i++) v = coerceTo(v, types[i], wrap);
    for (const branches of unions) {
      let left = branches.filter((b) => admits(b[0], v));
      if (left.length === 0 && !fixed) {
        for (const b of branches) {
          if (b[0] === null || b[0].types.length === 0) continue;
          const w = coerceTo(v, b[0].types[0], wrap);
          if (admits(b[0], w)) { v = w; left = [b]; break; }
        }
      }
      if (left.length === 1 && left[0][1] !== null && !seen.includes(left[0])) v = left[0][1](v, depth, fixed, seen.concat([left[0]]));
    }
    if (isObj(v) && depth < MAX_DEPTH) for (let i = 0; i < inner.length; i++) inner[i](v, depth + 1);
    return v;
  };
  memo.set(node, fn);
  const flat = inPlace(node, target);
  types = flat.map(typesOf).filter(Boolean);
  unions = flat.flatMap((n) => [n.anyOf, n.oneOf]).filter((l) => Array.isArray(l) && l.length > 1).map((l) => l.map((b) => [branchFacts(b, target), coercePlace(b, ctx)]));
  inner = flat.map((n) => coerceInner(n, ctx)).filter(Boolean);
  return fn;
}

// The pass for what one schema says of the values inside an object or array.
function coerceInner(node, ctx) {
  // Assignment to `__proto__` would replace the prototype: the key is left as
  // it is, here and in the generated pass.
  const named = (m) => entriesOf(m).filter((e) => e[0] !== "__proto__").map(([k, s]) => [k, coercePlace(s, ctx)]).filter((e) => e[1] !== null);
  const props = named(node.properties), dependent = named(node.dependentSchemas);
  const patterns = entriesOf(node.patternProperties).map(([src, s]) => [src, coercePlace(s, ctx)]);
  const extra = coercePlace(node.additionalProperties, ctx);
  const keyed = extra !== null || patterns.some((p) => p[1] !== null);
  if (keyed) for (const p of patterns) p[0] = ctx.patternOf(p[0]);
  const tuple = Array.isArray(node.prefixItems) ? node.prefixItems.map((s) => coercePlace(s, ctx)) : [];
  const each = coercePlace(node.items, ctx);
  if (props.length === 0 && dependent.length === 0 && !keyed && each === null && !tuple.some(Boolean)) return null;
  const put = (o, key, fn, depth) => {
    const x = o[key], w = fn(x, depth, false, []);
    if (w !== x) o[key] = w;
  };
  return (o, depth) => {
    if (Array.isArray(o)) {
      for (let i = 0; i < o.length; i++) {
        const fn = i < tuple.length ? tuple[i] : each;
        if (fn !== null) put(o, i, fn, depth);
      }
      return;
    }
    // Own properties only: a value the object inherits belongs to some other
    // object.
    for (let i = 0; i < props.length; i++) if (Object.hasOwn(o, props[i][0])) put(o, props[i][0], props[i][1], depth);
    if (keyed) {
      for (const key of Object.keys(o)) {
        if (key === "__proto__") continue;
        let matched = false;
        for (const [re, fn] of patterns) if (re !== null && re.test(key)) { matched = true; if (fn !== null) put(o, key, fn, depth); }
        if (extra !== null && !matched && !(isObj(node.properties) && Object.hasOwn(node.properties, key))) put(o, key, extra, depth);
      }
    }
    for (const [key, fn] of dependent) if (Object.hasOwn(o, key) && o[key] !== undefined) fn(o, depth, true, []);
  };
}

module.exports = { buildCoercer, convertTo, coerceTo, typesOf, inPlace, branchFacts };
