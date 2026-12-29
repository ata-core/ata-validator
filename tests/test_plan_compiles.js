'use strict';

// The closure-tree compiler (lib/plan-compiler.js) covers every schema the
// interpreted engine accepts, and the engine falls back to its plain walk when
// the compiler throws: a ReferenceError in a new leaf form once sent every
// schema to the walk, 35% slower, with every test still passing. So the
// compiler must come back with a tree for each schema of the official suite
// and for the schemas the benchmarks run.

const assert = require('assert');
const suite = require('./suite-loader');
const { createInterpreter } = require('../lib/interpreter.js');
const { hasNegativeRef } = require('../lib/negative-refs.js');

const schemas = [];
for (const dialect of ['draft2020-12', 'draft7', 'draft2019-09', 'draft6', 'draft4']) {
  if (!suite.HAVE_SUITE) break;
  for (const { file: f, cases } of suite.files(dialect)) {
    for (const g of cases) schemas.push([`${dialect}/${f}: ${g.description}`, g.schema]);
  }
}
schemas.push(['hot bench', { type: 'object', properties: { id: { type: 'integer', minimum: 1 }, name: { type: 'string', minLength: 1, maxLength: 100 }, kind: { enum: ['a', 'b', 'c'] }, tags: { type: 'array', items: { type: 'string' }, maxItems: 10 }, address: { type: 'object', properties: { city: { type: 'string' }, zip: { type: 'string', pattern: '^[0-9]{5}$' } }, required: ['city'] }, oneOfField: { oneOf: [{ type: 'string' }, { type: 'integer' }] } }, required: ['id', 'name'], additionalProperties: false }]);
// Closed objects of every width the object walks choose between, with and
// without properties: one with no properties once threw in the compiler, so
// cloudify's schema ran 22% slower on the plain walk with every test passing.
for (const width of [0, 1, 8, 9, 32, 33]) {
  const properties = Object.fromEntries(Array.from({ length: width }, (_, i) => ['p' + i, { type: 'string' }]));
  const body = width ? { properties, required: ['p0'] } : {};
  schemas.push([`closed object, ${width} properties`, { type: 'object', ...body, additionalProperties: false }]);
  schemas.push([`closed object, ${width} properties, no type`, { ...body, additionalProperties: false }]);
  schemas.push([`closed object, ${width} properties, nested`, { type: 'object', properties: { inner: { ...body, additionalProperties: false } } }]);
}

// A union of objects: reading its branches for a tag once threw in the
// compiler, and a list of such unions ran 60% slower on the plain walk.
const branch = (k, more) => ({ type: 'object', properties: { [k]: { type: 'string' }, t: more }, required: [k, 't'] });
for (const kw of ['anyOf', 'oneOf']) {
  schemas.push([`${kw} of objects`, { [kw]: [branch('a', { type: 'number' }), branch('b', true)] }]);
  schemas.push([`${kw} of tagged objects`, { [kw]: [branch('a', { const: 'a' }), branch('b', { const: 'b' })] }]);
}

let compiled = 0;
let skipped = 0;
const failed = [];
for (const [name, schema] of schemas) {
  let it;
  try { it = createInterpreter(schema); } catch { continue; }
  let fast;
  try { fast = it._fastRoot(); } catch (e) { failed.push(`${name}: threw ${e.message}`); continue; }
  // A reference that resolves to nothing here (nothing is registered) where
  // failing it could be inverted: no tree, by design, and the walk ends the
  // validation when it reaches one (lib/negative-refs.js).
  if (fast === null && hasNegativeRef(schema, null)) { skipped++; continue; }
  if (fast === null) { failed.push(`${name}: no tree`); continue; }
  compiled++;
}
assert.strictEqual(failed.length, 0, `${failed.length} schemas fell back to the plain walk, first:\n${failed.slice(0, 5).join('\n')}`);
// 1678 on the 5010d02 suite pin; schemas whose remote references the
// interpreter cannot resolve here are skipped above.
assert.ok(compiled > 1200, `too few schemas compiled: ${compiled}`);
console.log(`ok: the closure-tree compiler covers ${compiled} suite schemas, none fall back to the plain walk (${skipped} hold a reference that resolves to nothing here, where failing it could be inverted)`);
