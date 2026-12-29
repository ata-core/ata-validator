'use strict';
// minLength and maxLength count code points. The generated code settles most
// strings by their UTF-16 length and scans only as far as the bound needs
// (lib/js-compiler.js cpShort), so what this holds is that no string near a
// bound is answered differently from counting it, on every path that writes the
// check: the verdict, the errors, a property name, and a standalone module.
const assert = require('assert');
const { Validator } = require('..');
const { toStandaloneModule } = require('../aot');

const units = ['a', '\u00e9', '\ud83d', '\ude00', '\ud83d\ude00'];
const strings = new Set(['']);
for (let len = 1; len <= 6; len++) {
  const total = units.length ** len;
  for (let i = 0; i < total; i += len < 5 ? 1 : 7) {
    let s = '';
    for (let k = 0, n = i; k < len; k++, n = Math.floor(n / units.length)) s += units[n % units.length];
    strings.add(s);
  }
}
// A pair at every place of a longer string, where a bounded scan may stop early.
for (let len = 6; len <= 16; len++) for (let at = 0; at <= len; at++) for (const pairs of [1, 2, 4]) strings.add('a'.repeat(at) + '\ud83d\ude00'.repeat(pairs) + 'b'.repeat(len - at));

const bounds = [{ minLength: 1 }, { minLength: 2 }, { minLength: 2.5 }, { minLength: 5 }, { minLength: 8 }, { maxLength: 0 }, { maxLength: 3 }, { maxLength: 7.5 },
  { minLength: 3, maxLength: 4 }, { minLength: 2.5, maxLength: 9 }, { minLength: 8, maxLength: 8 }, { minLength: 8, maxLength: 64 }, { minLength: 5, maxLength: 3 }];
const holds = (s, b) => { const n = [...s].length; return !(n < b.minLength) && !(n > b.maxLength); };

let checked = 0;
for (const b of bounds) {
  const value = new Validator({ type: 'string', ...b });
  const inside = new Validator({ type: 'object', properties: { v: { type: 'string', ...b }, w: b }, required: ['v'] });
  const name = new Validator({ type: 'object', propertyNames: b });
  const module_ = { exports: {} };
  new Function('module', 'exports', 'require', toStandaloneModule(inside, { format: 'cjs' }))(module_, module_.exports, require);
  // The compiled function replaces the first answers' path after a few calls.
  for (let i = 0; i < 80; i++) { value.isValidObject('abc'); inside.isValidObject({ v: 'abc' }); name.isValidObject({ abc: 1 }); value.validate('abc'); inside.validate({ v: 'abc' }); name.validate({ abc: 1 }); }
  for (const s of strings) {
    const want = holds(s, b), at = `${JSON.stringify(b)} ${JSON.stringify(s)}`;
    assert.strictEqual(value.isValidObject(s), want, `value ${at}`);
    assert.strictEqual(value.validate(s).valid, want, `value errors ${at}`);
    assert.strictEqual(inside.isValidObject({ v: s }), want, `property ${at}`);
    assert.strictEqual(inside.isValidObject({ v: s, w: s }), want, `untyped property ${at}`);
    const r = inside.validate({ v: s });
    assert.strictEqual(r.valid, want, `property errors ${at}`);
    if (!want) assert.ok(r.errors.length > 0, `an error for ${at}`);
    assert.strictEqual(name.isValidObject({ [s]: 1 }), want, `name ${at}`);
    assert.strictEqual(name.validate({ [s]: 1 }).valid, want, `name errors ${at}`);
    const m = module_.exports;
    assert.strictEqual((m.isValid || m.default.isValid)({ v: s }), want, `module ${at}`);
    checked++;
  }
}
console.log(`ok: ${checked} strings near a length bound are answered as counting them answers`);
