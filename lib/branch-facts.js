'use strict';
// What a value must hold to for a branch of `anyOf` or `oneOf` to take it, read
// off the branch without validating: its types, a `const` or an `enum`, and the
// properties that have one. The coerceTypes pass (lib/mutators.js) and the
// removeAdditional pass (lib/remove-additional.js) go into a branch where these
// leave the value no other.
const { isObj, entriesOf } = require('./defaults-core');

function fitsType(v, t) {
  return t === "null" ? v === null
    : t === "array" ? Array.isArray(v)
    : t === "object" ? isObj(v) && !Array.isArray(v)
    : t === "integer" ? Number.isInteger(v)
    : t === "number" ? Number.isFinite(v)
    : typeof v === t;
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

module.exports = { fitsType, typesOf, inPlace, scalarsOf, branchFacts, admits };
