'use strict';
// lib/pattern-scanners.js against the pattern texts it serves. First, every
// scanner's tables are built again from the pattern text (the minimal
// automaton of scripts/gen-pattern-dfa.js) and the generated file must be
// what that gives, byte for byte: the scanner that ships is the minimal
// automaton of the text. Then the construction itself is held to the
// platform's regular expression engine, with and without the u flag, on
// generated strings around every class boundary and on random strings, and
// patterns outside its grammar must be refused. Then the verdict of a schema
// with the pattern against the regular expression.
//
// node tests/test_pattern_scanners.js
const assert = require('assert');
const fs = require('fs');
const gen = require('../scripts/gen-pattern-scanners.js');
const { patternTables } = require('../scripts/gen-pattern-dfa.js');
const { scannerFor } = require('../lib/pattern-scanners.js');

assert.strictEqual(fs.readFileSync(gen.file, 'utf8'), gen.render(), 'lib/pattern-scanners.js is not what scripts/gen-pattern-scanners.js writes from the pattern texts');
assert.strictEqual(fs.readFileSync(gen.textsFile, 'utf8'), gen.renderTexts(), 'lib/pattern-texts.js is not what scripts/gen-pattern-scanners.js writes');

// The generator loads the file only for a text that passes this test.
for (const p of gen.PATTERNS) assert.ok(require('../lib/js-compiler.js')._internal.mayHaveScanner(p), 'mayHaveScanner (lib/js-compiler.js) turns away a pattern with a scanner: ' + p);

for (const bad of ['^.{2}$', '^[^a]$', '^a(?=b)$', '^a\\1$', 'a$', '^a', '^a*?$', '^\\p{L}$', '^[é]$', '^(?<n>a)$', '^a$|^b$'])
  assert.throws(() => patternTables(bad), Error, bad);

let seed = 20261212;
const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >>> 12) % n; };
const pick = (a) => a[rnd(a.length)];
let total = 0;
(async () => {
const { scanner, scannerIndex } = require('../lib/pattern-scanners.js');
for (const [pi, p] of gen.PATTERNS.entries()) {
  const scan0 = new Function('return ' + scannerFor(p))(), kern = scanner(scannerIndex(p));
  assert.strictEqual(scannerIndex(p), pi);
  const scan = (s) => { const a = scan0(s); if (kern(s) !== a) assert.fail(`the scanner of pattern ${pi} and its source differ on ${JSON.stringify(s)}`); return a; };
  const reU = new RegExp(p, 'u'), re = new RegExp(p);
  const check = (s) => { total++; const w = reU.test(s); if (scan(s) !== w || re.test(s) !== w) assert.fail(`${p}: ${JSON.stringify(s)} scanner ${scan(s)}, RegExp u ${w}, RegExp ${re.test(s)}`); };
  // every code unit at every position of some accepted and refused strings
  for (const b of ['a@b.co', "a'b.c+d_e-f@g-h.ij.kl", 'ab@c.d', '.a@b.co', 'a..b@c.co', 'a@b-.co', 'a@-b.co', 'a@b.c1', 'a.@b.co', "a'@b.co"])
    for (let i = 0; i <= b.length; i++) for (let c = 0; c < 0x10000; c += (c < 0x300 || (c >= 0xd7f0 && c < 0xe010) || c > 0xffe0 || (c >= 0x2020 && c < 0x2030) ? 1 : 97)) { const ch = String.fromCharCode(c); check(b.slice(0, i) + ch + b.slice(i)); check(b.slice(0, i) + ch + b.slice(i + 1)); }
  // random strings over the characters the classes split on
  const AL = "aZ09_'+-.@é \n\r 😀\ud800%";
  for (let k = 0; k < 1500000; k++) { let s = ''; for (let j = rnd(18); j > 0; j--) s += AL[rnd(AL.length)]; check(s); check('ab' + s + '.co'); check(s + '@x.co'); }
  for (const t of ['', '@', 'a@b.cc', 'a'.repeat(300) + '@b.cc', 'a@' + 'b.'.repeat(200) + 'cc', '\u{1F600}@b.cc']) check(t);
}

// The verdict with the scanner in it answers as the regular expression does.
const { Validator } = require('../index.js');
let docs = 0;
for (const p of gen.PATTERNS) {
  const v = new Validator({ type: 'object', properties: { e: { type: 'string', pattern: p } }, required: ['e'] });
  const re = new RegExp(p, 'u');
  const AL = "abZ09_'+-.@é ";
  for (let k = 0; k < 200000; k++) { let s = ''; for (let j = rnd(16); j > 0; j--) s += AL[rnd(AL.length)]; s = rnd(2) ? s + '@ab.cd' : s; assert.strictEqual(v.isValidObject({ e: s }), re.test(s), JSON.stringify(s)); docs++; }
}
// Written modules: a compact module takes the scanner from the runtime it
// imports; a standalone module carries the expression, as before, never the
// automaton's text.
{
  const aot = require('../lib/aot-impl.js');
  const p = gen.PATTERNS[0];
  const v = new Validator({ type: 'object', properties: { e: { type: 'string', pattern: p }, f: { anyOf: [{ type: 'string', pattern: p }, { type: 'null' }] } } });
  const compact = aot.toCompactModule(v, { errorRuntime: '__ATA_ERROR_RUNTIME__', format: 'esm' });
  const other = aot.toCompactModule(v, { errorRuntime: 'ata-validator/error-runtime', format: 'esm' });
  assert.ok(!other.includes(scannerFor(gen.PATTERNS[0])) && !/_ataPatternScanner/.test(other), 'a compact module of another runtime keeps the expression');
  const standalone = aot.toStandaloneModule(v, { format: 'esm' });
  const src = scannerFor(p);
  assert.ok(!compact.includes(src) && /_ataPatternScanner\(0\)/.test(compact) && /patternScanner as _ataPatternScanner/.test(compact), 'a compact module takes the scanner from its runtime');
  assert.ok(!standalone.includes(src) && !/_ataPatternScanner/.test(standalone) && standalone.includes('new RegExp(' + JSON.stringify(p)), 'a standalone module carries the expression');
  // The runtime `ata build` writes keeps the scanners only for a schema that holds one of the texts.
  const { runtimeFeatures } = require('../lib/error-runtime-features.js');
  assert.strictEqual(runtimeFeatures([{ properties: { e: { pattern: p } } }])['pattern-scanners'], true);
  assert.strictEqual(runtimeFeatures([{ properties: { e: { pattern: '^a$' } } }])['pattern-scanners'], false);
  assert.ok(/function patternScanner\(/.test(require('../lib/error-runtime.js').errorRuntimeSource('esm', 'x', null, false)), 'the written runtime exports patternScanner');
}
console.log(`ok: ${gen.PATTERNS.length} pattern scanner, its tables the minimal automaton of the text; ${total} strings answered as the RegExp with and without u; ${docs} documents through the Validator`);
})().catch((e) => { console.error(e); process.exit(1); });
