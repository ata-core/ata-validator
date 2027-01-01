'use strict'

// A generated text names helpers (the code-point counter, the pattern engine,
// the variable of a loop) that have to be in reach where it reads them. Each
// schema here once had one that was not, or one that was another loop's: a
// throw at load or at the first document, or a name accepted that
// propertyNames refuses.
const assert = require('assert')
const { Validator } = require('..')
const { toStandaloneModule, serverModuleFor, compiledModuleFor } = require('../build')

const own = (text) => JSON.parse(text)
const cjs = (text) => { const m = { exports: {} }; new Function('module', 'exports', 'require', text)(m, m.exports, require); return m.exports }
const server = (text) => new Function('require', text.replace(/^import \{ server as _ataServer \} from '([^']+)';$/m, "const { server: _ataServer } = require('../compiled-server')").replace(/^export const /gm, 'const ') + '\nreturn { validate, isValid }')((id) => require(id === '../compiled-server' ? '../lib/compiled-server' : id))
const shown = (r) => r.valid ? 'valid' : r.errors.map((e) => `${e.instancePath} ${e.keyword}`).join(', ')

const ROLE = { type: 'object', additionalProperties: { type: 'object', properties: { role: { enum: ['user'] } }, required: ['role'], propertyNames: { pattern: '^[a-z]{1,8}$' } } }
const CASES = [
  // propertyNames in a loop over additionalProperties: the name refused is one
  // of the inner object, which the outer one was asked about.
  ['names in a map', ROLE, ['{"bob":{"role":"admin","__proto__":{"x":1}}}', '{"bob":{"role":"admin","constructor":1}}', '{"bob":{"role":"user","toString":1}}', '{"bob":{"role":"user"}}'], [false, false, false, true]],
  ['names in a map, const', { required: ['a'], additionalProperties: { propertyNames: { const: 'a' } } }, ['{"a":{"constructor":1}}', '{"a":{"a":1}}'], [false, true]],
  ['names in a map, written out', { additionalProperties: { propertyNames: { not: { const: 'valueOf' } }, additionalProperties: { propertyNames: { maxLength: 3 } } } }, ['{"a":{"valueOf":1}}', '{"a":{"b":{"hasOwnProperty":1}}}', '{"a":{"b":{"c":1}}}'], [false, false, true]],
  // A length in a union's branch beside a definition.
  ['length in a branch', { type: 'object', properties: { to: { anyOf: [{ type: 'string', maxLength: 5 }, { $ref: '#/$defs/address' }] } }, required: ['to'], $defs: { address: { type: 'object', properties: { city: { type: 'string' } }, required: ['city'] } } }, ['{"to":"abcdefgh"}', '{"to":"\u{1F600}\u{1F600}\u{1F600}"}', '{"to":{"city":1}}', '{"to":{"city":"x"}}'], [false, true, false, true]],
  // Two blocks of one node that its branches open.
  ['both unevaluated', { oneOf: [{}], unevaluatedItems: false, unevaluatedProperties: false }, ['[]', '[1]', '{}', '{"a":1}'], [true, false, true, false]],
  ['both unevaluated, schemas', { anyOf: [{ prefixItems: [{}] }, { properties: { a: {} } }], unevaluatedItems: { type: 'string' }, unevaluatedProperties: { type: 'string' } }, ['[1]', '[1,2]', '[1,"x"]', '{"a":1}', '{"b":1}'], [true, false, true, true, false]],
  // A pattern in a walk of its own.
  ['pattern under unevaluatedItems', { properties: { "it's": { dependentSchemas: { "it's": { items: {}, unevaluatedItems: { pattern: '(?:ab)+' } } } } } }, ['{"it\'s":1}', '{"it\'s":{"it\'s":[1]}}'], [true, true]],
  ['lengths of names and values', { additionalProperties: { minLength: 2 }, propertyNames: { maxLength: 2 } }, ['{"a/b":3}', '{"ab":"x"}', '{"\u{1F600}a":"xy"}'], [false, false, true]],
]

let n = 0
for (const [label, schema, docs, want] of CASES) {
  const by = {
    interpreter: new Validator(schema, { engine: 'interpreter' }),
    validate: new Validator(schema),
    module: cjs(toStandaloneModule(schema, { format: 'cjs' })),
    bundle: cjs(Validator.bundleStandalone([schema], { format: 'cjs' })),
    compact: cjs(Validator.bundleCompact([schema], { format: 'cjs' })),
  }
  const compiled = compiledModuleFor(schema, { format: 'cjs' })
  if (typeof compiled === 'string' && !/^import /m.test(compiled)) by.compiled = cjs(compiled)
  for (const plain of [false, true]) {
    const text = serverModuleFor(schema, { plain })
    // Declined, and left to the runtime, where a function has no text.
    if (text === null) { assert.ok(label.endsWith('written out'), label); continue }
    by[plain ? 'server, plain' : 'server'] = server(text)
  }
  for (const [path, v] of Object.entries(by)) {
    const validate = typeof v.validate === 'function' ? (d) => v.validate(d) : (Array.isArray(v) ? v[0] : v.default[0])
    for (let round = 0; round < (path === 'validate' ? 1200 : 2); round++) {
      docs.forEach((d, i) => {
        const r = validate(own(d))
        assert.strictEqual(r.valid, want[i], `${label}, ${path}: ${d}`)
        // A bundle has the verdict alone where no collector can be written.
        if (round === 0) { assert.ok(r.valid || r.errors.length > 0 || path === 'compact', `${label}, ${path}: ${shown(r)}`); n++ }
        if (v.isValid) assert.strictEqual(v.isValid(path === 'validate' || path === 'interpreter' ? Buffer.from(d) : own(d)), want[i], `${label}, ${path}, isValid: ${d}`)
      })
    }
  }
  const json = new Validator(schema)
  docs.forEach((d, i) => { assert.strictEqual(json.isValidJSON(d), want[i], `${label}, isValidJSON: ${d}`); assert.strictEqual(json.validateJSON(d).valid, want[i], label) })
}
// The pass of removeAdditional: 'failing' carries a counter inside its
// function, and the checks beside it need one of their own.
for (const bundle of ['bundleCompact', 'bundleStandalone']) {
  const s = CASES[CASES.length - 1][1]
  const out = cjs(Validator[bundle]([s], { format: 'cjs', removeAdditional: 'failing' }))
  const check = (Array.isArray(out) ? out : out.default)[0]
  for (const d of ['{"a/b":3}', '{"a/b":"xy"}', '{"ab":"x"}']) {
    assert.strictEqual(check(own(d)).valid, new Validator(s, { removeAdditional: 'failing' }).validate(own(d)).valid, `${bundle}: ${d}`)
  }
}
// A schema the bundle has no validator for is a null among the others.
{
  const out = cjs(Validator.bundleCompact([{ type: 'string' }, { $ref: '#/$defs/none' }, CASES[6][1]], { format: 'cjs', onMissing: 'null' }))
  assert.strictEqual(out[1], null)
  assert.strictEqual(out[0]('x').valid, true)
  assert.strictEqual(out[2](own('{"it\'s":1}')).valid, true)
}
console.log(`ok: every helper and loop name a generated text reads is its own (${n} answers)`)
