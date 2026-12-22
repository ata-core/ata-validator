'use strict';

// The closure pass that fills `default` values, shared by the validator core
// and by the wrapper around a compiled module, so both fill defaults the same
// way. The generated pass in lib/codegen-engine.js is held to this one by
// tests/test_nested_defaults_engines.js.
//
// A default is filled in every schema applied to the value at that place, as
// ajv's `useDefaults` fills one: the schemas under `properties`, through a
// `$ref` into the same document (recursive ones included), each `allOf`
// member, `items` for every element and `prefixItems` by position,
// `patternProperties` for the keys they match, `additionalProperties` for the
// rest, and `dependentSchemas` for the keys present. The pass stopped at
// `properties`, so a default behind a reference or in an array element was
// not filled, and a `required` property with one was rejected where ajv
// accepts it. `anyOf`, `oneOf` and `not` fill nothing, as with ajv;
// `if`/`then`/`else` fill nothing here, since which branch applies is only
// known once the value has been checked.
//
// A default does not grow from call to call. One
// whose own filling would need the same default again, without end (a `child`
// defaulting to `{}` in a schema where every child is that schema), is left
// out wherever it stands (endless, below, and what it does not see). A default
// an `allOf` member makes after `properties` has looked is still completed
// only by a second pass. ajv throws a
// RangeError on such a schema. This pass filled one level at a call, so a
// document checked again grew each time: SchemaStore's renovate schema gave
// 20 KB, 2.8 MB, 389 MB and then ran out of memory.

// Below a value nested this deep the pass stops: data that contains itself,
// under a recursive schema, would otherwise never end.
const MAX_DEPTH = 512;

// Build the pass for a schema: a function that fills defaults into a value in
// place (mutates), or null when no default is reachable from the schema.
// `keyMatcher` turns a patternProperties pattern into something with a
// `test` method; without one the platform RegExp is used. The runtime hands
// in the matcher validation uses (see safeKeyMatcher below), so a key that
// makes a backtracking pattern run for seconds costs no more here than it
// does to validate. A module written ahead of time embeds this function as
// text and calls it without one.
function buildDefaultsApplier(schema, keyMatcher) {
  if (!isObj(schema)) return null;
  // `visits`: per call, the schemas already applied to each object through a
  // `$ref` or an `allOf` member. Applying one twice to the same object fills
  // nothing new, and following every edge of a chain such as
  // n_i = allOf [n_(i-1), n_(i-1)] cost 2^n applications of one schema.
  // `cycle`: whether a schema leads back into itself. `probe`, `found`: see endless.
  const ctx = { root: schema, memo: new Map(), reach: new Map(), res: resourceRoots(schema, true), match: keyMatcher || keyPattern, visits: null, cycle: false, probe: null, found: null };
  const fn = compileNode(schema, ctx);
  return fn === null ? null : (data) => { ctx.visits = null; fn(data, 0); };
}

function isObj(x) {
  return typeof x === "object" && x !== null;
}
// The entries of a keyword that maps names to schemas, none for anything else.
function entriesOf(m) {
  return isObj(m) && !Array.isArray(m) ? Object.entries(m) : [];
}

// Write an own property. Plain assignment of a key named `__proto__` does
// not create a property at all: it hits the Object.prototype setter and
// rewrites the object's prototype, which is how a schema could reach
// Object.prototype itself. defineProperty has no such special case.
function setOwn(obj, key, val) {
  if (key === "__proto__") {
    Object.defineProperty(obj, key, {
      value: val,
      writable: true,
      enumerable: true,
      configurable: true,
    });
  } else {
    obj[key] = val;
  }
}

// The schema a `$ref` names in the same document: `#`, or a JSON pointer
// after it. Null for anything else (another document, an anchor), which the
// pass leaves alone. Normalization renames draft-07 `definitions` to `$defs`
// and leaves the pointers as written, so either name reads as the other.
function localRef(root, ref) {
  if (typeof ref !== "string" || ref.charCodeAt(0) !== 35) return null;
  if (ref === "#") return root;
  if (ref.charCodeAt(1) !== 47) return null;
  let t = root;
  for (let seg of ref.slice(2).split("/")) {
    if (seg.indexOf("%") >= 0) { try { seg = decodeURIComponent(seg); } catch { return null; } }
    seg = seg.replace(/~1/g, "/").replace(/~0/g, "~");
    if (!isObj(t)) return null;
    if (!Object.hasOwn(t, seg)) {
      const alias = seg === "definitions" ? "$defs" : seg === "$defs" ? "definitions" : null;
      if (alias === null || !Object.hasOwn(t, alias)) return null;
      seg = alias;
    }
    t = t[seg];
  }
  return isObj(t) ? t : null;
}

// For a schema that embeds other resources (a subschema with its own `$id`),
// the resource each schema object belongs to: a fragment `$ref` inside one
// is read against that resource, as validation reads it, not against the
// outer root. Null when nothing is embedded, which is nearly always. An `$id`
// that is only a fragment (`#foo`, a draft-07 anchor) starts no resource.
// Values under `default`, `const`, `enum` and `examples` are data, not
// schemas, and are not walked.
//
// With `uris` (the defaults passes; removal reads local pointers only) the
// map is also made for a `$ref` that is no local pointer, and holds the URI
// of each resource and, by URI, each resource and anchor.
function resourceRoots(root, uris) {
  if (!isObj(root)) return null;
  const map = new Map();
  let used = false;
  // `names`: the keys of `node` name schemas and are no keywords.
  const walk = (node, res, at, names) => {
    if (map.has(node)) return;
    if (typeof node.$id === "string" && node.$id.charCodeAt(0) !== 35) {
      if (node !== root) { res = node; used = true; }
      if (uris) map.set(at = uriOf(node.$id, at).split("#")[0], node);
    }
    if (uris) {
      if (typeof node.$ref === "string" && !/^#(\/|$)/.test(node.$ref)) used = true;
      for (const a of [node.$dynamicAnchor, node.$anchor]) if (typeof a === "string") map.set(at + "#" + a, node);
    }
    map.set(node, uris ? [res, at] : res);
    for (const k of Object.keys(node)) if (isObj(node[k]) && (names || !/^(default|const|enum|examples)$/.test(k))) walk(node[k], res, at, !names && /^(\$defs|definitions|properties|patternProperties|dependentSchemas)$/.test(k));
  };
  if (uris) map.set("ata://root", root);
  walk(root, root, "ata://root");
  return used ? map : null;
}
function uriOf(ref, base) {
  try { return new URL(ref, base).href; } catch { return ref; }
}

// The schema a `$ref` on `node` names, read against the resource `node`
// belongs to: a pointer in it, or a URI or an anchor in the same document.
function refTarget(root, res, node) {
  const base = res !== null && res.get(node) || root, ref = node.$ref;
  if (!Array.isArray(base)) return localRef(base, ref);
  if (/^#(\/|$)/.test(ref)) return localRef(base[0], ref);
  const [at, name = ""] = uriOf(ref, base[1]).split("#");
  return /^[^/]/.test(name) ? res.get(at + "#" + name) || null : localRef(res.get(at) || null, "#" + name);
}

// Whether a schema object that `hit` accepts is reachable from a schema,
// through the places the defaults and removeAdditional passes go: 1 yes, 0
// no. Worked out for the whole schema at once and kept in `memo` under the
// root: every schema object below it, then backwards from each one `hit`
// accepts to the schemas that lead to it, linear in the size of the schema.
// A schema asked about that the root does not reach is added to the same
// graph. A walk per question left a result resting on a recursive reference
// undecided and worked it out again each time, which grew exponentially on
// an allOf chain naming each definition twice and ending in a
// self-reference: 20 such definitions took 360 ms to construct.
function reachGraph(node, root, memo, res, hit) {
  if (!isObj(node)) return 0;
  let g = memo.get(root);
  if (g === undefined) memo.set(root, (g = { from: new Map(), yes: null }));
  const from = g.from;
  if (!from.has(node)) {
    const todo = [];
    let n = null;
    const link = (c) => {
      if (!isObj(c)) return;
      if (!from.has(c)) { from.set(c, []); todo.push(c); }
      if (n !== null) from.get(c).push(n);
    };
    link(root); link(node);
    while (todo.length > 0) {
      n = todo.pop();
      if (typeof n.$ref === "string") link(refTarget(root, res, n));
      for (const l of [n.allOf, n.prefixItems]) if (Array.isArray(l)) l.forEach(link);
      link(n.items); link(n.additionalProperties);
      for (const m of [n.properties, n.patternProperties, n.dependentSchemas]) for (const e of entriesOf(m)) link(e[1]);
    }
    g.yes = null;
  }
  if (g.yes === null) {
    const found = [...from.keys()].filter(hit);
    g.yes = new Set(found);
    while (found.length > 0) for (const p of from.get(found.pop())) if (!g.yes.has(p)) { g.yes.add(p); found.push(p); }
  }
  return g.yes.has(node) ? 1 : 0;
}
// A schema with a property that has a default.
function holdsDefault(n) {
  return entriesOf(n.properties).some(([, p]) => isObj(p) && p.default !== undefined);
}
function reachesDefault(node, root, memo, _stack, res) {
  return reachGraph(node, root, memo, res, holdsDefault);
}
// A pattern of `patternProperties` as the validator reads one.
function keyPattern(src) {
  try { return new RegExp(src, "u"); } catch { try { return new RegExp(src); } catch { return null; } }
}

// A fresh copy of a default for each value it fills. `[]`, the most common
// object default (2916 of the 4130 SARIF's schema fills into one log), skips
// the JSON round trip.
function copyOf(v) {
  return !isObj(v) ? v : Array.isArray(v) && v.length === 0 ? [] : JSON.parse(JSON.stringify(v));
}

// Whether filling the default `e` (its key, its value, the answers kept), made
// by a schema applied to a value through `head`, comes to fill `e` again. Read
// off the default itself: it is put in an empty object, `head` runs over that,
// and each object default met on the way is noted, not filled, and followed in
// turn. The answer is the schema's, whatever the document, and is kept.
// `head`, the schema the value was entered by, brings every `allOf` member and
// reference that applies beside the one holding the default. One that applies
// through another schema of an enclosing value is not seen, and a loop closed
// only by that still grows, in one call up to MAX_DEPTH.
function endless(head, e, ctx) {
  const known = e[2] || (e[2] = new Map());
  if (known.has(head)) return known.get(head);
  const { visits } = ctx;
  const found = (ctx.found = new Map());
  const run = (x, from) => {
    ctx.visits = null;
    setOwn((ctx.probe = {}), x[0], copyOf(x[1]));
    from(ctx.probe, 0);
  };
  run(e, head);
  // The defaults noted by a run are added to the map while it is walked.
  for (const [x, from] of found) { if (found.has(e)) break; run(x, from); }
  ctx.visits = visits;
  ctx.probe = null;
  known.set(head, found.has(e));
  return found.has(e);
}

// The pass for one schema object, built once: its own defaults, then the
// schemas below its properties, then its `$ref` and its `allOf` members, each
// applied to the same value. A schema reached again (a recursive reference)
// takes the function being built for it, so a cycle in the schema is a loop
// in the calls, bounded by the depth of the data.
function compileNode(node, ctx) {
  if (!isObj(node)) return null;
  const memo = ctx.memo;
  if (memo.has(node)) { const f = memo.get(node); if (f !== null && !f.done) ctx.cycle = true; return f; }
  if (!reachesDefault(node, ctx.root, ctx.reach, null, ctx.res)) { memo.set(node, null); return null; }
  let body = null;
  // `head`: the function the value was entered by, passed on to the schemas
  // applied to the same value.
  const fn = (data, depth, head) => {
    // A value that is not an object has nothing to fill, here or in any
    // schema applied to it.
    if (depth > MAX_DEPTH || !isObj(data)) return;
    // Only what is applied through a `$ref` or `allOf` is counted (fn.shared,
    // set below).
    if (fn.shared === true) {
      const visits = ctx.visits || (ctx.visits = new Map());
      let done = visits.get(data);
      if (done === undefined) visits.set(data, (done = new Set()));
      if (done.has(node)) return;
      done.add(node);
    }
    body(data, depth + 1, head || fn);
  };
  memo.set(node, fn);

  const own = [];
  const below = [];
  for (const [key, p] of entriesOf(node.properties)) {
    if (isObj(p) && p.default !== undefined) own.push([key, p.default]);
    const child = compileNode(p, ctx);
    if (child !== null) below.push([key, child]);
  }
  // Arrays: every element under `items`, the elements `prefixItems` names by
  // position (then `items` covers only the ones after them).
  const tuple = Array.isArray(node.prefixItems) ? node.prefixItems.map((s) => compileNode(s, ctx)) : [];
  const each = compileNode(node.items, ctx);
  // Objects: keys a pattern matches, and the keys neither `properties` nor a
  // pattern names; and a schema for each key present.
  const patterns = [];
  for (const [src, s] of entriesOf(node.patternProperties)) {
    const re = ctx.match(src);
    const t = compileNode(s, ctx);
    if (re !== null) patterns.push([re, t]);
  }
  const extra = compileNode(node.additionalProperties, ctx);
  const declared = node.properties;
  const dependent = [];
  for (const [key, s] of entriesOf(node.dependentSchemas)) {
    const t = compileNode(s, ctx);
    if (t !== null) dependent.push([key, t]);
  }
  const keyed = extra !== null || patterns.some((p) => p[1] !== null);

  const also = [];
  const apply = (s) => {
    const t = compileNode(s, ctx);
    if (t !== null) { t.shared = true; also.push(t); }
  };
  if (typeof node.$ref === "string") apply(refTarget(ctx.root, ctx.res, node));
  if (Array.isArray(node.allOf)) node.allOf.forEach(apply);

  body = (data, depth, head) => {
    // `properties` applies to objects, not to arrays: an array took each
    // default as a named property (`[1]` came back with keys 0 and A), and
    // a `not` beside it then judged an array that was no longer the one sent.
    if (Array.isArray(data)) {
      for (let i = 0; i < data.length; i++) {
        const t = i < tuple.length ? tuple[i] : each;
        if (t) t(data[i], depth);
      }
    } else {
      for (let i = 0; i < own.length; i++) {
        const key = own[i][0], v = own[i][1];
        // A key holding undefined is absent, as `required` reads it, and is
        // filled as ajv's useDefaults fills it.
        const absent = !Object.hasOwn(data, key) || data[key] === undefined;
        if (ctx.cycle && isObj(v)) {
          if (ctx.probe !== null) {
            // Noted, and the key made present for the schemas that ask only
            // that. NaN, so that another default for it is noted as well: it
            // is the one filled where this one is left out.
            if (absent || Number.isNaN(data[key])) {
              if (data !== ctx.probe && !ctx.found.has(own[i])) ctx.found.set(own[i], head);
              setOwn(data, key, NaN);
            }
            continue;
          }
          if (absent && endless(head, own[i], ctx)) continue;
        }
        if (absent) setOwn(data, key, copyOf(v));
      }
      for (let i = 0; i < below.length; i++) {
        // Own keys only. `data[key]` for an inherited name walks the
        // prototype chain: a property named `__proto__` that the value does
        // not carry resolved to Object.prototype, and the defaults below it
        // were written onto it, for every object in the realm.
        const key = below[i][0];
        if (Object.hasOwn(data, key)) below[i][1](data[key], depth);
      }
      if (keyed) {
        for (const key of Object.keys(data)) {
          let matched = false;
          for (let i = 0; i < patterns.length; i++) {
            if (patterns[i][0].test(key)) { matched = true; if (patterns[i][1] !== null) patterns[i][1](data[key], depth); }
          }
          if (extra !== null && !matched && !(isObj(declared) && Object.hasOwn(declared, key))) extra(data[key], depth);
        }
      }
      for (let i = 0; i < dependent.length; i++) if (Object.hasOwn(data, dependent[i][0]) && data[dependent[i][0]] !== undefined) dependent[i][1](data, depth, head);
    }
    for (let i = 0; i < also.length; i++) also[i](data, depth, head);
  };
  fn.done = true;
  return fn;
}

// The functions a module written ahead of time embeds as its applyDefaults
// where the generated pass declines a schema (lib/aot-impl.js).
const EMBED = ['buildDefaultsApplier', 'isObj', 'entriesOf', 'setOwn', 'localRef', 'resourceRoots', 'refTarget', 'reachGraph', 'holdsDefault', 'reachesDefault', 'uriOf', 'keyPattern', 'copyOf', 'endless', 'compileNode'];

// patternProperties keys tested in linear time: the linear-time engine
// (lib/safe-regex.js, which validation uses for these patterns too) for a
// pattern in its subset, the platform RegExp otherwise, as validation does.
// A key that makes a backtracking pattern run for seconds then costs no more
// here than it does to validate. lib/js-compiler.js also hands patterns the
// RegExp runs in linear time to the RegExp, for speed; that check is left
// out here so the closure pass, which lite carries, does not pull it in.
// Loaded on the first pattern; most schemas have none.
const PROP_ESCAPE = /\\[pP]\{/;
function safeKeyMatcher(src) {
  if (!PROP_ESCAPE.test(src)) {
    try {
      const safe = require("./safe-regex");
      if (safe.patternIsSafe(src)) return safe.compileSafe(src);
    } catch {}
  }
  return keyPattern(src);
}

module.exports = {
  // A validator with the patternFallback option hands its own key matcher.
  buildDefaultsApplier: (schema, keyPattern) => buildDefaultsApplier(schema, keyPattern || safeKeyMatcher),
  isObj, entriesOf, setOwn, localRef, resourceRoots, refTarget, reachGraph, reachesDefault, safeKeyMatcher, MAX_DEPTH, EMBED,
};
