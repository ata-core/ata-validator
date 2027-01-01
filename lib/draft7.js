'use strict'

// draft-06 is read through the same rules: it differs from draft-07 only in
// lacking `if`/`then`/`else` (and the content and readOnly annotations), so a
// draft-06 schema is a draft-07 schema with those three keywords inert. Before
// this, a draft-06 schema was read under 2020-12 and its tuple `items`,
// `additionalItems` and `dependencies` were not applied: 30 cases of the
// official draft-06 suite accepted documents they must reject.
const { draftCode } = require('./dialect')

// Draft-07, or draft-06, which is read through the same rules.
function isDraft7(schema) {
  const code = draftCode(schema && schema.$schema)
  return code === 1 || code === 2
}

// `force` applies the draft-07 rules to a document that declares no dialect
// of its own, which is how a retrieved schema inherits the root's draft.
// `draft6` says the document, or the root it inherits from, is draft-06.
// `draft4`: draft-04, read as draft-06 plus its own differences (below).
const PLAIN_NAME_ID = /^#[A-Za-z][A-Za-z0-9_.:-]*$/
function normalizeDraft7(schema, force, draft6, draft4) {
  if (!force && !isDraft7(schema)) return schema
  const code = draftCode(schema.$schema), d4 = draft4 === true || code === 4
  _normalize(schema, d4 || draft6 === true || code === 2, d4)
  return schema
}

// Keywords that may sit next to `$ref` in draft-07 without being applied:
// definitions are addressable by pointer, annotations are inert.
const REF_SIBLINGS_KEPT = new Set(['$ref', '$defs', 'definitions', '$schema', '$comment', 'title', 'description', 'examples', 'default', 'readOnly', 'writeOnly'])

function _normalize(schema, d6, d4) {
  if (typeof schema !== 'object' || schema === null) return

  // draft-06 has no conditional: `if`, `then` and `else` are unknown keywords
  // there, so they are dropped rather than applied.
  if (d6) { delete schema.if; delete schema.then; delete schema.else }

  // draft-04 names a schema's identifier `id`, and has none of draft-06's
  // `const`, `contains` or `propertyNames`: unknown keywords there.
  if (d4) {
    delete schema.const; delete schema.contains; delete schema.propertyNames
    if (typeof schema.id === 'string' && schema.$id === undefined && typeof schema.$ref !== 'string') schema.$id = schema.id
    delete schema.id
  }

  // In draft-07 an object with `$ref` is that reference and nothing else:
  // sibling keywords, `$id` included, are ignored. Dropping them here gives
  // every engine the same reading without each having to know the draft.
  if (typeof schema.$ref === 'string') {
    for (const key of Object.keys(schema)) {
      if (!REF_SIBLINGS_KEPT.has(key)) delete schema[key]
    }
  }

  // A fragment-only `$id` is a plain-name anchor in draft-07; 2020-12 spells
  // it `$anchor`, which every engine already resolves.
  if (typeof schema.$id === 'string' && PLAIN_NAME_ID.test(schema.$id)) {
    if (schema.$anchor === undefined) schema.$anchor = schema.$id.slice(1)
    delete schema.$id
  }

  // definitions → $defs
  if (schema.definitions && !schema.$defs) {
    schema.$defs = schema.definitions
    delete schema.definitions
  }

  // dependencies → dependentSchemas + dependentRequired
  if (schema.dependencies) {
    for (const [key, value] of Object.entries(schema.dependencies)) {
      // defineProperty: a dependency on a property named "__proto__" is an
      // own key here, where assignment would set the map's prototype.
      const target = Array.isArray(value) ? 'dependentRequired' : 'dependentSchemas'
      if (!schema[target]) schema[target] = {}
      Object.defineProperty(schema[target], key, { value, writable: true, enumerable: true, configurable: true })
    }
    delete schema.dependencies
  }

  // items (array form) → prefixItems + items/additionalItems swap
  if (Array.isArray(schema.items)) {
    schema.prefixItems = schema.items
    if (schema.additionalItems !== undefined) {
      schema.items = schema.additionalItems
      delete schema.additionalItems
    } else {
      delete schema.items
    }
  }

  // Recurse into object-valued sub-schemas
  for (const key of D7_OBJ_SUBS) {
    const m = schema[key]
    if (m && typeof m === 'object') {
      for (const k in m) {
        if (!Object.prototype.hasOwnProperty.call(m, k)) continue
        const v = m[k]
        if (typeof v === 'object' && v !== null) _normalize(v, d6, d4)
      }
    }
  }

  // Recurse into array-valued sub-schemas
  for (const key of D7_ARR_SUBS) {
    const a = schema[key]
    if (Array.isArray(a)) {
      for (let i = 0; i < a.length; i++) {
        const v = a[i]
        if (typeof v === 'object' && v !== null) _normalize(v, d6, d4)
      }
    }
  }

  // Recurse into single sub-schemas
  for (const key of D7_SINGLE_SUBS) {
    const v = schema[key]
    if (typeof v === 'object' && v !== null) _normalize(v, d6, d4)
  }
}
// The schema-bearing keywords _normalize walks, built once rather than per node.
const D7_OBJ_SUBS = ['properties', 'patternProperties', '$defs', 'definitions', 'dependentSchemas']
const D7_ARR_SUBS = ['allOf', 'anyOf', 'oneOf', 'prefixItems']
const D7_SINGLE_SUBS = ['items', 'contains', 'not', 'if', 'then', 'else', 'additionalProperties', 'propertyNames']

// OpenAPI `nullable: true` is not JSON Schema. Convert it to a union with
// 'null' (`{ type: 'X', nullable: true }` -> `{ type: ['X', 'null'] }`), the
// same shape AJV produces under its `nullable` option. Recurses only through
// schema-bearing keywords so it never touches data values (default, const, etc.).

// draft-04 spelled the exclusive bounds as booleans modifying `minimum` and
// `maximum`; every dialect since spells them as the bound itself. The engines
// read the numeric form, and the codegen path compared the value against the
// boolean directly, so `true` became 1: a schema saying "below 5, exclusive"
// rejected 1 and a schema saying "above 3, exclusive" accepted 3. Rewriting
// the pair here gives every engine the same numeric keyword, which is also
// what makes the two agree.
function normalizeExclusiveBounds(schema) {
  _walkExclusive(schema, new Set())
  return schema
}

function _walkExclusive(node, seen) {
  if (typeof node !== 'object' || node === null) return
  if (Array.isArray(node)) {
    for (const item of node) _walkExclusive(item, seen)
    return
  }
  if (seen.has(node)) return
  seen.add(node)

  if (typeof node.exclusiveMinimum === 'boolean') {
    if (node.exclusiveMinimum === true && typeof node.minimum === 'number') {
      node.exclusiveMinimum = node.minimum
      delete node.minimum
    } else {
      // `false` restates the inclusive bound, and a boolean with no bound
      // beside it says nothing at all.
      delete node.exclusiveMinimum
    }
  }
  if (typeof node.exclusiveMaximum === 'boolean') {
    if (node.exclusiveMaximum === true && typeof node.maximum === 'number') {
      node.exclusiveMaximum = node.maximum
      delete node.maximum
    } else {
      delete node.exclusiveMaximum
    }
  }

  for (const key of Object.keys(node)) _walkExclusive(node[key], seen)
}

function normalizeNullable(schema) {
  if (typeof schema !== 'object' || schema === null) return schema
  const st = { seen: new Set(), refs: [] }
  _normalizeNullable(schema, st)
  // A local `$ref` can point anywhere in the document, an OpenAPI
  // `components` section among them, where the walk over subschema keywords
  // does not go. A schema reached that way is a schema all the same, and its
  // `nullable` is folded too.
  while (st.refs.length > 0) {
    const target = _localTarget(schema, st.refs.pop())
    if (typeof target === 'object' && target !== null && !Array.isArray(target)) _normalizeNullable(target, st)
  }
  return schema
}

function _localTarget(root, ref) {
  if (ref === '#') return root
  if (!ref.startsWith('#/')) return undefined
  let node = root
  for (const raw of ref.slice(2).split('/')) {
    let seg = raw.replace(/~1/g, '/').replace(/~0/g, '~')
    if (seg.includes('%')) { try { seg = decodeURIComponent(seg) } catch { return undefined } }
    if (node === null || typeof node !== 'object' || !Object.prototype.hasOwnProperty.call(node, seg)) return undefined
    node = node[seg]
  }
  return node
}

// The spelling of a local reference the engines are given. The rule is
// splitFragment's (lib/interpreter-core.js): the fragment percent-decoded
// whole, once, and one that does not decode taken as written. What that reads
// is written back with `%25` for each `%` it holds and no other escape, so a
// reader that decodes the whole fragment and one that decodes each name after
// the split find the same names, neither can meet an escape that does not
// decode, and `100%25` is not decoded twice. Rewriting the result again
// changes nothing.
function readFragment(ref) {
  let read = ref
  try { read = decodeURIComponent(ref) } catch {}
  return read.indexOf('%') === -1 ? read : read.replace(/%/g, '%25')
}

function _normalizeNullable(schema, st) {
  if (typeof schema !== 'object' || schema === null) return
  if (st.seen.has(schema)) return
  st.seen.add(schema)

  if (schema.nullable === true && schema.type !== undefined) {
    if (Array.isArray(schema.type)) {
      if (!schema.type.includes('null')) schema.type = schema.type.concat('null')
    } else {
      schema.type = [schema.type, 'null']
    }
  }
  if ('nullable' in schema) delete schema.nullable
  // A fragment-only `$id` (`#name`) is draft-07's spelling of an anchor, and
  // schemas that declare no dialect are written with it too. normalizeDraft7
  // folds it into `$anchor` under a declared older dialect; without one each
  // engine read it its own way: the code generators took it as an anchor on
  // the root and the root's definitions only, and where such a schema
  // referred to itself they wrote nothing at the cycle, so every constraint
  // past the first level was dropped and the document accepted. Folded here,
  // on the walk every dialect runs, there is one spelling for every engine.
  if (typeof schema.$id === 'string' && PLAIN_NAME_ID.test(schema.$id)) {
    if (schema.$anchor === undefined) schema.$anchor = schema.$id.slice(1)
    delete schema.$id
  }
  // A JSON Pointer in a URI fragment is percent-encoded, so a definition named
  // `Node<Row>` is reached by `#/definitions/Node%3CRow%3E` (RFC 6901, section
  // 6). Every engine and every pass has a reader of its own, and they parted
  // on the text as written: one decoded the fragment whole, one each name
  // after the split, one not at all, and one threw for an escape that does
  // not decode. Rewritten here, on the walk every normalization runs, each of
  // them is given one spelling (readFragment below) and reads it the same way.
  if (typeof schema.$ref === 'string' && schema.$ref.charCodeAt(0) === 35 && schema.$ref.indexOf('%') > 0) schema.$ref = readFragment(schema.$ref)
  if (typeof schema.$ref === 'string' && schema.$ref.charCodeAt(0) === 35) st.refs.push(schema.$ref)

  for (const key of D7_OBJ_SUBS) {
    const m = schema[key]
    if (m && typeof m === 'object') {
      for (const k in m) {
        if (!Object.prototype.hasOwnProperty.call(m, k)) continue
        const v = m[k]
        if (typeof v === 'object' && v !== null) _normalizeNullable(v, st)
      }
    }
  }
  for (const key of D7_ARR_SUBS) {
    const a = schema[key]
    if (Array.isArray(a)) {
      for (let i = 0; i < a.length; i++) {
        const v = a[i]
        if (typeof v === 'object' && v !== null) _normalizeNullable(v, st)
      }
    }
  }
  for (const key of NULLABLE_SINGLE_SUBS) {
    const v = schema[key]
    if (typeof v === 'object' && v !== null) _normalizeNullable(v, st)
  }
}
const NULLABLE_SINGLE_SUBS = ['items', 'contains', 'not', 'if', 'then', 'else', 'additionalProperties', 'propertyNames', 'unevaluatedItems', 'unevaluatedProperties']

// Draft 2019-09 differs from 2020-12, which every engine here reads, in two
// places: the array form of `items` with `additionalItems` (2020-12 spells
// them `prefixItems` and `items`), and `$recursiveRef`/`$recursiveAnchor`,
// which 2020-12 generalised into `$dynamicRef`/`$dynamicAnchor`. Both are
// rewritten to the 2020-12 spelling. Before, a 2019-09 schema was read as
// 2020-12 as written, and 38 cases of the official 2019-09 suite accepted
// documents they must reject.
//
// The recursive pair maps one to one: a resource whose root says
// `$recursiveAnchor: true` gets a `$dynamicAnchor` of a reserved name, and
// `$recursiveRef: "#"` becomes a `$dynamicRef` to that name when its resource
// carries the anchor, and a plain `$ref: "#"` when it does not, which is what
// 2019-09 says it means then. The outward search for the outermost anchored
// resource is the same rule in both drafts.
const RECURSIVE_ANCHOR = '__ata_recursive_anchor'

const SUB_OBJECT = ['properties', 'patternProperties', '$defs', 'definitions', 'dependentSchemas']
const SUB_ARRAY = ['allOf', 'anyOf', 'oneOf', 'prefixItems', 'items']
const SUB_SINGLE = ['items', 'additionalItems', 'contains', 'not', 'if', 'then', 'else', 'additionalProperties',
  'propertyNames', 'unevaluatedItems', 'unevaluatedProperties', 'contentSchema']

function normalizeDraft2019(schema) {
  _normalize2019(schema, schema, false)
  return schema
}

function _normalize2019(node, resourceRoot, isRoot) {
  if (typeof node !== 'object' || node === null || Array.isArray(node)) return
  // A subschema with its own `$id` starts a new resource.
  const root = !isRoot && typeof node.$id === 'string' && !node.$id.startsWith('#') ? node : resourceRoot
  if (node.$recursiveAnchor === true && node === root) node.$dynamicAnchor = RECURSIVE_ANCHOR
  delete node.$recursiveAnchor
  if (typeof node.$recursiveRef === 'string') {
    if (node.$recursiveRef === '#' && root.$dynamicAnchor === RECURSIVE_ANCHOR) node.$dynamicRef = '#' + RECURSIVE_ANCHOR
    else if (node.$ref === undefined) node.$ref = node.$recursiveRef
    delete node.$recursiveRef
  }
  // Recurse before the items rewrite, so tuple members are walked as members.
  for (const key of SUB_OBJECT) {
    const sub = node[key]
    if (sub && typeof sub === 'object') for (const v of Object.values(sub)) _normalize2019(v, root, false)
  }
  for (const key of SUB_ARRAY) {
    if (Array.isArray(node[key])) for (const v of node[key]) _normalize2019(v, root, false)
  }
  for (const key of SUB_SINGLE) {
    const sub = node[key]
    if (sub && typeof sub === 'object' && !Array.isArray(sub)) _normalize2019(sub, root, false)
  }
  if (Array.isArray(node.items)) {
    node.prefixItems = node.items
    if (node.additionalItems !== undefined) { node.items = node.additionalItems; delete node.additionalItems } else delete node.items
  } else {
    delete node.additionalItems
  }
}

// draftCode is lib/dialect.js's, for the entries that take the normalizers.
module.exports = { draftCode, isDraft7, normalizeDraft2019, normalizeDraft7, normalizeNullable, normalizeExclusiveBounds }
