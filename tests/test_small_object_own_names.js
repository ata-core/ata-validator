'use strict';
// A small object's fields are its own. The verdicts of flat schemas learn that
// from the walk over a closed object's keys (lib/tier0.js), and generated code
// reads the prototype after the first checks (withPlain in lib/js-compiler.js).
// Both must answer as one reading of the rule does, on objects that hide a
// key, change the order, lack the prototype, or inherit a name put on
// Object.prototype after the validator was built, whether it can be listed or not.
const assert = require('assert');
const { Validator } = require('..');
const { buildTier0Plan, tier0Verdict } = require('../lib/tier0');

const str = { type: 'string' }, num = { type: 'number' };
const obj = (properties, required, closed) => ({ type: 'object', properties, required, ...(closed ? { additionalProperties: false } : {}) });
const flat = [];
for (const closed of [true, false]) for (const required of [['a'], ['a', 'b'], ['b'], [], ['a', 'b', 'c']]) flat.push(obj({ a: str, b: str, c: num }, required, closed));

const own = (d, k) => Object.prototype.hasOwnProperty.call(d, k) && d[k] !== undefined;
const ok = (s, v) => s.type === 'string' ? typeof v === 'string' : typeof v === 'number' && Number.isFinite(v);
const rule = (s, d) => typeof d === 'object' && d !== null && !Array.isArray(d) &&
  s.required.every((k) => own(d, k)) &&
  Object.keys(s.properties).every((k) => !own(d, k) || ok(s.properties[k], d[k])) &&
  (s.additionalProperties !== false || Object.keys(d).every((k) => k in s.properties && Object.prototype.hasOwnProperty.call(s.properties, k)));

const docs = [];
const vals = { a: [undefined, 'x', 1], b: [undefined, 'y', 2], c: [undefined, 3, 'z'] };
for (const a of vals.a) for (const b of vals.b) for (const c of vals.c) for (const order of ['abc', 'cba', 'bxca', 'x']) {
  const d = {};
  for (const k of order) { if (k === 'x') d.x = 1; else { const v = { a, b, c }[k]; if (v !== undefined) d[k] = v; } }
  docs.push(d);
  docs.push(Object.assign(Object.create(null), d));
  docs.push(Object.assign(Object.create({ a: 'up', b: 'up' }), d));
  const hidden = { ...d };
  if ('a' in hidden) Object.defineProperty(hidden, 'a', { enumerable: false });
  docs.push(hidden);
  docs.push({ ...d, b: undefined });
}
docs.push([], null, 'a', 1, Object.assign([], { a: 'x', b: 'y', c: 1 }));

const engines = flat.map((s) => {
  const v = new Validator(s, { richErrors: false }), i = new Validator(s, { engine: 'interpreter' }), t = tier0Verdict(buildTier0Plan(s));
  // An anyOf branch is a function of its own that several shapes reach.
  const branch = new Validator({ type: 'array', items: { anyOf: [{ $ref: '#/$defs/one' }, { type: 'object', properties: { never: str }, required: ['never'] }] }, $defs: { one: s } });
  return { s, all: { 'generated code': (d) => v.isValidObject(d), interpreter: (d) => i.isValidObject(d), 'flat plan': t, validate: (d) => v.validate(d).valid, 'anyOf branch': (d) => branch.isValidObject([d]) } };
});
let n = 0;
const run = (when) => {
  for (const { s, all } of engines) for (const d of docs) {
    const want = rule(s, d);
    for (const [name, f] of Object.entries(all)) {
      n++;
      assert.strictEqual(f(d), want, `${name}, ${when}: ${JSON.stringify(s)} on ${JSON.stringify(d)} with keys ${d && Object.getOwnPropertyNames(Object(d))}`);
    }
  }
};
const put = (when, props) => {
  try { for (const [k, p] of Object.entries(props)) Object.defineProperty(Object.prototype, k, { configurable: true, ...p }); run(when); } finally { for (const k of Object.keys(props)) delete Object.prototype[k]; }
};
for (let r = 0; r < 3; r++) run('ordinary');
put('a good value inherited, listed', { a: { value: 'in', enumerable: true, writable: true } });
put('a good value inherited, not listed', { a: { value: 'in', writable: true } });
put('a bad value inherited', { c: { value: 'bad', writable: true }, b: { value: 7, writable: true } });
put('an accessor that answers a document alone', { a: { get() { return this === Object.prototype ? undefined : 'in'; }, set(v) { Object.defineProperty(this, 'a', { value: v, enumerable: true, writable: true, configurable: true }); } } });
put('a stranger listed', { zz: { value: 1, enumerable: true, writable: true } });
run('after');

// A caller's format function is asked about the document's own values only.
for (const closed of [true, false]) for (const required of [['a'], []]) {
  const seen = [];
  const s = obj({ a: { type: 'string', format: 'mine' }, c: num }, required, closed);
  const v = new Validator(s, { formats: { mine: (x) => { seen.push(x); return true; } } });
  Object.defineProperty(Object.prototype, 'a', { value: 'in', configurable: true, writable: true });
  try {
    for (let i = 0; i < 80; i++) assert.strictEqual(v.isValidObject({ c: 1 }), required.length === 0);
    assert.deepStrictEqual(seen, [], 'a format function was handed an inherited value');
  } finally { delete Object.prototype.a; }
}
// The open object of the closure tree walks what is an object to typeof: one
// without a prototype and one of another realm like any other, and an array, a
// null or a string as its type says.
{
  const other = require('node:vm').runInNewContext('({ a: "x", c: 1 })');
  const bad = require('node:vm').runInNewContext('({ a: 1 })');
  for (const type of ['object', undefined, ['object', 'array'], ['object', 'null']]) for (const extra of [{}, { minProperties: 1 }]) {
    const inner = { properties: { a: str, b: str, c: num }, required: ['a'], ...(type && { type }), ...extra };
    const s = { type: 'object', properties: { x: inner, deep: { type: 'object', properties: { y: inner } } } };
    const gen = new Validator(s), walk = new Validator(s, { engine: 'interpreter' });
    for (const d of [other, bad, Object.assign(Object.create(null), { a: 'x' }), Object.create(null), Object.create({ a: 'x' }), Object.assign(Object.create({ c: 'bad' }), { a: 'x' }), [], Object.assign([], { a: 1 }), null, 'x', 1, () => 1, {}, { a: 'x' }]) {
      for (const doc of [{ x: d }, { deep: { y: d } }]) {
        const want = gen.isValidObject(doc);
        for (let i = 0; i < 20; i++, n++) assert.strictEqual(walk.isValidObject(doc), want, `open object, ${JSON.stringify(inner)}`);
        assert.strictEqual(walk.validate(doc).valid, want);
      }
    }
  }
}
console.log(`test_small_object_own_names: ok, ${n} answers, ${docs.length} documents`);
