'use strict';

// The error pass counts a node's anyOf and oneOf once for unevaluatedProperties
// and hands the count to the keywords' own errors, in variables of the function
// that counted. A recursive schema is written twice, as the root and as the
// function its `$ref` calls, and the root took the names of the other one:
// reading `errors` threw "_ao12 is not defined" (1.66.3 as well).

const assert = require('node:assert');
const { Validator } = require('..');

const N = { type: 'number' };
let asked = 0;
for (const [what, branches] of Object.entries({
  'anyOf of one': { anyOf: [{ properties: { a: N } }] },
  'anyOf of two': { anyOf: [{ properties: { a: N } }, { required: ['z'], properties: { z: true } }] },
  'oneOf of one': { oneOf: [{ properties: { a: N } }] },
  'oneOf of two': { oneOf: [{ properties: { a: N } }, { required: ['z'], properties: { z: N } }] },
  both: { anyOf: [{ properties: { a: N } }, { required: ['z'] }], oneOf: [{ properties: { b: N } }, { required: ['y'] }] },
})) {
  const node = { properties: { id: { $ref: '#' } }, ...branches, unevaluatedProperties: false };
  for (const [where, schema] of Object.entries({
    items: { items: node },
    'items in allOf': { allOf: [{ items: node }] },
    'the root itself': { ...node, properties: { id: { $ref: '#' }, list: { type: 'array', items: { $ref: '#' } } } },
    'a large property': { properties: { big: { ...node, properties: { id: { $ref: '#' }, ...Object.fromEntries(Array.from({ length: 60 }, (_, i) => ['p' + i, { type: 'string', minLength: i }])) } } } },
  })) {
    const plain = new Validator(schema, { engine: 'interpreter' });
    const kept = new Validator(schema);
    const leaves = [{}, { q: 1 }, { a: 'x' }, { a: 1, z: 1 }, { a: 'x', id: { q: 1 } }, { a: 'x', id: [{ q: 1 }] }, { b: 'x', y: 1, z: 2 }];
    for (const d of [...leaves, ...leaves.map((x) => [x, x]), ...leaves.map((x) => ({ big: x })), ...leaves.map((x) => ({ list: [x] }))]) {
      const list = (r) => [r.valid, r.errors.map((e) => [e.instancePath, e.keyword, e.schemaPath, e.message])];
      const want = list(plain.validate(d));
      for (const v of [kept, new Validator(schema)]) {
        assert.deepStrictEqual(list(v.validate(d)), want, `${what}, ${where}: ${JSON.stringify(d)}`);
        asked++;
      }
    }
  }
}
console.log(`ok: ${asked} answers of recursive schemas with anyOf, oneOf and unevaluatedProperties read their errors`);
