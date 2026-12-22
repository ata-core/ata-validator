'use strict';

const ATA_VERSION = require('./version');

// Schema -> TypeScript type declaration.
// Emits an interface or type alias for each top-level schema, plus
// `isValid` (type predicate) and `validate` signatures.
//
// Scope: the common shapes in real-world APIs.
//   - type: string | number | integer | boolean | null | array | object
//   - properties + required (required field narrows to required, optional to optional)
//   - enum (narrows to literal union)
//   - const (narrows to literal)
//   - items (array element type)
//   - oneOf / anyOf (union)
//   - $ref to local $defs (resolved by name)
// Falls back to `unknown` for shapes we cannot represent.

function renderValueType(schema, defs, depth = 0) {
  if (depth > 32) return 'unknown';
  if (schema === true) return 'unknown';
  if (schema === false) return 'never';
  if (typeof schema !== 'object' || schema === null) return 'unknown';

  // $ref to local $defs
  if (schema.$ref) {
    const m = schema.$ref.match(/^#\/(?:\$defs|definitions)\/(.+)$/);
    if (m && defs && (m[1] in {} ? Object.hasOwn(defs, m[1]) : defs[m[1]])) return toTypeName(m[1]);
    return 'unknown';
  }

  // const narrows to literal
  if (schema.const !== undefined) return renderLiteral(schema.const);

  // enum narrows to literal union
  if (Array.isArray(schema.enum)) {
    return schema.enum.map(renderLiteral).join(' | ') || 'never';
  }

  // oneOf / anyOf → union
  if (Array.isArray(schema.oneOf)) {
    return schema.oneOf.map((s) => renderValueType(s, defs, depth + 1)).join(' | ') || 'unknown';
  }
  if (Array.isArray(schema.anyOf)) {
    return schema.anyOf.map((s) => renderValueType(s, defs, depth + 1)).join(' | ') || 'unknown';
  }

  // type
  const t = schema.type;
  if (Array.isArray(t)) {
    return t.map((tt) => renderValueType({ ...schema, type: tt }, defs, depth + 1)).join(' | ');
  }

  if (t === 'string') return 'string';
  if (t === 'number' || t === 'integer') return 'number';
  if (t === 'boolean') return 'boolean';
  if (t === 'null') return 'null';

  if (t === 'array') {
    const items = schema.items;
    const prefix = Array.isArray(schema.prefixItems) ? schema.prefixItems : null;

    if (prefix) {
      const prefixTypes = prefix.map((s) => renderValueType(s, defs, depth + 1));
      const minItems = typeof schema.minItems === 'number' ? schema.minItems : 0;
      // Elements before minItems are required; the remainder are optional
      // because JSON Schema does not require prefixItems to be present.
      const elements = prefixTypes.map((t, i) => (i < minItems ? t : `${t}?`));
      if (items === false) {
        return `[${elements.join(', ')}]`;
      }
      if (items === undefined || items === true) {
        return `[${elements.join(', ')}, ...unknown[]]`;
      }
      if (typeof items === 'object' && items !== null) {
        const rest = renderValueType(items, defs, depth + 1);
        const restType = rest.includes(' | ') ? `(${rest})` : rest;
        return `[${elements.join(', ')}, ...${restType}[]]`;
      }
    }

    if (items === false) return 'never[]';
    if (items === undefined || items === true) return 'unknown[]';
    const inner = renderValueType(items, defs, depth + 1);
    return inner.includes(' | ') ? `Array<${inner}>` : `${inner}[]`;
  }

  if (t === 'object' || (!t && schema.properties)) {
    return renderObject(schema, defs, depth + 1);
  }

  return 'unknown';
}

function renderObject(schema, defs, depth) {
  const props = schema.properties || {};
  const required = new Set(schema.required || []);
  const keys = Object.keys(props);
  if (keys.length === 0) {
    if (schema.additionalProperties === false) return 'Record<string, never>';
    const ap = schema.additionalProperties;
    if (ap && typeof ap === 'object') {
      return `Record<string, ${renderValueType(ap, defs, depth + 1)}>`;
    }
    return 'Record<string, unknown>';
  }
  // Each property's type is rendered once and the index signature below
  // reuses the text; rendering it again there doubled the work per level.
  const types = keys.map((k) => renderValueType(props[k], defs, depth + 1));
  const lines = keys.map((k, i) => {
    const opt = required.has(k) ? '' : '?';
    const safeKey = /^[A-Za-z_$][\w$]*$/.test(k) ? k : JSON.stringify(k);
    const doc = renderJsDoc(props[k], '  ');
    return `${doc}  ${safeKey}${opt}: ${types[i]};`;
  });
  // extra keys when additionalProperties is present as a schema or true
  const extra = schema.additionalProperties;
  if (extra && typeof extra === 'object') {
    // TypeScript requires the index signature to be a supertype of every
    // named property's emitted type. Widen to a union covering each property
    // type, plus undefined when any property is optional. A property whose
    // type is an object literal is not repeated in the union: with one at
    // every level the output doubled per level (2^levels characters) and a
    // 22-level chain did not finish. `unknown` covers it.
    const widen = new Set();
    widen.add(renderValueType(extra, defs, depth + 1));
    let hasOptional = false;
    for (let i = 0; i < keys.length; i++) {
      widen.add(types[i].includes('{') ? 'unknown' : types[i]);
      if (!required.has(keys[i])) hasOptional = true;
    }
    if (hasOptional) widen.add('undefined');
    const indexType = widen.has('unknown') ? 'unknown' : Array.from(widen).join(' | ');
    lines.push(`  [key: string]: ${indexType};`);
  } else if (extra !== false) {
    // JSON Schema accepts extra keys by default. Emit a permissive index
    // signature so tsc does not reject excess properties that the runtime
    // would consider valid.
    lines.push(`  [key: string]: unknown;`);
  }
  return `{\n${lines.join('\n')}\n}`;
}

function renderLiteral(v) {
  if (v === null) return 'null';
  if (typeof v === 'string') return JSON.stringify(v);
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  return 'unknown';
}

function toTypeName(name) {
  const cleaned = String(name).replace(/[^A-Za-z0-9_]/g, '_');
  if (cleaned === '') return '_Anon';
  if (/^[0-9]/.test(cleaned)) return `_${cleaned}`;
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

// Build a JSDoc block that captures the description plus any runtime-only
// constraints the TypeScript type cannot express (minLength, format, range,
// etc.). Editors and TypeDoc surface these on hover, so authors can see what
// the schema requires even though tsc does not enforce it.
// Text from the schema inside a block comment: a `*/` in a pattern, a format,
// a default or an example closed the comment and the rest of the value was
// read as a declaration. The slash is escaped, which a comment reader shows
// as written.
function commentSafe(s) {
  return String(s).replace(/\*\//g, '*\\/');
}

function renderJsDoc(schema, indent) {
  if (!schema || typeof schema !== 'object') return '';

  let description = '';
  if (typeof schema.description === 'string' && schema.description.length > 0) {
    description = commentSafe(schema.description);
  }

  const tags = [];
  const numKeys = ['minLength', 'maxLength', 'minItems', 'maxItems', 'minProperties', 'maxProperties',
    'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'multipleOf'];
  for (const k of numKeys) {
    if (typeof schema[k] === 'number') tags.push(`@${k} ${schema[k]}`);
  }
  if (typeof schema.pattern === 'string') tags.push(`@pattern ${commentSafe(schema.pattern)}`);
  if (typeof schema.format === 'string') tags.push(`@format ${commentSafe(schema.format)}`);
  if (schema.uniqueItems === true) tags.push('@uniqueItems');
  if (schema.deprecated === true) tags.push('@deprecated');
  if (schema.default !== undefined) {
    try { tags.push(`@default ${commentSafe(JSON.stringify(schema.default))}`); } catch (_) {}
  }
  if (Array.isArray(schema.examples) && schema.examples.length > 0) {
    try { tags.push(`@example ${commentSafe(JSON.stringify(schema.examples[0]))}`); } catch (_) {}
  }

  if (description === '' && tags.length === 0) return '';

  if (description !== '' && tags.length === 0) {
    return `${indent}/** ${description} */\n`;
  }

  const lines = [`${indent}/**`];
  if (description !== '') lines.push(`${indent} * ${description}`);
  if (description !== '' && tags.length > 0) lines.push(`${indent} *`);
  for (const t of tags) lines.push(`${indent} * ${t}`);
  lines.push(`${indent} */`);
  return lines.join('\n') + '\n';
}

// Public: given a schema and optional type name, return a .d.ts source.
function toTypeScript(schema, opts) {
  const options = opts || {};
  const rootName = toTypeName(options.name || 'Data');
  // Whether the module beside these types exports applyDefaults (lib/aot-impl.js).
  const fill = options.applyDefaults === true;
  const defs = schema && (schema.$defs || schema.definitions);

  const defLines = [];
  if (defs && typeof defs === 'object') {
    for (const [defName, defSchema] of Object.entries(defs)) {
      const body = renderValueType(defSchema, defs, 0);
      defLines.push(`export type ${toTypeName(defName)} = ${body};`);
    }
  }

  const rootType = renderValueType(schema, defs, 0);
  const rootDoc = renderJsDoc(schema, '');
  // Use `interface` only for a pure object literal; otherwise fall back to
  // `type`. Catches cases like `{...}[]` (array of object) and `Record<...>`
  // which are valid TS but cannot be expressed as an interface body.
  const isPureObjectLiteral = rootType.startsWith('{') && rootType.endsWith('}') && !rootType.includes(' | ');
  const rootDecl = isPureObjectLiteral
    ? `${rootDoc}export interface ${rootName} ${rootType}`
    : `${rootDoc}export type ${rootName} = ${rootType};`;

  return `// Auto-generated by ata-validator ${ATA_VERSION}, do not edit.
${defLines.length ? defLines.join('\n\n') + '\n\n' : ''}${rootDecl}

export interface ValidationError {
  keyword?: string;
  instancePath?: string;
  schemaPath?: string;
  params?: Record<string, unknown>;
  message?: string;
}

export interface ValidResult {
  valid: true;
  errors: readonly never[];
}
export interface InvalidResult {
  valid: false;
  errors: readonly ValidationError[];
}
export type Result = ValidResult | InvalidResult;

export declare function isValid(data: unknown): data is ${rootName};
export declare function validate(data: unknown): Result;
${fill ? `/** Fills in the schema's \`default\` values where a key is missing, as the runtime Validator does before checking. Call it before validate() for the runtime's answer. */
export declare function applyDefaults(data: unknown): void;
` : ''}export declare const schemaHash: string;
export declare const ataVersion: string;
declare const _default: { validate: typeof validate; isValid: typeof isValid; ${fill ? 'applyDefaults: typeof applyDefaults; ' : ''}schemaHash: typeof schemaHash; ataVersion: typeof ataVersion };
export default _default;
`;
}

module.exports = { toTypeScript };
