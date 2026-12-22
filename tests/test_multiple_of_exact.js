'use strict';

// multipleOf, exactly, in every engine. A value is a multiple when dividing
// it by the keyword's number gives an integer, and both numbers are read as
// their shortest decimals. Every engine used to divide the doubles and take a
// quotient within 1e-9 of a whole number for one: 8.75000000000001 passed for
// 0.25 and 1e-20 for 1, and 111848.18 failed for 0.01.
//
// The reference below reads the decimals another way than lib/multiple-of.js
// and divides with BigInt. Held to it: every path scripts/gate.js knows (the
// interpreted engine, generated code, the closure tree, modules of every
// kind, the ir writers, the nodes kernels, the table cores), tier 0, the three
// code generation entry points, the closure compiler, plan-source, the
// verdict core, the native buffer readers, and the texts of the exact rule
// (the generated helper, the nodes kernel). ATA_MOF_PAIRS raises the number
// of random pairs of the last part, which runs the checks alone.

const assert = require('node:assert');
const path = require('node:path');
const ROOT = path.join(__dirname, '..');
const gate = require('../scripts/gate.js');
const { Validator } = require('..');
const { mok, split, multipleOfCheck } = require('../lib/multiple-of');
const { multipleOfSource } = require('../lib/multiple-of-source');
const compiler = require('../lib/js-compiler');
const { compileVerdict } = require('../lib/plan-source');
const { buildTier0Plan, checkPrimitive } = require('../lib/tier0');

// The reference. toExponential() with no argument writes the shortest digits.
const read = (v) => { const m = /^-?(\d)(?:\.(\d+))?e([+-]\d+)$/.exec(v.toExponential()); const f = m[2] || ''; return [BigInt(m[1] + f), Number(m[3]) - f.length]; };
const multiple = (d, m) => {
  if (!Number.isFinite(d) || m === 0) return false;
  const [a, x] = read(d); const [b, y] = read(m); const low = Math.min(x, y);
  return (a * 10n ** BigInt(x - low)) % (b * 10n ** BigInt(y - low)) === 0n;
};
for (const [d, m, want] of [[8.75000000000001, 0.25, false], [8.75, 0.25, true], [1e-20, 1, false], [111848.18, 0.01, true], [1e308, 0.5, true], [1e308, 0.123456789, false], [1e20, 3, false], [0.30000000000000004, 0.1, false], [19745000000000010, 5, true], [5e-324, 1e308, false]]) {
  assert.strictEqual(multiple(d, m), want, `the reference on ${d}, ${m}`);
}

let seed = 0x9e3779b9;
const rnd = () => { seed = (seed + 0x6d2b79f5) >>> 0; let t = seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return (t ^ (t >>> 14)) >>> 0; };
const buf = new DataView(new ArrayBuffer(8));
const ulp = (x, s) => { if (x === 0 || !Number.isFinite(x)) return x; buf.setFloat64(0, x); buf.setBigInt64(0, buf.getBigInt64(0) + BigInt(s)); return buf.getFloat64(0); };

const DIVISORS = [0.25, 1, 0.01, 0.1, 0.5, 0.05, 1.5, 2.5, 0.125, 0.0001, 3e-7, 1e-8, 0.123456789, 999.999, 1e-16, 7e-22, 1e-22, 3e-23, 0.1234567890123456, 2, 3, 5, 7, 1000, 2 ** 31 + 1, 1e15, 3e15, 2 ** 53 - 1, 2 ** 53, 1e21, 7e21, 1e300, 5e-324];
const FIXED = [0, -0, 1, -1, 2, 5, 35, 4.5, -4.5, 8.75, 8.75000000000001, 1e-20, -1e-20, 5e-324, 0.0075, 0.00751, 4e-8, 1.5e-8, 12391239123, 0.3, 0.30000000000000004, 111848.18, 111848.185, 38976600501045.13, 19745000000000010, 1e20, 3e20, 1e21, 1e308, -1e308, Number.MAX_VALUE, 2 ** 53 - 1, 2 ** 53, 2 ** 31, NaN, Infinity, -Infinity];
const values = (m, n) => {
  const [digits, e] = read(m); const D = Number(digits);
  const out = FIXED.slice();
  const near = (x) => out.push(x, ulp(x, 1), ulp(x, -1), -x);
  near(m); near(m * 1.5);
  // Around the bound the short path stops at: whole multiples up to 1e15.
  const q = Math.floor(1e15 / D); for (let k = Math.max(1, q - 2); k <= q + 1; k++) near(Number(`${k * D}e${e}`));
  for (let i = 0; i < n; i++) near(Number(`${BigInt(rnd()) % 10n ** BigInt(1 + rnd() % 9) * digits}e${e}`));
  for (let i = 0; i < n; i++) { out.push((rnd() % 1e8) / 100, Number(`${rnd() % 1e6}e${(rnd() % 40) - 25}`)); }
  return out;
};

const SHAPES = {
  bare: [(m) => ({ multipleOf: m }), (d) => d],
  number: [(m) => ({ type: 'number', multipleOf: m }), (d) => d],
  // Two conditions, which is where the combined generator binds the value.
  bounded: [(m) => ({ type: 'number', minimum: -Number.MAX_VALUE, exclusiveMaximum: 1.7e308, multipleOf: m }), (d) => d, (d) => d < 1.7e308],
  integer: [(m) => ({ type: 'integer', multipleOf: m }), (d) => d, Number.isInteger],
  property: [(m) => ({ type: 'object', properties: { p: { type: 'number', multipleOf: m }, q: { type: 'string' } }, required: ['p'] }), (d) => ({ p: d })],
  items: [(m) => ({ type: 'array', items: { multipleOf: m } }), (d) => [0, d]],
  ref: [(m) => ({ $ref: '#/$defs/n', $defs: { n: { type: 'number', multipleOf: m, title: 'n' } } }), (d) => d],
};

let pairs = 0;
const wrong = new Map();
const tell = (name, d, m, got, want) => {
  pairs++;
  if (got === want) return;
  const w = wrong.get(name) || wrong.set(name, { n: 0, first: `${d} against ${m}: ${got}, expected ${want}` }).get(name);
  w.n++;
};

// The paths beside the gate's.
const VALID = Object.freeze({ valid: true, errors: Object.freeze([]) });
const need = (f, what) => { assert.ok(typeof f === 'function', `${what} takes the schema`); return f; };
const bytes = (d) => Buffer.from(JSON.stringify(d));
const DIRECT = {
  'codegen': (s) => need(compiler.compileToJSCodegen(s), 'compileToJSCodegen'),
  'codegen with errors': (s) => { const f = need(compiler.compileToJSCodegenWithErrors(s), 'compileToJSCodegenWithErrors'); return (d) => f(d).valid; },
  'combined': (s) => { const f = need(compiler.compileToJSCombined(s, VALID), 'compileToJSCombined'); return (d) => f(d).valid; },
  'closure compiler': (s, shape) => { const f = compiler.compileToJS(s); if (!f) { assert.ok(shape === 'ref', `compileToJS declines ${shape}`); return null; } return f; },
  'plan source': (s, shape) => { const v = compileVerdict(s, {}); assert.ok(v !== null || shape === 'ref', `plan-source takes ${shape}`); return v && v.fn; },
  'tier 0': (s, shape) => { if (shape !== 'number' && shape !== 'integer' && shape !== 'bounded') return null; const p = buildTier0Plan(s); return (d) => checkPrimitive(p.constraints[0], d); },
  'first call': (s) => (d) => new Validator(s).isValidObject(d),
  'verdict core': (s) => { const v = new V2(s); return (d) => v.isValidObject(d); },
  'JSON text': (s) => { const v = new Validator(s); return (d) => v.isValidJSON(JSON.stringify(d)); },
  'buffer': (s) => { const v = new Validator(s); return (d) => v.isValid(bytes(d)); },
  // The addon's own walker over a value, which nothing in the package calls:
  // its `type: integer` refuses integers past 2^53, whatever multipleOf says.
  'one-shot native': (s, shape) => (native === null || shape === 'integer' ? null : (d) => native.validate(JSON.stringify(s), d).valid),
  'native value walker': (s, shape) => { if (native === null || shape === 'integer') return null; const c = new native.CompiledSchema(JSON.stringify(s)); return (d) => c.validateDirect(d).valid; },
};
const JSON_ONLY = new Set(['JSON text', 'buffer', 'one-shot native', 'native value walker']);
let V2 = null; let native = null;
native = require('../lib/native-load.js')();

(async () => {
  await gate.loadIr();
  V2 = require('../index.v2.node.js').Validator;
  const used = new Map();
  for (const [shape, [make, doc, also]] of Object.entries(SHAPES)) {
    for (const m of DIVISORS) {
      const schema = make(m);
      const list = values(m, shape === 'bare' ? 4 : 1);
      const want = list.map((d) => multiple(d, m) && (!also || also(d)));
      const docs = list.map(doc);
      const run = (name, f, finite) => {
        used.set(name, (used.get(name) || 0) + 1);
        for (let i = 0; i < list.length; i++) if (!finite || Number.isFinite(list[i])) tell(name + ', ' + shape, list[i], m, f(docs[i]), want[i]);
      };
      for (const [name, build] of Object.entries(DIRECT)) { const f = build(schema, shape); if (f !== null) run(name, f, JSON_ONLY.has(name)); }
      for (const [name, p] of Object.entries(gate.PATHS)) {
        const e = await p.build(JSON.parse(JSON.stringify(schema)), undefined, name);
        if (e === null) continue;
        run(name, (d) => { const a = e.validate(d).valid; const b = e.isValid ? e.isValid(d) : a; return a === b ? a : 'validate and isValid differ'; }, p.json);
      }
    }
  }
  // A path that takes none of these schemas is not held to anything.
  for (const name of [...Object.keys(DIRECT), ...Object.keys(gate.PATHS)]) {
    if (native === null && /native/.test(name)) continue;
    assert.ok(used.get(name) > 0, `${name} took no schema with multipleOf`);
  }

  // The checks alone, on random pairs: the built check, the text it is
  // written as in generated code with the generated helper, and the shorter
  // copies of the nodes kernel and the table core.
  const _mok = new Function(compiler._internal.MOK_HELPER + ';return _mok')();
  const { V } = await import('../lib/kernels/nodes.mjs');
  const { multipleOf: tableCheck } = await import('../lib/core/table/kw.mjs');
  const target = Number(process.env.ATA_MOF_PAIRS || 300000);
  for (let done = 0; done < target;) {
    const m = rnd() % 4 === 0 ? 1 + rnd() % (1 + rnd() % 1e6) : Number(`${1 + rnd() % 10 ** (1 + rnd() % 7)}e${-(rnd() % 26)}`);
    const checks = [
      ['multipleOfCheck', multipleOfCheck(m)],
      ['generated text', new Function('_mok', `return (v)=>${multipleOfSource('v', m, '_mok', split(m))}`)(_mok)],
      ['nodes kernel', ((f) => (d) => f(d, null))(V([7, m]))],
      ['table core', ((f) => (d) => !!f(d))(tableCheck(m, null, 'multipleOf', { n: {} }))],
      ['mok', (d) => mok(d, m)],
      ['generated helper', (d) => _mok(d, m)],
    ];
    const list = values(m, 25);
    for (const d of list) { const want = multiple(d, m); for (const [name, f] of checks) tell(name, d, m, f(d), want); }
    done += list.length * checks.length;
  }

  gate.cleanup();
  for (const [name, w] of wrong) console.error(`${name}: ${w.n} wrong, first ${w.first}`);
  assert.strictEqual(wrong.size, 0, `${wrong.size} paths answer multipleOf wrongly`);
  console.log(`ok: ${pairs} multipleOf answers over ${used.size} paths match the BigInt reference${native === null ? ', native addon not loaded' : ''}`);
})().catch((e) => { console.error(e); process.exitCode = 1; });
