'use strict';

// After its first call, parse() is the validator's own function: through the
// prototype method, one function for every validator, the engine stops
// inlining the call once two validators parse. This holds what the binding
// must not change.

const assert = require('assert');
const { Validator } = require('..');

const schema = { type: 'object', properties: { a: { type: 'number' }, b: { type: 'string' } }, required: ['a'] };

// Bound on the first call, and the same answers before and after.
{
  const v = new Validator(schema);
  assert.ok(!Object.hasOwn(v, 'parse'), 'nothing is bound before the first call');
  const first = v.parse({ a: 1, b: 'x', extra: true });
  assert.ok(Object.hasOwn(v, 'parse'), 'the first call binds parse to the validator');
  const second = v.parse({ a: 1, b: 'x', extra: true });
  assert.deepStrictEqual(first, { a: 1, b: 'x' });
  assert.deepStrictEqual(second, first);
  for (let i = 0; i < 3; i++) {
    assert.throws(() => v.parse({ b: 'x' }), (e) => e.name === 'AtaValidationError' && Array.isArray(e.errors) && e.errors.length > 0);
  }
  // Taken off the validator, it still answers.
  const { parse } = v;
  assert.deepStrictEqual(parse({ a: 2, zz: 1 }), { a: 2 });
  assert.throws(() => parse({}), (e) => e.name === 'AtaValidationError');
}

// A subclass with its own parse keeps it on every call.
{
  class Wrapped extends Validator {
    parse(d) { return { wrapped: super.parse(d) }; }
  }
  const w = new Wrapped(schema);
  for (let i = 0; i < 3; i++) assert.deepStrictEqual(w.parse({ a: 1, extra: 1 }), { wrapped: { a: 1 } });
  assert.ok(!Object.hasOwn(w, 'parse'), 'the subclass method is not hidden by a bound one');
}

// A parse put on the instance before the first call is kept as well.
{
  const v = new Validator(schema);
  const inner = Validator.prototype.parse;
  v.parse = function (d) { return ['mine', inner.call(this, d)]; };
  for (let i = 0; i < 3; i++) assert.deepStrictEqual(v.parse({ a: 1 }), ['mine', { a: 1 }]);
}

// A validator that declines keeps declining with its reason, bound or not.
{
  const open = new Validator({ type: 'object', patternProperties: { '^x': { type: 'number' } } });
  for (let i = 0; i < 3; i++) assert.throws(() => open.parse({ x1: 1 }), /parse\(\) is not available for this validator/);
}

// A check added after the first parse() is in the next one. The copy built
// before it kept accepting what isValidObject refused (1.66.3 and 2.0.0-rc.7).
{
  const v = new Validator(schema);
  assert.deepStrictEqual(v.parse({ a: 13 }), { a: 13 });
  v._extendVerdict(() => (d) => d.a !== 13);
  assert.strictEqual(v.isValidObject({ a: 13 }), false);
  for (let i = 0; i < 3; i++) {
    assert.throws(() => v.parse({ a: 13 }), (e) => e.name === 'AtaValidationError');
    assert.deepStrictEqual(v.parse({ a: 1, extra: 1 }), { a: 1 });
  }
  assert.ok(Object.hasOwn(v, 'parse'), 'bound again after the rebuild');
}

// Two validators of two schemas each keep their own function.
{
  const one = new Validator(schema);
  const two = new Validator({ type: 'object', properties: { id: { type: 'integer' } }, required: ['id'] });
  for (let i = 0; i < 3; i++) {
    assert.deepStrictEqual(one.parse({ a: i, id: 9 }), { a: i });
    assert.deepStrictEqual(two.parse({ id: i, a: 9 }), { id: i });
  }
}

console.log('ok: parse() bound to the validator answers as the method did');
