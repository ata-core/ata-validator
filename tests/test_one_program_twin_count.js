'use strict';
// How many programs a small schema's twin compiles at a first rejection
// (lib/codegen-engine.js SmallTwin): the one-pass function when the errors are
// read, nothing when they are not, and the verdict only when the validator
// compiles at its sixty-fourth call or a JSON-text call, taking the one-pass
// function the twin built rather than generating it again. A schema whose
// errors the compiled validator answers from elsewhere (`errorMessage`)
// compiles as before, the verdict first. Counted at the generators.
const assert = require('assert');
const path = require('path');

assert.notStrictEqual(process.env.ATA_NO_SMALL_TWIN, '1', 'this test must run with the small-schema twin on');
const jc = require(path.join(__dirname, '..', 'lib', 'js-compiler.js'));
const jce = require(path.join(__dirname, '..', 'lib', 'js-compiler-errors.js'));
const n = { verdict: 0, combined: 0 };
const ov = jc.compileToJSCodegen;
jc.compileToJSCodegen = function (s, sm, uf, opts) { if (!(opts && (opts.full || opts.removeAdditional))) n.verdict++; return ov.apply(this, arguments); };
const oc = jce.compileToJSCombined;
jce.compileToJSCombined = function (s, V, sm, uf, opts) { if (!(opts && (opts.rich || opts.resultShape))) n.combined++; return oc.apply(this, arguments); };
const { Validator } = require('../index.js');

for (let i = 0; i < 20; i++) new Validator({ type: 'object', properties: { ['w' + i]: { type: 'integer' } } }).isValidObject({});

let k = 0;
const make = (extra) => { const name = 'p' + k++; return { name, v: new Validator({ type: 'object', properties: { [name]: { type: 'string', minLength: 2 }, n: { type: 'integer', minimum: 10, ...extra } }, required: [name] }) }; };
const count = (f) => { const a = { ...n }; f(); return { verdict: n.verdict - a.verdict, combined: n.combined - a.combined }; };
const onTwin = (v) => v._twin !== undefined && v._twin !== null && !(v._twin instanceof Validator);

{
  const { name, v } = make();
  v.validate({ [name]: 'ok' });
  assert.ok(onTwin(v), 'not on the twin');
  const c = count(() => { const r = v.validate({ [name]: 'x', n: 1 }); assert.strictEqual(r.valid, false); assert.ok(r.errors.length > 0); });
  assert.deepStrictEqual(c, { verdict: 0, combined: 1 }, 'a first rejection with its errors read');
  assert.ok(onTwin(v), 'the twin stopped answering at a rejection');
  const again = count(() => { for (let i = 0; i < 20; i++) v.validate({ [name]: 'x' }).errors; });
  assert.deepStrictEqual(again, { verdict: 0, combined: 0 }, 'later rejections on the twin');
  // The validator compiles at its sixty-fourth call: the verdict, and the
  // one-pass function the twin built.
  const handOver = count(() => { for (let i = 0; i < 64; i++) v.validate(i % 2 ? { [name]: 'ok' } : { [name]: 'x' }).errors; });
  assert.deepStrictEqual(handOver, { verdict: 1, combined: 0 }, 'the compile after a twin built the one-pass function');
  assert.ok(!onTwin(v), 'still on the twin past sixty-four calls');
}
{
  const { name, v } = make();
  v.validate({ [name]: 'ok' });
  const c = count(() => { for (let i = 0; i < 10; i++) assert.strictEqual(v.validate({ [name]: 'x' }).valid, false); });
  assert.deepStrictEqual(c, { verdict: 0, combined: 0 }, 'rejections whose errors are not read');
}
{
  const { name, v } = make();
  v.validate({ [name]: 'ok' });
  v.validate({ [name]: 'x' }).errors;
  const c = count(() => assert.strictEqual(v.validateJSON(JSON.stringify({ [name]: 'x' })).errors.length > 0, true));
  assert.deepStrictEqual(c, { verdict: 1, combined: 0 }, 'a JSON-text call after the twin built the one-pass function');
}
{
  const { name, v } = make({ errorMessage: 'n is too small' });
  v.validate({ [name]: 'ok' });
  const c = count(() => { const r = v.validate({ [name]: 'ok', n: 1 }); assert.strictEqual(r.errors[0].message, 'n is too small'); });
  assert.deepStrictEqual(c, { verdict: 1, combined: 1 }, 'errorMessage compiles as before');
  assert.ok(!onTwin(v), 'errorMessage stayed on the twin');
}

console.log('ok: a first rejection on the twin compiles the one-pass function when its errors are read and nothing when they are not; the verdict compiles at the hand-over and takes that function');
