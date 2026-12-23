// Schemas whose documents break several keywords at once, from a seed: every
// applicator, references by pointer, by anchor, by $dynamicRef and into
// registered documents, both spellings of the definitions, and lists of more
// than 32 errors (the sort of lib/rejections.js changes algorithm there).
// Rows of [schema, documents, options, registered documents], all JSON.
export function rows (seed, count) {
  const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296
  const int = (n) => Math.floor(rnd() * n)
  const pick = (a) => a[int(a.length)]
  const chance = (p) => rnd() < p
  const NAMES = ['a', 'b', 'c', 'name', 'id', 'tags', 'x-y', 'a/b', 'm~n', 'zeta', 'alpha', '']
  const shuffle = (a) => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = int(i + 1); [a[i], a[j]] = [a[j], a[i]] } return a }
  let old = false
  // What a reference may name: 2 anything, 1 (inside a definition) only those
  // that hold no reference, 0 (inside those) none, so that no schema applies
  // itself to the value it stands at. `#` below a property is the recursion.
  let reach = 2
  const at = (n, make) => { const was = reach; reach = n; try { return make() } finally { reach = was } }
  const ref = () => reach === 1
    ? pick(old ? [{ $ref: '#/$defs/d0' }] : [{ $ref: '#/$defs/d0' }, { $dynamicRef: '#dyn' }, { $ref: '#dyn' }])
    : old
    ? { $ref: pick(['#/$defs/d0', '#/$defs/d1', '#/$defs/d2', 'urn:ext#/$defs/e']) }
    : pick([{ $ref: '#/$defs/d' + int(3) }, { $ref: '#anc' }, { $ref: '#dyn' }, { $dynamicRef: '#dyn' }, { $dynamicRef: '#anc' }, { $dynamicRef: '#/$defs/d1' }, { $ref: 'urn:ext#/$defs/e' }, { $ref: 'urn:ext#eanc' }, { $ref: 'urn:ext' }, { $ref: 'urn:in' }, { $dynamicRef: 'urn:ext#dyn' }])
  // A reference with neighbors on either side of it, as a schema has them.
  const beside = (s) => { const o = {}; for (const [k, v] of shuffle([...Object.entries(s), ['minLength', 9], ['minimum', 50], ['maxProperties', 0]]).slice(0, 4)) o[k] = v; return { ...o, ...s } }
  const leaf = () => reach && chance(0.35) ? (chance(0.4) && !old ? beside(ref()) : ref()) : pick([
    { type: 'string', minLength: 3, pattern: '^[a-z]+$', maxLength: 5 }, { type: 'integer', minimum: 5, multipleOf: 3, maximum: 9 }, { enum: ['red', 'green'] },
    { format: 'email', type: 'string', minLength: 20 }, { const: 1 }, { type: ['number', 'null'], exclusiveMinimum: 2 }, { type: 'boolean' },
    { minItems: 2, type: 'array', uniqueItems: true, items: { type: 'integer', minimum: 3 }, contains: { const: 7 } }])
  const node = (d) => {
    if (d <= 0 || chance(0.3)) return leaf()
    const s = {}
    const list = (n) => Array.from({ length: n }, () => node(d - 1))
    const make = {
      type: () => pick(['object', 'object', ['object', 'array']]),
      properties: () => Object.fromEntries(shuffle(NAMES).slice(0, 2 + int(4)).map((k) => [k, reach === 2 && chance(0.05) ? { $ref: '#' } : node(d - 1)])),
      required: () => shuffle(NAMES).slice(0, 3),
      additionalProperties: () => chance(0.5) ? false : leaf(),
      unevaluatedProperties: () => old || 'additionalProperties' in s ? undefined : false,
      unevaluatedItems: () => old ? undefined : leaf(),
      allOf: () => list(2), anyOf: () => list(2 + int(2)), oneOf: () => list(2),
      if: () => { s.then = node(d - 1); s.else = node(d - 1); return { required: [pick(NAMES)] } },
      patternProperties: () => ({ '^a': leaf(), 'a$': leaf() }),
      dependentRequired: () => old ? undefined : { [pick(NAMES)]: [pick(NAMES), pick(NAMES)] },
      dependentSchemas: () => old ? undefined : { [pick(NAMES)]: node(d - 1) },
      minProperties: () => 6, maxProperties: () => 1,
      propertyNames: () => ({ maxLength: 3, pattern: '^[a-m]' }),
      not: () => ({ required: [pick(NAMES)] }),
      items: () => node(d - 1),
      prefixItems: () => old ? undefined : [leaf(), leaf()],
      $ref: () => old || !reach ? undefined : ref().$ref,
      $dynamicRef: () => old || !reach ? undefined : ref().$dynamicRef,
    }
    for (const k of shuffle(Object.keys(make))) if (chance(0.42)) { const v = make[k](); if (v !== undefined) s[k] = v }
    return s
  }
  const val = (d) => pick([1, 7, 4.5, 'ab', 'ABCDEFG', 'red', 'x@y.zz', null, true, [1, 1, 'x'], [7, 3], {}, ...(d > 0 ? [doc(d - 1), doc(d - 1), [doc(d - 1), doc(d - 1)]] : [])])
  const doc = (d) => Object.fromEntries(shuffle(NAMES).slice(0, int(8)).map((k) => [k, val(d)]))
  const out = []
  for (let i = 0; i < count; i++) {
    old = chance(0.2)
    let s; let ext
    const long = chance(0.12)
    const flat = () => at(0, leaf)
    const one = () => at(1, () => node(1))
    const defs = () => ({ d0: flat(), d1: one(), d2: at(1, () => ({ allOf: [leaf(), leaf()] })) })
    if (old) {
      s = { ...node(3), $defs: defs() }
      ext = { $id: 'urn:ext', $defs: { e: one(), ...defs() } }
    } else {
      s = { ...node(3), $defs: { ...defs(), a: { $anchor: 'anc', ...one() }, y: { $dynamicAnchor: 'dyn', ...at(0, () => node(1)) }, n: { $id: 'urn:in', $defs: { ...defs(), a: { $anchor: 'anc', type: 'string' }, y: { $dynamicAnchor: 'dyn', type: 'integer', minimum: 40 } }, ...one() } } }
      ext = { ...one(), $id: 'urn:ext', $defs: { e: one(), ...defs(), a: { $anchor: 'anc', type: 'string' }, b: { $anchor: 'eanc', ...one() }, y: { $dynamicAnchor: 'dyn', type: 'integer', minimum: 40 } } }
      if (chance(0.5)) s.$id = 'urn:root'
    }
    if (long) s = { ...s, items: node(1), type: 'array', allOf: [{ items: node(1) }, { minItems: 99 }] }
    if (old) {
      const back = (x) => ({ ...JSON.parse(JSON.stringify(x).replaceAll('$defs', 'definitions')), $schema: 'http://json-schema.org/draft-07/schema#' })
      s = back(s); ext = back(ext)
    }
    const docs = Array.from({ length: 5 }, () => long ? Array.from({ length: 12 + int(30) }, () => val(1)) : chance(0.85) ? doc(2) : val(1))
    out.push([s, docs, pick([{}, {}, { richErrors: false }, { verbose: true }]), [ext]])
  }
  return out
}
