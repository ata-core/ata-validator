'use strict';
// The removeAdditional pass: in every object a schema with
// `additionalProperties: false` applies to, delete the keys that schema does
// not declare (`properties`, or a `patternProperties` pattern). It reaches the
// schemas validation applies to a value without choosing between them, as
// lib/defaults.js does for defaults: `properties`, `items` for every element
// and `prefixItems` by position, `patternProperties` for the keys they match,
// `additionalProperties` for the rest, `dependentSchemas` for the keys
// present, a `$ref` into the same document (recursive ones included) and each
// `allOf` member. The pass used to stop at `properties`, so a closed object
// in an array, behind a reference or in an `allOf` kept its extra keys and
// was rejected (issue #116).
//
// `anyOf` and `oneOf` are followed only as far as the value settles the branch:
// where its type, or a `const` or `enum` of the branch or of one of its
// properties, leaves one branch that could take it (lib/branch-facts.js). With
// several left nothing is removed, since keys that go for a branch that does
// not apply are data the one that does accepts. `not` and `if`/`then`/`else`
// are not followed, for the same reason. A member of `allOf` is closed against its own `properties` only,
// as validation reads it, so a key another member declares is removed by the
// closed one.
//
// removeAdditional: 'all' reads every schema with `properties` or
// `additionalProperties` as closed, whatever `additionalProperties` says.
// 'failing' does what `true` does, and removes a key whose value fails the
// `additionalProperties` schema as well. That verdict is a validator's of its
// own, built from the subschema (heldBy) by the engine that runs the pass, so a
// key goes exactly where the check would reject it. The pass then runs after
// coercion and defaults: a value they make valid stays.
const { isObj, entriesOf, reachGraph, MAX_DEPTH } = require('./defaults-core');
const { branchFacts, admits } = require('./branch-facts');

// `target` answers what the `$ref` of a node names (lib/defaults.js).
// `patternOf` compiles a `patternProperties` pattern as the caller's engine
// matches keys (the interpreted engine's compile, or the IR's RegExp).
// `mode` is the option's value. `holds` gives the verdict function of a
// subschema (heldBy), and is read under 'failing' only.
function buildRemover(schema, target, patternOf, mode, holds) {
  if (!isObj(schema)) return null;
  const ctx = { root: schema, shut: closed(mode), holds: mode === 'failing' ? holds : null, memo: new Map(), reach: new Map(), target: pointed(target), patternOf, visits: null };
  const fn = compileNode(schema, ctx);
  // The visits map holds the values of one call only: cleared after it, so an
  // idle validator does not keep the last document alive.
  return fn === null ? null : (data) => { try { fn(data, 0); } finally { ctx.visits = null; } };
}

// Removal follows only a `$ref` that is `#` or a JSON pointer. Behind one
// written as an anchor or a URI it has never deleted a key, and does not now.
function pointed(target) {
  return (node) => /^#(\/|$)/.test(node.$ref) ? target(node) : null;
}

// Whether a schema closes its object, as a test on the schema.
function shutFalse(node) {
  return node.additionalProperties === false;
}
function shutAll(node) {
  return node.additionalProperties !== undefined || (isObj(node.properties) && !Array.isArray(node.properties));
}
function closed(mode) {
  return mode === 'all' ? shutAll : shutFalse;
}
// Whether the pass may delete a key of an object the schema applies to.
function deletes(mode) {
  return mode === 'failing' ? (node) => node.additionalProperties === false || isObj(node.additionalProperties) : closed(mode);
}

// The verdict of a subschema, for 'failing'. `Class` is the validator class of
// the engine that runs the pass and `options` what the caller gave it: the
// subschema is compiled as that engine compiles the whole schema, less the
// passes, so the two agree on formats, keywords and documents. `root` is the
// schema the pass walks, normalized already, so the drafts before 2019-09 are
// not named again.
//
// A subschema whose references all name a definition of the root is compiled
// beside those definitions. With any other reference it is compiled as a
// reference into the document it stands in, `root` or one of `docs`.
const PASSES = { removeAdditional: false, coerceTypes: false, useDefaults: false, abortEarly: true, richErrors: undefined, verbose: undefined };
const OLD = /draft-0[3-7]/;
function heldBy(root, docs, Class, options) {
  const build = (schema, more) => {
    const o = { ...options, ...PASSES };
    if (more !== undefined) {
      const given = options.schemas, all = {};
      if (Array.isArray(given)) for (const s of given) all[s.$id || s.id] = s; else Object.assign(all, given);
      o.schemas = Object.assign(all, more);
    }
    for (const k of Object.keys(o)) if (o[k] === undefined || o[k] === false && k !== 'assertFormat') delete o[k];
    return new Class(schema, o);
  };
  const uri = typeof root.$schema === 'string' && !OLD.test(root.$schema) ? { $schema: root.$schema } : {};
  let places = null;
  const place = (sub) => {
    if (places === null) {
      places = new Map();
      const walk = (v, doc, at) => {
        if (!isObj(v) || places.has(v)) return;
        places.set(v, [doc, at]);
        for (const k of Object.keys(v)) walk(v[k], doc, at + '/' + k.replace(/~/g, '~0').replace(/\//g, '~1'));
      };
      // The documents first: the root the pass walks may hold parts of them.
      if (docs) for (const [id, doc] of docs) walk(doc, id, '');
      walk(root, null, '');
    }
    return places.get(sub);
  };
  const validator = (sub) => {
    const own = JSON.stringify(sub);
    if (!own.includes('"$')) return build({ ...uri, ...sub });
    const [doc, at] = place(sub);
    const { $defs, definitions } = root;
    if (doc === null && !/"\$(?:id|anchor|schema|defs|dynamic\w+|recursive\w+)":|"\$ref":"(?!#\/(?:\$defs|definitions)\/)/.test(own + JSON.stringify([$defs, definitions])) && sub.definitions === undefined) {
      return build({ ...uri, ...sub, ...($defs !== undefined && { $defs }), ...(definitions !== undefined && { definitions }) });
    }
    const id = doc !== null ? doc : typeof root.$id === 'string' && root.$id !== '' ? root.$id.replace(/#$/, '') : 'ata:document';
    const { $schema, ...rest } = root;
    return build({ ...uri, $ref: id.replace(/#$/, '') + '#' + encodeURI(at).replace(/#/g, '%23') }, doc !== null ? {} : { [id]: { ...uri, ...rest, $id: id } });
  };
  // Compiled at the first key it is asked about.
  return (sub) => {
    let v = null;
    return (data) => (v || (v = validator(sub))).isValidObject(data);
  };
}

// Whether a closed object is reachable from a schema through the places the
// pass goes, worked out once per schema in linear time by the
// walk the defaults pass uses (reachGraph in lib/defaults-core.js).
function reachesClosed(node, root, memo, target, mode) {
  return reachGraph(node, root, memo, target, deletes(mode), true);
}

function matchesAny(patterns, key) {
  for (let i = 0; i < patterns.length; i++) if (patterns[i][0].test(key)) return true;
  return false;
}

// The pass for one schema object, built once. A schema reached again (a
// recursive reference) takes the function being built for it, so a cycle in
// the schema is a loop in the calls, bounded by the depth of the data.
function compileNode(node, ctx) {
  if (!isObj(node)) return null;
  const memo = ctx.memo;
  if (memo.has(node)) return memo.get(node);
  if (!reachGraph(node, ctx.root, ctx.reach, ctx.target, ctx.holds ? deletes('failing') : ctx.shut, true)) { memo.set(node, null); return null; }
  let body = null, shared = false;
  const fn = (data, depth) => {
    if (depth > MAX_DEPTH || !isObj(data)) return;
    // A schema applied to the same value twice, through a `$ref` or an
    // `allOf`, removes nothing new; a chain of them doubling at each level
    // would otherwise cost 2^n applications.
    // Skipped only when an earlier application reached the value at this
    // depth or above: one that came deeper may have stopped at the depth
    // bound before a closed object below that this one reaches.
    if (shared) {
      const visits = ctx.visits || (ctx.visits = new Map());
      let done = visits.get(data);
      if (done === undefined) visits.set(data, (done = new Map()));
      const at = done.get(node);
      if (at !== undefined && at <= depth) return;
      done.set(node, depth);
    }
    body(data, depth);
  };
  fn.share = () => { shared = true; };
  memo.set(node, fn);

  const props = entriesOf(node.properties);
  // The names whose schemas lead to a closed object.
  const named = (m) => m.map(([k, s]) => [k, compileNode(s, ctx)]).filter((e) => e[1] !== null);
  const below = named(props);
  const patterns = entriesOf(node.patternProperties).map(([src, s]) => [ctx.patternOf(src), compileNode(s, ctx)]);
  const shut = ctx.shut(node);
  const allowed = shut && props.length > 0 ? new Set(props.map((e) => e[0])) : null;
  const extra = shut ? null : compileNode(node.additionalProperties, ctx);
  // The verdict on an additional key's value, asked once the value itself has
  // been through the pass.
  const holds = ctx.holds !== null && isObj(node.additionalProperties) ? ctx.holds(node.additionalProperties) : null;
  const test = holds !== null;
  const keyed = test || extra !== null || patterns.some((p) => p[1] !== null);
  const dependent = named(entriesOf(node.dependentSchemas));
  const tuple = Array.isArray(node.prefixItems) ? node.prefixItems.map((s) => compileNode(s, ctx)) : [];
  const each = compileNode(node.items, ctx);
  const also = [];
  const apply = (s) => {
    const t = compileNode(s, ctx);
    if (t !== null) { t.share(); also.push(t); }
  };
  if (typeof node.$ref === 'string') apply(ctx.target(node));
  if (Array.isArray(node.allOf)) node.allOf.forEach(apply);
  for (const l of [node.anyOf, node.oneOf]) {
    if (!Array.isArray(l)) continue;
    const branches = l.map((b) => { const t = compileNode(b, ctx); if (t !== null) t.share(); return [branchFacts(b, ctx.target), t]; });
    if (branches.some((b) => b[1] !== null)) {
      also.push((data, depth) => {
        const left = branches.filter((b) => admits(b[0], data));
        if (left.length === 1 && left[0][1] !== null) left[0][1](data, depth);
      });
    }
  }

  // The common node, a closed object and its properties, without the steps
  // it has nothing for.
  if (patterns.length === 0 && !keyed && dependent.length === 0 && tuple.length === 0 && each === null && also.length === 0) {
    body = (data, depth) => {
      if (Array.isArray(data)) return;
      if (allowed !== null) {
        const keys = Object.keys(data);
        for (let i = 0; i < keys.length; i++) if (!allowed.has(keys[i])) delete data[keys[i]];
      } else if (shut) {
        for (const k of Object.keys(data)) delete data[k];
      }
      for (let i = 0; i < below.length; i++) {
        const key = below[i][0];
        if (Object.hasOwn(data, key)) below[i][1](data[key], depth + 1);
      }
    };
    return fn;
  }
  body = (data, depth) => {
    if (Array.isArray(data)) {
      for (let i = 0; i < data.length; i++) {
        const t = i < tuple.length ? tuple[i] : each;
        if (t !== null && t !== undefined) t(data[i], depth + 1);
      }
    } else {
      if (shut) {
        // Own keys only, as Object.keys gives them; an inherited object is
        // not part of the document.
        const keys = Object.keys(data);
        for (let i = 0; i < keys.length; i++) {
          const k = keys[i];
          if (!(allowed !== null && allowed.has(k)) && (patterns.length === 0 || !matchesAny(patterns, k))) delete data[k];
        }
      }
      for (let i = 0; i < below.length; i++) {
        const key = below[i][0];
        if (Object.hasOwn(data, key)) below[i][1](data[key], depth + 1);
      }
      if (keyed) {
        for (const key of Object.keys(data)) {
          let matched = false;
          for (let i = 0; i < patterns.length; i++) {
            if (patterns[i][0].test(key)) { matched = true; if (patterns[i][1] !== null) patterns[i][1](data[key], depth + 1); }
          }
          if ((extra !== null || test) && !matched && !(isObj(node.properties) && Object.hasOwn(node.properties, key))) {
            if (extra !== null) extra(data[key], depth + 1);
            if (test && !holds(data[key])) delete data[key];
          }
        }
      }
      for (let i = 0; i < dependent.length; i++) if (Object.hasOwn(data, dependent[i][0])) dependent[i][1](data, depth + 1);
    }
    for (let i = 0; i < also.length; i++) also[i](data, depth + 1);
  };
  return fn;
}

module.exports = { buildRemover, reachesClosed, pointed, closed, heldBy };
