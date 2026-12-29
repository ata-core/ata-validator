'use strict';
// The closure tree guards a cycle of references where the compile comes back to
// a node it has not finished (compileNode in lib/plan-compiler.js), and that is
// not always at a $ref: entered through a node inside N, a cycle closes on N's
// own keyword. Every cycle must end, on documents that contain themselves and
// on references that never reach a keyword, with the answer of the plain walk.
const assert = require('assert');
const { createInterpreter } = require('../lib/interpreter.js');

const num = { type: 'number' }, str = { type: 'string' }, ref = (n) => ({ $ref: '#/$defs/' + n });
const obj = (properties) => ({ type: 'object', properties });
const schemas = {
  'one node': { ...ref('A'), $defs: { A: obj({ t: str, x: { type: 'array', items: ref('A') } }) } },
  'two nodes': { ...ref('A'), $defs: { A: obj({ b: ref('B'), v: num }), B: obj({ a: ref('A'), v: str }) } },
  'two nodes, from the other': { ...ref('B'), $defs: { A: obj({ b: ref('B'), v: num }), B: obj({ a: ref('A'), v: str }) } },
  'closed on properties': { $ref: '#/$defs/N/properties/x', $defs: { N: obj({ x: { allOf: [ref('N')] }, v: num }) } },
  'closed on allOf': { $ref: '#/$defs/N/allOf/0', $defs: { N: { allOf: [ref('N')], type: 'object' } } },
  'through a node already done': { $ref: '#/$defs/N/properties/x', $defs: { M: obj({ y: ref('N') }), N: obj({ x: obj({ p: ref('N'), q: ref('M') }), v: num }) } },
  'references alone': { ...ref('A'), $defs: { A: ref('B'), B: { ...ref('A'), type: 'object' } } },
  'combinators alone': { allOf: [ref('C'), ref('A')], $defs: { A: { allOf: [ref('B')] }, B: { anyOf: [ref('C')] }, C: { allOf: [ref('A')], type: 'object' } } },
  'a dynamic reference': { $dynamicAnchor: 'n', ...obj({ x: { $dynamicRef: '#n' }, v: num }), unevaluatedProperties: false },
};
const loop = (...keys) => (own = {}) => { const all = keys.map(() => ({ ...own })); keys.forEach((k, i) => { all[i][k] = all[(i + 1) % all.length]; }); return all[0]; };
const docs = [{}, 1, null, [], { v: 1 }, { v: 'a' }];
for (const make of [loop('x'), loop('a', 'b'), loop('b', 'a'), loop('q', 'y', 'x'), loop('p', 'x')]) docs.push(make(), make({ v: 1 }), make({ v: 'a' }));
for (const leaf of [{ v: 1 }, { v: 'a' }]) for (const depth of [3, 63, 64, 65, 200]) { let d = leaf; for (let i = 0; i < depth; i++) d = { x: d }; docs.push(d); }
{ const t = { t: 'a' }; t.x = [t]; const u = { t: 1 }; u.x = [u]; docs.push(t, u); }

let n = 0;
for (const [name, schema] of Object.entries(schemas)) {
  const tree = createInterpreter(schema, { tier: 0 }), plain = createInterpreter(schema, { tier: Infinity });
  docs.forEach((d, i) => {
    const want = plain.isValid(d);
    // Twice: a count left high by the first call would show in the second.
    for (let k = 0; k < 2; k++, n++) assert.strictEqual(tree.isValid(d), want, `${name}, document ${i}`);
    assert.strictEqual(tree.validate(d).valid, want, `${name}, document ${i}, errors`);
  });
}
console.log(`ok: cycles end with the plain walk's answer, ${Object.keys(schemas).length} schemas, ${n} answers`);
