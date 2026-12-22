'use strict'

// One Validator gives one answer for a document, however many calls it had,
// however many schemas the process built before, and whichever engine is on.
//
// A schema's keyword that listing the schema's names does not give (an own
// property that is not enumerable, a getter of a class, an inherited one)
// was read by generated code, by its name, and passed over by the engines that
// list a node's names. In a process that had built sixteen schemas
// `new Validator(Object.defineProperty({}, 'minimum', { value: 2 }))` accepted
// 1 for 64 calls and refused it from the 65th, and with code generation
// blocked it accepted 1 for good. A cache by the schema's JSON text, which
// shows no such keyword, gave it the answer of a schema without one.
//
// Every row runs in eight child processes: 0 or 20 schemas built before, code
// generation on or blocked, the small twin on or off. Every one of 200 calls is
// held to the answer, not only those beside the 64th.
//
//   node tests/test_one_answer.js

const assert = require('node:assert')
const { spawnSync } = require('node:child_process')
const path = require('node:path')

const ROOT = path.join(__dirname, '..')
const CALLS = 200
const PROXY = /\| an answering proxy(?: with has)? \|/
const APART = 66

if (process.argv[2] !== 'cell') {
  let bad = 0; const cells = []
  for (const built of [0, 20]) {
    for (const blocked of [false, true]) {
      for (const twin of [true, false]) {
        const r = spawnSync(process.execPath, [...(blocked ? ['--disallow-code-generation-from-strings'] : []), __filename, 'cell', String(built), blocked ? 'blocked' : 'eval', twin ? 'twin' : 'no twin'], { encoding: 'utf8', env: { ...process.env, ATA_NO_SMALL_TWIN: twin ? '' : '1' }, maxBuffer: 1 << 28 })
        const at = r.stdout.indexOf('ANSWERS ')
        process.stdout.write(at < 0 ? r.stdout : r.stdout.slice(0, at))
        if (at >= 0) cells.push(JSON.parse(r.stdout.slice(at + 8)))
        if (r.status !== 0) { bad++; process.stdout.write(`${built} built before, ${blocked ? 'blocked' : 'eval'}, ${twin ? 'twin' : 'no twin'}: exit ${r.status}, signal ${r.signal}, ${r.error || 'no spawn error'}\n${r.stderr}`) }
      }
    }
  }
  assert.strictEqual(bad, 0, `${bad} of 8 processes failed`)
  // The first answers for ordinary schemas, one process against another. A
  // document that answers for a name it does not own is read otherwise by
  // the interpreted engine, and only such a document.
  const apart = Object.keys(cells[0]).filter((row) => cells.some((c) => c[row] !== cells[0][row]))
  const other = apart.filter((row) => !PROXY.test(row))
  assert.deepStrictEqual(other, [], 'the engines give different answers')
  assert.strictEqual(apart.length, APART, `${apart.length} rows of an answering proxy differ between processes, ${APART} known: lower the number if fewer`)
  console.log(`test_one_answer: ok, ${Object.keys(cells[0]).length} ordinary rows alike in 8 processes but ${apart.length} of an answering proxy`)
  return
}

const BUILT = Number(process.argv[3]); const BLOCKED = process.argv[4] === 'blocked'; const TWIN = process.argv[5] === 'twin'
const { S, CASES, SHAPES, PLACES } = require('./_hidden_keywords.js')
const J = JSON.stringify

// The count of schemas a process has met is the package's own, so "0 built
// before" is a package loaded anew every few rows, with a little room under
// the sixteen.
let ata = null; let left = 0; let twins = 0
function pkg (n) {
  if (ata === null || (BUILT === 0 && left < n)) {
    for (const k of Object.keys(require.cache)) if (k.startsWith(ROOT) && !k.startsWith(__dirname) && k.endsWith('.js') && !k.includes('node_modules')) delete require.cache[k]
    ata = require(ROOT); left = 16
    for (let i = 0; i < BUILT; i++) new ata.Validator({ type: 'object', properties: { ['z' + i]: S } }).validate({})
  }
  left -= n
  return ata
}
const failures = new Map(); let answers = 0
const fail = (row, what) => { if (!failures.has(row)) failures.set(row, what) }
const METHODS = {
  validate: (v, d) => v.validate(d).valid,
  isValidObject: (v, d) => v.isValidObject(d),
  validateJSON: (v, d) => v.validateJSON(J(d)).valid,
  isValidJSON: (v, d) => v.isValidJSON(J(d)),
  // Text compiles the validator early and moves the hand-over.
  mixed: (v, d, i) => i % 7 === 3 ? v.isValidJSON(J(d)) : i & 1 ? v.validate(d).valid : v.isValidObject(d),
}
const runs = (a) => { const out = []; a.forEach((x, i) => { if (i === 0 || a[i - 1] !== x) out.push(`${x} from call ${i + 1}`) }); return out.join(', ') }
// `make`: a new validator; `docs`: [document or its maker, the answer]. A null
// answer asks only that every call gives the first one's.
function hold (row, make, docs, methods = ['validate', 'isValidObject']) {
  for (const m of methods) {
    for (const [d, want] of docs) {
      const doc = typeof d === 'function' ? d : () => d
      const { Validator } = pkg(1)
      const got = []
      try {
        const v = make(Validator)
        for (let i = 0; i < CALLS; i++) { got.push(METHODS[m](v, doc(), i)); if (i === 0 && v._twin) twins++ }
      } catch (e) { got.push('threw ' + String(e.message).slice(0, 60)) }
      answers += got.length
      if (got.some((x) => x !== (want === null ? got[0] : want))) fail(row, `${m}: ${runs(got)}${want === null ? '' : ', the answer is ' + want}`)
    }
  }
}

// ---------- keywords listing does not give ----------

const REFS = new Set(['$ref', '$dynamicRef', '$defs'])
const ID = 'http://e.test/r'
let uniq = 0
for (const [shape, make] of Object.entries(SHAPES)) {
  for (const [k, [value, docs, beside]] of Object.entries(CASES)) {
    const node = () => make(k, value, { ...beside })
    for (const [place, [around, wrap]] of Object.entries(PLACES)) {
      if (REFS.has(k) && place !== 'root') continue
      const answersOf = [[wrap(docs[0]), true], [wrap(docs[1]), false]]
      // As it is: every schema of one place has the text of the others beside
      // the same keywords, so a cache by the text would show here.
      const all = k === 'minimum' || k === 'required' || k === '$ref'
      hold(`${k}, ${shape}, ${place}`, (V) => new V(around(node())), answersOf, all ? Object.keys(METHODS) : undefined)
      hold(`${k}, ${shape}, ${place}, its own text`, (V) => { const x = around(node()); Object.defineProperty(x, 'title', { value: 't' + uniq++, enumerable: true }); return new V(x) }, answersOf)
    }
    if (REFS.has(k)) continue
    const answersOf = [[docs[0], true], [docs[1], false]]
    const doc = () => ({ $id: ID, $defs: { h: node() } })
    const ref = { $ref: ID + '#/$defs/h' }
    hold(`${k}, ${shape}, registered by the option`, (V) => new V(ref, { schemas: [doc()] }), answersOf)
    hold(`${k}, ${shape}, registered by its key`, (V) => new V({ $ref: 'http://e.test/k#/$defs/h' }, { schemas: { 'http://e.test/k': { $defs: { h: node() } } } }), answersOf)
    hold(`${k}, ${shape}, registered by addSchema`, (V) => { const v = new V(ref); v.addSchema(doc()); return v }, answersOf)
  }
}
// The names the normalizers, the registry and the options read.
const D7 = 'http://json-schema.org/draft-07/schema#'
for (const [shape, make] of Object.entries(SHAPES)) {
  const two = (row, s, good, bad, opts, methods) => hold(`${row}, ${shape}`, (V) => new V(s(), opts && opts()), [[good, true], [bad, false]], methods)
  two('minimum under draft-07', () => ({ $schema: D7, properties: { a: make('minimum', 2, { type: 'number' }) }, definitions: { x: S } }), { a: 2 }, { a: 1 })
  two('minimum under 2019-09', () => ({ $schema: 'https://json-schema.org/draft/2019-09/schema', properties: { a: make('minimum', 2, { type: 'number' }) } }), { a: 2 }, { a: 1 })
  two('$schema draft-07', () => make('$schema', D7, { items: [S] }), ['a'], [1])
  two('definitions', () => make('definitions', { x: S }, { $schema: D7, $ref: '#/definitions/x' }), 'a', 1)
  two('definitions, no dialect', () => make('definitions', { x: S }, { $ref: '#/definitions/x' }), 'a', 1)
  two('dependencies', () => make('dependencies', { a: ['b'] }, { $schema: D7 }), { a: 1, b: 1 }, { a: 1 })
  two('items as a tuple', () => make('items', [S], { $schema: D7 }), ['a'], [1])
  two('additionalItems', () => make('additionalItems', false, { $schema: D7, items: [S] }), ['a'], ['a', 1])
  two('exclusiveMinimum, draft-04', () => make('exclusiveMinimum', true, { $schema: 'http://json-schema.org/draft-04/schema#', minimum: 2 }), 3, 2)
  two('$anchor', () => ({ $ref: '#h', $defs: { h: make('$anchor', 'h', { minimum: 2 }) } }), 2, 1)
  two('$id of a registered document', () => ({ $ref: ID }), 2, 1, () => ({ schemas: [make('$id', ID, { minimum: 2 })] }))
  two('$id of a definition', () => ({ $ref: ID, $defs: { h: make('$id', ID, { minimum: 2 }) } }), 2, 1)
  two('$ref to a registered document', () => make('$ref', ID, { title: 'x' }), 2, 1, () => ({ schemas: [{ $id: ID, minimum: 2 }] }))
  two('default filled', () => ({ type: 'object', required: ['a'], properties: { a: make('default', 1, { type: 'number' }) } }), {}, { a: 'x' }, () => ({ useDefaults: true }))
  two('type, coerced', () => ({ type: 'object', properties: { a: make('type', 'number', { minimum: 2 }) } }), { a: '2' }, { a: '1' }, () => ({ coerceTypes: true }))
  two('additionalProperties, removed', () => make('additionalProperties', false, { type: 'object', properties: { a: S } }), { a: 'a', b: 1 }, { a: 1 }, () => ({ removeAdditional: true }))
  two('a custom keyword', () => ({ type: 'number', allOf: [make('atLeast', 2, { title: 'x' })] }), 2, 1, () => ({ keywords: { atLeast: (v, d) => d >= v } }))
  hold(`nullable, ${shape}`, (V) => new V(make('nullable', true, { type: 'string' })), [[null, true], ['a', true], [1, false]])
  hold(`format with assertFormat: false, ${shape}`, (V) => new V({ properties: { a: make('format', 'ipv4', { type: 'string' }) } }, { assertFormat: false }), [[{ a: 'x' }, true], [{ a: 1 }, false]])
  // Large enough that the first calls go to the interpreted engine in any
  // process, and one the code generator declines.
  const wide = () => Object.fromEntries(Array.from({ length: 400 }, (_, i) => ['w' + i, { type: 'string', minLength: 1 }]))
  const before = twins
  hold(`minimum in a large schema, ${shape}`, (V) => new V({ type: 'object', properties: { ...wide(), p: make('minimum', 2, { type: 'number' }) } }), [[{ p: 2 }, true], [{ p: 1 }, false]], ['validate', 'isValidObject', 'mixed'])
  if (!BLOCKED) assert.ok(twins > before, 'the large schema begins on the interpreted engine')
  const declined = () => ({ $defs: { t: true }, properties: { t: { $dynamicRef: '#/$defs/t' } }, allOf: [make('minimum', 2, {})] })
  hold(`minimum where the generator declines, ${shape}`, (V) => new V(declined()), [[2, true], [1, false]])
  { const v = new (pkg(1).Validator)(declined()); for (let i = 0; i < 70; i++) v.validate(1); assert.strictEqual(v.engine(), 'interpreter', 'the generator declines it') }
}
// A pointer through a name that is not enumerable and no keyword, or through
// a member of a map that is not, beside a hidden keyword.
for (const [name, set] of Object.entries({
  components: (x) => Object.defineProperty(x, 'components', { value: { a: { minimum: 2 } } }),
  $defs: (x) => Object.assign(x, { $defs: Object.defineProperty({}, 'a', { value: { minimum: 2 } }) }),
})) {
  for (const [place, around, good, bad] of [['root', (r) => r, 2, 1], ['not', (r) => ({ not: r }), 1, 2], ['if', (r) => ({ if: r, then: false }), 1, 2], ['oneOf', (r) => ({ oneOf: [r, { type: 'number' }] }), 1, 2]]) {
    hold(`a pointer through a hidden ${name}, ${place}`, (V) => { const x = set(around({ $ref: `#/${name}/a` })); x.title = 'p' + uniq++; return new V(Object.defineProperty(x, 'maximum', { value: 5 })) }, [[good, true], [bad, false]])
  }
}
// The option that refuses a pattern sees one that is not listed.
for (const [shape, make] of Object.entries(SHAPES)) {
  const { Validator } = pkg(1)
  assert.throws(() => new Validator(make('pattern', '^(\\p{L}+)+$', {}), { patternFallback: 'reject' }).isValidObject('a'), /patternFallback/, `patternFallback, ${shape}`)
}
// Two schemas of one text, in both orders.
for (const [shape, make] of Object.entries(SHAPES)) {
  for (const order of [0, 1]) {
    for (const warm of [1, 100]) {
      const { Validator } = pkg(16)
      const plain = new Validator({ type: 'number' }); const other = new Validator(make('minimum', 2, { type: 'number' })); const third = new Validator(make('minimum', 5, { type: 'number' }))
      const got = []
      for (const v of order ? [other, third, plain] : [plain, third, other]) for (let i = 0; i < warm; i++) { v.validate(9); v.isValidObject(9) }
      for (const v of [plain, other, third]) got.push(v.validate(1).valid, v.isValidObject(1), v.validate(3).valid, v.isValidObject(3))
      answers += got.length
      if (J(got) !== J([true, true, true, true, false, false, true, true, false, false, false, false])) fail(`two schemas of one text, ${shape}, order ${order}, ${warm} calls`, J(got))
    }
  }
}
// What must not be read: a name of the author's own that is not enumerable,
// a constant's hidden member, a name only Object.prototype has.
const hide = (o, k, v) => Object.defineProperty(o, k, { value: v })
hold('a hidden member of properties', (V) => new V({ properties: hide({ b: S }, 'minimum', false), maximum: hide({}, 'x', 1) && 5 }), [[{ minimum: 1 }, true], [{ b: 1 }, false]])
hold('a hidden member of properties beside a hidden keyword', (V) => new V(hide({ properties: hide({ b: S }, 'a', false) }, 'minProperties', 1)), [[{ a: 1 }, true], [{}, false]])
hold('a hidden member of a constant', (V) => new V(hide({ const: hide({ a: 1 }, 'minimum', 2) }, 'type', 'object')), [[{ a: 1 }, true], [{ a: 2 }, false]])
hold('a hidden name that is no keyword', (V) => new V(hide({ type: 'number' }, '~kind', 'Number')), [[1, true], ['a', false]])
{
  const s = hide({ type: 'number' }, '~kind', 'Number'); const { Validator } = pkg(1)
  assert.strictEqual(new Validator(s)._schemaObj, s, 'a schema with no hidden keyword is not copied')
  const loop = { type: 'number' }; hide(loop, 'parent', loop); hide(loop, 'minimum', 2)
  hold('a hidden link back to the schema', (V) => new V(loop), [[2, true], [1, false]])
}
for (const enumerable of [true, false]) {
  for (const s of [{ type: 'number', title: 'op' + enumerable }, { properties: { a: { type: 'number', title: 'op' + enumerable } } }]) {
    const wrap = s.properties ? (d) => ({ a: d }) : (d) => d
    pkg(8)
    Object.defineProperty(Object.prototype, 'minimum', { value: 2, enumerable, configurable: true })
    try { hold(`minimum on Object.prototype, ${enumerable ? '' : 'not '}enumerable, ${s.properties ? 'property' : 'root'}`, (V) => new V(s), [[wrap(3), null], [wrap(1), null]]) } finally { delete Object.prototype.minimum }
  }
}

// ---------- ordinary schemas, every kind of document ----------

const num = { type: 'number', minimum: 2 }
const SCHEMAS = {
  'required alone': { type: 'object', required: ['n'] },
  'a declared name': { type: 'object', properties: { n: num } },
  'a declared required name': { type: 'object', properties: { n: num }, required: ['n'] },
  'a closed object': { type: 'object', properties: { n: num, o: S }, required: ['n'], additionalProperties: false },
  'no type': { properties: { n: num }, required: ['n'] },
  nested: { type: 'object', properties: { p: { type: 'object', properties: { n: num }, required: ['n'] } }, required: ['p'] },
  item: { type: 'array', items: { type: 'object', properties: { n: num }, required: ['n'] } },
  'through a reference': { $ref: '#/$defs/d', $defs: { d: { type: 'object', properties: { n: num }, required: ['n'] } } },
  branches: { oneOf: [{ required: ['n'], properties: { n: num } }, { required: ['m'] }] },
  dependent: { type: 'object', dependentRequired: { n: ['m'] } },
  'a dependent schema': { type: 'object', dependentSchemas: { n: { required: ['m'] } } },
  'pattern names': { type: 'object', patternProperties: { '^n': num }, additionalProperties: S },
  counts: { type: 'object', minProperties: 1, maxProperties: 2 },
  names: { type: 'object', propertyNames: { maxLength: 1 } },
  'the rest': { type: 'object', properties: { m: true }, additionalProperties: num },
  unevaluated: { type: 'object', allOf: [{ properties: { n: num } }], unevaluatedProperties: false },
  'if and then': { if: { required: ['n'] }, then: { properties: { n: num } }, else: false },
  'a value': { enum: [{ n: 2 }, { n: 3 }] },
}
const with_ = (n) => n === undefined ? {} : { n }
const KINDS = {
  plain: (n) => with_(n),
  'no prototype': (n) => Object.assign(Object.create(null), with_(n)),
  'a class instance': (n) => { class D { constructor () { if (n !== undefined) this.n = n } } return new D() },
  'a getter of a class': (n) => { class D { get n () { return n } } return new D() },
  inherited: (n) => Object.create(with_(n)),
  'not enumerable': (n) => n === undefined ? {} : hide({}, 'n', n),
  'an accessor': (n) => n === undefined ? {} : Object.defineProperty({}, 'n', { enumerable: true, get: () => n }),
  'an extra inherited name': (n) => Object.assign(Object.create({ extra: 1 }), with_(n)),
  'a transparent proxy': (n) => new Proxy(with_(n), {}),
  'a proxy of a proxy': (n) => new Proxy(new Proxy(with_(n), {}), { get: (t, k) => Reflect.get(t, k) }),
  'an answering proxy': (n) => new Proxy({}, { get: (t, k) => k === 'n' && n !== undefined ? n : Reflect.get(t, k) }),
  'an answering proxy with has': (n) => new Proxy({}, { get: (t, k) => k === 'n' && n !== undefined ? n : Reflect.get(t, k), has: (t, k) => (k === 'n' && n !== undefined) || k in t }),
}
const flips = new Set(); const first = {}
for (const [sn, s] of Object.entries(SCHEMAS)) {
  for (const [kn, kind] of Object.entries(KINDS)) {
    for (const n of [undefined, 1, 2]) {
      const inner = () => kind(n)
      const doc = sn === 'nested' ? () => ({ p: inner() }) : sn === 'item' ? () => [inner()] : inner
      for (const m of ['validate', 'isValidObject']) {
        const { Validator } = pkg(1)
        const v = new Validator({ ...s, title: 'o' + uniq++ })
        const got = []
        for (let i = 0; i < CALLS; i++) got.push(METHODS[m](v, doc(), i))
        answers += got.length; first[`${sn} | ${kn} | n ${n} | ${m}`] = got[0]
        if (got.some((x) => x !== got[0])) flips.add(`${sn} | ${kn} | n ${n} | ${m}: ${runs(got)}`)
      }
    }
  }
}
// Where a document answers for a name it does not own, generated code takes
// the value and the interpreted engine does not (docs/API.md, "Required names
// and code that runs during a check"), so the answer changes where the twin
// hands over. The number of such rows may only shrink.
for (const f of flips) if (!PROXY.test(f)) fail(f.split(': ')[0], f.split(': ')[1])
const known = [...flips].filter((f) => PROXY.test(f))
const CEILING = BUILT > 0 && !BLOCKED && TWIN ? 66 : 0
if (known.length !== CEILING) fail('answering proxies', `${known.length} rows change, ${CEILING} known: lower the number if fewer`)

if (TWIN && !BLOCKED && BUILT > 0) assert.ok(twins > 500, `the twin answered first in ${twins} rows`)
else if (!TWIN || BLOCKED) assert.ok(twins < 400, `the twin answered in ${twins} rows`)
const label = `${BUILT} built before, ${BLOCKED ? 'code generation blocked' : 'code generation on'}, twin ${TWIN ? 'on' : 'off'}`
if (process.env.ATA_SHOW) for (const f of known) console.log('  ' + f)
console.log(`${label}: ${answers} answers, ${twins} rows begun on a twin, ${known.length} rows of an answering proxy change`)
if (failures.size) {
  console.log(`  ${failures.size} rows fail`)
  const show = process.env.ATA_SHOW ? Infinity : 12
  let i = 0; for (const [r, w] of failures) { if (i++ >= show) break; console.log(`  ${r}: ${w}`) }
  process.exit(1)
}
console.log('ANSWERS ' + J(first))
