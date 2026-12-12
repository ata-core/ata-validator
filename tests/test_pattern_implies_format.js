'use strict';
// lib/pattern-implies-format.js says a pattern's language is inside a format's
// only when it proves it, and declines everything else. Fixed cases, then a
// soundness check that does not use the prover's own reading of a pattern:
// random patterns in and out of its grammar, and for each it proves, random
// strings tested with the platform's RegExp (with and without the u flag) and
// with the format's own check. A string the pattern accepts and the format
// refuses fails the test. Then the verdicts with the pattern and format of a
// schema, against the same schema with the format check kept.
//
// node tests/test_pattern_implies_format.js
const assert = require('assert');
const { patternImpliesFormat } = require('../lib/pattern-implies-format.js');
const { uuid } = require('../lib/formats.js');

const UUID_V1_8 = '^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$';
const proved = [
  UUID_V1_8,
  '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$',
  '^(?:[0-9A-F]{8}\\-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12})$',
  '^\\d{8}-\\d{4}-4\\d{3}-[89]\\d{3}-\\d{12}$',
];
const declined = [
  UUID_V1_8.replace('[1-8]', '[1-9a-g]'),
  UUID_V1_8.replace('{12}', '{11}'),
  UUID_V1_8.slice(1),
  UUID_V1_8.slice(0, -1),
  '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|zz$',
  '^[^g]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$',
  '^.{36}$',
  '^(?=a)[0-9a-f]{36}$',
  '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\$',
  '^[0-9a-f]{8}-?[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$',
  '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]+$',
  '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$|^x',
  '^[\\w]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$',
  '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:)$',
  '',
];
for (const p of proved) assert.strictEqual(patternImpliesFormat('uuid', p), true, p);
for (const p of declined) assert.strictEqual(patternImpliesFormat('uuid', p), false, p);
for (const f of ['email', 'date', 'date-time', 'uri', 'hostname', 'time', 'ipv4', '__proto__', 'constructor'])
  assert.strictEqual(patternImpliesFormat(f, UUID_V1_8), false, f);

// Soundness, independent of the prover's parse: random patterns built from
// atoms, and for each one it proves, strings built position by position from
// the characters the platform RegExp says each atom matches (every code unit
// up to 0x2030 and the surrogate ends tried against the atom alone), mutated
// now and then. Every string the pattern accepts, with or without u, must be
// one the uuid check accepts.
let seed = 20261211;
const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >>> 12) % n; };
const pick = (a) => a[rnd(a.length)];
const ATOMS = ['[0-9a-f]', '[0-9a-fA-F]', '[0-9A-F]', '\\d', '[a-f]', '[89ab]', '[1-8]', 'a', 'F', '0', '-', '\\-', '[0-9a-g]', '[^0-9]', '.', '[\\w]', 'g', '[A-Z]', '[!-~]'];
const UNITS = []; for (let c = 0; c < 0x2030; c++) UNITS.push(String.fromCharCode(c)); UNITS.push('\ud800', '\udbff', '\udc00', '\udfff', '\uffff');
// A pattern compiles with u where it can and without it otherwise, as ata
// compiles it (\\- outside a class is an error under u).
const reOf = (s) => { try { return new RegExp(s, 'u'); } catch { return new RegExp(s); } };
const MEMBERS = new Map(ATOMS.map((a) => { const re = reOf('^' + a + '$'); return [a, UNITS.filter((u) => re.test(u))]; }));
const ODD = '0123456789abcdefABCDEFgGzZ-_ .!\u00e9\ud83d\ude00\ud800\uff10';
let provedRandom = 0, matched = 0, checked = 0;
for (let t = 0; t < 30000; t++) {
  const alts = [];
  for (let a = 1 + rnd(3); a > 0; a--) {
    const parts = []; let len = 0;
    const target = rnd(4) ? 36 : 30 + rnd(10);
    while (len < target) {
      const dash = len === 8 || len === 13 || len === 18 || len === 23;
      const atom = dash && rnd(8) ? '-' : rnd(10) ? pick(ATOMS.slice(0, 7)) : pick(ATOMS);
      const n = Math.min(1 + rnd(dash ? 1 : 4), target - len);
      parts.push([atom, n]); len += n;
    }
    alts.push(parts);
  }
  const text = (parts) => parts.map(([a, n]) => (n > 1 ? `${a}{${n}}` : a)).join('');
  const src = alts.length > 1 ? `^(${alts.map(text).join('|')})$` : `^${text(alts[0])}$`;
  if (!patternImpliesFormat('uuid', src)) continue;
  provedRandom++;
  const re = reOf(src), re0 = new RegExp(src);
  for (let k = 0; k < 200; k++) {
    let s = '';
    for (const [a, n] of pick(alts)) for (let r = 0; r < n; r++) s += pick(MEMBERS.get(a));
    if (rnd(4) === 0) { const j = rnd(s.length + 1); s = s.slice(0, j) + pick(ODD) + s.slice(j + (rnd(2))); }
    checked++;
    const u = re.test(s);
    assert.strictEqual(u, re0.test(s), `u flag changes the answer of ${src} on ${JSON.stringify(s)}`);
    if (u) { matched++; assert.ok(uuid(s), `${src} accepts ${JSON.stringify(s)}, which uuid refuses`); }
  }
}
assert.ok(provedRandom > 100 && matched > 10000, `too few proved patterns (${provedRandom}) or matches (${matched}) to say anything`);

// The verdict: a schema with the pattern and the format answers as the same
// schema whose format check is kept (the format under a name the prover does
// not know, registered as the built-in uuid check).
const { Validator } = require('../index.js');
const a = new Validator({ type: 'string', format: 'uuid', pattern: UUID_V1_8 });
const b = new Validator({ type: 'string', format: 'uuid-kept', pattern: UUID_V1_8 }, { formats: { 'uuid-kept': uuid } });
const c = new Validator({ type: 'object', properties: { id: { type: 'string', format: 'uuid', pattern: UUID_V1_8 } }, required: ['id'], additionalProperties: false });
let docs = 0;
for (let k = 0; k < 200000; k++) {
  let s = '';
  for (let i = 0; i < 36; i++) s += i === 8 || i === 13 || i === 18 || i === 23 ? (rnd(30) ? '-' : pick(ODD)) : i === 14 ? '0123456789abcdefg'[rnd(17)] : i === 19 ? '89abAB0fg'[rnd(9)] : rnd(40) ? '0123456789abcdefABCDEF'[rnd(22)] : pick(ODD);
  const want = b.isValidObject(s);
  assert.strictEqual(a.isValidObject(s), want, JSON.stringify(s));
  assert.strictEqual(c.isValidObject({ id: s }), want, JSON.stringify(s));
  docs++;
}
console.log(`ok: ${proved.length} patterns proved and ${declined.length} declined as written; ${provedRandom} random patterns proved, ${checked} strings checked against them, ${matched} accepted and every one a uuid; ${docs} documents answer as with the format check kept`);
