'use strict'

// The rule `pointer`: which schema a JSON Pointer in a $ref names. RFC 6901,
// section 6: the fragment is percent-decoded first, then split at `/`, then
// `~1` and `~0` are read. Reading the parts first and decoding each one turns
// `a%2Fb` into one name where it is two. A fragment that does not decode (an
// escape that is not two hex digits, bytes that are not UTF-8) is read as
// written: RFC 3986 gives it no meaning, every entry but the interpreted
// engine already read it so, and that one threw URIError out of validate().
//
// `reference` is RFC 6901 written out, and calls nothing of the package. The
// interpreted engine reads some array indexes the RFC does not (APART in
// tests/test_rules_matrix.js); the paths are held to it.

const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k)
const NOTHING = Symbol('nothing')
function follow (root, fragment) {
  let text = fragment
  try { text = decodeURIComponent(fragment) } catch { /* as written */ }
  if (text === '') return root
  if (text[0] !== '/') return NOTHING
  let at = root
  for (const raw of text.slice(1).split('/')) {
    const name = raw.replace(/~1/g, '/').replace(/~0/g, '~')
    if (at === null || typeof at !== 'object') return NOTHING
    if (Array.isArray(at)) { if (!/^(?:0|[1-9][0-9]*)$/.test(name) || !own(at, name)) return NOTHING } else if (!own(at, name)) return NOTHING
    at = at[name]
  }
  return at
}

// Every schema a reference could land on accepts one string of its own, so
// the document accepted says where the reference went.
const is = (name) => ({ const: 'at ' + name })
const NAMES = ['a/b', 'a~b', '%', 'a b', '', '0', '1', '00', '01', '1e0', '-0', ' 1']
const names = (more) => {
  // JSON.parse, for a member named __proto__.
  const m = JSON.parse(JSON.stringify(Object.fromEntries([['a', { b: is('a, then b') }], ...NAMES.map((n) => [n, is(n)])])).slice(0, -1) + (more ? `,${JSON.stringify(more)}:${JSON.stringify(is(more))}` : '') + '}')
  return m
}
const list = [is('item 0'), is('item 1')]
const TARGETS = {
  $defs: (m) => ({ to: '/$defs/', schema: { $defs: m } }),
  definitions: (m) => ({ to: '/definitions/', schema: { definitions: m } }),
  properties: (m) => ({ to: '/$defs/h/properties/', schema: { $defs: { h: { properties: m } } } }),
  allOf: () => ({ to: '/$defs/h/allOf/', array: true, schema: { $defs: { h: { allOf: list } } } }),
  prefixItems: () => ({ to: '/$defs/h/prefixItems/', array: true, schema: { $defs: { h: { prefixItems: list } } } }),
  'items, draft-07': () => ({ to: '/definitions/h/items/', array: true, schema: { $schema: 'http://json-schema.org/draft-07/schema#', definitions: { h: { items: list } } } }),
}
const PARTS = ['a%2Fb', 'a~1b', 'a~0b', 'a%7E1b', '%25', 'a%20b', '', '0', '1', '00', '01', '1e0', '-0', ' 1', '2', 'missing', '__proto__', 'constructor', 'toString', 'length']
const INHERITED = ['__proto__', 'constructor', 'toString']
// Names that hold `%`, and parts that spell them, spell another name, or do
// not decode and are read as written.
const PERCENT_NAMES = ['a%', 'a%25', '%25', '%', 'a%zz', 'a%25zz', 'a%C3', 'a/b%', 'a%2Fb%25', '#', '\udbff%']
const PERCENT_PARTS = ['a%25', 'a%2525', '%2525', 'a%zz', 'a%C3', 'a%', 'a%2Fb%25', 'a%7E1b%25', '%23', '\udbff%', 'a%E0%A4%A']
const PERCENT_LANDINGS = [...PERCENT_NAMES, 'a, then b%']
const percentNames = () => Object.fromEntries([['a', { 'b%': is('a, then b%') }], ...PERCENT_NAMES.map((n) => [n, is(n)])])
const ID = 'http://x.test/r'
const dialectOf = (s) => (s.$schema ? { $schema: s.$schema } : {})
const FORMS = {
  'local, no $id': [(s, f) => ({ ...s, properties: { p: { $ref: '#' + f } } })],
  'local, $id': [(s, f) => ({ $id: ID, ...s, properties: { p: { $ref: '#' + f } } })],
  'absolute': [(s, f) => ({ $id: ID, ...s, properties: { p: { $ref: ID + '#' + f } } })],
  'by document name': [(s, f) => ({ $id: ID, ...s, properties: { p: { $ref: 'r#' + f } } })],
  'into an embedded resource': [(s, f) => { const { $schema, ...rest } = s; const k = $schema ? 'definitions' : '$defs'; return { ...($schema ? { $schema } : {}), $id: ID, [k]: { m: { $id: 'http://x.test/m', ...rest } }, properties: { p: { $ref: 'm#' + f } } } }, (root) => (root.$defs || root.definitions).m],
  // The documents a caller registers: the `schemas` option on every path, and
  // addSchema() on the paths of that name (tests/rules/harness.js).
  'into a registered document': [(s, f) => ({ ...dialectOf(s), $id: ID, properties: { p: { $ref: 'http://x.test/m#' + f } } }), (root, row) => row.registered[0], (s) => [{ $id: 'http://x.test/m', ...s }]],
  'into a document registered by a plain name': [(s, f) => ({ ...dialectOf(s), properties: { p: { $ref: 'shared#' + f } } }), (root, row) => row.registered[0], (s) => [{ $id: 'shared', ...s }]],
}

const schemas = []
const LANDINGS = [...NAMES, 'a, then b', 'item 0', 'item 1', ...INHERITED]
const add = (label, fragment, schema, resource, more) => schemas.push({ label, fragment, schema, resource: resource || ((r) => r), landings: LANDINGS, ...more })
for (const [form, [wrap, resource, register]] of Object.entries(FORMS)) {
  const put = (label, fragment, schema, more) => add(label, fragment, wrap(schema, fragment), resource, register ? { ...more, registered: register(schema) } : more)
  for (const [target, make] of Object.entries(TARGETS)) {
    for (const part of PARTS) {
      const inherited = INHERITED.includes(part)
      const variants = inherited && !make(names()).array ? [[' (own)', names(part)], [' (missing)', names()]] : [['', names()]]
      for (const [note, m] of variants) {
        const t = make(m)
        put(`${form}, ${target}, ${JSON.stringify(part)}${note}`, t.to + part, t.schema)
      }
    }
  }
  for (const target of ['$defs', 'definitions', 'properties']) {
    for (const part of PERCENT_PARTS) { const t = TARGETS[target](percentNames()); put(`${form}, ${target}, ${JSON.stringify(part)}, among names with %`, t.to + part, t.schema, { landings: PERCENT_LANDINGS }) }
  }
  // Where the fragment starts and ends: an encoded first slash is a pointer,
  // an encoded name is the anchor it spells, and a fragment that does not
  // decode is read as written, which names nothing here.
  const defs = { $defs: { foo: { $anchor: 'foo', ...is('foo') } } }
  for (const f of ['%2F$defs%2Ffoo', '/%24defs/foo', '/$defs/%zz', '%zz']) put(`${form}, ${JSON.stringify(f)}`, f, defs)
  put(`${form}, an anchor`, 'foo', defs, { anchor: true })
  put(`${form}, an anchor with an encoded letter`, '%66oo', defs, { anchor: true })
}

module.exports = {
  name: 'pointer',
  schemas,
  documents: (row) => [...row.landings, 'foo', 'no schema here'].map((n) => ['p: at ' + JSON.stringify(n), () => ({ p: 'at ' + n })]).concat([['{}', () => ({})]]),
  reference: (row, document) => {
    if (document.p === undefined) return true
    if (row.anchor) return document.p === 'at foo'
    const t = follow(row.resource(row.schema, row), row.fragment)
    if (t === NOTHING || t === null || typeof t !== 'object') return false
    return t.const === undefined ? true : t.const === document.p
  },
}
