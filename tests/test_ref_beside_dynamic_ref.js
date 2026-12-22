'use strict';

// A `$ref` and a `$dynamicRef` in one schema both apply. The compile-time
// unrolling of dynamic scopes wrote both targets into the copy's one `$ref`
// slot, so the first one written was dropped from the generated code: with
// `$ref` to a `type: integer` and `$dynamicRef` to a `minimum: 5`, "a" passed
// validate() and every module of `ata build`. Each path scripts/gate.js knows
// answers here as the two constraints do, written out by hand.

const assert = require('node:assert');
const gate = require('../scripts/gate.js');
const compiler = require('../lib/js-compiler');

// The ir table, its plan and its closure module write no $dynamicRef, so 13 of the
// 17 paths take these schemas.
const DEFS = { integer: { type: 'integer' }, atLeastFive: { $dynamicAnchor: 'atLeastFive', minimum: 5 }, short: { maxLength: 2 } };
const site = { $ref: '#/$defs/integer', $dynamicRef: '#atLeastFive' };
const swapped = { $dynamicRef: '#atLeastFive', $ref: '#/$defs/integer' };
const VALUES = [6, 5, 1, -1, 5.5, 'a', '', null, true, [], {}, [6]];
const ok = (v) => Number.isInteger(v) && v >= 5;
const SCHEMAS = [];
for (const s of [site, swapped, { ...site, $dynamicRef: '#/$defs/atLeastFive' }, { ...site, maximum: 1e6 }]) {
  SCHEMAS.push(
    [{ ...s, $defs: DEFS }, (v) => v, ok],
    [{ type: 'object', properties: { a: s }, required: ['a'], $defs: DEFS }, (v) => ({ a: v }), ok],
    [{ type: 'array', items: s, $defs: DEFS }, (v) => [6, v], ok],
    [{ anyOf: [s, { const: 'never' }], $defs: DEFS }, (v) => v, ok],
    [{ not: s, $defs: DEFS }, (v) => v, (v) => !ok(v)],
    [{ $ref: '#/$defs/in', $defs: { ...DEFS, in: s } }, (v) => v, ok],
  );
}

(async () => {
  await gate.loadIr();
  let n = 0;
  const used = new Set();
  for (const [schema, wrap, want] of SCHEMAS) {
    const engines = { 'JSON text of a new Validator': { validate: (d) => new (require('..').Validator)(schema).validateJSON(JSON.stringify(d)) } };
    for (const [name, make] of Object.entries({ compileToJSCodegen: () => compiler.compileToJSCodegen(schema), compileToJSCombined: () => compiler.compileToJSCombined(schema, { valid: true, errors: [] }), compileToJSCodegenWithErrors: () => compiler.compileToJSCodegenWithErrors(schema) })) {
      const f = make();
      if (f) engines[name] = { validate: (d) => { const r = f(d); return typeof r === 'boolean' ? { valid: r } : r; } };
    }
    for (const [name, p] of Object.entries(gate.PATHS)) {
      let e = null;
      try { e = await p.build(JSON.parse(JSON.stringify(schema)), undefined, name); } catch (err) { if (!/^ata: /.test(err.message)) throw err; }
      if (e) { engines[name] = e; used.add(name); }
    }
    for (const [name, e] of Object.entries(engines)) for (const v of VALUES) {
      n++;
      const d = wrap(v);
      assert.strictEqual(e.validate(d).valid, want(v), `${name}: ${JSON.stringify(schema)} on ${JSON.stringify(d)}`);
      if (e.isValid) assert.strictEqual(e.isValid(d), want(v), `${name}, isValid: ${JSON.stringify(schema)} on ${JSON.stringify(d)}`);
    }
  }
  assert.ok(used.size >= 13, `${used.size} paths took the schemas`);
  gate.cleanup();
  console.log(`ok: $ref and $dynamicRef in one schema both apply, ${n} answers over ${used.size} paths`);
})().catch((e) => { console.error(e); process.exitCode = 1; });
