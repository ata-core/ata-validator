// The schemas the server-bundle figures in docs/server-bundles.md are measured
// on: a generated layer of small JSON Schema objects of the kind a server keeps
// for its routes. Entities with number bounds, enums, a format or two and tag
// lists, list responses that hold an entity, query objects, tagged unions,
// write bodies, path parameters and summaries, some referring to a shared
// `Money` object through `$defs`. Deterministic: the same seed gives the same
// schemas byte for byte. Names and fields are made here.
//
// `generate()` returns { schemas, docs }: every schema by name, in the order it
// was made, and for each an accepted document and a rejected one. The rejected
// document gives the last property a value of the wrong type. Both verdicts are
// confirmed with the Validator handed in, so a schema whose documents do not
// read as intended is dropped rather than measured.

const SAFE = 9007199254740991
const PATTERNS = {
  email: "^(?!\\.)(?!.*\\.\\.)([A-Za-z0-9_'+\\-\\.]*)[A-Za-z0-9_+-]@([A-Za-z0-9][A-Za-z0-9\\-]*\\.)+[A-Za-z]{2,}$",
  uuid: '^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$',
  date: '(?:(?:\\d\\d[2468][048]|\\d\\d[13579][26]|\\d\\d0[48]|[02468][048]00|[13579][26]00)-02-29|\\d{4}-(?:(?:0[13578]|1[02])-(?:0[1-9]|[12]\\d|3[01])|(?:0[469]|11)-(?:0[1-9]|[12]\\d|30)|(?:02)-(?:0[1-9]|1\\d|2[0-8])))',
  time: '(?:(?:[01]\\d|2[0-3]):[0-5]\\d(?::[0-5]\\d(?:\\.\\d+)?)?(?:Z))',
}
const FORMATS = {
  uuid: () => ({ type: 'string', format: 'uuid', pattern: PATTERNS.uuid }),
  email: () => ({ type: 'string', format: 'email', pattern: PATTERNS.email }),
  uri: () => ({ type: 'string', format: 'uri' }),
  'date-time': () => ({ type: 'string', format: 'date-time', pattern: `^${PATTERNS.date}T${PATTERNS.time}$` }),
  date: () => ({ type: 'string', format: 'date', pattern: `^${PATTERNS.date}$` }),
}
const DIALECT = 'https://json-schema.org/draft/2020-12/schema'

export function generate (Validator, count = 200) {
  let seed = 20261210
  const rnd = () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296 }
  const pick = (a) => a[Math.floor(rnd() * a.length)]
  const int = (lo, hi) => lo + Math.floor(rnd() * (hi - lo + 1))
  const NOUNS = 'product category brand seller review basket coupon campaign banner widget slot filter facet price stock badge label image video rating question answer address order shipment refund wallet point ticket store collection'.split(' ')
  const FIELDS = 'title name slug code note text label summary caption hint'.split(' ')
  const NUMS = 'count total amount score weight rank quantity limit offset depth width height discount ratio'.split(' ')
  const ENUMS = [['asc', 'desc'], ['active', 'passive', 'draft', 'archived'], ['web', 'ios', 'android'], ['small', 'medium', 'large'], ['price', 'rating', 'newest', 'bestseller', 'relevance'], ['tr', 'en', 'de', 'ar'], ['standard', 'express', 'pickup'], ['card', 'wallet', 'transfer', 'installment', 'cash', 'point']]
  const cap = (s) => s[0].toUpperCase() + s.slice(1)

  // A field: [name, schema, required]. The draws are made in a fixed order, so
  // the order of the calls below is part of the set's definition.
  const str = () => { const minLength = int(1, 3); const maxLength = pick([32, 64, 120, 255, 500]); return { type: 'string', minLength, maxLength } }
  const num = () => {
    const a = pick([1, 5, 100, 1000]); const lo = int(0, 5); const hi = pick([10, 50, 100, 500])
    return pick([
      { type: 'integer', minimum: 0, maximum: SAFE },
      { type: 'number', minimum: 0, maximum: a },
      { type: 'integer', exclusiveMinimum: 0, maximum: SAFE },
      { type: 'integer', minimum: lo, maximum: hi },
      { type: 'number', minimum: 0 },
    ])
  }
  const fmt = () => FORMATS[pick(['uuid', 'email', 'uri', 'date-time', 'date'])]()
  const nullable = (s) => ({ anyOf: [s, { type: 'null' }] })
  const id = () => ({ type: 'integer', exclusiveMinimum: 0, maximum: SAFE })
  const strings = (maxLength, maxItems) => ({ maxItems, type: 'array', items: maxLength ? { type: 'string', maxLength } : { type: 'string' } })
  const used = new Set()
  const fieldName = (pool) => { for (;;) { const n = pick(pool) + pick(['', '', 'Id', 'Count', 'Value', 'Min', 'Max']); if (!used.has(n)) { used.add(n); return n } } }
  const object = (fields) => {
    const properties = {}; const required = []
    for (const [k, s, req] of fields) { properties[k] = s; if (req) required.push(k) }
    return { type: 'object', properties, required, additionalProperties: false }
  }
  const MONEY = object([['amount', { type: 'number', minimum: 0 }, true], ['currency', { type: 'string', enum: ['TRY', 'EUR', 'USD'] }, true]])
  const root = (s) => {
    const out = { $schema: DIALECT, ...s }
    if (JSON.stringify(s).includes('"#/$defs/Money"')) out.$defs = { Money: MONEY }
    return out
  }

  const schemas = {}
  const modules = []
  let pre = 9
  for (let m = 0; m < 53 && Object.keys(schemas).length < count; m++) {
    const noun = NOUNS[m % NOUNS.length] + (m >= NOUNS.length ? String(Math.floor(m / NOUNS.length) + 1) : '')
    const N = cap(noun)
    const n = m < 46 ? 5 : 4
    let ref = null
    if (m > 0) ref = pick(modules.filter((x) => x.flat))
    const status = { type: 'string', enum: pick(ENUMS) }
    const kind = { type: 'string', enum: pick(ENUMS) }
    // 1. the entity
    used.clear()
    const ent = [['id', id(), true]]
    { const k = pick(FIELDS); ent.push([k, str(), true]) }
    ent.push(['status', status, true])
    used.add('id'); used.add('status')
    for (let i = int(1, 3); i > 0; i--) { const k = fieldName(NUMS); const s = num(); ent.push([k, s, !(rnd() < 0.3)]) }
    if (rnd() < 0.6) { const k = pick(['createdAt', 'updatedAt', 'ref', 'contact', 'link']); const s = fmt(); ent.push([k, rnd() < 0.5 ? nullable(s) : s, true]) }
    if (rnd() < 0.5) ent.push(['tags', strings(40, int(5, 30)), true])
    let nested = false
    if (ref && rnd() < 0.3) { nested = true; ent.push([ref.entity[0].toLowerCase() + ref.entity.slice(1), ref.schema, !(rnd() < 0.4)]) }
    if (m % 9 === 3) ent.push(['price', { $ref: '#/$defs/Money' }, true])
    const entity = object(ent)
    schemas[N] = root(entity)
    // 2. the query object
    used.clear()
    const q = [['page', { type: 'integer', minimum: 1, maximum: SAFE }, true]]
    if (rnd() < 0.75) q.push(['size', { type: 'integer', minimum: 1, maximum: pick([50, 100, 200]) }, true])
    if (rnd() < 0.2) q.push([noun + 'Id', id(), !(rnd() < 0.5)])
    if (rnd() < 0.1) q.push([fieldName(NUMS), { type: 'number', minimum: 0 }, false])
    if (rnd() < 0.35) q.push([pick(['onlyActive', 'withStock', 'expand', 'preview']), { type: 'boolean' }, false])
    q.push(['sort', kind, false], ['q', { type: 'string', minLength: 1, maxLength: 64 }, false])
    if (pre > 0 && m % 6 === 1) { pre--; q.push(['ids', strings(0, 50), false]) }
    schemas[N + 'Query'] = root(object(q))
    // 3. the list response
    schemas[N + 'List'] = root(object([['items', { maxItems: pick([50, 100, 200]), type: 'array', items: entity }, true], ['total', { type: 'integer', minimum: 0, maximum: SAFE }, true], ['page', { type: 'integer', minimum: 1, maximum: SAFE }, true], ['hasNext', { type: 'boolean' }, true]]))
    // 4. a tagged union or a write body
    if (m % 3 === 0) {
      const tag = (v) => ['type', { type: 'string', const: v }, true]
      schemas[N + 'Event'] = root({ oneOf: [
        object([tag('created'), ['id', id(), true], ['at', FORMATS['date-time'](), true]]),
        object([tag('updated'), ['id', id(), true], ['fields', { minItems: 1, type: 'array', items: { type: 'string' } }, true]]),
        object([tag('removed'), ['id', id(), true], ['reason', { type: 'string', maxLength: 200 }, false]]),
      ] })
    } else {
      used.clear()
      const b = []
      { const k = pick(FIELDS); b.push([k, str(), true]) }
      b.push(['kind', kind, true])
      for (let i = int(1, 3); i > 0; i--) { const k = fieldName(NUMS); const s = num(); b.push([k, s, !(rnd() < 0.4)]) }
      if (rnd() < 0.4) b.push(['meta', { type: 'object', propertyNames: { type: 'string' }, additionalProperties: { anyOf: [{ type: 'string' }, { type: 'number' }, { type: 'boolean' }] } }, false])
      schemas[N + 'Body'] = root(object(b))
    }
    // 5. path parameters or a summary
    if (n === 5) {
      if (m % 2 === 0) schemas[N + 'Params'] = root(object([['id', id(), true], ['locale', { type: 'string', enum: ['tr', 'en', 'de', 'ar'] }, false]]))
      else { const k = pick(NUMS); const s = num(); schemas[N + 'Summary'] = root(object([['id', id(), true], ['status', status, true], [k, s, true], ['updatedAt', nullable(FORMATS['date-time']()), true]])) }
    }
    modules.push({ entity: N, schema: entity, flat: !nested && m % 9 !== 3 })
  }
  const names = Object.keys(schemas).slice(0, count)
  const out = { schemas: {}, docs: {} }
  for (const name of names) {
    const s = schemas[name]
    const v = new Validator(s)
    const valid = make(s, s)
    if (!v.validate(valid).valid) continue
    const invalid = structuredClone(valid)
    const keys = Object.keys(invalid); const k = keys[keys.length - 1]
    invalid[k] = typeof invalid[k] === 'number' ? 'x' : typeof invalid[k] === 'string' ? 7 : typeof invalid[k] === 'boolean' ? 'no' : 7
    if (v.validate(invalid).valid) continue
    out.schemas[name] = s
    out.docs[name] = { valid, invalid }
  }
  return out
}

const SAMPLE = { email: 'someone@example.com', 'date-time': '2026-12-10T10:20:30Z', uri: 'https://example.com/a/b?c=1', uuid: '123e4567-e89b-42d3-a456-426614174000', date: '2026-12-10' }
function make (s, root) {
  if (s.$ref) return make(root.$defs[s.$ref.split('/').pop()], root)
  if (s.const !== undefined) return s.const
  if (s.enum) return s.enum[0]
  if (s.anyOf) return make(s.anyOf[0], root)
  if (s.oneOf) return make(s.oneOf[0], root)
  switch (s.type) {
    case 'object': { const o = {}; for (const [k, v] of Object.entries(s.properties || {})) o[k] = make(v, root); if (!s.properties && s.additionalProperties && typeof s.additionalProperties === 'object') o.key = make(s.additionalProperties, root); return o }
    case 'array': { const n = Math.max(s.minItems || 0, 2); return Array.from({ length: n }, () => make(s.items || {}, root)) }
    case 'integer': case 'number': return s.exclusiveMinimum !== undefined ? s.exclusiveMinimum + 1 : s.minimum !== undefined ? s.minimum : s.maximum !== undefined ? Math.min(1, s.maximum) : 1
    case 'string': return s.format ? SAMPLE[s.format] : 'abcdefgh'.slice(0, Math.max(s.minLength || 1, 3)).padEnd(s.minLength || 1, 'x')
    case 'boolean': return true
    case 'null': return null
    default: return 'x'
  }
}
