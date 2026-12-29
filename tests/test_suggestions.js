'use strict';

const assert = require('assert');
const { suggestFor, suggestEnumTypo } = require('../lib/suggestions');

const cases = [
  // enum typo
  {
    err: { keyword: 'enum', received: '"adimn"', params: { allowedValues: ['admin', 'user', 'guest'] } },
    data: null,
    expectKind: 'typo',
    expectTextIncludes: 'admin',
  },
  // enum no close match
  {
    err: { keyword: 'enum', received: '"completely-different"', params: { allowedValues: ['admin', 'user', 'guest'] } },
    data: null,
    expect: null,
  },
  // required typo
  {
    err: { keyword: 'required', path: '', params: { missingProperty: 'email' } },
    data: { emial: 'a@b.co' },
    expectKind: 'similar-key',
    expectTextIncludes: 'email',
  },
  // required no similar
  {
    err: { keyword: 'required', path: '', params: { missingProperty: 'email' } },
    data: { foo: 'bar' },
    expect: null,
  },
  // a short name is not a typo of another short name
  {
    err: { keyword: 'required', path: '', params: { missingProperty: 'c' } },
    data: { a: 1, b: true },
    expect: null,
  },
  // two edits is not a typo of a four-letter name
  {
    err: { keyword: 'required', path: '', params: { missingProperty: 'name' } },
    data: { age: 30 },
    expect: null,
  },
  // two letters swapped is one edit, so a four-letter name still gets it
  {
    err: { keyword: 'required', path: '', params: { missingProperty: 'name' } },
    data: { nmae: 'x', age: 30 },
    expectKind: 'similar-key',
    expectTextIncludes: 'nmae',
  },
  // the nearest key wins, not the first one within reach
  {
    err: { keyword: 'required', path: '', params: { missingProperty: 'address' } },
    data: { adres: 'x', adress: 'y' },
    expectKind: 'similar-key',
    expectTextIncludes: '`adress`',
  },
  // two keys equally near say nothing
  {
    err: { keyword: 'required', path: '', params: { missingProperty: 'color' } },
    data: { colr: 1, colour: 2 },
    expect: null,
  },
  // enum: one letter off a two-letter value is not a typo
  {
    err: { keyword: 'enum', received: '"ox"', params: { allowedValues: ['on', 'up'] } },
    data: null,
    expect: null,
  },
  // format email no @
  {
    err: { keyword: 'format', received: '"nope"', params: { format: 'email' } },
    data: null,
    expectKind: 'format',
    expectTextIncludes: "missing '@'",
  },
  // format date bad month
  {
    err: { keyword: 'format', received: '"2026-13-01"', params: { format: 'date' } },
    data: null,
    expectKind: 'format',
    expectTextIncludes: 'month must be 01-12',
  },
  // type coercion integer
  {
    err: { keyword: 'type', received: '"42"', params: { type: 'integer' } },
    data: null,
    expectKind: 'coercion',
    expectTextIncludes: 'coerce',
  },
  // type no coercion (non-numeric string)
  {
    err: { keyword: 'type', received: '"nope"', params: { type: 'integer' } },
    data: null,
    expect: null,
  },
];

for (const c of cases) {
  const out = suggestFor(c.err, c.data);
  if (c.expect === null) {
    assert.strictEqual(out, null, `expected no suggestion for ${JSON.stringify(c.err)}, got ${JSON.stringify(out)}`);
    continue;
  }
  assert.ok(out, `expected suggestion for ${JSON.stringify(c.err)}`);
  if (c.expectKind) assert.strictEqual(out.kind, c.expectKind);
  if (c.expectTextIncludes) assert.ok(out.text.includes(c.expectTextIncludes), `expected text to include "${c.expectTextIncludes}", got "${out.text}"`);
  assert.ok(out.text.length <= 60, `suggestion text >60 chars: "${out.text}"`);
}

// The nearest name against the full edit distance of every candidate, written
// out here: nothing `nearest` skips may be an answer.
function distance (a, b) {
  const t = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => i === 0 ? j : j === 0 ? i : 0));
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      t[i][j] = Math.min(t[i - 1][j] + 1, t[i][j - 1] + 1, t[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) t[i][j] = Math.min(t[i][j], t[i - 2][j - 2] + 1);
    }
  }
  return t[a.length][b.length];
}
let seed = 7;
const rand = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 8) % n; };
const word = (n) => Array.from({ length: n }, () => 'abAc1!é_'[rand(8)]).join('');
let hits = 0;
for (let i = 0; i < 60000; i++) {
  const target = word(1 + rand(8));
  const keys = Array.from({ length: 1 + rand(4) }, () => {
    let k = target;
    for (let e = rand(5); e > 0; e--) {
      const at = rand(k.length + 1);
      k = [k.slice(0, at) + word(1) + k.slice(at), k.slice(0, at) + k.slice(at + 1), k.slice(0, at) + word(1) + k.slice(at + 1), k.slice(0, at) + (k[at + 1] || '') + (k[at] || '') + k.slice(at + 2)][rand(4)];
    }
    return k;
  });
  const budget = target.length < 3 ? 0 : target.length < 5 ? 1 : 2;
  const near = keys.map((k) => distance(target, k)).map((d) => d > 0 && d <= budget ? d : Infinity);
  const best = Math.min(...near);
  const want = best < Infinity && near.filter((d) => d === best).length === 1 ? keys[near.indexOf(best)] : null;
  const got = suggestEnumTypo(target, keys);
  assert.strictEqual(got && got.text, want === null ? null : `did you mean \`${want}\`?`, JSON.stringify([target, keys]));
  if (want !== null) hits++;
}
assert.ok(hits > 10000, `too few suggestions compared: ${hits}`);

console.log(`ok: ${hits} suggestions of 60000 name lists as the full distance gives them, ${cases.length} suggestion table cases`);
