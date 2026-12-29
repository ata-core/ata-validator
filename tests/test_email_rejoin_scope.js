'use strict';

// The rich error pass is handed the email string the verdict accepted, so that
// it does not check it again. Where a schema's shared or recursive definitions
// put the checks in a function of their own, that function has to be handed it
// too: before it was, reading `errors` threw "_pem is not defined".

const assert = require('node:assert');
const path = require('node:path');
const { Validator } = require('..');

const email = { type: 'string', format: 'email' };
const ROWS = [
  ['a reference to the root', { allOf: [{ items: { patternProperties: { a$: email } } }], items: { properties: { b: { $ref: '#' } }, then: { $ref: 'urn:ext#/definitions/e' } } },
    [[{ a: 'ab' }], [{ a: 'a@b.co' }], [{ a: 'a@b.co' }, { a: 'x' }]], [{ $id: 'urn:ext', definitions: { e: {} } }]],
  ['a definition shared from a oneOf', {
    patternProperties: { a$: email },
    allOf: [{ allOf: [{ oneOf: [{ $ref: '#/definitions/d' }] }] }, { allOf: [{ $ref: '#/definitions/d' }] }],
    definitions: { d: { allOf: [{ type: 'integer', minimum: 5 }, { type: 'integer', multipleOf: 3 }] } },
  }, [{ a: 'x@y.zz' }, { a: 'x' }, { a: 'x@y.zz', ba: 'x' }], []],
  ['the email in a shared definition', {
    allOf: [{ properties: { tags: { $ref: '#' } }, allOf: [{ if: { required: ['m'] }, then: { $ref: 'urn:ext#/definitions/e' }, else: { type: 'integer' } }] }],
    patternProperties: { '^a': { $ref: '#/definitions/d2' } },
    definitions: { d0: email, d2: { allOf: [{ $ref: '#/definitions/d0' }] } },
  }, [{ ab: 'x' }, { ab: 'x@y.zz' }], [{ $id: 'urn:ext', definitions: { e: {} } }]],
];

const list = (errors) => errors.map((e) => [e.instancePath, e.keyword, e.schemaPath, e.message]);
for (const [what, schema, docs, schemas] of ROWS) {
  // Each document alone, and all of them on one validator, as a server reads them.
  const kept = new Validator(schema, { schemas });
  const plain = new Validator(schema, { schemas, engine: 'interpreter' });
  for (let round = 0; round < 3; round++) {
    for (const d of docs) {
      const want = plain.validate(d);
      const wanted = list(want.errors);
      for (const v of [kept, new Validator(schema, { schemas })]) {
        const r = v.validate(d);
        assert.strictEqual(r.valid, want.valid, `${what}: ${JSON.stringify(d)}`);
        assert.deepStrictEqual(list(r.errors), wanted, `${what}: ${JSON.stringify(d)}`);
      }
    }
  }
}
console.log(`ok: ${ROWS.length} schemas whose checks run in a function of their own read their errors, ${path.basename(__filename)}`);
