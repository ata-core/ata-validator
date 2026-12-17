'use strict';

// With Object.prototype frozen (node --frozen-intrinsics, or a freeze at boot),
// an assignment to a name it carries does nothing. A schema copy built by
// assignment then lost a property named like one of those (toString,
// constructor), and the dialects that are always copied (draft-04, draft-06,
// 2019-09) accepted what that subschema refuses. Each dialect runs in a child
// process, since freezing Object.prototype cannot be undone in this one.

const assert = require('assert');
const { execFileSync } = require('child_process');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const child = `
Object.freeze(Object.prototype);
const { Validator } = require(${JSON.stringify(ROOT)});
const out = [];
for (const d of process.argv.slice(1)) {
  const text = '{"$schema":' + JSON.stringify(d) + ',"properties":{"__proto__":{"type":"number"},"toString":{"properties":{"length":{"type":"string"}}},"constructor":{"properties":{"length":{"type":"string"}}}}}';
  const doc = (t) => JSON.parse(t);
  for (const engine of ['auto', 'interpreter']) {
    const v = new Validator(JSON.parse(text), { engine });
    out.push([d, engine, v.validate(doc('{"toString":{"length":37}}')).valid, v.validate(doc('{"constructor":{"length":37}}')).valid, v.validate(doc('{"toString":{"length":"x"}}')).valid, v.validate(doc('{"__proto__":1}')).valid, v.validate(doc('{"__proto__":"x"}')).valid]);
  }
}
process.stdout.write(JSON.stringify(out));
`;
const dialects = [
  'https://json-schema.org/draft/2020-12/schema',
  'https://json-schema.org/draft/2019-09/schema',
  'http://json-schema.org/draft-07/schema#',
  'http://json-schema.org/draft-06/schema#',
  'http://json-schema.org/draft-04/schema#',
];
const rows = JSON.parse(execFileSync(process.execPath, ['-e', child, ...dialects], { encoding: 'utf8', env: { ...process.env, ATA_NO_NATIVE: '1' } }));
for (const [d, engine, a, b, c, p, q] of rows) {
  assert.strictEqual(a, false, `${d} ${engine}: toString.length 37 must be refused`);
  assert.strictEqual(b, false, `${d} ${engine}: constructor.length 37 must be refused`);
  assert.strictEqual(c, true, `${d} ${engine}: toString.length "x" must be accepted`);
  assert.strictEqual(p, true, `${d} ${engine}: a JSON key __proto__ holding a number must be accepted`);
  assert.strictEqual(q, false, `${d} ${engine}: a JSON key __proto__ holding a string must be refused`);
}
console.log(`ok: with Object.prototype frozen, ${rows.length} dialect and engine pairs keep properties named like its own`);

// The same names through validate() of a schema that requires them (the
// generated verdict kept them in a plain map and assigned them, which threw
// out of validate()), and through parse(), whose copy of the document assigned
// them and threw.
const child2 = `
Object.freeze(Object.prototype);
const { Validator } = require(${JSON.stringify(ROOT)});
const s = { type: 'object', properties: { constructor: { type: 'string' }, toString: { type: 'string' }, n: { type: 'integer' }, valueOf: { type: 'string' } }, required: ['constructor', 'toString', 'n'] };
const out = [];
for (const engine of ['auto', 'interpreter']) {
  const v = new Validator(s, { engine });
  const ok = JSON.parse('{"constructor":"c","toString":"t","n":1,"valueOf":"v"}');
  for (let i = 0; i < 200; i++) v.validate(ok);
  // parse() needs the generated verdict, so the interpreted engine has none.
  const copy = engine === 'auto' ? v.parse(JSON.parse('{"constructor":"c","toString":"t","n":1,"valueOf":"v"}')) : null;
  out.push([engine, v.validate(ok).valid, v.validate(JSON.parse('{"toString":"t","n":1}')).valid, copy === null || (Object.hasOwn(copy, 'constructor') && copy.constructor === 'c' && copy.valueOf === 'v')]);
}
process.stdout.write(JSON.stringify(out));
`;
const rows2 = JSON.parse(execFileSync(process.execPath, ['-e', child2], { encoding: 'utf8', env: { ...process.env, ATA_NO_NATIVE: '1' } }));
for (const [engine, a, b, c] of rows2) {
  assert.strictEqual(a, true, `${engine}: a document carrying constructor and toString must be accepted`);
  assert.strictEqual(b, false, `${engine}: a document without constructor must be refused`);
  assert.strictEqual(c, true, `${engine}: parse() must copy constructor and valueOf as own properties`);
}
console.log(`ok: with Object.prototype frozen, validate() and parse() keep required names Object.prototype carries (${rows2.length} engines)`);

// The same names when the errors are read: the two generators that collect them
// kept the required names in a plain map as well, and the first read threw.
const child3 = `
Object.freeze(Object.prototype);
const { Validator } = require(${JSON.stringify(ROOT)});
const s = { type: 'object', properties: { constructor: { type: 'string' }, toString: { type: 'string' }, n: { type: 'integer' } }, required: ['constructor', 'toString', 'n', 'valueOf'] };
const list = (r) => r.errors.map((e) => e.keyword + ' ' + e.instancePath + ' ' + JSON.stringify(e.params)).sort().join('; ');
const out = [];
for (const richErrors of [true, false]) {
  const v = new Validator(s, { richErrors });
  const ref = new Validator(s, { richErrors, engine: 'interpreter' });
  for (let i = 0; i < 5; i++) { const d = JSON.parse('{"constructor":1,"n":1}'); out.push([richErrors, list(v.validate(d)), list(ref.validate(d))]); }
}
const { compileToJSCodegenWithErrors } = require(${JSON.stringify(path.join(ROOT, 'lib/js-compiler.js'))});
const f = compileToJSCodegenWithErrors(s, null, null, { runtimeShape: true });
out.push(['error function', list(f(JSON.parse('{"constructor":1,"n":1}'), true)), out[0][2]]);
process.stdout.write(JSON.stringify(out));
`;
const rows3 = JSON.parse(execFileSync(process.execPath, ['-e', child3], { encoding: 'utf8', env: { ...process.env, ATA_NO_NATIVE: '1' } }));
for (const [what, a, b] of rows3) assert.strictEqual(a, b, `richErrors ${what}: the errors must name what is missing`);
console.log(`ok: with Object.prototype frozen, the errors of required names Object.prototype carries can be read (${rows3.length} reads)`);
