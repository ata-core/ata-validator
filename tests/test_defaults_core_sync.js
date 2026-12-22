'use strict';
// The full and feature matchers differ, the pass and its graph are shared.
const assert = require('node:assert/strict');
const core = require('../lib/defaults-core');
const full = require('../lib/defaults');
const { defaults } = require('../lib/features/defaults');
for (const name of ['isObj', 'entriesOf', 'setOwn', 'reachGraph', 'reachesDefault', 'MAX_DEPTH']) {
  assert.equal(full[name], core[name]);
  assert.equal(defaults[name], core[name]);
}
const schema = { patternProperties: { '^a': { properties: { n: { default: 1 } } } } };
for (const pass of [core, full, defaults]) {
  const data = { a: {}, b: {} };
  const match = () => /^b/;
  const fill = pass === defaults ? pass.buildDefaultsApplier(schema, null, null, null, match) : pass.buildDefaultsApplier(schema, null, match);
  fill(data);
  assert.deepEqual(data, { a: {}, b: { n: 1 } });
}
console.log('ok: each defaults entry uses the shared pass and accepts a caller-provided matcher');
