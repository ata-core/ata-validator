'use strict';
// On V8 a function compiled for this process checks an address under 64
// characters by one expression (lib/js-compiler.js emailExpression) and leaves
// the rest to the scan every other engine and written module runs
// (lib/formats-source.js emailSource). The two are one rule: this holds them
// to one answer on addresses built from the scan's own boundaries, and holds a
// Validator's calls to it as well.
const assert = require('assert');
const { Validator } = require('..');
const { emailExpression, emailHelper } = require('../lib/js-compiler')._internal;

const scan = new Function(emailHelper() + ';return _em')();
const byExpression = new Function(emailExpression() + ';return _em')();
let seed = 7;
const next = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 8) % n; };

const texts = new Set(['', '@', 'a@b', 'a@b.', 'a@.b', '.a@b', 'a.@b', 'a..b@c', 'a@b..c', 'a@-b', 'a@b-', 'a@b--c', 'a@b\n', '\na@b', 'a@b@c', '"a b"@c.d', '"a@b"@c', '"a"b@c', 'a@[127.0.0.1]', 'a@[IPv6:::1]', 'a@[x]', 'a@b]', '"@b']);
// Every character at each kind of place: first, inside and last of the local
// part, and first, inside and last of a label.
for (let c = 0; c < 0x10000; c += c < 0x300 ? 1 : 37) {
  const x = String.fromCharCode(c);
  for (const t of [x + 'a@b.c', 'a' + x + 'a@b.c', 'a' + x + '@b.c', 'a@' + x + 'b.c', 'a@b' + x + 'b.c', 'a@b' + x + '.c', 'a@b.c' + x]) texts.add(t);
}
// The lengths where a part, a label and the whole stop being short.
for (let n = 55; n <= 70; n++) texts.add('a'.repeat(n) + '@b.c').add('a@' + 'b'.repeat(n)).add('a@' + 'b'.repeat(n) + '.c').add('a.b'.repeat(n / 3 | 0) + '@c').add('a@b' + '.c'.repeat(n / 2 | 0));
const good = ['a', 'Z', '9', '.', '-', '_', '+', "'", 'ab', 'com'], other = ['@', '"', '[', ']', ' ', '\\', '\u00e9', '\n', '--', '..'];
const word = (odd) => { let s = ''; for (let k = 1 + next(7); k > 0; k--) s += next(odd) === 0 ? other[next(other.length)] : good[next(good.length)]; return s; };
for (let i = 0; i < 300000; i++) texts.add(word(12) + '@' + word(12));

let accepted = 0;
for (const s of texts) {
  const want = scan(s);
  if (byExpression(s) !== want) assert.fail(`${JSON.stringify(s)}: the scan answers ${want}`);
  accepted += want;
}
assert.ok(accepted > 20000 && accepted < texts.size - 20000, `both answers are common: ${accepted} of ${texts.size}`);

const v = new Validator({ type: 'object', properties: { e: { type: 'string', format: 'email' }, u: { type: 'string', format: 'uuid' } }, required: ['e'] });
for (let i = 0; i < 100; i++) { v.isValidObject({ e: 'a@b.c' }); v.validate({ e: 'a@b.c' }); }
let k = 0;
for (const s of texts) {
  if (k++ % 5 !== 0) continue;
  const want = scan(s);
  assert.strictEqual(v.isValidObject({ e: s }), want, `isValidObject ${JSON.stringify(s)}`);
  const r = v.validate({ e: s });
  assert.strictEqual(r.valid, want, `validate ${JSON.stringify(s)}`);
  if (!want) assert.strictEqual(r.errors.length, 1);
}
console.log(`ok: the email expression and the scan agree on ${texts.size} addresses, ${accepted} accepted`);
