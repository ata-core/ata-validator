'use strict'

// The rule `pointer`: which schema a JSON Pointer in a $ref names. RFC 6901,
// section 6: the fragment is percent-decoded first, then split at `/`, then
// `~1` and `~0` are read. Reading the parts first and decoding each one turns
// `a%2Fb` into one name where it is two.
//
// `reference` is RFC 6901 written out, and calls nothing of the package. The
// interpreted engine reads some array indexes and inherited names the RFC does
// not (APART in tests/test_rules_matrix.js); the paths are held to it.

const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k)
const NOTHING = Symbol('nothing')
function follow (root, fragment) {
  let text
  try { text = decodeURIComponent(fragment) } catch { return NOTHING }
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
const PARTS = ['a%2Fb', 'a~1b', 'a~0b', 'a%7E1b', '%25', 'a%20b', '', '0', '1', '00', '01', '1e0', '-0', ' 1', '2', 'missing', '__proto__', 'constructor', 'length']
const ID = 'http://x.test/r'
const FORMS = {
  'local, no $id': [(s, f) => ({ ...s, properties: { p: { $ref: '#' + f } } })],
  'local, $id': [(s, f) => ({ $id: ID, ...s, properties: { p: { $ref: '#' + f } } })],
  'absolute': [(s, f) => ({ $id: ID, ...s, properties: { p: { $ref: ID + '#' + f } } })],
  'by document name': [(s, f) => ({ $id: ID, ...s, properties: { p: { $ref: 'r#' + f } } })],
  'into an embedded resource': [(s, f) => { const { $schema, ...rest } = s; const k = $schema ? 'definitions' : '$defs'; return { ...($schema ? { $schema } : {}), $id: ID, [k]: { m: { $id: 'http://x.test/m', ...rest } }, properties: { p: { $ref: 'm#' + f } } } }, (root) => (root.$defs || root.definitions).m],
}

const schemas = []
const LANDINGS = [...NAMES, 'a, then b', 'item 0', 'item 1', '__proto__', 'constructor']
const add = (label, fragment, schema, resource, more) => schemas.push({ label, fragment, schema, resource: resource || ((r) => r), landings: LANDINGS, ...more })
for (const [form, [wrap, resource]] of Object.entries(FORMS)) {
  for (const [target, make] of Object.entries(TARGETS)) {
    for (const part of PARTS) {
      const inherited = part === '__proto__' || part === 'constructor'
      const variants = inherited && !make(names()).array ? [[' (own)', names(part)], [' (missing)', names()]] : [['', names()]]
      for (const [note, m] of variants) {
        const t = make(m)
        add(`${form}, ${target}, ${JSON.stringify(part)}${note}`, t.to + part, wrap(t.schema, t.to + part), resource)
      }
    }
  }
  // Where the fragment starts and ends: an encoded first slash is a pointer,
  // an encoded name is the anchor it spells, and a fragment that does not
  // decode names nothing.
  const defs = { $defs: { foo: { $anchor: 'foo', ...is('foo') } } }
  for (const f of ['%2F$defs%2Ffoo', '/%24defs/foo', '/$defs/%zz', '%zz']) add(`${form}, ${JSON.stringify(f)}`, f, wrap(defs, f), resource)
  add(`${form}, an anchor`, 'foo', wrap(defs, 'foo'), resource, { anchor: true })
  add(`${form}, an anchor with an encoded letter`, '%66oo', wrap(defs, '%66oo'), resource, { anchor: true })
}

module.exports = {
  name: 'pointer',
  schemas,
  documents: (row) => [...row.landings, 'foo', 'no schema here'].map((n) => ['p: at ' + JSON.stringify(n), () => ({ p: 'at ' + n })]).concat([['{}', () => ({})]]),
  reference: (row, document) => {
    if (document.p === undefined) return true
    if (row.anchor) return document.p === 'at foo'
    const t = follow(row.resource(row.schema), row.fragment)
    if (t === NOTHING || t === null || typeof t !== 'object') return false
    return t.const === undefined ? true : t.const === document.p
  },
}
