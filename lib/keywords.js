'use strict';

// Custom keywords for `new Validator(schema, { keywords })`.
//
// A definition is one of:
//   fn                                    shorthand for { validate: fn }
//   { validate(value, data, parent) }     called per value
//   { compile(value, parent) -> fn }      called once per schema node, the
//                                         returned function per value
//   { macro(value, parent) -> schema }    the returned schema is applied in
//                                         place, and the keyword reports an
//                                         error of its own when it fails
// with optional `dataContext: true`: the per-value function is also given
// `{ instancePath, parentData, parentDataProperty, rootData }`, as the default
// validator's keywords are, so it can read or change the value where it sits
// (validate(value, data, parent, ctx), or the compiled fn(data, ctx)). Such a
// schema runs on the interpreted engine's collecting walk, which knows where
// every value is.
// with optional `type`: a JSON Schema type name or a list of them. A typed
// keyword is skipped for data of any other type, which is what makes
// `{ type: 'number', ... }` safe next to `type: ['number', 'string']`.
//
// Schemas that use a registered keyword run on the interpreted engine, so
// every applicator around the custom check keeps its specification meaning.
// A function cannot be carried into a standalone module, so the ahead-of-time
// paths refuse these options instead of emitting a module that would ignore
// the keyword.

const RESERVED = new Set(['$id', '$schema', '$ref', '$defs', '$anchor', '$dynamicRef', '$dynamicAnchor', '$vocabulary', '$comment', 'definitions', 'type', 'enum', 'const', 'properties', 'patternProperties', 'additionalProperties', 'required', 'items', 'prefixItems', 'additionalItems', 'contains', 'allOf', 'anyOf', 'oneOf', 'not', 'if', 'then', 'else', 'format', 'pattern', 'unevaluatedProperties', 'unevaluatedItems', 'dependentSchemas', 'dependentRequired', 'dependencies', 'propertyNames', 'propertyDependencies', 'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'multipleOf', 'minLength', 'maxLength', 'minItems', 'maxItems', 'uniqueItems', 'minContains', 'maxContains', 'minProperties', 'maxProperties']);

// Normalize a caller's `{ name: def }` map into `{ name: { types, validate,
// compile, macro } }`. Throws on a definition that has no way to run, so a
// keyword that would otherwise be ignored is never accepted quietly.
function normalizeKeywords(defs) {
  if (!defs || typeof defs !== 'object') return null;
  const names = Object.keys(defs);
  if (names.length === 0) return null;
  const out = Object.create(null);
  for (const name of names) {
    const raw = defs[name];
    const def = typeof raw === 'function' ? { validate: raw } : raw;
    if (!def || typeof def !== 'object') {
      throw new Error(`keyword "${name}": definition must be a function or an object`);
    }
    if (RESERVED.has(name)) {
      throw new Error(`keyword "${name}" is a JSON Schema keyword and cannot be redefined`);
    }
    const hasValidate = typeof def.validate === 'function';
    const hasCompile = typeof def.compile === 'function';
    const hasMacro = typeof def.macro === 'function';
    if (!hasValidate && !hasCompile && !hasMacro) {
      throw new Error(
        `keyword "${name}": definition needs validate, compile or macro` +
        (typeof def.code === 'function' ? ' (code-generating keywords are not supported)' : ''),
      );
    }
    let types = null;
    if (def.type !== undefined) {
      types = Array.isArray(def.type) ? def.type.slice() : [def.type];
      for (const t of types) {
        if (typeof t !== 'string') throw new Error(`keyword "${name}": type must be a string or a list of strings`);
      }
    }
    KIND.set(name, 0);
    KEYS.add(name);
    out[name] = {
      name,
      types,
      validate: hasValidate ? def.validate : null,
      compile: hasCompile ? def.compile : null,
      macro: hasMacro ? def.macro : null,
      dataContext: def.dataContext === true,
      // Order among the custom keywords of one node, as the default
      // validator's keywords declare it: `before` names a keyword this one
      // runs ahead of, `post` runs it after the others.
      before: typeof def.before === 'string' ? def.before : null,
      post: def.post === true,
    };
  }
  return out;
}

// Does the schema, or any subschema of it, use a registered keyword? Walks
// every object and array so keywords inside applicators and definitions are
// found too. Property names under `properties` are not keywords, so that map
// is descended into without reading its keys as keywords.
function schemaUsesKeywords(schema, keywords) {
  if (!keywords) return false;
  const seen = new Set();
  const walk = (node, keysAreNames) => {
    if (node === null || typeof node !== 'object') return false;
    if (seen.has(node)) return false;
    seen.add(node);
    if (Array.isArray(node)) {
      for (const item of node) if (walk(item, false)) return true;
      return false;
    }
    for (const key of Object.keys(node)) {
      if (!keysAreNames && keywords[key] !== undefined) return true;
      const v = node[key];
      if (v !== null && typeof v === 'object') {
        if (walk(v, !keysAreNames && KIND.get(key) === 2)) return true;
      }
    }
    return false;
  };
  return walk(schema, false);
}

// What a key's value is, for `assertFormat: false` (_deepCloneWithSymbols in
// lib/validator-core.js): 2 a map of names that holds schemas, 0 data, which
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

module.exports = { KIND, unlisted, normalizeKeywords, schemaUsesKeywords };
