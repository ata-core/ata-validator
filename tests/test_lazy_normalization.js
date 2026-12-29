'use strict';

// Constructing a Validator does not walk the schema. Normalization (draft-07
// rewrites, nullable, assertFormat: false) and the scan that decides whether
// it is needed happen on first use, where compilation happens anyway. A
// server building one validator per request, or a benchmark timing
// construction, pays for the object and nothing else.

const assert = require('node:assert');
const { Validator } = require('../index');

// A schema whose every property read is counted.
function counted(schema, counter) {
  if (typeof schema !== 'object' || schema === null) return schema;
  if (Array.isArray(schema)) return schema.map((s) => counted(s, counter));
  const out = {};
  for (const key of Object.keys(schema)) {
    const value = counted(schema[key], counter);
    Object.defineProperty(out, key, {
      enumerable: true,
      configurable: true,
      get() { counter.reads++; return value; },
    });
  }
  return out;
}

const shape = {
  $schema: 'http://json-schema.org/draft-07/schema#',
  type: 'object',
  definitions: { pos: { type: 'integer', minimum: 0 } },
  properties: { n: { $ref: '#/definitions/pos' }, s: { type: 'string', nullable: true }, e: { enum: ['a', 'b'] } },
  required: ['n'],
};

{
  const counter = { reads: 0 };
  const schema = counted(shape, counter);
  const v = new Validator(schema);
  // `$schema` may be read to learn the dialect; nothing below the root may.
  assert.ok(counter.reads <= 2, 'construction read the schema ' + counter.reads + ' times');
  assert.strictEqual(v.validate({ n: 1, s: null, e: 'a' }).valid, true);
  assert.ok(counter.reads > 2, 'first use read the schema');
  assert.strictEqual(v.validate({ n: -1 }).valid, false, 'the draft-07 definitions ref still applies');
  assert.strictEqual(v.validate({ n: 1, e: 'zzz' }).valid, false);
}

// The same with options that touch the schema up front.
{
  const counter = { reads: 0 };
  const v = new Validator(counted(shape, counter), { assertFormat: false, coerceTypes: true });
  assert.ok(counter.reads <= 2, 'construction with options read the schema ' + counter.reads + ' times');
  // Coercion does not reach through a local `$ref` (unchanged behaviour), so
  // the coerced property is a direct one.
  assert.strictEqual(v.validate({ n: 3, s: 'x', e: 'b' }).valid, true);
  const c = new Validator(counted({ type: 'object', properties: { n: { type: 'integer' } } }, counter), { coerceTypes: true });
  assert.strictEqual(c.validate({ n: '3' }).valid, true, 'coercion applies');
}

// Identity cache and the keywords option keep working.
{
  const plain = { type: 'object', properties: { a: { even: true } } };
  const a = new Validator(plain);
  // Registration waits for the first compile: a WeakMap entry cost five times
  // the rest of the constructor, for instances that may never validate.
  assert.notStrictEqual(new Validator(plain), a, 'construction alone does not register the instance');
  a.validate({ a: 1 });
  // A later validator over the object is its own (issue #122) and answers
  // through the first one's methods.
  const a2 = new Validator(plain);
  assert.notStrictEqual(a2, a);
  assert.strictEqual(a2.validate({ a: 1 }).valid, a.validate({ a: 1 }).valid);
  assert.ok(a2._borrowed && !a2._initialized && a2._jsFn === null, 'identity cache after the first compile');
  const b = { type: 'object', properties: { n: { type: 'number' } } };
  const vb = new Validator(b);
  vb.isValidObject({ n: 1 });
  vb.isValidObject({ n: 2 });
  const vb2 = new Validator(b);
  assert.ok(vb2 !== vb && vb2.isValidObject({ n: 1 }) && vb2._borrowed && vb2._jsFn === null, 'identity cache after the verdict-only compile');
  const k = new Validator(plain, { keywords: { even: (s, d) => !s || d % 2 === 0 } });
  assert.strictEqual(k.validate({ a: 3 }).valid, false);
  // Custom keywords compile into the verdict function now; the plain
  // validator above, for the same schema object, is not handed out for it.
  assert.strictEqual(k.engine(), 'codegen');
}

console.log('ok: construction does not walk the schema');
