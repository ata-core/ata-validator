'use strict';

// The copy behind parse(): shared by the parse() export of an ahead-of-time
// module (lib/aot-impl.js) and the runtime's Validator#parse (index.js). It
// lives apart from the module emitter so the runtime can use it without
// pulling the emitter, and the safe-regex source it embeds, into a browser
// bundle.

const { compileToJSCodegen, unevalContributions } = require('./js-compiler');
// The schema's own text in the code written here (lib/schema-text.js).
const { heldValue, heldText, plain } = require('./schema-text');

// Emit an expression that rebuilds `access` from the properties the schema
// declares, dropping everything else. This is the sanitising counterpart to
// removeAdditional: instead of enumerating the input and deleting the keys
// that do not belong, it reads only the keys that do. That is O(schema)
// rather than O(input), it leaves the caller's object untouched, and it keeps
// one hidden class instead of walking the object through a transition per
// delete.
//
// Returns null when the clone cannot be proven exact, and the module then
// simply has no parse(). Declining is recoverable; a sanitiser that quietly
// drops a property the schema allows is not.
// Resolve a local JSON pointer ('#', '#/$defs/x', draft-7 '#/definitions/x',
// any '#/...' path) against the schema root. Returns null for anything else:
// external documents, anchors, URNs. Those stay with the runtime engines.
function resolveLocalPointer(root, ref) {
  if (ref === '#') return root;
  if (typeof ref !== 'string' || !ref.startsWith('#/')) return null;
  let cur = root;
  for (const raw of ref.slice(2).split('/')) {
    let seg = raw.replace(/~1/g, '/').replace(/~0/g, '~');
    if (cur === null || typeof cur !== 'object') return null;
    if (!Object.prototype.hasOwnProperty.call(cur, seg)) {
      try { seg = decodeURIComponent(seg); } catch (_) { return null; }
      if (!Object.prototype.hasOwnProperty.call(cur, seg)) return null;
    }
    cur = cur[seg];
  }
  return cur;
}

// Inline local, acyclic $refs before the clone proof runs, so a generated
// schema ($defs + $ref, the shape every schema generator emits) can still get
// a parse(). Only a node that is exactly a $ref plus annotations is replaced;
// a $ref with a constraining sibling, a cycle, an unresolvable target or an
// external reference is left in place, and emitClone declines it as before.
// The walk never mutates its input and never descends into data positions
// (default, const, enum, examples), where an object holding a "$ref" key is
// a value, not a schema.
const _INLINE_ANNOTATIONS = new Set(['$ref', 'title', 'description', '$comment', 'examples', 'deprecated', 'readOnly', 'writeOnly', 'default']);
const _INLINE_DATA_KEYS = new Set(['default', 'const', 'enum', 'examples']);
function inlineRefsForClone(root) {
  const state = { budget: 512 };
  // A schema that embeds another resource (a subschema with its own `$id`)
  // reads a fragment `$ref` inside it against that resource, not against
  // this root, so the pointer resolved here could name a different schema
  // from the one validation applies. No $ref is inlined there; emitClone
  // then declines the $ref as it stands.
  if (embedsResource(root, root, new Set())) return root;
  // The runtime's useDefaults fills a property's default from the schema
  // written under the property, the $ref node with any default next to it,
  // and then the defaults inside the referenced definition, as it fills them
  // inline. The definition's own top-level default is not the property's, so
  // the inlined copy drops that one and keeps everything below it. parse()
  // must stay exactly as generous as validate(); a parse that fills more, or
  // less, is a disagreement.
  const walk = (node, active, inRef) => {
    if (!node || typeof node !== 'object') return node;
    if (Array.isArray(node)) return node.map((n) => walk(n, active, inRef));
    let cur = node;
    let entered = false;
    let siblingDefault;
    while (cur && typeof cur === 'object' && !Array.isArray(cur) && typeof cur.$ref === 'string') {
      for (const k of Object.keys(cur)) if (!_INLINE_ANNOTATIONS.has(k)) return node;
      if (active.has(cur.$ref) || state.budget-- <= 0) return node;
      const target = resolveLocalPointer(root, cur.$ref);
      if (!target || typeof target !== 'object' || Array.isArray(target)) return node;
      if (!entered && !inRef && cur.default !== undefined) siblingDefault = cur.default;
      active = new Set(active);
      active.add(cur.$ref);
      cur = target;
      entered = true;
    }
    const out = {};
    for (const k of Object.keys(cur)) {
      if (entered && k === 'default') continue;
      const v = cur[k];
      // A property named "__proto__" is an own key of the copy: assigned, it
      // set the copy's prototype and the property was gone from parse().
      const w = (_INLINE_DATA_KEYS.has(k) || k === '$defs' || k === 'definitions') ? v : walk(v, active, false);
      // A name Object.prototype carries is written with defineProperty too:
      // once Object.prototype is frozen, an assignment to it throws.
      if (k in Object.prototype) Object.defineProperty(out, k, { value: w, writable: true, enumerable: true, configurable: true });
      else out[k] = w;
    }
    if (siblingDefault !== undefined) out.default = siblingDefault;
    return out;
  };
  return walk(root, new Set(), false);
}

function embedsResource(node, root, seen) {
  if (!node || typeof node !== 'object' || seen.has(node)) return false;
  seen.add(node);
  if (Array.isArray(node)) return node.some((n) => embedsResource(n, root, seen));
  if (node !== root && typeof node.$id === 'string' && !node.$id.startsWith('#')) return true;
  for (const k of Object.keys(node)) {
    if (_INLINE_DATA_KEYS.has(k)) continue;
    if (embedsResource(node[k], root, seen)) return true;
  }
  return false;
}

// The names a node requires through itself and the in-place applicators
// below it (allOf, anyOf, oneOf, if, then, else, dependentRequired and the
// array form of dependencies). Every one has to be a declared property, or
// the copy, which keeps only declared keys, drops a key the schema demands
// and hands back a value validate() refuses. `not` is left out: a name
// required under it is one the value must not carry. Returns false where
// the walk cannot tell: dependentSchemas, the schema form of dependencies,
// or a $ref inside an applicator.
function requiredNames(node, out, depth) {
  if (!node || typeof node !== 'object' || Array.isArray(node)) return true;
  if (depth > 16) return false;
  if (depth > 0 && node.$ref !== undefined) return false;
  if (node.dependentSchemas !== undefined) return false;
  if (Array.isArray(node.required)) for (const n of node.required) out.add(n);
  if (node.dependentRequired && typeof node.dependentRequired === 'object') {
    for (const k of Object.keys(node.dependentRequired)) {
      out.add(k);
      const list = node.dependentRequired[k];
      if (Array.isArray(list)) for (const n of list) out.add(n);
    }
  }
  if (node.dependencies !== undefined) {
    if (!node.dependencies || typeof node.dependencies !== 'object') return false;
    for (const k of Object.keys(node.dependencies)) {
      const v = node.dependencies[k];
      if (!Array.isArray(v)) return false;
      out.add(k);
      for (const n of v) out.add(n);
    }
  }
  for (const k of ['allOf', 'anyOf', 'oneOf']) {
    if (node[k] === undefined) continue;
    if (!Array.isArray(node[k])) return false;
    for (const b of node[k]) if (!requiredNames(b, out, depth + 1)) return false;
  }
  for (const k of ['if', 'then', 'else']) {
    if (node[k] !== undefined && !requiredNames(node[k], out, depth + 1)) return false;
  }
  return true;
}

// The source budget for default values written into one copy. A shared
// definition is inlined at every $ref to it, and its default with it: 200
// references to a 50 KB default made 10 MB of source. Past the budget the
// copy declines, as it does for anything else it cannot do well.
const DEFAULT_SOURCE_BUDGET = 256 * 1024;

// A default as source that builds it fresh on every parse. An object literal
// reads a "__proto__" key as the prototype slot, so a default holding one (an
// own key, as JSON.parse writes it) is rebuilt by JSON.parse from its text:
// as a literal, the filled value had no such key and inherited from the
// default's inner object. Null past the source budget.
function defaultSource(v, budget) {
  const text = JSON.stringify(v);
  const src = v !== null && typeof v === 'object' && text.includes('"__proto__"') ? `JSON.parse(${heldValue(text)})` : heldText(text);
  budget.left -= src.length;
  return budget.left < 0 ? null : src;
}

const PROTO_KEY_NAMES = new Set([...Object.getOwnPropertyNames(Object.prototype), '__proto__']);

function emitClone(node, access, depth, budget) {
  if (!node || typeof node !== 'object') return null;
  if (depth > 12) return null;
  if (budget === undefined) budget = { left: DEFAULT_SOURCE_BUDGET };
  // Only plain object nodes are cloneable, and only when the schema names
  // every property it keeps. A $ref means the set of allowed keys is not
  // this node's to decide. In-place applicators (allOf, anyOf, oneOf,
  // if/then/else) are admitted under the same proof the unevaluated* error
  // generators use: every property name they contribute must already be
  // declared in this node's own `properties`, so they constrain values but
  // never widen the key set. `not` never widens it. `unevaluatedProperties`
  // is admitted only as `false` under that proof, where it is exactly
  // `additionalProperties: false`.
  if (node.$ref || node.patternProperties || node.additionalProperties === true) {
    return null;
  }
  // additionalProperties as a schema is the record shape (z.record and every
  // generator's map type): the key set is open by declaration, so keeping
  // every key is exact, and every undeclared value is rebuilt against that
  // one schema. That is a proof, not a guess, so it is admitted. What stays
  // out: applicators next to a record (a branch could constrain some keys'
  // values beyond the record schema, and the rebuild would ignore it), and
  // `additionalProperties: true`, where the value is unconstrained and this
  // pass only copies what it can name. An open object with no
  // `additionalProperties` at all also stays out, for the original reason:
  // validate() accepts its unknown keys, so a parse() that strips them would
  // silently drop allowed data, and one that keeps them raw would not be a
  // sanitiser.
  const apSchema = (node.additionalProperties && typeof node.additionalProperties === 'object')
    ? node.additionalProperties
    : null;
  if (apSchema) {
    if (node.unevaluatedProperties !== undefined) return null;
    if (node.allOf || node.anyOf || node.oneOf || node.if || node.then || node.else ||
        node.dependentSchemas !== undefined || node.dependencies !== undefined ||
        node.$dynamicRef !== undefined || node.$recursiveRef !== undefined) return null;
  }
  if (node.unevaluatedProperties !== undefined && node.unevaluatedProperties !== false) return null;
  if (node.type !== 'object') return null;
  if (!node.properties && !apSchema) return null;
  const keys = node.properties ? Object.keys(node.properties) : [];
  if (keys.length === 0 && !apSchema) return null;
  if (node.allOf || node.anyOf || node.oneOf || node.if || node.then || node.else ||
      node.unevaluatedProperties === false) {
    if (node.$dynamicRef !== undefined || node.$recursiveRef !== undefined ||
        node.dependentSchemas !== undefined || node.dependencies !== undefined) return null;
    const names = new Set();
    const state = { prefix: 0 };
    for (const k of ['allOf', 'anyOf', 'oneOf']) {
      if (node[k] !== undefined) {
        if (!Array.isArray(node[k])) return null;
        for (const b of node[k]) if (!unevalContributions(b, 'props', names, state, 0)) return null;
      }
    }
    for (const k of ['if', 'then', 'else']) {
      if (node[k] !== undefined && !unevalContributions(node[k], 'props', names, state, 0)) return null;
    }
    for (const n of names) if (!Object.prototype.hasOwnProperty.call(node.properties, n)) return null;
  }
  const required = new Set(Array.isArray(node.required) ? node.required : []);
  // Outside the record shape, where every key is kept, every name the
  // schema requires must be one the copy keeps.
  if (!apSchema) {
    const demanded = new Set();
    if (!requiredNames(node, demanded, 0)) return null;
    for (const n of demanded) if (!node.properties || !Object.prototype.hasOwnProperty.call(node.properties, n)) return null;
  }

  const fixed = [];
  const conditional = [];
  for (const key of keys) {
    const prop = node.properties[key];
    if (!prop || typeof prop !== 'object') return null;
    if (prop.$ref) return null;
    // Without `useDefaults: true` the runtime fills nothing, and neither
    // does the copy: a default is then an annotation here too.
    const dflt = budget.fill === false ? undefined : prop.default;
    // A property that is required and carries a default is the one place the
    // runtime and a raw-input validation disagree: the runtime fills the
    // default before checking `required`, so `{}` validates there and would
    // throw here. Declining keeps parse() exactly as strict as validate().
    if (required.has(key) && dflt !== undefined) return null;
    // A default the property's own schema rejects would make parse() hand
    // back a document validate() refuses: the runtime fills defaults before
    // validating, so it catches the bad default, and a raw-input check here
    // never sees it. Probe the default at emit time and decline when it does
    // not hold, or when the subschema cannot be compiled to check it.
    if (dflt !== undefined) {
      let probe = null;
      try { probe = compileToJSCodegen(prop, null, null); } catch (_) { probe = null; }
      if (!probe || !probe(prop.default)) return null;
    }
    const read = `${access}[${heldValue(key)}]`;
    const value = emitValueExpr(prop, read, depth, budget);
    if (value === null) return null;
    // A plain `"__proto__":` in an object literal is the prototype slot, not
    // a property; `["__proto__"]:` is a property. Only that key is written as
    // a computed one: a literal with computed keys cannot use the engine's
    // literal boilerplate and is built key by key, which made the copy cost
    // about as much as the validation in front of it.
    if (required.has(key)) fixed.push(key === '__proto__' ? `[${heldValue(key)}]: ${value}` : `${heldValue(key)}: ${value}`);
    else conditional.push({ key, value, dflt });
  }
  if (fixed.length === 0 && conditional.length === 0 && !apSchema) return null;

  const tmp = `_c${depth}`;
  // The record loop: every key of the input that is not a declared property
  // is kept, its value rebuilt against the additionalProperties schema. The
  // input is already validated, so every such value satisfies that schema;
  // the rebuild only strips inside it. Defaults under a record value are
  // dropped before emission because the runtime's useDefaults does not fill
  // them there, and parse() must equal validate().data, not improve on it.
  let recordLoop = '';
  if (apSchema) {
    const kVar = `_k${depth}`;
    const vVar = `_v${depth}`;
    const valueExpr = emitValueExpr(apSchema, vVar, depth, budget);
    if (valueExpr === null) return null;
    let skip = '';
    let declSet = '';
    if (keys.length > 8) {
      declSet = `const _d${depth} = new Set(${heldValue(keys)}); `;
      skip = `if (_d${depth}.has(${kVar})) continue; `;
    } else if (keys.length > 0) {
      skip = `if (${keys.map((k) => `${kVar} === ${heldValue(k)}`).join(' || ')}) continue; `;
    }
    // The key comes from the input, so it can be the string "__proto__" (an
    // own key only JSON.parse writes); assignment would hit the prototype
    // setter, so that one key goes through defineProperty, as does any name
    // Object.prototype carries (an assignment to it throws once it is frozen).
    recordLoop = ` ${declSet}for (const ${kVar} of Object.keys(${access})) { ${skip}const ${vVar} = ${access}[${kVar}]; if (${kVar} in Object.prototype) Object.defineProperty(${tmp}, ${kVar}, { value: ${valueExpr}, writable: true, enumerable: true, configurable: true }); else ${tmp}[${kVar}] = ${valueExpr}; }`;
  }

  const literal = `{ ${fixed.join(', ')} }`;
  if (conditional.length === 0 && !recordLoop) return literal;
  // Optional properties are added only when present, so the result never
  // gains a key the input did not have.
  const dfltSrc = [];
  for (const c of conditional) {
    if (c.dflt === undefined) { dfltSrc.push(null); continue; }
    const src = defaultSource(c.dflt, budget);
    if (src === null) return null;
    dfltSrc.push(src);
  }
  const adds = conditional
    .map(({ key, value, dflt }, i) => {
      // Object.hasOwn, not `in`: `in` also answers for what the instance
      // inherits, so a property named `constructor` would copy the inherited
      // function into the output that validate().data does not carry. And a
      // key named `__proto__` cannot be written by assignment, which hits
      // the prototype setter; defineProperty writes an own key.
      // So does any other name Object.prototype carries: once it is frozen an
      // assignment to such a name throws.
      const assign = PROTO_KEY_NAMES.has(key)
        ? `Object.defineProperty(${tmp}, ${heldValue(key)}, { value: ${value}, writable: true, enumerable: true, configurable: true });`
        : `${tmp}[${heldValue(key)}] = ${value};`;
      // `in`, then hasOwnProperty. The prototype test the generators write
      // before it does not fold to a constant here, where the copy is a
      // function of its own: as Object.getPrototypeOf it was a call per
      // optional key (Validator.parse on the contact form 1.38 of the
      // __proto__ form, 1.18 with hasOwnProperty alone), and the accessor
      // passes an own data property named __proto__.
      const k = heldValue(key);
      const own = PROTO_KEY_NAMES.has(key)
        ? `Object.prototype.hasOwnProperty.call(${access}, ${k})`
        : `(${k} in ${access} && Object.prototype.hasOwnProperty.call(${access}, ${k}))`;
      const set = `if (${own}) ${assign}`;
      // The default is emitted as source inside the call, so an object or
      // array default is a fresh value on every parse, never shared state.
      if (dflt === undefined) return set;
      // A key holding undefined takes the default, as the defaults pass
      // fills it.
      const present = `if (${access}[${k}] !== undefined && ${own}) ${assign}`;
      const setDflt = PROTO_KEY_NAMES.has(key)
        ? `Object.defineProperty(${tmp}, ${heldValue(key)}, { value: ${dfltSrc[i]}, writable: true, enumerable: true, configurable: true });`
        : `${tmp}[${heldValue(key)}] = ${dfltSrc[i]};`;
      return `${present} else ${setDflt}`;
    })
    .join(' ');
  return `(function(){ const ${tmp} = ${literal}; ${adds}${recordLoop} return ${tmp}; })()`;
}

// The value dispatch shared by declared properties and the record loop. A
// value is copyable only when the emitter can name everything that may live
// under it: a primitive holds nothing, an object with declared properties or
// a record schema is rebuilt the same way, an array of primitives has
// nowhere to hide a key. A $ref, a composition or an untyped node could all
// carry keys this code cannot see, and copying the reference would smuggle
// them into a value that claims to be sanitised, so the caller declines the
// whole clone instead.
const _CLONE_PRIMITIVE = new Set(['string', 'number', 'integer', 'boolean', 'null']);
// Whether every value this schema accepts is a primitive, so a copy has
// nothing inside it to strip and takes the value as it is. A primitive type
// says so directly. With no type, an enum or const whose values are all
// primitives says so too: `{ enum: ['USD', 'EUR'] }` is how such a field is
// usually written, and it declined parse() for the whole schema. So does an
// anyOf or oneOf whose every branch says so: a value that passes matched one
// of them. `number | null` arrives from zod's JSON Schema in that form.
function isPrimitiveOnly(s) {
  if (!s || typeof s !== 'object' || s.$ref) return false;
  if (s.type !== undefined) {
    const types = Array.isArray(s.type) ? s.type : [s.type];
    return types.every((t) => _CLONE_PRIMITIVE.has(t));
  }
  const isPrim = (v) => v === null || (typeof v !== 'object' && typeof v !== 'function');
  if (Array.isArray(s.enum) && s.enum.length > 0 && s.enum.every(isPrim) && s.const === undefined) return true;
  if (s.const !== undefined && isPrim(s.const) && s.enum === undefined) return true;
  for (const k of ['anyOf', 'oneOf']) {
    if (Array.isArray(s[k]) && s[k].length > 0 && s[k].every(isPrimitiveOnly)) return true;
  }
  return false;
}

function emitValueExpr(prop, read, depth, budget) {
  if (!prop || typeof prop !== 'object') return null;
  if (prop.$ref) return null;
  // Positions named by prefixItems (or the array form of items, which
  // normalization turns into prefixItems) each have their own schema, and
  // copying them all with the strategy for `items` handed back an object in
  // a prefix slot as the input's own reference, its undeclared keys kept.
  // A tuple of primitives, with nothing or primitives after it, has nowhere
  // to hide a key, and is copied as a fresh array like any other.
  if (prop.prefixItems !== undefined || Array.isArray(prop.items)) {
    const tuple = Array.isArray(prop.prefixItems) ? prop.prefixItems : prop.items;
    const rest = Array.isArray(prop.items) ? prop.additionalItems : prop.items;
    if (prop.type === 'array' && Array.isArray(tuple) && tuple.every(isPrimitiveOnly) &&
        (rest === false || (rest !== undefined && isPrimitiveOnly(rest)))) return `${read}.slice()`;
    return null;
  }
  if (isPrimitiveOnly(prop)) return read;
  // A value checked with `instanceof` (the keyword @ata-project/keywords adds)
  // is an instance of a class, such as a Date, not a JSON object whose keys
  // the schema declares. It is carried over as it is, the way zod hands back
  // a Date; copying its declared keys would turn a Date into {}.
  if (prop.instanceof !== undefined) return read;
  const isRecordable = (s) => s.properties ||
    (s.additionalProperties && typeof s.additionalProperties === 'object');
  if (prop.type === 'object' && isRecordable(prop)) {
    return emitClone(prop, read, depth + 1, budget);
  }
  if (prop.type === 'array' && prop.items && typeof prop.items === 'object' &&
      !Array.isArray(prop.items)) {
    const it = prop.items;
    // A fresh array, not the input's: handing the same array back let a
    // caller who changed the copy change the input with it.
    if (isPrimitiveOnly(it)) return `${read}.slice()`;
    if (it.type === 'object' && isRecordable(it)) {
      const el = '_e' + depth;
      const inner = emitClone(it, el, depth + 1, budget);
      if (!inner) return null;
      return `${read}.map((${el}) => (${inner}))`;
    }
  }
  return null;
}

// The copy as an expression over `data`, or null where the kept key set is
// not provable. `fill`: whether the copy writes a missing property's
// default, as the runtime does only under `useDefaults: true`.
// `cloneExprHeld` is the text as the writers here put it together, with the
// schema's names and values in the alphabet of lib/schema-text.js, for a
// writer that turns its whole text back (lib/aot-impl.js). `cloneExprFor` is
// the expression itself, for a caller outside them (ata-validator/ir's parse).
function cloneExprHeld(schema, fill) {
  if (!schema || typeof schema !== 'object') return null;
  return emitClone(inlineRefsForClone(schema), 'data', 0, { left: DEFAULT_SOURCE_BUDGET, fill: fill === true });
}
function cloneExprFor(schema, fill) { return plain(cloneExprHeld(schema, fill)); }

module.exports = { cloneExprFor, cloneExprHeld, emitClone, inlineRefsForClone, resolveLocalPointer };
