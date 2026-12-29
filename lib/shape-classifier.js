'use strict';

// Classifies a JSON Schema into one of three execution tiers:
//   0 - simple object or top-level primitive, fast-path validator
//   1 - nested objects/arrays, no composition, generic interpreter
//   2 - composition, $ref, dynamic, etc. -> existing codegen
//
// Tier 0/1 validators are BOOLEAN only. Error-returning paths stay on codegen.

const PRIMITIVE_TYPES = new Set(['string', 'number', 'integer', 'boolean']);

// Meta keywords that are always safe to see at any node (annotations, no validation impact)
const META_KEYS = new Set([
  '$schema', '$id', '$comment',
  'title', 'description', 'default', 'examples', 'deprecated', 'readOnly', 'writeOnly',
]);

const TIER0_OBJECT_ALLOWED = new Set([
  'type', 'properties', 'required', 'additionalProperties',
  ...META_KEYS,
]);

const TIER0_PRIMITIVE_ALLOWED = new Set([
  'type', 'enum', 'const',
  'minLength', 'maxLength',
  'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum',
  'multipleOf', 'format',
  ...META_KEYS,
]);

const MAX_TIER0_PROPS = 10;
const MAX_TIER0_ENUM = 256;

function isPrimitiveType(t) {
  return typeof t === 'string' && PRIMITIVE_TYPES.has(t);
}

function isPrimitiveEnumValue(v) {
  const t = typeof v;
  return v === null || t === 'string' || t === 'number' || t === 'boolean';
}

// A node of `enum` or `const` alone, no type: the values decide, as the full
// engines decide it (enumMember, deepEqual), and every value is a primitive,
// so a Set lookup or a === is the whole check. Form fields are written this
// way often (`{ enum: ['TR', 'DE'] }`, `{ const: true }`), and one of them
// sent the whole object to the slower engines.
const TIER0_UNTYPED_ALLOWED = new Set(['enum', 'const', ...META_KEYS]);

function isTier0Primitive(schema) {
  if (typeof schema !== 'object' || schema === null || Array.isArray(schema)) return false;
  if (!isPrimitiveType(schema.type)) {
    if (schema.type !== undefined || (schema.enum === undefined && schema.const === undefined)) return false;
    for (const k of Object.keys(schema)) {
      if (!TIER0_UNTYPED_ALLOWED.has(k)) return false;
    }
  }
  for (const k of Object.keys(schema)) {
    // A length that is not a number (`maxLength: '1'`) is compared by the full
    // engines. Tier 0 read it as no length and accepted what they refuse.
    if (!TIER0_PRIMITIVE_ALLOWED.has(k) || (k.endsWith('Length') && typeof schema[k] !== 'number')) return false;
  }
  if (schema.enum !== undefined) {
    if (!Array.isArray(schema.enum)) return false;
    if (schema.enum.length === 0 || schema.enum.length > MAX_TIER0_ENUM) return false;
    for (const v of schema.enum) {
      if (!isPrimitiveEnumValue(v)) return false;
    }
  }
  if (schema.const !== undefined && !isPrimitiveEnumValue(schema.const)) return false;
  // `format` on a string, by name: tier 0 checks it with the table the
  // interpreted engine reads (formats.formatChecks) or the caller's own
  // function. A format on another type is a compat check for numbers, which
  // the full engines handle.
  if (schema.format !== undefined && (schema.type !== 'string' || typeof schema.format !== 'string')) return false;
  return true;
}

function isTier0Object(schema) {
  if (schema.type !== 'object') return false;
  for (const k of Object.keys(schema)) {
    if (!TIER0_OBJECT_ALLOWED.has(k)) return false;
  }
  const ap = schema.additionalProperties;
  if (ap !== undefined && ap !== true && ap !== false) return false;
  if (schema.required !== undefined) {
    if (!Array.isArray(schema.required)) return false;
    for (const r of schema.required) if (typeof r !== 'string') return false;
  }
  const props = schema.properties;
  // The tier-0 validator checks presence through the per-property constraints,
  // so a required name with no entry in properties was never checked at all:
  // `{ type: 'object', required: ['id'] }` accepted `{}` until the schema moved
  // to generated code, and for good when the generator declined it.
  if (schema.required !== undefined) {
    for (const r of schema.required) {
      if (props === undefined || props === null || typeof props !== 'object' || !Object.prototype.hasOwnProperty.call(props, r)) return false;
    }
  }
  if (props === undefined) return true;
  if (typeof props !== 'object' || props === null || Array.isArray(props)) return false;
  const keys = Object.keys(props);
  if (keys.length > MAX_TIER0_PROPS) return false;
  for (const k of keys) {
    if (!isTier0Primitive(props[k])) return false;
  }
  return true;
}

function classify(schema) {
  const simple = typeof schema === 'object' && schema !== null && !Array.isArray(schema) && (isTier0Primitive(schema) || isTier0Object(schema));
  return { tier: simple ? 0 : 2, plan: null };
}

module.exports = {
  classify,
  MAX_TIER0_PROPS,
  MAX_TIER0_ENUM,
  PRIMITIVE_TYPES,
};
