'use strict';
// A document the small-schema twin rejects is never accepted later because a
// generated program came out empty or broken. The one-pass generator
// (compileToJSCombined in lib/js-compiler-errors.js) is replaced here by
// programs that decline, throw, accept everything, throw only on the document
// itself, or reject with no errors, for validators past the first sixteen of
// the process, whose first call a twin answers. Each rejected document must
// stay rejected, with a non-empty error list or a thrown read, from
// validate() and from isValidObject(), at its first call, after the errors
// are read, and past the twin's sixty-fourth call. Where the program declines
// or fails its probe, the errors come from the error function and are the
// real ones.
//
// The same holds, with the real generator, for schemas made only of
// references into themselves, the shape behind every silent acceptance this
// repository has had: their errors are the interpreted engine's.
const assert = require('assert');
const path = require('path');

assert.notStrictEqual(process.env.ATA_NO_SMALL_TWIN, '1', 'this test must run with the small-schema twin on');
const jce = require(path.join(__dirname, '..', 'lib', 'js-compiler-errors.js'));
const real = jce.compileToJSCombined;
let mode = 'real';
let hits = 0;
const VALID = (V) => () => V;
jce.compileToJSCombined = function (schema, V, sm, uf, opts) {
  // validate() as the one-pass function in its result shape (onePassOf in
  // lib/codegen-engine.js) is trusted as it comes from the generator, which
  // declines an empty program itself; it is left real here.
  if (mode === 'real' || (opts && opts.resultShape)) return real.apply(this, arguments);
  hits++;
  if (mode === 'null') return null;
  if (mode === 'throw') throw new Error('generator broke');
  if (mode === 'valid') return VALID(V);
  if (mode === 'emptyReject') return () => ({ valid: false, errors: [] });
  if (mode === 'throwOnDoc') {
    // Passes the probes ({}, a probe object of empty strings, null, 0) and
    // throws on the document this test sends, which has a number in `n`.
    return (d) => { if (d && typeof d === 'object' && typeof d.n === 'number') throw new Error('broke on the document'); return V; };
  }
  throw new Error('unknown mode ' + mode);
};
const { Validator } = require('../index.js');

// Sixteen schemas first, so the ones below start on the twin.
for (let i = 0; i < 20; i++) new Validator({ type: 'object', properties: { ['w' + i]: { type: 'integer' } } }).isValidObject({});

// The small twin answered the first call: it counted the call and is not a
// large schema's interpreted Validator.
const tookTwin = (v) => v._coldCalls !== undefined && !(v._twin instanceof Validator);
let k = 0;
const schema = () => ({ type: 'object', properties: { ['s' + k]: { type: 'string', minLength: 2 }, n: { type: 'integer', minimum: 10 } }, required: ['s' + k++, 'n'] });
const generic = (errs) => errs.length === 1 && errs[0].keyword === 'validation';

for (const m of ['null', 'throw', 'valid', 'emptyReject', 'throwOnDoc']) {
  for (const opts of [{}, { richErrors: false }]) {
    for (const readAt of [0, 1, 70]) {
      const s = schema();
      const name = Object.keys(s.properties)[0];
      const good = { [name]: 'ok', n: 11 };
      const bad = { [name]: 'x', n: 3 };
      const v = new Validator(s, opts);
      mode = m;
      const before = hits;
      const label = `${m} ${JSON.stringify(opts)} read at ${readAt}`;
      for (let call = 0; call < 80; call++) {
        const doc = call === 0 || call % 5 === 0 ? bad : good;
        const r = v.validate(doc);
        if (call === 0) assert.ok(tookTwin(v), `${label}: the first call was not the twin's`);
        if (doc === bad) {
          assert.strictEqual(r.valid, false, `${label}, call ${call}: a rejected document was accepted`);
          assert.strictEqual(v.isValidObject(bad), false, `${label}, call ${call}: isValidObject accepted a rejected document`);
          if (call >= readAt) {
            let errs = null;
            try { errs = r.errors; } catch { errs = 'threw'; }
            if (errs !== 'threw') {
              assert.ok(Array.isArray(errs) && errs.length > 0, `${label}, call ${call}: a rejection with no errors`);
              if (m === 'null' || m === 'throw') assert.ok(!generic(errs), `${label}, call ${call}: the error function did not stand in: ${JSON.stringify(errs)}`);
            }
          }
        } else {
          assert.strictEqual(r.valid, true, `${label}, call ${call}: a valid document was rejected`);
        }
      }
      mode = 'real';
      assert.ok(hits > before, `${label}: the replaced generator was never asked, so this checked nothing`);
    }
  }
}

// Schemas of references into themselves, with the real generator.
const refs = [
  [{ $defs: { a: { type: 'integer', minimum: 5 } }, $ref: '#/$defs/a' }, [1, 'x', 4.5], [5, 9]],
  [{ $ref: '#/$defs/a', $defs: { a: { $ref: '#/$defs/b' }, b: { type: 'string', maxLength: 2 } } }, ['abc', 1], ['ab', '']],
  [{ type: 'object', properties: { c: { $ref: '#' }, v: { type: 'integer' } }, additionalProperties: false }, [{ c: { v: 'x' } }, { c: { c: { z: 1 } } }], [{ c: { c: { v: 1 } } }, {}]],
  [{ properties: { x: { $ref: '#/$defs/x' } }, $defs: { x: { minimum: 3 } } }, [{ x: 1 }], [{ x: 3 }, { y: 0 }]],
  [{ items: { $ref: '#/$defs/i' }, $defs: { i: { anyOf: [{ type: 'null' }, { $ref: '#/$defs/n' }] }, n: { type: 'number', exclusiveMinimum: 0 } } }, [[0], [null, -1]], [[null, 1], []]],
];
const shape = (errs) => errs.map((e) => [e.keyword, e.instancePath, e.schemaPath, e.message]);
let r = 0;
for (const [base, bads, goods] of refs) {
  for (const opts of [{}, { richErrors: false }]) {
    const s = { $comment: 'refs ' + r++, ...base };
    const v = new Validator(s, opts);
    const ref = new Validator(s, { ...opts, engine: 'interpreter' });
    for (let call = 0; call < 80; call++) {
      const list = call % 3 === 0 ? bads : goods;
      const doc = list[call % list.length];
      const a = v.validate(doc);
      if (call === 0) assert.ok(tookTwin(v), `${JSON.stringify(base)}: the first call was not the twin's`);
      const b = ref.validate(doc);
      assert.strictEqual(a.valid, b.valid, `${JSON.stringify(base)} call ${call} on ${JSON.stringify(doc)}: verdict`);
      assert.strictEqual(v.isValidObject(doc), b.valid, `${JSON.stringify(base)} call ${call}: isValidObject`);
      if (!a.valid) {
        assert.ok(a.errors.length > 0, `${JSON.stringify(base)} call ${call}: a rejection with no errors`);
        assert.deepStrictEqual(shape(a.errors), shape(b.errors), `${JSON.stringify(base)} call ${call}: errors`);
      }
    }
  }
}

console.log(`ok: a document the twin rejects stays rejected with errors when the one-pass program declines, throws, accepts everything or reports nothing (${hits} replaced programs asked), and schemas of references into themselves report the interpreted engine's errors`);
