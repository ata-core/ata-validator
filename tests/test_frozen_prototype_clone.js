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
