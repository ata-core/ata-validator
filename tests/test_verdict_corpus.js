'use strict';

// The generated verdict and the closure tree, held to the interpreted engine
// on schemas aimed at each keyword with values of every type, the ones JSON
// cannot hold among them (a function, undefined, NaN, an object with no
// prototype or with an inherited name). The official suite has none of those.

const assert = require('assert');
const { Validator } = require('..');

let blocked = false;
try {
  // eslint-disable-next-line no-new-func
  new Function('return 1');
} catch { blocked = true; }

// Values of every JSON type and a few that are not JSON, run against schemas
// built from the covered keywords.
const VALUES = [null, true, false, 0, -0, 1, 1.5, -3, 1e300, NaN, Infinity, '', 'a', 'ab', 'abc', '\u{1F600}', '\u{1F600}\u{1F600}',
  [], [1], [1, 1], [1, 'a'], [[1], [1]], {}, { a: 1 }, { a: 'x', b: 2 }, { toString: 1 }, { a: { b: [] } },
  Object.create(null), Object.create({ a: 1 }), undefined, () => 1];
const corpus = [
  { type: ['string', 'null'] }, { type: 'integer', minimum: 0, exclusiveMaximum: 10, multipleOf: 2 },
  { type: 'number', multipleOf: 0.1 }, { enum: [1, 'a', null, [1], { a: 1 }] }, { const: { a: 1 } }, { const: 0 },
  { minLength: 2, maxLength: 3 }, { pattern: '^a' }, { format: 'email' }, { minItems: 1, maxItems: 2, uniqueItems: true },
  { required: ['a', 'toString'] }, { minProperties: 1, maxProperties: 1 }, { dependentRequired: { a: ['b'] } },
  { properties: { a: { type: 'integer' }, b: { type: 'string' } }, additionalProperties: false },
  { properties: { a: { type: 'integer' } }, additionalProperties: { type: 'string' } },
  { prefixItems: [{ type: 'integer' }, { type: 'string' }], items: false }, { items: { type: 'array', items: { const: 1 } } },
  { allOf: [{ type: 'object' }, { required: ['a'] }] }, { anyOf: [{ type: 'string' }, { minimum: 1 }] },
  { oneOf: [{ type: 'number' }, { type: 'integer' }] }, { not: { type: 'object' } },
  { if: { type: 'string' }, then: { minLength: 2 }, else: { type: 'number' } }, { if: { required: ['a'] }, then: false },
  { type: 'object', properties: Object.fromEntries('abcdefghijk'.split('').map((c) => [c, { type: 'number' }])), additionalProperties: false },
  true, false, {},
];

const PATHS = {
  // 1,100 calls: past the count at which each hands over to its last form.
  'closure tree': (s) => new Validator(s, { engine: 'interpreter' }),
  ...(blocked ? {} : { 'generated code': (s) => new Validator(s) }),
};
let compared = 0, rejected = 0, generated = 0, bad = 0;
corpus.forEach((schema, i) => {
  const walk = (d) => new Validator(schema, { engine: 'interpreter' }).validate(d).valid;
  for (const [name, make] of Object.entries(PATHS)) {
    const v = make(schema);
    for (let n = 0; n < 1100; n++) v.isValidObject(n % 2 ? {} : []);
    v.validate(null);
    if (name === 'generated code' && v._engine === 'codegen') generated++;
    for (const data of VALUES) {
      const want = walk(data);
      compared++;
      if (!want) rejected++;
      for (const [call, got] of [['isValidObject', v.isValidObject(data)], ['validate', v.validate(data).valid]]) {
        if (got !== want && bad++ < 10) console.error(`corpus ${i}, ${name}, ${call}: ${got}, the interpreted engine ${want} on ${String(JSON.stringify(data))}`);
      }
    }
  }
});

assert.strictEqual(bad, 0, `${bad} disagreements with the interpreted engine`);
assert.ok(rejected > 300 && (blocked || generated > 20), `${rejected} rejected, ${generated} schemas on generated code, too few to mean much`);
console.log(`ok: ${Object.keys(PATHS).join(' and ')} agree with the interpreted engine on ${compared} results over ${corpus.length} schemas (${rejected} rejected)`);
