'use strict'
// Two ways validate() threw where it should have reported, both in the code
// that collects errors once the verdict is "invalid".
//
// 1. "ReferenceError: _e is not defined". When no branch of an anyOf or
//    oneOf holds, the branches are scored by a copy of each one's error code
//    in which every recorded error is a count. A copy that still names the
//    error list is declined, and that was asked of the text with its strings
//    cut out by a pattern that does not read escapes. A property named `k"q`
//    paired the quotes wrongly, the cut took a call that passes the list to
//    a property's own function with it, and the copy ran without a list.
//
// 2. "TypeError: Cannot read properties of undefined (reading 'push')", or
//    (reading 'length'). A definition on a cycle is written once as a function,
//    by the error generator with a path and an error list for arguments, and
//    by the verdict generator, for an `if`, a `not` or a `contains` nested in
//    the same program, with the value alone. Both kept theirs in one
//    registry under the definition's name, so the second to reach a
//    definition called the first one's function:
//      { "$defs": { "e": { "type": "array", "items": { "$ref": "#/$defs/e" } } },
//        "anyOf": [{ "properties": { "b": { "$ref": "#/$defs/e" }, "a": { "not": { "$ref": "#/$defs/e" } } } }, { "type": "null" }] }
//      on {"a":1,"b":[1]}
//    The error generator now has a registry of its own.
//
// Every case is asked through validate(), validateJSON() and isValidObject()
// and held to a small evaluator written here, and an invalid document must
// come back with at least one error.
const assert = require('node:assert')
const { Validator } = require('..')

function ev(s, d, root) {
  if (s === true) return true; if (s === false) return false;
  if (s.$ref) { const t = root.$defs[s.$ref.split('/').pop()]; if (!ev(t, d, root)) return false; }
  if (s.type) { const ts = [].concat(s.type); const ty = Array.isArray(d) ? 'array' : d === null ? 'null' : typeof d; if (!ts.includes(ty)) return false; }
  if (s.items && Array.isArray(d)) for (const x of d) if (!ev(s.items, x, root)) return false;
  if (s.contains && Array.isArray(d)) { if (!d.some((x) => ev(s.contains, x, root))) return false; }
  if (s.properties && d && typeof d === 'object' && !Array.isArray(d)) for (const k of Object.keys(s.properties)) if (k in d && !ev(s.properties[k], d[k], root)) return false;
  if (s.not && ev(s.not, d, root)) return false;
  if (s.required && d && typeof d === 'object' && !Array.isArray(d)) for (const k of s.required) if (!(k in d)) return false;
  if (s.maxItems !== undefined && Array.isArray(d) && d.length > s.maxItems) return false;
  if (s.oneOf && s.oneOf.filter((b) => ev(b, d, root)).length !== 1) return false;
  if (s.anyOf && !s.anyOf.some((b) => ev(b, d, root))) return false;
  if (s.allOf && !s.allOf.every((b) => ev(b, d, root))) return false;
  if (s.if !== undefined) { if (ev(s.if, d, root)) { if (s.then !== undefined && !ev(s.then, d, root)) return false; } else if (s.else !== undefined && !ev(s.else, d, root)) return false; }
  return true;
}

let asked = 0
function hold (schema, d, want) {
  const label = `${JSON.stringify(schema).slice(0, 200)} on ${JSON.stringify(d)}`
  const v = new Validator(JSON.parse(JSON.stringify(schema)))
  const r = v.validate(d)
  assert.strictEqual(r.valid, want, `validate, ${label}`)
  if (!want) assert.ok(r.errors.length >= 1, `validate reports an error, ${label}`)
  const t = v.validateJSON(JSON.stringify(d))
  assert.strictEqual(t.valid, want, `validateJSON, ${label}`)
  if (!want) assert.ok(t.errors.length >= 1, `validateJSON reports an error, ${label}`)
  assert.strictEqual(v.isValidObject(d), want, `isValidObject, ${label}`)
  asked += 3
}

// 1. A property named with a quote, beside a property large enough to be a
// function of its own, in a branch that fails.
{
  const reduced = { $defs: { d: { properties: { email: { properties: { 'k"q': {}, 日本: { properties: { not: { format: 'ipv6' } } } } }, 'k/s': { type: 'object', properties: { zzzzzzzzzzzzzzz: { type: 'string', minLength: 1, enum: ['true', '', '1'] }, abc: { type: 'string', maxLength: 1, enum: ['b', 'a'] } } }, id: {} } }, e: { anyOf: [{ type: 'string' }] } }, anyOf: [{ $ref: '#/$defs/d' }, { $ref: '#/$defs/e' }] }
  hold(reduced, { 'k/s': true }, false)
  hold(reduced, { 'k/s': {} }, true)
  hold(reduced, 'a', true)
  hold(reduced, { 'k/s': { abc: 'c' } }, false)
  // As the fuzz found it.
  const found = {"$defs":{"d":{"properties":{"email":{"properties":{"k\"q":{"type":"string","pattern":"é","format":"uri"},"aa":{"properties":{"toString":{"type":"string","const":1},"key17bytes_abcdef":{"type":"string","maxLength":0},"nested":{"type":"string","format":"email"},"k\\b":{"type":"string","minLength":3}},"additionalProperties":false,"anyOf":[{"type":"string","minLength":1,"enum":["true"],"const":[1,2]},{"type":["integer","string"],"maximum":3}]},"日本":{"properties":{"日本":{"enum":["2024-01-01",true,1.5],"not":{"type":"string","minLength":0,"format":"ipv6","not":{"type":"integer","maximum":-5,"enum":[{"a":1},"q\""]}}},"aa":{"minimum":1e+308},"é":{"minLength":1}},"required":["aa","A","é"]},"b":{"type":"string","minLength":2,"pattern":"[]","oneOf":[{"type":"string","pattern":"^\\d+$","format":"ipv4","enum":["12","null","a@b.co"]},{"type":["integer","number"],"minimum":9007199254740992,"maximum":-5,"allOf":[{"type":"string","maxLength":5,"enum":[{"a":1},[]]}]}]}},"required":[]},"k/s":{"items":{"type":"object","properties":{"é":{"type":"string","maxLength":5,"pattern":"^\\d+$"},"k/s":{"type":"string","maxLength":3,"enum":["true"]},"key16bytes_abcde":{"type":"string","format":"uuid","allOf":[{"type":"string","maxLength":0,"pattern":"^x","enum":[false,null,false,"12"]},{"type":"string"}]},"zzzzzzzzzzzzzzz":{"type":"string","minLength":1,"enum":["true","","1"],"const":1},"abc":{"type":"string","maxLength":1,"enum":["b","a"]}},"required":["key16bytes_abcde","key16bytes_abcde"]},"minItems":0},"id":{"type":["array","null"],"items":{"type":"integer","maximum":3,"enum":[1.5,3,1.5]}}},"required":["k/s","k/s","zzzzzzzzzzzzzzz"],"additionalProperties":false},"e":{"type":"null","anyOf":[{"type":"string","allOf":[{"type":["number","null"]}]},{"type":"string","pattern":"^(a|b)c*$"}]}},"anyOf":[{"$ref":"#/$defs/d"},{"$ref":"#/$defs/e"}]}
  const doc = {"x":"2024-01-01","k/s":true}
  const v = new Validator(found)
  const r = v.validate(doc)
  assert.strictEqual(r.valid, false)
  assert.ok(r.errors.length >= 1)
  assert.strictEqual(v.validateJSON(JSON.stringify(doc)).valid, false)
  asked += 2
}

// 2. Definitions on a cycle, reached by the error generator and by a nested
// verdict, in both orders, at the root and inside a branch.
const E = { type: 'array', items: { $ref: '#/$defs/e' } };            // nested arrays only
const N = { type: ['array', 'string'], items: { $ref: '#/$defs/n' } }; // nested arrays of strings
const cases = [
  [{ $defs: { e: E }, if: { $ref: '#/$defs/e' }, then: { $ref: '#/$defs/e' } }, [[[[]]], [[1]], 1, 'a', [[], [[]]]]],
  [{ $defs: { e: E }, not: { $ref: '#/$defs/e' } }, [[[[]]], [[1]], 1, [[], [[2]]]]],
  [{ $defs: { e: E }, properties: { a: { not: { $ref: '#/$defs/e' } }, b: { $ref: '#/$defs/e' } } }, [{ a: [[]], b: [[]] }, { a: 1, b: [[]] }, { a: 1, b: [1] }, { a: [], b: 1 }]],
  [{ $defs: { e: E }, properties: { b: { $ref: '#/$defs/e' }, a: { not: { $ref: '#/$defs/e' } } } }, [{ a: [[]], b: [[]] }, { a: 1, b: [[]] }, { a: 1, b: [1] }, { a: [], b: 1 }]],
  [{ $defs: { e: E }, anyOf: [{ $ref: '#/$defs/e' }, { type: 'string' }], contains: { $ref: '#/$defs/e' } }, [[[]], [1], 'a', 1, [[1]], []]],
  [{ $defs: { e: { items: { if: { anyOf: [{ $ref: '#/$defs/e' }] }, then: {} }, allOf: [{ type: 'string' }] } }, anyOf: [{ $ref: '#/$defs/e' }] }, [[1e21], 'a', 1, []]],
  [{ $defs: { e: { items: { if: { $ref: '#/$defs/e' }, then: { type: 'string' } }, type: ['string', 'array'] } }, $ref: '#/$defs/e' }, [['a'], [1], 'a', 1, [['a']], [[1]], [[['x', 2]]]]],
  [{ $defs: { n: N }, type: 'object', properties: { x: { if: { $ref: '#/$defs/n' }, else: { type: 'number' } }, y: { $ref: '#/$defs/n' } } }, [{ x: ['a'], y: ['a'] }, { x: [1], y: 'a' }, { x: {}, y: [[1]] }, { x: 1, y: [[]] }]],
  [{ $defs: { e: E }, anyOf: [{ properties: { a: { not: { $ref: '#/$defs/e' } }, b: { $ref: '#/$defs/e' } } }, { type: 'null' }] }, [{ a: [[]], b: [[]] }, { a: 1, b: [[]] }, { a: 1, b: [1] }, { a: [], b: 1 }, null, 1]],
  [{ $defs: { e: E }, anyOf: [{ properties: { b: { $ref: '#/$defs/e' }, a: { not: { $ref: '#/$defs/e' } } } }, { type: 'null' }] }, [{ a: [[]], b: [[]] }, { a: 1, b: [[]] }, { a: 1, b: [1] }, { a: [], b: 1 }, null]],
  [{ $defs: { e: E }, oneOf: [{ type: 'object', properties: { a: { if: { $ref: '#/$defs/e' }, then: { maxItems: 1 } }, b: { $ref: '#/$defs/e' } } }, { type: 'object', required: ['z'] }] }, [{ a: [[], []], b: [] }, { a: [[]], b: [1] }, { a: 1, b: [[]] }, { z: 1, a: 1, b: [] }, { z: 1, b: 1 }]],
  [{ $defs: { e: E }, oneOf: [{ type: 'object', properties: { b: { $ref: '#/$defs/e' }, a: { if: { $ref: '#/$defs/e' }, then: { maxItems: 1 } } } }, { type: 'object', required: ['z'] }] }, [{ a: [[], []], b: [] }, { a: [[]], b: [1] }, { a: 1, b: [[]] }, { z: 1, a: 1, b: [] }, { z: 1, b: 1 }]],
  [{ $defs: { n: N }, anyOf: [{ type: 'array', contains: { $ref: '#/$defs/n' }, items: { $ref: '#/$defs/n' } }, { type: 'number' }] }, [['a'], [1], [['a', ['b']]], [[1]], 1, 'a', []]],
];

for (const [schema, docs] of cases) for (const d of docs) hold(schema, d, ev(schema, d, schema))

console.log(`ok: ${asked} answers, none thrown, for a quoted property name in a scored branch and ${cases.length} schemas whose error code and nested verdicts reach one recursive definition`)
